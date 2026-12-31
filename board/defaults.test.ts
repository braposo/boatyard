import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { mockHost, mountWorker } from 'orca/testing'
import { createActivate } from '../worker.mjs'
import { BUNDLED, RULE_MAX, createDefaults } from './defaults.mjs'
import { createStore } from './skillstore.mjs'
import { buildCreate, PROOF_LINE, RULES_LINE } from './offer.mjs'

// All names and data here are invented.
const temp = () => mkdtempSync(join(tmpdir(), 'bd-'))
const readText = (p: string) => readFileSync(p, 'utf8')
const tree = (dir: string): string => readdirSync(dir).map((n) => (statSync(join(dir, n)).isDirectory() ? tree(join(dir, n)) : readText(join(dir, n)))).join('\n')
const upkeep = 'Own follow-up for Planned and Waiting items assigned to you or under your coordination. Name the next action, who can take it and what unblocks it. Update or close items when dependencies clear. Tell bots waiting on work you finish, merge or release. Close your finished or duplicate items without asking and say where work carries on. The bot doing it keeps the one item. The sender keeps a wake-up.'
const itemFollowUp = 'Start authorized work or set a follow-up tied to a dependency or date. For an explicit owner hold, record what restarts it. If work goes quiet, check the run and provider usage. Resume or reroute to an available approved model with the required access. Verify pickup and follow through. Keep independent work moving. Put any exact owner decision, approval or access needed on a Needs you item.'

test('publishing writes the live files; nothing is stored until you change something', async () => {
  const home = temp()
  const d = createDefaults({ home, execPath: '/opt/Orca app/orca', probe: async () => true })
  await d.publish()
  const live = d.paths.live
  for (const f of ['defaults.json', 'pick.mjs', 'pick', 'rules.md', 'shipwright.md', 'checkup.md']) assert.ok(existsSync(join(live, f)), f)
  const rules = readText(join(live, 'rules.md'))
  assert.match(rules, /Ask the owner before merging/)
  const everyBot = rules.split('## Every bot')[1].split('\n## ')[0]
  const needsYouRule = 'Anything needed from the owner, however small, goes on a Needs you item with a clear action and answer to pick (e.g. Done): question, blocker, approval (merge, deploy, release, update, spend, send outside, add access), manual step. Comments/chat don’t alert. Set Needs you again each step. Reuse a fitting item (reopen closed: --status in-progress) or add one. Never close one with its question open.'
  const nextStepRule = 'Before closing an item whose result is not in use yet, such as recorded, drafted or built but not live, put the next step on a Needs you item, or write on the item that nothing more is planned.'
  const pushPreviewRule = "When you update a preview, push the branch and open or update a pull request. Never merge without the owner's yes. Keep private material out."
  const chatsRule = 'Keep your Home Chat for questions, routing and status. Give each new piece of work its own short chat with one deliverable (send it to yourself with --chat new). Hand it a short summary of what it needs instead of carrying on in a long chat. Fixes to the same deliverable stay with it. Stay quiet when there is nothing to report.'
  const contextRule = "Context isn't a task. Do what was asked. If you're not sure something is part of it, leave it out and say so."
  const roleRule = 'Stick to your role. If part of a request belongs to another role, do your part and pass the rest back.'
  const confirmedWordingRule = 'Confirmed wording travels with the work. When the owner confirms or corrects how a bot understood a request, pass that wording to the bot doing the work, even if it has already started.'
  const removalsRule = 'Report removals first. Start a result by saying anything removed or changed beyond what was asked.'
  assert.ok(everyBot.includes(`\n- ${needsYouRule}\n`), 'needsYou rule in Every bot')
  assert.ok(everyBot.includes(`\n- ${nextStepRule}\n`), 'nextStep rule in Every bot')
  assert.ok(everyBot.includes(`\n- ${upkeep}\n- ${itemFollowUp}\n`), 'item follow-up rules in Every bot')
  assert.ok(everyBot.includes(`\n- ${pushPreviewRule}\n`), 'pushPreview rule in Every bot')
  assert.ok(everyBot.includes(`\n- ${chatsRule}\n`), 'chats rule in Every bot')
  assert.ok(everyBot.includes(`\n- ${contextRule}\n`), 'context rule in Every bot')
  assert.ok(everyBot.includes(`\n- ${roleRule}\n`), 'role rule in Every bot')
  assert.ok(everyBot.includes(`\n- ${confirmedWordingRule}\n`), 'confirmedWording rule in Every bot')
  assert.ok(everyBot.includes(`\n- ${removalsRule}\n`), 'removals rule in Every bot')
  assert.doesNotMatch(everyBot, /\*\*/)
  assert.match(readText(join(live, 'pick')), /ELECTRON_RUN_AS_NODE=1 exec '\/opt\/Orca app\/orca'/)
  assert.ok(!existsSync(d.paths.settingsFile))
  const view: any = await d.view()
  assert.ok(view.rules.every((r: any) => !r.changed))
  assert.equal(view.rules.find((r: any) => r.id === 'needsYou')?.text, needsYouRule)
  assert.equal(view.rules.find((r: any) => r.id === 'nextStep')?.text, nextStepRule)
  assert.equal(view.rules.find((r: any) => r.id === 'pushPreview')?.text, pushPreviewRule)
  assert.equal(view.rules.find((r: any) => r.id === 'chats')?.text, chatsRule)
  assert.equal(view.rules.find((r: any) => r.id === 'context')?.text, contextRule)
  assert.equal(view.rules.find((r: any) => r.id === 'role')?.text, roleRule)
  assert.equal(view.rules.find((r: any) => r.id === 'confirmedWording')?.text, confirmedWordingRule)
  assert.equal(view.rules.find((r: any) => r.id === 'removals')?.text, removalsRule)
  rmSync(home, { recursive: true, force: true })
})

test('an upgrade publishes the follow-up rules and offers the new upkeep wording if customised', async (t) => {
  const root = temp()
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const shipped = join(root, 'previous')
  cpSync(BUNDLED, shipped, { recursive: true })
  const defaultsPath = join(shipped, 'defaults.json')
  const old = JSON.parse(readText(defaultsPath))
  const previousUpkeep = 'Keep your items current without being asked. When what an item waits for is finished, update or close it then. When you finish, merge or release something, tell the bot whose item waits on it. Close your own finished or duplicate items without asking, and say where any remaining work carries on. Handed-off work has one item, on the bot doing it: the sender keeps a wake-up, not a second item.'
  old.rules.find((rule: any) => rule.id === 'upkeep').text = previousUpkeep
  old.rules = old.rules.filter((rule: any) => rule.id !== 'itemFollowUp')
  writeFileSync(defaultsPath, JSON.stringify(old))

  for (const customised of [false, true]) {
    await t.test(customised ? 'customised upkeep' : 'shipped upkeep', async () => {
      const home = join(root, customised ? 'customised' : 'shipped')
      const before = createDefaults({ home, bundled: shipped })
      await before.publish()
      const rulesFile = join(before.paths.live, 'rules.md')
      assert.ok(readText(rulesFile).includes(`\n- ${previousUpkeep}\n`))
      assert.ok(!readText(rulesFile).includes(itemFollowUp))

      const mine = 'My own item upkeep rule.'
      if (customised) await (await before.plan({ key: 'rule', id: 'upkeep', value: mine })).exec()
      const settings = customised ? readText(before.paths.settingsFile) : null
      assert.deepEqual(await before.newWording(), [])

      const after = createDefaults({ home })
      await after.publish()
      const everyBot = readText(rulesFile).split('## Every bot')[1].split('\n## ')[0]
      assert.ok(everyBot.includes(`\n- ${customised ? mine : upkeep}\n- ${itemFollowUp}\n`))
      assert.ok(!everyBot.includes(previousUpkeep))
      assert.deepEqual(await after.newWording(), customised ? [{ id: 'upkeep', shipped: upkeep, moved: true }] : [])
      if (customised) {
        assert.ok(!everyBot.includes(upkeep))
        assert.equal(readText(after.paths.settingsFile), settings)
      } else {
        assert.ok(!existsSync(after.paths.settingsFile))
      }
    })
  }
})

test('a changed default survives a plugin update, and an unchanged one takes the new value', async () => {
  const home = temp()
  const shipped = temp()
  cpSync(BUNDLED, shipped, { recursive: true, filter: (p) => !/[\\/]bundled[\\/]skills($|[\\/])/.test(p) })
  const defaultsPath = join(shipped, 'defaults.json')
  const updated = readText(defaultsPath)
  const old = JSON.parse(updated)
  old.rules.find((r: any) => r.id === 'sync').text = 'Tidy the project index when it is over the limit.'
  writeFileSync(defaultsPath, JSON.stringify(old))
  const before = createDefaults({ home, bundled: shipped })
  await before.publish()
  assert.match(readText(join(before.paths.live, 'rules.md')), /Tidy the project index when it is over the limit/)
  await (await before.plan({ key: 'rule', id: 'chats', value: 'My own chat rule.' })).exec()
  await (await before.plan({ key: 'rule', id: 'memory', value: 'My own memory rule.' })).exec()
  await (await before.plan({ key: 'route', id: 'small', value: ['claude:haiku'] })).exec()
  const settings = readText(before.paths.settingsFile)
  const { ruleSeen, ...stored } = JSON.parse(settings)
  assert.deepEqual(Object.keys(ruleSeen).sort(), ['chats', 'memory'])
  assert.deepEqual(stored, { rules: { chats: 'My own chat rule.', memory: 'My own memory rule.' }, routes: { small: ['claude:haiku'] } })

  // The update: new text for two rules and two orders.
  const next = JSON.parse(updated)
  for (const r of next.rules) if (r.id === 'chats' || r.id === 'ask') r.text = `Improved ${r.id}.`
  next.routes.small = ['codex:luna']
  next.routes.normal = ['claude:sonnet']
  writeFileSync(join(shipped, 'defaults.json'), JSON.stringify(next))

  const after = createDefaults({ home, bundled: shipped })
  await after.publish()
  const view: any = await after.view()
  const rule = (id: string) => view.rules.find((r: any) => r.id === id)
  assert.equal(rule('chats').text, 'My own chat rule.')
  assert.equal(rule('chats').changed, true)
  assert.equal(rule('ask').text, 'Improved ask.')
  const route = (t: string) => view.routes.find((r: any) => r.type === t)
  assert.deepEqual(route('small').list, ['claude:haiku'])
  assert.deepEqual(route('normal').list, ['claude:sonnet'])
  // An existing bot reads this file, so it has the new rule and keeps yours.
  const rules = readText(join(after.paths.live, 'rules.md'))
  assert.ok(rules.includes('Improved ask.') && rules.includes('My own chat rule.') && !rules.includes('Improved chats.'))
  assert.match(rules, /My own memory rule/)
  assert.match(rules, /personal memory only.*7 or more days ago or is missing.*Project size never triggers a close sync/)
  assert.doesNotMatch(rules, /Tidy the project index when it is over the limit/)
  assert.equal(readText(after.paths.settingsFile), settings)
  // Put back: the change is forgotten and the shipped value returns.
  await (await after.plan({ key: 'rule', id: 'chats', value: null })).exec()
  assert.equal((await after.view()).rules.find((r: any) => r.id === 'chats').text, 'Improved chats.')
  assert.ok(!('chats' in (JSON.parse(readText(after.paths.settingsFile)).rules ?? {})))
  rmSync(home, { recursive: true, force: true })
  rmSync(shipped, { recursive: true, force: true })
})

test('customised rules from an earlier version survive adding the two new default rules', async () => {
  const home = temp()
  const shipped = temp()
  cpSync(BUNDLED, shipped, { recursive: true, filter: (p) => !/[\\/]bundled[\\/]skills($|[\\/])/.test(p) })
  const oldShipped = JSON.parse(readText(join(shipped, 'defaults.json')))
  oldShipped.rules = oldShipped.rules.filter((r: any) => r.id !== 'context' && r.id !== 'role')
  writeFileSync(join(shipped, 'defaults.json'), JSON.stringify(oldShipped))

  const before = createDefaults({ home, bundled: shipped })
  await before.publish()
  await (await before.plan({ key: 'rule', id: 'chats', value: 'My custom chat rule.' })).exec()

  cpSync(join(BUNDLED, 'defaults.json'), join(shipped, 'defaults.json'))
  const after = createDefaults({ home, bundled: shipped })
  await after.publish()
  const view: any = await after.view()
  const rule = (id: string) => view.rules.find((r: any) => r.id === id)
  assert.equal(rule('chats').text, 'My custom chat rule.')
  assert.equal(rule('chats').changed, true)
  assert.equal(rule('context').text, "Context isn't a task. Do what was asked. If you're not sure something is part of it, leave it out and say so.")
  assert.equal(rule('context').changed, false)
  assert.equal(rule('role').text, 'Stick to your role. If part of a request belongs to another role, do your part and pass the rest back.')
  assert.equal(rule('role').changed, false)

  const rules = readText(join(after.paths.live, 'rules.md'))
  assert.ok(rules.includes('My custom chat rule.'))
  assert.ok(rules.includes("- Context isn't a task. Do what was asked. If you're not sure something is part of it, leave it out and say so."))
  assert.ok(rules.includes('- Stick to your role. If part of a request belongs to another role, do your part and pass the rest back.'))
  rmSync(home, { recursive: true, force: true })
  rmSync(shipped, { recursive: true, force: true })
})

test('customised rules from an earlier version receive the new needsYou rule on update', async () => {
  const home = temp()
  const shipped = temp()
  cpSync(BUNDLED, shipped, { recursive: true, filter: (p) => !/[\\/]bundled[\\/]skills($|[\\/])/.test(p) })
  const oldShipped = JSON.parse(readText(join(shipped, 'defaults.json')))
  oldShipped.rules = oldShipped.rules.filter((r: any) => r.id !== 'needsYou')
  writeFileSync(join(shipped, 'defaults.json'), JSON.stringify(oldShipped))

  const before = createDefaults({ home, bundled: shipped })
  await before.publish()
  await (await before.plan({ key: 'rule', id: 'ask', value: 'My custom ask rule.' })).exec()
  await (await before.plan({ key: 'rule', id: 'small', value: 'My custom small rule.' })).exec()

  cpSync(join(BUNDLED, 'defaults.json'), join(shipped, 'defaults.json'))
  const after = createDefaults({ home, bundled: shipped })
  await after.publish()
  const view: any = await after.view()
  const rule = (id: string) => view.rules.find((r: any) => r.id === id)
  const expected = JSON.parse(readText(join(BUNDLED, 'defaults.json'))).rules.find((r: any) => r.id === 'needsYou').text
  assert.equal(rule('ask').text, 'My custom ask rule.')
  assert.equal(rule('small').text, 'My custom small rule.')
  assert.equal(rule('needsYou').text, expected)
  assert.equal(rule('needsYou').changed, false)

  const rules = readText(join(after.paths.live, 'rules.md'))
  assert.ok(rules.includes('My custom ask rule.'))
  assert.ok(rules.includes('My custom small rule.'))
  assert.ok(rules.includes(`\n- ${expected}\n`))
  rmSync(home, { recursive: true, force: true })
  rmSync(shipped, { recursive: true, force: true })
})

test('customised rules from an earlier version receive confirmedWording and removals on update', async () => {
  const home = temp()
  const shipped = temp()
  cpSync(BUNDLED, shipped, { recursive: true, filter: (p) => !/[\\/]bundled[\\/]skills($|[\\/])/.test(p) })
  const oldShipped = JSON.parse(readText(join(shipped, 'defaults.json')))
  oldShipped.rules = oldShipped.rules.filter((r: any) => r.id !== 'confirmedWording' && r.id !== 'removals')
  writeFileSync(join(shipped, 'defaults.json'), JSON.stringify(oldShipped))

  const before = createDefaults({ home, bundled: shipped })
  await before.publish()
  await (await before.plan({ key: 'rule', id: 'chats', value: 'My custom chat rule.' })).exec()

  cpSync(join(BUNDLED, 'defaults.json'), join(shipped, 'defaults.json'))
  const after = createDefaults({ home, bundled: shipped })
  await after.publish()
  const view: any = await after.view()
  const rule = (id: string) => view.rules.find((r: any) => r.id === id)
  const expectedConfirmed = 'Confirmed wording travels with the work. When the owner confirms or corrects how a bot understood a request, pass that wording to the bot doing the work, even if it has already started.'
  const expectedRemovals = 'Report removals first. Start a result by saying anything removed or changed beyond what was asked.'
  assert.equal(rule('chats').text, 'My custom chat rule.')
  assert.equal(rule('chats').changed, true)
  assert.equal(rule('confirmedWording').text, expectedConfirmed)
  assert.equal(rule('confirmedWording').changed, false)
  assert.equal(rule('removals').text, expectedRemovals)
  assert.equal(rule('removals').changed, false)

  const everyBot = readText(join(after.paths.live, 'rules.md')).split('## Every bot')[1].split('\n## ')[0]
  assert.ok(everyBot.includes('My custom chat rule.'))
  assert.ok(everyBot.includes(`\n- ${expectedConfirmed}\n`))
  assert.ok(everyBot.includes(`\n- ${expectedRemovals}\n`))
  rmSync(home, { recursive: true, force: true })
  rmSync(shipped, { recursive: true, force: true })
})

test('customised rules from an earlier version receive nextStep on update', async () => {
  const home = temp()
  const shipped = temp()
  cpSync(BUNDLED, shipped, { recursive: true, filter: (p) => !/[\\/]bundled[\\/]skills($|[\\/])/.test(p) })
  const oldShipped = JSON.parse(readText(join(shipped, 'defaults.json')))
  oldShipped.rules = oldShipped.rules.filter((r: any) => r.id !== 'nextStep')
  writeFileSync(join(shipped, 'defaults.json'), JSON.stringify(oldShipped))

  const before = createDefaults({ home, bundled: shipped })
  await before.publish()
  await (await before.plan({ key: 'rule', id: 'chats', value: 'My custom chat rule.' })).exec()

  cpSync(join(BUNDLED, 'defaults.json'), join(shipped, 'defaults.json'))
  const after = createDefaults({ home, bundled: shipped })
  await after.publish()
  const view: any = await after.view()
  const rule = (id: string) => view.rules.find((r: any) => r.id === id)
  const expectedNextStep = 'Before closing an item whose result is not in use yet, such as recorded, drafted or built but not live, put the next step on a Needs you item, or write on the item that nothing more is planned.'
  assert.equal(rule('chats').text, 'My custom chat rule.')
  assert.equal(rule('chats').changed, true)
  assert.equal(rule('nextStep').text, expectedNextStep)
  assert.equal(rule('nextStep').changed, false)

  const everyBot = readText(join(after.paths.live, 'rules.md')).split('## Every bot')[1].split('\n## ')[0]
  assert.ok(everyBot.includes('My custom chat rule.'))
  assert.ok(everyBot.includes(`\n- ${expectedNextStep}\n`))
  rmSync(home, { recursive: true, force: true })
  rmSync(shipped, { recursive: true, force: true })
})

test('customised rules from an earlier version receive pushPreview on update', async () => {
  const home = temp()
  const shipped = temp()
  cpSync(BUNDLED, shipped, { recursive: true, filter: (p) => !/[\\/]bundled[\\/]skills($|[\\/])/.test(p) })
  const oldShipped = JSON.parse(readText(join(shipped, 'defaults.json')))
  oldShipped.rules = oldShipped.rules.filter((r: any) => r.id !== 'pushPreview')
  writeFileSync(join(shipped, 'defaults.json'), JSON.stringify(oldShipped))

  const before = createDefaults({ home, bundled: shipped })
  await before.publish()
  await (await before.plan({ key: 'rule', id: 'chats', value: 'My custom chat rule.' })).exec()

  cpSync(join(BUNDLED, 'defaults.json'), join(shipped, 'defaults.json'))
  const after = createDefaults({ home, bundled: shipped })
  await after.publish()
  const view: any = await after.view()
  const rule = (id: string) => view.rules.find((r: any) => r.id === id)
  const expectedPushPreview = "When you update a preview, push the branch and open or update a pull request. Never merge without the owner's yes. Keep private material out."
  assert.equal(rule('chats').text, 'My custom chat rule.')
  assert.equal(rule('chats').changed, true)
  assert.equal(rule('pushPreview').text, expectedPushPreview)
  assert.equal(rule('pushPreview').changed, false)

  const everyBot = readText(join(after.paths.live, 'rules.md')).split('## Every bot')[1].split('\n## ')[0]
  assert.ok(everyBot.includes('My custom chat rule.'))
  assert.ok(everyBot.includes(`\n- ${expectedPushPreview}\n`))
  rmSync(home, { recursive: true, force: true })
  rmSync(shipped, { recursive: true, force: true })
})

test('every bundled rule fits RULE_MAX and the chats default can be saved as shown, edited, turned off and reset', async () => {
  const shipped = JSON.parse(readText(join(BUNDLED, 'defaults.json')))
  for (const r of shipped.rules) {
    assert.ok(r.text.length <= RULE_MAX, `${r.id} (${r.text.length}) exceeds RULE_MAX (${RULE_MAX})`)
    assert.ok(!/[\u0000-\u001f]/.test(r.text), `${r.id} has control characters`)
  }
  const home = temp()
  const d = createDefaults({ home })
  await d.publish()
  const chats = shipped.rules.find((r: any) => r.id === 'chats').text
  await (await d.plan({ key: 'waitMinutes', value: 15 })).exec()
  assert.equal(await (await d.plan({ key: 'rule', id: 'chats', value: chats })).exec(), 'Saved.')
  assert.deepEqual(JSON.parse(readText(d.paths.settingsFile)), { waitMinutes: 15 })
  const edited = `${chats} Plus one note.`
  assert.ok(edited.length > 300 && edited.length <= RULE_MAX)
  await (await d.plan({ key: 'rule', id: 'chats', value: edited })).exec()
  assert.ok(readText(join(d.paths.live, 'rules.md')).includes(edited))
  await (await d.plan({ key: 'rule', id: 'chats', value: '' })).exec()
  assert.equal((await d.view()).rules.find((r: any) => r.id === 'chats').text, '')
  assert.equal(await (await d.plan({ key: 'rule', id: 'chats', value: null })).exec(), 'Put back to the default.')
  assert.equal((await d.view()).rules.find((r: any) => r.id === 'chats').text, chats)
  assert.ok(readText(join(d.paths.live, 'rules.md')).includes(chats))
  await assert.rejects(d.plan({ key: 'rule', id: 'chats', value: 'x'.repeat(RULE_MAX + 1) }), (e: any) => typeof e.userMessage === 'string')
  rmSync(home, { recursive: true, force: true })
})

test('bad settings are refused and private bots must be real ones', async () => {
  const home = temp()
  const d = createDefaults({ home })
  for (const bad of [{ key: 'rule', id: 'nope', value: 'x' }, { key: 'route', id: 'small', value: ['not a route'] }, { key: 'waitMinutes', value: -1 }, { key: 'privateBots', id: 'Ghost', value: true }, { key: 'other', value: 1 }]) {
    await assert.rejects(d.plan(bad, ['Alpha']), (e: any) => typeof e.userMessage === 'string')
  }
  await (await d.plan({ key: 'privateBots', id: 'Alpha', value: true }, ['Alpha'])).exec()
  assert.match(readText(join(d.paths.live, 'rules.md')), /Leave these out of any checkup: Alpha/)
  rmSync(home, { recursive: true, force: true })
})

test('a card carries the rules, the proof requirement for code, and a suggestion', () => {
  const form = { name: 'Fixer', purpose: 'Fixes invented bugs.', does: 'Takes one bug.', reports: '', template: '' }
  const plain: any = buildCreate(form, [])
  assert.ok(!plain.command.includes(RULES_LINE))
  const r: any = buildCreate({ ...form, coding: true }, [], { suggestion: { agent: 'claude', model: 'claude-sonnet-5-6', effort: null } })
  const arg = (flag: string) => r.argv[r.argv.indexOf(flag) + 1]
  assert.equal(arg('--does'), `Takes one bug. ${PROOF_LINE}. ${RULES_LINE}`)
  assert.ok(!r.argv.includes('--reports'))
  assert.equal(arg('--agent'), 'claude')
  assert.equal(arg('--model'), 'claude-sonnet-5-6')
  assert.ok(!r.argv.includes('--effort'))
  // A built-in template keeps its own job text: the proof line goes with the reports instead.
  const t: any = buildCreate({ ...form, does: '', template: 'release', coding: true }, ['release'], {})
  assert.ok(!t.argv.includes('--does'))
  assert.equal(t.argv[t.argv.indexOf('--reports') + 1], `Reports to you. ${PROOF_LINE}. ${RULES_LINE}`)
})

test('a bundled skill brings what it reads, hidden, and the library lists only shipped skills', async () => {
  const home = temp()
  const bot = join(home, '.orca', 'bots', 'alpha')
  mkdirSync(join(bot, 'skills'), { recursive: true })
  mkdirSync(join(bot, '.claude'))
  symlinkSync(join(bot, 'skills'), join(bot, '.claude', 'skills'), 'junction')
  writeFileSync(join(bot, 'bot.json'), JSON.stringify({ id: 'id-a' }))
  const store = createStore({ home, listBots: async () => [{ id: 'id-a', name: 'Alpha' }] })
  const library = (await store.readAll()).library
  assert.deepEqual(library.filter((l: any) => l.id.startsWith('bundled:')).map((l: any) => l.name), ['blast-radius', 'create-verification-skill', 'deep-research', 'diagnosing-bugs', 'frontend-design', 'grill-me', 'growth-test', 'home-chat-cleanup', 'last30days', 'launch-plan', 'maintain-verification-skill', 'marketing-brief', 'page-copy', 'poteto-mode', 'review-screen', 'security-check', 'social-posts', 'sync-memory', 'unslop', 'writing-for-agents'])
  const p = await store.plan({ kind: 'skill.add', bot: 'alpha', source: 'bundled:poteto-mode' })
  await p.exec()
  const skills = join(bot, 'skills')
  assert.deepEqual(readdirSync(skills).sort(), ['blast-radius', 'poteto-mode', 'unslop'])
  for (const f of ['SKILL.md', 'worker.md', 'pull-requests.md', 'LICENSE.txt']) assert.ok(existsSync(join(skills, 'poteto-mode', f)), f)
  assert.doesNotMatch(readText(join(skills, 'poteto-mode', 'SKILL.md')), /disable-model-invocation/)
  assert.match(readText(join(skills, 'unslop', 'SKILL.md')), /disable-model-invocation: true/)
  rmSync(home, { recursive: true, force: true })
})

test('every link in the bundled skills leads to a file', () => {
  const root = fileURLToPath(new URL('../bundled/skills', import.meta.url))
  const broken: string[] = []
  const walk = (dir: string) => {
    for (const n of readdirSync(dir)) {
      const p = join(dir, n)
      if (statSync(p).isDirectory()) walk(p)
      else if (n.endsWith('.md')) for (const m of readText(p).matchAll(/\]\((\.{1,2}\/[^)#\s]+)/g)) if (!existsSync(join(dir, m[1]))) broken.push(`${p}: ${m[1]}`)
    }
  }
  walk(root)
  assert.deepEqual(broken, [])
})

test('the plugin publishes when it starts, offers Shipwright, and makes it the handler once it exists', async () => {
  const home = temp()
  const SECRET = 'person@sample.invalid'
  let bots = [{ id: 'id-a', name: 'Alpha' }, { id: 'id-b', name: 'Beta' }]
  const run = async (args: string[]) => {
    const wrap = (result: any) => JSON.stringify({ ok: true, result })
    if (args[0] === 'bot') return JSON.stringify({ ok: true, result: { bots } })
    if (args[0] === 'agent') return wrap([{ agent: 'claude', error: null, models: [{ id: 'claude-sonnet-5-6', isDefault: true, efforts: [] }] }])
    if (args[0] === 'account') return wrap({ claude: { accounts: [{ email: SECRET }] }, rateLimits: { claude: { provider: 'claude', status: 'ok', updatedAt: Date.now(), accountEmail: SECRET } } })
    throw new Error('unused')
  }
  const host = mockHost({})
  const defaults = createDefaults({ home })
  const worker = await mountWorker({ default: createActivate({ home, run, defaults, read: async () => { throw new Error('unused') } }) }, { host })
  const all: any = await worker.request('skills.read')
  assert.equal(all.handler.chosen, null)
  assert.equal(all.shipwright.hasBot, true)
  assert.match(all.shipwright.text, /bot create --offer --name Shipwright/)
  assert.match(all.shipwright.text, /--agent claude --model claude-sonnet-5-6/)
  const built: any = await worker.request('create.build', { name: 'Fixer', purpose: 'Fixes invented bugs.', coding: true })
  assert.ok(built.command.includes(RULES_LINE) && built.command.includes(PROOF_LINE))

  // A bot that only has the name still needs the text, and not a card that would make a second one.
  bots = [...bots, { id: 'id-s', name: 'Shipwright' }]
  const botHome = join(home, '.orca', 'bots', 'shipwright')
  mkdirSync(botHome, { recursive: true })
  writeFileSync(join(botHome, 'bot.json'), JSON.stringify({ id: 'id-s', name: 'Shipwright' }))
  writeFileSync(join(botHome, 'SOUL.md'), 'Describe Shipwright here.')
  const named: any = await worker.request('skills.read')
  assert.equal(named.handler.chosen, 'id-s')
  assert.equal(named.shipwright.made, true)
  assert.match(named.shipwright.text, /^Read ~\/\.orca\/boatyard\/live\/shipwright\.md/)
  // Set up once it names the file: MEMORY.md for a bot made by hand, SOUL.md for one made from a card.
  for (const file of ['MEMORY.md', 'SOUL.md']) {
    writeFileSync(join(botHome, file), 'Read ~/.orca/boatyard/live/shipwright.md before every request.')
    const done: any = await worker.request('skills.read')
    assert.equal(done.shipwright, null, file)
    writeFileSync(join(botHome, file), '')
  }
  writeFileSync(join(botHome, 'SOUL.md'), 'Reads ~/.orca/boatyard/live/shipwright.md and follows it.')
  const later: any = await worker.request('skills.read')
  assert.equal(later.shipwright, null)
  const hand: any = await worker.request('handoff.build', { form: { name: 'Fixer', purpose: 'Fixes invented bugs.' }, skillNames: [] })
  assert.equal(hand.handler, 'Shipwright')
  assert.match(hand.text, /live\/shipwright\.md/)

  const view: any = await worker.request('defaults.read')
  assert.equal(view.ok, true)
  assert.ok(existsSync(join(defaults.paths.live, 'rules.md')))
  const plan: any = await worker.request('action.plan', { kind: 'setting', key: 'waitMinutes', value: 10 })
  assert.ok(!existsSync(defaults.paths.settingsFile))
  const applied: any = await worker.request('action.apply', { token: plan.token })
  assert.equal(applied.ok, true)
  assert.deepEqual(JSON.parse(readText(defaults.paths.settingsFile)), { waitMinutes: 10 })
  for (const text of [JSON.stringify([all, built, later, hand, view, plan, applied]), tree(join(home, '.orca', 'boatyard'))]) assert.ok(!text.includes(SECRET))
  rmSync(home, { recursive: true, force: true })
})

test('every bot gets the handoff rules, and Boatyard\u2019s own handoffs go to a new chat', async () => {
  const home = temp()
  const d = createDefaults({ home, execPath: '/opt/Orca app/orca', probe: async () => true })
  await d.publish()
  const read = (f: string) => readText(join(d.paths.live, f))
  const everyBot = read('rules.md').split('## Every bot')[1].split('\n## ')[0]
  for (const rule of [
    'Never forward a request to an older chat, only to a new one (`--chat new`).',
    'Open your item with a worker or new chat before saying you have the work. Whoever sent it says only \u201csent\u201d until they see it running.',
    'When you send another bot a request, have Orca wake you in 5 minutes. Running or done: do nothing. Never picked up: resend to a new chat without bothering the owner, who hears only if that fails too. Received but not started: ask that bot first, so work is not done twice. How: ~/.orca/boatyard/live/handoffs.md.'
  ]) {
    assert.ok(rule.length <= RULE_MAX, rule)
    assert.ok(everyBot.includes(`\n- ${rule}\n`), rule)
  }
  assert.match(read('handoffs.md'), /--once --by/)
  // Asking a bot that has not started also tells it to, and is checked once more.
  for (const words of ['If not, start it now, or say why you cannot.', 'set one more wake', 'says `asked` and there is still no work, tell the owner']) assert.ok(read('handoffs.md').includes(words), words)
  const sends = [read('coordinator.md'), read('setups.md'), read('handoffs.md')].join('\n').match(/orchestration send --to bot:[^`\n]*--type (handoff|question)[^`\n]*/g) ?? []
  assert.ok(sends.length >= 4)
  // The one question to an older chat asks whether the request there has started.
  for (const send of sends) assert.ok(send.includes('--chat new') || send.includes('--chat <chat id> --type question'), send)
  rmSync(home, { recursive: true, force: true })
})


test('Defaults asks you to sign in only when that is why nothing is available', async () => {
  const home = temp()
  const d = createDefaults({ home })
  const at = Date.now()
  const out = { signedOut: true, updatedAt: 0, windows: [] }
  const none: any = await d.view({ models: {}, usage: { claude: out, codex: out }, signedOut: ['claude', 'codex'], now: at })
  for (const r of none.routes) assert.ok(r.signIn?.length, r.type)
  // Signed in but at the limit is not a sign-in problem.
  const full = { signedOut: false, updatedAt: at, windows: [{ kind: 'weekly', group: null, percent: 100, resetsAt: at + 86_400_000 }] }
  const limited: any = await d.view({ models: { claude: [{ id: 'claude-sonnet-5-6', isDefault: true, efforts: [] }] }, usage: { claude: full, codex: out }, signedOut: ['codex'], now: at })
  for (const r of limited.routes) assert.ok(!r.signIn || !r.list.some((e: string) => e.startsWith('claude:')), r.type)
  assert.ok(!(await d.view()).routes.some((r: any) => r.signIn))
  rmSync(home, { recursive: true, force: true })
})

test('a Shipwright from before the update counts as set up, one made after a new install does not', async () => {
  for (const upgraded of [true, false]) {
    const home = temp()
    const botHome = join(home, '.orca', 'bots', 'shipwright')
    mkdirSync(botHome, { recursive: true })
    writeFileSync(join(botHome, 'bot.json'), JSON.stringify({ id: 'id-s', name: 'Shipwright' }))
    if (upgraded) {
      mkdirSync(join(home, '.orca', 'boatyard', 'live'), { recursive: true })
      writeFileSync(join(home, '.orca', 'boatyard', 'live', 'shipwright.md'), 'The earlier text.')
    }
    const d = createDefaults({ home })
    await d.publish()
    await d.publish()
    assert.deepEqual(await d.earlierShipwrights(), upgraded ? ['id-s'] : [])
    rmSync(home, { recursive: true, force: true })
  }
})

test('Shipwright’s card asks for its own agent’s sign-in, and a new sign-in shows at once', async () => {
  const home = temp()
  let signedIn = false
  const run = async (args: string[]) => {
    const wrap = (result: any) => JSON.stringify({ ok: true, result })
    if (args[0] === 'bot') return wrap({ bots: [{ id: 'id-s', name: 'Shipwright', agent: 'claude' }] })
    const codex = { agent: 'codex', models: [{ id: 'gpt-6-sol', isDefault: true, efforts: [] }] }
    if (args[0] === 'agent') return wrap([signedIn ? { agent: 'claude', models: [{ id: 'claude-sonnet-5-6', isDefault: true, efforts: [] }] } : { agent: 'claude', error: 'The provider account is signed out.', models: [] }, codex])
    if (args[0] === 'account') return wrap({ rateLimits: {} })
    throw new Error('unused')
  }
  const worker = await mountWorker({ default: createActivate({ home, run, defaults: createDefaults({ home }), read: async () => { throw new Error('unused') } }) }, { host: mockHost({}) })
  const before: any = await worker.request('skills.read')
  assert.deepEqual(before.shipwright.signIn, ['Claude Code'])
  signedIn = true
  const after: any = await worker.request('skills.read')
  assert.deepEqual(after.shipwright.signIn, [])
  assert.deepEqual(after.signedOut, {})
  rmSync(home, { recursive: true, force: true })
})

test('Defaults does not blame a sign-in when Never use, or a usable agent outside the order, is the matter', async () => {
  const home = temp()
  const d = createDefaults({ home })
  mkdirSync(join(home, '.orca', 'boatyard'), { recursive: true })
  const at = Date.now()
  const usage = { claude: { signedOut: true, updatedAt: 0, windows: [] } }
  const save = (avoid: string[]) => writeFileSync(d.paths.settingsFile, JSON.stringify({ routes: { normal: ['claude:sonnet'] }, avoid }))
  const normal = async (models: any) => (await d.view({ models, usage, signedOut: ['claude'], now: at }) as any).routes.find((r: any) => r.type === 'normal')
  save([])
  assert.deepEqual((await normal({})).signIn, ['Claude Code'])
  // The picker would take an agent outside the order, so the page names it.
  const outside = await normal({ codex: [{ id: 'gpt-6-sol', isDefault: true, efforts: [] }] })
  assert.deepEqual([outside.signIn, outside.used, outside.other], [undefined, null, 'codex:gpt-6-sol'])
  assert.equal((await normal({})).other, undefined)
  for (const avoid of ['claude', 'claude:sonnet', 'sonnet']) {
    save([avoid])
    assert.equal((await normal({})).signIn, undefined, avoid)
  }
  rmSync(home, { recursive: true, force: true })
})

test('an upgraded Shipwright with no setup mark keeps its text one press away, until it saves the path', async () => {
  const home = temp()
  const botHome = join(home, '.orca', 'bots', 'shipwright')
  mkdirSync(botHome, { recursive: true })
  writeFileSync(join(botHome, 'bot.json'), JSON.stringify({ id: 'id-s', name: 'Shipwright' }))
  mkdirSync(join(home, '.orca', 'boatyard', 'live'), { recursive: true })
  writeFileSync(join(home, '.orca', 'boatyard', 'live', 'shipwright.md'), 'The earlier text.')
  const run = async (args: string[]) => JSON.stringify({ ok: true, result: args[0] === 'bot' ? { bots: [{ id: 'id-s', name: 'Shipwright' }] } : args[0] === 'agent' ? [] : { rateLimits: {} } })
  const worker = await mountWorker({ default: createActivate({ home, run, defaults: createDefaults({ home }), read: async () => { throw new Error('unused') } }) }, { host: mockHost({}) })
  const kept: any = await worker.request('skills.read')
  assert.equal(kept.shipwright.earlier, true)
  assert.match(kept.shipwright.text, /^Read ~\/\.orca\/boatyard\/live\/shipwright\.md/)
  writeFileSync(join(botHome, 'MEMORY.md'), 'Read ~/.orca/boatyard/live/shipwright.md before every request.')
  assert.equal(((await worker.request('skills.read')) as any).shipwright, null)
  rmSync(home, { recursive: true, force: true })
})

test('an owner who changed a rule is shown Boatyard\u2019s differing wording until they keep theirs or it matches', async () => {
  const home = mkdtempSync(join(tmpdir(), 'wording-test-'))
  const shipped = join(home, 'shipped')
  cpSync(BUNDLED, shipped, { recursive: true })
  const reword = (text: string) => {
    const next = JSON.parse(readText(join(BUNDLED, 'defaults.json')))
    next.rules.find((r: any) => r.id === 'role').text = text
    writeFileSync(join(shipped, 'defaults.json'), JSON.stringify(next))
  }
  const d = createDefaults({ home, bundled: shipped, probe: async () => true })
  const confirm = async (input: any) => ((await d.plan(input)) as any).exec()
  const role = async () => (await d.view()).rules.find((r: any) => r.id === 'role') as any
  reword('Old shipped.')
  await confirm({ key: 'rule', id: 'role', value: 'Mine.' })
  assert.deepEqual(await d.newWording(), [])

  reword('New shipped.')
  assert.deepEqual(await d.newWording(), [{ id: 'role', shipped: 'New shipped.', moved: true }])
  assert.equal((await role()).text, 'Mine.')
  await confirm({ key: 'ruleSeen', id: 'role', value: true })
  assert.deepEqual(await d.newWording(), [])
  assert.equal((await role()).text, 'Mine.')

  // A rule changed before the seen wording was kept: all that is known is that they differ.
  writeFileSync(d.paths.settingsFile, JSON.stringify({ rules: { role: 'Mine.' } }))
  assert.deepEqual(await d.newWording(), [{ id: 'role', shipped: 'New shipped.', moved: false }])
  await confirm({ key: 'rule', id: 'role', value: null })
  assert.deepEqual(await d.newWording(), [])
  await assert.rejects(confirm({ key: 'ruleSeen', id: 'role', value: true }), (e: any) => typeof e.userMessage === 'string')
  rmSync(home, { recursive: true, force: true })
})
