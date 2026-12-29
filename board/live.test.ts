import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { BACKGROUND_GAP_MS, createActivate } from '../worker.mjs'
import { REFRESH_GAP_MS, buildWorkers, cleanOutput, createAgentAlerts, createThrottle, diffNeedsYou, needsYouNotice, readAgents, statusBarState } from './live.mjs'

// Synthetic data only: invented names, ids and paths.

// A clock and timer set we can step by hand, so the throttle is tested without waiting.
function fakeTime() {
  let t = 100000
  let id = 0
  const pending = new Map<number, { at: number; fn: () => void | Promise<unknown> }>()
  // The promise for whatever the last advance started. Waiting on it finishes with the refresh.
  let done = Promise.resolve()
  return {
    now: () => t,
    setTimer: (fn: () => void | Promise<unknown>, ms: number) => { id += 1; pending.set(id, { at: t + ms, fn }); return id },
    clearTimer: (h: number) => { pending.delete(h) },
    advance(ms: number) {
      t += ms
      const started: Promise<unknown>[] = []
      for (const [h, p] of [...pending]) if (p.at <= t) { pending.delete(h); started.push(Promise.resolve(p.fn())) }
      if (started.length) done = Promise.all(started).then(() => {})
    },
    idle: () => done,
    get timers() { return pending.size }
  }
}

test('throttle: a burst of events runs once, then once more after the gap', async () => {
  const time = fakeTime()
  let runs = 0
  const th = createThrottle({ task: async () => { runs += 1 }, now: time.now, setTimer: time.setTimer, clearTimer: time.clearTimer })
  for (let i = 0; i < 20; i += 1) th.request()
  assert.equal(time.timers, 1, 'one timer for twenty requests')
  time.advance(0)
  await time.idle()
  assert.equal(runs, 1)
  for (let i = 0; i < 20; i += 1) th.request()
  time.advance(REFRESH_GAP_MS - 1)
  await time.idle()
  assert.equal(runs, 1, 'not again inside the gap')
  time.advance(1)
  await time.idle()
  assert.equal(runs, 2)
  // Nothing asked, nothing armed: there is no polling timer.
  assert.equal(time.timers, 0)
  time.advance(REFRESH_GAP_MS * 10)
  await time.idle()
  assert.equal(runs, 2)
  th.stop()
})

test('throttle: a request during a run is folded into one follow-up; a failing task is survived', async () => {
  const time = fakeTime()
  let runs = 0
  let th: ReturnType<typeof createThrottle>
  th = createThrottle({ task: async () => { runs += 1; if (runs === 1) { th.request(); th.request(); throw new Error('boom') } }, now: time.now, setTimer: time.setTimer, clearTimer: time.clearTimer })
  th.request()
  time.advance(0)
  await time.idle()
  assert.equal(runs, 1)
  assert.equal(time.timers, 1)
  time.advance(REFRESH_GAP_MS)
  await time.idle()
  assert.equal(runs, 2)
  assert.equal(time.timers, 0)
  th.stop()
  th.request()
  assert.equal(time.timers, 0, 'stopped throttle arms nothing')
})

const needs = (id: string, extra: object = {}) => ({ id, number: 1, title: `Title ${id}`, bot: 'Alpha', status: 'needs_you', ...extra })

test('needs you: first read is the baseline, only newcomers announce, and each change announces once', () => {
  const first = diffNeedsYou(null, [needs('a'), { ...needs('p'), status: 'planned' }])
  assert.deepEqual(first.added, [], 'quiet on the first read')
  assert.deepEqual([...first.next.keys()], ['a'])
  const same = diffNeedsYou(first.next, [needs('a')])
  assert.deepEqual(same.added, [], 'an item that stays is not announced again')
  const more = diffNeedsYou(same.next, [needs('a'), needs('b')])
  assert.equal(more.added.length, 1)
  assert.equal(more.added[0].title, 'Title b')
  const left = diffNeedsYou(more.next, [needs('a')])
  assert.deepEqual(left.added, [])
  const back = diffNeedsYou(left.next, [needs('a'), needs('b')])
  assert.equal(back.added.length, 1, 'leaving and coming back is a new change')
})

test('needs you notice and status bar text', () => {
  assert.equal(needsYouNotice([]), null)
  assert.deepEqual(needsYouNotice([{ number: 3, title: 'Review the plan', bot: 'Alpha' }]), { title: 'Needs you', body: 'Alpha: Review the plan' })
  const many = needsYouNotice([{ number: 1, title: 'One', bot: 'A' }, { number: 2, title: 'Two', bot: 'B' }])!
  assert.equal(many.title, '2 items need you')
  assert.deepEqual(statusBarState(0), { text: '\u26F5\uFE0E 0', tone: 'neutral', tooltip: 'Nothing needs you. Click to open Boatyard.' })
  assert.deepEqual(statusBarState(1), { text: '\u26F5\uFE0E 1', tone: 'warning', tooltip: '1 item needs you. Click to open Boatyard.' })
  assert.deepEqual(statusBarState(2), { text: '\u26F5\uFE0E 2', tone: 'warning', tooltip: '2 items need you. Click to open Boatyard.' })
  assert.equal('icon' in statusBarState(0), false)
})

test('agent alerts: once per move to blocked or waiting, quiet until ready, never for what already waited', () => {
  const sent: any[] = []
  const alerts = createAgentAlerts({ notify: (n: any) => { sent.push(n) } })
  alerts.seed([{ terminalId: 't-old', state: 'waiting' }, { terminalId: 't-run', state: 'working' }])
  alerts.onEvent({ terminalId: 't-new', paneKey: 'p1', title: 'Synthetic agent', state: 'blocked' })
  assert.equal(sent.length, 0, 'events before ready only record state')
  alerts.ready()
  alerts.onEvent({ terminalId: 't-old', paneKey: 'p0', state: 'waiting' })
  assert.equal(sent.length, 0, 'already waiting at startup')
  alerts.onEvent({ terminalId: 't-run', paneKey: 'p2', title: 'Worker two', state: 'working' })
  alerts.onEvent({ terminalId: 't-run', paneKey: 'p2', title: 'Worker two', state: 'blocked' })
  assert.equal(sent.length, 1)
  assert.deepEqual(sent[0], { title: 'Agent blocked', body: 'Worker two needs you.' })
  alerts.onEvent({ terminalId: 't-run', paneKey: 'p2', title: 'Worker two', state: 'blocked' })
  alerts.onEvent({ terminalId: 't-run', paneKey: 'p2', title: 'Worker two', state: 'waiting' })
  assert.equal(sent.length, 1, 'repeats and blocked to waiting are not new')
  alerts.onEvent({ terminalId: 't-run', paneKey: 'p2', state: 'working' })
  alerts.onEvent({ terminalId: 't-run', paneKey: 'p2', state: 'waiting' })
  assert.equal(sent.length, 2, 'working then waiting again is a new change')
  assert.equal(sent[1].title, 'Agent waiting for you')
  alerts.onEvent({ state: 'blocked' })
  alerts.onEvent(null)
  assert.equal(sent.length, 2, 'malformed events are ignored')
})

test('cleanOutput keeps the last 20 lines as plain text', () => {
  const lines = Array.from({ length: 50 }, (_, i) => `line ${i}\u001b[31m red\u001b[0m   `)
  const out = cleanOutput([...lines, '', '   '])
  assert.equal(out.length, 20)
  assert.equal(out[0], 'line 30 red')
  assert.equal(out[19], 'line 49 red')
  assert.deepEqual(cleanOutput(['\u001b]0;title\u0007hello\u0000']), ['hello'])
  assert.deepEqual(cleanOutput('nope' as any), [])
  assert.ok(cleanOutput(['x'.repeat(5000)])[0].length <= 400)
})

const ws = [
  { id: 'w1', kind: 'worktree', name: 'feature-a', path: 'C:\\code\\proj\\feature-a', branch: 'a', hostId: 'local', status: { state: 'working', unread: false, terminalCount: 2, lastActivityAt: 1 } },
  { id: 'w2', kind: 'worktree', name: 'quiet', path: '/code/proj/quiet', branch: 'q', hostId: 'local', status: { state: 'inactive', unread: false, terminalCount: 0, lastActivityAt: null } },
  { id: 'w3', kind: 'folder', name: 'notes', path: '/code/notes', branch: null, hostId: 'local' }
]
const agentRows: Record<string, any[]> = {
  w1: [
    { terminalId: 't1', title: 'Fix the parser', agent: 'claude', state: 'working', stateStartedAt: 99000, task: { title: 'Parser fix' } },
    { terminalId: 't2', title: null, agent: 'codex', state: 'waiting', stateStartedAt: 90000 },
    { terminalId: 't9', title: 'Old', agent: 'claude', state: 'done', stateStartedAt: 10 }
  ],
  w3: [{ terminalId: null, title: 'No terminal', agent: 'gemini', state: 'blocked', stateStartedAt: 95000 }]
}
const host = (calls: string[] = []) => ({
  call: async (m: string, p?: any) => {
    calls.push(m + (p && p.workspaceId ? `:${p.workspaceId}` : ''))
    if (m === 'workspace.list') return { workspaces: ws, truncated: false }
    if (m === 'agents.list') return { agents: agentRows[p.workspaceId] ?? [] }
    throw new Error('unexpected ' + m)
  }
})

test('readAgents: workspaces with no terminals never count as truncated', async () => {
  const r = await readAgents(host())
  assert.equal(r.truncated, false, 'one workspace has zero terminals, nothing is cut off')
  const many = Array.from({ length: 65 }, (_, i) => ({ id: `m${i}`, name: `m${i}`, path: `/x/m${i}`, status: { terminalCount: 1 } }))
  const empties = Array.from({ length: 5 }, (_, i) => ({ id: `e${i}`, name: `e${i}`, path: `/x/e${i}`, status: { terminalCount: 0 } }))
  const big = { call: async (m: string) => (m === 'workspace.list' ? { workspaces: [...many, ...empties], truncated: false } : { agents: [] }) }
  const cut = await readAgents(big as any)
  assert.equal(cut.workspaces.length, 60)
  assert.equal(cut.truncated, true, 'more than 60 workspaces with terminals')
  const fits = { call: async (m: string) => (m === 'workspace.list' ? { workspaces: [...many.slice(0, 60), ...empties], truncated: false } : { agents: [] }) }
  assert.equal((await readAgents(fits as any)).truncated, false, 'exactly 60 with terminals plus empty ones fits')
})

test('readAgents skips workspaces with no terminals and survives one that fails', async () => {
  const calls: string[] = []
  const r = await readAgents(host(calls))
  assert.deepEqual(calls.sort(), ['agents.list:w1', 'agents.list:w3', 'workspace.list'])
  assert.deepEqual(r.workspaces.map((w: any) => w.id), ['w1', 'w3'])
  const failing = { call: async (m: string, p?: any) => (m === 'workspace.list' ? { workspaces: ws, truncated: true } : p.workspaceId === 'w1' ? Promise.reject(Object.assign(new Error('x'), { code: 'rate_limited' })) : { agents: [] }) }
  const f = await readAgents(failing as any)
  assert.equal(f.skipped, 1)
  assert.equal(f.truncated, true)
})

test('worker list shape: name, agent, model, workspace, status, since; ids stay hidden; done rows are kept apart', async () => {
  const r = await readAgents(host())
  const board = { items: [{ bot: 'Alpha', workers: [{ agent: 'claude', model: 'model-a', workspace: 'feature-a' }, { agent: 'codex', model: 'model-b', workspace: 'feature-a' }, { agent: 'codex', model: 'model-c', workspace: 'feature-a' }] }] }
  const out = buildWorkers({ workspaces: r.workspaces, agentsByWorkspace: r.agentsByWorkspace, board, now: 100000, makeKey: (() => { let n = 0; return () => `k${(n += 1)}` })() })
  assert.equal(out.finished, 1)
  assert.equal(out.done.length, 1)
  assert.equal(out.done[0].state, 'done')
  assert.equal(out.rows.length, 3)
  assert.deepEqual(out.rows.map((x: any) => x.state), ['waiting', 'blocked', 'working'], 'agents needing a person first (longest waiting first), then working')
  const working = out.rows.find((x: any) => x.state === 'working')
  assert.deepEqual(working, { key: 'k1', name: 'Parser fix', nameIsFallback: false, bot: 'Alpha', agent: 'claude', model: 'model-a', workspace: 'feature-a', workspaceId: 'w1', state: 'working', stateLabel: 'Working', since: 99000, canRead: true, canFocus: true })
  const waiting = out.rows.find((x: any) => x.state === 'waiting')
  assert.equal(waiting.name, 'codex', 'falls back to the agent kind')
  assert.equal(waiting.model, null, 'two possible matches: nothing is guessed')
  assert.equal(waiting.bot, null)
  const blocked = out.rows.find((x: any) => x.state === 'blocked')
  assert.equal(blocked.key, null)
  assert.equal(blocked.canFocus, false)
  assert.ok(!JSON.stringify(out).includes('t1'), 'no terminal id in the rows')
})

// --- The worker, end to end, with a mock host ---

const board = (items: any[]) => ({ items, bots: 1, skippedBots: 0, pageCount: 1, truncated: false, countsMatch: true, usage: [], usageKnown: true, finished: [], finishedKnown: true, workersRead: 0, workersTotal: 0 })
const item = (id: string, status: string) => ({ id, number: Number(id.replace(/\D/g, '')) || 1, title: `Synthetic ${id}`, bot: 'Alpha', status, workers: [] })

// No bots, so the Status page has only the host's terminals to show. Every other command fails.
const noBots = async (args: string[]) => {
  if (args.join(' ') === 'bot list --json') return JSON.stringify({ ok: true, result: { bots: [] } })
  throw Object.assign(new Error('cli_missing'), { code: 'cli_missing' })
}
// Settings stay in memory. A read of the real home folder made the refresh miss a fixed wait.
const settingsStub = { read: async () => ({ privateBots: [] as string[], packs: {} }), publish: async () => false, projects: () => ({}) }

async function live(opts: { reads: any[]; results?: Record<string, unknown> }) {
  const time = fakeTime()
  const notes: any[] = []
  const bar: any[] = []
  const h = mockHost({ results: { 'notifications.show': (p: any) => { notes.push(p); return { delivered: true } }, 'statusBar.update': (p: any) => { bar.push(p); return { ok: true } }, ...opts.results } })
  let reads = 0
  let markSeeded: () => void = () => {}
  const seeded = new Promise<void>((r) => { markSeeded = r })
  const worker = await mountWorker(
    { default: createActivate({
      defaults: settingsStub,
      run: noBots,
      read: async () => { const b = opts.reads[Math.min(reads, opts.reads.length - 1)]; reads += 1; return b },
      now: time.now,
      agents: async (hh: any) => {
        try { return await readAgents(hh) }
        finally { queueMicrotask(() => queueMicrotask(markSeeded)) }
      },
      timers: { setTimer: time.setTimer, clearTimer: time.clearTimer }
    }) },
    { host: h }
  )
  return { time, notes, bar, worker, h, reads: () => reads, seeded }
}
const status = { 'workspace.list': { workspaces: ws, truncated: false }, 'agents.list': (p: any) => ({ agents: agentRows[p.workspaceId] ?? [] }) }
const ev = (state: string, extra: object = {}) => ({ workspaceId: 'w1', paneKey: 'pane-1', terminalId: 't1', title: 'Fix the parser', state, receivedAt: 1, ...extra }) as any

test('worker: the status bar shows the Needs you count and the first read is silent', async () => {
  const l = await live({ reads: [board([item('a1', 'needs_you'), item('b2', 'planned')])], results: status })
  l.time.advance(0)
  await l.time.idle()
  assert.equal(l.reads(), 1)
  assert.equal(l.bar.at(-1).text, '\u26F5\uFE0E 1')
  assert.equal(l.bar.at(-1).tone, 'warning')
  assert.equal(l.bar.at(-1).id, 'needs-you')
  assert.equal(l.notes.length, 0, 'quiet on startup')
  await l.worker.deactivate()
})

test('worker: a newly arrived Needs you item notifies once, never again for the same change', async () => {
  const l = await live({ reads: [board([]), board([item('a1', 'needs_you')]), board([item('a1', 'needs_you')]), board([item('a1', 'needs_you'), item('b2', 'needs_you')])], results: status })
  l.time.advance(0); await l.time.idle()
  assert.equal(l.bar.at(-1).text, '\u26F5\uFE0E 0')
  assert.equal(l.bar.at(-1).tone, 'neutral')
  await l.worker.emit('workspace.created', { workspaceId: 'x', kind: 'worktree', path: '/x', branch: 'b' })
  l.time.advance(BACKGROUND_GAP_MS); await l.time.idle()
  assert.equal(l.notes.length, 1)
  assert.deepEqual(l.notes[0], { title: 'Needs you', body: 'Alpha: Synthetic a1' })
  assert.equal(l.bar.at(-1).text, '\u26F5\uFE0E 1')
  assert.equal(l.bar.at(-1).tone, 'warning')
  await l.worker.emit('workspace.removed', { workspaceId: 'x', kind: 'worktree', path: '/x' })
  l.time.advance(BACKGROUND_GAP_MS); await l.time.idle()
  assert.equal(l.notes.length, 1, 'same item, same state: no repeat')
  await l.worker.emit('workspace.created', { workspaceId: 'y', kind: 'worktree', path: '/y', branch: 'b' })
  l.time.advance(BACKGROUND_GAP_MS); await l.time.idle()
  assert.equal(l.notes.length, 2)
  assert.equal(l.notes[1].body, 'Alpha: Synthetic b2')
  assert.equal(l.bar.at(-1).text, '\u26F5\uFE0E 2')
  assert.equal(l.bar.at(-1).tone, 'warning')
  await l.worker.deactivate()
})

test('worker: events refresh at most once per 15 seconds and tell open panels', async () => {
  const l = await live({ reads: [board([])], results: status })
  l.time.advance(0); await l.time.idle()
  assert.equal(l.reads(), 1)
  for (let i = 0; i < 30; i += 1) await l.worker.emit('agent.status.changed', ev(i % 2 ? 'working' : 'done'))
  l.time.advance(BACKGROUND_GAP_MS - 1); await l.time.idle()
  assert.equal(l.reads(), 1, 'a burst inside the gap reads nothing yet')
  l.time.advance(1); await l.time.idle()
  assert.equal(l.reads(), 2, 'one read for the whole burst')
  assert.deepEqual(l.worker.posts.at(-1), { event: 'board.changed', payload: { at: l.time.now() } })
  l.time.advance(BACKGROUND_GAP_MS * 6); await l.time.idle()
  assert.equal(l.reads(), 2, 'no timer polling')
  await l.worker.deactivate()
})

test('worker: an agent moving to blocked or waiting notifies once; startup state is quiet', async () => {
  const l = await live({ reads: [board([])], results: status })
  l.time.advance(0); await l.time.idle()
  await l.seeded
  // t2 was already waiting when the worker started: not announced.
  await l.worker.emit('agent.status.changed', ev('waiting', { terminalId: 't2', paneKey: 'pane-2', title: 'Seeded' }))
  assert.equal(l.notes.length, 0)
  await l.worker.emit('agent.status.changed', ev('blocked'))
  assert.equal(l.notes.length, 1)
  assert.deepEqual(l.notes[0], { title: 'Agent blocked', body: 'Fix the parser needs you.' })
  await l.worker.emit('agent.status.changed', ev('blocked'))
  await l.worker.emit('agent.status.changed', ev('waiting'))
  assert.equal(l.notes.length, 1, 'once per change')
  await l.worker.emit('agent.status.changed', ev('working'))
  await l.worker.emit('agent.status.changed', ev('waiting'))
  assert.equal(l.notes.length, 2)
  assert.deepEqual(l.worker.refusals, [])
  await l.worker.deactivate()
})

test('worker: a refused notification or status bar update never breaks the refresh', async () => {
  const l = await live({ reads: [board([]), board([item('a1', 'needs_you')])], results: { ...status, 'notifications.show': () => { throw new Error('no') }, 'statusBar.update': () => { throw new Error('no') } } })
  l.time.advance(0); await l.time.idle()
  await l.worker.emit('workspace.created', { workspaceId: 'x', kind: 'worktree', path: '/x', branch: 'b' })
  l.time.advance(BACKGROUND_GAP_MS); await l.time.idle()
  assert.equal(l.reads(), 2)
  await l.worker.deactivate()
})

test('worker: workers.read lists agents, output is read only on request and focus names a terminal', async () => {
  const reads: any[] = []
  const l = await live({ reads: [board([])], results: { ...status, 'terminal.read': (p: any) => { reads.push(p); return { lines: ['one', '\u001b[32mtwo\u001b[0m', ''], truncated: false } }, 'terminal.focus': () => ({ focused: true }) } })
  l.time.advance(0); await l.time.idle()
  const list: any = await l.worker.request('workers.read')
  assert.equal(list.ok, true)
  assert.equal(list.running.length, 3)
  assert.equal(list.finished.length, 1, 'the open done terminal is listed as finished')
  assert.deepEqual(l.h.callsOf('terminal.read'), [], 'nothing is read until you ask')
  const row = list.running.find((w: any) => w.state === 'working')
  const out: any = await l.worker.request('workers.output', { key: row.key })
  assert.deepEqual(out, { ok: true, lines: ['one', 'two'] })
  assert.equal(reads.length, 1)
  assert.equal(reads[0].maxLines, 40)
  const f: any = await l.worker.request('workers.focus', { key: row.key })
  assert.equal(f.ok, true)
  assert.deepEqual(l.h.callsOf('terminal.focus'), [{ terminalId: 't1' }])
  // A made-up key reaches nothing; a raw terminal id is not a key.
  assert.equal(((await l.worker.request('workers.output', { key: 't1' })) as any).ok, false)
  assert.equal(((await l.worker.request('workers.focus', { key: '../x' })) as any).ok, false)
  assert.equal(((await l.worker.request('workers.output')) as any).ok, false)
  // Never typed into or closed.
  assert.deepEqual(l.h.callsOf('terminal.sendText'), [])
  assert.deepEqual(l.h.callsOf('terminal.close'), [])
  assert.deepEqual(l.worker.refusals, [])
  assert.deepEqual(l.worker.logs.filter((x: string) => /one|two|Parser|t1/.test(x)), [], 'no output or names in the log')
  await l.worker.deactivate()
})

test('worker: keys stay the same across reads while an agent is listed', async () => {
  const l = await live({ reads: [board([])], results: status })
  l.time.advance(0); await l.time.idle()
  const a: any = await l.worker.request('workers.read')
  l.time.advance(BACKGROUND_GAP_MS); await l.time.idle()
  const b: any = await l.worker.request('workers.read')
  assert.deepEqual(a.running.map((w: any) => w.key), b.running.map((w: any) => w.key))
  await l.worker.deactivate()
})

test('worker: a failed workers.read answers a fixed message', async () => {
  const l = await live({ reads: [board([])], results: { 'workspace.list': () => { throw new Error('SECRET') } } })
  l.time.advance(0); await l.time.idle()
  const a: any = await l.worker.request('workers.read')
  assert.equal(a.ok, false)
  assert.ok(!JSON.stringify(a).includes('SECRET'))
  await l.worker.deactivate()
})
