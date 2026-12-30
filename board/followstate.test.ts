import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createActivate } from '../worker.mjs'
import { createDefaults } from './defaults.mjs'
import { createFollower } from './followstate.mjs'

// Made-up bots and a fake Orca: nothing here reaches a real one.
const H = 3_600_000
const START = 1_800_000_000_000
const ok = (result: any) => JSON.stringify({ ok: true, result })
const json = (path: string) => JSON.parse(readFileSync(path, 'utf8'))

function computer({ settings = undefined as any } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'follow-'))
  const root = join(home, '.orca', 'boatyard')
  mkdirSync(root, { recursive: true })
  const settingsFile = join(root, 'settings.json')
  if (settings !== undefined) writeFileSync(settingsFile, typeof settings === 'string' ? settings : JSON.stringify(settings))
  const world = {
    now: START,
    bots: [{ id: 'b1', name: 'Alpha', agent: 'claude' }, { id: 'b2', name: 'Beta', agent: 'claude' }, { id: 'b3', name: 'Quill', agent: 'claude' }, { id: 'b4', name: 'Janitor', agent: 'claude' }],
    used: { claude: 65, codex: 10 } as any,
    accounts: true,
    set: 'works',
    chats: [] as any[],
    calls: [] as string[][],
    notes: [] as any[]
  }
  const run = async (args: string[]) => {
    world.calls.push(args)
    if (args[0] === 'bot' && args[1] === 'list') return ok({ bots: world.bots })
    if (args[0] === 'agent') return ok([{ agent: 'claude', error: null, models: [{ id: 'claude-sonnet-5-6', isDefault: true, efforts: [{ value: 'medium' }] }] }, { agent: 'codex', error: null, models: [{ id: 'gpt-6.2-sol', isDefault: true, efforts: [{ value: 'high' }] }] }])
    if (args[0] === 'account') {
      if (!world.accounts) throw new Error('down')
      return ok({ rateLimits: Object.fromEntries(Object.entries(world.used).map(([p, used]) => [p, { provider: p, status: 'ok', updatedAt: world.now, weekly: { usedPercent: used, resetsAt: world.now + 84 * H, windowMinutes: 10080 } }])) })
    }
    if (args[1] === 'chats') return ok({ chats: world.chats })
    if (args[1] === 'set') {
      if (world.set === 'fails') throw new Error('no')
      const bot = world.bots.find((b) => b.name === args[3])!
      if (args.includes('--agent')) bot.agent = args[args.indexOf('--agent') + 1]
      return ok({ bot: { agent: bot.agent } })
    }
    throw new Error(`unexpected ${args.join(' ')}`)
  }
  const own = createDefaults({ home })
  const follower = createFollower({ own, home, run, now: () => world.now, notify: (n: any) => world.notes.push(n) })
  const state = () => json(join(root, 'follow.json')).bots
  const sets = () => world.calls.filter((a) => a[1] === 'set')
  const turnOn = async (name: string) => (await follower.planOn(name, 'complex')).exec()
  const later = async (ms = H) => ((world.now += ms), follower.tick())
  return { home, root, settingsFile, world, run, own, follower, state, sets, turnOn, later, done: () => rmSync(home, { recursive: true, force: true }) }
}

test('off for every bot: a check runs nothing and writes nothing', async () => {
  const c = computer()
  await c.follower.tick()
  assert.deepEqual(c.world.calls, [])
  assert.ok(!existsSync(join(c.root, 'follow.json')))
  assert.deepEqual(await c.follower.view('Alpha'), { offered: true, on: false, type: 'normal', agent: 'claude', others: 0 })
  c.done()
})

test('turning it on changes that bot only, says why, and switches back on the next check', async () => {
  const c = computer()
  const plan = await c.follower.planOn('Alpha', 'complex')
  assert.equal(plan.preview.change, true)
  assert.deepEqual(c.sets(), [])
  assert.match(await plan.exec(), /Changed to codex, gpt-6\.2-sol/)
  assert.deepEqual(c.sets(), [['bot', 'set', '--bot', 'Alpha', '--agent', 'codex', '--model', 'gpt-6.2-sol', '--effort', 'high', '--json']])
  const e = c.state().b1
  assert.equal(e.before, 'claude')
  assert.equal(e.reason, 'codex has 55 points more of its week left than claude')
  assert.equal(e.changes.length, 1)
  assert.equal(c.world.notes.length, 1)
  assert.equal(c.world.bots[1].agent, 'claude')

  // Back the other way: the usage gap moves it on the next check.
  c.world.used = { claude: 10, codex: 80 }
  await c.later()
  assert.equal(c.sets().length, 2)
  assert.equal(c.world.bots[0].agent, 'claude')
  c.done()
})

test('a saved effort is left alone unless Boatyard set it', async () => {
  const c = computer()
  c.world.used = { claude: 10, codex: 10 }
  await c.turnOn('Alpha') // the same provider, and the picker names no effort
  assert.deepEqual(c.sets().at(-1), ['bot', 'set', '--bot', 'Alpha', '--model', 'claude-sonnet-5-6', '--json'])
  c.done()
})

test('a check looks at most every four minutes', async () => {
  const c = computer()
  await c.turnOn('Alpha')
  await c.follower.tick()
  const before = c.world.calls.length
  await c.later(4 * 60_000 - 1)
  assert.equal(c.world.calls.length, before)
  await c.later(1)
  assert.ok(c.world.calls.length > before)
  c.done()
})

test('failures change nothing: no usage, a refused change, unreadable files', async () => {
  const c = computer()
  c.world.accounts = false
  await c.turnOn('Alpha')
  assert.deepEqual(c.sets(), [])
  assert.match(c.state().b1.note, /no current usage data/)

  c.world.accounts = true
  c.world.set = 'fails'
  await c.later()
  assert.equal(c.state().b1.agent, 'claude')
  assert.deepEqual(c.state().b1.changes, [])
  assert.match(c.state().b1.note, /did not confirm/)

  c.world.set = 'works'
  const count = c.sets().length
  writeFileSync(c.settingsFile, '{ not json')
  await c.later()
  assert.equal(c.sets().length, count)
  assert.match((await c.follower.view('Alpha') as any).message, /settings\.json could not be read/)
  await assert.rejects(c.follower.planOn('Beta', 'normal'))

  rmSync(c.settingsFile)
  writeFileSync(join(c.root, 'follow.json'), 'garbled')
  await c.later()
  assert.equal(c.sets().length, count)
  await assert.rejects(c.follower.planOn('Beta', 'normal'))
  assert.equal(readFileSync(join(c.root, 'follow.json'), 'utf8'), 'garbled')
  c.done()
})

test('a change Orca saved but never confirmed is taken as Boatyard’s own', async () => {
  const c = computer()
  c.world.set = 'fails'
  await c.turnOn('Alpha')
  c.world.bots[0].agent = 'codex'
  await c.later()
  assert.equal(c.state().b1.held, undefined)
  assert.equal(c.state().b1.agent, 'codex')
  c.done()
})

test('a provider chosen outside Boatyard is kept until it is nearly full, then left', async () => {
  const c = computer({ settings: { weeklyPercent: 101 } })
  c.world.used = { claude: 10, codex: 10 }
  await c.turnOn('Alpha')
  c.world.bots[0].agent = 'codex'
  c.world.used = { claude: 10, codex: 80 }
  const count = c.sets().length
  await c.later()
  await c.later()
  assert.equal(c.sets().length, count, 'far more week left elsewhere does not undo a choice made by hand')
  assert.equal(c.state().b1.held.agent, 'codex')
  assert.match(c.state().b1.note, /chosen by hand/)
  assert.equal(c.world.notes.length, 1)

  c.world.used = { claude: 10, codex: 100 }
  await c.later()
  assert.equal(c.world.bots[0].agent, 'claude')
  assert.equal(c.state().b1.held, undefined)
  c.done()
})

test('past the weekly line a bot with an open Home Chat is not changed until the hard limit', async () => {
  const c = computer()
  c.world.used = { claude: 10, codex: 10 }
  await c.turnOn('Alpha')
  c.world.chats = [{ id: 'h', home: true }]
  const count = c.sets().length
  const agent = c.world.bots[0].agent as 'claude' | 'codex'
  c.world.used = { claude: 10, codex: 10, [agent]: 85 }
  await c.later()
  assert.equal(c.sets().length, count)
  assert.match(c.state().b1.note, /stays until you choose on Status/)
  c.world.used = { claude: 10, codex: 10, [agent]: 99 }
  await c.later()
  assert.equal(c.sets().length, count + 1)
  c.done()
})

test('a bot that 0.21.4 stopped following is followed again', async () => {
  const c = computer()
  c.world.used = { claude: 10, codex: 10 }
  await c.turnOn('Alpha')
  const file = join(c.root, 'follow.json')
  const saved = json(file)
  saved.bots.b1.stopped = { at: START, agent: 'codex' }
  writeFileSync(file, JSON.stringify(saved))
  c.world.bots[0].agent = 'codex'
  c.world.used = { claude: 10, codex: 100 }
  await c.later()
  assert.equal(c.state().b1.stopped, undefined)
  assert.equal(c.world.bots[0].agent, 'claude')
  c.done()
})

test('a private bot is never offered it, passed on or written, and marking one private turns it off', async () => {
  const c = computer({ settings: { privateBots: ['Quill'] } })
  assert.deepEqual(await c.follower.view('Quill'), { offered: false })
  await assert.rejects(c.follower.planOn('Quill', 'normal'))
  assert.match((await c.follower.view('Janitor') as any).message, /Janitor/)
  await assert.rejects(c.follower.planOn('Janitor', 'normal'))

  await c.turnOn('Alpha')
  writeFileSync(c.settingsFile, JSON.stringify({ privateBots: ['Quill', 'Alpha'] }))
  const count = c.sets().length
  c.world.used = { claude: 100, codex: 10 }
  await c.later(7 * H)
  assert.deepEqual(c.state(), {})
  assert.equal(c.sets().length, count)
  assert.ok(c.sets().every((a) => !a.includes('Quill')))

  // A private name that matches no bot could be any of them.
  writeFileSync(c.settingsFile, JSON.stringify({ privateBots: ['Ghost'] }))
  await assert.rejects(c.follower.planOn('Beta', 'normal'))
  assert.equal(c.sets().length, count)
  c.done()
})

test('in the plugin: a click turns it on, a change by hand or Private turns it off', async () => {
  const c = computer()
  const host = mockHost()
  const worker = await mountWorker({ default: createActivate({ home: c.home, defaults: c.own, run: c.run, now: () => c.world.now, read: async () => ({ items: [], finished: [], usage: [] }), agents: async () => ({ agentsByWorkspace: new Map(), workspaces: [] }), timers: { setTimer: () => 0, clearTimer() {} } }) }, { host })
  const ask = (name: string, input: any) => worker.request(name, input) as Promise<any>
  const apply = async (input: any) => {
    const plan = await ask('action.plan', input)
    assert.equal(plan.ok, true, plan.message)
    return { plan, done: await ask('action.apply', { token: plan.token }) }
  }
  const on = await apply({ kind: 'follow.on', bot: 'Alpha', type: 'complex' })
  assert.match(on.plan.summary.join('\n'), /A new provider reaches only the Home Chat and new chats/)
  assert.match(on.plan.summary.join('\n'), /Now: change to codex/)
  assert.match(on.done.message, /Switch model by usage is on\. Changed to codex/)
  const view = await ask('bot.follow', { bot: 'Alpha' })
  assert.deepEqual([view.on, view.before, view.beforeModels], [true, 'claude', [{ id: 'claude-sonnet-5-6', efforts: ['medium'] }]])

  // Off, putting back the agent it had with a model the owner names.
  const back = await apply({ kind: 'follow.off', bot: 'Alpha', restore: 'claude-sonnet-5-6', effort: 'medium' })
  assert.match(back.plan.summary.join('\n'), /turned off/)
  assert.deepEqual(c.sets().at(-1), ['bot', 'set', '--bot', 'Alpha', '--agent', 'claude', '--model', 'claude-sonnet-5-6', '--effort', 'medium', '--json'])
  assert.deepEqual(c.state(), {})

  // The model form on the bot page.
  await apply({ kind: 'follow.on', bot: 'Alpha', type: 'complex' })
  await apply({ kind: 'bot.default', bot: 'Alpha', agent: 'codex', model: 'gpt-6.2-sol' })
  assert.deepEqual(c.state(), {})

  await apply({ kind: 'follow.on', bot: 'Alpha', type: 'complex' })
  await apply({ kind: 'follow.on', bot: 'Beta', type: 'normal' })
  await apply({ kind: 'setting', key: 'privateBots', id: 'Alpha', value: true })
  assert.deepEqual(Object.keys(c.state()), ['b2'])
  await apply({ kind: 'follow.offAll' })
  assert.deepEqual(c.state(), {})
  await worker.deactivate()
  c.done()
})
