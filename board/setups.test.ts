import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { createActivate } from '../worker.mjs'
import { addSkills } from '../bundled/add-skills.mjs'
import { BUNDLED, EXAMPLES, createDefaults, setupCard } from './defaults.mjs'

// All names and data here are invented.
const temp = () => mkdtempSync(join(tmpdir(), 'bs-'))
const read = (p: string) => readFileSync(p, 'utf8')
const json = (p: string) => JSON.parse(read(p))
const DEFAULTS = json(join(BUNDLED, 'defaults.json'))
const SHIPPED = readdirSync(join(BUNDLED, 'skills')).filter((n) => !n.startsWith('_'))
const FACTORY = DEFAULTS.setups[0]

test('every bot in a setup gets a card with the rules, the chart and all its skills, within Orca’s limits', async () => {
  assert.deepEqual(FACTORY.bots.filter((b: any) => b.start).map((b: any) => b.template), ['engineering-lead', 'verifier'])
  const home = temp()
  const defaults = createDefaults({ home, execPath: process.execPath, probe: async () => true })
  await defaults.publish()
  for (const bot of FACTORY.bots) {
    const t = json(join(EXAMPLES, bot.template, 'template.json'))
    const card: any = setupCard(t, DEFAULTS.packs, SHIPPED)
    assert.ok(card.ok && card.skillsOnCard, `${t.name}: skills fit on the card`)
    const arg = (flag: string) => (card.argv.includes(flag) ? card.argv[card.argv.indexOf(flag) + 1] : '')
    assert.ok(arg('--does').length <= 500 && arg('--watches').length <= 300, `${t.name}: within limits`)
    assert.match(arg('--reports'), /live\/setups\.md.*live\/rules\.md/)
    // The new bot, made from that card, can add every skill the card lists.
    const dir = join(home, '.orca', 'bots', bot.template)
    mkdirSync(join(dir, 'skills'), { recursive: true })
    writeFileSync(join(dir, 'bot.json'), JSON.stringify({ id: `id-${bot.template}` }))
    writeFileSync(join(dir, 'SOUL.md'), `- Watches: ${arg('--watches')}\n- Does: ${arg('--does')}\n`)
    const listed = /add-skills ([a-z0-9 -]+)/.exec(read(join(dir, 'SOUL.md')))![1].trim().split(' ')
    for (const core of DEFAULTS.packs.core) assert.ok(listed.includes(core), `${t.name}: ${core}`)
    await addSkills(listed, { cwd: dir, home, source: defaults.paths.live })
    for (const n of listed) assert.ok(existsSync(join(dir, 'skills', n, 'SKILL.md')), `${t.name}: ${n}`)
  }
  const md = read(join(defaults.paths.live, 'setups.md'))
  assert.ok(md.includes(FACTORY.chart))
  assert.match(md, /Preselected: Engineering Lead, Verifier\. Can be added later: Bug Fixer, Gardener\./)
  assert.equal(md.match(/orca bot create --offer/g)!.length, 4)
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
