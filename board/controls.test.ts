import { strict } from './teststand.ts'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { createActivate } from '../worker.mjs'
import { botsView } from './bots.js'
import { closeSummary, controlsFor, keepResult, pickChat, releaseResult, stopResult, stopSummary } from './controls.mjs'
import { liveWorkers, mergeFinished, normalizeBotWork, normalizeSupervised } from './ledger.mjs'
import { readAgents } from './live.mjs'
import { createStatusView } from './statusview.js'

// These mounts must not read the settings file in the real home folder.
const settingsStub = { read: async () => ({ privateBots: [] as string[], packs: {} }), publish: async () => false, projects: () => ({}) }

// Synthetic data only: invented names, ids and paths. The CLI and the host are mocks; nothing real is touched.
const CHAT_HOME = '11111111-1111-4111-8111-111111111111'
const CHAT_NEW = '22222222-2222-4222-8222-222222222222'

const ok = (result: object) => JSON.stringify({ ok: true, result })
const WS = (id: string, name: string) => ({ id, kind: 'worktree', name, path: `/x/${name}`, branch: 'b', hostId: 'local', status: { state: 'working', unread: false, terminalCount: name === 'chat-only' ? 0 : 1, lastActivityAt: 1 } })
const workspaces = [WS('r::/x/panes', 'panes'), WS('r::/x/chat-only', 'chat-only'), WS('folder:f1', 'notes')]
const agentRows = () => [
  { terminalId: 'term_run', title: 'Pane worker', agent: 'claude', state: 'working', stateStartedAt: 100 },
  { terminalId: 'term_done', title: 'Plain agent', agent: 'codex', state: 'done', stateStartedAt: 200 },
  { terminalId: 'term_sup', title: 'Settled pane', agent: 'gemini', state: 'done', stateStartedAt: 300 }
]
const sup = (dispatchId: string, over: object = {}) => ({ dispatchId, taskId: `task_${dispatchId}`, state: 'succeeded', liveness: 'exited', workspace: 'r::/x/panes', ...over })
const supervisedRows = () => [
  sup('ctx_pane', { state: 'ready', liveness: 'live', agent: 'claude/model-a', terminal: 'term_run', terminalState: 'active' }),
  sup('ctx_chat', { state: 'ready', liveness: 'live', agent: 'claude/model-b', terminal: 'structworker_1', terminalState: 'active', workspace: 'r::/x/chat-only' }),
  sup('ctx_sup', { terminal: 'term_sup', terminalState: 'reclaimable' }),
  sup('ctx_held', { terminal: 'structworker_2', terminalState: 'active', workspace: 'folder:f1' }),
  sup('ctx_kept', { terminal: 'structworker_3', terminalState: 'retained' }),
  sup('ctx_gone', { terminal: 'structworker_4', terminalState: 'released', workspace: 'r::/x/removed' })
]
const work = [
  ['ctx_pane', 'Pane task', 'working'],
  ['ctx_chat', 'Chat task', 'working'],
  ['ctx_held', 'Held task', 'completed'],
  ['ctx_kept', 'Kept task', 'completed'],
  ['ctx_gone', 'Gone task', 'completed']
].map(([dispatchId, title, state]) => ({ dispatchId, title, state, agent: 'claude', workspace: 'panes', startedAt: 50 }))

async function setup(over: { run?: (k: string) => string | undefined; agentList?: () => any[] } = {}) {
  let t = 1_000_000
  const ran: string[][] = []
  const calls: [string, any][] = []
  let list = agentRows
  const run = async (args: string[]) => {
    ran.push(args)
    const k = args.join(' ')
    const own = over.run?.(k)
    if (own !== undefined) return own
    if (k === 'bot list --json') return ok({ bots: [{ id: 'b1', name: 'Alpha Bot', agent: 'claude', paused: false, linked: [], chats: { count: 1, home: true } }] })
    if (k === 'bot work list --bot Alpha Bot --json') return ok({ botName: 'Alpha Bot', items: work, workspaces: [{ id: 'r::/x/panes', name: 'panes' }] })
    if (k === 'orchestration worker-list --json') return ok({ workers: supervisedRows() })
    if (k.startsWith('orchestration worker-stop ')) return ok({ state: 'stopped', alreadySettled: false, processAction: 'closed_agent_terminal' })
    if (k.startsWith('orchestration worker-release ')) return ok({ state: 'released', processAction: 'closed_agent_terminal' })
    if (k.startsWith('orchestration worker-keep-open ')) return ok({ state: 'retained', processAction: 'none' })
    if (k.startsWith('terminal close ')) return ok({ close: {} })
    if (k === 'bot chats --bot Alpha Bot --json') return ok({ bot: 'Alpha Bot', chats: [{ id: CHAT_NEW, lastActivityAt: 9, home: false, closed: false }, { id: CHAT_HOME, lastActivityAt: 1, home: true, closed: false }] })
    if (k.startsWith('bot chats open ')) return ok({ focused: true })
    throw Object.assign(new Error('unexpected ' + k), { code: 'cli_failed' })
  }
  const host = mockHost({
    results: {
      'workspace.list': { workspaces, truncated: false },
      'agents.list': (p: any) => ({ agents: p.workspaceId === 'r::/x/panes' ? (over.agentList ?? list)() : [] }),
      'workspace.open': (p: any) => (calls.push(['workspace.open', p]), { opened: true })
    }
  })
  const board = { items: [], bots: 1, skippedBots: 0, pageCount: 1, truncated: false, countsMatch: true, usage: [], usageKnown: true, finished: [], finishedKnown: true, workersRead: 0, workersTotal: 0 }
  const worker = await mountWorker({ default: createActivate({ defaults: settingsStub, read: async () => board, run, now: () => t, agents: (h: any) => readAgents(h) }) }, { host })
  const read = async () => {
    t += 3000
    const r: any = await worker.request('workers.read')
    assert.equal(r.ok, true)
    return r
  }
  const mutations = () => ran.map((a) => a.join(' ')).filter((k) => /worker-(stop|release|keep-open)|terminal close|bot chats open/.test(k))
  return { worker, host, ran, calls, read, mutations, later: (ms: number) => (t += ms) }
}
const named = (r: any, name: string) => [...r.running, ...r.finished].find((w: any) => w.name === name)
const req = async (s: any, name: string, input: object): Promise<any> => s.worker.request(name, input)

test('rows offer only what their ids allow, and no id reaches the panel', async () => {
  const s = await setup()
  const r = await s.read()
  const flags = (n: string) => {
    const w = named(r, n)
    assert.ok(w, n)
    return ['canOpenWorkspace', 'canStop', 'canClose', 'canKeepOpen', 'keptOpen', 'canRead', 'terminalOpen'].filter((k) => w[k]).join(' ')
  }
  assert.equal(flags('Pane worker'), 'canOpenWorkspace canStop canKeepOpen canRead')
  assert.equal(flags('Chat task'), 'canOpenWorkspace canStop canKeepOpen', 'a chat worker with no pane is listed and can be stopped')
  assert.equal(flags('Plain agent'), 'canOpenWorkspace canClose canRead terminalOpen')
  assert.equal(flags('Settled pane'), 'canOpenWorkspace canClose canKeepOpen canRead terminalOpen')
  assert.equal(flags('Held task'), 'canOpenWorkspace canClose canKeepOpen terminalOpen')
  assert.equal(flags('Kept task'), 'canOpenWorkspace canClose keptOpen terminalOpen')
  assert.equal(flags('Gone task'), '', 'released and its workspace is gone')
  assert.equal(r.running.length, 2, 'no duplicate rows')
  assert.ok(!/term_|structworker|ctx_|r::|folder:|\/x\/|workspaceId|dispatchId|terminalId/.test(JSON.stringify(r)), 'ids and paths stay in the worker')
  assert.deepEqual(s.mutations(), [], 'reading changes nothing')
  assert.deepEqual(s.worker.refusals, [])
  await s.worker.deactivate()
})

test('a row key from before a worker restart matches no row afterwards', async () => {
  const before = await setup()
  const old = named(await before.read(), 'Held task').key
  await before.worker.deactivate()
  const s = await setup()
  const r = await s.read()
  assert.notEqual(named(r, 'Held task').key, old)
  assert.ok(![...r.running, ...r.finished].some((w: any) => w.key === old))
  assert.equal((await req(s, 'workers.openWorkspace', { key: old })).ok, false)
  assert.deepEqual(s.calls, [])
  await s.worker.deactivate()
})

test('open workspace shows the id behind the key and refuses raw or stale input', async () => {
  const s = await setup()
  const r = await s.read()
  assert.equal((await req(s, 'workers.openWorkspace', { key: named(r, 'Held task').key })).ok, true)
  assert.equal((await req(s, 'workers.openWorkspace', { key: named(r, 'Chat task').key })).ok, true)
  assert.deepEqual(s.calls, [['workspace.open', { workspaceId: 'folder:f1' }], ['workspace.open', { workspaceId: 'r::/x/chat-only' }]])
  for (const input of [{ workspaceId: 'folder:f1' }, { key: 'w999' }, { key: named(r, 'Gone task').key }, {}]) assert.equal((await req(s, 'workers.openWorkspace', input)).ok, false)
  assert.equal(s.calls.length, 2)
  await s.worker.deactivate()
})

test('stop: the plan runs nothing, the token works once, argv is fixed', async () => {
  const s = await setup()
  const r = await s.read()
  const key = named(r, 'Chat task').key
  const plan = await req(s, 'workers.plan', { key, action: 'stop' })
  assert.equal(plan.ok, true)
  assert.ok(plan.summary.includes('"Chat task"') && plan.summary.includes('not deleted'))
  assert.deepEqual(s.mutations(), [])
  const done = await req(s, 'action.apply', { token: plan.token })
  assert.deepEqual(done, { ok: true, message: 'Stopped "Chat task".' })
  assert.deepEqual(s.ran.at(-1), ['orchestration', 'worker-stop', '--dispatch', 'ctx_chat', '--json'])
  assert.equal((await req(s, 'action.apply', { token: plan.token })).ok, false, 'one use')
  assert.equal(s.mutations().length, 1)
  await s.worker.deactivate()
})

test('confirmation tokens expire after five minutes, and bad input plans nothing', async () => {
  const s = await setup()
  const r = await s.read()
  const plan = await req(s, 'workers.plan', { key: named(r, 'Pane worker').key, action: 'stop' })
  s.later(5 * 60 * 1000 + 1)
  assert.equal((await req(s, 'action.apply', { token: plan.token })).ok, false)
  for (const input of [{ dispatchId: 'ctx_chat', action: 'stop' }, { key: 'ctx_chat', action: 'stop' }, { key: named(r, 'Plain agent').key, action: 'stop' }, { key: named(r, 'Pane worker').key, action: 'close' }, { key: named(r, 'Pane worker').key, action: 'nope' }, { key: named(r, 'Gone task').key, action: 'close' }, { action: 'stop' }]) {
    const p = await req(s, 'workers.plan', input)
    assert.equal(p.ok, false, JSON.stringify(input))
    assert.equal(p.token, undefined)
  }
  assert.equal((await req(s, 'action.apply', { token: 'made-up' })).ok, false)
  assert.deepEqual(s.mutations(), [])
  await s.worker.deactivate()
})

test('close routes a held supervised terminal to release and a plain one to terminal close', async () => {
  const s = await setup()
  const r = await s.read()
  for (const [name, argv] of [
    ['Held task', ['orchestration', 'worker-release', '--dispatch', 'ctx_held', '--json']],
    ['Settled pane', ['orchestration', 'worker-release', '--dispatch', 'ctx_sup', '--json']],
    ['Kept task', ['orchestration', 'worker-release', '--dispatch', 'ctx_kept', '--json']],
    ['Plain agent', ['terminal', 'close', '--terminal', 'term_done', '--json']]
  ] as [string, string[]][]) {
    const plan = await req(s, 'workers.plan', { key: named(r, name).key, action: 'close' })
    assert.ok(plan.summary.includes('No files or worktrees are deleted.'), name)
    assert.equal(plan.summary.includes('kept open'), name === 'Kept task')
    const out = await req(s, 'action.apply', { token: plan.token })
    assert.deepEqual(out, { ok: true, message: 'Terminal closed.' }, name)
    assert.deepEqual(s.ran.at(-1), argv)
  }
  assert.equal(s.mutations().length, 4)
  await s.worker.deactivate()
})

test('a plain terminal that started working again, or is gone, is not closed', async () => {
  let state = 'done'
  const s = await setup({ agentList: () => (state === 'gone' ? [] : [{ terminalId: 'term_done', title: 'Plain agent', agent: 'codex', state, stateStartedAt: 200 }]) })
  const r = await s.read()
  for (const next of ['working', 'gone']) {
    state = 'done'
    const plan = await req(s, 'workers.plan', { key: named(r, 'Plain agent').key, action: 'close' })
    state = next
    const out = await req(s, 'action.apply', { token: plan.token })
    assert.equal(out.ok, false, next)
    assert.match(out.message, /not closed|nothing was closed/)
  }
  assert.deepEqual(s.mutations(), [])
  await s.worker.deactivate()
})

test('refused or failed commands are reported plainly and never echo CLI text', async () => {
  const s = await setup({
    run: (k) => {
      if (k.startsWith('orchestration worker-release')) return ok({ state: 'retained', processAction: 'none', reason: 'SECRET' })
      if (k.startsWith('orchestration worker-stop')) throw Object.assign(new Error('SECRET stderr'), { code: 'cli_failed' })
    }
  })
  const r = await s.read()
  const close = await req(s, 'workers.plan', { key: named(r, 'Held task').key, action: 'close' })
  const a = await req(s, 'action.apply', { token: close.token })
  assert.deepEqual(a, { ok: false, message: 'Orca kept that terminal open, so nothing was closed.' })
  const stop = await req(s, 'workers.plan', { key: named(r, 'Chat task').key, action: 'stop' })
  const b = await req(s, 'action.apply', { token: stop.token })
  assert.deepEqual(b, { ok: false, message: 'Orca could not confirm the stop. Check the list again.' })
  await s.worker.deactivate()
})

test('keep open runs without a confirm, only where offered, and the next read is fresh', async () => {
  const s = await setup()
  const r = await s.read()
  const key = named(r, 'Held task').key
  const reads = () => s.ran.filter((a) => a[1] === 'worker-list').length
  const before = reads()
  assert.deepEqual(await req(s, 'workers.keepOpen', { key }), { ok: true, message: 'Kept open.' })
  assert.deepEqual(s.ran.at(-1), ['orchestration', 'worker-keep-open', '--dispatch', 'ctx_held', '--json'])
  await s.worker.request('workers.read')
  assert.equal(reads(), before + 1, 'not answered from the cache')
  for (const input of [{ key: named(r, 'Kept task').key }, { key: named(r, 'Plain agent').key }, { key: 'ctx_held' }, { dispatchId: 'ctx_held' }]) assert.equal((await req(s, 'workers.keepOpen', input)).ok, false)
  assert.equal(s.mutations().length, 1)
  await s.worker.deactivate()
})

test('open chat: the Home chat of a listed bot, with fixed argv', async () => {
  const s = await setup()
  assert.deepEqual(await req(s, 'bots.chat', { bot: 'Alpha Bot' }), { ok: true })
  assert.deepEqual(s.ran.slice(-2), [['bot', 'chats', '--bot', 'Alpha Bot', '--json'], ['bot', 'chats', 'open', CHAT_HOME, '--bot', 'Alpha Bot', '--focus', '--json']])
  const n = s.ran.length
  for (const input of [{ bot: 'Nobody' }, { bot: '--all' }, { chatId: CHAT_HOME }, {}]) assert.equal((await req(s, 'bots.chat', input)).ok, false)
  assert.ok(s.ran.slice(n).every((a) => a.join(' ') === 'bot list --json'), 'nothing else ran')
  await s.worker.deactivate()
})

test('chat lookup: Home first, else most recent; strict ids; closed and foreign answers are ignored', () => {
  const page = (chats: any[], bot = 'A') => ({ ok: true, result: { bot, chats } })
  const c = (id: string, at: number, over: object = {}) => ({ id, lastActivityAt: at, home: false, closed: false, ...over })
  assert.equal(pickChat(page([c(CHAT_NEW, 5), c(CHAT_HOME, 1, { home: true })]), 'A'), CHAT_HOME)
  assert.equal(pickChat(page([c(CHAT_HOME, 1), c(CHAT_NEW, 5)]), 'A'), CHAT_NEW)
  assert.equal(pickChat(page([c('--focus', 9, { home: true }), c(`${CHAT_NEW} x`, 8), c(CHAT_HOME, 1)]), 'A'), CHAT_HOME)
  assert.equal(pickChat(page([c(CHAT_HOME, 1, { home: true, closed: true })]), 'A'), null)
  assert.equal(pickChat(page([c(CHAT_HOME, 1)], 'B'), 'A'), null)
  assert.equal(pickChat({ ok: false }, 'A'), null)
})

test('pure rules and plain sentences', () => {
  assert.deepEqual(controlsFor({ dispatchId: 'd', terminalState: 'released', terminalOpen: false }, { finished: true }), {})
  assert.deepEqual(controlsFor({ dispatchId: 'd', terminalState: null, autoReleaseAt: true, terminalOpen: false }, { finished: true }), { canKeepOpen: true })
  assert.deepEqual(controlsFor({ dispatchId: 'd', terminalId: 't', terminalState: 'released', terminalOpen: true }, { finished: true }), { close: 'terminal', canClose: true })
  assert.equal(stopResult({ state: 'stopped', processAction: 'closed_agent_terminal', helpers: [{ outcome: 'kept_open' }] }, 'N').message, 'Stopped "N". 1 helper you kept open is still running.')
  assert.equal(stopResult({ state: 'stop_unknown' }, 'N').ok, false)
  assert.equal(releaseResult({ state: 'release_unknown' }).ok, false)
  assert.equal(keepResult({ state: 'already_released' }).ok, false)
  const all = [stopSummary('N'), closeSummary('N', { kind: 'release', kept: true }), closeSummary('N', { kind: 'terminal' })].join(' ')
  assert.ok(!all.includes('\u2014'))
})

test('a finished task with a live terminal is settled, and a live worker is not also listed as finished', () => {
  const page = (workers: any[]) => ({ ok: true, result: { workers } })
  const records = [
    ...normalizeBotWork({ ok: true, result: { items: [{ dispatchId: 'ctx_l', state: 'completed', title: 'Live one', agent: 'claude', workspace: 'a' }], workspaces: [{ id: 'r::/a', name: 'a' }] } }, 'Alpha'),
    ...normalizeSupervised(page([{ dispatchId: 'ctx_l', state: 'ready', liveness: 'live' }, { dispatchId: 'ctx_s', state: 'succeeded', liveness: 'live', terminalState: 'active' }]))
  ]
  assert.deepEqual(liveWorkers(records).map((w: any) => [w.dispatchId, w.title, w.workspaceId]), [['ctx_l', 'Live one', 'r::/a']])
  const rows = mergeFinished({ open: [], records, now: 1 })
  assert.deepEqual(rows.map((x: any) => [x.dispatchId, x.terminalOpen]), [['ctx_s', true]])
})

test('chat-mode workers with no terminal pane are listed as running, with stats and controls', async () => {
  const chatOnly = [WS('r::/x/chat-only', 'chat-only')]
  const run = async (args: string[]) => {
    const k = args.join(' ')
    if (k === 'bot list --json') return ok({ bots: [{ id: 'b1', name: 'Alpha Bot', agent: 'claude', paused: false, linked: [], chats: { count: 1, home: true } }] })
    if (k === 'bot work list --bot Alpha Bot --json') return ok({ botName: 'Alpha Bot', workspaces: [{ id: 'r::/x/chat-only', name: 'chat-only' }], items: [
      { dispatchId: 'ctx_one', title: 'In a worktree', agent: 'claude', state: 'working', workspace: 'chat-only', startedAt: 10 },
      { dispatchId: 'ctx_two', title: 'No workspace', agent: 'claude', state: 'working', workspace: null, startedAt: 20 },
      { dispatchId: 'ctx_ask', title: 'Asking', agent: 'codex', state: 'waiting', workspace: null, startedAt: 30 },
      { dispatchId: 'ctx_old', title: 'Stale', agent: 'codex', state: 'working', workspace: null, startedAt: 5 }
    ] })
    if (k === 'orchestration worker-list --json') return ok({ workers: [
      sup('ctx_one', { state: 'ready', liveness: 'live', agent: 'claude/model-a', terminalState: 'active', workspace: 'r::/x/chat-only' }),
      sup('ctx_two', { state: 'ready', liveness: 'live', agent: 'claude/model-b', terminalState: 'active', workspace: null }),
      sup('ctx_old', { state: 'succeeded' })
    ] })
    throw new Error('unexpected ' + k)
  }
  const host = mockHost({ results: { 'workspace.list': { workspaces: chatOnly.map((w) => ({ ...w, status: { ...w.status, terminalCount: 0 } })), truncated: false }, 'agents.list': { agents: [] } } })
  const board = { items: [{ id: 'u1', number: 1, title: 'T', bot: 'Alpha Bot', status: 'in_progress', workers: [{ ref: 'ctx_ask', model: 'model-c', workspace: 'from-board' }] }], bots: 1, skippedBots: 0, pageCount: 1, truncated: false, countsMatch: true, usage: [], usageKnown: true, finished: [], finishedKnown: true, workersRead: 1, workersTotal: 1 }
  const worker = await mountWorker({ default: createActivate({ defaults: settingsStub, read: async () => board, run, agents: (h: any) => readAgents(h) }) }, { host })
  await worker.request('board.read')
  const r: any = await worker.request('workers.read')
  assert.deepEqual(r.running.map((w: any) => [w.name, w.state, w.model, w.workspace, w.canRead, w.canFocus, Boolean(w.canStop), Boolean(w.canKeepOpen), Boolean(w.canOpenWorkspace)]), [
    ['Asking', 'waiting', 'model-c', 'from-board', false, false, true, true, false],
    ['In a worktree', 'working', 'model-a', 'chat-only', false, false, true, true, true],
    ['No workspace', 'working', 'model-b', null, false, false, true, true, false]
  ])
  assert.deepEqual(r.finished.map((w: any) => w.name), ['Stale'], 'work the supervised list settled is finished, not running')
  await worker.deactivate()
})

// ---- UI ----
class N {
  tag: string; className = ''; children: N[] = []; attrs: Record<string, string> = {}; handlers: Record<string, Function[]> = {}
  hidden = false; disabled = false; id = ''; type = ''; value = ''; tabIndex = 0; dataset: Record<string, string> = {}; style = { setProperty() {} }; classList = { add() {}, remove() {} }; title = ''; _text = ''
  constructor(tag: string) { this.tag = tag }
  get textContent(): string { return this._text + this.children.map((c) => c.textContent).filter(Boolean).join(' ') }
  set textContent(v: string) { this._text = v; this.children = [] }
  get lastChild() { return this.children[this.children.length - 1] }
  append(...n: N[]) { this.children.push(...n) }
  replaceChildren(...n: N[]) { this.children = n; this._text = '' }
  setAttribute(k: string, v: string) { this.attrs[k] = v }
  addEventListener(t: string, f: Function) { (this.handlers[t] ??= []).push(f) }
  focus() {}
  contains() { return false }
  querySelectorAll() { return this.all((n) => n.tag === 'button') }
  find(p: (n: N) => boolean): N | null { return this.all(p)[0] ?? null }
  all(p: (n: N) => boolean): N[] { return [...(p(this) ? [this] : []), ...this.children.flatMap((c) => c.all(p))] }
  click() { for (const f of this.handlers.click ?? []) f() }
}
;(globalThis as any).document = { createElement: (t: string) => new N(t) }
const settle = () => new Promise((r) => setTimeout(r, 30))
const buttons = (root: N, label: string) => root.all((n) => n.tag === 'button' && n.textContent === label)
const uiRow = (over: object) => ({ key: 'a', name: 'Runner', bot: null, agent: 'claude', model: null, workspace: 'w', state: 'working', stateLabel: 'Working', since: 1, ...over })
const listing = (running: any[], finished: any[] = []) => ({ ok: true, fetchedAt: 100000, running, finished, chats: [], idle: [], bots: [], omittedRunning: 0, omittedFinished: 0, truncated: false, skipped: 0, finishedHidden: 0, ledger: { bots: true, supervised: true } })

test('UI: Stop and Close confirm inside their row; Cancel runs nothing; Confirm applies once', async () => {
  const calls: any[] = []
  let running = [uiRow({ canStop: true, canOpenWorkspace: true })]
  const finished = [uiRow({ key: 'b', name: 'Closer', state: 'done', outcome: 'completed', terminalOpen: true, canClose: true })]
  const v = createStatusView({
    request: strict(async (name: string, input: any) => {
      if (name !== 'workers.read') calls.push([name, input])
      if (name === 'workers.plan') return { ok: true, token: `tok-${input.action}`, summary: `Summary of ${input.action}` }
      if (name === 'action.apply') return (running = []), { ok: true, message: 'Stopped "Runner".' }
      if (name === 'workers.openWorkspace') return { ok: true }
      return listing(running, finished)
    })
  })
  await v.load()
  const root = v.node as any as N
  assert.ok(!root.textContent.includes('no terminal'))
  root.find((n) => n.className.includes('st-go'))!.click()
  await settle()
  assert.deepEqual(calls.at(-1), ['workers.openWorkspace', { key: 'a' }])
  root.find((n) => n.className === 'st-toggle')!.click()
  buttons(root, 'Close')[0].click()
  await settle()
  let articles = root.all((n) => n.tag === 'article')
  assert.equal(articles[0].all((n) => n.className.includes('st-confirm')).length, 0)
  assert.ok(articles[1].textContent.includes('Summary of close'), 'inside that exact row')
  buttons(root, 'Cancel')[0].click()
  assert.equal(root.all((n) => n.className.includes('st-confirm')).length, 0)
  assert.ok(!calls.some((c) => c[0] === 'action.apply'))
  buttons(root, 'Stop')[0].click()
  await settle()
  assert.equal(buttons(root, 'Stop worker').length, 1)
  assert.ok(buttons(root, 'Stop worker')[0].className.includes('btn-danger'))
  assert.equal(root.all((n) => n.className.includes('btn-primary')).length, 0, 'no filled button on a calm row')
  buttons(root, 'Stop worker')[0].click()
  await settle()
  assert.deepEqual(calls.filter((c) => c[0] === 'action.apply'), [['action.apply', { token: 'tok-stop' }]])
  assert.ok(root.textContent.includes('Stopped "Runner".') && root.textContent.includes('Nothing is running.'))
})

test('UI: a confirm box goes when its row no longer offers the action; a refused plan shows why', async () => {
  let row = uiRow({ canStop: true })
  const v = createStatusView({ request: strict(async (name: string) => (name === 'workers.plan' ? { ok: true, token: 't', summary: 'S' } : listing([row]))) })
  await v.load()
  const root = v.node as any as N
  buttons(root, 'Stop')[0].click()
  await settle()
  await v.load()
  assert.equal(buttons(root, 'Stop worker').length, 1, 'survives a refresh')
  row = uiRow({})
  await v.load()
  assert.equal(buttons(root, 'Stop worker').length, 0)
  const bad = createStatusView({ request: strict(async (name: string) => (name === 'workers.plan' ? { ok: false, message: 'Not now.' } : listing([uiRow({ canStop: true })]))) })
  await bad.load()
  buttons(bad.node as any, 'Stop')[0].click()
  await settle()
  assert.ok(bad.node.textContent.includes('Not now.'))
  assert.equal(buttons(bad.node as any, 'Stop worker').length, 0)
})

test('UI: Keep open calls once and then shows the quiet Kept open pill', async () => {
  const calls: string[] = []
  let row = uiRow({ canKeepOpen: true })
  const v = createStatusView({ request: strict(async (name: string) => (calls.push(name), name === 'workers.keepOpen' ? ((row = uiRow({ keptOpen: true })), { ok: true, message: 'Kept open.' }) : listing([row]))) })
  await v.load()
  const root = v.node as any as N
  buttons(root, 'Keep open')[0].click()
  await settle()
  assert.deepEqual(calls, ['workers.read', 'workers.keepOpen', 'workers.read'])
  assert.equal(buttons(root, 'Keep open').length, 0)
  assert.equal(buttons(root, 'Keep open').length, 0)
})

test('UI: each bot card has Open chat, which sends only the bot name and shows a failure in that card', async () => {
  const calls: any[] = []
  const data = { botNames: ['Alpha', 'Beta'], items: [] }
  const root = botsView({ data, now: 1, request: strict(async (n: string, input: any) => (n === 'bots.chat' ? (calls.push(input), input.bot === 'Beta' ? { ok: false, message: 'Orca could not open that chat.' } : { ok: true }) : {})), openExternal: async () => ({}), onOpen() {} }) as any as N
  const chats = buttons(root, 'Open chat')
  assert.equal(chats.length, 2)
  assert.equal(chats[1].attrs['aria-label'], 'Open chat with Beta')
  for (const c of chats) c.click()
  await settle()
  assert.deepEqual(calls, [{ bot: 'Alpha' }, { bot: 'Beta' }])
  const notes = root.all((n) => n.className.includes('chat-status')).map((n) => n.textContent)
  assert.deepEqual(notes, ['', 'Orca could not open that chat.'])
})

test('Close all asks Orca to close only the idle chats, once confirmed, and says why the rest stayed', async () => {
  const IDLE = '33333333-3333-4333-8333-333333333333'
  const BUSY = '44444444-4444-4444-8444-444444444444'
  const WAITING = '55555555-5555-4555-8555-555555555555'
  const HELD = '66666666-6666-4666-8666-666666666666'
  const agent = (id: string, state: string) => ({ orcaSessionId: id, kind: 'chat', agent: 'claude', state, title: 'Invented chat' })
  const chat = (id: string, home = false) => ({ id, title: 'Invented chat', home, closed: false })
  const s = await setup({
    run: (k) => {
      if (k === 'agent list --json') return ok({ agents: [agent(IDLE, 'done'), agent(BUSY, 'working'), agent(WAITING, 'waiting')] })
      if (k === 'bot chats --bot Alpha Bot --all --json') return ok({ bot: 'Alpha Bot', chats: [chat(IDLE), chat(BUSY), chat(WAITING), chat(CHAT_HOME, true), chat(HELD)] })
      if (k.startsWith('bot chats close ')) return ok({ bot: 'Alpha Bot', chats: [{ chatId: IDLE, status: 'closed' }, { chatId: HELD, status: 'refused', reason: 'It has open items.' }] })
      return undefined
    }
  })
  const r = await s.read()
  assert.equal(r.idle.reduce((n: number, t: any) => n + t.closable, 0), 2)
  assert.ok(!JSON.stringify(r).includes(IDLE), 'idle chat ids stay in the worker')
  const closes = () => s.ran.filter((a) => a[1] === 'chats' && a[2] === 'close')
  assert.equal((await req(s, 'workers.plan', { action: 'closeIdle' })).ok, false, 'there is no close of every column')
  const plan = await req(s, 'workers.plan', ALPHA)
  assert.match(plan.summary, /^Close 2 idle chats in Alpha Bot\?/)
  assert.deepEqual(closes(), [], 'planning closes nothing')
  const done = await req(s, 'action.apply', { token: plan.token })
  assert.deepEqual(closes(), [['bot', 'chats', 'close', IDLE, HELD, '--bot', 'Alpha Bot', '--json']])
  assert.deepEqual(done, { ok: true, message: 'Closed 1 chat. Left 1 open: It has open items (1).' })
  assert.equal((await req(s, 'action.apply', { token: plan.token })).ok, false, 'a token is used once')
  await s.worker.deactivate()
})

const ALPHA = { action: 'closeIdle', group: { mode: 'bot', label: 'Alpha Bot' } }

// Close all when `bot chats close` does not answer for every chat. Invented ids and names.
const idleId = (n: number) => `77777777-7777-4777-8777-${String(n).padStart(12, '0')}`
async function closeAll(count: number, answer: (ids: string[], call: number) => string) {
  const ids = Array.from({ length: count }, (_, n) => idleId(n))
  let call = 0
  const s = await setup({
    run: (k) => {
      if (k === 'agent list --json') return ok({ agents: [] })
      if (k === 'bot chats --bot Alpha Bot --all --json') return ok({ bot: 'Alpha Bot', chats: ids.map((id) => ({ id, title: 'Invented chat', home: false, closed: false })) })
      if (k.startsWith('bot chats close ')) return answer(k.split(' ').slice(3, -3), call++)
      return undefined
    }
  })
  await s.read()
  const plan = await req(s, 'workers.plan', ALPHA)
  const done = await req(s, 'action.apply', { token: plan.token })
  await s.worker.deactivate()
  return done.message as string
}
const timedOut = (): never => { throw Object.assign(new Error('timeout'), { code: 'timeout' }) }
const closedAll = (ids: string[]) => ok({ bot: 'Alpha Bot', chats: ids.map((chatId) => ({ chatId, status: 'closed' })) })

test('Close all says none were closed when the agent list cannot be read again at Confirm', async () => {
  let listable = true
  const s = await setup({
    run: (k) => {
      if (k === 'agent list --json') return listable ? ok({ agents: [] }) : undefined
      if (k === 'bot chats --bot Alpha Bot --all --json') return ok({ bot: 'Alpha Bot', chats: [idleId(1), idleId(2)].map((id) => ({ id, title: 'Invented chat', home: false, closed: false })) })
      return undefined
    }
  })
  await s.read()
  const plan = await req(s, 'workers.plan', ALPHA)
  listable = false
  const done = await req(s, 'action.apply', { token: plan.token })
  assert.deepEqual(done, { ok: false, message: 'The chats could not be read again, so none were closed.' })
  assert.equal(s.ran.filter((a) => a[1] === 'chats' && a[2] === 'close').length, 0)
  await s.worker.deactivate()
})

test('Close all does not call a timed-out batch left open', async () => {
  assert.equal(await closeAll(3, timedOut), 'Orca did not confirm 3. Refresh the list to check.')
})

test('Close all reports a chat missing from the answer as unconfirmed', async () => {
  const message = await closeAll(3, (ids) => closedAll(ids.slice(0, 2)))
  assert.equal(message, 'Closed 2 chats. Orca did not confirm 1. Refresh the list to check.')
})

test('Close all keeps one batch confirmed when the next times out', async () => {
  const message = await closeAll(103, (ids, call) => (call ? timedOut() : ok({ bot: 'Alpha Bot', chats: ids.map((chatId, n) => (n ? { chatId, status: 'closed' } : { chatId, status: 'refused', reason: 'It is a Home Chat.' })) })))
  assert.equal(message, 'Closed 99 chats. Left 1 open: It is a Home Chat (1). Orca did not confirm 3. Refresh the list to check.')
})

test('a column\u2019s Close all asks only about that column\u2019s idle chats that are still idle at Confirm', async () => {
  const [A, B, WOKE, OTHER, BUSY] = [1, 2, 3, 4, 5].map(idleId)
  const states: Record<string, string> = { [WOKE]: 'done', [BUSY]: 'working' }
  const chat = (id: string, project: string, home = false) => ({ id, title: `[${project}] Invented chat`, home, closed: false })
  const s = await setup({
    run: (k) => {
      if (k === 'agent list --json') return ok({ agents: Object.entries(states).map(([id, state]) => ({ orcaSessionId: id, kind: 'chat', agent: 'claude', state, title: 'Invented chat' })) })
      if (k === 'bot list --json') return ok({ bots: [{ id: 'b1', name: 'Alpha Bot', agent: 'claude', paused: false, linked: [], chats: { count: 6, home: true } }, { id: 'b2', name: 'Quiet Bot', agent: 'claude', paused: true, linked: [], chats: { count: 1, home: false } }] })
      if (k === 'bot work list --bot Quiet Bot --json') return ok({ botName: 'Quiet Bot', items: [], workspaces: [] })
      if (k === 'bot chats --bot Alpha Bot --all --json') return ok({ bot: 'Alpha Bot', chats: [chat(A, 'Tide'), chat(B, 'Tide'), chat(WOKE, 'Tide'), chat(OTHER, 'Lamp'), chat(BUSY, 'Tide'), chat(CHAT_HOME, 'Tide', true), chat(CHAT_NEW, 'Home only', true)] })
      if (k === 'bot chats --bot Quiet Bot --all --json') return ok({ bot: 'Quiet Bot', chats: [chat(idleId(6), 'Secret')] })
      if (k.startsWith('bot chats close ')) return closedAll(k.split(' ').slice(3, -3))
      return undefined
    }
  })
  const r = await s.read()
  const column = (label: string) => r.idle.filter((t: any) => t.project === label).reduce((n: number, t: any) => [n[0] + t.count, n[1] + t.closable], [0, 0])
  assert.deepEqual([column('Tide'), column('Lamp'), column('Home only'), column('Secret')], [[4, 3], [1, 1], [1, 0], [0, 0]])
  for (const group of [{ mode: 'project', label: 'Home only' }, { mode: 'project', label: 'Secret' }, { mode: 'bot', label: 'Quiet Bot' }]) assert.equal((await req(s, 'workers.plan', { action: 'closeIdle', group })).ok, false, group.label)
  const closes = () => s.ran.filter((a) => a[1] === 'chats' && a[2] === 'close')
  assert.equal((await req(s, 'workers.plan', { action: 'closeIdle', group: { mode: 'nope', label: 'Tide' } })).ok, false)
  assert.equal((await req(s, 'workers.plan', { action: 'closeIdle', group: { mode: 'project', label: 'Nothing here' } })).ok, false)
  const plan = await req(s, 'workers.plan', { action: 'closeIdle', group: { mode: 'project', label: 'Tide' } })
  assert.match(plan.summary, /^Close 3 idle chats in Tide\?/)
  assert.deepEqual(closes(), [], 'planning closes nothing')
  states[WOKE] = 'working'
  const done = await req(s, 'action.apply', { token: plan.token })
  assert.deepEqual(closes(), [['bot', 'chats', 'close', A, B, '--bot', 'Alpha Bot', '--json']])
  assert.deepEqual(done, { ok: true, message: 'Closed 2 chats. Skipped 1 no longer idle.' })
  assert.equal((await req(s, 'action.apply', { token: plan.token })).ok, false, 'a token is used once')
  assert.equal(closes().length, 1)
  await s.worker.deactivate()
})
