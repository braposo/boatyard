import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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
  const card: any = setupCard(t, DEFAULTS.packs, ['recall', 'figure-it-out', 'show-me-your-work', ...DEFAULTS.packs.core])
  assert.ok(card.ok && card.skillsOnCard)
  const does = card.argv[card.argv.indexOf('--does') + 1]
  for (const words of ['never does it', 'merge or deploy without your yes', 'live/coordinator.md']) assert.ok(does.includes(words), words)
  assert.equal(read(join(d.paths.live, 'coordinator.md')), read(join(BUNDLED, 'coordinator.md')))
  assert.equal(DEFAULTS.setups[0].bots[0].template, 'coordinator')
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
