import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import { askNotify, questionsOf } from './asknotify.mjs'
import { BUNDLED, createDefaults } from './defaults.mjs'

// All bots, items and words here are invented. Orca is a stand-in: nothing is signed in or sent.
const BOTS = [
  { id: 'bot-ada', name: 'Ada', slug: 'ada' },
  { id: 'bot-co', name: 'Coordinator', slug: 'coordinator' },
  { id: 'bot-eve', name: 'Eve', slug: 'eve-folder' }
]
const ask = (eventId = 'e10', questions = ['Invented secret question one?'], botId = 'bot-ada') => ({
  eventId,
  asked: { actor: { kind: 'bot', botId, chatId: 'c' }, at: 1 },
  text: 'Invented secret context.',
  decisions: questions.map((question) => ({ question, replies: [] }))
})
const itemWith = (more: object = {}) => ({ uid: 'uid-7', number: 7, title: 'Invented secret title', status: 'needs_you', owner: { botId: 'bot-ada' }, assignee: { kind: 'bot', botId: 'bot-ada' }, question: ask(), ...more })

function world(t: any, { bots = BOTS as any[], settings = null as string | null, item = itemWith() as any } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'bk-ask-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  for (const b of bots) {
    if (b.remote) continue
    mkdirSync(join(home, '.orca', 'bots', b.slug), { recursive: true })
    writeFileSync(join(home, '.orca', 'bots', b.slug, 'bot.json'), JSON.stringify({ id: b.id, name: b.name }))
  }
  mkdirSync(join(home, '.orca', 'boatyard'), { recursive: true })
  if (settings !== null) writeFileSync(join(home, '.orca', 'boatyard', 'settings.json'), settings)
  const w = {
    home,
    item,
    sent: [] as string[][],
    reads: 0,
    onRead: (_n: number) => {},
    fail: null as null | object,
    exec: async (program: string, args: string[]) => {
      assert.equal(program, 'orca')
      assert.equal(args.at(-1), '--json')
      const k = args.join(' ')
      if (k === 'bot list --json') return JSON.stringify({ ok: true, result: { bots: bots.map(({ id, name, paused }) => ({ id, name, paused: paused === true })) } })
      if (k === 'bot item show 7 --json') {
        w.onRead((w.reads += 1))
        return JSON.stringify({ ok: true, result: { item: w.item, events: [] } })
      }
      assert.equal(`${args[0]} ${args[1]}`, 'orchestration send')
      w.sent.push(args)
      if (w.fail) throw Object.assign(new Error('failed'), w.fail)
      return JSON.stringify({ ok: true, result: {} })
    },
    send: (self = 'Ada', host = 'host-a') => askNotify(['send', '--item', '7', '--self', self], { home, host, exec: w.exec }) as Promise<any>,
    check: (eventId: string, question: string, self = 'Coordinator') => askNotify(['check', '--item', '7', '--ask', eventId, '--question', question, '--self', self], { home, host: 'host-a', exec: w.exec }) as Promise<any>,
    records: () => {
      const dir = join(home, '.orca', 'boatyard', 'asks')
      return existsSync(dir) ? readdirSync(dir).map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8'))) : []
    }
  }
  return w
}
const flag = (args: string[], name: string) => args[args.indexOf(name) + 1]

test('a new question sends Coordinator one message holding references only, once', async (t) => {
  const w = world(t)
  assert.deepEqual(await w.send(), { sent: 1, alreadySent: 0, unconfirmed: 0 })
  const [args] = w.sent
  assert.equal(flag(args, '--to'), 'bot:bot-co')
  assert.equal(flag(args, '--type'), 'question')
  assert.equal(flag(args, '--chat'), 'new')
  const [id] = questionsOf(w.item.question)
  assert.ok(flag(args, '--body').includes(`item 7 (uid-7), ask e10, question ${id}.`))
  assert.ok(!args.join(' ').includes('secret') && !args.join(' ').includes('Ada'), 'no title, question or name')
  assert.deepEqual(await w.send(), { sent: 0, alreadySent: 1, unconfirmed: 0 })
  assert.equal(w.sent.length, 1)
  assert.deepEqual(w.records().map((r) => [r.item, r.ask, r.question, r.state]), [['uid-7', 'e10', id, 'sent']])
})

test('each distinct question of an ask has its own message, and a replacement ask sends again', async (t) => {
  const w = world(t, { item: itemWith({ question: ask('e10', ['First invented?', 'Second invented?', 'First invented?']) }) })
  assert.equal((await w.send()).sent, 2)
  assert.equal(new Set(w.sent.map((a) => flag(a, '--body'))).size, 2)
  assert.equal((await w.send()).sent, 0)
  // The same words asked again are a new question.
  w.item = itemWith({ question: ask('e11', ['First invented?']) })
  assert.equal((await w.send()).sent, 1)
  assert.ok(flag(w.sent[2], '--body').includes('ask e11'))
  // Another computer's item with the same numbers is not the same question.
  assert.equal((await w.send('Ada', 'host-b')).sent, 1)
})

test('a send that may have arrived is never repeated', async (t) => {
  for (const failure of [{ status: 1 }, { status: null }, {}]) {
    const w = world(t)
    w.fail = failure
    assert.deepEqual(await w.send(), { sent: 0, alreadySent: 0, unconfirmed: 1 })
    w.fail = null
    assert.deepEqual(await w.send(), { sent: 0, alreadySent: 0, unconfirmed: 1 })
    assert.equal(w.sent.length, 1)
    assert.equal(w.records()[0].state, 'sending')
  }
})

test('a command line that never started sends nothing and can be tried again', async (t) => {
  const w = world(t)
  w.fail = { status: 'ENOENT' }
  await assert.rejects(w.send(), /Nothing was sent/)
  assert.deepEqual(w.records(), [])
  w.fail = null
  assert.equal((await w.send()).sent, 1)
})

test('a question answered or replaced just before the send is not sent', async (t) => {
  for (const after of [itemWith({ status: 'in_progress', question: null }), itemWith({ question: ask('e12') })]) {
    const w = world(t)
    w.onRead = (n) => {
      if (n === 2) w.item = after
    }
    assert.equal((await w.send()).skipped, 'the question was replaced or answered')
    assert.equal(w.sent.length, 0)
    assert.deepEqual(w.records(), [])
  }
})

test('nothing is sent without an open question from the bot that runs it', async (t) => {
  for (const item of [itemWith({ status: 'waiting' }), itemWith({ question: null }), itemWith({ question: { text: 'No ask event' } })]) {
    const w = world(t, { item })
    assert.equal((await w.send()).skipped, 'the item has no open question')
    assert.equal(w.sent.length, 0)
  }
  const w = world(t)
  assert.equal((await w.send('Eve')).skipped, 'another bot asked it')
  await assert.rejects(w.send('Nobody'), /No single bot/)
  assert.equal(w.sent.length, 0)
})

test('Coordinator never tells itself', async (t) => {
  const w = world(t, { item: itemWith({ owner: { botId: 'bot-co' }, assignee: null, question: ask('e10', ['Invented?'], 'bot-co') }) })
  assert.equal((await w.send('Coordinator')).skipped, 'Coordinator asked it')
  assert.equal(w.sent.length, 0)
})

test('private bots and their items are left alone, by name, folder or id', async (t) => {
  const hide = (name: string) => JSON.stringify({ privateBots: [name] })
  for (const name of ['ada', 'bot-ada']) {
    const w = world(t, { settings: hide(name) })
    assert.equal((await w.send()).skipped, 'the item or its bot is private')
    assert.equal(w.sent.length, 0)
  }
  for (const item of [itemWith({ owner: { botId: 'bot-eve' } }), itemWith({ assignee: { kind: 'bot', botId: 'bot-eve' } })]) {
    const w = world(t, { settings: hide('eve-folder'), item })
    assert.equal((await w.send()).skipped, 'the item or its bot is private')
    assert.equal(w.sent.length, 0)
  }
  const hidden = world(t, { settings: hide('Coordinator') })
  assert.equal((await hidden.send()).skipped, 'there is no Coordinator to tell')
  for (const settings of ['{', hide('Unmatched')]) {
    const w = world(t, { settings })
    await assert.rejects(w.send(), /Nothing was sent/)
    assert.equal(w.sent.length, 0)
  }
})

test('without one eligible Coordinator on this computer nothing is sent or recorded', async (t) => {
  const [ada, co] = BOTS
  for (const bots of [[ada], [ada, { ...co, paused: true }], [ada, { ...co, remote: true }], [ada, co, { id: 'bot-co2', name: 'coordinator', slug: 'other' }]]) {
    const w = world(t, { bots })
    assert.equal((await w.send()).skipped, 'there is no Coordinator to tell')
    assert.equal(w.sent.length, 0)
    assert.deepEqual(w.records(), [])
  }
})

test('Coordinator is told whether the question it was sent is still open', async (t) => {
  const w = world(t)
  const [id] = questionsOf(w.item.question)
  assert.deepEqual(await w.check('e10', id), { open: true, item: 7, askedBy: 'Ada' })
  assert.equal((await w.check('e10', id, 'Ada')).reason, 'only Coordinator acts on these messages')
  assert.equal((await w.check('e10', 'other')).reason, 'the question was replaced or answered')
  w.item = itemWith({ question: ask('e11') })
  assert.equal((await w.check('e10', id)).reason, 'the question was replaced or answered')
  w.item = itemWith({ status: 'in_progress', question: null })
  assert.equal((await w.check('e10', id)).open, false)
  assert.equal(w.sent.length, 0)
  const hidden = world(t, { settings: JSON.stringify({ privateBots: ['Ada'] }) })
  assert.equal((await hidden.check('e10', id)).open, false)
})

test('stock and customised installs get the rule once, and settings.json is not changed', async (t) => {
  const rule = JSON.parse(readFileSync(join(BUNDLED, 'defaults.json'), 'utf8')).rules.find((r: any) => r.id === 'tellCoordinator')
  assert.ok(rule.text.length <= 400 && !rule.coding && !rule.skill)
  const custom = JSON.stringify({ rules: { needsYou: 'My invented asking rule.' }, ownRules: ['My invented own rule.'] })
  for (const settings of [null, custom]) {
    const w = world(t, { settings })
    const d = createDefaults({ home: w.home, execPath: process.execPath, probe: async () => true })
    await d.publish()
    await d.publish()
    const rules = readFileSync(join(d.paths.live, 'rules.md'), 'utf8')
    assert.equal(rules.split(`- ${rule.text}`).length, 2)
    if (settings === null) assert.ok(!existsSync(d.paths.settingsFile))
    else {
      assert.equal(readFileSync(d.paths.settingsFile, 'utf8'), settings)
      assert.ok(rules.includes('My invented asking rule.') && rules.includes('My invented own rule.'))
    }
    const guide = readFileSync(join(d.paths.live, 'asks.md'), 'utf8')
    for (const words of ['send --item <number> --self', 'check --item <number> --ask <ask id>', 'tell-coordinator']) assert.ok(guide.includes(words), words)
    // The published copy loads with everything it imports, and does nothing when asked nothing.
    assert.throws(
      () => execFileSync(process.execPath, [join(d.paths.live, 'janitor', 'board', 'asknotify.mjs')], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: 'pipe' }),
      (e: any) => e.status === 2 && String(e.stderr).includes('Use: send')
    )
  }
})
