import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { createActivate } from '../worker.mjs'
import { readAgents } from './live.mjs'
import { normalizeItem } from './normalize.mjs'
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
