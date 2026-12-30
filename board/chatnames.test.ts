import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { createActivate } from '../worker.mjs'
import { CHAT_NAMES_KEY, LOOK_GAP_MS, cleanName, createChatNames } from './chatnames.mjs'

// Synthetic data only: invented bots, chats and subjects. The CLI and the storage are mocks.
const T = Date.parse('2030-01-01T10:00:00.500Z')
const BOTS = [{ id: 'b-ask', name: 'Asker' }, { id: 'b-work', name: 'Worker' }, { id: 'b-priv', name: 'Hidden' }]
const ok = (result: object) => JSON.stringify({ ok: true, result })
const mail = (chat: string, subject: string, over: object = {}) => ({ to_handle: `orca_session_id:${chat}`, subject, created_at: '2030-01-01T10:00:00Z', payload: JSON.stringify({ botRequest: { from: 'Asker' } }), ...over })

function setup({ on = true, privateBots = ['Hidden'], messages = [] as object[], chats = {} as Record<string, { id: string; title: string }[]>, broken = false } = {}) {
  const calls: string[][] = []
  const store = new Map<string, unknown>()
  const state = { on, at: T }
  const run = async (args: string[]) => {
    calls.push(args)
    if (args[1] === 'inbox') return ok({ messages })
    if (args[0] === 'bot' && args[1] === 'list') return ok({ bots: BOTS.map((b) => ({ ...b, agent: 'claude', paused: false, specialty: '', linked: [] })) })
    if (args[1] === 'chats') return ok({ chats: chats[args[3]] ?? [] })
    if (args[1] === 'rename') return ok({})
    throw new Error(args.join(' '))
  }
  const own = { read: async () => ({ cleanChatNames: state.on, privateBots }), settingsBroken: () => broken }
  const storage = { get: async (k: string) => store.get(k) ?? null, set: async (k: string, v: unknown) => void store.set(k, v) }
  const names = createChatNames({ own, storage, home: '/nowhere', run, now: () => state.at, log: () => {} })
  const renames = () => calls.filter((a) => a[1] === 'rename').map((a) => [a[3], a[5]])
  return { names, calls, store, state, renames }
}

test('only the exact name Orca made loses the asker', () => {
  assert.equal(cleanName('Asker: [Tree] Draw it', 'Asker', '[Tree] Draw it'), '[Tree] Draw it')
  assert.equal(cleanName('Asker: [Tree] Draw the whole…', 'Asker', '[Tree] Draw the whole thing'), '[Tree] Draw the whole…')
  assert.equal(cleanName('Asker: [Tree] Draw it', 'Asker', '[Tree]  Draw\nit'), '[Tree] Draw it')
  assert.equal(cleanName('Asker: my own words', 'Asker', '[Tree] Draw it'), null)
  assert.equal(cleanName('Note: [Tree] Draw it', 'Asker', '[Tree] Draw it'), null)
  assert.equal(cleanName('[Tree] Draw it', 'Asker', '[Tree] Draw it'), null)
})

test('renames a new requested chat once and leaves typed, older and private ones', async () => {
  const t = setup({
    messages: [
      mail('c-new', '[Tree] Draw it'),
      mail('c-typed', '[Tree] Check it'),
      mail('c-old', '[Tree] Old', { created_at: '2029-12-31T10:00:00Z' }),
      mail('c-priv', '[Tree] Secret'),
      mail('c-peer', '[Tree] Peer', { payload: JSON.stringify({ botRequest: { from: 'Stranger' } }) })
    ],
    chats: {
      Asker: [],
      Worker: [{ id: 'c-new', title: 'Asker: [Tree] Draw it' }, { id: 'c-typed', title: 'Asker: notes I typed' }, { id: 'c-old', title: 'Asker: [Tree] Old' }, { id: 'c-peer', title: 'Stranger: [Tree] Peer' }],
      Hidden: [{ id: 'c-priv', title: 'Asker: [Tree] Secret' }]
    }
  })
  await t.names.tick() // turning it on only marks the time
  assert.equal(t.calls.length, 0)
  await t.names.tick()
  await t.names.tick()
  assert.deepEqual(t.renames(), [['c-new', '[Tree] Draw it']])
  assert.equal(t.calls.some((a) => a.includes('Hidden') && a[1] === 'chats'), false)
})

test('off, unreadable settings or an unknown private name change nothing', async () => {
  const messages = [mail('c-new', 'Draw it')]
  const chats = { Worker: [{ id: 'c-new', title: 'Asker: Draw it' }] }
  for (const over of [{ on: false }, { broken: true }, { privateBots: ['Nobody here'] }]) {
    const t = setup({ messages, chats, ...over })
    await t.names.tick()
    await t.names.tick()
    assert.deepEqual(t.renames(), [])
  }
  const off = setup({ on: false, messages, chats })
  await off.names.tick()
  assert.equal(off.calls.length, 0)
})

/** One look past the gap. */
const later = async (t: ReturnType<typeof setup>) => {
  t.state.at += LOOK_GAP_MS
  await t.names.tick()
}

test('nothing about a private bot’s chat is ever stored', async () => {
  const t = setup({ messages: [mail('c-priv', 'Secret'), mail('c-new', 'Draw it')], chats: { Worker: [{ id: 'c-new', title: 'Asker: Draw it' }], Hidden: [{ id: 'c-priv', title: 'Asker: Secret' }] } })
  await t.names.tick()
  for (let i = 0; i < 8; i++) {
    await later(t)
    assert.ok(!JSON.stringify(t.store.get(CHAT_NAMES_KEY)).includes('c-priv'), JSON.stringify(t.store.get(CHAT_NAMES_KEY)))
  }
  assert.deepEqual(t.renames(), [['c-new', 'Draw it']])
  assert.deepEqual(t.store.get(CHAT_NAMES_KEY), { v: 2, since: T, done: ['c-new'] })
  await t.names.forgetChats()
  assert.deepEqual(t.store.get(CHAT_NAMES_KEY), { v: 2, since: T, done: [] })
})

test('ids an earlier build stored are cleared out', async () => {
  const t = setup()
  t.store.set(CHAT_NAMES_KEY, { since: T, done: ['c-priv'], tries: { 'c-other': 2 } })
  await t.names.tick()
  assert.deepEqual(t.store.get(CHAT_NAMES_KEY), { v: 2, since: T, done: [] })
})

test('the inbox is read at most once a minute, apart from the look a Confirm asks for', async () => {
  const t = setup({ messages: [mail('c-new', 'Draw it')] })
  const reads = () => t.calls.filter((a) => a[1] === 'inbox').length
  await t.names.tick() // marks the time
  await t.names.tick()
  t.state.at += LOOK_GAP_MS - 1
  await t.names.tick()
  assert.equal(reads(), 1)
  await t.names.tick({ now: true })
  assert.equal(reads(), 2)
  await later(t)
  assert.equal(reads(), 3)
})

test('turning it off forgets when it was on', async () => {
  const t = setup()
  await t.names.tick()
  t.state.on = false
  await t.names.tick()
  assert.equal(t.store.get(CHAT_NAMES_KEY), null)
})

test('the worker renames after an agent status event, with no panel open', async (t) => {
  // The real worker's five-minute timer would keep the test running.
  t.mock.method(globalThis, 'setInterval', () => 0)
  const calls: string[][] = []
  const messages = [mail('c-new', 'Draw it', { created_at: new Date(Date.now() + 1000).toISOString() })]
  const run = async (args: string[]) => {
    calls.push(args)
    if (args[1] === 'inbox') return ok({ messages })
    if (args[0] === 'bot' && args[1] === 'list') return ok({ bots: BOTS.map((b) => ({ ...b, agent: 'claude', paused: false, specialty: '', linked: [] })) })
    if (args[1] === 'chats') return ok({ chats: [{ id: 'c-new', title: 'Asker: Draw it' }] })
    return ok({})
  }
  const defaults = { read: async () => ({ cleanChatNames: true, privateBots: [] as string[], packs: {} }), publish: async () => false, projects: () => ({}), settingsBroken: () => false }
  // Timers run at once, so the event's look does not wait out the gap between reads.
  const timers = { setTimer: (fn: () => void) => setTimeout(fn, 0), clearTimer: clearTimeout }
  const host = mockHost({})
  const worker = await mountWorker({ default: createActivate({ defaults, run, follow: true, timers, lanes: async () => ({ items: [] }), agents: async () => ({ agentsByWorkspace: new Map() }) }) }, { host })
  for (let i = 0; i < 3; i++) {
    await worker.emit('agent.status.changed', { workspaceId: null, paneKey: 'p', state: 'working', receivedAt: 1 })
    await new Promise((r) => setTimeout(r, 50))
  }
  assert.deepEqual(calls.filter((a) => a[1] === 'rename'), [['chat', 'rename', '--session', 'c-new', '--name', 'Draw it', '--json']])
})
