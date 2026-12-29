import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { createActivate } from '../worker.mjs'
import * as reads from './read.mjs'
import { mount } from './render.js'

// Synthetic data only. The real read code runs against a fake command line, never the real Orca.
const ok = (result: object) => JSON.stringify({ ok: true, result })
const link = (ref: string) => ({ kind: 'dispatch', ref, latest: ref, state: 'working', agent: 'claude' })
const item = (n: number, status = 'planned', links: any[] = []) => ({ uid: `u${n}`, number: n, title: `Synthetic ${n}`, status, chat: { kind: 'chat' }, links })
const DETAIL = /^(orchestration|account|project|agent|bot work)|--status done/

function cli() {
  const world = { usage: {} as object, items: { Alpha: [item(1, 'in_progress', [link('ctx_1')])], Quill: [item(2)] } as Record<string, any[]>, fail: null as RegExp | null }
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
      const rows = done ? [{ uid: `f-${name}`, number: 9, title: `Done ${name}`, status: 'done', closedAt: 1000, links: [] }] : world.items[name]
      out = ok({ botId: name === 'Alpha' ? 'b1' : 'b2', botName: name, items: rows })
    } else if (k === 'account list --json') out = ok({ rateLimits: world.usage })
    else if (k === 'project list --json') out = ok({ projects: [] })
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
  mount(root as any, async (n: string) => (n === 'board.read' ? partial : { ok: false }))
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
  mount(new Node_('div') as any, (n: string, input?: any) => (asked.push([n, input]), n === 'board.read' ? new Promise((r) => { answer = r }) : Promise.resolve({ ok: false })), { subscribe: (_: string, f: () => void) => { changed = f } })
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
  mount(root as any, async (n: string) => (n === 'board.read' ? a : { ok: false }))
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
  mount(root as any, async (n: string) => (n === 'board.read' ? board : { ok: false }))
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
  mount(root as any, async (n: string) => (n === 'board.read' ? old : { ok: false }))
  await tick()
  root.find((n) => n.tag === 'button' && n.textContent === 'Status')!.click()
  await tick()
  assert.match(root.textContent, /Usage as of /)
})
