import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { effective, main, pick, readModels, resolveRoute } from '../bundled/pick.mjs'
import { createDefaults } from './defaults.mjs'
import { modelName } from './defaultsui.js'

// All data here is invented.
const temp = (name = 'fx-') => mkdtempSync(join(tmpdir(), name))
const readText = (p: string) => readFileSync(p, 'utf8')
const eff = effective(JSON.parse(readText(new URL('../bundled/defaults.json', import.meta.url) as any)), {})
const NOW = 1_800_000_000_000

// ---- the launchers, run for real in each shell ----
const WINDOWS = process.platform === 'win32'
const SH = WINDOWS ? ['C:\\Program Files\\Git\\bin\\sh.exe'].find((p) => existsSync(p)) : '/bin/sh'

async function awkwardHome() {
  const base = temp()
  const home = join(base, "Jane Doe %TEMP% & co")
  mkdirSync(home)
  const d = createDefaults({ home, execPath: process.execPath })
  await d.publish()
  // The launchers are what is under test: the picker is swapped for one that prints what it was given.
  writeFileSync(join(d.paths.live, 'pick.mjs'), 'process.stdout.write(JSON.stringify(process.argv.slice(2)))\n')
  const env: any = { ...process.env, HOME: home, USERPROFILE: home, HOMEDRIVE: home.slice(0, 2), HOMEPATH: home.slice(2) }
  delete env.ELECTRON_RUN_AS_NODE
  const rules = readText(join(d.paths.live, 'rules.md')).split('\n')
  const command = (shell: string) => {
    const at = rules.findIndex((l) => l.includes(`# ${shell}:`))
    assert.notEqual(at, -1, `no ${shell} command in rules.md`)
    return rules[at].split(`# ${shell}:`)[1].trim() || rules[at + 1]
  }
  return { home, env, command, done: () => rmSync(base, { recursive: true, force: true }) }
}
const got = (r: any) => {
  const text = String(r.stdout).trim()
  assert.ok(text.startsWith('['), `picker did not run cleanly: ${text} ${r.stderr}`)
  assert.equal(text.split('\n').length, 1, `something else also ran: ${text}`)
  return JSON.parse(text)
}

test('PowerShell hands arguments to the picker as data', { skip: !WINDOWS }, async () => {
  const h = await awkwardHome()
  const given = ['a&echo.INJECTED', '%USERNAME%', 'x|whoami', '$(whoami)', 'a^b<c>d']
  for (const value of given) {
    const script = h.command('PowerShell').replace('<type>', `review --author-model '${value}'`)
    const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { env: h.env, encoding: 'utf8' })
    assert.deepEqual(got(r), ['review', '--author-model', value])
  }
  h.done()
})

test('cmd hands quoted arguments to the picker as data', { skip: !WINDOWS }, async () => {
  const h = await awkwardHome()
  for (const value of ['a&echo.INJECTED', 'x|whoami', 'a<c>d', 'two words']) {
    const line = h.command('cmd').replace('<type>', `review --author-model "${value}"`)
    const r = spawnSync('cmd.exe', ['/d', '/s', '/c', `"${line}"`], { env: h.env, encoding: 'utf8', windowsVerbatimArguments: true })
    assert.deepEqual(got(r), ['review', '--author-model', value])
  }
  assert.ok(!existsSync(join(h.home, '.orca', 'boatyard', 'live', 'pick.cmd')), 'no batch file to parse arguments twice')
  h.done()
})

test('the POSIX launcher hands arguments to the picker as data', { skip: !SH }, async () => {
  const h = await awkwardHome()
  const given = ['a&echo INJECTED', '%USERNAME%', '$(whoami)', '`whoami`', 'x;whoami', 'two words']
  const quoted = given.map((v) => `'${v}'`).join(' ')
  const r = spawnSync(SH!, ['-c', `"$HOME/.orca/boatyard/live/pick" ${quoted}`], { env: h.env, encoding: 'utf8' })
  assert.deepEqual(got(r), given)
  h.done()
})

// ---- saving ----
test('two changes planned before either is confirmed are both kept', async () => {
  const home = temp()
  const one = createDefaults({ home })
  const two = createDefaults({ home }) // the sidebar and the wide board
  const bots = ['Alpha', 'Beta']
  const plans = [
    await one.plan({ key: 'rule', id: 'ask', value: 'My ask rule.' }, bots),
    await two.plan({ key: 'rule', id: 'chats', value: 'My chats rule.' }, bots),
    await one.plan({ key: 'privateBots', id: 'Alpha', value: true }, bots),
    await two.plan({ key: 'privateBots', id: 'Beta', value: true }, bots),
    await one.plan({ key: 'waitMinutes', value: 10 }, bots)
  ]
  for (const p of plans) await p.exec()
  const { ruleSeen, ...stored } = JSON.parse(readText(one.paths.settingsFile))
  assert.deepEqual(Object.keys(ruleSeen).sort(), ['ask', 'chats'])
  assert.deepEqual(stored, { rules: { ask: 'My ask rule.', chats: 'My chats rule.' }, privateBots: ['Alpha', 'Beta'], waitMinutes: 10 })
  await (await two.plan({ key: 'privateBots', id: 'Alpha', value: false }, bots)).exec()
  assert.deepEqual(JSON.parse(readText(one.paths.settingsFile)).privateBots, ['Beta'])
  rmSync(home, { recursive: true, force: true })
})

test('overlapping writes all succeed and leave whole files and no leftovers', async () => {
  const home = temp()
  const all = Array.from({ length: 10 }, () => createDefaults({ home }))
  await Promise.all(all.map((d) => d.publish()))
  const d = all[0]
  const plans = await Promise.all(['ask', 'proof', 'workers', 'review', 'chats'].map((id, i) => all[i].plan({ key: 'rule', id, value: `Mine ${id}.` })))
  await Promise.all([...plans.map((p) => p.exec()), ...all.map((x) => x.publish())])
  assert.equal(Object.keys(JSON.parse(readText(d.paths.settingsFile)).rules).length, 5)
  assert.equal(readText(join(d.paths.live, 'defaults.json')), readText(new URL('../bundled/defaults.json', import.meta.url) as any))
  assert.ok(readText(join(d.paths.live, 'rules.md')).includes('Mine chats.'))
  for (const dir of [d.paths.root, d.paths.live]) assert.deepEqual(readdirSync(dir).filter((n) => n.includes('.tmp')), [])
  rmSync(home, { recursive: true, force: true })
})

// ---- review with one provider ----
const row = (agent: string, ids: string[], isDefault = true) => ({ agent, error: null, models: ids.map((id, i) => ({ id, isDefault: isDefault && i === 0, efforts: [] })) })
const review = (models: any, author: any, usage: any = {}) => pick({ type: 'review', models, usage, eff, now: NOW, author }) as any

test('one provider: the review takes another model it lists, labelled as the same provider', () => {
  for (const [agent, ids] of [['antigravity', ['gemini-4-neon', 'gemini-4-carbon', 'gemini-4-hydrogen']], ['cursor', ['cursor-large', 'cursor-fast']], ['grok', ['grok-9', 'grok-9-mini']]] as const) {
    const r = review(readModels([row(agent, [...ids])]), { agent, model: ids[0] })
    assert.equal(r.ok, true, `${agent}: ${r.reason}`)
    assert.equal(r.model, ids.at(-1))
    assert.match(r.reason, /same provider as the author, a different model/)
  }
  // A short alias of the author's own model is not a different model.
  const alias = review(readModels([row('claude', ['claude-opus-5-6', 'opus'])]), { agent: 'claude', model: 'claude-opus-5-6' })
  assert.equal(alias.ok, false)
})

test('one model in total: said plainly and never called a limit', () => {
  for (const agent of ['cursor', 'claude']) {
    const r = review(readModels([row(agent, ['claude-opus-5-6'])]), { agent, model: 'claude-opus-5-6' })
    assert.equal(r.ok, false)
    assert.equal(r.availableAt, null)
    assert.match(r.reason, /only model .* is the author’s own/)
    assert.doesNotMatch(r.reason, /limit/i)
  }
})

test('a list with no model marked default still answers agent:*', () => {
  const models = readModels([row('cursor', ['cursor-large', 'cursor-fast'], false)])
  assert.equal(resolveRoute('cursor:*', models)?.model, 'cursor-large')
})

// ---- a broken settings file ----
test('a settings file that cannot be used is reported, ignored and never overwritten', async () => {
  for (const bad of ['{ "rules": ', 'null', '[1]', '"text"', '{"rules":"x"}']) {
    const home = temp()
    const d = createDefaults({ home })
    await d.publish()
    writeFileSync(d.paths.settingsFile, bad)
    const view: any = await d.view()
    assert.match(view.warning, /settings\.json/, bad)
    assert.ok(view.rules.every((r: any) => !r.changed))
    await assert.rejects(d.plan({ key: 'rule', id: 'ask', value: 'x' }), (e: any) => /settings\.json/.test(e.userMessage))
    await d.publish()
    assert.equal(readText(d.paths.settingsFile), bad)
    const live = d.paths.live
    const fake = (_c: string, args: string[], _o: any, done: any) => done(null, JSON.stringify({ ok: true, result: args[0] === 'agent' ? [row('claude', ['claude-sonnet-5-6'])] : {} }))
    const out = await main(['normal'], { run: fake as any, dir: live, now: NOW })
    assert.equal(out.code, 0, out.text)
    assert.match(out.text, /settings\.json could not be read, so the defaults were used/)
    assert.match(JSON.parse((await main(['normal', '--json'], { run: fake as any, dir: live, now: NOW })).text).warning, /settings\.json/)
    rmSync(home, { recursive: true, force: true })
  }
})

test('a settings file broken after a plan is left alone at confirm', async () => {
  const home = temp()
  const d = createDefaults({ home })
  const p = await d.plan({ key: 'waitMinutes', value: 10 })
  mkdirSync(d.paths.root, { recursive: true })
  writeFileSync(d.paths.settingsFile, 'oops')
  await assert.rejects(p.exec())
  assert.equal(readText(d.paths.settingsFile), 'oops')
  rmSync(home, { recursive: true, force: true })
})

// ---- the Defaults screen's data and names ----
test('the Defaults screen gets the model in use, what is missing, and names to show', async () => {
  const home = temp()
  const d = createDefaults({ home })
  const models = readModels([row('claude', ['claude-opus-5-6', 'claude-sonnet-5-6'])])
  const view: any = await d.view({ models, now: NOW })
  const normal = view.routes.find((r: any) => r.type === 'normal')
  assert.equal(normal.list[normal.used], 'claude:sonnet')
  assert.equal(normal.here[normal.list.indexOf('codex:sol')], false)
  assert.ok(view.choices.includes('claude:opus'))
  assert.equal(modelName('antigravity:hydrogen'), 'Gemini Hydrogen')
  assert.equal(modelName('claude:opus@medium'), 'Claude Opus, medium effort')
  assert.equal(modelName('antigravity:sonnet'), 'Claude Sonnet (via Antigravity)')
  assert.equal(modelName('cursor:*'), 'Cursor, its own default')
  rmSync(home, { recursive: true, force: true })
})

// ---- which program runs the picker ----
test('the commands name a program that runs scripts, not the plugin worker’s own runtime', async () => {
  const base = temp()
  const app = process.platform === 'win32' ? 'Orca.exe' : process.platform === 'darwin' ? 'MacOS/Orca' : 'orca-ide'
  const resources = process.platform === 'darwin' ? 'Resources' : 'resources'
  // An installed Orca: the worker runs on a runtime that only takes Orca's own commands.
  const runtime = join(base, resources, 'runtime', 'bun-aot', 'orca-runtime.exe')
  mkdirSync(join(base, resources, 'runtime', 'bun-aot'), { recursive: true })
  mkdirSync(join(base, 'MacOS'))
  writeFileSync(runtime, '')
  writeFileSync(join(base, app), '')
  const d = createDefaults({ home: join(base, 'home'), execPath: runtime, probe: async (p: string) => p === join(base, app) })
  await d.publish()
  for (const f of ['pick', 'rules.md']) {
    const text = readText(join(d.paths.live, f))
    assert.ok(!text.includes('orca-runtime'), f)
  }
  assert.ok(readText(join(d.paths.live, 'pick')).includes(join(base, app)))
  // Nothing that can run it: no command is offered, and the rules say how to do it by hand.
  const none = createDefaults({ home: join(base, 'other'), execPath: runtime, probe: async () => false })
  await none.publish()
  assert.ok(!existsSync(join(none.paths.live, 'pick')))
  const rules = readText(join(none.paths.live, 'rules.md'))
  assert.ok(!rules.includes('orca-runtime') && rules.includes('cannot run here') && rules.includes('by hand'))
  rmSync(base, { recursive: true, force: true })
})

test('a program that only takes Orca’s own commands does not pass the real check', async () => {
  const home = temp()
  // Git stands in for such a program: it starts, and refuses a script.
  const other = spawnSync(process.platform === 'win32' ? 'where' : 'which', ['git'], { encoding: 'utf8' }).stdout.split(/\r?\n/)[0]
  const d = createDefaults({ home, execPath: other })
  await d.publish()
  assert.ok(!existsSync(join(d.paths.live, 'pick')))
  rmSync(home, { recursive: true, force: true })
})
