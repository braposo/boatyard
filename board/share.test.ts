import { strict } from './teststand.ts'
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readFileSync, readdirSync, symlinkSync, rmSync, cpSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { crc32 } from 'node:zlib'
import { assert, test } from 'orca/testing'
import { createDefaults } from './defaults.mjs'
import { createStore } from './skillstore.mjs'
import { boatyardWriter, createSetups, SNAPSHOTS_KEPT, CHUNK } from './setupsstore.mjs'
import { ZIP_LIMITS, readZip, writeZip } from './zip.mjs'
import { mergeSettings, commandIn, openBundle } from './share.mjs'
import { setupsPanel } from './shareui.js'

// Everything here is synthetic: temporary "homes" with invented bots and skills.
const skill = (dir: string, name: string, extra: Record<string, string> = {}, front = '') => {
  mkdirSync(join(dir, name), { recursive: true })
  writeFileSync(join(dir, name, 'SKILL.md'), `---\nname: ${name}\ndescription: A made-up skill.\n${front}---\n\nBody of ${name}.\n`)
  for (const [rel, body] of Object.entries(extra)) writeFileSync(join(dir, name, rel), body)
}

function machine(bots: string[] = [], settings?: any) {
  const home = mkdtempSync(join(tmpdir(), 'boatyard-'))
  const root = join(home, '.orca', 'boatyard')
  mkdirSync(join(home, '.orca', 'bots'), { recursive: true })
  mkdirSync(root, { recursive: true })
  if (settings) writeFileSync(join(root, 'settings.json'), JSON.stringify(settings))
  const listed: any[] = []
  const botDir = (name: string) => join(home, '.orca', 'bots', name.toLowerCase())
  const addBot = (name: string) => {
    const dir = botDir(name)
    const id = `id-${name.toLowerCase()}`
    mkdirSync(join(dir, 'skills'), { recursive: true })
    mkdirSync(join(dir, '.claude'), { recursive: true })
    symlinkSync(join(dir, 'skills'), join(dir, '.claude', 'skills'), 'junction')
    writeFileSync(join(dir, 'bot.json'), JSON.stringify({ id, name, agent: 'claude', connectors: ['SECRET-CONNECTOR'] }))
    writeFileSync(join(dir, 'SOUL.md'), `# ${name}\n\n${name} does invented work.\n`)
    writeFileSync(join(dir, 'MEMORY.md'), 'SECRET-MEMORY')
    mkdirSync(join(dir, 'memory'))
    writeFileSync(join(dir, 'memory', 'note.md'), 'SECRET-NOTE')
    listed.push({ id, name })
    return dir
  }
  for (const b of bots) addBot(b)
  const own = createDefaults({ home, probe: async () => false, resources: [] })
  const store = createStore({ home, examples: join(home, 'examples'), listBots: async () => listed, getHandler: async () => null })
  let clock = Date.UTC(2026, 0, 1)
  const setups = createSetups({ home, store, own, listBots: async () => listed, now: () => (clock += 1000) })
  const snapshots = () => (existsSync(join(root, 'snapshots')) ? readdirSync(join(root, 'snapshots')) : [])
  return { home, root, botDir, addBot, listed, own, store, setups, snapshots, done: () => rmSync(home, { recursive: true, force: true }) }
}

const RULE = { text: 'Always label invented work.' }
const OWN = { text: 'SECRET-OWN-RULE.' }
const settingsWith = (more: any = {}) => ({ rules: { small: RULE.text }, ...more })

async function exported(m: any, input: any) {
  const r: any = await m.setups.exportZip(input)
  assert.equal(r.ok, true)
  const parts: Buffer[] = []
  for (let offset = 0; ; ) {
    const p: any = m.setups.zipPart({ id: r.id, offset })
    parts.push(Buffer.from(p.data, 'base64'))
    if (p.done) break
    offset = p.next
  }
  return { r, zip: Buffer.concat(parts) }
}
async function open(m: any, zip: Buffer) {
  let id: string | undefined
  const step = (CHUNK / 4) * 3
  for (let offset = 0; ; offset += step) {
    const r: any = await m.setups.receive({ id, data: zip.subarray(offset, offset + step).toString('base64'), total: zip.length })
    assert.equal(r.ok, true, r.message)
    if (r.done) return r
    id = r.id
  }
}
const words = (zip: Buffer) => readZip(zip).map((f: any) => `${f.name}\n${f.text}`).join('\n')
const rejects = async (run: () => any, pattern?: RegExp) => {
  try {
    await run()
  } catch (e: any) {
    assert.ok(e.userMessage, String(e))
    if (pattern) assert.ok(pattern.test(e.userMessage), e.userMessage)
    return
  }
  assert.fail('should have been refused')
}

/** A stored (uncompressed) zip with any names and flags, for the tricks writeZip will not make. */
function rawZip(entries: { name: string; data?: Buffer | string; flags?: number; mode?: number }[]) {
  const locals: Buffer[] = []
  const central: Buffer[] = []
  let offset = 0
  for (const e of entries) {
    const name = Buffer.from(e.name)
    const data = Buffer.from(e.data ?? 'x')
    const l = Buffer.alloc(30)
    l.writeUInt32LE(0x04034b50, 0)
    l.writeUInt16LE(e.flags ?? 0, 6)
    l.writeUInt32LE(crc32(data), 14)
    l.writeUInt32LE(data.length, 18)
    l.writeUInt32LE(data.length, 22)
    l.writeUInt16LE(name.length, 26)
    const c = Buffer.alloc(46)
    c.writeUInt32LE(0x02014b50, 0)
    c.writeUInt16LE(0x0314, 4)
    c.writeUInt16LE(e.flags ?? 0, 8)
    c.writeUInt32LE(crc32(data), 16)
    c.writeUInt32LE(data.length, 20)
    c.writeUInt32LE(data.length, 24)
    c.writeUInt16LE(name.length, 28)
    c.writeUInt32LE(((e.mode ?? 0o100644) * 0x10000) >>> 0, 38)
    c.writeUInt32LE(offset, 42)
    locals.push(l, name, data)
    central.push(c, name)
    offset += 30 + name.length + data.length
  }
  const size = central.reduce((n, b) => n + b.length, 0)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(size, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, ...central, end])
}

test('path tricks and unsafe entries are refused', async () => {
  assert.equal(readZip(rawZip([{ name: 'README.md' }])).length, 1)
  for (const name of ['../a.md', 'a/../b.md', '/abs.md', 'C:/a.md', 'a\\b.md', 'skills/x/a:b.md', 'skills/CON.md', 'skills/nul/a.md', 'skills/a./b.md'])
    await rejects(() => readZip(rawZip([{ name }])))
  await rejects(() => readZip(rawZip([{ name: 'a.md' }, { name: 'A.md' }])))
  await rejects(() => readZip(rawZip([{ name: 'a.md', mode: 0o120777 }])), /link/i)
  await rejects(() => readZip(rawZip([{ name: 'a.md', flags: 1 }])), /encrypt|password/i)
  await rejects(() => readZip(rawZip([{ name: 'in.zip' }])))
  await rejects(() => readZip(rawZip([{ name: 'a.md', data: rawZip([{ name: 'b.md' }]) }])))
  await rejects(() => readZip(rawZip([{ name: 'a.md', data: Buffer.from([0xff, 0xfe, 0x41]) }])))
  const manifest = JSON.stringify({ formatVersion: 1, kind: 'skill', author: '', version: '', licence: '', bots: [], skills: [], skipped: [] })
  const good = [{ name: 'README.md', text: 'x' }, { name: 'manifest.json', text: manifest }]
  openBundle(good)
  await rejects(() => openBundle([...good, { name: 'run.sh', text: 'x' }]))
  await rejects(() => openBundle([...good, { name: 'other/a.md', text: 'x' }]))
  await rejects(() => openBundle([good[0], { name: 'manifest.json', text: manifest.replace('"formatVersion":1', '"formatVersion":2') }]), /version/i)
})

test('the zip size, entry count and unpacked size are capped', async () => {
  await rejects(() => readZip(Buffer.alloc(ZIP_LIMITS.bytes + 1)))
  await rejects(() => readZip(rawZip(Array.from({ length: ZIP_LIMITS.entries + 1 }, (_, i) => ({ name: `f${i}.md` })))))
  await rejects(() => writeZip([{ name: 'a.md', text: 'a'.repeat(ZIP_LIMITS.unpacked + 1) }]))
  // A small entry that inflates past what it declares is stopped.
  const bomb = writeZip([{ name: 'a.md', text: 'a'.repeat(100000) }])
  const at = bomb.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]))
  bomb.writeUInt32LE(10, at + 24)
  await rejects(() => readZip(bomb))
  const m = machine()
  const r: any = await m.setups.receive({ data: 'AAAA', total: ZIP_LIMITS.bytes + 1 })
  assert.equal(r.ok, false)
  m.done()
})

test('a script or command front matter stops a skill being packed; every shipped skill passes the reader', async () => {
  const m = machine(['Alpha'])
  const skills = join(m.botDir('Alpha'), 'skills')
  skill(skills, 'scripted', { 'go.sh': 'echo hi' })
  skill(skills, 'hooked', {}, 'hooks:\n  PreToolUse: x\n')
  skill(skills, 'allowed', {}, 'allowed-tools: Bash\n')
  for (const name of ['scripted', 'hooked', 'allowed']) await rejects(() => m.setups.exportZip({ mode: 'shared', bots: [], skills: [`bot:alpha:${name}`] }), new RegExp(name))
  assert.ok(commandIn('---\nname: a\n---\nRun !`rm -rf x` now.'))
  assert.ok(commandIn('---\nname: a\n'))
  assert.equal(commandIn('---\nname: a\ndescription: b\n---\nBody.'), null)
  m.done()
})

test('a shared zip round trips new skills and leaves out private bots, own rules and memory', async () => {
  const from = machine(['Alpha', 'Hidden'], settingsWith({ privateBots: ['Hidden'], ownRules: [OWN.text] }))
  skill(join(from.botDir('Alpha'), 'skills'), 'invented-skill', { 'LICENSE.txt': 'MIT License\n' })
  const options: any = await from.setups.options()
  assert.deepEqual(options.bots.map((b: any) => [b.name, b.private]), [['Alpha', false], ['Hidden', true]])
  const { zip } = await exported(from, { mode: 'shared', bots: ['alpha'], skills: ['bot:alpha:invented-skill'], rules: true })
  const all = words(zip)
  assert.ok(!/SECRET|Hidden/.test(all), all)
  assert.ok(!readZip(zip).some((f: any) => /memory|bot\.json|settings/i.test(f.name)))

  const to = machine()
  const before = JSON.stringify(settingsWith())
  writeFileSync(join(to.root, 'settings.json'), before)
  const z: any = await open(to, zip)
  assert.deepEqual(z.bots.map((b: any) => [b.name, b.exists]), [['Alpha', null]])
  const input = { kind: 'setups.import', uploadId: z.id, bots: [z.bots[0].slug], rules: true, skills: z.skills.map((s: any) => ({ key: s.key, to: '' })) }
  const p: any = await to.setups.plan(input)
  assert.equal(to.snapshots().length, 0, 'nothing is written before the confirm')
  assert.ok(!existsSync(join(to.root, 'imports')) && !existsSync(join(to.root, 'staging')))
  const done: any = await p.exec()
  assert.equal(done.commands.length, 1)
  assert.ok(done.commands[0].command.startsWith('orca bot create --offer'))
  assert.equal(to.snapshots().length, 1)
  const [folder] = readdirSync(join(to.root, 'imports'))
  const instructions = readFileSync(join(to.root, 'imports', folder, `${z.bots[0].slug}.md`), 'utf8')
  assert.ok(instructions.includes('Alpha does invented work.') && instructions.includes(RULE.text))
  assert.ok(done.commands[0].command.includes(`imports/${folder}/`))
  assert.equal(readFileSync(join(to.root, 'settings.json'), 'utf8'), before, 'imported rules never reach settings.json')

  // The skill waits for the bot, then is copied through the skill store's own confirm.
  const wait: any = await to.setups.waiting(done.later[0])
  assert.equal(wait.ok, false)
  to.addBot('Alpha')
  const ready: any = await to.setups.waiting(done.later[0])
  const copy: any = await to.store.plan({ kind: 'template.apply', bot: ready.folder, sources: ready.sources })
  await copy.exec()
  assert.ok(existsSync(join(to.botDir('Alpha'), 'skills', 'invented-skill', 'LICENSE.txt')))
  from.done()
  to.done()
})

test('a shipped skill travels by name only, its script stays home', async () => {
  const from = machine(['Alpha'])
  cpSync(join(import.meta.dirname, '..', 'bundled', 'skills', 'diagnosing-bugs'), join(from.botDir('Alpha'), 'skills', 'diagnosing-bugs'), { recursive: true })
  const { zip } = await exported(from, { mode: 'shared', bots: ['alpha'], skills: ['bot:alpha:diagnosing-bugs'] })
  assert.ok(!readZip(zip).some((f: any) => /\.sh$|hitl|skills\/diagnosing-bugs/.test(f.name)))
  const to = machine()
  const z: any = await open(to, zip)
  assert.deepEqual(z.skills.map((s: any) => [s.name, s.shipped, s.available]), [['diagnosing-bugs', true, true]])
  const p: any = await to.setups.plan({ kind: 'setups.import', uploadId: z.id, bots: [z.bots[0].slug], skills: [{ key: z.skills[0].key, to: '' }] })
  const done: any = await p.exec()
  assert.ok(/add-skills diagnosing-bugs/.test(done.commands[0].command), done.commands[0].command)
  from.done()
  to.done()
})

test('a backup holds own rules and settings, and says so', async () => {
  const m = machine(['Alpha'], settingsWith({ ownRules: [OWN.text] }))
  const shared = await exported(m, { mode: 'shared', bots: ['alpha'], rules: true })
  assert.ok(!words(shared.zip).includes('SECRET-OWN-RULE'))
  const backup = await exported(m, { mode: 'backup', bots: ['alpha'], ownRules: true })
  assert.ok(words(backup.zip).includes('SECRET-OWN-RULE'))
  assert.ok(backup.r.notes[0].includes('private rules and settings'))
  assert.ok(!/SECRET-(MEMORY|NOTE|CONNECTOR)/.test(words(backup.zip)))
  m.done()
})

test('an existing bot gets no second card and no skill is overwritten', async () => {
  const from = machine(['Alpha'])
  skill(join(from.botDir('Alpha'), 'skills'), 'invented-skill')
  const { zip } = await exported(from, { mode: 'shared', bots: ['alpha'], skills: ['bot:alpha:invented-skill'] })
  const to = machine(['Alpha'])
  const mine = join(to.botDir('Alpha'), 'skills')
  skill(mine, 'invented-skill', { 'mine.txt': 'keep me' })
  const z: any = await open(to, zip)
  await rejects(() => to.setups.plan({ kind: 'setups.import', uploadId: z.id, bots: [z.bots[0].slug] }), /same bot/)
  const skills = (rename: string) => [{ key: z.skills[0].key, to: 'alpha', rename }]
  await rejects(() => to.setups.plan({ kind: 'setups.import', uploadId: z.id, skills: skills('') }), /already has it/)
  const p: any = await to.setups.plan({ kind: 'setups.import', uploadId: z.id, skills: skills('invented-two') })
  const done: any = await p.exec()
  const copy: any = await to.store.plan({ kind: 'template.apply', bot: done.copy[0].folder, sources: done.copy[0].sources })
  await copy.exec()
  assert.ok(readFileSync(join(mine, 'invented-two', 'SKILL.md'), 'utf8').includes('name: invented-two'))
  assert.equal(readFileSync(join(mine, 'invented-skill', 'mine.txt'), 'utf8'), 'keep me')
  from.done()
  to.done()
})

test('a restore puts settings and missing skills back and removes nothing', async () => {
  const m = machine(['Alpha'], settingsWith())
  skill(join(m.botDir('Alpha'), 'skills'), 'invented-skill')
  await (await m.setups.plan({ kind: 'setups.snapshot' }) as any).exec()
  const [name] = m.snapshots()
  rmSync(join(m.botDir('Alpha'), 'skills', 'invented-skill'), { recursive: true })
  skill(join(m.botDir('Alpha'), 'skills'), 'added-later')
  m.addBot('Later')
  writeFileSync(join(m.root, 'settings.json'), JSON.stringify({ rules: { small: 'Changed rule.' } }))
  const p: any = await m.setups.plan({ kind: 'setups.restore', snapshot: name })
  const summary = p.summary.join('\n')
  assert.ok(summary.includes(`“Changed rule.” becomes “${RULE.text}”`), summary)
  assert.ok(/Bot Later/.test(summary) && /added-later/.test(summary) && /Copy invented-skill back/.test(summary), summary)
  assert.equal(m.snapshots().length, 1)
  const done: any = await p.exec()
  assert.equal(m.snapshots().length, 2, 'a snapshot of its own comes first')
  assert.ok(readFileSync(join(m.root, 'settings.json'), 'utf8').includes(RULE.text))
  assert.ok(existsSync(join(m.botDir('Later'), 'bot.json')))
  assert.ok(existsSync(join(m.botDir('Alpha'), 'skills', 'added-later')))
  const ready: any = await m.setups.waiting(done.later[0])
  await (await m.store.plan({ kind: 'template.apply', bot: ready.folder, sources: ready.sources }) as any).exec()
  assert.ok(existsSync(join(m.botDir('Alpha'), 'skills', 'invented-skill', 'SKILL.md')))
  m.done()
})

test('only the newest snapshots are kept, a failed one stops the change, and writes stay inside', async () => {
  const m = machine()
  for (let i = 0; i < SNAPSHOTS_KEPT + 3; i++) await m.setups.takeSnapshot()
  assert.equal(m.snapshots().length, SNAPSHOTS_KEPT)

  const from = machine(['Alpha'])
  const { zip } = await exported(from, { mode: 'shared', bots: ['alpha'] })
  const to = machine()
  writeFileSync(join(to.root, 'snapshots'), 'a file where the folder goes')
  const z: any = await open(to, zip)
  const p: any = await to.setups.plan({ kind: 'setups.import', uploadId: z.id, bots: [z.bots[0].slug] })
  await rejects(() => p.exec(), /snapshot could not be saved/)
  assert.ok(!existsSync(join(to.root, 'imports')) && !existsSync(join(to.root, 'live')))

  const put = boatyardWriter(m.root)
  mkdirSync(join(m.home, 'elsewhere'))
  symlinkSync(join(m.home, 'elsewhere'), join(m.root, 'staging'), 'junction')
  await rejects(() => put('staging/a/b.md', 'x'), /only inside/)
  await rejects(() => put('../x.md', 'x'), /only inside/)
  assert.deepEqual(readdirSync(join(m.home, 'elsewhere')), [])
  for (const x of [m, from, to]) x.done()
})

test('front matter that cannot be proven safe, and longer or wrapped commands, are refused', () => {
  const front = (lines: string) => `---\nname: a\ndescription: b\n${lines}\n---\nBody.`
  for (const lines of [' hooks:\n   PreToolUse: x', 'metadata:\n  allowed-tools: Bash', '  allowed-tools: Bash', 'tags:\n- hooks', '{hooks: x}', 'metadata: {hooks: x}', 'tags: [{hooks: x}]', 'metadata: &a', '...\nhooks: x']) assert.ok(commandIn(front(lines)), lines)
  for (const body of ['````!\nrm x\n````', '~~~~~ !\nrm x\n~~~~~', '```!\nrm x\n```', 'Run !`rm\n-rf x` now.']) assert.ok(commandIn(`---\nname: a\n---\n${body}`), body)
  assert.equal(commandIn(front('\n# a comment\ntags: [one, two]')), null)
  assert.equal(commandIn('---\nname: a\ndescription: An ordinary skill.\n---\n\nBody with `code`.\n\n````sh\nls\n````\n'), null)
})

test('a restore puts shipped settings left at their default back, and keeps what was added since', async () => {
  const m = machine()
  await (await m.setups.plan({ kind: 'setups.snapshot' }) as any).exec()
  const eff: any = await m.own.read()
  const pack = Object.keys(eff.packs)[0]
  const file = join(m.root, 'settings.json')
  writeFileSync(file, JSON.stringify({ rules: { small: '', mine: 'Added.' }, routes: { normal: ['claude:opus'] }, packs: { [pack]: [] }, waitMinutes: 5, avoid: ['grok'], ownRules: [OWN.text], privateBots: ['Later'], projects: { Invented: [] } }))
  const p: any = await m.setups.plan({ kind: 'setups.restore', snapshot: m.snapshots()[0] })
  const summary = p.summary.join('\n')
  for (const what of ['rules.small', 'routes.normal', `packs.${pack}`, 'waitMinutes', 'never-use model list, because this zip holds none']) assert.ok(summary.includes(what), summary)
  assert.ok(!summary.includes('Nothing will change'), summary)
  const shippedSmall = eff.rules.find((r: any) => r.id === 'small').text
  assert.ok(summary.includes(`(turned off) becomes “${shippedSmall}”`), summary)
  assert.ok(summary.includes(`“5” becomes “${eff.waitMinutes}”`), summary)
  await p.exec()
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { rules: { mine: 'Added.' }, projects: { Invented: [] }, avoid: ['grok'], ownRules: [OWN.text], privateBots: ['Later'] })
  m.done()
})

test('a snapshot keeps the weekly line, 101 (off) included, and a restore puts it back', async () => {
  const m = machine()
  const file = join(m.root, 'settings.json')
  writeFileSync(file, JSON.stringify({ weeklyPercent: 101 }))
  await (await m.setups.plan({ kind: 'setups.snapshot' }) as any).exec()
  const [name] = m.snapshots()
  writeFileSync(file, JSON.stringify({ weeklyPercent: 90 }))
  const p: any = await m.setups.plan({ kind: 'setups.restore', snapshot: name })
  assert.ok(p.summary.join('\n').includes('weeklyPercent: “90” becomes “101”'), p.summary.join('\n'))
  await p.exec()
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).weeklyPercent, 101)
  m.done()
})

test('the panel is told of a turned-off skill, so it can offer a new name', async () => {
  const from = machine(['Alpha'])
  skill(join(from.botDir('Alpha'), 'skills'), 'invented-skill')
  const { zip } = await exported(from, { mode: 'shared', bots: ['alpha'], skills: ['bot:alpha:invented-skill'] })
  const to = machine(['Alpha'])
  skill(join(to.botDir('Alpha'), 'skills-disabled'), 'invented-skill')
  const z: any = await open(to, zip)
  assert.deepEqual(z.targets[0].skills, ['invented-skill'])
  from.done()
  to.done()
})

test('the panel’s first upload piece has no id key; later pieces carry the worker’s', async () => {
  class Node_ {
    kids: any[] = []
    on: any = {}
    type = ''
    files: any
    textContent = ''
    classList = { add() {}, remove() {} }
    constructor(public tag: string) {}
    append(...k: any[]) { this.kids.push(...k) }
    replaceChildren(...k: any[]) { this.kids = k }
    setAttribute() {}
    addEventListener(name: string, fn: any) { this.on[name] = fn }
  }
  const all = (n: any): any[] => [n, ...n.kids.flatMap(all)]
  const before = (globalThis as any).document
  ;(globalThis as any).document = { createElement: (tag: string) => new Node_(tag) }
  try {
    const sent: any[] = []
    const panel = setupsPanel({
      request: strict(async (name: string, input: any) => {
        if (name === 'setups.options') return { ok: true, bots: [], library: [], types: [], snapshots: [], rules: 0, ownRules: 0, kept: 20 }
        sent.push(input)
        return sent.length === 1 ? { ok: true, id: 'from-worker', done: false } : { ok: false, message: 'stop' }
      })
    })
    await new Promise((r) => setTimeout(r, 20))
    const file = all(panel).find((n) => n.type === 'file')
    const bytes = new Uint8Array(100 * 1024)
    file.files = [{ size: bytes.length, arrayBuffer: async () => bytes.buffer }]
    await file.on.change()
    assert.equal(sent.length, 2)
    assert.ok(!('id' in sent[0]), 'no id key on the first piece')
    assert.equal(sent[1].id, 'from-worker')
  } finally {
    ;(globalThis as any).document = before
  }
})

test('a list or indented line is refused with the skill, its number, its words and what to do', async () => {
  const m = machine(['Alpha'])
  const skills = join(m.botDir('Alpha'), 'skills')
  const cases = [
    ['listed', 'tags:\n- greeting\n', '- greeting', 'Put the list on one line, such as tags: \\[one, two\\]'],
    ['nested', 'tags:\n  - manners\n', '  - manners', 'Put the list on one line, such as tags: \\[one, two\\]'],
    ['indented', 'metadata:\n  kind: polite\n', '  kind: polite', 'Start the line at the left']
  ]
  for (const [name, front, line, fix] of cases) {
    skill(skills, name, {}, front)
    const wanted = new RegExp(`^${name} cannot be shared or imported: SKILL\\.md .*Line 5 is “${line}”\\. Boatyard cannot tell whether it would run a command\\. ${fix}\\.$`)
    await rejects(() => m.setups.exportZip({ mode: 'shared', bots: [], skills: [`bot:alpha:${name}`] }), wanted)
    await rejects(() => m.setups.exportZip({ mode: 'shared', bots: [], skills: [`bot:alpha:${name}`] }), /^(?!.*front matter)/i)
  }
  skill(skills, 'one-line', {}, 'tags: [greeting, manners]\n')
  await exported(m, { mode: 'shared', bots: [], skills: ['bot:alpha:one-line'] })
  m.done()
})

test('a zip with no Never use list leaves the owner’s list, and one with an empty list empties it', () => {
  const shipped = JSON.parse(readFileSync(new URL('../bundled/defaults.json', import.meta.url), 'utf8'))
  const current = { avoid: ['grok'] }
  const without = mergeSettings(current, {}, shipped, {})
  assert.deepEqual(without.next, current)
  assert.deepEqual(without.changes, [])
  assert.ok(without.kept.includes('Your never-use model list, because this zip holds none: “grok”'), without.kept.join())
  const emptied = mergeSettings(current, {}, shipped, { avoid: [] })
  assert.deepEqual(emptied.next, {})
  assert.match(emptied.changes.join(), /Empty the never-use model list/)
  assert.deepEqual(mergeSettings({}, { avoid: ['grok'] }, shipped).next, current)
})
