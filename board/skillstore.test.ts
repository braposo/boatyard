import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readFileSync, readdirSync, symlinkSync, rmSync, lstatSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { buildCreate, PROOF_LINE, RULES_LINE } from './offer.mjs'
import { createStore, isName } from './skillstore.mjs'
import { createActivate } from '../worker.mjs'

// Everything here is synthetic: a temp "home" with invented bots and skills.
const CORE = ['in-your-own-words', 'principle-prove-it-works', 'unslop', 'reflect', 'sync-memory']
const skill = (dir: string, name: string, desc = 'A made-up skill.') => {
  mkdirSync(join(dir, name), { recursive: true })
  writeFileSync(join(dir, name, 'SKILL.md'), `---\nname: ${name}\ndescription: ${desc}\n---\n\nBody.\n`)
  writeFileSync(join(dir, name, 'extra.txt'), 'x')
}
function fixture() {
  const home = mkdtempSync(join(tmpdir(), 'wb-'))
  const examples = join(home, 'examples')
  mkdirSync(examples)
  const bots = join(home, '.orca', 'bots')
  const mkBot = (folder: string, id: string, { skills = true, link = true } = {}) => {
    const h = join(bots, folder)
    mkdirSync(h, { recursive: true })
    writeFileSync(join(h, 'bot.json'), JSON.stringify({ id, name: 'ignored', agent: 'claude' }))
    for (const f of ['AGENTS.md', 'CLAUDE.md', 'SOUL.md']) writeFileSync(join(h, f), `${f} of ${folder}`)
    if (skills) mkdirSync(join(h, 'skills'))
    if (skills && link) {
      mkdirSync(join(h, '.claude'))
      symlinkSync(join(h, 'skills'), join(h, '.claude', 'skills'), 'junction')
    }
    return h
  }
  const alpha = mkBot('alpha', 'id-a')
  const beta = mkBot('beta', 'id-b')
  mkBot('nolink', 'id-c', { link: false })
  mkBot('noskills', 'id-d', { skills: false })
  mkBot('stranger', 'id-zzz')
  skill(join(alpha, 'skills'), 'alpha-skill')
  skill(join(home, '.claude', 'skills'), 'user-skill', 'Description of the user skill.')
  skill(join(examples, 'tpl', 'skills'), 'bundled')
  writeFileSync(join(examples, 'tpl', 'template.json'), JSON.stringify({ name: 'Example', template: 'release', purpose: 'Does an example.', skills: ['bundled', 'user-skill', 'missing'] }))
  const listed = [{ id: 'id-a', name: 'Alpha' }, { id: 'id-b', name: 'Beta' }, { id: 'id-c', name: 'Nolink' }, { id: 'id-d', name: 'Noskills' }]
  const calls: string[][] = []
  let handler: any = { id: 'id-a', name: 'Alpha' }
  const store = createStore({ home, examples, listBots: async () => listed, getHandler: async () => handler, })
  const snap = () => ['alpha', 'beta'].flatMap((b) => ['AGENTS.md', 'CLAUDE.md', 'SOUL.md', 'bot.json'].map((f) => readFileSync(join(bots, b, f), 'utf8'))).join('|')
  return { home, examples, bots, alpha, beta, store, calls, snap, setHandler: (h: any) => (handler = h), done: () => rmSync(home, { recursive: true, force: true }) }
}
const run = async (store: any, input: any) => {
  const p = await store.plan(input)
  return { p, result: await p.exec() }
}
const refused = async (store: any, input: any, code?: string) => {
  try {
    await store.plan(input)
  } catch (e: any) {
    assert.ok(e && e.userMessage, 'a user message')
    if (code) assert.equal(e.code, code)
    return
  }
  assert.fail('should have been refused: ' + JSON.stringify(input))
}

test('reads bots from Orca’s own list, their homes by id, a library and templates', async () => {
  const f = fixture()
  const all: any = await f.store.readAll()
  assert.deepEqual(all.bots.map((b: any) => [b.name, b.writable]), [['Alpha', true], ['Beta', true], ['Nolink', false], ['Noskills', false]])
  assert.deepEqual(all.bots[0].on.map((s: any) => s.name), ['alpha-skill'])
  assert.equal(all.bots[0].on[0].description, 'A made-up skill.')
  assert.ok(all.library.some((l: any) => l.id === 'user-claude:user-skill' && l.description.startsWith('Description')))
  const t = all.templates[0]
  assert.equal(t.builtin, 'release')
  assert.deepEqual(all.core.map((s: any) => s.name), CORE)
  assert.deepEqual(t.skills.map((s: any) => [s.name, !!s.id]), [...CORE.map((n) => [n, true]), ['bundled', true], ['user-skill', true], ['missing', false]])
  assert.ok(!JSON.stringify(all).includes(f.home), 'no paths leave the worker')
  f.done()
})

test('add copies a skill into a bot, never touching Orca-managed files or the original', async () => {
  const f = fixture()
  const before = f.snap()
  const { p, result } = await run(f.store, { kind: 'skill.add', bot: 'beta', source: 'user-claude:user-skill' })
  assert.ok(p.summary.join('\n').includes('user-skill'))
  assert.ok(result.includes('Beta'))
  assert.ok(existsSync(join(f.beta, 'skills', 'user-skill', 'SKILL.md')) && existsSync(join(f.beta, 'skills', 'user-skill', 'extra.txt')))
  assert.ok(existsSync(join(f.home, '.claude', 'skills', 'user-skill', 'SKILL.md')), 'original stays')
  assert.equal(f.snap(), before)
  assert.deepEqual(readdirSync(join(f.beta, 'skills')), ['user-skill'], 'no temporary folder is left in skills')
  await refused(f.store, { kind: 'skill.add', bot: 'beta', source: 'user-claude:user-skill' }, 'nothing')
  f.done()
})

test('turn off moves to skills-disabled, turn on moves back, nothing is deleted or overwritten', async () => {
  const f = fixture()
  await run(f.store, { kind: 'skill.remove', bot: 'alpha', skill: 'alpha-skill' })
  assert.ok(!existsSync(join(f.alpha, 'skills', 'alpha-skill')))
  assert.ok(existsSync(join(f.alpha, 'skills-disabled', 'alpha-skill', 'extra.txt')))
  const all: any = await f.store.readAll()
  assert.deepEqual(all.bots[0].off.map((s: any) => s.name), ['alpha-skill'])
  await refused(f.store, { kind: 'skill.remove', bot: 'alpha', skill: 'alpha-skill' }, 'missing')
  skill(join(f.alpha, 'skills'), 'alpha-skill')
  await refused(f.store, { kind: 'skill.enable', bot: 'alpha', skill: 'alpha-skill' }, 'exists')
  await refused(f.store, { kind: 'skill.add', bot: 'alpha', source: 'bot:alpha:alpha-skill' }, 'nothing')
  rmSync(join(f.alpha, 'skills', 'alpha-skill'), { recursive: true })
  await run(f.store, { kind: 'skill.enable', bot: 'alpha', skill: 'alpha-skill' })
  assert.ok(existsSync(join(f.alpha, 'skills', 'alpha-skill', 'SKILL.md')) && !existsSync(join(f.alpha, 'skills-disabled', 'alpha-skill')))
  f.done()
})

test('refuses names with .. or slashes, bad bots and sources outside the allowed folders', async () => {
  const f = fixture()
  for (const skillName of ['..', '../x', 'a/b', 'a\\b', '', '.hidden', 'a..b', 'x'.repeat(65), 'C:\\x', '/etc']) {
    await refused(f.store, { kind: 'skill.remove', bot: 'alpha', skill: skillName })
    await refused(f.store, { kind: 'skill.enable', bot: 'alpha', skill: skillName })
  }
  for (const bot of ['..', '../alpha', 'alpha/..', 'alpha\\..', '', 'nope', 'stranger']) await refused(f.store, { kind: 'skill.remove', bot, skill: 'alpha-skill' })
  for (const source of ['user-claude:..', 'user-claude:../x', 'user-claude:a/b', 'bot:..:x', 'bot:alpha:../../../bot.json', 'bot:alpha', 'template:example:..:x', 'template:other:tpl:bundled', 'C:\\Windows', '/etc/passwd', '', 'x:y:z:w:v', 5, null, 'user-claude:nothing']) {
    await refused(f.store, { kind: 'skill.add', bot: 'alpha', source })
  }
  for (const kind of ['', 'delete', 'skill.rm', undefined]) await refused(f.store, { kind, bot: 'alpha' })
  await refused(f.store, null)
  assert.ok(isName('good-name_1.x') && !isName('a..b') && !isName('a/b'))
  f.done()
})

test('refuses a bot without a skills folder or with an unlinked one, and a source link that escapes', async () => {
  const f = fixture()
  await refused(f.store, { kind: 'skill.add', bot: 'nolink', source: 'user-claude:user-skill' }, 'read_only')
  await refused(f.store, { kind: 'skill.add', bot: 'noskills', source: 'user-claude:user-skill' }, 'read_only')
  const outside = join(f.home, 'outside')
  skill(outside, 'secret')
  try {
    symlinkSync(join(outside, 'secret'), join(f.home, '.claude', 'skills', 'escape'), 'junction')
    await refused(f.store, { kind: 'skill.add', bot: 'alpha', source: 'user-claude:escape' }, 'outside')
  } catch (e: any) {
    if (e && e.code === 'EPERM') return f.done()
    throw e
  }
  f.done()
})

test('refuses to copy a skill that contains a link or is too large', async () => {
  const f = fixture()
  const dir = join(f.home, '.claude', 'skills')
  skill(dir, 'linky')
  let linked = true
  try {
    symlinkSync(join(f.home, 'examples'), join(dir, 'linky', 'sneaky'), 'junction')
  } catch {
    linked = false
  }
  if (linked) await refused(f.store, { kind: 'skill.add', bot: 'alpha', source: 'user-claude:linky' }, 'has_link')
  skill(dir, 'big')
  writeFileSync(join(dir, 'big', 'huge.bin'), Buffer.alloc(5 * 1024 * 1024 + 1))
  await refused(f.store, { kind: 'skill.add', bot: 'alpha', source: 'user-claude:big' }, 'too_big')
  assert.ok(!existsSync(join(f.alpha, 'skills', 'big')) && !existsSync(join(f.alpha, 'skills', 'linky')))
  skill(dir, 'nodoc')
  rmSync(join(dir, 'nodoc', 'SKILL.md'))
  await refused(f.store, { kind: 'skill.add', bot: 'alpha', source: 'user-claude:nodoc' }, 'no_skill_file')
  f.done()
})

test('template apply adds several skills, skipping those already there', async () => {
  const f = fixture()
  const { p } = await run(f.store, { kind: 'template.apply', bot: 'beta', sources: ['template:example:tpl:bundled', 'user-claude:user-skill', 'bot:alpha:alpha-skill'] })
  assert.equal(p.summary.filter((l: string) => l.startsWith('  +')).length, 3)
  assert.deepEqual(readdirSync(join(f.beta, 'skills')).sort(), ['alpha-skill', 'bundled', 'user-skill'])
  await refused(f.store, { kind: 'template.apply', bot: 'beta', sources: [] })
  f.done()
})

test('the request text carries one exact create command for the chosen bot and sends nothing', async () => {
  const f = fixture()
  const form = { name: 'New Bot', purpose: 'Does an invented job.', template: 'release', watches: '', does: 'Never: publish', reports: '' }
  const r: any = await f.store.handoff({ form, skillNames: ['bundled', 'user-skill', '../bad'] })
  assert.equal(r.handler, 'Alpha')
  assert.ok(r.text.includes("orca bot create --offer --name 'New Bot' --purpose 'Does an invented job.' --template release --does 'Never: publish'"))
  assert.ok(r.text.includes('bundled, user-skill') && !r.text.includes('bad'))
  assert.deepEqual(f.calls, [], 'no process is run')
  f.setHandler(null)
  for (const [form2, code] of [[form, 'no_handler']] as any) {
    try { await f.store.handoff({ form: form2, skillNames: [] }); assert.fail('refused') } catch (e: any) { assert.equal(e.code, code) }
  }
  f.setHandler({ id: 'id-a', name: 'Alpha' })
  for (const bad of [{ ...form, template: 'not-a-template' }, { ...form, name: "x'; rm -rf" }, null]) {
    try { await f.store.handoff({ form: bad, skillNames: [] }); assert.fail('refused') } catch (e: any) { assert.equal(e.code, 'bad_form') }
  }
  f.done()
})

test('a template saved under the old name is still listed and its skill can be added, and is left where it is', async () => {
  const f = fixture()
  const dir = join(f.home, '.orca', 'watchbuoy', 'templates', 'kept-one')
  mkdirSync(join(dir, 'skills', 'kept-skill'), { recursive: true })
  writeFileSync(join(dir, 'template.json'), JSON.stringify({ name: 'Kept one', purpose: 'Saved before the rename.', skills: ['kept-skill'] }))
  writeFileSync(join(dir, 'skills', 'kept-skill', 'SKILL.md'), '---\nname: kept-skill\ndescription: Invented.\n---\n')
  const all: any = await f.store.readAll()
  const found = all.templates.find((x: any) => x.name === 'Kept one')
  assert.equal(found.source, 'mine')
  assert.ok((await f.store.resolveSource(found.skills.find((s: any) => s.name === 'kept-skill').id)).dir.endsWith('kept-skill'))
  assert.ok(readFileSync(join(dir, 'template.json'), 'utf8').includes('Kept one'))
  f.done()
})

test('save writes only a new template.json in the local templates folder and never overwrites', async () => {
  const f = fixture()
  const form = { name: 'My Helper', purpose: 'Does an invented job.', template: '', watches: '', does: '', reports: '' }
  await run(f.store, { kind: 'template.save', form, skillNames: ['user-skill', '../bad'] })
  const file = join(f.home, '.orca', 'boatyard', 'templates', 'my-helper', 'template.json')
  const saved = JSON.parse(readFileSync(file, 'utf8'))
  assert.equal(saved.name, 'My Helper')
  assert.deepEqual(saved.skills, ['user-skill'])
  const all: any = await f.store.readAll()
  assert.ok(all.templates.some((t: any) => t.source === 'mine' && t.name === 'My Helper'))
  await refused(f.store, { kind: 'template.save', form, skillNames: [] }, 'exists')
  await refused(f.store, { kind: 'template.save', form: { ...form, name: '..' }, skillNames: [] })
  f.done()
})

const botList = JSON.stringify({ ok: true, result: { bots: [{ id: 'id-a', name: 'Alpha' }, { id: 'id-b', name: 'Beta' }] } })
const oneBot = JSON.stringify({ ok: true, result: { bots: [{ id: 'id-a', name: 'Alpha' }] } })

test('the panel can only apply a planned change, once, with its token', async () => {
  const f = fixture()
  const host = mockHost({})
  const worker = await mountWorker({ default: createActivate({ home: f.home, examples: f.examples, run: async () => botList }) }, { host })
  const bad: any = await worker.request('action.apply', { token: 'made-up' })
  assert.equal(bad.ok, false)
  const planned: any = await worker.request('action.plan', { kind: 'skill.remove', bot: 'alpha', skill: 'alpha-skill' })
  assert.equal(planned.ok, true)
  assert.ok(existsSync(join(f.alpha, 'skills', 'alpha-skill')), 'planning writes nothing')
  const applied: any = await worker.request('action.apply', { token: planned.token })
  assert.equal(applied.ok, true)
  assert.ok(existsSync(join(f.alpha, 'skills-disabled', 'alpha-skill')))
  const again: any = await worker.request('action.apply', { token: planned.token })
  assert.equal(again.ok, false)
  const refusedPlan: any = await worker.request('action.plan', { kind: 'skill.remove', bot: '../alpha', skill: 'x' })
  assert.equal(refusedPlan.ok, false)
  assert.ok(!JSON.stringify(refusedPlan).includes(f.home))
  await worker.deactivate()
  f.done()
})

test('handler bot: defaults to the only bot, otherwise must be chosen, and is remembered', async () => {
  const f = fixture()
  const solo = await mountWorker({ default: createActivate({ home: f.home, examples: f.examples, run: async () => oneBot }) }, { host: mockHost({}) })
  const one: any = await solo.request('skills.read')
  assert.equal(one.handler.chosen, 'id-a')
  await solo.deactivate()
  const host = mockHost({})
  const worker = await mountWorker({ default: createActivate({ home: f.home, examples: f.examples, run: async () => botList }) }, { host })
  const none: any = await worker.request('skills.read')
  assert.equal(none.handler.chosen, null)
  assert.deepEqual(none.handler.choices.map((c: any) => c.name), ['Alpha', 'Beta'])
  const noSend: any = await worker.request('handoff.build', { form: { name: 'X', purpose: 'Y' }, skillNames: [] })
  assert.equal(noSend.ok, false)
  assert.equal(((await worker.request('handler.set', { id: 'id-nope' })) as any).ok, false)
  assert.equal(((await worker.request('handler.set', { id: 'id-b' })) as any).ok, true)
  assert.deepEqual(host.data().storage, { handlerBot: 'id-b' })
  const set: any = await worker.request('skills.read')
  assert.equal(set.handler.chosen, 'id-b')
  await worker.deactivate()
  f.done()
})

test('Bug Fixer, Verifier and Gardener ship with their bundled skills, the default rules and proof where they write code', async () => {
  const home = mkdtempSync(join(tmpdir(), 'wb-'))
  // A bot with a skill of the same name must not replace the bundled one.
  skill(join(home, '.orca', 'bots', 'alpha', 'skills'), 'principle-prove-it-works')
  writeFileSync(join(home, '.orca', 'bots', 'alpha', 'bot.json'), JSON.stringify({ id: 'id-a' }))
  const store = createStore({ home, listBots: async () => [{ id: 'id-a', name: 'Alpha' }] })
  const all: any = await store.readAll()
  const get = (name: string) => all.templates.find((t: any) => t.source === 'example' && t.name === name)
  for (const [name, coding, skills] of [
    ['Bug Fixer', true, [...CORE, 'poteto-mode', 'how', 'architect', 'blast-radius', 'create-verification-skill']],
    ['Verifier', false, [...CORE, 'how', 'why', 'blast-radius']],
    ['Gardener', true, [...CORE, 'poteto-mode', 'how', 'architect', 'blast-radius', 'create-verification-skill']]
  ] as const) {
    const t = get(name)
    assert.ok(t, name)
    assert.equal(!!t.coding, coding, name)
    assert.equal(t.watches, '', 'no schedule and nothing watched')
    assert.deepEqual(t.skills.map((s: any) => [s.name, s.id]), skills.map((s) => [s, `bundled:${s}`]), name)
    const names = t.skills.map((s: any) => s.name)
    const built = buildCreate({ ...t, template: '', coding }, [], { suggestion: null, skills: names, packs: ['core', ...t.packs], when: t.when })
    assert.ok(built.ok, `${name}: ${(built as any).message}`)
    assert.equal((built as any).skillsOnCard, true, name)
    const arg = (flag: string) => (built as any).argv[(built as any).argv.indexOf(flag) + 1]
    const all = [arg('--does'), ...(built as any).files.map((f: any) => f.text)].join(' ')
    assert.equal(all.includes(PROOF_LINE), coding, name)
    assert.ok(arg('--does').length <= 500, `${name}: ${arg('--does').length}`)
    assert.ok(all.includes(t.when) && arg('--does').endsWith(`add-skills ${names.join(' ')}`), name)
    assert.ok(all.includes(RULES_LINE), name)
    assert.equal(arg('--reports'), t.reports, name)
  }
  rmSync(home, { recursive: true, force: true })
})
