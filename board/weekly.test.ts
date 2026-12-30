import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createActivate } from '../worker.mjs'
import { TYPES, effective, main, pick, readModels, readUsage, renderRules } from '../bundled/pick.mjs'
import { createDefaults } from './defaults.mjs'
import { decide } from './follow.mjs'
import { createWeekly, holdsNow, moveMessage } from './weekly.mjs'

// Made-up usage, chats and bots. Nothing here reaches a real Orca.
const H = 3_600_000
const NOW = 1_800_000_000_000
const RESET = NOW + 80 * H
const shipped = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'bundled', 'defaults.json'), 'utf8'))
const eff = (settings: any = {}, choices: any = {}) => ({ ...effective(shipped, settings), choices })
const listing = [
  { agent: 'claude', models: [{ id: 'claude-sonnet-5-6', isDefault: true }, { id: 'claude-opus-5-6' }, { id: 'claude-haiku-5-5' }, { id: 'claude-fable-5-2' }] },
  { agent: 'codex', models: [{ id: 'gpt-6.2-sol', isDefault: true }, { id: 'gpt-6.3-astra' }, { id: 'gpt-6-luna' }] },
  { agent: 'antigravity', models: [{ id: 'gemini-4-neon', isDefault: true }, { id: 'gemini-4-hydrogen' }] },
  { agent: 'grok', models: [{ id: 'grok-4.7', isDefault: true }] }
]
const models = readModels(listing)
const week = (used: number, resetsAt: number | null = RESET) => ({ usedPercent: used, resetsAt, windowMinutes: 10080 })
const accounts = (used: Record<string, number>, resetsAt = RESET) => ({ rateLimits: Object.fromEntries(Object.entries(used).map(([p, u]) => [p, { provider: p, status: 'ok', updatedAt: NOW, weekly: week(u, resetsAt) }])) })
const usage = (used: Record<string, number>, resetsAt = RESET) => readUsage(accounts(used, resetsAt))
const author = { agent: 'claude', model: 'claude-sonnet-5-6' }
const ask = (type: string, used: Record<string, number>, over: any = {}) => pick({ type, models, usage: usage(used), eff: eff(), now: NOW, ...(type === 'review' ? { author } : {}), ...over })

test('every type of work: picked at 79%, left out at 80% and above', () => {
  for (const type of TYPES) {
    const first = ask(type, { codex: 0, claude: 0, antigravity: 0 }).agent
    // 79% is far ahead of the clock here, so it only wins when the others are too.
    const at = (p: number) => ask(type, { codex: p, claude: p, antigravity: p, grok: p })
    assert.equal(at(79).ok, true, `${type} at 79`)
    for (const p of [80, 81, 94, 97]) {
      assert.equal(at(p).ok, false, `${type} at ${p}`)
      assert.match(at(p).reason, /held at the weekly line/)
      assert.equal(at(p).availableAt, RESET)
      const one = ask(type, { codex: 0, claude: 0, antigravity: 0, [first]: p })
      assert.equal(one.ok, true)
      assert.notEqual(one.agent, first, `${type} at ${p} moves off ${first}`)
      assert.match(one.reason, new RegExp(`${first}: week ${p}% used.*past the 80% line`))
    }
  }
})

test('the line is the week only, and the owner can move it', () => {
  const session = readUsage({ rateLimits: { codex: { provider: 'codex', status: 'ok', updatedAt: NOW, session: { usedPercent: 90, resetsAt: NOW + H, windowMinutes: 300 }, weekly: week(10) } } })
  assert.equal(pick({ type: 'normal', models: readModels([listing[1]]), usage: session, eff: eff(), now: NOW }).agent, 'codex')
  assert.equal(pick({ type: 'normal', models: readModels([listing[1]]), usage: usage({ codex: 85 }), eff: eff({ weeklyPercent: 90 }), now: NOW }).agent, 'codex')
})

test('allow lifts the 80% line until the reset, never the 98% limit or Never use', () => {
  const allow = { codex: { choice: 'allow', until: RESET }, grok: { choice: 'allow', until: RESET } }
  const only = readModels([listing[1], listing[3]])
  // Both are far ahead of the clock, so the order decides between them.
  const at = (p: number, over: any = {}) => pick({ type: 'normal', models: only, usage: usage({ codex: p, grok: 90 }), eff: eff({}, allow), now: NOW, ...over })
  assert.equal(at(94).agent, 'codex')
  assert.equal(at(99).agent, 'grok')
  assert.equal(at(99, { eff: eff({ avoid: ['grok'] }, allow) }).ok, false)
  assert.equal(at(94, { eff: eff({}, { ...allow, codex: { choice: 'off', until: RESET } }) }).agent, 'grok')
  assert.match(at(94, { eff: eff({ avoid: ['grok'] }, { ...allow, codex: { choice: 'off', until: RESET } }) }).reason, /keeps it off/)
})

test('a choice ends at the reset, and at an early reset', () => {
  const only = readModels([listing[1]])
  const choices = { codex: { choice: 'allow', until: RESET } }
  const at = (now: number, resetsAt: number) => pick({ type: 'normal', models: only, usage: { codex: { ...usage({ codex: 90 }, resetsAt).codex, updatedAt: now } }, eff: eff({}, choices), now })
  assert.equal(at(NOW, RESET).ok, true)
  assert.equal(at(RESET + H, RESET + 168 * H).ok, false)
  assert.equal(at(NOW + H, NOW + 169 * H).ok, false)
})

test('an old reading still holds until its reset, and no reading holds nothing', () => {
  const only = readModels([listing[1]])
  const old = usage({ codex: 90 })
  assert.equal(pick({ type: 'normal', models: only, usage: old, eff: eff(), now: NOW + 5 * H }).ok, false)
  assert.equal(pick({ type: 'normal', models: only, usage: old, eff: eff(), now: RESET + H }).ok, true)
  assert.equal(pick({ type: 'normal', models: only, usage: {}, eff: eff(), now: NOW }).ok, true)
})

test('Grok stays out under Never use, and a named model of a held provider is not the picker’s business', () => {
  for (const type of TYPES) for (const p of [10, 94]) assert.notEqual(ask(type, { codex: 0, claude: 0, antigravity: 0, grok: p }, { eff: eff({ avoid: ['grok'] }) }).agent, 'grok')
  const text = renderRules(eff(), 'pick', '')
  assert.match(text, /A provider at 80% or more of its week is not a default.*When your owner names that provider or one of its models, use it/)
  const media = shipped.rules.find((r: any) => r.id === 'media').text
  assert.match(media, /--agent antigravity --model gemini-4-neon/)
})

test('the command bots run reads the owner’s choice beside settings.json', async () => {
  const root = mkdtempSync(join(tmpdir(), 'weekly-pick-'))
  const dir = join(root, 'live')
  mkdirSync(dir)
  writeFileSync(join(dir, 'defaults.json'), JSON.stringify(shipped))
  const run = (_: string, args: string[], __: any, done: any) => done(null, JSON.stringify({ ok: true, result: args[0] === 'agent' ? [listing[1]] : accounts({ codex: 94 }) }))
  assert.equal((await main(['normal'], { run, dir, now: NOW })).code, 1)
  writeFileSync(join(root, 'weekly.json'), JSON.stringify({ choices: { codex: { choice: 'allow', until: RESET } } }))
  assert.equal((await main(['normal'], { run, dir, now: NOW })).code, 0)
  writeFileSync(join(root, 'weekly.json'), 'not json')
  assert.equal((await main(['normal'], { run, dir, now: NOW })).code, 1)
  rmSync(root, { recursive: true, force: true })
})

test('Switch model by usage leaves a provider past the line, and stays once it is allowed', () => {
  const two = readModels([listing[0], listing[1]])
  const base = { type: 'complex', agent: 'claude', model: 'claude-sonnet-5-6', models: two, now: NOW, open: { home: false, any: false } }
  const d = decide({ ...base, usage: usage({ claude: 82, codex: 70 }), eff: eff() })
  assert.equal(d.change, true)
  assert.equal(d.agent, 'codex')
  assert.equal(d.why, 'claude is at 82% of its week')
  assert.equal(decide({ ...base, held: true, usage: usage({ claude: 82, codex: 70 }), eff: eff() }).change, true)
  assert.equal(decide({ ...base, usage: usage({ claude: 82, codex: 70 }), eff: eff({}, { claude: { choice: 'allow', until: RESET } }) }).change, false)
  assert.equal(decide({ ...base, usage: usage({ claude: 82, codex: 90 }), eff: eff() }).change, false)
})

test('an open chat stays where it is past the line or turned off; the hard limit still moves it', () => {
  const two = readModels([listing[0], listing[1]])
  const base = { type: 'complex', agent: 'claude', model: 'claude-sonnet-5-6', models: two, now: NOW }
  for (const [u, e] of [[{ claude: 82, codex: 10 }, eff()], [{ claude: 50, codex: 10 }, eff({ avoid: ['claude'] })]] as const) {
    const d: any = decide({ ...base, usage: usage(u), eff: e })
    assert.equal(d.change, false)
    assert.match(d.note, /stays until you choose on Status/)
  }
  const hard: any = decide({ ...base, usage: usage({ claude: 99, codex: 10 }), eff: eff() })
  assert.equal(hard.change, true)
  assert.match(hard.why, /claude is at its limit/)
})

test('one alert for each provider and week', async () => {
  const home = mkdtempSync(join(tmpdir(), 'weekly-tell-'))
  let at = NOW
  let used = accounts({ codex: 79, grok: 94 })
  const notes: any[] = []
  const own = createDefaults({ home })
  mkdirSync(own.paths.root, { recursive: true })
  writeFileSync(join(own.paths.root, 'settings.json'), JSON.stringify({ avoid: ['grok'] }))
  const weekly = createWeekly({ own, run: async () => JSON.stringify({ ok: true, result: used }), now: () => at, notify: (n: any) => notes.push(n) })
  await weekly.tick()
  await weekly.tick()
  assert.equal(notes.length, 1)
  assert.equal(notes[0].title, 'Grok is at 94% of its week')
  assert.match(notes[0].body, /It resets .* You turned it off, so it is only used when you name it\./)
  used = accounts({ codex: 81, grok: 95 })
  await weekly.tick()
  assert.deepEqual(notes.map((n) => n.title), ['Grok is at 94% of its week', 'Codex is at 81% of its week'])
  assert.match(notes[1].body, /no longer picks it/)
  at = RESET + 2 * H
  used = accounts({ codex: 85 }, at + 168 * H)
  used.rateLimits.codex.updatedAt = at
  await weekly.tick()
  assert.equal(notes.length, 3)
  rmSync(home, { recursive: true, force: true })
})

test('one family’s own week is its own entry', () => {
  const u = readUsage({ rateLimits: { antigravity: { provider: 'antigravity', status: 'ok', updatedAt: NOW, buckets: [{ ...week(85), group: 'Gemini models' }, { ...week(20), group: 'Claude and GPT models' }] } } })
  assert.deepEqual(holdsNow(u, eff(), NOW).map((h) => [h.key, h.used]), [['antigravity:google', 85]])
})

test('the move message names the replacement and asks for one successor only', () => {
  const base = { bot: 'Alpha', used: 94, name: 'Grok', sessionId: '11111111-2222-3333-4444-555555555555', agent: 'codex', model: 'gpt-6.2-sol', effort: null }
  assert.match(moveMessage({ ...base, kind: 'chat' }), /automations create --bot "Alpha".*--runs-in new --agent codex --model gpt-6\.2-sol/)
  assert.match(moveMessage({ ...base, kind: 'chat', bot: null }), /agent launch --agent codex --model gpt-6\.2-sol/)
  assert.match(moveMessage({ ...base, kind: 'worker' }), /worker-start --retry-of/)
  for (const kind of ['chat', 'worker']) assert.ok(!moveMessage({ ...base, kind }).includes('\n'))
})

// ---- through the worker, as the panel asks ----
const ID = (n: number) => `0000000${n}-1111-2222-3333-444444444444`
function status({ avoid = ['grok'] as string[], used = { grok: 94, codex: 30, claude: 81 }, listed = true } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'weekly-status-'))
  const own = createDefaults({ home })
  mkdirSync(own.paths.root, { recursive: true })
  writeFileSync(join(own.paths.root, 'settings.json'), JSON.stringify({ avoid }))
  const calls: string[][] = []
  const ok = (result: any) => JSON.stringify({ ok: true, result })
  const agent = (n: number, provider: string, state: string, title: string) => ({ orcaSessionId: ID(n), kind: 'chat', agent: provider, state, title, worktreeId: null, updatedAt: NOW })
  const run = async (args: string[]) => {
    calls.push(args)
    const k = args.join(' ')
    if (k.startsWith('account list')) return ok(accounts(used))
    if (k.startsWith('agent models')) return ok(listing)
    if (k.startsWith('agent list')) return ok({ agents: [agent(1, 'grok', 'working', 'Grok task'), ...(listed ? [agent(2, 'grok', 'done', 'Grok home')] : []), agent(3, 'claude', 'done', 'Claude task'), agent(4, 'codex', 'done', 'Codex task')] })
    if (k.startsWith('bot list')) return ok({ bots: [{ id: 'b1', name: 'Alpha', agent: 'grok' }], unreachable: [] })
    if (k.startsWith('bot chats')) return ok({ bot: 'Alpha', chats: [{ id: ID(1), title: 'Grok task' }, { id: ID(2), title: 'Grok home', home: true }, { id: ID(3), title: 'Claude task' }] })
    if (k.startsWith('agent send')) return ok({ status: 'accepted' })
    if (k.startsWith('bot set')) return ok({ bot: { agent: args[args.indexOf('--agent') + 1], launch: { model: args[args.indexOf('--model') + 1] } } })
    if (k.startsWith('worktree ps')) return ok({ worktrees: [] })
    if (k.startsWith('project list')) return ok({ projects: [] })
    if (k.startsWith('bot work list')) return ok({ botId: 'b1', botName: 'Alpha', items: [] })
    if (k.startsWith('orchestration worker-list')) return ok({ workers: [] })
    throw new Error(`unexpected ${k}`)
  }
  const orca = mountWorker({ default: createActivate({ defaults: own, home, run, now: () => NOW, agents: async () => ({ workspaces: [], agentsByWorkspace: new Map(), skipped: 0, truncated: false }) }) }, { host: mockHost({}) })
  return { home, root: own.paths.root, calls, orca, done: () => rmSync(home, { recursive: true, force: true }) }
}

test('Status lists each paused provider with its open chats, and changes nothing by reading', async () => {
  const c = status()
  const panel = await c.orca
  const r: any = await panel.request('workers.read')
  assert.equal(r.ok, true, r.message)
  assert.deepEqual(r.paused.map((p: any) => [p.name, p.used, p.excluded, p.choice, p.chats.map((x: any) => `${x.kind}:${x.title}`)]), [
    ['Grok', 94, true, null, ['home:Grok home', 'chat:Grok task']],
    ['Claude', 81, false, null, ['chat:Claude task']]
  ])
  assert.ok(!JSON.stringify(r.paused).includes(ID(1)), 'no session id leaves the worker')
  assert.ok(!c.calls.some((a) => a[1] === 'send' || a[1] === 'set'))

  const no: any = await panel.request('action.plan', { kind: 'weekly.allow', hold: 'grok' })
  assert.equal(no.ok, false)
  assert.match(no.message, /Never use/)

  const plan: any = await panel.request('action.plan', { kind: 'weekly.allow', hold: 'claude' })
  assert.equal(plan.ok, true)
  assert.equal((await panel.request('action.apply', { token: plan.token }) as any).ok, true)
  assert.equal(JSON.parse(readFileSync(join(c.root, 'weekly.json'), 'utf8')).choices.claude.until, RESET)
  c.done()
})

test('moving a chat sends one message after Confirm, and never a second', async () => {
  const c = status()
  const panel = await c.orca
  const r: any = await panel.request('workers.read')
  const grok = r.paused.find((p: any) => p.id === 'grok')
  const task = grok.chats.find((x: any) => x.title === 'Grok task')
  const plan: any = await panel.request('action.plan', { kind: 'weekly.move', key: task.key })
  assert.equal(plan.ok, true, plan.message)
  assert.match(plan.summary.join(' '), /cannot change the model of an open chat/)
  assert.ok(!c.calls.some((a) => a[1] === 'send'), 'nothing is sent before Confirm')
  const again: any = await panel.request('action.plan', { kind: 'weekly.move', key: task.key })
  assert.equal((await panel.request('action.apply', { token: plan.token }) as any).ok, true)
  assert.equal((await panel.request('action.apply', { token: again.token }) as any).ok, false)
  const sent = c.calls.filter((a) => a[1] === 'send')
  assert.equal(sent.length, 1)
  assert.equal(sent[0][2], `orca_session_id:${ID(1)}`)
  assert.match(sent[0][3], /94% of its week.*--agent codex/)

  // The Home Chat follows its bot's default, so the bot is changed instead.
  const home = grok.chats.find((x: any) => x.kind === 'home')
  const move: any = await panel.request('action.plan', { kind: 'weekly.move', key: home.key })
  assert.match(move.summary.join(' '), /Change the default for Alpha.*Home Chat on Grok moves/)
  assert.equal((await panel.request('action.apply', { token: move.token }) as any).ok, true)
  assert.equal(c.calls.filter((a) => a[1] === 'set').length, 1)
  assert.equal(c.calls.filter((a) => a[1] === 'send').length, 1)
  c.done()
})

test('a Home Chat Orca lists no agent for is on the card, and moving it keeps the bot following', async () => {
  const c = status({ listed: false })
  writeFileSync(join(c.root, 'follow.json'), JSON.stringify({ bots: { b1: { name: 'Alpha', type: 'normal', agent: 'grok', model: null, changes: [] } } }))
  const panel = await c.orca
  const r: any = await panel.request('workers.read')
  const home = r.paused.find((p: any) => p.id === 'grok').chats[0]
  assert.deepEqual([home.kind, home.newToo], ['home', true])
  const move: any = await panel.request('action.plan', { kind: 'weekly.move', key: home.key })
  assert.match(move.summary.join(' '), /stays on for this bot/)
  assert.equal((await panel.request('action.apply', { token: move.token }) as any).ok, true)
  assert.equal(JSON.parse(readFileSync(join(c.root, 'follow.json'), 'utf8')).bots.b1.agent, 'codex')
})

test('letting a chat finish sends nothing', async () => {
  const c = status()
  const panel = await c.orca
  const r: any = await panel.request('workers.read')
  const chat = r.paused.find((p: any) => p.id === 'grok').chats.find((x: any) => x.kind === 'chat')
  const plan: any = await panel.request('action.plan', { kind: 'weekly.finish', key: chat.key })
  assert.equal((await panel.request('action.apply', { token: plan.token }) as any).ok, true)
  assert.ok(!c.calls.some((a) => a[1] === 'send' || a[1] === 'set'))
  assert.equal(JSON.parse(readFileSync(join(c.root, 'weekly.json'), 'utf8')).chats[ID(1)].state, 'finish')
  c.done()
})
