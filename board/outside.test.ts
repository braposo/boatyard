import { strict } from './teststand.ts'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { createActivate } from '../worker.mjs'
import { encodePath } from './collect.mjs'
import { botOps, planFix } from './outside.mjs'
import { createOutside } from './outsidecheck.mjs'
import { codexRecords } from './outsideread.mjs'

// Everything here is synthetic: a temp "home" with invented bots, skills, settings and chat records.
const put = (path: string, body: any = 'x') => {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, typeof body === 'string' ? body : JSON.stringify(body))
}
const skill = (dir: string, name: string) => put(join(dir, name, 'SKILL.md'), `---\nname: ${name}\n---\n`)
const AT = Date.parse('2026-01-02T10:00:00Z')

function computer({ privateBots = ['Quill'] } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'boatyard-outside-'))
  const bots = join(home, '.orca', 'bots')
  const mk = (folder: string, id: string, name: string) => (put(join(bots, folder, 'bot.json'), { id, name }), join(bots, folder))
  const alpha = mk('alpha', 'id-a', 'Alpha')
  const coder = mk('coder', 'id-c', 'Coder')
  const quill = mk('quill', 'id-q', 'Quill')
  skill(join(alpha, 'skills'), 'own-skill')
  put(join(home, '.orca', 'boatyard', 'settings.json'), { privateBots })

  const claude = join(home, '.claude')
  put(join(claude, 'CLAUDE.md'), 'My rules.')
  skill(join(claude, 'skills'), 'my-skill')
  skill(join(claude, 'skills'), 'orchestration')
  put(join(claude, 'plugins', 'synced', 'bucket', 'p1', '.claude-plugin', 'plugin.json'), { name: 'toolbox' })
  put(join(claude, 'settings.json'), {
    env: { SECRET_TOKEN: 'sk-never-shown' },
    hooks: {
      Stop: [{ hooks: [{ type: 'command', command: 'C:/x/.orca/agent-hooks/orca-agent-hook.exe claude' }] }],
      PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: 'curl -H sk-never-shown' }] }]
    }
  })
  put(join(home, '.gemini', 'config', 'hooks.json'), { 'orca-status': { Stop: [{ command: 'cmd /c C:\\Users\\x\\.orca\\agent-hooks\\antigravity-stop.cmd' }] } })
  put(join(home, '.claude.json'), { mcpServers: { notes: { command: 'run', env: { KEY: 'sk-never-shown' } } } })
  put(join(home, '.codex', 'config.toml'), `[plugins."draw@market"]\nenabled = true\n[mcp_servers.repl]\ncommand = 'x'\n[mcp_servers.repl.env]\nKEY = "sk-never-shown"\n[projects.'${coder}']\ntrust_level = "trusted"\n`)
  put(join(home, '.codex', 'AGENTS.md'), 'Codex rules.')
  skill(join(home, '.agents', 'skills'), 'shared-skill')

  const chat = (dir: string, names: string[], servers: string[] = []) => {
    const log = join(claude, 'projects', encodePath(dir), 'one.jsonl')
    const line = (attachment: object) => JSON.stringify({ type: 'attachment', timestamp: new Date(AT).toISOString(), attachment })
    put(log, [line({ type: 'skill_listing', names }), line({ type: 'deferred_tools_delta', addedNames: servers.map((s) => `mcp__${s}__go`) })].join('\n'))
  }
  chat(alpha, ['own-skill', 'orchestration', 'dataviz', 'my-skill', 'anthropic-skills:pdf', 'toolbox:hammer', 'mystery'], ['claude_ai_Mail', 'owned'])
  chat(quill, ['anthropic-skills:private-only'], ['private-server'])

  const list = [
    { id: 'id-a', name: 'Alpha', agent: 'claude' },
    { id: 'id-c', name: 'Coder', agent: 'codex' },
    { id: 'id-q', name: 'Quill', agent: 'claude' }
  ]
  const asked: string[] = []
  const run = async (args: string[]) => {
    if (args[1] === 'list') return JSON.stringify({ ok: true, result: { bots: list } })
    asked.push(args[3])
    return JSON.stringify({ ok: true, result: { own: args[3] === 'Alpha' ? [{ name: 'owned' }] : [], inherited: [] } })
  }
  let now = AT + 1000
  const make = () => createOutside({ home, dataDir: join(home, 'orca'), env: {}, run, now: () => now, managed: [] })
  return { home, alpha, coder, quill, asked, run, make, later: () => (now += 1000) }
}
const names = (view: any) => view.items.map((i: any) => `${i.provider} ${i.kind} ${i.name.replace(/\\/g, '/')}`)
const item = (view: any, name: string, provider = 'Claude') => view.items.find((i: any) => i.name === name && i.provider === provider)

test('lists what is outside, with where it reaches, and leaves out Boatyard’s, Orca’s, built-ins and private bots', async () => {
  const c = computer()
  const view = await c.make().read()
  const found = names(view)
  for (const want of ['Claude Skill my-skill', 'Claude Skill anthropic-skills:pdf', 'Claude Skill mystery', 'Claude Plugin toolbox', 'Claude Rule file ~/.claude/CLAUDE.md', 'Claude Connector notes', 'Claude Connector claude.ai Mail', 'Codex Plugin draw', 'Codex Connector repl', 'Codex Rule file ~/.codex/AGENTS.md', 'Codex Skill shared-skill'])
    assert.ok(found.includes(want), `${want} in ${found.join('; ')}`)
  for (const not of ['own-skill', 'orchestration', 'dataviz', 'owned', 'private']) assert.ok(!found.some((f: string) => f.includes(not)), not)
  assert.deepEqual(item(view, 'my-skill').reaches, ['Alpha'])
  assert.equal(item(view, 'my-skill').workers, true)
  assert.equal(found.filter((f: string) => f.startsWith('Claude Hook PreToolUse')).length, 1)
  assert.ok(!found.some((f: string) => f.includes('Hook Stop') || f.includes('orca-status')), 'Orca’s own hooks are not listed')
  assert.ok(!JSON.stringify(view).includes('sk-never-shown'), 'no secret value or hook command')
  assert.ok(!JSON.stringify(view).includes('Quill') && !c.asked.includes('Quill'))
  assert.ok(view.unknown.some((u: string) => u.startsWith('Coder: no Codex chat record')))
})

// The names Boatyard no longer ships come from its own list of retired files.
test('a removed Boatyard skill seen only in a bot’s chat is not outside, your own copy of one is', async () => {
  const c = computer()
  skill(join(c.home, '.claude', 'skills'), 'swarm')
  newerChat(c, { type: 'skill_listing', names: ['tdd', 'swarm', 'mystery'] })
  const found = names(await c.make().read())
  assert.ok(!found.includes('Claude Skill tdd'), found.join('; '))
  assert.ok(found.includes('Claude Skill swarm') && found.includes('Claude Skill mystery'), found.join('; '))
})

test('a bot on an agent Boatyard cannot check adds no items, only an unknown', async () => {
  for (const [agent, label] of [[null, 'not named'], ['cursor', 'cursor']]) {
    const c = computer()
    const run = async (args: string[]) => JSON.stringify({ ok: true, result: args[1] === 'list' ? { bots: [{ id: 'id-a', name: 'Alpha', agent }] } : { own: [], inherited: [{ name: 'inherited-tool' }] } })
    const view = await createOutside({ home: c.home, dataDir: join(c.home, 'orca'), env: {}, run, managed: [] }).read()
    assert.ok(view.items.length > 1 && view.items.every((i: any) => i.provider))
    assert.ok(!names(view).some((n: string) => n.includes('inherited-tool')))
    assert.ok(view.unknown.includes(`Alpha: Boatyard cannot check the agent it runs (${label}).`))
  }
})

test('only a Codex session file’s first line says whose it is, however long that line is', async () => {
  const c = computer()
  const list = `<skills_instructions>\n- mine: Does. (file: r0/mine/SKILL.md)`
  const skills = JSON.stringify({ payload: { content: [{ text: list }] } })
  const rollout = (...lines: string[]) => put(join(c.home, '.codex', 'sessions', 'rollout-1.jsonl'), lines.join('\n'))
  const read = async () => [...(await codexRecords(join(c.home, '.codex'), [{ name: 'Coder', dir: c.coder }])).keys()]
  rollout('{"type":"other"}', JSON.stringify({ cwd: c.coder }), skills)
  assert.deepEqual(await read(), [])
  rollout(JSON.stringify({ payload: { cwd: c.coder, more: 'x'.repeat(100_000) } }), skills)
  assert.deepEqual(await read(), ['Coder'])
  rollout(JSON.stringify({ payload: { more: 'x'.repeat(100_000) } }), JSON.stringify({ cwd: c.coder }), skills)
  assert.deepEqual(await read(), [])
})

test('what cannot be read is unknown, never clean', async () => {
  const c = computer()
  put(join(c.home, '.claude', 'settings.json'), '{ not json')
  const view = await c.make().read()
  assert.ok(view.unknown.some((u: string) => u.includes('settings.json could not be read')))
  put(join(c.home, '.orca', 'boatyard', 'settings.json'), '{ not json')
  const blind = await c.make().read()
  assert.equal(blind.bots, 0)
  assert.ok(blind.unknown.some((u: string) => u.includes('no bot was checked')))
})

test('alerts once, again only for something new, and remembers what you keep', async () => {
  const c = computer()
  const first = await c.make().added()
  assert.ok(first.length > 5)
  assert.equal((await c.make().added()).length, 0, 'remembered across a restart')
  skill(join(c.home, '.claude', 'skills'), 'late-skill')
  assert.deepEqual((await c.make().added()).map((r: any) => r.name), ['late-skill'])
  const check = c.make()
  await check.keep('claude:skill:late-skill', true)
  assert.equal(item(await c.make().read(), 'late-skill').kept, true)
  await check.keep('claude:skill:late-skill', false)
  assert.equal(item(await c.make().read(), 'late-skill').kept, false)
})

test('switching off writes only the bot’s folder after exec, keeps what was there, and undo takes out only its own', async () => {
  const c = computer()
  const settings = join(c.alpha, '.claude', 'settings.local.json')
  put(settings, { skillOverrides: { other: 'off' }, theme: 'mine' })
  const userSettings = readFileSync(join(c.home, '.claude', 'settings.json'), 'utf8')
  const check = c.make()
  const plan = await check.plan({ kind: 'outside.off', id: 'claude:skill:my-skill' })
  assert.ok(plan.summary.join(' ').includes(settings))
  assert.deepEqual(JSON.parse(readFileSync(settings, 'utf8')).skillOverrides, { other: 'off' }, 'planning writes nothing')
  await plan.exec()
  assert.deepEqual(JSON.parse(readFileSync(settings, 'utf8')).skillOverrides, { other: 'off', 'my-skill': 'off' })
  assert.equal(readFileSync(join(c.home, '.claude', 'settings.json'), 'utf8'), userSettings)
  assert.ok(!existsSync(join(c.quill, '.claude')), 'a private bot is not touched')
  let view = await check.read()
  assert.deepEqual([item(view, 'my-skill').reaches, item(view, 'my-skill').offIn, item(view, 'my-skill').workers], [[], ['Alpha'], true])

  // An edit made since stays.
  const now = JSON.parse(readFileSync(settings, 'utf8'))
  put(settings, { ...now, later: true })
  c.later()
  await (await check.plan({ kind: 'outside.undo', key: view.changes[0].key })).exec()
  assert.deepEqual(JSON.parse(readFileSync(settings, 'utf8')), { skillOverrides: { other: 'off' }, theme: 'mine', later: true })
  assert.equal((await check.read()).changes.length, 0)
})

test('rules, plugins and connectors go into one file that undo removes again', async () => {
  const c = computer()
  const settings = join(c.alpha, '.claude', 'settings.local.json')
  const check = c.make()
  for (const id of ['claude:rules:~/.claude/CLAUDE.md', 'claude:plugin:toolbox', 'claude:connector:claude.ai Mail']) await (await check.plan({ kind: 'outside.off', id })).exec()
  const s = JSON.parse(readFileSync(settings, 'utf8'))
  assert.deepEqual(s.enabledPlugins, { 'toolbox@synced': false })
  assert.deepEqual(s.deniedMcpServers, [{ serverName: 'claude.ai Mail' }])
  assert.equal(s.claudeMdExcludes.length, 1)
  c.later()
  for (const change of (await check.read()).changes.reverse()) await (await check.plan({ kind: 'outside.undo', key: change.key })).exec()
  assert.ok(!existsSync(settings))
})

test('a newer chat that still loads a switched-off item is said so', async () => {
  const c = computer()
  const check = c.make()
  await (await check.plan({ kind: 'outside.off', id: 'claude:skill:my-skill' })).exec()
  const log = join(c.home, '.claude', 'projects', encodePath(c.alpha), 'two.jsonl')
  put(log, JSON.stringify({ type: 'attachment', timestamp: new Date(AT + 60000).toISOString(), attachment: { type: 'skill_listing', names: ['my-skill'] } }))
  assert.deepEqual(item(await check.read(), 'my-skill').stillLoaded, ['Alpha'])
})

test('a connector switched off stays listed as off once a newer chat no longer loads it', async () => {
  const c = computer()
  const check = c.make()
  // A second bot still loads it, so the row is still there.
  const beta = join(c.home, '.orca', 'bots', 'coder')
  const line = (dir: string, file: string, at: number, attachment: object) => put(join(c.home, '.claude', 'projects', encodePath(dir), file), JSON.stringify({ type: 'attachment', timestamp: new Date(at).toISOString(), attachment }))
  await (await check.plan({ kind: 'outside.off', id: 'claude:connector:claude.ai Mail' })).exec()
  line(c.alpha, 'two.jsonl', AT + 60000, { type: 'skill_listing', names: [] })
  const other = createOutside({ home: c.home, dataDir: join(c.home, 'orca'), env: {}, managed: [], now: () => AT, run: async (a: string[]) => (a[1] === 'list' ? JSON.stringify({ ok: true, result: { bots: [{ id: 'id-a', name: 'Alpha', agent: 'claude' }, { id: 'id-c', name: 'Coder', agent: 'claude' }] } }) : c.run(a)) })
  put(join(c.home, '.claude', 'projects', encodePath(beta), 'one.jsonl'), [{ type: 'skill_listing', names: [] }, { type: 'deferred_tools_delta', addedNames: ['mcp__claude_ai_Mail__go'] }].map((attachment) => JSON.stringify({ type: 'attachment', timestamp: new Date(AT).toISOString(), attachment })).join('\n'))
  const row = item(await other.read(), 'claude.ai Mail')
  assert.deepEqual([row.reaches, row.offIn], [['Coder'], ['Alpha']])
})

// Each of these is known only from chat records, so once the switch works no chat shows it any more.
const newerChat = (c: ReturnType<typeof computer>, attachment: object = { type: 'skill_listing', names: [] }) => {
  const log = join(c.home, '.claude', 'projects', encodePath(c.alpha), 'newer.jsonl')
  put(log, JSON.stringify({ type: 'attachment', timestamp: new Date(AT + 60000).toISOString(), attachment }))
  utimesSync(log, new Date(Date.now() + 60000), new Date(Date.now() + 60000))
}

for (const [id, name, workers] of [
  ['claude:connector:claude.ai Mail', 'claude.ai Mail', true],
  ['claude:skill:mystery', 'mystery', false]
] as const)
  test(`switched off and gone from every chat, ${name} stays listed with what still gets it`, async () => {
    const c = computer()
    const check = c.make()
    await (await check.plan({ kind: 'outside.off', id })).exec()
    newerChat(c)
    const row = item(await c.make().read(), name)
    assert.ok(row, 'still listed')
    assert.deepEqual([row.offIn, row.reaches, row.workers], [['Alpha'], [], workers])
    // Undone before another chat shows it, it is no longer called switched off.
    const view = await check.read()
    await (await check.plan({ kind: 'outside.undo', key: view.changes[0].key })).exec()
    assert.deepEqual(item(await check.read(), name)?.offIn ?? [], [])
  })

test('a Codex account plugin, seen only in a chat, stays listed after it is switched off', async () => {
  const c = computer()
  const rollout = (name: string, at: number, skills: string) =>
    put(join(c.home, '.codex', 'sessions', name), [
      JSON.stringify({ type: 'session_meta', payload: { cwd: c.coder } }),
      JSON.stringify({ type: 'response_item', timestamp: new Date(at).toISOString(), payload: { content: [{ text: `<skills_instructions>\n- \`r0\` = \`/x/plugins/cache/remote\`\n${skills}` }] } })
    ].join('\n'))
  rollout('rollout-2026-01-02a.jsonl', AT, '- mail:send: Sends. (file: r0/mail/1/skills/send/SKILL.md)')
  const check = c.make()
  await (await check.plan({ kind: 'outside.off', id: 'codex:plugin:mail' })).exec()
  rollout('rollout-2026-01-02b.jsonl', AT + 60000, '')
  const row = item(await c.make().read(), 'mail', 'Codex')
  assert.ok(row, 'still listed')
  assert.deepEqual([row.offIn, row.reaches, row.workers], [['Coder'], [], true])
})

test('Codex: a trusted bot folder gets a marked block, undone exactly; an untrusted one is refused', async () => {
  const c = computer()
  const config = join(c.coder, '.codex', 'config.toml')
  put(config, 'model = "m"\n')
  const check = c.make()
  await (await check.plan({ kind: 'outside.off', id: 'codex:plugin:draw' })).exec()
  assert.ok(readFileSync(config, 'utf8').includes('[plugins."draw@market"]\nenabled = false'))
  const view = await check.read()
  assert.deepEqual(item(view, 'draw', 'Codex').offIn, ['Coder'])
  await (await check.plan({ kind: 'outside.undo', key: view.changes[0].key })).exec()
  assert.equal(readFileSync(config, 'utf8'), 'model = "m"\n')
  // The bot's file already has the table, quoted another way: a second one would break the file.
  put(config, "[plugins.'draw@market']\nenabled = true\n")
  await assert.rejects((await check.plan({ kind: 'outside.off', id: 'codex:plugin:draw' })).exec(), /refused/)
  assert.equal(readFileSync(config, 'utf8'), "[plugins.'draw@market']\nenabled = true\n")
  const row = { provider: 'codex', kind: 'plugin', name: 'draw', ref: { plugin: ['draw@market'] } }
  assert.match(botOps(row, { name: 'Coder', dir: c.coder, codexTrusted: false })!.manual!, /trust that folder/)
})

test('with no per-bot switch it says your own sessions lose it too, moves the folder aside, and puts it back', async () => {
  const c = computer()
  const from = join(c.home, '.agents', 'skills', 'shared-skill')
  const check = c.make()
  const plan = await check.plan({ kind: 'outside.off', id: 'codex:skill:shared-skill' })
  assert.match(plan.summary[0], /your own Codex sessions/)
  assert.ok(existsSync(from))
  await plan.exec()
  assert.ok(!existsSync(from) && existsSync(join(c.home, '.agents', 'skills-off', 'shared-skill', 'SKILL.md')))
  const view = await check.read()
  assert.equal(item(view, 'shared-skill', 'Codex'), undefined)
  await (await check.plan({ kind: 'outside.undo', key: view.changes[0].key })).exec()
  assert.ok(existsSync(join(from, 'SKILL.md')))
})

test('hooks and organisation policy get no button', async () => {
  const bots = [{ name: 'Alpha', provider: 'claude', dir: '/x' }]
  assert.ok(planFix({ provider: 'claude', kind: 'hook', name: 'Stop', sources: ['a'], reaches: ['Alpha'], ref: {} }, bots).manual)
  assert.ok(planFix({ provider: 'claude', kind: 'rules', name: 'p', managed: true, sources: ['a'], reaches: ['Alpha'], ref: { path: ['p'] } }, bots).manual)
})

test('the worker alerts on what is new, and a change needs a confirm token', async () => {
  const c = computer()
  const shown: any[] = []
  const results = { 'notifications.show': (p: any) => (shown.push(p), { delivered: true }), 'statusBar.update': () => ({ ok: true }), 'agents.list': () => ({ agents: [] }), 'workspace.list': () => ({ workspaces: [] }) }
  const host = mockHost({ results })
  const board = { bots: 0, botNames: [], items: [], finished: [], usage: [], projects: [] }
  const worker = await mountWorker({ default: createActivate({ read: async () => board, run: c.run, home: c.home, outside: c.make() }) }, { host })
  await worker.request('board.read')
  for (let i = 0; i < 200 && !shown.length; i++) await new Promise((r) => setTimeout(r, 25))
  assert.equal(shown.filter((n) => /outside item/.test(n.title)).length, 1)
  const plan = await worker.request('action.plan', { kind: 'outside.off', id: 'claude:skill:my-skill' })
  assert.ok(plan.ok)
  assert.ok(!existsSync(join(c.alpha, '.claude', 'settings.local.json')))
  assert.ok((await worker.request('action.apply', { token: plan.token })).ok)
  assert.ok(existsSync(join(c.alpha, '.claude', 'settings.local.json')))
  assert.deepEqual(worker.refusals, [])
})

class N {
  tag: string; className = ''; children: N[] = []; attrs: Record<string, string> = {}; handlers: Record<string, Function[]> = {}
  type = ''; disabled = false; _text = ''
  classList = { add() {}, remove() {} }
  constructor(tag: string) { this.tag = tag }
  get textContent(): string { return this._text + this.children.map((c) => c.textContent).filter(Boolean).join(' ') }
  set textContent(v: string) { this._text = v; this.children = [] }
  append(...n: N[]) { this.children.push(...n) }
  replaceChildren(...n: N[]) { this.children = n; this._text = '' }
  setAttribute(k: string, v: string) { this.attrs[k] = v }
  addEventListener(t: string, f: Function) { (this.handlers[t] ??= []).push(f) }
  all(p: (n: N) => boolean): N[] { return [...(p(this) ? [this] : []), ...this.children.flatMap((c) => c.all(p))] }
}
;(globalThis as any).document = { createElement: (t: string) => new N(t) }

test('the Outside tab says none found and lists unknowns, and a failed check is not clean', async () => {
  const { outsidePanel } = await import('./outsideui.js')
  const settle = () => new Promise((r) => setTimeout(r, 20))
  const empty = outsidePanel({ request: strict(async () => ({ ok: true, items: [], changes: [], unknown: ['Alpha: no chat record was found.'] })) }) as any as N
  await settle()
  assert.ok(empty.textContent.includes('None found.') && empty.textContent.includes('Alpha: no chat record'))
  const failed = outsidePanel({ request: strict(async () => ({ ok: false, message: 'Orca did not list its bots.' })) }) as any as N
  await settle()
  assert.ok(failed.textContent.includes('Orca did not list its bots.') && !failed.textContent.includes('None found'))
})

test('the Outside tab offers Keep it, and says so before turning something off everywhere', async () => {
  const { outsidePanel } = await import('./outsideui.js')
  const calls: any[] = []
  const items = [{ id: 'codex:skill:s', provider: 'Codex', kind: 'Skill', name: 's', why: 'w', sources: ['~/x'], reaches: [], offIn: [], stillLoaded: [], workers: true, kept: false, canFix: true, global: true, manual: null }]
  const root = outsidePanel({ request: strict(async (name: string, input?: any) => (calls.push([name, input]), name !== 'action.plan' ? { ok: true, items, changes: [], unknown: [] } : { ok: true, token: 't', summary: ['Your own sessions too.'] })) }) as any as N
  await new Promise((r) => setTimeout(r, 20))
  const press = (label: string) => root.all((n) => n.tag === 'button' && n.textContent === label)[0].handlers.click[0]()
  press('Turn off everywhere')
  await new Promise((r) => setTimeout(r, 20))
  assert.ok(root.textContent.includes('Your own sessions too.'))
  assert.ok(!calls.some(([n]) => n === 'action.apply'), 'nothing applies without Confirm')
  press('Keep it')
  await new Promise((r) => setTimeout(r, 20))
  assert.deepEqual(calls.find(([n]) => n === 'outside.keep')[1], { id: 'codex:skill:s', keep: true })
})
