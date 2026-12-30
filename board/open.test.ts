import { strict } from './teststand.ts'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { createActivate } from '../worker.mjs'
import * as reads from './read.mjs'
import { createBoardCache } from './boardcache.mjs'
import { botPageView } from './botpage.js'
import { mount } from './render.js'

// Synthetic data only. The real read code runs against a fake command line, never the real Orca.
const ok = (result: object) => JSON.stringify({ ok: true, result })
const link = (ref: string) => ({ kind: 'dispatch', ref, latest: ref, state: 'working', agent: 'claude' })
const item = (n: number, status = 'planned', links: any[] = []) => ({ uid: `u${n}`, number: n, title: `Synthetic ${n}`, status, chat: { kind: 'chat' }, links })
const DETAIL = /^(orchestration|account|project|agent|bot work)|--status done/

function cli() {
  const world = { usage: {} as object, done: {} as Record<string, any[]>, projects: [] as any[], items: { Alpha: [item(1, 'in_progress', [link('ctx_1')])], Quill: [item(2)] } as Record<string, any[]>, fail: null as RegExp | null }
  const calls: string[] = []
  const held: { key: string; go: () => void }[] = []
  let gate: RegExp | null = null
  const run = async (args: string[]) => {
    const k = args.join(' ')
    calls.push(k)
    // The answer is what was true when the command was asked, however late it arrives.
    const name = args[args.indexOf('--bot') + 1]
    let out: string
    if (k === 'bot list --json') out = ok({ bots: [{ id: 'b1', name: 'Alpha' }, { id: 'b2', name: 'Quill' }] })
    else if (k.startsWith('bot item list')) {
      const done = k.includes('--status')
      const rows = done ? [{ uid: `f-${name}`, number: 9, title: `Done ${name}`, status: 'done', closedAt: 1000, links: [] }, ...(world.done[name] ?? [])] : world.items[name]
      out = ok({ botId: name === 'Alpha' ? 'b1' : 'b2', botName: name, items: rows })
    } else if (k === 'account list --json') out = ok({ rateLimits: world.usage })
    else if (k === 'project list --json') out = ok({ projects: world.projects })
    else if (k.startsWith('orchestration worker-list')) out = ok({ workers: [] })
    else if (k.startsWith('orchestration worker-show')) out = ok({ dispatchId: args[3], settings: { configured: { model: 'model-a' } } })
    else if (k.startsWith('bot work list')) out = ok({ items: [], workspaces: [] })
    else throw Object.assign(new Error('cli_failed'), { code: 'cli_failed' })
    const fail = world.fail?.test(k)
    if (gate?.test(k)) await new Promise<void>((go) => held.push({ key: k, go }))
    if (fail) throw Object.assign(new Error('cli_failed'), { code: 'cli_failed' })
    return out
  }
  return {
    run, calls, world,
    hold: (re: RegExp) => { gate = re },
    release: () => { gate = null; for (const h of held.splice(0)) h.go() }
  }
}
const tick = () => new Promise((r) => setTimeout(r, 30))
/** The answer, or 'waiting' when it needs a command that is being held. */
const soon = (p: Promise<any>) => Promise.race([p, new Promise((r) => setTimeout(() => r('waiting'), 300))]) as Promise<any>

async function plugin({ hold }: { hold?: RegExp } = {}) {
  const c = cli()
  if (hold) c.hold(hold)
  let t = 100000
  const timers: { at: number; fn: () => unknown }[] = []
  const notes: any[] = []
  const bar: any[] = []
  const settings = { privateBots: [] as string[], packs: {} }
  const host = mockHost({ results: { 'notifications.show': (p: any) => (notes.push(p), { delivered: true }), 'statusBar.update': (p: any) => (bar.push(p), { ok: true }) } })
  const worker = await mountWorker({ default: createActivate({
    defaults: { read: async () => ({ ...settings }), publish: async () => false, projects: () => ({}) },
    run: c.run,
    read: (_: unknown, ...rest: any[]) => (reads.readBoard as any)(c.run, ...rest),
    lanes: (_: unknown, ...rest: any[]) => (reads as any).readLanes(c.run, ...rest),
    closed: (_: unknown, ...rest: any[]) => (reads as any).readDone(c.run, ...rest),
    now: () => t,
    agents: async () => ({ agentsByWorkspace: new Map() }),
    timers: { setTimer: (fn: () => unknown, ms: number) => timers.push({ at: t + ms, fn }), clearTimer() {} }
  } as any) }, { host })
  return {
    ...c, worker, notes, bar, settings, host,
    ask: (input?: object) => soon(worker.request('board.read', input as any)),
    /** Moves the clock on and starts what has come due. */
    async pass(ms: number) { t += ms; for (const x of timers.filter((x) => x.at <= t)) { timers.splice(timers.indexOf(x), 1); void x.fn() } await tick() },
    event: () => worker.emit('agent.status.changed', { workspaceId: 'w1', paneKey: 'p', terminalId: 't1', title: 'Synthetic', state: 'working', receivedAt: 1 } as any),
    get now() { return t }
  }
}

test('the lanes come from the bot list and open items alone, and unread sections say so', async () => {
  const p = await plugin({ hold: DETAIL })
  const a = await p.ask()
  assert.equal(a.ok, true)
  assert.deepEqual(a.items.map((i: any) => i.number), [1, 2])
  assert.equal(a.detailsPending, true)
  assert.equal(a.finishedKnown, false)
  assert.equal(a.usageKnown, false)
  assert.equal(a.projectsKnown, false)
  p.release(); await tick()
  const b = await p.ask({ silent: true })
  assert.equal(b.detailsPending, undefined)
  assert.equal(b.finished.length, 2)
  assert.equal(b.items[0].workers[0].model, 'model-a')
  await p.worker.deactivate()
})

test('a later open answers from memory at once and refreshes behind it', async () => {
  const p = await plugin()
  await p.ask(); await tick()
  p.world.items.Quill.push(item(3))
  p.hold(/./)
  await p.pass(60000)
  const a = await p.ask()
  assert.notEqual(a, 'waiting')
  assert.equal(a.items.length, 2)
  assert.equal(a.finished.length, 2)
  assert.equal(a.refreshing, true)
  const posts = p.worker.posts.length
  p.release(); await tick()
  assert.ok(p.worker.posts.length > posts, 'open panels are told')
  const b = await p.ask({ silent: true })
  assert.equal(b.items.length, 3)
  assert.deepEqual(p.host.data().storage, {}, 'the board is kept in memory only')
  await p.worker.deactivate()
})

test('events read only the bot list and open items, no more than every 15 seconds', async () => {
  const p = await plugin()
  await p.pass(0)
  const before = p.calls.length
  await p.event(); await p.pass(14000)
  assert.equal(p.calls.length, before, 'still inside the gap')
  await p.pass(1000)
  const made = p.calls.slice(before)
  assert.equal(made.length, 3)
  assert.ok(!made.some((k) => DETAIL.test(k)), made.join(' | '))
  await p.worker.deactivate()
})

test('a new Needs you item is counted and announced while a full read is still running', async () => {
  const p = await plugin()
  await p.pass(0)
  p.hold(DETAIL)
  await p.pass(60000)
  await p.ask()
  p.world.items.Quill.push(item(3, 'needs_you'))
  await p.event(); await p.pass(15000)
  assert.equal(p.notes.length, 1)
  assert.equal(p.bar.at(-1).text, '\u26F5\uFE0E 1')
  await p.worker.deactivate()
})

test('a full read that started earlier never puts back older items', async () => {
  const p = await plugin()
  await p.pass(0)
  p.hold(DETAIL)
  await p.pass(60000)
  await p.ask()
  p.world.items.Quill = [item(3, 'needs_you')]
  await p.event(); await p.pass(15000)
  p.release(); await tick()
  const a = await p.ask({ silent: true })
  assert.deepEqual(a.items.map((i: any) => i.number), [1, 3])
  assert.equal(a.items[0].workers[0].model, 'model-a', 'what the full read learned is kept')
  assert.equal(p.bar.at(-1).text, '\u26F5\uFE0E 1')
  assert.equal(p.notes.length, 1)
  await p.worker.deactivate()
})

test('marking a bot private drops the cache: the next answer is read again and names it hidden', async () => {
  const p = await plugin()
  await p.ask(); await tick()
  p.settings.privateBots = ['Quill']
  p.hold(DETAIL)
  const a = await p.ask()
  assert.deepEqual(a.hiddenBots, ['Quill'])
  assert.equal(a.detailsPending, true)
  assert.deepEqual(a.finished, [])
  p.release()
  await p.worker.deactivate()
})

test('a failed later stage or a failed refresh keeps the lanes and says so', async () => {
  const p = await plugin()
  await p.ask(); await tick()
  p.world.fail = /^bot list/
  await p.pass(60000)
  await p.event(); await p.pass(15000)
  const a = await p.ask({ silent: true })
  assert.equal(a.ok, true)
  assert.equal(a.items.length, 2)
  assert.equal(a.notUpdated, true)
  await p.worker.deactivate()
})

// ---- The panel ----
class Node_ {
  tag: string; className = ''; children: Node_[] = []; attrs: Record<string, string> = {}; handlers: Record<string, Function[]> = {}
  hidden = false; disabled = false; id = ''; title = ''; type = ''; tabIndex = 0; dataset: Record<string, string> = {}; style = { setProperty() {} }
  _text = ''
  constructor(tag: string) { this.tag = tag }
  get classList() { return { add: (c: string) => { this.className += ` ${c}` } } }
  get textContent(): string { return this.hidden ? '' : this._text + this.children.map((c) => c.textContent).filter(Boolean).join(' ') }
  set textContent(v: string) { this._text = v; this.children = [] }
  get lastChild() { return this.children[this.children.length - 1] }
  append(...n: Node_[]) { this.children.push(...n) }
  replaceChildren(...n: Node_[]) { this.children = n; this._text = '' }
  setAttribute(k: string, v: string) { this.attrs[k] = v }
  removeAttribute(k: string) { delete this.attrs[k] }
  addEventListener(t: string, f: Function) { (this.handlers[t] ??= []).push(f) }
  focus() {}
  click() { for (const f of this.handlers.click ?? []) f() }
  find(pred: (n: Node_) => boolean): Node_ | null { if (pred(this)) return this; for (const c of this.children) { const r = c.find(pred); if (r) return r } return null }
}
;(globalThis as any).document = { createElement: (t: string) => new Node_(t) }

const partial = { ok: true, fetchedAt: 1000, detailsPending: true, items: [{ id: 'u1', number: 1, bot: 'Alpha', title: 'Synthetic 1', name: 'Synthetic 1', status: 'planned', statusLabel: 'Planned', workers: [], pills: [] }], finished: [], finishedKnown: false, projects: [], projectsKnown: false, usage: [], usageKnown: false, bots: 1, botNames: ['Alpha'], hiddenBots: [], skippedBots: 0, hidden: 0, finishedHidden: 0 }

test('the panel draws the lanes of a partial answer and shows the rest as still being read', async () => {
  const root = new Node_('div')
  mount(root as any, strict(async (n: string) => (n === 'board.read' ? partial : { ok: false })))
  await tick()
  const said = root.textContent
  assert.match(said, /Synthetic 1/)
  assert.match(said, /Reading finished items/)
  assert.match(said, /still reading workers, projects, usage and Done/i)
  assert.doesNotMatch(said, /Nothing finished yet|could not be read/)
})

test('the panel reads Status only after the lanes show, and a change during a read is not lost', async () => {
  const asked: any[] = []
  let answer: (v: unknown) => void = () => {}
  let changed: () => void = () => {}
  mount(new Node_('div') as any, strict((n: string, input?: any) => (asked.push([n, input]), n === 'board.read' ? new Promise((r) => { answer = r }) : Promise.resolve({ ok: false }))), { subscribe: (_: string, f: () => void) => { changed = f } })
  await tick()
  assert.deepEqual(asked.map((a) => a[0]), ['board.read'])
  changed()
  answer(partial)
  await tick()
  const boards = asked.filter((a) => a[0] === 'board.read')
  assert.equal(boards.length, 2, 'read once more for the change')
  assert.deepEqual(boards[1][1], { silent: true })
  assert.ok(asked.some((a) => a[0] === 'workers.read'))
})

test('a later stage that fails leaves the lanes and calls the rest unread, not empty', async () => {
  const lanes = await (reads as any).readLanes(cli().run)
  const worker = await mountWorker({ default: createActivate({
    defaults: { read: async () => ({ privateBots: [], packs: {} }), publish: async () => false, projects: () => ({}) },
    read: async (...args: any[]) => { args[5](lanes); await tick(); throw Object.assign(new Error('cli_failed'), { code: 'cli_failed' }) },
    lanes: async () => lanes,
    agents: async () => ({ agentsByWorkspace: new Map() }),
    timers: { setTimer: () => 0, clearTimer() {} }
  } as any) }, { host: mockHost({}) })
  assert.equal((await worker.request('board.read') as any).detailsPending, true)
  await new Promise((r) => setTimeout(r, 100))
  const a: any = await worker.request('board.read', { silent: true })
  assert.equal(a.ok, true)
  assert.equal(a.items.length, 2)
  assert.equal(a.detailsFailed, true)
  assert.equal(a.detailsPending, undefined)
  assert.equal(a.finishedKnown, false)
  await worker.deactivate()
  const root = new Node_('div')
  mount(root as any, strict(async (n: string) => (n === 'board.read' ? a : { ok: false })))
  await tick()
  assert.match(root.textContent, /Finished items could not be read/)
  assert.doesNotMatch(root.textContent, /Nothing finished yet|still reading/)
})

test('finished items that could not be read are never shown as none finished', async () => {
  const c = cli()
  c.world.fail = /--status done/
  const board = { ok: true, fetchedAt: 100000, ...(await (reads as any).readBoard(c.run)) }
  assert.equal(board.finishedKnown, false)
  const root = new Node_('div')
  mount(root as any, strict(async (n: string) => (n === 'board.read' ? board : { ok: false })))
  await tick()
  assert.match(root.textContent, /Finished items could not be read\./)
  assert.doesNotMatch(root.textContent, /Nothing finished yet/)
  root.find((n) => n.tag === 'button' && n.textContent === 'Archive')!.click()
  assert.doesNotMatch(root.textContent, /Nothing finished more than/)
})

test('the first read after a start does not hold back a later Needs you alert', async () => {
  const p = await plugin({ hold: DETAIL })
  await p.pass(0)
  p.world.items.Quill.push(item(3, 'needs_you'))
  await p.event(); await p.pass(15000)
  assert.equal(p.notes.length, 1)
  p.release()
  await p.worker.deactivate()
})

test('usage history is still sampled from events, one command at most every five minutes', async () => {
  const p = await plugin()
  p.world.usage = { claude: { provider: 'claude', status: 'ok', session: { usedPercent: 40, resetsAt: 9e9 }, weekly: null } }
  await p.pass(0)
  const samples = () => (p.host.data().storage.usageHistory as any).providers.claude.length
  assert.equal(samples(), 1)
  const before = p.calls.length
  await p.event(); await p.pass(15000)
  assert.equal(p.calls.slice(before).filter((k) => k.startsWith('account')).length, 0)
  await p.event(); await p.pass(5 * 60 * 1000)
  assert.equal(p.calls.slice(before).filter((k) => k.startsWith('account')).length, 1)
  assert.equal(samples(), 2)
  await p.worker.deactivate()
})

test('the Status tab says how old the usage it shows is', async () => {
  const root = new Node_('div')
  const old = { ...partial, detailsPending: undefined, fetchedAt: 10 * 60000, detailsAt: 60000, finishedKnown: true, usageKnown: true, usage: [{ provider: 'claude', session: { usedPercent: 40, resetsAt: 9e9 }, weekly: null }] }
  mount(root as any, strict(async (n: string) => (n === 'board.read' ? old : { ok: false })))
  await tick()
  root.find((n) => n.tag === 'button' && n.textContent === 'Status')!.click()
  await tick()
  assert.match(root.textContent, /Usage as of /)
})

// ---- An item that leaves the open list is never just gone ----
const closed = (n: number, status = 'done') => ({ uid: `u${n}`, number: n, title: `Synthetic ${n}`, status, closedAt: 2000 + n, links: [] })
/** Closes Quill's items as Orca would: off the open list, onto the finished one. */
function close(p: any, ns: number[], status = 'done') {
  p.world.items.Quill = p.world.items.Quill.filter((i: any) => !ns.includes(i.number))
  p.world.done.Quill = [...(p.world.done.Quill ?? []), ...ns.map((n) => closed(n, status))]
}
/** A started plugin with its first full read done, at the moment events may be read again: within 30 s of it. */
async function started(quill = [item(2)]) {
  const p = await plugin()
  p.world.items.Quill = quill
  await p.pass(0); await tick()
  return p
}
async function event(p: any) { await p.event(); await p.pass(15000); await tick() }
const finishedIds = (a: any) => a.finished.map((i: any) => i.id)
/** What the worker holds, read without starting anything: the calls must not change. */
async function held(p: any) {
  const before = p.calls.length
  const a = await p.ask({ silent: true })
  assert.equal(p.calls.length, before, 'asking started a read')
  return a
}

test('an item finished within 30 s of a full read reaches Done with no click and no further event', async () => {
  const p = await started()
  const before = p.calls.length
  close(p, [2])
  await event(p)
  const made = p.calls.slice(before)
  assert.deepEqual(made.slice(3), ['bot list --json', 'bot item list --bot Quill --status done,canceled --limit 100 --json'])
  const a = await held(p)
  assert.ok(finishedIds(a).includes('u2'), 'in Done')
  assert.deepEqual(a.unconfirmed ?? [], [])
  await p.worker.deactivate()
})

test('a cancelled item arrives in Done as cancelled', async () => {
  const p = await started()
  close(p, [2], 'canceled')
  await event(p)
  assert.equal((await held(p)).finished.find((i: any) => i.id === 'u2')?.outcome, 'Cancelled')
  await p.worker.deactivate()
})

test('ten items closing together share one read of Done', async () => {
  const ns = [2, 3, 4, 5, 6, 7, 8, 10, 11, 12]
  const p = await started(ns.map((n) => item(n)))
  const before = p.calls.length
  close(p, ns)
  await event(p)
  assert.equal(p.calls.length - before, 5, p.calls.slice(before).join(' | '))
  const a = await held(p)
  assert.ok(ns.every((n) => finishedIds(a).includes(`u${n}`)))
  await p.worker.deactivate()
})

test('a catch-up read that fails once says so, then works by itself', async () => {
  const p = await started()
  close(p, [2])
  p.world.fail = /--status done/
  await event(p)
  const a = await held(p)
  assert.deepEqual(a.unconfirmed, [{ id: 'u2', bot: 'Quill' }])
  assert.ok(!finishedIds(a).includes('u2'), 'not guessed to be finished')
  p.world.fail = null
  await p.pass(5000); await tick()
  const b = await held(p)
  assert.ok(finishedIds(b).includes('u2'))
  assert.deepEqual(b.unconfirmed ?? [], [])
  await p.worker.deactivate()
})

test('with no panel open a catch-up that keeps failing gives up, and a panel asking tries once more', async () => {
  const p = await started()
  close(p, [2])
  p.world.fail = /--status done/
  await event(p)
  const before = p.calls.length
  for (let i = 0; i < 30; i += 1) await p.pass(60000)
  assert.equal(p.calls.slice(before).filter((k) => k.includes('--status done')).length, 2, 'two retries, then none')
  p.world.fail = null
  await p.ask({ silent: true }); await tick()
  const a = await held(p)
  assert.ok(finishedIds(a).includes('u2'))
  await p.worker.deactivate()
})

test('an item reopened while Done is being caught up stays open and out of Done', async () => {
  const p = await started()
  close(p, [2])
  p.hold(/--status done/)
  await event(p)
  p.world.items.Quill = [item(2)]
  p.world.done.Quill = []
  await event(p)
  p.release(); await tick()
  const a = await p.ask({ silent: true })
  assert.ok(a.items.some((i: any) => i.id === 'u2'))
  assert.ok(!finishedIds(a).includes('u2'))
  assert.deepEqual(a.unconfirmed ?? [], [])
  await p.worker.deactivate()
})

test('a full read that listed Done before the item closed never takes it out again', async () => {
  const p = await started()
  p.hold(/^account/)
  await p.pass(60000)
  await p.ask()
  close(p, [2])
  p.hold(/nothing/)
  await event(p)
  p.release(); await tick()
  const a = await held(p)
  assert.ok(finishedIds(a).includes('u2'))
  assert.deepEqual(a.unconfirmed ?? [], [])
  await p.worker.deactivate()
})

test('a project known only from the project list keeps its pill through an event', async () => {
  const p = await plugin()
  p.world.projects = [{ id: 'p1', displayName: 'Tide' }]
  p.world.items.Quill = [{ ...item(2), title: 'tide: Synthetic 2' }]
  await p.pass(0); await tick()
  const pills = async () => (await held(p)).items.find((i: any) => i.id === 'u2').pills
  assert.deepEqual(await pills(), ['Tide'])
  await event(p)
  assert.deepEqual(await pills(), ['Tide'])
  await p.worker.deactivate()
})

// The cache alone, with stand-in reads.
function cache() {
  const lanes = (...ids: string[]) => ({ detailsPending: true, items: ids.map((id) => ({ id, bot: 'Quill', name: id, workers: [] })), botNames: ['Quill'], finished: [], finishedKnown: false })
  const full = (open: string[], done: string[]) => ({ ...lanes(...open), detailsPending: undefined, projects: [], finished: done.map((id) => ({ id, bot: 'Quill', name: id, closedAt: 1, number: 1 })), finishedKnown: true })
  const w = { t: 100000, open: ['a'], done: [] as string[], failFull: false, failDone: false, holdFull: false, doneReads: 0, go: () => {} }
  const timers: { at: number; fn: () => unknown }[] = []
  const c = createBoardCache({
    now: () => w.t,
    later: (fn: () => unknown, ms: number) => timers.push({ at: w.t + ms, fn }),
    full: async (onLanes: any) => {
      onLanes(lanes(...w.open))
      if (w.holdFull) await new Promise<void>((go) => { w.go = go })
      if (w.failFull) throw new Error('x')
      return full(w.open, w.done)
    },
    light: async () => lanes(...w.open),
    closed: async () => {
      w.doneReads += 1
      if (w.failDone) return { finished: [], finishedKnown: false }
      return full([], w.done)
    },
    finish: async (b: any) => ({ ...b, fetchedAt: w.t }),
    dress: (b: any) => ({ ...b, fetchedAt: w.t }),
    onLanes: async () => {}, onBoard: () => {}, failure: () => ({ ok: false })
  } as any)
  return { c, w, async pass(ms: number) { w.t += ms; for (const x of timers.filter((x) => x.at <= w.t)) { timers.splice(timers.indexOf(x), 1); void x.fn() } await tick() } }
}
const peek = (c: any) => c.read({ silent: true, privateNames: [] })

test('cache: what left is named until Done is read again, and Done is retried after a failure', async () => {
  const { c, w, pass } = cache()
  await peek(c); await tick()
  w.open = []; w.done = ['a']; w.failDone = true
  await pass(1000); await c.background([]); await tick()
  const a = await peek(c)
  assert.deepEqual(a.unconfirmed, [{ id: 'a', bot: 'Quill' }])
  assert.deepEqual(a.finished, [])
  w.failDone = false
  await pass(5000)
  const b = await peek(c)
  assert.deepEqual(b.finished.map((i: any) => i.id), ['a'])
  assert.deepEqual(b.unconfirmed ?? [], [])
  assert.equal(w.doneReads, 2)
})

test('cache: another item leaving does not wait behind a long retry', async () => {
  const { c, w, pass } = cache()
  w.open = ['a', 'b']
  await peek(c); await tick()
  w.open = ['b']; w.done = ['a']; w.failDone = true
  await pass(1000); await c.background([]); await tick()
  await pass(5000)
  assert.equal(w.doneReads, 2, 'the next try is 30 s away')
  w.open = []; w.done = ['a', 'b']; w.failDone = false
  await pass(10000); await c.background([]); await tick()
  assert.deepEqual((await peek(c)).finished.map((i: any) => i.id).sort(), ['a', 'b'])
})

test('cache: a retry after a failed detail stage says it is reading, not that it failed', async () => {
  const { c, w, pass } = cache()
  w.failFull = true
  await peek(c); await tick()
  assert.equal((await peek(c)).detailsFailed, true)
  w.failFull = false; w.holdFull = true
  await pass(5 * 60000)
  const a = await c.read({ privateNames: [] })
  assert.equal(a.detailsFailed, undefined)
  assert.equal(a.detailsPending, true)
  w.go(); await tick()
})

// The panel.
const gone = () => ({ ...partial, detailsPending: undefined, finishedKnown: true, usageKnown: true, bots: 2, botNames: ['Alpha', 'Quill'], hiddenBots: ['Alpha'], unconfirmed: [{ id: 'x1', bot: 'Quill' }, { id: 'x2', bot: 'Alpha' }] })

test('the Board and Archive say an item left and Done has not been read again, leaving hidden bots out', async () => {
  const root = new Node_('div')
  const asked: any[] = []
  const timers: Function[] = []
  mount(root as any, strict(async (n: string, input?: any) => (asked.push([n, input]), n === 'board.read' ? gone() : { ok: false })), { every: (f: Function, ms: number) => (ms >= 60000 && timers.push(f), {}) } as any)
  await tick()
  const said = /1 item left the open list\. Done has not been read again yet\./
  assert.match(root.textContent, said)
  const reads = () => asked.filter((a) => a[0] === 'board.read').length
  const before = reads()
  timers[0](); await tick()
  assert.equal(reads(), before + 1, 'the timer asks again')
  root.find((n) => n.tag === 'button' && n.textContent === 'Archive')!.click()
  assert.match(root.textContent, said)
})

test('a bot page says so for its own bot only', async () => {
  const data = gone()
  const said = (bot: string) => botPageView({ page: { bot, tab: 'work', cache: {} }, data: { ...data, finished: [] }, request: strict(async () => ({ ok: false })), onOpen() {} } as any).textContent
  assert.match(said('Quill'), /1 item left the open list/)
  assert.doesNotMatch(said('Other'), /left the open list/)
})

// An item that a later read of Done does not list: not finished as far as anyone knows.
const OPEN_AGAIN = ['bot list --json', 'bot item list --bot Alpha --limit 100 --json', 'bot item list --bot Quill --limit 100 --json']
const DONE_AGAIN = ['bot list --json', 'bot item list --bot Quill --status done,canceled --limit 100 --json']
/** Off the open list, and on no finished one. */
const vanish = (p: any, ns: number[]) => { p.world.items.Quill = p.world.items.Quill.filter((i: any) => !ns.includes(i.number)) }

test('an item reopened while Done was being read is back in its lane with no later event', async () => {
  const p = await started()
  vanish(p, [2])
  p.hold(/--status done/)
  const before = p.calls.length
  await event(p)
  p.world.items.Quill = [item(2)]
  p.release(); await tick()
  assert.deepEqual(p.calls.slice(before), [...OPEN_AGAIN, ...DONE_AGAIN, ...OPEN_AGAIN])
  const a = await held(p)
  assert.ok(a.items.some((i: any) => i.id === 'u2'))
  assert.deepEqual(a.unconfirmed ?? [], [])
  await p.worker.deactivate()
})

test('of two items leaving together, the one Done does not list is still named', async () => {
  const p = await started([item(2), item(3)])
  close(p, [2])
  vanish(p, [3])
  await event(p)
  const a = await held(p)
  assert.ok(finishedIds(a).includes('u2'))
  assert.deepEqual(a.unconfirmed, [{ id: 'u3', bot: 'Quill', unlisted: true }])
  await p.worker.deactivate()
})

test('an item in neither list is named, is read for once, and clears at the next full read', async () => {
  const p = await started()
  vanish(p, [2])
  const before = p.calls.length
  await event(p)
  assert.deepEqual(p.calls.slice(before), [...OPEN_AGAIN, ...DONE_AGAIN, ...OPEN_AGAIN])
  assert.deepEqual((await held(p)).unconfirmed, [{ id: 'u2', bot: 'Quill', unlisted: true }])
  for (let i = 0; i < 30; i += 1) await p.pass(1000)
  await held(p)
  for (let i = 0; i < 30; i += 1) await p.pass(60000)
  assert.equal(p.calls.length, before + 8, 'nothing reads for it again by itself')
  await p.ask({ silent: true }); await tick()
  assert.ok(p.calls.slice(before + 8).includes('project list --json'), 'a full read')
  assert.deepEqual((await held(p)).unconfirmed ?? [], [])
  await p.worker.deactivate()
})

test('an item missing from a finished list with hidden rows is not called gone', async () => {
  const p = await started()
  vanish(p, [2])
  p.world.done.Quill = [{ uid: 'u7', number: 7, title: 'Odd status', status: 'surprise', links: [] }]
  await event(p)
  assert.deepEqual((await held(p)).unconfirmed, [{ id: 'u2', bot: 'Quill', unlisted: true, partial: true }])
  await p.worker.deactivate()
})

test('the panel says what is true of an item Done does not list, and does not keep asking', async () => {
  const data = { ...gone(), hiddenBots: [], unconfirmed: [{ id: 'x1', bot: 'Quill', unlisted: true }, { id: 'x2', bot: 'Alpha', unlisted: true, partial: true }] }
  const root = new Node_('div')
  let reads = 0
  const timers: Function[] = []
  mount(root as any, strict(async (n: string) => (n === 'board.read' ? (reads += 1, data) : { ok: false })), { every: (f: Function, ms: number) => (ms >= 60000 && timers.push(f), {}) } as any)
  await tick()
  assert.match(root.textContent, /1 item left the open list and is not in Done\. It may have been moved or hidden\./)
  assert.match(root.textContent, /1 item left the open list and was not found in the part of Done that was read\./)
  assert.doesNotMatch(root.textContent, /has not been read again/)
  const before = reads
  timers[0](); await tick()
  assert.equal(reads, before)
})
