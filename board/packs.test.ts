import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { createActivate } from '../worker.mjs'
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

test('the research pack brings its skills, shown where each provider looks for them', async () => {
  const names: string[] = [...CORE, ...DEFAULTS.packs.research]
  const added = ['grill-me', 'deep-research', 'last30days']
  assert.ok(added.every((n) => names.includes(n)))
  const w = await world(names)
  // Orca links these to the bot's skills folder: Claude reads .claude/skills, Codex and Antigravity .agents/skills.
  for (const host of ['.claude', '.agents']) {
    mkdirSync(join(w.bot, host))
    symlinkSync(join(w.bot, 'skills'), join(w.bot, host, 'skills'), 'junction')
  }
  await w.run(names)
  for (const host of ['.claude', '.agents']) {
    for (const n of added) {
      const dir = join(w.bot, host, 'skills', n)
      assert.match(read(join(dir, 'SKILL.md')), new RegExp(`^---\r?\nname: ${n}\r?\ndescription: `))
      assert.ok(!hidden(dir), `${n} is shown`)
      assert.ok(!existsSync(join(dir, 'agents', 'openai.yaml')), 'nothing tells Codex to hide it')
    }
  }
  assert.match(read(join(w.bot, 'skills', 'grill-me', 'LICENSE.txt')), /Copyright \(c\) 2026 Matt Pocock/)
  w.done()
})

test('the packs bring the other mattpocock skills, shown, with their files', async () => {
  const added = { coordination: 'handoff', research: 'writing-for-agents' }
  for (const [pack, n] of Object.entries(added)) assert.ok(DEFAULTS.packs[pack].includes(n), `${n} is in ${pack}`)
  const bugFixer = json(join(BUNDLED, '..', 'templates', 'examples', 'bug-fixer', 'template.json'))
  assert.ok(bugFixer.skills.includes('diagnosing-bugs') && !DEFAULTS.packs.coding.includes('diagnosing-bugs'))
  const names = ['diagnosing-bugs', ...Object.values(added)]
  const w = await world(names)
  await w.run(names)
  const skills = join(w.bot, 'skills')
  for (const n of names) {
    assert.match(read(join(skills, n, 'SKILL.md')), new RegExp(`^---\r?\nname: ${n}\r?\ndescription: `))
    assert.ok(!hidden(join(skills, n)), `${n} is shown`)
    assert.ok(!existsSync(join(skills, n, 'agents', 'openai.yaml')), 'nothing tells Codex to hide it')
    assert.match(read(join(skills, n, 'LICENSE.txt')), /Copyright \(c\) 2026 Matt Pocock/)
  }
  assert.ok(existsSync(join(skills, 'diagnosing-bugs', 'scripts', 'hitl-loop.template.sh')))
  assert.ok(existsSync(join(skills, 'writing-for-agents', 'SKILL-MECHANICS.md')))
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
  mkdirSync(join(w.bot, 'skills-disabled', 'sync-memory'), { recursive: true })
  const r = await w.run(CORE)
  assert.equal(read(join(w.bot, 'skills', 'unslop', 'SKILL.md')), 'mine')
  assert.ok(!existsSync(join(w.bot, 'skills', 'sync-memory')))
  assert.deepEqual([...r.kept].sort(), ['sync-memory', 'unslop'])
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
  assert.match(run(), /^Added: unslop/)
  assert.match(run(), /already added once/)
  assert.match(read(join(w.defaults.paths.live, 'add-skills')), /add-skills\.mjs" "\$@"/)
  w.done()
})

test('the house rules tell only a bot whose instructions name the command to run it', async () => {
  const w = await world(CORE)
  const rules = read(join(w.defaults.paths.live, 'rules.md'))
  assert.match(rules, /## Adding skills, only if your own SOUL\.md gives an add-skills command\n\nIgnore this section otherwise\./)
  assert.match(rules, /Add chosen skills[^\n]*Do not try another way\./)
  assert.match(rules, /## Core skills, if you have them\n\nWhen a line applies[^\n]*\n\n- Before you send/)
  assert.match(rules, /## Every bot\n\n- These house rules override any skill/)
  const every = rules.slice(rules.indexOf('## Every bot'), rules.indexOf('## Core skills'))
  assert.match(every, /restate the goal and the problem first[^]*check the real thing, not a proxy or a self-report/)
  assert.doesNotMatch(rules, /in-your-own-words|principle-prove-it-works|reflect/)
  for (const n of CORE) assert.ok(rules.includes(n), n)
  assert.match(read(join(w.defaults.paths.live, 'packs.md')), /- core \(Core, every bot\): unslop sync-memory/)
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

  // Too many names for the card: the card names a list file instead, so nothing is left off.
  const long: any = buildCreate({ name: 'Maker', purpose: 'Makes invented things.', does: 'x'.repeat(200), coding: true }, [], { skills: shippedNames.slice(0, 40), when })
  assert.equal(long.skillsOnCard, true)
  assert.match(long.command, /add-skills list-[0-9a-f]{16}/)
  // A built-in template's own text is never replaced.
  const builtin: any = buildCreate({ name: 'Maker', purpose: 'Makes invented things.', template: 'release' }, ['release'], { skills: CORE })
  assert.ok(!builtin.command.includes('add-skills') && !builtin.skillsOnCard)
  const custom: any = buildOffer({ name: 'Maker', purpose: 'Makes things.', audience: 'me', never: 'publish' }, { skills: CORE, packs: ['core'] })
  assert.ok(custom.command.includes(`add-skills ${CORE.join(' ')}`))
})

test('every skill a pack, template or another skill needs is shipped, and only pack and template skills are unhidden', () => {
  const inPack = new Set(Object.values(DEFAULTS.packs).flat() as string[])
  // The Bug Fixer template keeps its own list.
  for (const n of json(join(BUNDLED, '..', 'templates', 'examples', 'bug-fixer', 'template.json')).skills) inPack.add(n)
  for (const n of closure([...inPack], NEEDS)) assert.ok(shippedNames.includes(n), n)
  for (const n of shippedNames) {
    if (['house-rules', 'model-picker', 'setup-pstack'].includes(n)) continue
    assert.equal(hidden(join(SKILLS, n)), !inPack.has(n), n)
  }
})

test('whatever a skill’s text tells the bot to read comes along with it', () => {
  // These two only point the owner at each other; neither reads the other.
  const mentionOnly = ['create-verification-skill>maintain-verification-skill', 'maintain-verification-skill>create-verification-skill']
  const walk = (dir: string): string[] => readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? walk(join(dir, n)) : [join(dir, n)]))
  const names = (other: string) => {
    const short = other.replace(/^principle-/, '')
    const forms = [`\\*\\*(${other}|${short})( skill)?\\*\\*`, `\`/?(${other}|${short})\``, `\\b${other} skill\\b`, `(^|[\\s("])/${other}\\b`, `\\.\\./${other}/`, `skills/${other}/`]
    if (short !== other) forms.push(`\\b${other}\\b`, `\\b${short} (principle )?skill\\b`)
    const exact = new RegExp(forms.join('|'), 'm')
    // A principle is also named by its title, as in "the Laziness Protocol".
    const title = short !== other ? new RegExp(`\\b${short.split('-').map((w) => w[0].toUpperCase() + w.slice(1)).join('[ -]')}\\b`) : null
    return (text: string) => exact.test(text) || Boolean(title?.test(text))
  }
  const matchers = shippedNames.map((n) => [n, names(n)] as const)
  const missing: string[] = []
  for (const n of shippedNames) {
    const has = closure([n], NEEDS)
    const text = walk(join(SKILLS, n)).filter((f) => f.endsWith('.md')).map(read).join('\n')
    for (const [other, match] of matchers) if (!has.includes(other) && !mentionOnly.includes(`${n}>${other}`) && match(text)) missing.push(`${n} reads ${other}`)
  }
  assert.deepEqual(missing, [])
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

test('the Create bot builder uses the packs you saved on the Defaults screen', async () => {
  const home = temp()
  const defaults = createDefaults({ home })
  for (const [id, value] of [['core', ['unslop']], ['coding', ['how']]] as const) await (await defaults.plan({ key: 'pack', id, value: [...value] })).exec()
  const run = async () => JSON.stringify({ ok: true, result: { bots: [] } })
  const worker = await mountWorker({ default: createActivate({ home, run, defaults, read: async () => { throw new Error('unused') } }) }, { host: mockHost({}) })
  const all: any = await worker.request('skills.read')
  assert.deepEqual(all.core.map((s: any) => s.name), ['unslop'])
  const listed = (name: string) => all.templates.find((x: any) => x.name === name).skills.map((s: any) => s.name)
  assert.deepEqual(listed('Gardener'), ['unslop', 'how'])
  // Its own list does not follow the coding pack.
  assert.deepEqual(listed('Bug Fixer'), ['unslop', 'diagnosing-bugs', 'how', 'architect', 'blast-radius', 'create-verification-skill'])
  rmSync(home, { recursive: true, force: true })
})

test('the command still works when it is reached through a link', async () => {
  const w = await world(CORE)
  const link = join(w.home, 'live-link')
  symlinkSync(w.defaults.paths.live, link, 'junction')
  const out = execFileSync(process.execPath, [join(link, 'add-skills.mjs'), ...CORE], { cwd: w.bot, env: { ...process.env, HOME: w.home, USERPROFILE: w.home, ELECTRON_RUN_AS_NODE: '1' }, encoding: 'utf8' })
  assert.match(out, /^Added: unslop/)
  w.done()
})

for (const gone of ['_pstack', 'why']) {
  test(`a run that fails on ${gone} leaves no temp folder and can be run again`, async () => {
    const w = await world(['how', 'why'])
    const source = join(w.home, 'source')
    cpSync(w.defaults.paths.live, source, { recursive: true })
    rmSync(join(source, 'skills', gone), { recursive: true })
    const run = (from: string) => addSkills(['how', 'why'], { cwd: w.bot, home: w.home, source: from })
    await assert.rejects(run(source))
    const skills = join(w.bot, 'skills')
    assert.ok(!readdirSync(skills).some((n) => n.startsWith('.tmp-')))
    // The shared pages go in first, so no skill is ever there without them.
    if (gone === '_pstack') assert.ok(!existsSync(join(skills, 'how')))
    const again = await run(w.defaults.paths.live)
    assert.equal(again.already, false)
    for (const n of ['how', 'why', '_pstack']) assert.ok(existsSync(join(skills, n)), n)
    assert.equal((await run(w.defaults.paths.live)).already, true)
    w.done()
  })
}

test('Add chosen skills puts back missing shared pages for skills already there', async () => {
  const w = await world(['how'])
  mkdirSync(join(w.bot, '.claude'))
  symlinkSync(join(w.bot, 'skills'), join(w.bot, '.claude', 'skills'), 'junction')
  await w.run(['how'])
  rmSync(join(w.bot, 'skills', '_pstack'), { recursive: true })
  const store = createStore({ home: w.home, listBots: async () => [{ id: 'id-newbot', name: 'Newbot' }] })
  const p = await store.plan({ kind: 'template.apply', bot: 'newbot', sources: ['bundled:how'] })
  assert.ok(p.summary.some((l: string) => l.includes('_pstack')))
  await p.exec()
  assert.ok(existsSync(join(w.bot, 'skills', '_pstack', 'harness', 'runtime.md')))
  await assert.rejects(store.plan({ kind: 'template.apply', bot: 'newbot', sources: ['bundled:how'] }), /nothing/)
  w.done()
})

test('only the command line a card writes lets skills be added', async () => {
  const w = await world([])
  const line = skillsLine(['unslop'], ['core', 'coding'])
  const prose = ['Never run add-skills unslop or anything else.', 'Never run ~/.orca/boatyard/live/add-skills unslop.', `${line} is what you must never do.`, line.replace('~/.orca/boatyard/live/', '')]
  for (const [i, text] of prose.entries()) await assert.rejects(w.run(['unslop'], w.mkBot(`prose${i}`, `- Does: ${text}\n`)), /do not ask/, text)
  const card = (argv: string[], flag: string) => argv[argv.indexOf(flag) + 1]
  const skills = { skills: ['unslop'], packs: ['core', 'coding'] }
  const forms = [
    card((buildCreate({ name: 'Maker', purpose: 'Makes things.' }, [], skills) as any).argv, '--does'),
    card((buildCreate({ name: 'Maker', purpose: 'Makes things.', does: 'x'.repeat(200), coding: true }, [], { ...skills, when: 'y'.repeat(150) }) as any).argv, '--does'),
    card((buildOffer({ name: 'Maker', purpose: 'Makes things.', audience: 'me', never: 'publish' }, skills) as any).argv, '--does'),
    skillsLine(['unslop'])
  ]
  for (const [i, text] of forms.entries()) {
    for (const [j, end] of ['\n', '.\n', '\r\n', ''].entries()) await w.run(['unslop'], w.mkBot(`form${i}-${j}`, `- Does: ${text}${end}`))
  }
  w.done()
})

test('shipped skills wait for the owner before merging, deploying, sending, spending or adding access', () => {
  const text = (f: string) => read(join(SKILLS, f))
  const five = /merging, deploying, sending anything outside, spending( money)?(,| and) adding access/i
  for (const f of ['poteto-mode/worker.md', 'poteto-mode/SKILL.md', 'principle-never-block-on-the-human/SKILL.md', 'poteto-mode/playbooks/autopilot-full.md']) assert.match(text(f), five, f)
  for (const f of ['poteto-mode/worker.md', 'poteto-mode/SKILL.md', 'poteto-mode/playbooks/autopilot-full.md']) assert.match(text(f), /one worker by default and never (use )?more than three at once/i, f)
  assert.doesNotMatch(text('poteto-mode/worker.md'), /Stop only for a deploy/)
  assert.match(text('poteto-mode/playbooks/shipping.md'), /only after the operator approves it/)
  assert.match(text('poteto-mode/playbooks/babysit.md'), /post only when the operator asked/)
  assert.match(text('poteto-mode/playbooks/opening-a-pr.md'), /only when the operator asked for a PR or approved it/)
  for (const f of ['swarm/SKILL.md', 'arena/SKILL.md', 'recall/SKILL.md', 'figure-it-out/SKILL.md', 'maintain-verification-skill/SKILL.md']) assert.match(text(f), /never more than three at once/i, f)
  assert.match(text('_pstack/INSTALL.md'), /waits for the owner's approval/)
})
