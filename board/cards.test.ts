import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { createActivate } from '../worker.mjs'
import { addSkills } from '../bundled/add-skills.mjs'
import { BUNDLED, EXAMPLES, createDefaults, setupCard } from './defaults.mjs'
import { buildCreate, buildOffer, CARD_LIMITS, PROOF_LINE, RULES_LINE } from './offer.mjs'
import { BUILTIN_TEMPLATES } from './templates.mjs'

// All names and data here are invented.
const temp = () => mkdtempSync(join(tmpdir(), 'bc-'))
const read = (p: string) => readFileSync(p, 'utf8')
const json = (p: string) => JSON.parse(read(p))
const DEFAULTS = json(join(BUNDLED, 'defaults.json'))
const SHIPPED = readdirSync(join(BUNDLED, 'skills')).filter((n) => !n.startsWith('_'))
const TEMPLATES = readdirSync(EXAMPLES).map((id) => ({ id, ...json(join(EXAMPLES, id, 'template.json')) }))
const PACKS = {
  default: DEFAULTS.packs,
  // Every skill in every pack: far too many names to fit on a card.
  huge: Object.fromEntries(Object.keys(DEFAULTS.packs).map((id) => [id, SHIPPED]))
}
const arg = (card: any, flag: string) => (card.argv.includes(flag) ? card.argv[card.argv.indexOf(flag) + 1] : '')
const inLimits = (card: any, label: string) => {
  for (const [field, max] of Object.entries(CARD_LIMITS)) {
    const value = arg(card, `--${field}`)
    assert.ok(value.length <= (max as number), `${label}: --${field} is ${value.length}, over ${max}`)
  }
}
/** Everything the new bot is told: the card and the notes files it names. */
const told = (card: any) => [card.argv.join(' '), ...card.files.filter((f: any) => f.dir === 'cards').map((f: any) => f.text)].join('\n')

test('no setup or template card has a field over Orca’s limit, moved, or missing an instruction', () => {
  for (const [kind, packs] of Object.entries(PACKS)) {
    for (const t of TEMPLATES) {
      const label = `${kind} ${t.id}`
      const card: any = setupCard(t, packs, SHIPPED)
      assert.ok(card.ok, `${label}: ${card.message}`)
      inLimits(card, label)
      // Reporting and watching hold only the template’s own words.
      assert.equal(arg(card, '--reports'), t.reports ?? '', label)
      assert.equal(arg(card, '--watches'), t.watches ?? '', label)
      assert.ok(arg(card, '--does').startsWith(t.does), label)
      // A finished card names its own guide, and the guide sends the bot to the rules and the chart.
      for (const line of t.cardPacks ? [`live/${t.id}.md`] : [RULES_LINE, 'live/setups.md', t.coding ? PROOF_LINE : '', t.when ?? '']) assert.ok(told(card).includes(line), `${label}: ${line}`)
      for (const f of card.files) assert.ok(arg(card, '--does').includes(f.dir === 'cards' ? f.name : f.name.replace('.txt', '')), `${label}: ${f.name}`)
      assert.ok(card.skillsOnCard && arg(card, '--does').includes('live/add-skills '), label)
    }
  }
})

test('the longest form a person can fill in stays within the limits too', () => {
  const x = (n: number) => 'x'.repeat(n)
  const long = { name: x(40), purpose: x(200), watches: x(200), does: x(230), reports: x(200), coding: true }
  for (const [kind, packs] of Object.entries(PACKS)) {
    const extra = { skills: [...new Set(Object.values(packs).flat())], packs: Object.keys(packs), when: x(200) }
    const card: any = buildCreate(long, [], extra)
    assert.ok(card.ok && card.skillsOnCard, kind)
    inLimits(card, kind)
    assert.equal(arg(card, '--reports'), long.reports)
    const offer: any = buildOffer({ name: x(40), purpose: x(200), audience: x(80), never: x(200) }, extra)
    inLimits(offer, `${kind} offer`)
    assert.ok(told(offer).includes(RULES_LINE))
  }
  // Orca’s own templates, with the fields left for Orca to fill.
  for (const t of BUILTIN_TEMPLATES) {
    const card: any = buildCreate({ name: 'Built', purpose: 'Does invented work.', template: t.id, coding: true }, [t.id], { skills: SHIPPED })
    assert.ok(card.ok, t.id)
    inLimits(card, t.id)
  }
  const over: any = buildCreate({ name: 'Built', purpose: 'p', template: 'release', reports: x(200), coding: true }, ['release'], {})
  assert.equal(over.ok, false)
  assert.equal(over.field, 'reports')
})

test('every card the running plugin builds fits, its files are written, and its skills can all be added', async () => {
  const home = temp()
  const defaults = createDefaults({ home, execPath: process.execPath, probe: async () => true })
  await (await defaults.plan({ key: 'pack', id: 'core', value: SHIPPED.slice(0, 30) })).exec()
  await (await defaults.plan({ key: 'chart', id: 'software-factory', value: 'x'.repeat(2000) })).exec()
  const run = async (args: string[]) => JSON.stringify({ ok: true, result: args[0] === 'bot' ? { bots: [{ id: 'id-a', name: 'Alpha' }] } : args[0] === 'agent' ? [] : {} })
  const worker = await mountWorker({ default: createActivate({ home, run, defaults, read: async () => { throw new Error('unused') } }) }, { host: mockHost({}) })
  const all: any = await worker.request('skills.read')
  const built: any = await worker.request('create.build', { name: 'Maker', purpose: 'Makes invented things.', skills: SHIPPED, packs: ['core'] })
  const offered: any = await worker.request('offer.build', { name: 'Maker', purpose: 'Makes invented things.', audience: 'me', never: 'publish' })
  const handed: any = await worker.request('handoff.build', { form: { name: 'Maker', purpose: 'Makes invented things.', skills: SHIPPED, packs: ['core'] }, skillNames: [] })
  const live = defaults.paths.live
  const setups = read(join(live, 'setups.md'))
  const commands = [all.shipwright.text.split('\n\n')[1], built.command, offered.command, handed.text.split('\n\n')[1], ...setups.match(/^orca bot create .*$/gm)!]
  // A bot in two setups is listed in both.
  assert.equal(commands.length, 4 + DEFAULTS.setups.flatMap((s: any) => s.bots).length)
  for (const [i, command] of commands.entries()) {
    for (const [field, max] of Object.entries(CARD_LIMITS)) {
      const value = new RegExp(`--${field} ('([^']*)'|\\S+)`).exec(command)
      assert.ok(!value || (value[2] ?? value[1]).length <= (max as number), `command ${i}: --${field}`)
    }
    for (const [, file] of command.matchAll(/live\/(cards\/[a-z0-9-]+\.md)/g)) assert.ok(existsSync(join(live, file)), file)
    const does = /--does '([^']*)'/.exec(command)![1]
    const names = /add-skills ([a-z0-9 -]+)$/.exec(does)![1].split(' ')
    const dir = join(home, '.orca', 'bots', `bot${i}`)
    mkdirSync(join(dir, 'skills'), { recursive: true })
    writeFileSync(join(dir, 'bot.json'), JSON.stringify({ id: `id-bot${i}` }))
    writeFileSync(join(dir, 'SOUL.md'), `- Does: ${does}\n`)
    const added = await addSkills(names, { cwd: dir, home, source: live })
    assert.ok(added.added.length >= 4, `command ${i}`)
  }
  // packs.md gives the short name Shipwright uses when the names do not fit.
  assert.match(read(join(live, 'packs.md')), /core .*\[short name: list-[0-9a-f]{16}\]/)
  await worker.deactivate()
  rmSync(home, { recursive: true, force: true })
})

test('a skill list that changed after the card was approved adds nothing', async () => {
  const home = temp()
  const defaults = createDefaults({ home, execPath: process.execPath, probe: async () => true })
  await defaults.publish()
  const card: any = setupCard({ ...TEMPLATES.find((t) => t.id === 'bug-fixer'), does: 'x'.repeat(200) }, PACKS.huge, SHIPPED)
  await defaults.keep(card.files)
  const list = card.files.find((f: any) => f.dir === 'lists')
  const dir = join(home, '.orca', 'bots', 'fixer')
  mkdirSync(join(dir, 'skills'), { recursive: true })
  writeFileSync(join(dir, 'bot.json'), JSON.stringify({ id: 'id-fixer' }))
  writeFileSync(join(dir, 'SOUL.md'), `- Does: ${arg(card, '--does')}\n`)
  writeFileSync(join(defaults.paths.live, 'lists', list.name), 'unslop\n')
  await assert.rejects(addSkills([list.name.replace('.txt', '')], { cwd: dir, home, source: defaults.paths.live }), /missing or has changed/)
  assert.deepEqual(readdirSync(join(dir, 'skills')), [])
  rmSync(home, { recursive: true, force: true })
})
