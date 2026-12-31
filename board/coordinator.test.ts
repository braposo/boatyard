import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import { BUNDLED, EXAMPLES, createDefaults, setupCard } from './defaults.mjs'

// All names and data here are invented.
const temp = () => mkdtempSync(join(tmpdir(), 'bk-'))
const read = (p: string) => readFileSync(p, 'utf8')
const json = (p: string) => JSON.parse(read(p))
const DEFAULTS = json(join(BUNDLED, 'defaults.json'))
const start = async (home: string) => {
  const d = createDefaults({ home, execPath: process.execPath, probe: async () => true })
  await d.publish()
  return d
}

test('the Coordinator card names its limits and its instructions, which are published', async () => {
  const home = temp()
  const d = await start(home)
  const t = json(join(EXAMPLES, 'coordinator', 'template.json'))
  const card: any = setupCard(t, DEFAULTS.packs, [...DEFAULTS.packs.core])
  assert.ok(card.ok && card.skillsOnCard)
  const does = card.argv[card.argv.indexOf('--does') + 1]
  for (const words of ['never does it', 'merge or deploy without your yes', 'live/coordinator.md']) assert.ok(does.includes(words), words)
  assert.equal(read(join(d.paths.live, 'coordinator.md')), read(join(BUNDLED, 'coordinator.md')))
  assert.equal(DEFAULTS.setups[0].bots[0].template, 'coordinator')
  rmSync(home, { recursive: true, force: true })
})

test('the published Coordinator instructions hold the ten general rules', async () => {
  const home = temp()
  const d = await start(home)
  const lines = read(join(d.paths.live, 'coordinator.md')).split(/\r?\n/)
  for (const rule of [
    "1. Answer first: lead with the outcome in plain words, not the technical detail.",
    "2. Do what was asked. No extra suggestions or follow-ups, and at most one question, only if it blocks the work. The summary and confirmation in rule 9 and the question in rule 10 are not an extra suggestion or that question.",
    "3. Pass requests on in the owner's words, with background marked as background.",
    "4. One owner per task. Check for an existing item before creating or handing off new work.",
    "5. Follow every handoff until the bot replies, and say what is stuck and why.",
    "6. When asked what is pending, say what can run at the same time and what depends on what.",
    "7. Say what is really ready: what was tested, what was not, and what still needs the owner.",
    "8. If something needs access no bot has, say exactly what is needed and ask the owner.",
    "9. **Confirm big requests.** If a request has three or more separate changes, involves more than one bot or project, or includes spending, deploying or something hard to undo, reply first with what you understood, your main assumptions and who will do it. Hand nothing off until the owner confirms. If the owner corrects one point and nothing else, treat that as confirmation unless they ask to see it again. A reply that adds spending, deploying or something hard to undo is not a confirmation: send the updated summary and wait. Small, clear requests go straight through. So does a memory sync, even to several bots: it needs no confirmation. If the owner says not to wait, send the summary, updated or not, and carry on; approval limits still apply.",
    "10. **Offer a new chat.** If a request is likely to take more back and forth with your owner, such as a design to talk through or a problem that is still unclear, ask before going on whether to start a new chat for it. On yes, send it to yourself with `orca orchestration send --to bot:<your name> --type handoff --chat new --subject '<short subject>' --body '<that your owner said yes to this chat, what they asked in their words, the project and what is settled, briefly>'`, tell your owner you sent it, and leave the request to that chat. On no, carry on here. Do not ask again in that chat. This is about where you and your owner talk: work you route still goes to a new chat of the other bot without asking. If rule 9 applies too, ask both in one message.",
  ]) assert.ok(lines.includes(rule), rule)
  rmSync(home, { recursive: true, force: true })
})

test('project notes sit outside live, and no restart or update overwrites them', async () => {
  const home = temp()
  const d = await start(home)
  const index = join(d.paths.root, 'projects', 'index.md')
  assert.match(read(index), /# Projects/)
  assert.ok(!existsSync(join(d.paths.live, 'projects')))
  writeFileSync(index, 'invented notes\n')
  await start(home)
  assert.equal(read(index), 'invented notes\n')
  rmSync(home, { recursive: true, force: true })
})

test('every bot gets the memory rule, short enough to edit', async () => {
  const home = temp()
  const d = await start(home)
  const rule = DEFAULTS.rules.find((r: any) => r.id === 'memory')
  assert.ok(rule.text.length <= 300 && !rule.coding && !rule.skill)
  assert.match(rule.text, /only if it would help on a different task.*Update a line on that subject first.*Task history stays on the item/)
  assert.ok(read(join(d.paths.live, 'rules.md')).split('## Every bot')[1].split('\n## ')[0].includes(`- ${rule.text}\n`))
  rmSync(home, { recursive: true, force: true })
})

test('the sync rule is short, names a published skill, and new bots get the skill', async () => {
  const home = temp()
  const d = await start(home)
  const rule = DEFAULTS.rules.find((r: any) => r.id === 'sync')
  assert.ok(rule.text.length <= 300 && !rule.coding && !rule.skill)
  const path = /~\/\.orca\/boatyard\/(live\/\S+SKILL\.md)/.exec(rule.text)![1]
  const skill = read(join(d.paths.root, path))
  for (const words of ['at most 30 lines and 4 KB', 'orca bot memory forget --fact', 'archive.md', 'before changing or dropping a decision']) assert.ok(skill.includes(words), words)
  assert.match(skill, /A close-time sync is personal only/)
  assert.match(skill, /A personal sync skips every project step/)
  assert.match(skill, /expressly authorized manual project work/)
  assert.ok(read(join(d.paths.live, 'coordinator.md')).includes(path))
  assert.ok(DEFAULTS.packs.core.includes('sync-memory'))
  rmSync(home, { recursive: true, force: true })
})

test('your own rules are added, changed and removed after a confirm, and reach every bot', async () => {
  const home = temp()
  const d = await start(home)
  const rules = () => read(join(d.paths.live, 'rules.md'))
  const run = async (input: object) => (await d.plan({ key: 'ownRule', ...input })).exec()
  const planned = await d.plan({ key: 'ownRule', value: 'Invented first rule.' })
  assert.ok(!existsSync(d.paths.settingsFile))
  await planned.exec()
  await run({ value: 'Invented second rule.' })
  await run({ id: 'Invented first rule.', value: ' Invented changed rule. ' })
  assert.deepEqual(json(d.paths.settingsFile), { ownRules: ['Invented changed rule.', 'Invented second rule.'] })
  await start(home)
  assert.match(rules(), /## Your owner’s own rules[\s\S]*- Invented changed rule\.\n- Invented second rule\./)
  assert.deepEqual((await d.view()).ownRules, ['Invented changed rule.', 'Invented second rule.'])
  for (const bad of [{ value: '  ' }, { value: 'two\nlines' }, { value: 'x'.repeat(301) }, { value: 'Invented second rule.' }, { id: 'gone', value: null }, { value: null }]) {
    await assert.rejects(d.plan({ key: 'ownRule', ...bad }), (e: any) => typeof e.userMessage === 'string')
  }
  assert.equal(await run({ id: 'Invented changed rule.', value: null }), 'Removed.')
  await run({ id: 'Invented second rule.', value: null })
  assert.deepEqual(json(d.paths.settingsFile), {})
  assert.doesNotMatch(rules(), /own rules/)
  rmSync(home, { recursive: true, force: true })
})

test('every bot and Coordinator get the Needs you rule for important questions and closed items', async () => {
  const home = temp()
  const d = await start(home)
  const rule = DEFAULTS.rules.find((r: any) => r.id === 'needsYou')
  assert.ok(rule && rule.text.length <= 400 && !rule.coding && !rule.skill)
  assert.ok(read(join(d.paths.live, 'rules.md')).split('## Every bot')[1].split('\n## ')[0].includes(`- ${rule.text}\n`))
  const coord = read(join(d.paths.live, 'coordinator.md'))
  for (const words of ['Needs you item', 'reopen with `--status in-progress` first or add a new item', 'never close an item while a question about that work is open']) {
    assert.ok(coord.includes(words), words)
  }
  rmSync(home, { recursive: true, force: true })
})

test('the Coordinator reminder is one fixed message with its skips, shipped once over stock and changed settings', async () => {
  const rule = DEFAULTS.rules.find((r: any) => r.id === 'coordinatorReminder')
  assert.ok(rule.text.length <= 400 && !rule.coding && !rule.skill)
  // One command, the same every time: nothing in it is filled in by the bot.
  assert.deepEqual(rule.text.match(/`[^`]*`/g), ['`orca orchestration send --to bot:Coordinator --type question --chat new --subject "Check Needs you" --body "Check Needs you."`'])
  assert.ok(!/\bmay run\b/.test(rule.text), 'an instruction, not an option')
  // The exact prose around the one command: who gets it, what Orca adds, every skip and what Coordinator checks.
  assert.equal(rule.text.replace(/`[^`]*`/, 'COMMAND'), 'New Needs you ask? Run COMMAND as is to an eligible Coordinator. Orca adds who, for whom, from where. Skip groups, self, or private/unsure those, work or access. Refused: stop. Coordinator: check your authorized Needs you list and owner-approved plan; answer only what it settles.')
  assert.ok(!/--item|--file|--payload|--type status/.test(rule.text))
  const custom = JSON.stringify({ rules: { needsYou: 'My invented asking rule.' }, ownRules: ['My invented own rule.'] })
  const off = JSON.stringify({ rules: { coordinatorReminder: '' } })
  // What an owner has before the update: the same files, shipped without this rule.
  const old = temp()
  cpSync(BUNDLED, old, { recursive: true })
  writeFileSync(join(old, 'defaults.json'), JSON.stringify({ ...DEFAULTS, rules: DEFAULTS.rules.filter((r: any) => r !== rule) }))
  for (const settings of [null, custom, off]) {
    const home = temp()
    let d = createDefaults({ home, bundled: old, execPath: process.execPath, probe: async () => true })
    await d.publish()
    assert.ok(!read(join(d.paths.live, 'rules.md')).includes('Check Needs you'))
    if (settings !== null) writeFileSync(d.paths.settingsFile, settings)
    // The update publishes over what is there, then starts again.
    d = await start(home)
    await d.publish()
    assert.equal(read(join(d.paths.live, 'rules.md')).split(`- ${rule.text}\n`).length, settings === off ? 1 : 2)
    if (settings === null) assert.ok(!existsSync(d.paths.settingsFile))
    else assert.equal(read(d.paths.settingsFile), settings)
    if (settings === custom) assert.ok(read(join(d.paths.live, 'rules.md')).includes('My invented asking rule.') && read(join(d.paths.live, 'rules.md')).includes('- My invented own rule.'))
    rmSync(home, { recursive: true, force: true })
  }
  rmSync(old, { recursive: true, force: true })
})
