import { assert, test } from 'orca/testing'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { effective, readModels, readUsage } from '../bundled/pick.mjs'
import { createDefaults } from './defaults.mjs'
import { blocked, unfinished, workerStall } from './recover.mjs'
import { createRecovery } from './recoverstate.mjs'

// Made-up bots, workers and chats, and a fake Orca: nothing here reaches a real one.
const MIN = 60_000
const H = 60 * MIN
const NOW = 1_800_000_000_000
const RESET = NOW + 2 * H
const eff = effective(JSON.parse(readFileSync(new URL('../bundled/defaults.json', import.meta.url), 'utf8')), {})
const CHAT = '11111111-1111-4111-8111-111111111111'
const ok = (result: any) => JSON.stringify({ ok: true, result })
const iso = (ms: number) => new Date(ms).toISOString()

const notice = (more: any = {}, payload: any = {}) => ({
  id: 'msg_rest_1', type: 'escalation', run_id: 'run_a1', from_handle: 'structworker_w1', created_at: iso(NOW - 10 * MIN).replace('T', ' ').slice(0, 19),
  body: 'x',
  payload: JSON.stringify({ taskId: 'task_t1', dispatchId: 'ctx_d1', handle: 'structworker_w1', agent: 'codex', failureKind: 'usageLimitReached', resetsAt: iso(RESET), ...payload }),
  ...more
})

function computer() {
  const home = mkdtempSync(join(tmpdir(), 'recover-'))
  const own = createDefaults({ home })
  mkdirSync(own.paths.root, { recursive: true })
  const world = {
    now: NOW,
    used: { claude: 20, codex: 100 } as any,
    messages: [notice()] as any[],
    worker: { state: 'ready', stage: 'ready', agentTerminalHandle: 'structworker_w1' } as any,
    retryOf: null as string | null,
    title: 'Build the ferry timetable',
    stop: 'works',
    create: 'works',
    close: 'works',
    agent: 'claude',
    chats: [] as any[],
    entries: [{ kind: 'message', role: 'user', text: 'x' }] as any[],
    calls: [] as string[][],
    notes: [] as any[]
  }
  const run = async (args: string[]) => {
    world.calls.push(args)
    const [a, b] = args
    if (a === 'orchestration' && b === 'inbox') return ok({ messages: world.messages })
    if (a === 'orchestration' && b === 'worker-show') return ok({ dispatch: { retryOfDispatchId: world.retryOf }, worker: world.worker })
    if (a === 'orchestration' && b === 'task-list') return ok({ tasks: [{ id: 'task_t1', status: 'dispatched', dispatch_id: 'ctx_d1', task_title: world.title }] })
    if (a === 'orchestration' && b === 'worker-stop') {
      if (world.stop === 'works') world.worker = { ...world.worker, state: 'stopped', stage: 'process_stopped' }
      if (world.stop === 'fails') throw new Error('stop_unknown')
      return ok({ state: world.worker.state })
    }
    if (a === 'bot' && b === 'work') return ok({ items: [{ dispatchId: 'ctx_d1', state: 'working', agent: 'codex' }] })
    if (a === 'bot' && b === 'chats' && args[2] === 'close') {
      if (world.close === 'works') world.chats.find((c) => c.id === args[3]).closed = true
      return ok({})
    }
    if (a === 'bot' && b === 'chats') return ok({ chats: world.chats })
    if (a === 'agent' && b === 'list') return ok({ agents: world.chats.map((c) => ({ orcaSessionId: c.id, agent: 'codex', state: c.state ?? 'done' })) })
    if (a === 'agent' && b === 'read') return ok({ entries: world.entries })
    if (a === 'automations') {
      if (world.create === 'fails') throw new Error('no')
      return ok({ automation: { id: 'a1' } })
    }
    throw new Error(`unexpected ${args.join(' ')}`)
  }
  const followed = async () => ({
    eff,
    bots: [{ id: 'b1', name: 'Alpha', agent: world.agent, type: 'complex' }],
    lists: {
      models: readModels([{ agent: 'claude', error: null, models: [{ id: 'claude-sonnet-5-6', isDefault: true, efforts: [] }] }, { agent: 'codex', error: null, models: [{ id: 'gpt-6.2-sol', isDefault: true, efforts: [] }] }]),
      usage: readUsage({ rateLimits: Object.fromEntries(Object.entries(world.used).map(([p, used]) => [p, { provider: p, status: 'ok', updatedAt: world.now, session: { usedPercent: used, resetsAt: RESET, windowMinutes: 300 }, weekly: { usedPercent: 30, resetsAt: world.now + 84 * H, windowMinutes: 10080 } }])) })
    }
  })
  const make = () => createRecovery({ own, run, followed, now: () => world.now, notify: (n: any) => world.notes.push(n) })
  const recovery = make()
  const did = (a: string, b?: string) => world.calls.filter((c) => c[0] === a && (b === undefined || c.includes(b)))
  return { world, recovery, make, did, own, done: () => rmSync(home, { recursive: true, force: true }) }
}
const flag = (args: string[], name: string) => args[args.indexOf(name) + 1]

test('only Orca’s own limit notice counts, never words about a limit', () => {
  assert.equal(workerStall(notice())?.dispatchId, 'ctx_d1')
  const words = { subject: 'Worker hit its usage limit', body: 'The worker reached its usage limit. usageLimitReached' }
  for (const row of [
    notice({ ...words, payload: null }),
    notice({ id: 'msg_abc', ...words }),
    notice({ type: 'status' }),
    notice({}, { failureKind: 'other' }),
    notice({ from_handle: 'structworker_other' })
  ]) assert.equal(workerStall(row), null)
})

test('a limit counts only when used up and resetting later than the wait', () => {
  const at = (used: number, resetsIn: number) => blocked('codex', readUsage({ rateLimits: { codex: { provider: 'codex', status: 'ok', updatedAt: NOW, session: { usedPercent: used, resetsAt: NOW + resetsIn, windowMinutes: 300 } } } }), eff, NOW)
  assert.equal(at(100, 2 * H)?.until, NOW + 2 * H)
  assert.equal(at(90, 2 * H), null)
  assert.equal(at(100, 30 * MIN), null)
  assert.equal(unfinished([{ kind: 'message', role: 'assistant' }]), false)
  assert.equal(unfinished([{ kind: 'tool' }]), true)
  assert.equal(unfinished([]), false)
})

test('a stopped worker is confirmed stopped before a new chat takes it on, once', async () => {
  const c = computer()
  await c.recovery.tick()
  const verbs = c.world.calls.map((a) => `${a[0]} ${a[1]}`)
  const stop = verbs.indexOf('orchestration worker-stop')
  assert.ok(stop > 0 && verbs.indexOf('orchestration worker-show', stop) > stop && verbs.indexOf('automations create') > verbs.indexOf('orchestration worker-show', stop))
  const [create] = c.did('automations')
  assert.equal(flag(create, '--bot'), 'Alpha')
  assert.equal(flag(create, '--agent'), 'claude')
  assert.match(flag(create, '--prompt'), /--retry-of ctx_d1 --agent claude/)
  assert.match(flag(create, '--prompt'), /never repeat it/)
  assert.ok(!flag(create, '--prompt').includes('\n'))
  assert.match(c.world.notes[0].title, /moves to claude/)

  // Also after a restart, and also if Orca still listed it as ready.
  c.world.worker = { state: 'ready', agentTerminalHandle: 'structworker_w1' }
  await c.make().tick()
  assert.equal(c.did('orchestration', 'worker-stop').length, 1)
  assert.equal(c.did('automations').length, 1)
  c.done()
})

test('nothing is stopped or started when it is not safe or not needed', async () => {
  const cases: [string, (w: any) => void][] = [
    ['still in the grace time', (w) => (w.messages = [notice({ created_at: iso(NOW - MIN) })])],
    ['Orca continues it soon', (w) => (w.messages = [notice({}, { resetsAt: iso(NOW + 20 * MIN) })])],
    ['someone stopped it already', (w) => (w.worker = { state: 'stopped', agentTerminalHandle: 'structworker_w1' })],
    ['no provider has room', (w) => (w.used = { claude: 100, codex: 100 })],
    ['the only other is nearly full', (w) => (w.used = { claude: 80, codex: 100 })],
    ['it may be halfway through a release', (w) => (w.title = 'Release the timetable to preview')],
    ['it has changed once already', (w) => (w.retryOf = 'ctx_d0')]
  ]
  for (const [name, set] of cases) {
    const c = computer()
    set(c.world)
    await c.recovery.tick()
    await c.recovery.tick()
    assert.equal(c.did('orchestration', 'worker-stop').length, 0, name)
    assert.equal(c.did('automations').length, 0, name)
    assert.ok(c.world.notes.length <= 1, name)
    c.done()
  }
})

test('no room says when the first provider resets', async () => {
  const c = computer()
  c.world.used = { claude: 100, codex: 100 }
  await c.recovery.tick()
  assert.match(c.world.notes[0].body, /no other provider has room.*resets 2027-/)
  c.done()
})

test('an unconfirmed stop or a failed start never leads to a second try', async () => {
  for (const [set, starts] of [[(w: any) => (w.stop = 'fails'), 0], [(w: any) => (w.stop = 'ignored'), 0], [(w: any) => (w.create = 'fails'), 1]] as const) {
    const c = computer()
    set(c.world)
    await c.recovery.tick()
    await c.make().tick()
    assert.equal(c.did('automations').length, starts)
    assert.equal(c.did('orchestration', 'worker-stop').length, 1)
    assert.equal(c.world.notes.length, 1)
    c.done()
  }
})

const chat = (more: any = {}) => ({ id: CHAT, title: 'Timetable', lastActivityAt: NOW - 10 * MIN, closed: false, home: false, ...more })

test('a stalled chat is closed and confirmed closed before a new one carries it on', async () => {
  const c = computer()
  c.world.messages = []
  c.world.chats = [chat()]
  await c.recovery.tick()
  await c.recovery.tick()
  assert.equal(c.did('bot', 'close').length, 1)
  const [create] = c.did('automations')
  assert.equal(c.did('automations').length, 1)
  assert.equal(flag(create, '--runs-in'), 'new')
  assert.equal(flag(create, '--agent'), 'claude')
  assert.match(flag(create, '--prompt'), new RegExp(`orca_session_id:${CHAT}`))
  c.done()
})

test('a chat Orca will not close is only woken itself after the reset', async () => {
  for (const [set, more] of [[(w: any) => (w.close = 'refused'), {}], [() => {}, { title: 'Boatyard recovery 1234' }], [() => {}, { title: 'Deploy the timetable' }]] as const) {
    const c = computer()
    c.world.messages = []
    c.world.chats = [chat(more)]
    set(c.world)
    await c.recovery.tick()
    await c.recovery.tick()
    const made = c.did('automations')
    assert.equal(made.length, 1)
    assert.equal(flag(made[0], '--runs-in'), `chat:${CHAT}`)
    assert.equal(flag(made[0], '--by'), iso(RESET + MIN).replace('.000Z', 'Z'))
    assert.ok(!made[0].includes('--agent'))
    c.done()
  }
})

test('a Home Chat moves with the bot’s default, once the switch has changed it', async () => {
  const c = computer()
  c.world.messages = []
  c.world.chats = [chat({ home: true })]
  c.world.agent = 'codex'
  await c.recovery.tick()
  assert.equal(c.did('automations').length, 0)
  c.world.agent = 'claude'
  await c.recovery.tick()
  const [create] = c.did('automations')
  assert.equal(flag(create, '--runs-in'), 'chat')
  assert.equal(c.did('bot', 'close').length, 0)
  c.done()
})

test('a finished, working or old chat is left alone, and so is everything with limits to spare', async () => {
  const cases: [string, (w: any) => void][] = [
    ['the turn ended', (w) => (w.entries = [{ kind: 'message', role: 'assistant', text: 'You have hit your usage limit' }])],
    ['it is working', (w) => (w.chats = [chat({ state: 'working' })])],
    ['it stopped before this limit’s window', (w) => (w.chats = [chat({ lastActivityAt: NOW - 6 * H })])],
    ['the limit has room', (w) => (w.used = { claude: 20, codex: 90 })]
  ]
  for (const [name, set] of cases) {
    const c = computer()
    c.world.messages = []
    c.world.chats = [chat()]
    set(c.world)
    await c.recovery.tick()
    assert.equal(c.did('bot', 'close').length + c.did('automations').length, 0, name)
    c.done()
  }
})

test('after a worker was moved, its bot’s chats are not replaced as well', async () => {
  const c = computer()
  c.world.chats = [chat()]
  await c.recovery.tick()
  assert.equal(c.did('bot', 'close').length, 0)
  const places = c.did('automations').map((a) => flag(a, '--runs-in'))
  assert.deepEqual(places, ['new', `chat:${CHAT}`])
  c.done()
})

test('with nobody following, or an unreadable record, nothing is read or changed', async () => {
  const c = computer()
  await createRecovery({ own: c.own, run: async () => { throw new Error('ran') }, followed: async () => null }).tick()
  writeFileSync(join(c.own.paths.root, 'recovery.json'), 'garbled')
  await c.recovery.tick()
  assert.deepEqual(c.world.calls, [])
  c.done()
})
