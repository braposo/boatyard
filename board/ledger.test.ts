import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { createActivate } from '../worker.mjs'
import { readAgents } from './live.mjs'
import { computeStats, mergeFinished, normalizeBotWork, normalizeSupervised } from './ledger.mjs'

// This mount must not read the settings file in the real home folder.
const settingsStub = { read: async () => ({ privateBots: [] as string[], packs: {} }), publish: async () => false, projects: () => ({}) }

// Synthetic data only.
const botWork = (items: any[]) => ({ ok: true, result: { items, workspaces: [], botName: 'Alpha' } })
const supervised = (workers: any[]) => ({ ok: true, result: { workers } })
const PR = 'https://github.com/example/repo/pull/142'

test('bot work and supervised workers are read with a strict allowlist; paths shrink to a name', () => {
  const b = normalizeBotWork(botWork([
    { dispatchId: 'ctx_a', title: 'Add tests', agent: 'codex', state: 'completed', workspace: 'csv-parser', startedAt: 5000, pr: { number: 142, url: PR }, secret: 'x' },
    { dispatchId: 'ctx_b', title: 'Bad link', agent: 'claude', state: 'failed', workspace: 'w', pr: { number: 1, url: 'https://evil.example/pull/1' } }
  ]), 'Alpha')
  assert.equal(b.length, 2)
  assert.deepEqual(b[0].pr, { number: 142, url: PR })
  assert.equal(b[1].pr, null, 'only a GitHub pull request link is kept')
  assert.ok(!JSON.stringify(b).includes('secret'))
  const s = normalizeSupervised(supervised([{ dispatchId: 'ctx_a', taskId: 'task_1', state: 'succeeded', liveness: 'exited', agent: 'claude/sonnet-x', terminal: 'term_1', workspace: 'uuid::C:/Users/someone/work/feature-a' }]))
  assert.equal(s[0].agent, 'claude')
  assert.equal(s[0].model, 'sonnet-x')
  assert.equal(s[0].workspace, 'feature-a')
  assert.equal(s[0].workspaceId, 'uuid::C:/Users/someone/work/feature-a', 'the full id stays in the worker to find the workspace')
  assert.ok(!JSON.stringify({ ...s[0], workspaceId: null }).includes('someone'))
  assert.deepEqual(normalizeBotWork({ ok: false }, 'A'), [])
  assert.deepEqual(normalizeSupervised(null), [])
})

const open = (over: object = {}) => ({ key: 'k1', terminalId: 't1', name: 'Add tests', nameIsFallback: false, bot: null, agent: 'codex', model: null, workspace: 'csv-parser', state: 'done', stateLabel: 'Done', since: 9000, canRead: true, canFocus: true, ...over })

test('the same worker from three sources is listed and counted once', () => {
  const records = [
    ...normalizeBotWork(botWork([{ dispatchId: 'ctx_a', title: 'Add tests', agent: 'codex', state: 'completed', workspace: 'csv-parser', startedAt: 5000, pr: { number: 142, url: PR } }]), 'Alpha'),
    ...normalizeSupervised(supervised([{ dispatchId: 'ctx_a', taskId: 'task_1', state: 'succeeded', liveness: 'exited', agent: 'codex/gpt-x', terminal: 't1', workspace: 'u::/p/csv-parser' }]))
  ]
  const rows = mergeFinished({ open: [open()], records, now: 10000 })
  assert.equal(rows.length, 1, 'bot work, supervised list and the open terminal are one row')
  assert.equal(rows[0].bot, 'Alpha')
  assert.equal(rows[0].model, 'gpt-x')
  assert.deepEqual(rows[0].pr, { number: 142, url: PR })
  assert.equal(rows[0].terminalOpen, true)
  assert.equal(rows[0].key, 'k1')
})

test('an open terminal and a settled worker match by agent and workspace only when it is unambiguous', () => {
  const rec = normalizeBotWork(botWork([{ dispatchId: 'ctx_a', title: 'T', agent: 'codex', state: 'completed', workspace: 'csv-parser' }]), 'Alpha')
  assert.equal(mergeFinished({ open: [open()], records: rec, now: 1 }).length, 1)
  const two = mergeFinished({ open: [open(), open({ key: 'k2', terminalId: 't2' })], records: rec, now: 1 })
  assert.equal(two.length, 3, 'two open terminals could each be it: nothing is merged on a guess')
})

test('stats count only what Orca reported: no cost, no tokens, unreported models stay uncounted', () => {
  const running = [
    { key: 'a', state: 'blocked', agent: 'codex', model: null, workspace: 'w1', pr: null },
    { key: 'b', state: 'waiting', agent: 'claude', model: 'sonnet-x', workspace: 'w2', pr: null },
    { key: 'c', state: 'working', agent: 'claude', model: 'sonnet-x', workspace: 'w2', pr: null }
  ]
  const finished = [
    { key: 'd', terminalOpen: true, settled: false, outcome: 'completed', agent: 'gemini', model: null, workspace: 'w3', pr: null },
    { key: null, terminalOpen: false, settled: true, outcome: 'completed', agent: 'claude', model: 'sonnet-x', workspace: 'w1', pr: { number: 1, url: PR } },
    { key: null, terminalOpen: false, settled: true, outcome: 'failed', agent: 'codex', model: 'gpt-x', workspace: 'w4', pr: { number: 1, url: PR } },
    { key: null, terminalOpen: false, settled: true, outcome: 'stopped', agent: 'codex', model: null, workspace: null, pr: null }
  ]
  const st = computeStats({ running, finished })
  assert.deepEqual(st.attention, { total: 2, blocked: 1, waiting: 1 })
  assert.deepEqual(st.working, { count: 1, running: 3, terminals: 0 })
  assert.deepEqual(st.finished, { total: 2, open: 1, settled: 1 })
  assert.equal(st.failed.count, 2, 'failed and stopped')
  assert.deepEqual(st.agents, [['claude', 3], ['codex', 3], ['gemini', 1]])
  assert.deepEqual(st.models, [['sonnet-x', 3], ['gpt-x', 1]])
  assert.equal(st.modelsUnreported, 3)
  assert.equal(st.workspaces, 4)
  assert.equal(st.prs, 1, 'one PR linked twice is one PR')
  assert.ok(!JSON.stringify(st).match(/token|cost/i))
})

test('worker: workers.read merges terminals with bot work and supervised workers over fixed argv', async () => {
  const mk = (id: string, name: string, n: number) => ({ id, kind: 'worktree', name, path: `/x/${name}`, branch: 'b', hostId: 'local', status: { state: 'working', unread: false, terminalCount: n, lastActivityAt: 1 } })
  const ws = [mk('w1', 'csv-parser', 2), mk('w2', 'empty', 0)]
  const agents = [
    { terminalId: 't1', title: 'Add tests', agent: 'codex', state: 'done', stateStartedAt: 1000 },
    { terminalId: 't2', title: 'Fix it', agent: 'claude', state: 'blocked', stateStartedAt: 900 }
  ]
  const ran: string[][] = []
  const run = async (args: string[]) => {
    ran.push(args)
    const k = args.join(' ')
    if (k === 'bot list --json') return JSON.stringify({ ok: true, result: { bots: [{ id: 'b1', name: 'Alpha', agent: 'claude', paused: false, linked: [], chats: { count: 0, home: false } }] } })
    if (k === 'bot work list --bot Alpha --json') return JSON.stringify(botWork([{ dispatchId: 'ctx_a', title: 'Add tests', agent: 'codex', state: 'completed', workspace: 'csv-parser', startedAt: 500, pr: { number: 142, url: PR } }, { dispatchId: 'ctx_f', title: 'Broke', agent: 'claude', state: 'failed', workspace: 'gone' }]))
    if (k === 'orchestration worker-list --json') return JSON.stringify(supervised([{ dispatchId: 'ctx_a', taskId: 'task_1', state: 'succeeded', liveness: 'exited', agent: 'codex/gpt-x', workspace: 'u::/p/csv-parser' }]))
    throw new Error('unexpected ' + k)
  }
  const host = mockHost({ results: { 'workspace.list': { workspaces: ws, truncated: false }, 'agents.list': { agents } } })
  const worker = await mountWorker({ default: createActivate({ defaults: settingsStub, read: async () => ({ items: [], bots: 1, skippedBots: 0, pageCount: 1, truncated: false, countsMatch: true, usage: [], usageKnown: true, finished: [], finishedKnown: true, workersRead: 0, workersTotal: 0 }), run, agents: (h: any) => readAgents(h) }) }, { host })
  const r: any = await worker.request('workers.read')
  assert.equal(r.ok, true)
  assert.equal(r.running.length, 1)
  assert.equal(r.finished.length, 2, 'the open done terminal merged with its bot work, plus the failed one')
  assert.equal(r.stats.finished.total, 1)
  assert.equal(r.stats.failed.count, 1)
  assert.equal(r.stats.attention.blocked, 1)
  assert.equal(r.stats.prs, 1)
  assert.equal(r.truncated, false, 'a workspace with no terminals is not a truncation')
  assert.ok(!JSON.stringify(r).includes('t1') && !JSON.stringify(r).includes('/x/'), 'no terminal ids or paths')
  assert.deepEqual(ran.filter((a) => a[0] !== 'bot' || a[1] !== 'list').map((a) => a.join(' ')).sort(), ['bot work list --bot Alpha --json', 'orchestration worker-list --json'])
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})
