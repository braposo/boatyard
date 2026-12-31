import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { createActivate } from '../worker.mjs'
import { readAgents } from './live.mjs'
import { normalizeItem } from './normalize.mjs'
import { readBoard } from './read.mjs'
import { admit, buildChats, createOwnership, normalizeAgents, normalizeWorktrees, projectNamer } from './status.mjs'

// Synthetic data only: invented names, ids and paths. The CLI and the host are mocks.
const sid = (n: number) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`
const [OPEN_CHAT, SECRET_CHAT, SECRET_SPAWN, SECRET_PAUSED, OPEN_SPAWN, MY_CHAT, MY_SPAWN] = [1, 2, 3, 4, 5, 6, 7].map(sid)
const ok = (result: object) => JSON.stringify({ ok: true, result })
const pane = (id: string) => `structured-agent-session-${id}:1`
const WS = (id: string, name: string, over: object = {}) => ({ worktreeId: id, repo: 'Ferry', agents: [] as object[], ...over })

test('any hidden signal wins: work list, the chat chain, and the workspace owner', () => {
  const tree = normalizeWorktrees({ ok: true, result: { worktrees: [WS('r::/a', 'a', { botOwner: { botId: 'b2' }, agents: [{ orcaSessionId: SECRET_SPAWN, parentPaneKey: pane(SECRET_CHAT), taskTitle: 'T' }, { orcaSessionId: MY_SPAWN, parentPaneKey: pane(MY_CHAT), taskTitle: 'T' }, { orcaSessionId: MY_CHAT }] })] } })
  const ownerOf = createOwnership({ bots: [{ id: 'b1', name: 'Open' }, { id: 'b2', name: 'Hidden' }], hiddenBots: ['Hidden'], chatOwner: new Map([[SECRET_CHAT, 'Hidden']]), workOwner: new Map([['ctx_open', 'Open'], ['ctx_hidden', 'Hidden']]), tree })
  assert.equal(ownerOf({ dispatchId: 'ctx_hidden' }).kind, 'hidden')
  assert.equal(ownerOf({ dispatchId: 'ctx_open', sessionId: SECRET_SPAWN }).kind, 'hidden', 'started by a hidden chat')
  assert.equal(ownerOf({ dispatchId: 'ctx_open', worktreeId: 'r::/a' }).kind, 'hidden', 'in a hidden bot\u2019s workspace')
  assert.equal(ownerOf({ dispatchId: 'ctx_open' }).bot, 'Open')
  assert.equal(ownerOf({ sessionId: MY_SPAWN }).kind, 'none')
  assert.equal(ownerOf({ dispatchId: 'ctx_who' }).kind, 'unknown')
})

test('the unknown-bot rule: shown while no bot is hidden, otherwise left out and counted', () => {
  assert.deepEqual(admit({ kind: 'unknown', bot: null }, false), { show: true, counted: false, bot: null })
  assert.deepEqual(admit({ kind: 'unknown', bot: null }, true), { show: false, counted: true, bot: null })
  assert.deepEqual(admit({ kind: 'hidden', bot: 'H' }, false), { show: false, counted: false, bot: null })
  assert.equal(admit({ kind: 'none', bot: null }, true).show, true)
})

test('chats: hidden bots and unlisted chats that could be theirs stay off', () => {
  const agents = normalizeAgents({ ok: true, result: { agents: [OPEN_CHAT, SECRET_CHAT, SECRET_PAUSED].map((id) => ({ orcaSessionId: id, kind: 'chat', agent: 'claude', state: 'working', title: 'Secret or not' })) } })
  const out = buildChats({ agents, chatsByBot: new Map([['Open', [{ id: OPEN_CHAT, title: 'Plain', closed: false }]], ['Hidden', [{ id: SECRET_CHAT, title: 'Secret', closed: false }]]]), tree: null, ownerOf: () => ({ kind: 'unknown', bot: null }), strict: true, hiddenBots: ['Hidden'], names: projectNamer(), now: 1 })
  assert.deepEqual(out.running.map((c: any) => c.id), [OPEN_CHAT])
  assert.ok(!JSON.stringify(out).includes('Secret'))
})

test('a bot\u2019s own folder is that bot\u2019s: Orca marks it with bot and botHome, not botOwner', () => {
  const tree = normalizeWorktrees({ ok: true, result: { worktrees: [WS('folder:h', 'h', { bot: 'Hidden', botHome: true }), WS('folder:o', 'o', { bot: 'Open', botHome: true, agents: [{ orcaSessionId: OPEN_CHAT }] })] } })
  const ownerOf = createOwnership({ bots: [{ id: 'b1', name: 'Open' }, { id: 'b2', name: 'Hidden' }], hiddenBots: ['Hidden'], chatOwner: new Map(), workOwner: new Map(), tree })
  assert.equal(ownerOf({ worktreeId: 'folder:h' }).kind, 'hidden')
  assert.deepEqual(ownerOf({ worktreeId: 'folder:o' }), { kind: 'bot', bot: 'Open' })
  // Chats the bot does not list: a hidden bot's never shows, a visible one's shows only while it runs.
  const agents = normalizeAgents({ ok: true, result: { agents: ['working', 'blocked', 'working', 'done'].map((state, i) => ({ orcaSessionId: [SECRET_CHAT, SECRET_PAUSED, OPEN_CHAT, MY_CHAT][i], kind: 'chat', agent: 'claude', state, worktreeId: i < 2 ? 'folder:h' : 'folder:o', title: i < 2 ? 'Secret' : 'Plain' })) } })
  const out = buildChats({ agents, chatsByBot: new Map(), tree, ownerOf, strict: true, hiddenBots: ['Hidden'], names: projectNamer(), now: 1 })
  assert.deepEqual(out.running.map((c: any) => [c.id, c.bot, c.unlisted]), [[OPEN_CHAT, 'Open', true]])
  assert.deepEqual([out.idle, out.omitted], [[], { running: 0, waiting: 0 }])
})

// Real terminal rows, through the worker.
async function terminals(worktrees: object[] | null) {
  const bot = (id: string, name: string) => ({ id, name, agent: 'claude', paused: false, linked: [], chats: { count: 0, home: true } })
  const run = async (args: string[]) => {
    const k = args.join(' ')
    if (k === 'bot list --json') return ok({ bots: [bot('b1', 'Open'), bot('b2', 'Quill')] })
    if (k.startsWith('bot work list --bot ')) return ok({ botName: args[4], items: [], workspaces: [] })
    if (k.startsWith('bot chats --bot ')) return ok({ bot: args[3], chats: [] })
    if (k === 'orchestration worker-list --json') return ok({ workers: [] })
    if (k === 'agent list --json') return ok({ agents: [] })
    if (k.startsWith('worktree ps ') && worktrees) return ok({ worktrees })
    throw Object.assign(new Error('unexpected'), { code: 'cli_failed' })
  }
  const space = { id: 'folder:q', kind: 'folder', name: 'q', path: '/x/q', branch: null, hostId: 'local' }
  const panes = [['t1', 'working'], ['t2', 'done']].map(([terminalId, state]) => ({ terminalId, title: `Secret ${state}`, agent: 'claude', state, stateStartedAt: 1 }))
  const host = mockHost({ results: { 'workspace.list': { workspaces: [{ ...space, status: { state: 'working', unread: false, terminalCount: 2, lastActivityAt: 1 } }], truncated: false }, 'agents.list': { agents: panes } } })
  const defaults = { read: async () => ({ privateBots: ['Quill'] }), publish: async () => null, projects: () => ({}) }
  const w = await mountWorker({ default: createActivate({ read: async () => { throw new Error('unused') }, run, defaults: defaults as any, agents: (h: any) => readAgents(h) }) }, { host })
  const r: any = await w.request('workers.read')
  await w.deactivate()
  assert.equal(r.ok, true, r.message)
  return r
}

test('a terminal in a private bot\u2019s own folder stays off, running or finished', async () => {
  const r = await terminals([WS('folder:q', 'q', { bot: 'Quill', botHome: true })])
  assert.deepEqual([r.running, r.finished, r.omittedRunning, r.omittedFinished], [[], [], 0, 0])
})

test('a terminal whose workspace cannot be checked is only counted while a bot is hidden', async () => {
  for (const worktrees of [null, [WS('r::/z', 'z')]]) {
    const r = await terminals(worktrees)
    assert.deepEqual([r.running, r.finished, r.omittedRunning, r.omittedFinished], [[], [], 1, 1])
    assert.ok(!JSON.stringify(r).includes('Secret'))
  }
})

test('chats left off for want of a bot are counted, but not hidden, idle or worker ones', () => {
  const ids = [OPEN_CHAT, SECRET_CHAT, SECRET_SPAWN, SECRET_PAUSED, OPEN_SPAWN, MY_CHAT]
  const states = ['blocked', 'working', 'waiting', 'done', 'working', 'working']
  const agents = normalizeAgents({ ok: true, result: { agents: ids.map((id, i) => ({ orcaSessionId: id, kind: 'chat', agent: 'claude', state: states[i], worktreeId: `r::/${i}` })) } })
  const tree = normalizeWorktrees({ ok: true, result: { worktrees: [WS('r::/x', 'x', { agents: [{ orcaSessionId: OPEN_SPAWN, taskTitle: 'T' }] })] } })
  // SECRET_CHAT is a hidden bot's by its chain; MY_CHAT is a worker's session.
  const ownerOf = ({ sessionId }: any) => ({ kind: sessionId === SECRET_CHAT ? 'hidden' : 'unknown', bot: null })
  const out = buildChats({ agents, chatsByBot: new Map(), tree, ownerOf, strict: true, hiddenBots: ['Hidden'], names: projectNamer(), workerSessions: new Set([MY_CHAT]), now: 1 })
  assert.deepEqual(out.running, [])
  assert.deepEqual(out.omitted, { running: 2, waiting: 2 })
})

test('the whole answer names no private or paused bot, chat or worker', async () => {
  const bot = (id: string, name: string, over: object = {}) => ({ id, name, agent: 'claude', paused: false, linked: [], chats: { count: 1, home: true }, ...over })
  const work = (dispatchId: string, title: string) => ({ dispatchId, title, state: 'working', agent: 'claude', workspace: 'w', startedAt: 5 })
  const sup = (dispatchId: string) => ({ dispatchId, taskId: `t_${dispatchId}`, state: 'ready', liveness: 'live', agent: 'claude', terminal: `structworker_${dispatchId}`, terminalState: 'active', workspace: 'r::/a' })
  const chats: Record<string, object[]> = {
    Open: [{ id: OPEN_CHAT, title: 'Open plan', lastActivityAt: 1 }],
    Quill: [{ id: SECRET_CHAT, title: 'Secret private plan', lastActivityAt: 1 }],
    Vesper: [{ id: SECRET_PAUSED, title: 'Secret paused plan', lastActivityAt: 1 }]
  }
  const run = async (args: string[]) => {
    const k = args.join(' ')
    if (k === 'bot list --json') return ok({ bots: [bot('b1', 'Open'), bot('b2', 'Quill'), bot('b3', 'Vesper', { paused: true })] })
    if (k.startsWith('bot work list --bot ')) {
      const name = args[4]
      const items = name === 'Open' ? [work('ctx_ok', 'Open work')] : name === 'Quill' ? [work('ctx_private', 'Secret private work'), { ...work('ctx_past', 'Secret past work'), state: 'completed' }] : [work('ctx_paused', 'Secret paused work')]
      return ok({ botName: name, items, workspaces: [] })
    }
    if (k.startsWith('bot chats --bot ')) return ok({ bot: args[3], chats: chats[args[3]] })
    if (k === 'orchestration worker-list --json') return ok({ workers: ['ctx_ok', 'ctx_private', 'ctx_paused', 'ctx_child', 'ctx_nobody'].map(sup) })
    if (k.startsWith('orchestration worker-show ')) return ok({ dispatch: { id: args[3], assigneePaneKey: args[3] === 'ctx_child' ? pane(SECRET_SPAWN) : null } })
    if (k === 'agent list --json') return ok({ agents: [OPEN_CHAT, SECRET_CHAT, SECRET_PAUSED].map((id) => ({ orcaSessionId: id, kind: 'chat', agent: 'claude', state: 'working' })) })
    if (k.startsWith('worktree ps ')) return ok({ worktrees: [WS('r::/a', 'a', { agents: [{ orcaSessionId: SECRET_SPAWN, parentPaneKey: pane(SECRET_CHAT), taskTitle: 'Secret child' }] })] })
    throw Object.assign(new Error('unexpected'), { code: 'cli_failed' })
  }
  // Two finished terminals that could each be a hidden bot's work: Orca gives no id to tell.
  const space = { id: 'r::/w', kind: 'worktree', name: 'w', path: '/x/w', branch: 'b', hostId: 'local', status: { state: 'working', unread: false, terminalCount: 2, lastActivityAt: 1 } }
  const panes = ['t1', 't2'].map((terminalId) => ({ terminalId, title: 'Secret pane', agent: 'claude', state: 'done', stateStartedAt: 1 }))
  const host = mockHost({ results: { 'workspace.list': { workspaces: [space], truncated: false }, 'agents.list': { agents: panes } } })
  const board = async () => ({ items: [], bots: 3, skippedBots: 0, pageCount: 1, truncated: false, countsMatch: true, usage: [], usageKnown: true, finished: [], finishedKnown: true, workersRead: 0, workersTotal: 0 })
  const defaults = { read: async () => ({ privateBots: ['Quill'] }), publish: async () => null, projects: () => ({}) }
  const w = await mountWorker({ default: createActivate({ read: board, run, defaults: defaults as any, agents: (h: any) => readAgents(h) }) }, { host })
  const r: any = await w.request('workers.read')
  assert.equal(r.ok, true, r.message)
  assert.deepEqual(r.bots, ['Open'])
  assert.deepEqual(r.chats.map((c: any) => c.title), ['Open plan'])
  assert.deepEqual(r.running.map((x: any) => [x.name, x.bot]), [['Open work', 'Open']])
  assert.equal(r.omittedRunning, 1, 'the worker nothing ties to a bot')
  assert.equal(r.omittedFinished, 2)
  assert.deepEqual(r.finished, [])
  assert.ok(!/Secret|Quill|Vesper/.test(JSON.stringify(r)))
  await w.deactivate()
})

test('nothing is shown when the private list cannot be read', async () => {
  const defaults = { read: async () => { throw new Error('x') }, publish: async () => null, projects: () => ({}) }
  const run = async () => { throw new Error('no') }
  const w = await mountWorker({ default: createActivate({ read: async () => { throw new Error('no') }, run, defaults: defaults as any, agents: (h: any) => readAgents(h) }) }, { host: mockHost({ results: { 'workspace.list': { workspaces: [], truncated: false } } }) })
  const r: any = await w.request('workers.read')
  assert.deepEqual([r.ok, r.message], [false, 'Your private bot list could not be read, so this page is not shown.'])
  await w.deactivate()
})

test('an item carries the providers of its workers, running first, each once', () => {
  const link = (agent: string, state: string, startedAt: number) => ({ kind: 'dispatch', agent, state, startedAt })
  const item: any = normalizeItem({ uid: 'u1', number: 1, title: 'T', status: 'in_progress', links: [link('claude', 'completed', 9), link('codex', 'working', 1), link('claude', 'completed', 3), { kind: 'pr' }] }, 'Alpha')
  assert.deepEqual(item.providers, ['codex', 'claude'])
  const bare: any = normalizeItem({ uid: 'u2', number: 2, title: 'T', status: 'planned', links: [] }, 'Alpha')
  assert.equal(bare.providers, undefined)
})

// Status read with Open (public) and Quill (private), one made-up answer at a time.
async function statusOf({ worktrees = [] as object[], agents = [] as object[], supervised = [] as object[], work = [] as object[], panes = [] as object[], shown = false }) {
  const run = async (args: string[]) => {
    const k = args.join(' ')
    const bot = (id: string, name: string) => ({ id, name, agent: 'claude', paused: false, linked: [], chats: { count: 1, home: true } })
    if (k === 'bot list --json') return ok({ bots: [bot('b1', 'Open'), bot('b2', 'Quill')] })
    if (k.startsWith('bot work list --bot ')) return ok({ botName: args[4], items: args[4] === 'Quill' ? work : [], workspaces: [] })
    if (k.startsWith('bot chats --bot ')) return ok({ bot: args[3], chats: [] })
    if (k === 'orchestration worker-list --json') return ok({ workers: supervised })
    if (k === 'agent list --json') return ok({ agents })
    if (k.startsWith('worktree ps ')) return ok({ worktrees })
    // worker-show fails too, unless `shown`: then it answers and names no chat.
    if (shown && k.startsWith('orchestration worker-show ')) return ok({ dispatch: { id: args[3], assigneePaneKey: null } })
    throw Object.assign(new Error('unexpected'), { code: 'cli_failed' })
  }
  const space = { id: 'folder:q', kind: 'folder', name: 'q', path: '/x/q', branch: null, hostId: 'local', status: { state: 'working', unread: false, terminalCount: 1, lastActivityAt: 1 } }
  const host = mockHost({ results: { 'workspace.list': { workspaces: panes.length ? [space] : [], truncated: false }, 'agents.list': { agents: panes } } })
  const defaults = { read: async () => ({ privateBots: ['Quill'] }), publish: async () => null, projects: () => ({}) }
  const w = await mountWorker({ default: createActivate({ read: async () => { throw new Error('unused') }, run, defaults: defaults as any, agents: (h: any) => readAgents(h) }) }, { host })
  const r: any = await w.request('workers.read')
  await w.deactivate()
  assert.equal(r.ok, true, r.message)
  return r
}
const running = (id: string, worktreeId: string) => ({ orcaSessionId: id, kind: 'chat', agent: 'claude', state: 'working', worktreeId, title: 'Secret chat' })
const counted = (r: any) => {
  assert.deepEqual([r.chats, r.omittedChats], [[], 1])
  assert.ok(!JSON.stringify(r).includes('Secret'))
}

test('a bot folder that matches no listed bot is only counted while a bot is hidden', async () => {
  for (const mark of [{ bot: 'Gone', botHome: true }, { bot: 'quill', botHome: true }, { botHome: true }]) {
    const worktrees = [WS('folder:q', 'q', { ...mark, agents: [{ orcaSessionId: OPEN_SPAWN }] })]
    counted(await statusOf({ worktrees, agents: [running(OPEN_SPAWN, 'folder:q')] }))
    const r = await statusOf({ worktrees, panes: [{ terminalId: 't1', title: 'Secret pane', agent: 'claude', state: 'working', stateStartedAt: 1 }] })
    assert.deepEqual([r.running, r.omittedRunning], [[], 1])
  }
})

test('a chat with a workspace but no session row is only counted while a bot is hidden', async () => {
  for (const worktree of [WS('folder:o', 'o', { bot: 'Open', botHome: true }), WS('r::/a', 'a')]) {
    counted(await statusOf({ worktrees: [worktree], agents: [running(OPEN_SPAWN, (worktree as any).worktreeId)] }))
  }
})

test('a private bot\u2019s worker whose session cannot be read does not show as the folder\u2019s chat', async () => {
  const worktrees = [WS('folder:o', 'o', { bot: 'Open', botHome: true, agents: [{ orcaSessionId: OPEN_SPAWN }] })]
  const agents = [running(OPEN_SPAWN, 'folder:o')]
  const work = [{ dispatchId: 'ctx_q', title: 'Secret work', state: 'working', agent: 'claude', workspace: 'o', startedAt: 5 }]
  const supervised = [{ dispatchId: 'ctx_q', taskId: 't_q', state: 'ready', liveness: 'live', agent: 'claude', terminal: 'sw_q', terminalState: 'active', workspace: 'folder:o' }]
  counted(await statusOf({ worktrees, agents, work, supervised }))
  // The same when worker-show answers but names no chat.
  counted(await statusOf({ worktrees, agents, work, supervised, shown: true }))
  // With no such worker the same chat is the folder's.
  const r = await statusOf({ worktrees, agents })
  assert.deepEqual(r.chats.map((c: any) => c.bot), ['Open'])
})

test('an unlisted chat shows only in a bot\u2019s own folder, though \u2018bot\u2019 still hides', () => {
  const tree = normalizeWorktrees({ ok: true, result: { worktrees: [WS('r::/o', 'o', { bot: 'Open', agents: [{ orcaSessionId: OPEN_SPAWN }] }), WS('r::/h', 'h', { bot: 'Hidden', agents: [{ orcaSessionId: SECRET_CHAT }] })] } })
  const ownerOf = createOwnership({ bots: [{ id: 'b1', name: 'Open' }, { id: 'b2', name: 'Hidden' }], hiddenBots: ['Hidden'], chatOwner: new Map(), workOwner: new Map(), tree })
  assert.equal(ownerOf({ worktreeId: 'r::/h' }).kind, 'hidden')
  const agents = normalizeAgents({ ok: true, result: { agents: [running(OPEN_SPAWN, 'r::/o'), running(SECRET_CHAT, 'r::/h')] } })
  const out = buildChats({ agents, chatsByBot: new Map(), tree, ownerOf, strict: true, hiddenBots: ['Hidden'], names: projectNamer(), now: 1 })
  assert.deepEqual([out.running, out.omitted.running], [[], 0])
})

test('a chat with a session row but no listed workspace is only counted while a bot is hidden', async () => {
  const worktrees = [WS('r::/a', 'a', { agents: [{ orcaSessionId: OPEN_SPAWN }] })]
  for (const worktreeId of ['', 'r::/gone']) counted(await statusOf({ worktrees, agents: [running(OPEN_SPAWN, worktreeId)] }))
})

test('a worker shows under the project of the item it is linked to', async () => {
  const bot = (id: string, name: string) => ({ id, name, agent: 'claude', paused: false, linked: [], chats: { count: 1, home: true } })
  const link = (ref: string, over: object = {}) => ({ kind: 'dispatch', ref, latest: null, state: 'working', agent: 'claude', ...over })
  const item = (uid: string, number: number, title: string, links: object[], over: object = {}) => ({ uid, number, title, status: 'in_progress', links, ...over })
  const open: Record<string, object[]> = {
    Open: [
      item('u1', 1, '[Orchard] Plant the trees', [link('ctx_folder'), link('ctx_repo'), link('ctx_first', { latest: 'ctx_retry' })]),
      item('u2', 2, 'Water the beds', [link('ctx_plain'), link('ctx_sibling')]),
      item('u3', 3, '[old-orchard] Prune', [link('ctx_alias')])
    ],
    Quill: [item('u4', 4, '[Secret] Plan', [link('ctx_borrowed')])]
  }
  const done: Record<string, object[]> = { Open: [item('u5', 5, '[Orchard] Pick', [link('ctx_past', { state: 'completed' })], { status: 'done', closedAt: 9 })], Quill: [] }
  // Folder workspaces name no project; `r::` ones belong to the repository project Harbor.
  const where: Record<string, string> = { ctx_folder: 'folder:f', ctx_repo: 'r::/a', ctx_retry: 'folder:f', ctx_plain: 'folder:f', ctx_sibling: 'r::/a', ctx_alias: 'folder:f', ctx_borrowed: 'folder:f', ctx_loose: 'r::/a', ctx_past: 'folder:f' }
  const sup = Object.entries(where).map(([dispatchId, workspace]) => ({ dispatchId, taskId: `t_${dispatchId}`, workspace, agent: 'claude', ...(dispatchId === 'ctx_past' ? { state: 'succeeded', liveness: 'exited' } : { state: 'ready', liveness: 'live' }) }))
  const run = async (args: string[]) => {
    const k = args.join(' ')
    if (k === 'bot list --json') return ok({ bots: [bot('b1', 'Open'), bot('b2', 'Quill')] })
    if (k.startsWith('bot item list --bot ')) return ok({ botName: args[4], botId: args[4] === 'Open' ? 'b1' : 'b2', items: (args.includes('--status') ? done : open)[args[4]] })
    if (k.startsWith('bot work list --bot ')) return ok({ botName: args[4], workspaces: [], items: args[4] === 'Open' ? Object.keys(where).map((dispatchId) => ({ dispatchId, title: `Grove: ${dispatchId}`, state: dispatchId === 'ctx_past' ? 'completed' : 'working', agent: 'claude' })) : [] })
    if (k.startsWith('bot chats --bot ')) return ok({ bot: args[3], chats: [] })
    if (k.startsWith('orchestration worker-list')) return ok({ workers: sup })
    if (k === 'project list --json') return ok({ projects: [{ id: 'p', displayName: 'Harbor', sourceRepoIds: ['r'] }] })
    if (k === 'agent list --json') return ok({ agents: [] })
    if (k.startsWith('worktree ps ')) return ok({ worktrees: [] })
    throw Object.assign(new Error('unexpected'), { code: 'cli_failed' })
  }
  const host = mockHost({ results: { 'workspace.list': { workspaces: [], truncated: false }, 'agents.list': { agents: [] } } })
  const defaults = { read: async () => ({ privateBots: ['Quill'] }), publish: async () => null, projects: () => ({ Orchard: ['old-orchard'] }) }
  const w = await mountWorker({ default: createActivate({ run, read: ((_: unknown, ...rest: any[]) => readBoard(run, ...rest)) as any, defaults: defaults as any, agents: (h: any) => readAgents(h) }) }, { host })
  await w.request('board.read')
  const r: any = await w.request('workers.read')
  await w.deactivate()
  assert.equal(r.ok, true, r.message)
  const projects = Object.fromEntries([...r.running, ...r.finished].map((x: any) => [x.name.replace('Grove: ', ''), x.project]))
  assert.deepEqual(projects, {
    ctx_folder: 'Orchard',
    ctx_repo: 'Orchard', // the item over the repository
    ctx_retry: 'Orchard', // a retry is named by the link's `latest`
    ctx_alias: 'Orchard',
    ctx_past: 'Orchard', // a done item's worker
    ctx_plain: null, // an untagged item gives nothing
    ctx_sibling: 'Harbor', // so the repository still counts
    ctx_loose: 'Harbor', // no item
    ctx_borrowed: null // a private bot's item names nothing
  })
})

// The worker on live ids, linked to made-up items. Open is public, Quill private; Harbor is an Orca
// project. Every worker runs in a folder workspace, so only an item or its name can give a project.
async function linkedWorkers(items: Record<string, [string, (string | null)[]][]>, titles: Record<string, string>, { paused = '', terminal = '' } = {}) {
  const listed = { bots: ['Quill', 'Open', ...(paused ? [paused] : [])], paused, renewed: '' }
  let clock = 1_000_000
  const id = (name: string) => `b_${name}${name === listed.renewed ? '_new' : ''}`
  const run = async (args: string[]) => {
    const k = args.join(' ')
    if (k === 'bot list --json') return ok({ bots: listed.bots.map((name) => ({ id: id(name), name, agent: 'claude', paused: name === listed.paused, linked: [], chats: { count: 1, home: true } })) })
    if (k.startsWith('bot item list --bot ')) {
      const mine = args.includes('--status') ? [] : (items[args[4]] ?? [])
      return ok({ botName: args[4], botId: id(args[4]), items: mine.map(([title, refs], n) => ({ uid: `${args[4]}${n}`, number: n + 1, title, status: 'in_progress', links: refs.map((ref) => ({ kind: 'dispatch', ref, state: 'working', agent: 'claude' })) })) })
    }
    if (k.startsWith('bot work list --bot ')) return ok({ botName: args[4], workspaces: [], items: args[4] === 'Open' ? Object.entries(titles).map(([dispatchId, title]) => ({ dispatchId, title, state: 'working', agent: 'claude' })) : [] })
    if (k.startsWith('bot chats --bot ')) return ok({ bot: args[3], chats: [] })
    if (k.startsWith('orchestration worker-list')) return ok({ workers: Object.keys(titles).map((dispatchId) => ({ dispatchId, taskId: `t_${dispatchId}`, workspace: 'folder:f', agent: 'claude', state: 'ready', liveness: 'live' })) })
    if (k === 'project list --json') return ok({ projects: [{ id: 'p', displayName: 'Harbor', sourceRepoIds: ['r'] }] })
    if (k === 'agent list --json') return ok({ agents: [] })
    if (k.startsWith('worktree ps ')) return ok({ worktrees: terminal ? [WS('folder:t', 't')] : [] })
    throw Object.assign(new Error('unexpected'), { code: 'cli_failed' })
  }
  const space = { id: 'folder:t', kind: 'folder', name: 't', path: '/x/t', branch: null, hostId: 'local', status: { state: 'working', unread: false, terminalCount: 1, lastActivityAt: 1 } }
  const panes = terminal ? [{ terminalId: 't1', title: terminal, agent: 'claude', state: 'working', stateStartedAt: 1 }] : []
  const host = mockHost({ results: { 'workspace.list': { workspaces: terminal ? [space] : [], truncated: false }, 'agents.list': { agents: panes } } })
  const defaults = { read: async () => ({ privateBots: ['Quill'] }), publish: async () => null, projects: () => ({}) }
  const w = await mountWorker({ default: createActivate({ run, now: () => clock, read: ((_: unknown, ...rest: any[]) => readBoard(run, ...rest)) as any, defaults: defaults as any, agents: (h: any) => readAgents(h) }) }, { host })
  const board: any = await w.request('board.read')
  assert.equal(board.ok, true, board.message)
  return {
    async projects() {
      clock += 60_000
      const r: any = await w.request('workers.read')
      assert.equal(r.ok, true, r.message)
      return Object.fromEntries(r.running.map((x: any) => [x.name, x.project]))
    },
    drop: (name: string) => (listed.bots = listed.bots.filter((b) => b !== name)),
    // Another bot, not paused, now has the name.
    replace: (name: string) => Object.assign(listed, { paused: '', renewed: name }),
    end: () => w.deactivate()
  }
}

test('only an item\u2019s own [Project] tag sets a worker\u2019s project', async () => {
  const t = await linkedWorkers({ Open: [['Harbor: tidy the quay', ['ctx_a']], ['[Orchard] Prune', ['ctx_b']]] }, { ctx_a: 'first', ctx_b: 'second' })
  assert.deepEqual(await t.projects(), { first: null, second: 'Orchard' })
  await t.end()
})

test('a private bot\u2019s item changes no other row, its spelling included', async () => {
  const t = await linkedWorkers({ Quill: [['[SeCrEt] Hide', ['ctx_q']]], Open: [['secret: plan', ['ctx_a']], ['[secret] Plan', ['ctx_b']]] }, { ctx_a: 'secret: plan', ctx_b: 'other' })
  assert.deepEqual(await t.projects(), { 'secret: plan': null, other: 'secret' })
  await t.end()
})

test('a worker on two items takes the visible one, and a dropped private bot\u2019s name never shows', async () => {
  const t = await linkedWorkers({ Quill: [['[Hush] Hide', ['ctx_both', 'ctx_only']]], Open: [['[Public] Show', ['ctx_both']]] }, { ctx_both: 'both', ctx_only: 'only' })
  assert.deepEqual(await t.projects(), { both: 'Public', only: null })
  t.drop('Quill')
  assert.deepEqual(await t.projects(), { both: 'Public', only: null })
  await t.end()
})

test('a private bot that leaves the bot list stays private until the next board read', async () => {
  const t = await linkedWorkers({ Quill: [['[Hush] Hide', ['ctx_only']]] }, { ctx_only: 'only' })
  assert.deepEqual(await t.projects(), { only: null })
  t.drop('Quill')
  assert.deepEqual(await t.projects(), { only: null })
  await t.end()
})

test('a new bot with a gone bot\u2019s name does not bring its project back', async () => {
  const t = await linkedWorkers({ Pen: [['[Hush] Hide', ['ctx_only']]] }, { ctx_only: 'only' }, { paused: 'Pen' })
  assert.deepEqual(await t.projects(), { only: null })
  t.replace('Pen')
  assert.deepEqual(await t.projects(), { only: null })
  await t.end()
})

test('a link with no dispatch id gives no project to a terminal that has none', async () => {
  const t = await linkedWorkers({ Open: [['[Public] Show', [null]]] }, {}, { terminal: 'shell' })
  assert.deepEqual(await t.projects(), { shell: null })
  await t.end()
})

test('a running chat names its version tag apart from its title, and other titles gain nothing', () => {
  const names = projectNamer()
  assert.deepEqual([names.plainTitle('[Web] [0.38.0] Ship it'), names.versionOf('[Web] [0.38.0] Ship it')], ['Ship it', { version: '0.38.0' }])
  assert.deepEqual(names.versionOf('[Web] Fix it'), {})
})
