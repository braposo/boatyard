import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { createActivate } from '../worker.mjs'
import { addSkills } from '../bundled/add-skills.mjs'
import { BUNDLED, EXAMPLES, createDefaults, janitorCard, setupCard } from './defaults.mjs'

// All names and data here are invented.
const temp = () => mkdtempSync(join(tmpdir(), 'bs-'))
const read = (p: string) => readFileSync(p, 'utf8')
const json = (p: string) => JSON.parse(read(p))
const DEFAULTS = json(join(BUNDLED, 'defaults.json'))
const SHIPPED = readdirSync(join(BUNDLED, 'skills')).filter((n) => !n.startsWith('_'))
const FACTORY = DEFAULTS.setups[0]

test('every bot in a setup gets a card with the rules, the chart and all its skills, within Orca’s limits', async () => {
  assert.deepEqual(FACTORY.bots.filter((b: any) => b.start).map((b: any) => b.template), ['coordinator', 'engineering-lead', 'verifier', 'security', 'janitor'])
  const home = temp()
  const defaults = createDefaults({ home, execPath: process.execPath, probe: async () => true })
  await defaults.publish()
  for (const bot of FACTORY.bots.filter((b: any) => b.template !== 'janitor')) {
    const t = json(join(EXAMPLES, bot.template, 'template.json'))
    const card: any = setupCard(t, DEFAULTS.packs, SHIPPED)
    assert.ok(card.ok && card.skillsOnCard, `${t.name}: skills fit on the card`)
    const arg = (flag: string) => (card.argv.includes(flag) ? card.argv[card.argv.indexOf(flag) + 1] : '')
    // The chart line is on the card, or in the overflow file a long card names. A finished card names its
    // own guide instead, which sends the bot to the chart.
    const told = [arg('--does'), ...card.files.map((f: any) => f.text)].join(' ')
    if (t.cardPacks) assert.match(read(join(BUNDLED, `${bot.template}.md`)), /Read `setups\.md` beside this file/)
    else assert.match(told, /live\/setups\.md for its place in the team/)
    // The new bot, made from that card, can add every skill the card lists.
    const dir = join(home, '.orca', 'bots', bot.template)
    mkdirSync(join(dir, 'skills'), { recursive: true })
    writeFileSync(join(dir, 'bot.json'), JSON.stringify({ id: `id-${bot.template}` }))
    writeFileSync(join(dir, 'SOUL.md'), `- Does: ${arg('--does')}\n`)
    const given = /add-skills ([a-z0-9 -]+)/.exec(read(join(dir, 'SOUL.md')))![1].trim().split(' ')
    // A card too short for every name gives one list file's name instead.
    const listed = given.flatMap((n) => (n.startsWith('list-') ? read(join(defaults.paths.live, 'lists', `${n}.txt`)).trim().split('\n') : [n]))
    for (const core of DEFAULTS.packs.core) assert.ok(listed.includes(core), `${t.name}: ${core}`)
    await addSkills(given, { cwd: dir, home, source: defaults.paths.live })
    for (const n of listed) assert.ok(existsSync(join(dir, 'skills', n, 'SKILL.md')), `${t.name}: ${n}`)
  }
  const md = read(join(defaults.paths.live, 'setups.md'))
  assert.ok(md.includes(FACTORY.chart))
  assert.match(md, /Preselected: Coordinator, Engineering Lead, Verifier, Security, Janitor\. Can be added later: Bug Fixer, Gardener\./)
  assert.equal(md.split('## Marketing and growth\n')[0].match(/orca bot create --offer/g)!.length, 7)
  const verifier = md.split('### Verifier\n')[1].split('\n### ')[0]
  assert.match(verifier, /orca bot create --offer .*--does '[^']*reads ~\/\.orca\/boatyard\/live\/verifier\.md and follows it/)
  assert.equal(read(join(defaults.paths.live, 'verifier.md')).replaceAll('\r\n', '\n'), '# Verifier\n\nRun checks that may take over 2 minutes in the background and continue when told they finished, with no sleep loops.\n')
  // The Janitor's card is the approved one, and Shipwright adds no model to it.
  const janitor: any = janitorCard(DEFAULTS.packs, SHIPPED)
  assert.ok(md.includes(`### Janitor\n\nThe model is on the command: run it as it is, without the picker.\n\n\`\`\`sh\n${janitor.command}\n\`\`\``))
  assert.match(read(join(defaults.paths.live, 'shipwright.md')), /skip the picker and add nothing/)
  rmSync(home, { recursive: true, force: true })
})

test('an owner’s own chart and skill pack survive the update that adds the Janitor', async () => {
  const home = temp()
  const settings = { charts: { [FACTORY.id]: 'You\n  My Lead: invented' }, packs: { core: ['unslop'] } }
  const defaults = createDefaults({ home, execPath: process.execPath, probe: async () => true })
  mkdirSync(defaults.paths.root, { recursive: true })
  writeFileSync(defaults.paths.settingsFile, JSON.stringify(settings))
  await defaults.publish()
  const md = read(join(defaults.paths.live, 'setups.md'))
  assert.ok(md.includes('My Lead: invented') && md.includes('### Janitor'))
  assert.ok(md.includes((janitorCard(settings.packs, SHIPPED) as any).command))
  assert.deepEqual(json(defaults.paths.settingsFile), settings)
  rmSync(home, { recursive: true, force: true })
})

test('a chart is edited on Defaults, stays through a restart, can be turned off and put back', async () => {
  const home = temp()
  const run = async (args: string[]) => JSON.stringify({ ok: true, result: args[0] === 'bot' ? { bots: [] } : args[0] === 'agent' ? [] : {} })
  const defaults = createDefaults({ home, probe: async () => false })
  const worker = await mountWorker({ default: createActivate({ home, defaults, run, read: async () => { throw new Error('unused') } }) }, { host: mockHost({}) })
  const md = () => read(join(defaults.paths.live, 'setups.md'))
  const save = async (value: string | null) => {
    const plan: any = await worker.request('action.plan', { kind: 'setting', key: 'chart', id: FACTORY.id, value })
    return plan.ok ? worker.request('action.apply', { token: plan.token }) : plan
  }
  let view: any = await worker.request('defaults.read')
  assert.equal(view.setups[0].chart, FACTORY.chart)
  assert.equal(view.setups[0].changed, false)
  assert.equal(((await save('You\r\n  My Lead: invented\n')) as any).ok, true)
  assert.deepEqual(json(defaults.paths.settingsFile), { charts: { [FACTORY.id]: 'You\n  My Lead: invented' } })
  assert.ok(md().includes('```text\nYou\n  My Lead: invented\n```'))
  await createDefaults({ home }).publish()
  assert.ok(md().includes('My Lead'))
  for (const bad of ['``` out', 'bell\u0007', 'x'.repeat(2001)]) assert.equal(((await save(bad)) as any).ok, false, bad.slice(0, 10))
  await save('  ')
  assert.ok(!md().includes('## Software factory'))
  await save(null)
  assert.ok(md().includes(FACTORY.chart))
  assert.deepEqual(json(defaults.paths.settingsFile), {})
  view = await worker.request('defaults.read')
  assert.equal(view.setups[0].changed, false)
  await worker.deactivate()
  rmSync(home, { recursive: true, force: true })
})

test('Marketing and growth shares Coordinator and Janitor, and its finished cards add only their own skills', async () => {
  const home = temp()
  const defaults = createDefaults({ home, execPath: process.execPath, probe: async () => true })
  await defaults.publish()
  const live = defaults.paths.live
  const second = DEFAULTS.setups[1]
  assert.deepEqual(second.bots.filter((b: any) => b.start).map((b: any) => b.template), ['coordinator', 'marketing-lead', 'writer', 'growth', 'janitor'])
  const [factory, marketing] = read(join(live, 'setups.md')).split('## Marketing and growth\n')
  assert.ok(marketing.includes(second.chart))
  assert.match(marketing, /Preselected: Coordinator, Marketing Lead, Writer, Growth, Janitor\. Can be added later: none\./)
  // The shared bots have the very same card in both, so either one makes the same bot.
  const card = (md: string, name: string) => md.split(`### ${name}\n`)[1].split('\n### ')[0].split('```sh\n')[1].split('\n```')[0]
  for (const name of ['Coordinator', 'Janitor']) assert.equal(card(marketing, name), card(factory, name), name)
  const skills: Record<string, [string, string, string]> = {
    Security: ['security', 'security', 'security-check'],
    'Marketing Lead': ['marketing-lead', 'marketing', 'marketing-brief launch-plan last30days'],
    Writer: ['writer', 'marketing', 'page-copy social-posts'],
    Growth: ['growth', 'marketing', 'growth-test']
  }
  for (const [name, [guide, pack, own]] of Object.entries(skills)) {
    const command = card(name === 'Security' ? factory : marketing, name)
    assert.ok(command.startsWith(`orca bot create --offer --name '${name}' --purpose '`), name)
    assert.ok(command.includes(`Before any work, reads ~/.orca/boatyard/live/${guide}.md and follows it. Add these skills once, before other work (core, ${pack}): ~/.orca/boatyard/live/add-skills unslop sync-memory home-chat-cleanup ${own}' --reports '`), command)
    assert.ok(existsSync(join(live, `${guide}.md`)), guide)
  }
  const names = json(join(live, 'skills.json')).names
  for (const n of [...DEFAULTS.packs.security, ...DEFAULTS.packs.marketing, 'last30days']) assert.ok(names.includes(n), n)
  rmSync(home, { recursive: true, force: true })
})
