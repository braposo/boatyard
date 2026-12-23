import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { assert, test } from 'orca/testing'
import { addSkills, closure, MARKER } from '../bundled/add-skills.mjs'
import { BUNDLED, createDefaults } from './defaults.mjs'
import { buildCreate, buildOffer, skillsLine } from './offer.mjs'
import { createStore } from './skillstore.mjs'

// All names and data here are invented.
const temp = () => mkdtempSync(join(tmpdir(), 'bp-'))
const read = (p: string) => readFileSync(p, 'utf8')
const json = (p: string) => JSON.parse(read(p))
const DEFAULTS = json(join(BUNDLED, 'defaults.json'))
const NEEDS = json(join(BUNDLED, 'needs.json'))
const SKILLS = join(BUNDLED, 'skills')
const shippedNames = readdirSync(SKILLS).filter((n) => !n.startsWith('_'))
const CORE: string[] = DEFAULTS.packs.core
const hidden = (dir: string) => /^disable-model-invocation: true\r?$/m.test(read(join(dir, 'SKILL.md')))
const snapshot = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name)
    return e.isDirectory() ? [p + sep, ...snapshot(p)] : [`${p}:${e.isFile() ? read(p) : 'link'}`]
  })

/** A temp home with the published live files and one invented bot whose instructions ask for `names`. */
async function world(names: string[]) {
  const home = temp()
  const defaults = createDefaults({ home, execPath: process.execPath, probe: async () => true })
  await defaults.publish()
  const mkBot = (folder: string, soul: string) => {
    const dir = join(home, '.orca', 'bots', folder)
    mkdirSync(join(dir, 'skills'), { recursive: true })
    writeFileSync(join(dir, 'bot.json'), JSON.stringify({ id: `id-${folder}` }))
    writeFileSync(join(dir, 'SOUL.md'), soul)
    return dir
  }
  const soul = `## How I work\n\n- Does: Invented work. ${skillsLine(names, ['core'])}\n`
  const bot = mkBot('newbot', soul)
  const other = mkBot('older', '## How I work\n\n- Does: Invented work.\n')
  const run = (list: string[], cwd = bot) => addSkills(list, { cwd, home, source: defaults.paths.live })
  return { home, defaults, bot, other, mkBot, run, done: () => rmSync(home, { recursive: true, force: true }) }
}

test('a new bot gets the listed skills shown, what they read hidden, and the shared pages', async () => {
  const names = [...CORE, 'how', 'blast-radius']
  const w = await world(names)
  const r = await w.run(names)
  const skills = join(w.bot, 'skills')
  for (const n of names) assert.ok(!hidden(join(skills, n)), `${n} is shown`)
  for (const n of ['why', 'arena']) assert.ok(r.added.includes(n) && hidden(join(skills, n)), `${n} came along, hidden`)
  assert.match(read(join(skills, 'why', 'agents', 'openai.yaml')), /allow_implicit_invocation: false/)
  assert.ok(existsSync(join(skills, '_pstack', 'harness', 'runtime.md')))
  assert.deepEqual([...r.added].sort(), closure(names, NEEDS).sort())
  assert.ok(!readdirSync(skills).some((n) => n.startsWith('.tmp-')))
  w.done()
})

test('Codex is told to show poteto-mode when it is listed', async () => {
  const w = await world(['poteto-mode'])
  await w.run(['poteto-mode'])
  assert.match(read(join(w.bot, 'skills', 'poteto-mode', 'agents', 'openai.yaml')), /allow_implicit_invocation: true/)
  assert.ok(hidden(join(w.bot, 'skills', 'tdd')))
  w.done()
})

test('it runs once per bot, so a removed skill stays removed', async () => {
  const w = await world(CORE)
  await w.run(CORE)
  rmSync(join(w.bot, 'skills', 'unslop'), { recursive: true })
  const again = await w.run(CORE)
  assert.equal(again.already, true)
  assert.ok(!existsSync(join(w.bot, 'skills', 'unslop')))
  w.done()
})

test('it never overwrites, and leaves a turned off skill off', async () => {
  const w = await world(CORE)
  mkdirSync(join(w.bot, 'skills', 'unslop'))
  writeFileSync(join(w.bot, 'skills', 'unslop', 'SKILL.md'), 'mine')
  mkdirSync(join(w.bot, 'skills-disabled', 'reflect'), { recursive: true })
  const r = await w.run(CORE)
  assert.equal(read(join(w.bot, 'skills', 'unslop', 'SKILL.md')), 'mine')
  assert.ok(!existsSync(join(w.bot, 'skills', 'reflect')))
  assert.deepEqual([...r.kept].sort(), ['reflect', 'unslop'])
  w.done()
})

test('only shipped names asked for by the bot’s own instructions are taken', async () => {
  const w = await world(CORE)
  const before = snapshot(join(w.home, '.orca', 'bots'))
  for (const bad of [[], ['../../other'], ['unslop/../x'], [join(w.home, 'x')], ['_pstack'], ['__proto__'], ['constructor'], ['--help'], ['unslop;rm'], ['no-such-skill'], ['unslop', '..'], ['poteto-mode'], ['core']]) {
    await assert.rejects(w.run(bad as string[]), (e: any) => e.expected === true, JSON.stringify(bad))
  }
  // A bot made earlier has no such command in its instructions.
  await assert.rejects(w.run(CORE, w.other), /do not ask/)
  assert.deepEqual(snapshot(join(w.home, '.orca', 'bots')), before)
  w.done()
})

test('anywhere that is not a bot’s own folder is refused', async () => {
  const w = await world(CORE)
  const line = `- Does: ${skillsLine(CORE)}\n`
  const outside = temp()
  writeFileSync(join(outside, 'bot.json'), JSON.stringify({ id: 'x' }))
  writeFileSync(join(outside, 'SOUL.md'), line)
  mkdirSync(join(outside, 'skills'))
  const noJson = w.mkBot('nojson', line)
  rmSync(join(noJson, 'bot.json'))
  const linked = w.mkBot('linked', line)
  rmSync(join(linked, 'skills'), { recursive: true })
  symlinkSync(join(outside, 'skills'), join(linked, 'skills'), 'junction')
  symlinkSync(outside, join(w.home, '.orca', 'bots', 'elsewhere'), 'junction')
  for (const cwd of [outside, w.home, join(w.home, '.orca', 'bots'), noJson, linked, join(w.home, '.orca', 'bots', 'elsewhere'), join(w.home, 'missing')]) {
    await assert.rejects(w.run(CORE, cwd), (e: any) => e.expected === true, cwd)
  }
  assert.deepEqual(readdirSync(join(outside, 'skills')), [])
  rmSync(outside, { recursive: true, force: true })
  w.done()
})

test('the published command runs from a bot folder and says what it did', async () => {
  const w = await world(CORE)
  const script = join(w.defaults.paths.live, 'add-skills.mjs')
  const run = () => execFileSync(process.execPath, [script, ...CORE], { cwd: w.bot, env: { ...process.env, HOME: w.home, USERPROFILE: w.home, ELECTRON_RUN_AS_NODE: '1' }, encoding: 'utf8' })
  assert.match(run(), /^Added: in-your-own-words/)
  assert.match(run(), /already added once/)
  assert.match(read(join(w.defaults.paths.live, 'add-skills')), /add-skills\.mjs" "\$@"/)
  w.done()
})

test('the house rules tell only a bot whose instructions name the command to run it', async () => {
  const w = await world(CORE)
  const rules = read(join(w.defaults.paths.live, 'rules.md'))
  assert.match(rules, /## Adding skills, only if your own SOUL\.md gives an add-skills command\n\nIgnore this section otherwise\./)
  assert.match(rules, /Add chosen skills[^\n]*Do not try another way\./)
  assert.match(rules, /## Core skills, if you have them\n\nWhen a line applies[^\n]*\n\n- At the start/)
  assert.match(rules, /## Every bot\n\n- These house rules override any skill/)
  for (const n of CORE) assert.ok(rules.includes(n), n)
  assert.match(read(join(w.defaults.paths.live, 'packs.md')), /- core \(Core, every bot\): in-your-own-words principle-prove-it-works unslop reflect/)
  w.done()
})

test('skill packs: only a change is stored, it survives an update, and 0.14.0 settings still load', async () => {
  const home = temp()
  const d = createDefaults({ home, execPath: process.execPath, probe: async () => false })
  mkdirSync(d.paths.root, { recursive: true })
  writeFileSync(d.paths.settingsFile, JSON.stringify({ privateBots: ['Invented'], rules: { chats: 'Mine.' } }))
  let view: any = await d.view()
  assert.equal(view.warning, null)
  assert.ok(view.packs.every((p: any) => !p.changed))
  assert.ok(view.skillNames.includes('arena') && !view.skillNames.includes('_pstack'))
  for (const bad of [['nope'], ['../x'], 'unslop', ['_pstack']]) await assert.rejects(d.plan({ key: 'pack', id: 'core', value: bad }))
  await assert.rejects(d.plan({ key: 'pack', id: '__proto__', value: [] }))
  await (await d.plan({ key: 'pack', id: 'review', value: ['how'] })).exec()
  assert.deepEqual(json(d.paths.settingsFile), { privateBots: ['Invented'], rules: { chats: 'Mine.' }, packs: { review: ['how'] } })

  const shipped = temp()
  cpSync(BUNDLED, shipped, { recursive: true })
  writeFileSync(join(shipped, 'defaults.json'), JSON.stringify({ ...DEFAULTS, packs: { ...DEFAULTS.packs, review: ['why'], design: ['frontend-design'] } }))
  const after = createDefaults({ home, bundled: shipped, execPath: process.execPath, probe: async () => false })
  view = await after.view()
  const pack = (id: string) => view.packs.find((p: any) => p.id === id)
  assert.deepEqual([pack('review').list, pack('review').changed], [['how'], true])
  assert.deepEqual([pack('design').list, pack('design').changed], [['frontend-design'], false])
  await (await after.plan({ key: 'pack', id: 'review', value: null })).exec()
  assert.ok(!('packs' in json(after.paths.settingsFile)))
  rmSync(home, { recursive: true, force: true })
  rmSync(shipped, { recursive: true, force: true })
})

test('what a card lists is what the new bot can add, and it fits Orca’s limit', async () => {
  const names = [...CORE, ...DEFAULTS.packs.design, ...DEFAULTS.packs.coding]
  const when = 'Use poteto-mode when building, not for ideas or mock-ups'
  const card: any = buildCreate({ name: 'Maker', purpose: 'Makes invented things.', does: 'Shows mock-ups, then builds', coding: true }, [], { skills: names, packs: ['core', 'design', 'coding'], when })
  const does = card.argv[card.argv.indexOf('--does') + 1]
  assert.ok(card.skillsOnCard && does.length <= 500, String(does.length))
  const w = await world([])
  const bot = w.mkBot('maker', `- Does: ${does}.\n`)
  const r = await w.run(names, bot)
  for (const n of names) assert.ok(r.added.includes(n), n)
  w.done()

  // Too long for the card: it says so and the Add chosen skills button stays the way.
  const long: any = buildCreate({ name: 'Maker', purpose: 'Makes invented things.', does: 'x'.repeat(200), coding: true }, [], { skills: shippedNames.slice(0, 40), when })
  assert.equal(long.skillsOnCard, false)
  assert.ok(!long.command.includes('add-skills'))
  // A built-in template's own text is never replaced.
  const builtin: any = buildCreate({ name: 'Maker', purpose: 'Makes invented things.', template: 'release' }, ['release'], { skills: CORE })
  assert.ok(!builtin.command.includes('add-skills') && !builtin.skillsOnCard)
  const custom: any = buildOffer({ name: 'Maker', purpose: 'Makes things.', audience: 'me', never: 'publish' }, { skills: CORE, packs: ['core'] })
  assert.ok(custom.command.includes(`add-skills ${CORE.join(' ')}`))
})

test('every skill a pack or another skill needs is shipped, and only pack skills are unhidden', () => {
  const inPack = new Set(Object.values(DEFAULTS.packs).flat() as string[])
  for (const n of closure([...inPack], NEEDS)) assert.ok(shippedNames.includes(n), n)
  for (const n of shippedNames) {
    if (['house-rules', 'model-picker', 'setup-pstack'].includes(n)) continue
    assert.equal(hidden(join(SKILLS, n)), !inPack.has(n), n)
  }
  // A link into another skill's folder means that skill is read, so it must come along.
  const walk = (dir: string): string[] => readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? walk(join(dir, n)) : [join(dir, n)]))
  for (const n of shippedNames) {
    const has = closure([n], NEEDS)
    for (const file of walk(join(SKILLS, n)).filter((f) => f.endsWith('.md'))) {
      for (const m of read(file).matchAll(/\]\((\.{1,2}\/[^)#\s]+)/g)) {
        const top = relative(SKILLS, resolve(dirname(file), m[1])).split(sep)[0]
        if (top !== '_pstack' && shippedNames.includes(top)) assert.ok(has.includes(top), `${n} links ${top}`)
      }
    }
  }
})

test('adding a template’s skills by hand brings what they read, hidden', async () => {
  const home = temp()
  const bot = join(home, '.orca', 'bots', 'alpha')
  mkdirSync(join(bot, 'skills'), { recursive: true })
  mkdirSync(join(bot, '.claude'))
  symlinkSync(join(bot, 'skills'), join(bot, '.claude', 'skills'), 'junction')
  writeFileSync(join(bot, 'bot.json'), JSON.stringify({ id: 'id-a' }))
  const store = createStore({ home, listBots: async () => [{ id: 'id-a', name: 'Alpha' }] })
  const p = await store.plan({ kind: 'template.apply', bot: 'alpha', sources: ['bundled:teach'] })
  assert.ok(p.summary.some((l: string) => /more that these read, kept hidden/.test(l)))
  await p.exec()
  assert.ok(!hidden(join(bot, 'skills', 'teach')))
  for (const n of ['how', 'why']) assert.ok(hidden(join(bot, 'skills', n)), n)
  assert.ok(!existsSync(join(bot, 'skills', MARKER)), 'adding by hand is not the one run')
  rmSync(home, { recursive: true, force: true })
})
