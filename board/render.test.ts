import { strict } from './teststand.ts'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createActivate } from '../worker.mjs'
import { readBoard, readDone, readItem } from './read.mjs'
import { DONE_MS, mount, until } from './render.js'
import { readTitle } from './normalize.mjs'

// These mounts must not read the settings file in the real home folder.
const settingsStub = { read: async () => ({ privateBots: [] as string[], packs: {} }), publish: async () => false, projects: () => ({}) }

// A minimal DOM, just enough for render.js. Synthetic data only.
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
const settle = () => new Promise((r) => setTimeout(r, 150))
const refreshOf = (root: Node_) => root.find((n) => n.tag === 'button' && n.className.includes('refresh') && n.textContent === 'Refresh')!

// The exact CLI envelopes the plugin reads, with invented values.
const bots = { ok: true, result: { bots: [{ id: 'b1', name: 'Alpha' }, { id: 'b2', name: 'Beta' }], unreachable: [] } }
const link = (ref: string, agent: string) => ({ kind: 'dispatch', ref, state: 'working', agent, host: null, pr: null, latest: null })
const item = (n: number, status: string, links: any[], question: any = null) => ({ uid: `u${n}`, number: n, title: `Synthetic title ${n}`, status, chat: { id: 'c', kind: 'home' }, question, wait: null, madeBy: null, links })
const win = (p: number, at: number) => ({ usedPercent: p, windowMinutes: 300, resetsAt: at, resetDescription: '13:00' })
const accounts = { ok: true, result: { rateLimits: {
  claude: { provider: 'claude', status: 'ok', session: win(36, 1797858000000), weekly: win(51, 1798005600000), extraUsage: { spent: 0 } },
  codex: { provider: 'codex', status: 'ok', session: win(100, 1797863762000), weekly: win(72, 1798325860000) },
  gemini: { provider: 'gemini', session: null, weekly: null, status: 'unavailable' }
} } }
const DAY = 86400000
const ago = (days: number) => Date.now() - days * DAY
const closed = (n: number, status: string, closedAt: number) => ({ uid: `u${n}`, number: n, title: `Synthetic title ${n}`, status, closedAt, chat: { id: 'c', kind: 'home' }, links: [] })
// The exact shape of `orca bot item show <uid> --json`, with invented values.
const showAnswer = (uid: string) => ({ ok: true, result: { item: { uid, number: 1, owner: { botId: 'b1', name: 'Alpha' }, assignee: { kind: 'bot', botId: 'b1', name: 'Alpha' }, title: 'Synthetic title 1', description: 'Synthetic description', doneMeans: 'Synthetic done means', status: 'in_progress', chat: { id: 'c', kind: 'home', title: 'Home' }, madeBy: null, question: null, closeNote: null, wait: null, links: [{ kind: 'dispatch', ref: 'ctx_1', latest: null, title: 'Synthetic worker task', state: 'working', agent: 'claude', host: null, startedAt: 1797800000000, settledAt: null, report: null, reason: null, pr: null }, { kind: 'pr', ref: 'org/repo#2', pr: { shown: true, ref: 'org/repo#2', number: 2, url: 'https://github.com/org/repo/pull/2', state: 'open', checks: 'pending', review: null, title: 'x', checkedAt: 1 } }, { kind: 'pr', ref: 'o/r#3', pr: { shown: true, ref: 'o/r#3', number: 3, url: 'https://evil.example/pull/3', state: 'open' } }], version: 3, lastEventId: 'e3', snoozedUntil: null, lastActivityAt: 1797800300000, createdAt: 1797800000000, updatedAt: 1797800300000, closedAt: null }, events: [{ id: 'e1', kind: 'made', actor: { kind: 'bot', botId: 'b1' }, data: { title: 'x', status: 'planned', doneMeans: 'y' }, at: 1797800000000 }, { id: 'e2', kind: 'commented', actor: { kind: 'bot', botId: 'b1' }, data: { text: 'Synthetic comment' }, at: 1797800200000 }, { id: 'e4', kind: 'commented', actor: { kind: 'owner', device: 'd' }, data: { text: 'Owner words' }, at: 1797800250000 }, { id: 'e3', kind: 'status', actor: { kind: 'bot', botId: 'b1' }, data: { from: 'planned', to: 'in_progress', note: 'Synthetic note' }, at: 1797800300000 }] } })
const cli = async (args: string[]) => {
  const k = args.join(' ')
  if (k === 'bot list --json') return JSON.stringify(bots)
  if (k === 'account list --json') return JSON.stringify(accounts)
  if (k.startsWith('orchestration worker-show')) return JSON.stringify({ ok: true, result: { dispatchId: args[3], settings: { configured: { model: 'model-a' } }, workspace: '/a/b/ws-one' } })
  if (k.startsWith('bot item show ')) return JSON.stringify(showAnswer(args[3]))
  const alpha = k.includes('--bot Alpha')
  if (k.includes('--status done,canceled')) {
    return JSON.stringify(alpha
      ? { ok: true, result: { botId: 'b1', botName: 'Alpha', items: [closed(5, 'done', ago(0.01)), closed(6, 'canceled', ago(0.02)), closed(7, 'done', ago(3))], counts: { in_progress: 1, needs_you: 1, done: 2, canceled: 1 } } }
      : { ok: true, result: { botId: 'b2', botName: 'Beta', items: [closed(8, 'done', ago(31))], counts: { planned: 1, waiting: 1, done: 1 } } })
  }
  if (alpha) return JSON.stringify({ ok: true, result: { botId: 'b1', botName: 'Alpha', items: [item(1, 'in_progress', [link('ctx_1', 'claude')]), item(2, 'needs_you', [], { text: 'q?' })], counts: { in_progress: 1, needs_you: 1, done: 2, canceled: 1 } } })
  return JSON.stringify({ ok: true, result: { botId: 'b2', botName: 'Beta', items: [item(3, 'planned', []), item(4, 'waiting', [link('ctx_4', 'codex')])], counts: { planned: 1, waiting: 1, done: 1 } } })
}
// The panel also reads the Status page when it opens. No test here may reach the real Orca.
const offline = async (): Promise<string> => { throw Object.assign(new Error('offline'), { code: 'cli_missing' }) }
test('Board refresh keeps the scroll position at each redraw while applying new data', async () => {
  const root = new Node_('div')
  const item = { id: 'fixture', number: 1, bot: 'Alpha', title: 'Before', status: 'planned', links: [], workers: [], projects: [] }
  const data = { ok: true, items: [item], finished: [], finishedKnown: true, usage: [], usageKnown: true, bots: 1, botNames: ['Alpha'], fetchedAt: 1 }
  let next = Promise.resolve(data)
  let changed = () => {}
  mount(root as any, strict(async (name: string) => name === 'board.read' ? next : { ok: false }), { subscribe: (_event, handler) => { changed = handler } })
  await settle()
  const board = root.find(n => n.className === 'board')!
  const page = { scrollTop: 900 }
  const doc = document as any
  doc.scrollingElement = page
  const replace = board.replaceChildren.bind(board)
  // Model the browser clamping the page when laying out the Board without the lists.
  board.replaceChildren = (...children) => {
    replace(...children)
    if (!children.length) page.scrollTop = 0
  }
  try {
    changed()
    await settle()
    assert.equal(page.scrollTop, 900)

    let reply!: (answer: typeof data) => void
    next = new Promise(resolve => { reply = resolve })
    refreshOf(root).click()
    assert.equal(page.scrollTop, 900)
    page.scrollTop = 440
    reply({ ...data, items: [{ ...item, title: 'After' }] })
    await settle()
    assert.equal(page.scrollTop, 440)
    assert.ok(board.textContent.includes('After'))

    archiveOf(root).click()
    assert.equal(page.scrollTop, 0)
    refreshOf(root).click()
    await settle()
    assert.equal(page.scrollTop, 0)
  } finally {
    delete doc.scrollingElement
  }
})

test('typing in the Board search never hides the box, and keeps the page where it is', async () => {
  const root = new Node_('div')
  const item = { id: 'fixture', number: 1, bot: 'Alpha', title: 'Synthetic task', status: 'planned', links: [], workers: [], projects: [] }
  const data = { ok: true, items: [item], finished: [], finishedKnown: true, usage: [], usageKnown: true, bots: 1, botNames: ['Alpha'], fetchedAt: 1 }
  mount(root as any, strict(async (name: string) => (name === 'board.read' ? data : { ok: false })))
  await settle()
  const search: any = root.find((n) => n.className === 'search')!
  const board = root.find((n) => n.className === 'board')!
  // A real browser drops focus when the box is hidden, even if it is shown again at once.
  const hides: boolean[] = []
  let hidden = false
  Object.defineProperty(search, 'hidden', { get: () => hidden, set: (v: boolean) => { if (v) hides.push(v); hidden = v } })
  const page = { scrollTop: 40 }
  const doc = document as any
  doc.scrollingElement = page
  const replace = board.replaceChildren.bind(board)
  board.replaceChildren = (...children) => {
    replace(...children)
    if (!children.length) page.scrollTop = 0
  }
  try {
    for (const value of ['t', 'ta']) {
      search.value = value
      for (const f of search.handlers.input) f()
    }
    assert.equal(hides.length, 0)
    assert.equal(page.scrollTop, 40)
    archiveOf(root).click()
    assert.equal(search.hidden, true)
  } finally {
    delete doc.scrollingElement
  }
})

test('typing in the Board search brings the box out from under the header, and a refresh does not move it', async () => {
  const root = new Node_('div')
  const data = { ok: true, items: [], finished: [], finishedKnown: true, usage: [], usageKnown: true, bots: 1, botNames: ['Alpha'], fetchedAt: 1 }
  let changed = () => {}
  mount(root as any, strict(async (name: string) => (name === 'board.read' ? data : { ok: false })), { subscribe: (_event, handler) => { changed = handler } })
  await settle()
  const search: any = root.find((n) => n.className === 'search')!
  const head: any = root.find((n) => n.className === 'head')!
  head.offsetHeight = 89
  const shown: any[] = []
  search.scrollIntoView = (how: unknown) => shown.push([search.style.scrollMarginTop, how])
  search.value = 's'
  for (const f of search.handlers.input) f()
  assert.deepEqual(shown, [['97px', { block: 'nearest' }]])
  changed()
  await settle()
  assert.equal(shown.length, 1)
})

test('off the Status tab, board changes read Status at most once a minute, and the timer catches up', async () => {
  let now = 1_000_000
  let reads = 0
  let changed: () => void = () => {}
  const ticks: [Function, number][] = []
  const board = { ok: true, items: [], finished: [], finishedKnown: true, usage: [], usageKnown: true, bots: 1, botNames: ['Alpha'], skippedBots: 0, hidden: 0, finishedHidden: 0, fetchedAt: 1, workersRead: 0, workersTotal: 0 }
  const root = new Node_('div')
  mount(root as any, strict(async (n: string) => (n === 'workers.read' ? ((reads += 1), { ok: false }) : board)), { now: () => now, subscribe: (_: string, f: () => void) => { changed = f }, every: ((f: Function, ms: number) => { ticks.push([f, ms]) }) as any })
  const tick = () => ticks.find(([, ms]) => ms === 60000)![0]()
  await settle()
  assert.equal(reads, 1, 'once on open, for the tab count')
  for (let i = 0; i < 5; i += 1) { now += 5000; changed() }
  await settle()
  assert.equal(reads, 1)
  now += 40000
  tick()
  await settle()
  assert.equal(reads, 2, 'the skipped changes are read')
  tick()
  await settle()
  assert.equal(reads, 2, 'nothing changed since')
  switchOf(root, 'Work').click()
  changed()
  await settle()
  assert.equal(reads, 4, 'on Status every change is read')
})

const all = (root: Node_, pred: (n: Node_) => boolean) => { const out: Node_[] = []; const walk = (n: Node_) => { if (pred(n)) out.push(n); n.children.forEach(walk) }; walk(root); return out }
const switchOf = (root: Node_, label: string) => root.find((n) => n.tag === 'button' && n.className.includes('view') && (n.textContent === label || n.textContent.startsWith(`${label} `)))!
/** The Archive is opened from the Done heading on the Board. */
const archiveOf = (root: Node_) => root.find((n) => n.tag === 'button' && n.className.includes('done-archive'))!

test('the real worker answer renders four lanes, the Done list and usage, with no unknowns', async () => {
  const worker = await mountWorker({ default: createActivate({ defaults: settingsStub, run: offline, read: () => readBoard(cli) }) }, { host: mockHost({}) })
  const root = new Node_('div')
  mount(root as any, strict(() => worker.request('board.read')))
  await settle()
  const text = root.textContent
  assert.ok(!text.includes('Reading the open items'))
  for (const t of ['Planned', 'In progress', 'Waiting', 'Needs you', 'Done', 'Synthetic title 1', 'Synthetic title 2', 'Synthetic title 3', 'Synthetic title 4', 'Alpha', 'Beta', '4 open · 2 bots']) assert.ok(text.includes(t), t)
  assert.ok(root.find((n) => n.attrs['aria-label'] === 'Question for you'))
  // Workers and the chat are on the item page, not the card.
  for (const t of ['model-a', 'ws-one', 'Home chat', 'Working']) assert.ok(!text.includes(t), t)
  // Done list: recent items for every bot, cancelled marked; older ones are not on the board.
  const lane = root.find((n) => n.className === 'done')!.textContent
  assert.ok(lane.includes('Older work is in Archive'))
  assert.ok(lane.includes('Synthetic title 5') && lane.includes('Synthetic title 6') && lane.includes('Cancelled'))
  assert.ok(!text.includes('Synthetic title 7') && !text.includes('Synthetic title 8'))
  assert.equal(root.find((n) => n.id === 'tab-done'), null)
  // Every column is on the page at both widths, in this order; there is no tab switcher.
  assert.deepEqual(all(root, (n) => n.className === 'lane').map((n) => n.dataset.lane), ['planned', 'in_progress', 'waiting', 'needs_you'])
  // Usage is on its own page, not the board: one card per provider Orca reports, tied to no item.
  assert.equal(root.find((n) => n.className === 'usage'), null)
  switchOf(root, 'Usage').click()
  const usage = root.find((n) => n.className === 'usage')!.textContent
  assert.ok(usage.includes('claude') && usage.includes('Session 36%') && usage.includes('Week 51%') && usage.includes('codex') && usage.includes('Session 100%') && usage.includes('resets'))
  assert.ok(!usage.includes('gemini'))
  // Nothing Orca does not provide is shown.
  for (const t of ['unknown', 'Unknown', 'Tokens', 'Cost', 'Quota', 'No linked workers', 'Type', 'model model-a']) assert.ok(!text.includes(t), t)
  switchOf(root, 'Board').click()
  assert.equal(root.find((n) => n.className.includes('card'))?.tag, 'article')
  assert.equal(refreshOf(root).disabled, false)
  await worker.deactivate()
})

test('the Board tab counts the Needs you items the board shows, and has no badge at zero', async () => {
  const need = (n: number, bot: string, status = 'needs_you') => ({ id: `u${n}`, number: n, bot, title: `Synthetic ${n}`, status, links: [], workers: [], projects: [] })
  let items = [need(1, 'Alpha'), need(2, 'Alpha'), need(3, 'Beta', 'planned')]
  let changed: () => void = () => {}
  const root = new Node_('div')
  mount(root as any, strict(async (n: string) => (n === 'workers.read' ? { ok: false } : { ok: true, items, finished: [], finishedKnown: true, usage: [], usageKnown: true, bots: 2, botNames: ['Alpha', 'Beta'], hiddenBots: ['Beta'], skippedBots: 0, hidden: 0, finishedHidden: 0, fetchedAt: 1, workersRead: 0, workersTotal: 0 })), { subscribe: (_: string, f: () => void) => { changed = f } })
  await settle()
  const tab = switchOf(root, 'Board')
  assert.equal(tab.textContent, 'Board 2')
  assert.equal(tab.attrs['aria-label'], 'Board, 2 items need you')
  // It follows the board while another view is open.
  archiveOf(root).click()
  items = [need(3, 'Beta', 'planned')]
  changed()
  await settle()
  assert.equal(tab.textContent, 'Board')
  assert.equal(tab.attrs['aria-label'], undefined)
})

test('Archive lists finished items older than the cutoff, newest first, with outcome and date', async () => {
  const worker = await mountWorker({ default: createActivate({ defaults: settingsStub, run: offline, read: () => readBoard(cli) }) }, { host: mockHost({}) })
  const root = new Node_('div')
  mount(root as any, strict(() => worker.request('board.read')))
  await settle()
  assert.deepEqual(all(root, (n) => n.tag === 'button' && n.className.includes('view')).map((b) => b.textContent), ['Board 1', 'Work', 'Usage 1', 'Bots'])
  archiveOf(root).click()
  const rows = root.find((n) => n.className === 'archive')!
  const list: Node_[] = []
  const collect = (n: Node_) => { if (n.className === 'archive-item') list.push(n); n.children.forEach(collect) }
  collect(rows)
  assert.deepEqual(list.map((r) => r.find((n) => n.className === 'id')!.textContent), ['#7', '#8'])
  // Grouped by day: each finished day is its own group with a heading.
  assert.equal(rows.find((n) => n.className === 'archive-groups')!.children.length, 2)
  assert.ok(list[0].textContent.includes('Synthetic title 7') && list[0].textContent.includes('Alpha') && list[0].textContent.includes('Done'))
  assert.ok(rows.textContent.includes('2'))
  assert.ok(!root.textContent.includes('Synthetic title 5'))
  assert.equal(root.find((n) => n.className === 'usage'), null)
  switchOf(root, 'Board').click()
  assert.ok(root.find((n) => n.className === 'done')!.textContent.includes('Synthetic title 5'))
  await worker.deactivate()
})

test('a request that never answers ends in an error with Refresh usable', async () => {
  const root = new Node_('div')
  mount(root as any, strict(() => new Promise(() => {})), { timeoutMs: 20 })
  await new Promise((r) => setTimeout(r, 60))
  assert.ok(root.textContent.includes('took too long'))
  assert.ok(!root.textContent.includes('Reading the open items'))
  assert.equal(refreshOf(root).disabled, false)
})

test('a rejected request and an answer that breaks rendering both end in an error', async () => {
  const a = new Node_('div')
  mount(a as any, strict(async () => { throw new Error('boom') }))
  await settle()
  assert.ok(a.textContent.includes('could not reach'))
  const b = new Node_('div')
  const broken = { ok: true, items: [{ id: 'x', number: 1, status: 'planned', statusLabel: 'Planned', title: 't', workers: [] }], bots: 1, usage: [], finished: null, hidden: 0, fetchedAt: 1 }
  mount(b as any, strict(async () => broken))
  await settle()
  assert.ok(b.textContent.includes('could not be shown'))
  assert.equal(refreshOf(b).disabled, false)
})

const buttonWith = (root: Node_, text: string) => root.find((n) => n.tag === 'button' && n.textContent.startsWith(text))!

test('clicking a card reads that item on demand and shows its real fields, then Back returns', async () => {
  const asked: string[] = []
  const worker = await mountWorker({ default: createActivate({ defaults: settingsStub, run: offline, read: () => readBoard(cli), readOne: (uid: string) => (asked.push(uid), readItem(uid, cli)) }) }, { host: mockHost({}) })
  const root = new Node_('div')
  const opened: string[] = []
  mount(root as any, strict((name: string, input?: any) => worker.request(name, input)), { openExternal: async (url: string) => (opened.push(url), { opened: true }) })
  await settle()
  assert.deepEqual(asked, []) // nothing is read per item up front
  buttonWith(root, 'Synthetic title 1').click()
  await settle()
  assert.deepEqual(asked, ['u1'])
  const text = root.textContent
  for (const t of ['#1', 'Synthetic title 1', 'Alpha', 'In progress', 'Synthetic done means', 'Synthetic description', 'Home chat', 'Claude model-a', 'Working', 'Synthetic worker task', 'ws-one', 'Synthetic comment', 'Planned', 'In progress', 'Synthetic note', 'Back to Board', 'You', 'owner']) assert.ok(text.includes(t), t)
  assert.ok(text.indexOf('Synthetic comment') < text.indexOf('Synthetic note')) // oldest first, as in Orca
  assert.ok(root.find((n) => n.id === 'activity-order')!.textContent.includes('Oldest first'))
  root.find((n) => n.id === 'activity-order')!.click()
  assert.ok(root.textContent.indexOf('Synthetic note') < root.textContent.indexOf('Synthetic comment')) // and the button flips it
  root.find((n) => n.id === 'activity-order')!.click()
  // Only the github.com pull request link is offered; it opens through the host on a click.
  assert.ok(!text.includes('evil.example'))
  const byLabel = (l: string) => root.find((n) => n.tag === 'button' && n.attrs['aria-label'] === l)
  const pr = byLabel('Open org/repo#2 on GitHub')!
  assert.equal(byLabel('Open o/r#3 on GitHub'), null)
  pr.click()
  await settle()
  assert.deepEqual(opened, ['https://github.com/org/repo/pull/2'])
  buttonWith(root, '← Back').click()
  assert.ok(root.textContent.includes('Synthetic title 2'))
  assert.ok(!root.textContent.includes('Synthetic done means'))
  await worker.deactivate()
})

test('an item the board did not list is refused and a failed read shows an error with Try again', async () => {
  const worker = await mountWorker({ default: createActivate({ defaults: settingsStub, run: offline, read: () => readBoard(cli), readOne: async () => { throw Object.assign(new Error('x'), { code: 'cli_failed' }) } }) }, { host: mockHost({}) })
  assert.equal(((await worker.request('item.read', { uid: 'nope' })) as any).code, 'not_listed')
  const root = new Node_('div')
  mount(root as any, strict((name: string, input?: any) => worker.request(name, input)))
  await settle()
  buttonWith(root, 'Synthetic title 1').click()
  await settle()
  assert.ok(root.textContent.includes('could not read that'))
  assert.ok(buttonWith(root, 'Try again'))
  await worker.deactivate()
})

test('Show workspace appears only for a worker whose workspace resolves to a real id, and opens exactly that', async () => {
  const host = mockHost({ results: { 'workspace.list': { workspaces: [{ id: 'ws-id-1', kind: 'worktree', name: 'ws-one', path: 'C:\\a\\b\\WS-One', branch: null, hostId: null }], truncated: false }, 'workspace.open': { opened: true } } })
  const readOne = (uid: string, _run: unknown, paths: Map<string, string>) => readItem(uid, async (a: string[]) => { const j = JSON.parse(await cli(a)); if (a[0] === 'orchestration') j.result.workspace = 'c:/a/b/ws-one/'; return JSON.stringify(j) }, paths)
  const worker = await mountWorker({ default: createActivate({ defaults: settingsStub, run: offline, read: () => readBoard(cli), readOne }) }, { host })
  const root = new Node_('div')
  mount(root as any, strict((name: string, input?: any) => worker.request(name, input)))
  await settle()
  buttonWith(root, 'Synthetic title 1').click()
  await settle()
  const show = buttonWith(root, 'Show workspace')
  assert.ok(show)
  assert.ok(!root.textContent.includes('ws-id-1') && !root.textContent.includes('C:'))
  show.click()
  await settle()
  assert.deepEqual(host.callsOf('workspace.open'), [{ workspaceId: 'ws-id-1' }])
  // A request the last item.read did not resolve opens nothing.
  const refused: any = await worker.request('workspace.open', { uid: 'u1', ref: 'other' })
  assert.equal(refused.ok, false)
  assert.equal(host.callsOf('workspace.open').length, 1)
  await worker.deactivate()
})

test('no Show workspace button when no listed workspace sits at the worker path', async () => {
  const host = mockHost({ results: { 'workspace.list': { workspaces: [{ id: 'z', kind: 'folder', name: 'x', path: '/elsewhere', branch: null, hostId: null }], truncated: false } } })
  const worker = await mountWorker({ default: createActivate({ defaults: settingsStub, run: offline, read: () => readBoard(cli), readOne: (uid: string, _r: unknown, paths: Map<string, string>) => readItem(uid, cli, paths) }) }, { host })
  const root = new Node_('div')
  mount(root as any, strict((name: string, input?: any) => worker.request(name, input)))
  await settle()
  buttonWith(root, 'Synthetic title 1').click()
  await settle()
  assert.equal(buttonWith(root, 'Show workspace'), null)
  assert.deepEqual(host.callsOf('workspace.open'), [])
  await worker.deactivate()
})

test('cards put the title first and one meta line after it, with no repeated status rows', async () => {
  const worker = await mountWorker({ default: createActivate({ defaults: settingsStub, run: offline, read: () => readBoard(cli) }) }, { host: mockHost({}) })
  const root = new Node_('div')
  mount(root as any, strict(() => worker.request('board.read')))
  await settle()
  const cards = all(root, (n) => n.tag === 'article' && n.className.startsWith('card'))
  assert.equal(cards.length, 4) // open work only; finished work is the list below
  for (const c of cards) {
    assert.equal(c.children[0].className, 'card-head') // title first, number beside it
    assert.equal(c.children[0].children[0].className, 'title')
    assert.equal(c.children[1].className, 'meta-line') // then one compact meta line
    assert.equal(all(c, (n) => n.tag === 'dl').length, 0) // no label/value rows
  }
  assert.ok(cards.every((c) => !c.textContent.includes('Planned') && !c.textContent.includes('Waiting'))) // the lane gives the status
  const rows = all(root, (n) => n.className === 'done-row')
  assert.equal(rows.length, 2)
  assert.ok(!rows[0].textContent.includes('Done')) // a finished item is not labelled Done; only Cancelled is marked
  assert.ok(rows.some((r) => r.textContent.includes('Cancelled')))
  assert.ok(cards.some((c) => c.className.includes('card-action'))) // the question stands out
  // Every card carries a bot tag.
  const tags = all(root, (n) => n.className === 'st-pill bot-pill')
  assert.ok(tags.length >= 6)
  // Usage meters are real meters with a value.
  switchOf(root, 'Usage').click()
  const meters = all(root, (n) => n.attrs.role === 'meter')
  assert.ok(meters.length >= 4 && meters.every((m) => m.attrs['aria-valuenow'] !== undefined))
  await worker.deactivate()
})

test('the detail names who wrote what, sets owner entries apart, groups by day and links item and GitHub references', async () => {
  const day = 86400000
  const t0 = 1797800000000
  const show = (uid: string) => ({ ok: true, result: { item: { uid, number: Number(uid.slice(1)), owner: { botId: 'b1', name: 'Alpha' }, title: `Synthetic title ${uid.slice(1)}`, description: null, doneMeans: null, status: 'waiting', question: null, wait: { text: 'Synthetic wait note', at: t0 }, links: [{ kind: 'url', ref: 'https://docs.example.com/page', name: 'Synthetic doc' }, { kind: 'url', ref: 'javascript:alert(1)' }], lastActivityAt: t0 + day, createdAt: t0 },
    events: [
      { id: 'a', kind: 'commented', actor: { kind: 'bot', botId: 'b1' }, data: { text: `See [Two](item:2), item 3 and org/repo#9 and https://github.com/org/repo/pull/4. Elsewhere https://example.com/x. ${'long '.repeat(80)}` }, at: t0 + day },
      { id: 'b', kind: 'commented', actor: { kind: 'owner', device: 'd' }, data: { text: 'Owner words' }, at: t0 },
      { id: 'c', kind: 'status', actor: { kind: 'bot', botId: 'zz' }, data: { from: 'planned', to: 'waiting' }, at: t0 - 1000 }
    ] } })
  const readOne = (uid: string) => readItem(uid, async (a: string[]) => (a[0] === 'bot' && a[1] === 'item' && a[2] === 'show' ? JSON.stringify(show(a[3])) : cli(a)))
  const worker = await mountWorker({ default: createActivate({ defaults: settingsStub, run: offline, read: () => readBoard(cli), readOne }) }, { host: mockHost({}) })
  const root = new Node_('div')
  const opened: string[] = []
  mount(root as any, strict((name: string, input?: any) => worker.request(name, input)), { openExternal: async (url: string) => (opened.push(url), { opened: true }) })
  await settle()
  buttonWith(root, 'Synthetic title 1').click()
  await settle()
  const text = root.textContent
  for (const t of ['Waiting', 'Synthetic wait note', 'Alpha', 'bot', 'You', 'owner', 'Synthetic doc', 'docs.example.com']) assert.ok(text.includes(t), t)
  assert.ok(!text.includes('javascript:') && !text.includes('Someone'))
  // Comments are shown whole. Two day groups, oldest first; the status change is one compact line by an unnamed other bot.
  assert.ok(!text.includes('Show more') && text.includes('long '.repeat(80).trim()))
  assert.equal(all(root, (n) => n.className === 'day').length, 2)
  assert.ok(text.indexOf('Owner words') < text.indexOf('See'))
  assert.ok(all(root, (n) => n.className === 'event event-line').length === 1)
  assert.ok(all(root, (n) => n.className.includes('event-owner')).length === 1)
  // Item references open that item here (only items the board lists); GitHub references open in the browser.
  const byLabel = (l: string) => root.find((n) => n.className === 'detail')?.find((n) => n.tag === 'button' && n.attrs['aria-label'] === l) ?? null
  assert.ok(byLabel('Open item 2: Synthetic title 2') && byLabel('Open item 3: Synthetic title 3'))
  byLabel('Open org/repo#9 on GitHub')!.click()
  byLabel('Open github.com/org/repo/pull/4 on GitHub')!.click()
  await settle()
  assert.deepEqual(opened, ['https://github.com/org/repo/pull/9', 'https://github.com/org/repo/pull/4'])
  assert.equal(byLabel('Open example.com/x on GitHub'), null) // other hosts stay plain text
  byLabel('Open item 2: Synthetic title 2')!.click()
  await settle()
  assert.ok(root.textContent.includes('Synthetic title 2') && root.textContent.includes('Back to #1'))
  buttonWith(root, '← Back to #1').click()
  await settle()
  assert.ok(root.textContent.includes('Synthetic wait note'))
  await worker.deactivate()
})

test('usage shows both histories per provider: stats from the readings, and why when there are none', async () => {
  const now = Date.now()
  const H = 3600000
  const rows = Array.from({ length: 7 }, (_, i) => ({ t: now - 3600000 + i * 600000 - 1000, s: 20 + i * 2, sr: now + 6 * H, w: 10, wr: now + 2 * DAY }))
  rows.unshift({ t: now - 3 * H, s: 90, sr: now - H, w: null, wr: null } as any) // an earlier window: a bar, not part of the pace
  const usage = [
    { provider: 'claude', session: { usedPercent: 33, resetsAt: now + 6 * H }, weekly: { usedPercent: 10, resetsAt: now + 2 * DAY } },
    { provider: 'codex', session: { usedPercent: 5, resetsAt: now + 3 * H }, weekly: null }
  ]
  const board = { items: [], bots: 1, skippedBots: 0, pageCount: 1, truncated: false, countsMatch: true, usage, usageKnown: true, finished: [], finishedKnown: true, workersRead: 0, workersTotal: 0 }
  const host = mockHost({ storage: { usageHistory: { v: 1, providers: { claude: rows } } } })
  const worker = await mountWorker({ default: createActivate({ defaults: settingsStub, run: offline, read: async () => board }) }, { host })
  const root = new Node_('div')
  mount(root as any, strict(() => worker.request('board.read')))
  await settle()
  switchOf(root, 'Usage').click()
  const rowsEl = all(root, (n) => n.className === 'usage-row')
  assert.equal(rowsEl.length, 2)
  const claude = rowsEl[0].textContent
  assert.ok(claude.includes('Session runs out in 5h 40m, before reset') && claude.includes('About 12% an hour'), claude)
  assert.ok(claude.includes('Highest reading 90% · read in 3 of 24 hours') || claude.includes('Highest reading 90% · read in 2 of 24 hours'), claude)
  assert.ok(claude.includes('Highest reading 10% · read in 1 of 14 days. Not enough data for a pace.'), claude) // only an hour of weekly readings
  const codex = rowsEl[1].textContent
  // One reading in the session, and no weekly window at all: neither is drawn, and neither borrows the other.
  assert.ok(codex.includes('One reading so far (5% used'), codex)
  assert.ok(codex.includes('Codex reports no weekly window, so there is no 14-day history here.'), codex)
  assert.ok(!codex.includes('runs out'))
  const sparks = all(root, (n) => n.attrs.role === 'img')
  assert.ok(sparks.length === 2 && sparks.every((s) => /used/.test(s.attrs['aria-label'])))
  await worker.deactivate()
})

// ---- Proof on finished items ----
const reportLink = (ref: string, state: string, report: any) => ({ kind: 'dispatch', ref, state, agent: 'claude', title: `Synthetic task ${ref}`, startedAt: 1797800000000, settledAt: 1797800100000, report, reason: null, pr: null, latest: null })
const proofCli = (links: any[], status = 'done') => async (args: string[]) => {
  const k = args.join(' ')
  if (k.startsWith('bot item show ')) {
    const a: any = showAnswer(args[3])
    Object.assign(a.result.item, { status, links, closedAt: ago(1) })
    return JSON.stringify(a)
  }
  if (k.includes('--status done,canceled')) {
    const page = JSON.parse(await cli(args))
    for (const it of page.result.items) if (it.uid === 'u5') it.links = links
    return JSON.stringify(page)
  }
  return cli(args)
}
const openFinished = async (links: any[], uid = 'u5') => {
  const run = proofCli(links)
  const worker = await mountWorker({ default: createActivate({ defaults: settingsStub, run: offline, read: () => readBoard(run), readOne: (id: string) => readItem(id, run) }) }, { host: mockHost({}) })
  const root = new Node_('div')
  mount(root as any, strict((n: string, i: any) => worker.request(n, i)))
  await settle()
  const rows = all(root, (n) => n.className === 'done-row')
  const row = rows.find((c) => c.textContent.includes('Synthetic title 5'))!
  const marks = { done: row.textContent.includes('No proof'), cancelled: rows.find((c) => c.textContent.includes('Synthetic title 6'))!.textContent.includes('No proof') }
  row.click()
  await settle()
  return { root, marks, detail: root.find((n) => n.tag === 'article' && n.className === 'detail')!, worker }
}

test('a finished item shows what the worker reported, as text, with Show more and a comment’s link rules', async () => {
  const body = 'Checked the invented flow. <img src=x onerror=alert(1)> [bad](http://evil.example/x) https://github.com/org/repo\n'.repeat(6)
  const { marks, detail, root } = await openFinished([reportLink('ctx_1', 'completed', { subject: 'Synthetic subject', body })])
  assert.deepEqual(marks, { done: false, cancelled: false })
  const proof = detail.find((n) => n.className === 'proof')!
  const text = proof.textContent
  for (const t of ['Worker report', 'Synthetic task ctx_1', 'Claude', 'Synthetic subject', 'Checked the invented flow.', 'Worker report, not checked by Boatyard', 'Show more', '<img src=x onerror=alert(1)>']) assert.ok(text.includes(t), t)
  assert.ok(!/verified/i.test(text) && !text.includes('No proof'))
  assert.equal(proof.find((n) => n.tag === 'img' || n.tag === 'a'), null)
  // A comment's link rules: a web address is offered by its full name and opens only on a click.
  assert.ok(all(proof, (n) => n.className === 'inline-link').every((b) => /^Open (github\.com\/|http:\/\/evil\.example\/x$)/.test(b.attrs['aria-label'])))
  assert.ok(root)
})

test('with no report it says there is no proof, and a failure or a silent stop never looks like proof', async () => {
  const none = await openFinished([])
  assert.deepEqual(none.marks, { done: true, cancelled: false })
  assert.ok(none.detail.textContent.includes('No proof: no worker reported completing this.'))
  const bad = await openFinished([reportLink('ctx_2', 'failed', { subject: 'It broke', body: 'Synthetic failure' }), reportLink('ctx_3', 'stopped', null)])
  assert.equal(bad.marks.done, true)
  const proof = bad.detail.find((n) => n.className === 'proof')!
  for (const t of ['No proof: no worker reported', 'Reported failure · not proof', 'It broke', 'Stopped without reporting · not proof']) assert.ok(proof.textContent.includes(t), t)
  assert.ok(!proof.textContent.includes('Worker report'))
  assert.equal(all(proof, (n) => n.className === 'proof-entry').length, 0, 'no entry is styled as proof')
  assert.equal(all(proof, (n) => n.className === 'proof-entry proof-bad').length, 2)
})

test('Proof starts closed, says its result on the header, and stays open over a redraw', async () => {
  const { detail, root, worker } = await openFinished([reportLink('ctx_1', 'completed', { subject: 'Synthetic subject', body: 'Fine.' }), reportLink('ctx_2', 'failed', { subject: 'It broke', body: 'Synthetic failure' })])
  const panel = detail.find((n) => n.className === 'proof')! as any
  assert.equal(panel.tag, 'details')
  assert.ok(!panel.open)
  const summary = panel.children[0]
  assert.equal(summary.tag, 'summary')
  for (const t of ['Proof', 'Synthetic subject', 'Not checked by Boatyard', '1 not proof']) assert.ok(summary.textContent.includes(t), t)
  panel.open = true
  for (const f of panel.handlers.toggle) f()
  root.find((n) => n.id === 'activity-order')!.click()
  assert.equal((root.find((n) => n.className === 'proof') as any).open, true)
  await worker.deactivate()
  const none = await openFinished([])
  assert.ok((none.detail.find((n) => n.className === 'proof') as any).children[0].textContent.includes('No proof'))
  await none.worker.deactivate()
})

test('report text is formatted as Markdown', async () => {
  const body = ['A **bold** word and `a <b> span`.', '', '- first', '- second', '', '```', '**not bold** [x](https://example.com)', '```', 'See [the docs](https://example.com/docs).'].join('\n')
  const { detail, worker } = await openFinished([reportLink('ctx_1', 'completed', { subject: 'S', body })])
  const proof = detail.find((n) => n.className === 'proof')!
  const tags = (t: string) => all(proof, (n) => n.tag === t).map((n) => n.textContent)
  assert.deepEqual(tags('strong'), ['bold'])
  assert.deepEqual(tags('li').slice(-2), ['first', 'second'])
  assert.deepEqual(tags('code'), ['a <b> span', '**not bold** [x](https://example.com)'])
  assert.equal(tags('pre').length, 1)
  assert.ok(tags('p').length >= 2)
  const links = all(proof, (n) => n.className === 'inline-link')
  assert.deepEqual(links.map((b) => [b.textContent, b.attrs['aria-label']]), [['the docs', 'Open https://example.com/docs']])
  await worker.deactivate()
})

test('hostile report text stays inert: no markup, images or unsafe links', async () => {
  const body = [
    '<script>alert(1)</script> <img src="http://evil.example/p.png" onerror=alert(1)> <iframe src=//evil.example></iframe>',
    '![pixel](http://evil.example/pixel.png) ![d](data:image/png;base64,AAAA)',
    '[js](javascript:alert(1)) [data](data:text/html,x) [vb](vbscript:x) [file](file:///C:/x) [orca](orca://open) [rel](//evil.example)',
    '[creds](https://user:pass@evil.example/) <a href="javascript:alert(1)">tag</a>',
    '<details><summary><img src=x onerror=alert(1)></summary>',
    '<style>*{display:none}</style>',
    '</details>',
    '| <svg onload=alert(1)> | b |',
    '| --- | --- |',
    '> '.repeat(500) + 'deep'
  ].join('\n')
  const { detail, worker } = await openFinished([reportLink('ctx_1', 'completed', { subject: '<img src=x>', body })])
  const proof = detail.find((n) => n.className === 'proof')!
  assert.equal(proof.find((n) => ['img', 'script', 'iframe', 'a', 'style', 'link', 'video', 'object'].includes(n.tag)), null)
  assert.equal(proof.find((n) => ['src', 'href', 'style', 'srcdoc'].some((k) => k in n.attrs)), null)
  // Only the plain web addresses inside the hostile markup are offered, each as a button that opens on a click.
  for (const b of all(proof, (n) => n.className === 'inline-link')) assert.match(b.attrs['aria-label'], /^Open http:\/\/evil\.example\//)
  assert.ok(proof.textContent.includes('<script>alert(1)</script>'))
  await worker.deactivate()
})

test('the Archive marks a done item without proof and leaves a cancelled one alone, with no extra reads', async () => {
  const calls: string[] = []
  const run = async (args: string[]) => (calls.push(args.join(' ')), cli(args))
  const worker = await mountWorker({ default: createActivate({ defaults: settingsStub, run: offline, read: () => readBoard(run) }) }, { host: mockHost({}) })
  const root = new Node_('div')
  mount(root as any, strict(() => worker.request('board.read')))
  await settle()
  archiveOf(root).click()
  const rows = all(root, (n) => n.className === 'archive-item')
  assert.ok(rows.length >= 2 && rows.every((r) => r.textContent.includes('No proof')), 'done items with no links')
  assert.ok(!calls.some((c) => c.startsWith('bot item show')), 'the marks come from the list already read')
})

test('with no bots at all the board shows one next step, and it opens the Bots tab', async () => {
  const empty = { ok: true, items: [], finished: [], finishedKnown: true, usage: [], usageKnown: true, bots: 0, botNames: [], skippedBots: 0, hidden: 0, finishedHidden: 0, fetchedAt: 1, workersRead: 0, workersTotal: 0 }
  const root = new Node_('div')
  mount(root as any, strict(async (n: string) => (n === 'board.read' ? empty : { ok: false, message: 'Synthetic' })))
  await settle()
  assert.ok(root.textContent.includes('No bots yet') && !root.textContent.includes('Nothing planned.'))
  buttonWith(root, 'Get Shipwright').click()
  assert.equal(switchOf(root, 'Bots').attrs['aria-pressed'], 'true')
})

test('with no bots at all Done keeps Archive in reach, and the Board tab brings the welcome back', async () => {
  for (const [width, finishedKnown] of [[1000, true], [320, true], [320, false]] as const) {
    const root = new Node_('div')
    ;(root as any).clientWidth = width
    mount(root as any, strict(doneBoard([], { bots: 0, botNames: [], finishedKnown })))
    await settle()
    const shownNow = (name: string) => root.find((n) => n.className === name && !n.hidden)
    assert.ok(shownNow('board') && shownNow('done-wrap') && root.textContent.includes('No bots yet'))
    assert.equal(Boolean(root.find((n) => n.id === 'done-toggle')), finishedKnown)
    if (finishedKnown) {
      assert.ok(root.textContent.includes('Nothing finished yet.'))
      const toggle = root.find((n) => n.id === 'done-toggle')!
      toggle.click()
      assert.equal(toggle.attrs['aria-expanded'], 'false')
    }
    const board = switchOf(root, 'Board')
    let focused = 0
    ;(board as any).focus = () => (focused += 1)
    const button = archiveOf(root)
    assert.equal(button.type, 'button')
    button.click()
    assert.equal(focused, 1)
    assert.ok(shownNow('archive-wrap') && !shownNow('board') && !shownNow('done-wrap'))
    board.click()
    assert.ok(shownNow('board') && shownNow('done-wrap') && !shownNow('archive-wrap'))
    assert.ok(root.textContent.includes('No bots yet') && archiveOf(root))
    assert.equal(all(root, (n) => n.className.includes('done-archive')).length, 1)
  }
})

test('relative times are short: minutes, hours, then days, and "now" once passed', () => {
  const M = 60000
  assert.deepEqual([0, -M, 30000, 45 * M, 190 * M, 180 * M, 30 * 60 * M, 48 * 60 * M, 101 * 60 * M].map((ms) => until(ms, 0)), ['now', 'now', 'in 1m', 'in 45m', 'in 3h 10m', 'in 3h', 'in 1d 6h', 'in 2d', 'in 4d'])
})

test('the usage card warns only when used up, counts down while open, and both histories stay on the card', async () => {
  const M = 60000
  let now = Date.now()
  const usage = [{ provider: 'codex', session: { usedPercent: 92, resetsAt: now + 190 * M }, weekly: { usedPercent: 100, resetsAt: now + 101 * 60 * M } }]
  const answer = async () => ({ ok: true, items: [], finished: [], finishedKnown: true, usage, usageKnown: true, bots: 1, botNames: ['Alpha'], skippedBots: 0, hidden: 0, finishedHidden: 0, fetchedAt: now, workersRead: 0, workersTotal: 0 })
  const ticks: Function[] = []
  const root = new Node_('div')
  mount(root as any, strict(answer), { now: () => now, every: ((f: Function) => { ticks.push(f) }) as any })
  await settle()
  switchOf(root, 'Usage').click()
  const summary = () => root.find((n) => n.className === 'usage-row')!
  const alerts = () => all(root, (n) => n.className.startsWith('usage-alert')).map((n) => n.textContent)
  // 92% used is not a warning by itself; 100% is.
  assert.deepEqual(alerts(), ['✕ Week used up, back in 4d'])
  assert.ok(summary().textContent.includes('in 3h 10m') && summary().textContent.includes('92%'))
  // Every line shows what is used: the figure, the bar and its spoken name.
  const texts = (cls: string) => all(root, (n) => n.className === cls)
  assert.deepEqual(texts('usage-used').map((n) => n.textContent), ['92%', '100%'])
  assert.equal(root.find((n) => n.className === 'usage-key')!.textContent, '% used · ↻ resets')
  assert.deepEqual(texts('meter-track').map((n) => [n.attrs['aria-label'], n.attrs['aria-valuenow']]), [['codex session used', '92'], ['codex week used', '100']])
  assert.ok(all(root, (n) => n.title.startsWith('Resets ')).length === 3) // two times and the warning carry the date
  now += 11 * M
  ticks.forEach((f) => f())
  assert.ok(summary().textContent.includes('in 2h 59m'))
  refreshOf(root).click()
  await settle()
  assert.equal(all(root, (n) => n.className === 'hist').length, 2)
  assert.equal(root.find((n) => n.tag === 'details' || n.tag === 'summary'), null)
})

test('Usage holds four provider cards, the warnings count and Weekly limits, and Status holds none of it', async () => {
  const H = 3600000
  const now = Date.now()
  const win = (p: number, at: number) => ({ usedPercent: p, resetsAt: at })
  const usage = [
    { provider: 'claude', session: win(20, now + H), weekly: win(30, now + 40 * H) },
    { provider: 'codex', session: win(100, now + H), weekly: win(30, now + 40 * H) },
    { provider: 'grok', session: null, weekly: win(91, now + 40 * H) },
    { provider: 'antigravity', session: win(0, now + H), weekly: win(88, now + 40 * H) }
  ]
  const trend = usage.map((u) => ({ provider: u.provider, session: u.session ? { bars: [...Array(22).fill(null), 0, 0], readings: 2, peak: 0, samples: 2, only: null, resets: [23], verdict: null } : null, weekly: { bars: Array(14).fill(null), readings: 0, peak: null, samples: 0, only: null, resets: [], verdict: null } }))
  const board = { ok: true, items: [], finished: [], finishedKnown: true, usage, usageTrend: trend, usageKnown: true, bots: 1, botNames: ['Alpha'], skippedBots: 0, hidden: 0, finishedHidden: 0, fetchedAt: now, workersRead: 0, workersTotal: 0 }
  const paused = [{ id: 'grok', name: 'Grok', used: 91, resetsAt: now + 40 * H, choice: null, excluded: false, past: true, atLimit: false, limit: 98, chats: [], more: 0, omitted: 0, byFamily: false, anyModel: false, listedAbove: false }]
  let workerReads = 0
  const asked: any[] = []
  const answers = async (n: string, i?: any) => {
    if (n === 'board.read') return board
    if (n === 'workers.read') return (workerReads += 1), { ok: true, fetchedAt: now, chats: [], running: [], finished: [], paused, bots: ['Alpha'], idle: [] }
    asked.push([n, i])
    return n === 'action.plan' ? { ok: true, token: 't1', summary: ['Allow Grok.'] } : { ok: true, message: 'Allowed.' }
  }
  const root = new Node_('div')
  const ticks: [Function, number][] = []
  mount(root as any, strict(answers), { every: ((f: Function, ms: number) => { ticks.push([f, ms]) }) as any })
  await settle()
  // A node that is hidden reads as empty, so each page is judged by what it shows.
  const tab = switchOf(root, 'Usage')
  assert.equal(tab.textContent, 'Usage 2') // Codex used up, and Grok's week to decide
  assert.equal(tab.attrs['aria-label'], 'Usage, 2 need attention')
  assert.equal(switchOf(root, 'Work').textContent, 'Work')
  switchOf(root, 'Work').click()
  await settle()
  assert.ok(!root.textContent.includes('Weekly limits') && !root.textContent.includes('% used'))
  const before = workerReads
  tab.click()
  await settle()
  assert.equal(workerReads, before + 1, 'opening Usage reads Weekly limits again')
  const cards = all(root, (n) => n.className === 'usage-row')
  assert.equal(cards.length, 4)
  assert.ok(cards[2].textContent.includes('Grok reports no session window, so there is no 24-hour history here.'))
  assert.equal(all(cards[2], (n) => n.attrs.role === 'img').length, 0, 'no weekly fallback')
  // A zero reading is a bar; no reading is a gap; a window with none says so.
  assert.ok(cards[3].textContent.includes('Highest reading 0% · read in 2 of 24 hours.') && cards[3].textContent.includes('No readings in the last 14 days.'))
  assert.equal(all(cards[3], (n) => n.className === 'slot slot-gap').length, 22)
  assert.equal(all(cards[3], (n) => n.className === 'slot slot-reset').length, 1)
  assert.ok(root.textContent.includes('Weekly limits') && root.textContent.includes('Grok is at 91% of its week'))
  const press = async (label: string) => (buttonWith(root, label).click(), await settle())
  await press('Allow until reset')
  assert.ok(root.textContent.includes('Allow Grok.'))
  await press('Confirm')
  assert.deepEqual(asked, [['action.plan', { kind: 'weekly.allow', hold: 'grok' }], ['action.apply', { token: 't1' }]])
  assert.ok(root.textContent.includes('Allowed.'))
  // The timer and Refresh keep the page current.
  const at = workerReads
  ticks.find(([, ms]) => ms === 60000)![0]()
  refreshOf(root).click()
  await settle()
  assert.ok(workerReads > at)
  assert.ok(root.textContent.includes('Weekly limits'))
})

test('Open chat on a question opens the chat that asked, and no chat id reaches the panel', async () => {
  const askedChat = '11111111-2222-3333-4444-555555555555'
  const home = '99999999-2222-3333-4444-555555555555'
  const show = showAnswer('u2') as any
  show.result.item = { ...show.result.item, status: 'needs_you', chat: { id: home, kind: 'home' }, question: { questions: [{ text: 'Synthetic question?', options: [{ label: 'Yes' }] }] } }
  show.result.events = [{ id: 'e9', kind: 'status', actor: { kind: 'bot', botId: 'b1', chatId: askedChat }, data: { ask: { questions: [] } }, at: 1797800400000 }]
  const ran: string[] = []
  const run = async (args: string[]) => {
    const k = args.join(' ')
    ran.push(k)
    if (k.startsWith('bot item show ')) return JSON.stringify(show)
    if (k.startsWith('bot chats open ')) return JSON.stringify({ ok: true, result: {} })
    return cli(args)
  }
  const worker = await mountWorker({ default: createActivate({ defaults: settingsStub, run: offline, read: () => readBoard(run), readOne: (uid: string, _r: any, paths: any, asked: any) => readItem(uid, run, paths, asked), run }) }, { host: mockHost({}) })
  await worker.request('board.read')
  const answer: any = await worker.request('item.read', { uid: 'u2' })
  assert.equal(answer.item.canChat, true)
  assert.ok(!JSON.stringify(answer).includes(askedChat) && !JSON.stringify(answer).includes(home))
  assert.deepEqual(await worker.request('item.chat', { uid: 'u2' }), { ok: true })
  assert.equal(ran.at(-1), `bot chats open ${askedChat} --bot Alpha --focus --json`)
  assert.equal(((await worker.request('item.chat', { uid: 'u1' })) as any).ok, false)
  await worker.deactivate()
})

test('a question item shows its context, question line and choices, with nothing to press but Open chat', async () => {
  const show = showAnswer('u2') as any
  show.result.item = { ...show.result.item, status: 'needs_you', question: { eventId: 'e9', text: 'Synthetic context.', gist: 'Short', decisions: [{ question: 'Synthetic question line?', replies: [{ label: 'Synthetic first', recommended: true }, { label: 'Synthetic second' }] }] } }
  const run = async (args: string[]) => (args.join(' ').startsWith('bot item show ') ? JSON.stringify(show) : cli(args))
  const worker = await mountWorker({ default: createActivate({ defaults: settingsStub, run: offline, read: () => readBoard(run), readOne: (uid: string, _r: any, paths: any, asked: any) => readItem(uid, run, paths, asked), run }) }, { host: mockHost({}) })
  const root = new Node_('div')
  mount(root as any, strict((name: string, input?: any) => worker.request(name, input)))
  await settle()
  root.find((n) => n.tag === 'button' && String(n.attrs['aria-label']).startsWith('Open item 2'))!.click()
  await settle()
  const box = root.find((n) => n.className === 'standing')!
  for (const t of ['Synthetic context.', 'Synthetic question line?', 'Synthetic first', 'Recommended', 'Synthetic second']) assert.ok(box.textContent.includes(t), t)
  assert.equal(all(box, (n) => n.tag === 'li').length, 2)
  assert.equal(all(box.find((n) => n.className === 'decision')!, (n) => n.tag === 'button').length, 0)
  await worker.deactivate()
})

test('the panel offers the full view and says when Orca cannot open it; the editor does not offer it', async () => {
  const asked: string[] = []
  const request = async (name: string) => {
    asked.push(name)
    return name === 'view.full' ? { ok: false, message: 'Orca could not open the full view.' } : new Promise(() => {})
  }
  const full = (root: Node_) => root.find((n) => n.tag === 'button' && n.textContent === 'Full view')
  const editor = new Node_('div')
  mount(editor as any, strict(request), { timeoutMs: 20 })
  assert.equal(full(editor), null)
  const panel = new Node_('div')
  mount(panel as any, strict(request), { timeoutMs: 20, fullView: true })
  full(panel)!.click()
  await settle()
  assert.ok(asked.includes('view.full'))
  assert.match(panel.textContent, /Orca could not open the full view\./)
})

test('worker: view.full writes its board file once and opens it in the plugin editor', async () => {
  const home = await mkdtemp(join(tmpdir(), 'boatyard-full-'))
  const calls: string[][] = []
  const run = async (args: string[]) => {
    calls.push(args)
    return args[1] === 'list' ? JSON.stringify({ ok: true, result: { plugins: [{ name: 'Boatyard', status: 'running', pluginKey: 'local.boatyard' }] } }) : '{"ok":true}'
  }
  const worker = await mountWorker({ default: createActivate({ run, home, read: async () => new Promise(() => {}), agents: async () => ({ agentsByWorkspace: new Map() }) }) }, { host: mockHost({}) })
  const file = join(home, '.orca', 'boatyard', 'Boatyard', 'Board.boatyard.json')
  assert.deepEqual(await worker.request('view.full'), { ok: true })
  await writeFile(file, 'kept')
  assert.deepEqual(await worker.request('view.full'), { ok: true })
  assert.equal(await readFile(file, 'utf8'), 'kept')
  assert.deepEqual(calls.filter((c) => c[1] === 'open'), [['plugin', 'open', 'local.boatyard', '--editor', file], ['plugin', 'open', 'local.boatyard', '--editor', file]])
  await rm(home, { recursive: true, force: true })
})

test('filters: toggle bots and projects, stay through a live update, mark a hidden Needs you, clear at once', async () => {
  const card = (n: number, bot: string, status: string, projects: string[]) => ({ id: `u${n}`, number: n, bot, title: `Synthetic title ${n}`, status, statusLabel: status, origin: null, kind: null, projects, workers: [] })
  const answer = { ok: true, botNames: ['Alpha', 'Beta'], bots: 2, projects: [{ id: 'p1', name: 'Site' }], projectsKnown: true, finished: [], finishedKnown: true, usage: [], usageKnown: true, hidden: 0, skippedBots: 0, workersRead: 0, workersTotal: 0, fetchedAt: Date.now(), items: [card(1, 'Alpha', 'planned', ['p1']), card(2, 'Beta', 'needs_you', [])] }
  let changed = () => {}
  const root = new Node_('div')
  mount(root as any, strict(async () => answer), { subscribe: (_: string, f: () => void) => (changed = f) })
  await settle()
  const chip = (label: string) => root.find((n) => n.tag === 'button' && n.className.startsWith('filter-chip') && n.textContent.startsWith(` ${label} `) || n.tag === 'button' && n.className.startsWith('filter-chip') && n.textContent.startsWith(`${label} `))!
  const lanes = () => root.find((n) => n.className === 'board')!.textContent
  const status = () => root.find((n) => n.className === 'filter-status')!.textContent

  chip('Alpha').click()
  assert.ok(lanes().includes('Synthetic title 1') && !lanes().includes('Synthetic title 2'))
  assert.ok(status().includes('Showing 1 of 2 items.') && status().includes('1 Needs you item is hidden.'))
  assert.ok(root.find((n) => n.id === 'head-needs_you')!.textContent.includes('+1'))
  assert.ok(root.find((n) => n.id === 'lane-needs_you')!.textContent.includes('1 hidden by the filter.'))

  // A live update brings a new item: the choice stays and applies to it.
  answer.items = [...answer.items, card(3, 'Alpha', 'waiting', ['p1']), card(4, 'Beta', 'waiting', ['p1'])]
  changed()
  await settle()
  assert.equal(chip('Alpha').attrs['aria-pressed'], 'true')
  assert.ok(lanes().includes('Synthetic title 3') && !lanes().includes('Synthetic title 4'))

  chip('Beta').click()
  chip('No known project').click()
  assert.ok(lanes().includes('Synthetic title 2') && !lanes().includes('Synthetic title 1'))
  assert.ok(!status().includes('hidden'))

  root.find((n) => n.tag === 'button' && n.textContent === 'Clear filter')!.click()
  for (const n of [1, 2, 3, 4]) assert.ok(lanes().includes(`Synthetic title ${n}`), String(n))
  assert.equal(chip('Alpha').attrs['aria-pressed'], 'false')
  assert.ok(!root.find((n) => n.tag === 'button' && n.textContent === 'Clear filter'))
})

test('private and paused bots stay off the board and archive, and the Bots tab still lists them', async () => {
  const now = Date.now()
  const day = 86400000
  const card = (n: number, bot: string, status: string, title: string, projects: string[] = []) => ({ id: `u${n}`, number: n, bot, title, status, statusLabel: status, origin: null, kind: status === 'needs_you' ? 'action' : null, projects, workers: [], failedAt: [], createdAt: null, waitingSince: null })
  const done = (n: number, bot: string, title: string, age: number, projects: string[] = []) => ({ id: `f${n}`, number: n, bot, title, outcome: 'Done', closedAt: now - age, projects })
  const answer = {
    ok: true, botNames: ['Alpha', 'Quill', 'Reed'], hiddenBots: ['Quill', 'Reed'], bots: 3, projects: [{ id: 'p1', name: 'Site' }, { id: 'p2', name: 'Quiet' }], projectsKnown: true,
    finishedKnown: true, usage: [], usageKnown: true, hidden: 0, skippedBots: 0, workersRead: 0, workersTotal: 0, fetchedAt: now,
    items: [card(1, 'Alpha', 'planned', 'Alpha planned', ['p1']), card(2, 'Quill', 'planned', 'Quill planned'), card(3, 'Quill', 'needs_you', 'Quill question', ['p2']), card(4, 'Reed', 'waiting', 'Reed waiting')],
    finished: [done(5, 'Alpha', 'Alpha done', day / 2, ['p1']), done(6, 'Quill', 'Quill done', day / 2), done(7, 'Reed', 'Reed done', day / 2), done(8, 'Quill', 'Quill old', 3 * day, ['p2'])]
  }
  const root = new Node_('div')
  mount(root as any, strict(async () => answer))
  await settle()
  const text = root.textContent
  assert.ok(text.includes('Alpha planned') && text.includes('Quill question') && text.includes('Alpha done'), text)
  assert.ok(!text.includes('Quill planned') && !text.includes('Quill done') && !text.includes('Quill old') && !text.includes('Reed'), text)
  assert.ok(text.includes('2 open · 2 bots'), text)
  const chip = (label: string) => root.find((n) => n.tag === 'button' && n.className.startsWith('filter-chip') && n.textContent.includes(label))
  assert.ok(chip('Alpha') && chip('Quill') && chip('Quiet'))
  assert.equal(chip('Reed'), null)
  archiveOf(root).click()
  assert.ok(!root.textContent.includes('Quill') && !root.textContent.includes('Quiet') && !root.textContent.includes('Reed'))
  switchOf(root, 'Bots').click()
  assert.ok(root.textContent.includes('Quill') && root.textContent.includes('Reed') && root.textContent.includes('4 open · 3 bots'), root.textContent)
})

test('a Board filter survives Archive, which still lists empty public choices and counts hidden Needs you', async () => {
  const now = Date.now()
  const day = 86400000
  const card = (n: number, bot: string, status: string, title: string, projects: string[]) => ({ id: `u${n}`, number: n, bot, title, status, statusLabel: status, origin: null, kind: status === 'needs_you' ? 'action' : null, projects, workers: [], failedAt: [], createdAt: null, waitingSince: null })
  const answer = {
    ok: true, botNames: ['Alpha', 'Beta', 'Nia', 'Quill'], hiddenBots: ['Quill'], bots: 4,
    projects: [{ id: 'p1', name: 'Site' }, { id: 'p2', name: 'Wide' }, { id: 'p3', name: 'Quiet' }], projectsKnown: true,
    finishedKnown: true, usage: [], usageKnown: true, hidden: 0, skippedBots: 0, workersRead: 0, workersTotal: 0, fetchedAt: now,
    items: [
      card(1, 'Alpha', 'planned', 'Alpha planned', ['p1']),
      card(2, 'Beta', 'planned', 'Beta planned', ['p2']),
      card(3, 'Nia', 'needs_you', 'Nia question', []),
      card(4, 'Quill', 'needs_you', 'Quill question', ['p3'])
    ],
    finished: [{ id: 'f1', number: 5, bot: 'Beta', title: 'Beta old', outcome: 'Done', closedAt: now - 3 * day, projects: ['p2'] }]
  }
  const root = new Node_('div')
  mount(root as any, strict(async () => answer))
  await settle()
  const chip = (label: string) => root.find((n) => n.tag === 'button' && n.className.startsWith('filter-chip') && n.textContent.includes(label))
  const status = () => root.find((n) => n.className === 'filter-status')?.textContent ?? ''
  chip('Alpha')!.click()
  chip('Site')!.click()
  assert.equal(chip('Alpha')!.attrs['aria-pressed'], 'true')
  assert.equal(chip('Site')!.attrs['aria-pressed'], 'true')
  archiveOf(root).click()
  assert.equal(chip('Alpha')!.attrs['aria-pressed'], 'true')
  assert.equal(chip('Site')!.attrs['aria-pressed'], 'true')
  assert.equal(chip('Quill'), null)
  assert.equal(chip('Quiet'), null)
  assert.ok(chip('Beta')!.className.includes('filter-chip-none') && chip('Beta')!.textContent.includes('0'))
  assert.ok(chip('Nia')!.className.includes('filter-chip-none') && chip('Nia')!.textContent.includes('0'))
  assert.ok(chip('Wide')!.className.includes('filter-chip-none') && chip('Wide')!.textContent.includes('0'))
  assert.ok(chip('Site')!.className.includes('filter-chip-none'))
  assert.ok(status().includes('2 Needs you items are hidden.'), status())
  switchOf(root, 'Board').click()
  assert.equal(chip('Alpha')!.attrs['aria-pressed'], 'true')
  assert.equal(chip('Site')!.attrs['aria-pressed'], 'true')
  assert.ok(chip('Quill') && chip('Quiet'))
})

const doneBoard = (finished: any[], data: any = {}) => async () => ({ ok: true, items: [], finished, bots: 1, botNames: ['Alpha'], projects: [], projectsKnown: true, usage: [], usageKnown: true, finishedKnown: true, hidden: 0, fetchedAt: Date.now(), workersRead: 0, workersTotal: 0, ...data })
const finishedRows = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `f${i}`, number: i + 1, bot: 'Alpha', title: `[Web] Row ${i + 1}`, project: 'Web', pills: ['Web'], name: `Row ${i + 1}`, projects: ['web'], outcome: 'Done', closedAt: Date.now() - i }))

for (const [width, first] of [[1000, 10], [400, 5]]) {
  test(`the Done list at ${width}px shows ${first} rows, then 10 more, with the tag as a chip`, async () => {
    const root = new Node_('div')
    ;(root as any).clientWidth = width
    mount(root as any, strict(doneBoard(finishedRows(23))))
    await settle()
    const rows = () => all(root, (n) => n.className === 'done-row')
    assert.equal(rows().length, first)
    assert.equal(rows()[0].find((n) => n.className === 'done-title')!.textContent, 'Row 1') // the tag is not repeated in the title
    assert.deepEqual(rows()[0].find((n) => n.className === 'tags st-pills')!.children.map((c) => c.className), ['st-pill bot-pill', 'st-pill project-pill'])
    assert.equal(root.find((n) => n.id === 'done-head')!.textContent, 'Done 23')
    root.find((n) => n.id === 'done-more')!.click()
    assert.equal(rows().length, first + 10)
    refreshOf(root).click() // a redraw keeps the opened rows
    await settle()
    assert.equal(rows().length, first + 10)
  })
}

test('an empty Done list says so', async () => {
  const root = new Node_('div')
  mount(root as any, strict(doneBoard([], { items: [{ id: 'o', number: 1, bot: 'Alpha', title: 't', status: 'planned', statusLabel: 'Planned', workers: [] }] })))
  await settle()
  const list = root.find((n) => n.className === 'done')!.textContent
  assert.ok(list.includes('Nothing finished yet.') && !list.includes('Older work is in Archive'))
  assert.equal(archiveOf(root).textContent, 'Archive', 'the way to the Archive stays when Done is empty')
})

test('a tagged title is shown without the tag, with a project pill beside the bot, on cards, Archive and the item', async () => {
  const tagged = { id: 'o', number: 1, bot: 'Alpha', title: '[Web] Fix it', project: 'Web', pills: ['Web'], name: 'Fix it', status: 'planned', statusLabel: 'Planned', workers: [] }
  const plain = { ...tagged, id: 'p', number: 2, title: 'Tidy', project: null, pills: [], name: 'Tidy' }
  const old = { ...finishedRows(1)[0], closedAt: Date.now() - 2 * DAY }
  const board = await doneBoard([old], { items: [tagged, plain] })()
  const root = new Node_('div')
  mount(root as any, strict(async (name: string) => (name === 'board.read' ? board : { ok: true, item: { id: 'o', number: 1, bot: 'Alpha', title: '[Web] Fix it', origin: 'Chat', statusLabel: 'Planned', workers: [], reports: [], prs: [], urls: [], events: [], attached: [], eventsTotal: 0 } })))
  await settle()
  const pills = (n: Node_) => all(n, (x) => x.className.split(' ').includes('project-pill')).map((x) => x.textContent)
  const cards = all(root, (n) => n.tag === 'article')
  assert.deepEqual(cards.map(pills), [['Web'], []])
  assert.ok(cards[0].textContent.includes('Fix it') && !cards[0].textContent.includes('[Web]'))
  archiveOf(root).click()
  const archive = root.find((n) => n.className === 'archive')!
  assert.deepEqual(pills(archive), ['Web'])
  assert.ok(!archive.textContent.includes('[Web]'))
  switchOf(root, 'Board').click()
  buttonWith(root, 'Fix it').click()
  await settle()
  const detail = root.find((n) => n.className === 'detail')!
  assert.deepEqual(pills(detail), ['Web'])
  assert.ok(detail.textContent.includes('Fix it') && detail.textContent.includes('Chat') && !detail.textContent.includes('[Web]'))
})

test('filter menus close on Escape and outside clicks, a tag removes its choice, Done stays folded and Needs you is marked', async () => {
  const doc = (globalThis as any).document
  const heard: Record<string, Function> = {}
  doc.addEventListener = (t: string, f: Function) => (heard[t] = f)
  try {
    const open = (n: number, bot: string, status: string) => ({ id: `u${n}`, number: n, bot, title: `Synthetic title ${n}`, status, statusLabel: status, projects: [], workers: [] })
    const root = new Node_('div')
    mount(root as any, strict(doneBoard(finishedRows(2), { botNames: ['Alpha', 'Beta'], bots: 2, items: [open(1, 'Alpha', 'planned'), open(2, 'Beta', 'needs_you')] })))
    await settle()
    const byId = (id: string) => root.find((n) => n.id === id)!
    const menu = () => byId('filter-list-bots')
    assert.equal(menu().hidden, true)
    byId('filter-menu-bots').click()
    assert.equal(menu().hidden, false)
    heard.keydown({ key: 'Escape' })
    assert.equal(menu().hidden, true)
    byId('filter-menu-bots').click()
    heard.click({ target: { closest: () => menu() } })
    assert.equal(menu().hidden, false, 'a click inside keeps it open')
    heard.click({ target: { closest: () => null } })
    assert.equal(menu().hidden, true)
    assert.equal(byId('filter-jump').textContent, '1 needs you')
    byId('filter-menu-bots').click()
    byId('filter-bots-Alpha').click()
    assert.equal(menu().hidden, true, 'picking closes the menu')
    assert.equal(byId('lane-needs_you').dataset.hot, 'true', 'still amber while the filter hides the item')
    byId('filter-tag-bots-Alpha').click()
    assert.equal(byId('filter-tag-bots-Alpha'), null)
    assert.ok(root.textContent.includes('Synthetic title 2'))
    byId('done-toggle').click()
    refreshOf(root).click() // a redraw keeps it folded
    await settle()
    assert.equal(root.find((n) => n.className === 'done-box')!.hidden, true)
    assert.equal(byId('done-toggle').attrs['aria-expanded'], 'false')
  } finally {
    delete doc.addEventListener
  }
})

test('typing in the Board search narrows lanes and Done, and both show bot, project and provider tags', async () => {
  const root = new Node_('div')
  const base = { status: 'planned', links: [], workers: [], projects: ['p1'], pills: ['Site'], providers: ['claude'] }
  const data = {
    ok: true, finishedKnown: true, usage: [], usageKnown: true, bots: 1, botNames: ['Alpha'], fetchedAt: Date.now(),
    items: [{ ...base, id: 'a', number: 1, bot: 'Alpha', title: 'Paint the hull' }],
    finished: [{ ...base, id: 'b', number: 2, bot: 'Alpha', title: 'Order rope', status: 'done', outcome: 'Done', closedAt: Date.now() }]
  }
  mount(root as any, strict(async (name: string) => (name === 'board.read' ? data : { ok: false })))
  await settle()
  const pills = (cls: string) => root.find((n) => n.className.startsWith(cls))!.find((n) => n.className === 'tags st-pills')!.children.map((c) => c.textContent)
  assert.deepEqual(pills('card'), ['Alpha', 'Site', 'Claude'])
  assert.deepEqual(pills('done-row'), ['Alpha', 'Site', 'Claude'])
  const search = root.find((n) => n.id === 'board-search')! as any
  const type = (value: string) => { search.value = value; for (const f of search.handlers.input) f() }
  type('rope')
  assert.equal(search.hidden, false)
  assert.equal(root.find((n) => n.className.startsWith('card')), null)
  assert.ok(root.find((n) => n.className === 'done-row'))
  type('hull')
  assert.ok(root.find((n) => n.className.startsWith('card')))
  assert.equal(root.find((n) => n.className === 'done-row'), null)
})

test('a finished item read from Orca shows its provider on the Done row and is found by it', async () => {
  const at = Date.now()
  const chatId = '66666666-6666-4666-8666-666666666666'
  const shut = (n: number, over: object) => ({ uid: `u${n}`, number: n, title: `Synthetic title ${n}`, status: 'done', closedAt: at - n, links: [], ...over })
  const run = async (args: string[]) => {
    const k = args.join(' ')
    const answer = (result: object) => JSON.stringify({ ok: true, result })
    if (k === 'bot list --json') return answer({ bots: [{ id: 'b1', name: 'Alpha' }] })
    if (k === 'agent list --json') return answer({ agents: [{ orcaSessionId: chatId, kind: 'chat', agent: 'claude' }] })
    if (k.includes('--status done,canceled')) return answer({ botId: 'b1', botName: 'Alpha', counts: {}, items: [shut(1, { links: [link('ctx_1', 'codex')], chat: { id: chatId, kind: 'home' } }), shut(2, { chat: { id: chatId, kind: 'home' } })] })
    if (k.startsWith('bot item list')) return answer({ botId: 'b1', botName: 'Alpha', counts: {}, items: [] })
    if (k === 'account list --json') return answer({ rateLimits: {} })
    throw new Error('not faked')
  }
  const board = await readBoard(run)
  assert.deepEqual(board.finished.map((i: any) => i.providers), [['codex'], ['claude']])
  assert.ok(!JSON.stringify(board).includes(chatId), 'the chat id never reaches the board')
  const after = await readDone(run, ['Alpha'])
  assert.deepEqual(after.finished.map((i: any) => i.providers), [['codex'], ['claude']])
  assert.ok(!JSON.stringify(after).includes(chatId))

  const root = new Node_('div')
  mount(root as any, strict(async (name: string) => (name === 'board.read' ? { ok: true, fetchedAt: at, ...board } : { ok: false })))
  await settle()
  const rows = () => {
    const found: Node_[] = []
    const walk = (n: Node_) => { if (n.className === 'done-row') found.push(n); n.children.forEach(walk) }
    walk(root)
    return found.map((r) => r.find((n) => n.className === 'st-pill provider-pill')!.textContent)
  }
  assert.deepEqual(rows(), ['Codex', 'Claude'])
  const search = root.find((n) => n.id === 'board-search')! as any
  search.value = 'codex'
  for (const f of search.handlers.input) f()
  assert.deepEqual(rows(), ['Codex'])
})

test('Done holds the 24 hours up to the boundary by completion time, the Archive the rest, and an open Board rolls over', async () => {
  let at = 10 * DONE_MS
  const row = (n: number, closedAt: number | null, over = {}) => ({ id: `f${n}`, number: n, bot: 'Alpha', title: `Row ${n}`, outcome: 'Done', closedAt, lastActivityAt: at, updatedAt: at, ...over })
  const finished = [row(1, at - DONE_MS + 60000), row(2, at - DONE_MS), row(3, at - DONE_MS - 1), row(4, at - 1000, { outcome: 'Cancelled' }), row(5, null)]
  const ticks: [Function, number][] = []
  const root = new Node_('div')
  mount(root as any, strict(doneBoard(finished, { fetchedAt: at })), { now: () => at, every: ((f: Function, ms: number) => { ticks.push([f, ms]) }) as any })
  await settle()
  const tick = () => ticks.find(([, ms]) => ms === 60000)![0]()
  const listed = (cls: string) => all(root, (n) => n.className === cls).map((r) => r.dataset.uid).sort()
  const archived = () => {
    archiveOf(root).click()
    const ids = listed('archive-row')
    switchOf(root, 'Board').click()
    return ids
  }
  assert.deepEqual(listed('done-row'), ['f1', 'f2', 'f4'])
  assert.deepEqual(archived(), ['f3', 'f5'])
  archiveOf(root).click()
  assert.ok(root.find((n) => n.className === 'archive')!.textContent.includes('No completion time'))
  switchOf(root, 'Board').click()
  // A millisecond later the row at the boundary leaves, with no event and no new read.
  at += 1
  tick()
  assert.deepEqual(listed('done-row'), ['f1', 'f4'])
  assert.deepEqual(archived(), ['f2', 'f3', 'f5'])
  at += DONE_MS
  tick()
  assert.deepEqual(listed('done-row'), [])
  assert.ok(root.find((n) => n.className === 'done')!.textContent.includes('Nothing finished in the last 24 hours.'))
  assert.deepEqual(archived(), ['f1', 'f2', 'f3', 'f4', 'f5'])
})

test('a held question is one icon tag that keeps its words and still opens the item, and a card holds the bot in its tag', async () => {
  const card = (n: number, over: object) => ({ id: `u${n}`, number: n, bot: 'Alpha', title: `Synthetic ${n}`, status: 'needs_you', statusLabel: 'Needs you', kind: null, workers: [], projects: [], ...over })
  const root = new Node_('div')
  const opened: string[] = []
  const data = await doneBoard([], { items: [card(1, { kind: 'action' }), card(2, {}), card(3, { bot: undefined, status: 'planned' })] })()
  mount(root as any, strict(async (name: string, input?: any) => (name === 'board.read' ? data : name === 'item.read' ? (opened.push(input.uid), { ok: false }) : { ok: false })))
  await settle()
  const cards = all(root, (n) => n.tag === 'article')
  const tags = (c: Node_) => all(c, (n) => n.className === 'question-tag')
  const asking = cards.find((c) => c.textContent.includes('Synthetic 1'))!
  assert.equal(tags(asking).length, 1)
  assert.equal(all(root, (n) => n.className === 'question-tag').length, 1)
  assert.equal(tags(asking)[0].attrs.role, 'img')
  assert.equal(tags(asking)[0].attrs['aria-label'], 'Question for you')
  assert.ok(tags(asking)[0].title.includes('Orca holds a question for you on this item'))
  const bot = all(asking, (n) => n.className === 'st-pill bot-pill')[0]
  assert.deepEqual(bot.children.map((c) => c.className), ['bot-dot', 'bot-name'])
  assert.equal(all(asking, (n) => n.className === 'bot-dot').length, 1) // no second avatar outside the tag
  const unowned = cards.find((c) => c.textContent.includes('Synthetic 3'))!
  assert.equal(all(unowned, (n) => n.className.includes('bot-pill') || n.className === 'bot-dot').length, 0)
  tags(asking)[0].click()
  await settle()
  assert.deepEqual(opened, ['u1'])
})

test('a version tag after the project is its own tag, and leaves the shown title on the Board, Done and Archive', async () => {
  const lookup = [['[Web] [0.38.0] Ship it', 'Ship it', '0.38.0'], ['[Web] [v1.2] Plain', 'Plain', '1.2'], ['[Web] [draft] Keep', '[draft] Keep', undefined], ['[0.38.0] Alone', 'Alone', undefined], ['Web [0.38.0] Loose', 'Web [0.38.0] Loose', undefined], ['[Web] [2.0.0]', 'Web', '2.0.0']] as const
  for (const [title, name, version] of lookup) {
    const read: any = readTitle(title, new Map())
    assert.deepEqual([read.name, read.version], [name, version], title)
    assert.equal(read.title, title, 'the whole title is kept')
  }
  const versioned = { project: 'Web', pills: ['Web'], projects: ['web'], name: 'Ship it', version: '0.38.0', title: '[Web] [0.38.0] Ship it' }
  const open = { ...versioned, id: 'o', number: 1, bot: 'Alpha', status: 'planned', statusLabel: 'Planned', workers: [] }
  const rows = [Date.now() - 1, Date.now() - 2 * DAY].map((closedAt, i) => ({ ...versioned, id: `d${i}`, number: i + 2, bot: 'Alpha', outcome: 'Done', closedAt }))
  const root = new Node_('div')
  mount(root as any, strict(doneBoard(rows, { items: [open], projects: [{ id: 'web', name: 'Web' }] })))
  await settle()
  const tagged = (n: Node_) => all(n, (x) => x.className.split(' ').includes('version-pill')).map((x) => x.textContent)
  const shows = (n: Node_) => {
    assert.deepEqual(tagged(n), ['0.38.0'])
    assert.ok(n.textContent.includes('Ship it') && !n.textContent.includes('[0.38.0]') && !n.textContent.includes('[Web]'))
  }
  shows(root.find((n) => n.tag === 'article')!)
  shows(root.find((n) => n.className === 'done-item')!)
  archiveOf(root).click()
  shows(root.find((n) => n.className === 'archive')!)
})

test('the Done heading keeps Archive when Done is closed or unread, and the Board tab comes back with focus', async () => {
  for (const finishedKnown of [true, false]) {
    const root = new Node_('div')
    mount(root as any, strict(doneBoard(finishedRows(1), { finishedKnown, items: [{ id: 'o', number: 1, bot: 'Alpha', title: 't', status: 'planned', statusLabel: 'Planned', workers: [] }] })))
    await settle()
    const board = switchOf(root, 'Board')
    let focused = 0
    ;(board as any).focus = () => (focused += 1)
    const toggle = root.find((n) => n.id === 'done-toggle')
    if (finishedKnown) {
      toggle!.click()
      assert.equal(toggle!.attrs['aria-expanded'], 'false')
    }
    const button = archiveOf(root)
    assert.equal(button.type, 'button')
    button.click()
    assert.equal(focused, 1)
    assert.equal(board.attrs['aria-pressed'], 'true')
    assert.ok(root.find((n) => n.className === 'archive-wrap' && !n.hidden))
    assert.ok(root.find((n) => n.className === 'board' && n.hidden))
    board.click()
    assert.ok(root.find((n) => n.className === 'board' && !n.hidden))
    assert.ok(root.find((n) => n.className === 'archive-wrap' && n.hidden))
  }
})
