import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, copyFileSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { effective, main, pick, readModels, readUsage, resolveRoute } from '../bundled/pick.mjs'

// All data here is invented.
const defaults = JSON.parse(readFileSync(new URL('../bundled/defaults.json', import.meta.url), 'utf8'))
// The pacing rules alone: several cases use weeks past 80%. The weekly line is in weekly.test.ts.
const eff = effective(defaults, { weeklyPercent: 101 })
const NOW = 1_800_000_000_000
const H = 3_600_000
const DAY = 24 * H
const WEEK = 10080

const row = (agent: string, ids: string[], error: any = null) => ({ agent, error, models: ids.map((id, i) => ({ id, isDefault: i === 0, efforts: [{ value: 'medium' }, { value: 'high' }] })) })
const CLAUDE = row('claude', ['claude-opus-5-6', 'claude-sonnet-5-6', 'claude-haiku-5-5', 'sonnet', 'opus'])
const CODEX = row('codex', ['gpt-6.2-sol', 'gpt-6.3-astra', 'gpt-5.6-luna'])
const AG = row('antigravity', ['gemini-4-neon', 'gemini-4-carbon', 'gemini-4-hydrogen', 'claude-opus-5-5', 'claude-sonnet-5-5'])
const ALL = readModels([CLAUDE, CODEX, AG])

const weekly = (used: number, resetsIn: number) => ({ usedPercent: used, resetsAt: NOW + resetsIn, windowMinutes: WEEK })
const session = (used: number, resetsIn: number) => ({ usedPercent: used, resetsAt: NOW + resetsIn, windowMinutes: 300 })
const limits = (provider: string, more: any) => ({ provider, status: 'ok', updatedAt: NOW - 60_000, ...more })
const usageOf = (rateLimits: any) => readUsage({ rateLimits })
const ask = (type: string, more: any = {}) => pick({ type, models: ALL, usage: {}, eff, now: NOW, ...more })

test('a quota about to reset is used and one far ahead of the clock is saved for later', () => {
  const usage = usageOf({ claude: limits('claude', { weekly: weekly(73, 7 * H) }), codex: limits('codex', { weekly: weekly(92, 4 * DAY) }) })
  const models = readModels([CLAUDE, CODEX])
  const r: any = ask('normal', { models, usage })
  assert.equal(r.agent, 'claude') // codex is first in the order, but saved
  assert.equal(r.model, 'claude-sonnet-5-6')
  assert.match(r.reason, /claude weekly 73% used, resets in 7 h/)
  assert.match(r.reason, /codex: weekly 92% used, resets in 4 d, saved for later/)
})

test('with one provider it chooses between its smaller and larger models', () => {
  const models = readModels([CLAUDE])
  assert.equal((ask('small', { models }) as any).model, 'claude-haiku-5-5')
  assert.equal((ask('normal', { models }) as any).model, 'claude-sonnet-5-6')
  assert.equal((ask('hard', { models }) as any).model, 'claude-opus-5-6')
  const review: any = ask('review', { models, author: { agent: 'claude', model: 'claude-opus-5-6' } })
  assert.equal(review.agent, 'claude')
  assert.notEqual(review.model, 'claude-opus-5-6')
  assert.match(review.reason, /same provider as the author, a different model/)
})

test('a review never goes to the author’s provider or maker when another is usable', () => {
  for (const author of [{ agent: 'claude' }, { agent: 'claude', model: 'claude-sonnet-5-6' }]) {
    const r: any = ask('review', { author })
    assert.notEqual(r.agent, 'claude')
    assert.doesNotMatch(r.model, /^claude/) // not the same maker through another door
  }
  assert.notEqual((ask('review', { author: { agent: 'codex' } }) as any).agent, 'codex')
  // Even when the other provider is saved for later.
  const usage = usageOf({ codex: limits('codex', { weekly: weekly(92, 4 * DAY) }) })
  assert.equal((ask('review', { models: readModels([CLAUDE, CODEX]), usage, author: { agent: 'claude' } }) as any).agent, 'codex')
})

test('at a limit: a short wait is waited for, a long one is skipped', () => {
  const models = readModels([CLAUDE])
  const short: any = ask('normal', { models, usage: usageOf({ claude: limits('claude', { session: session(100, 30 * 60_000) }) }) })
  assert.equal(short.ok, true)
  assert.equal(short.waitUntil, NOW + 30 * 60_000)
  assert.match(short.reason, /wait 30 min first/)
  const long: any = ask('normal', { models, usage: usageOf({ claude: limits('claude', { session: session(100, 3 * H) }) }) })
  assert.equal(long.ok, false)
  assert.equal(long.availableAt, NOW + 3 * H)
  const other: any = ask('normal', { usage: usageOf({ claude: limits('claude', { session: session(100, 3 * H) }), codex: limits('codex', { session: session(10, H) }) }) })
  assert.equal(other.agent, 'codex')
})

test('everything at its limit says so and when the first one is back', () => {
  const usage = usageOf({ claude: limits('claude', { weekly: weekly(100, 2 * DAY) }), codex: limits('codex', { weekly: weekly(100, DAY) }) })
  const r: any = ask('complex', { models: readModels([CLAUDE, CODEX]), usage })
  assert.equal(r.ok, false)
  assert.equal(r.availableAt, NOW + DAY)
  assert.match(r.reason, /Every usable model is at its limit/)
})

test('usage missing or stale: chosen on fit, said so, and no percentage guessed', () => {
  for (const usage of [{}, usageOf({ codex: { ...limits('codex', { weekly: weekly(100, DAY) }), updatedAt: NOW - 3 * H } }), usageOf({ codex: { provider: 'codex', status: 'error', updatedAt: NOW } })]) {
    const r: any = ask('normal', { models: readModels([CODEX]), usage })
    assert.equal(r.model, 'gpt-6.2-sol')
    assert.match(r.reason, /no current usage data, so chosen on fit alone/)
    assert.doesNotMatch(r.reason, /\d+%/)
  }
})

test('an installed agent that is signed out is not picked, and the reason says it', () => {
  const usage = usageOf({ codex: { provider: 'codex', status: 'error', updatedAt: NOW, usageMetadata: { failureKind: 'missing-credentials' } } })
  const r: any = ask('normal', { models: readModels([CLAUDE, CODEX]), usage })
  assert.equal(r.agent, 'claude')
  assert.match(r.reason, /codex: signed out/)
  const none: any = ask('normal', { models: readModels([row('claude', ['x'], 'not installed')]) })
  assert.equal(none.ok, false)
})

test('model names newer than any known are matched by family, newest first', () => {
  const models = readModels([row('claude', ['claude-sonnet-5-6', 'claude-sonnet-9-1', 'sonnet']), row('codex', ['gpt-6.2-sol', 'gpt-11.4-sol'])])
  assert.equal(resolveRoute('claude:sonnet', models)?.model, 'claude-sonnet-9-1')
  assert.equal(resolveRoute('codex:sol', models)?.model, 'gpt-11.4-sol')
  // Nothing in the order matches: the agent's own default, labelled.
  const r: any = ask('normal', { models: readModels([row('hermes', ['totally-new-model'])]) })
  assert.equal(r.model, 'totally-new-model')
  assert.match(r.reason, /not in your model order/)
})

test('carbon and orchestrator models are never picked by default', () => {
  const models = readModels([row('antigravity', ['gemini-4-carbon', 'gemini-pro-orchestrator'])])
  for (const type of ['small', 'normal', 'complex', 'hard', 'review']) assert.equal((ask(type, { models }) as any).ok, false, type)
})

const GEMINI = ['gemini-4-neon', 'gemini-4-hydrogen', 'gemini-pro-orchestrator-neon', 'gemini-pro-orchestrator', 'claude-opus-5-5', 'claude-sonnet-5-5']
const WITH_FABLE = row('claude', ['claude-opus-5-6', 'claude-sonnet-5-6', 'claude-fable-5-1', 'claude-fable-5-2', 'fable'])
const short = (r: any) => `${r.agent}:${r.model}@${r.effort}`

test('Gemini Neon comes before Antigravity’s Claude models', () => {
  const models = readModels([row('antigravity', GEMINI)])
  assert.deepEqual(['normal', 'complex', 'hard', 'review'].map((t) => short(ask(t, { models }))), ['antigravity:gemini-4-neon@medium', 'antigravity:gemini-4-neon@medium', 'antigravity:gemini-4-neon@high', 'antigravity:gemini-4-neon@high'])
  // The Gemini quota spent: Antigravity's Claude bucket takes over.
  const usage = usageOf({ antigravity: limits('antigravity', { buckets: [{ ...weekly(100, DAY), group: 'Gemini Models' }, { ...weekly(10, DAY), group: 'Claude and GPT models' }] }) })
  assert.deepEqual(['normal', 'complex', 'hard', 'review'].map((t) => (ask(t, { models, usage }) as any).model), ['claude-sonnet-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5', 'claude-opus-5-5'])
})

test('Orchestrator Neon is open to routine work, the other orchestrator is not', () => {
  const models = readModels([row('antigravity', GEMINI)])
  assert.equal((ask('normal', { models, eff: { ...eff, avoid: ['antigravity:neon'] } }) as any).model, 'gemini-pro-orchestrator-neon')
  // As the agent's own default too.
  assert.equal(resolveRoute('antigravity:*', readModels([row('antigravity', ['gemini-pro-orchestrator-neon'])]))?.model, 'gemini-pro-orchestrator-neon')
  assert.equal(resolveRoute('antigravity:*', readModels([row('antigravity', ['gemini-pro-orchestrator'])])), null)
})

test('Fable is picked only while Orca reports a Fable window for the account', () => {
  const models = readModels([WITH_FABLE])
  const seven = weekly(10, DAY)
  const stale = { ...limits('claude', { weekly: seven, fableWeekly: seven }), updatedAt: NOW - 3 * H }
  for (const usage of [{}, usageOf({ claude: limits('claude', { weekly: seven }) }), usageOf({ claude: stale })]) {
    const r: any = ask('review', { models, usage })
    assert.equal(r.model, 'claude-opus-5-6')
    assert.match(r.reason, /claude-fable-5-2: Orca reports no Fable window/)
    // Not through the same-provider fallback either.
    assert.equal((ask('review', { models, usage, author: { agent: 'claude', model: 'claude-opus-5-6' } }) as any).model, 'claude-sonnet-5-6')
    assert.equal(ask('review', { models: readModels([row('claude', ['claude-fable-5-2'])]), usage }).ok, false)
  }
})

test('Fable reviews other makers’ work, and its own weekly window can hold it back', () => {
  const models = readModels([WITH_FABLE, CODEX])
  const review = (claude: any, author: string = 'codex') => ask('review', { models, author: { agent: author }, usage: usageOf({ claude: limits('claude', claude) }) }) as any
  assert.equal(review({ weekly: weekly(10, DAY), fableWeekly: weekly(10, DAY) }).model, 'claude-fable-5-2')
  assert.equal(review({ weekly: weekly(10, DAY), fableWeekly: weekly(10, DAY) }, 'claude').agent, 'codex')
  assert.equal(review({ weekly: weekly(10, DAY), fableWeekly: weekly(100, DAY) }).model, 'claude-opus-5-6')
  // Ahead of the clock on Fable's window alone: saved for later.
  assert.equal(review({ weekly: weekly(10, 4 * DAY), fableWeekly: weekly(90, 4 * DAY) }).model, 'claude-opus-5-6')
  const tight = review({ weekly: weekly(10, DAY), fableWeekly: weekly(100, DAY) })
  assert.doesNotMatch(tight.reason, /skipped claude/)
  // Fable's window says nothing about other Claude models.
  assert.equal((ask('hard', { models, usage: usageOf({ claude: limits('claude', { fableWeekly: weekly(100, DAY) }) }) }) as any).model, 'claude-opus-5-6')
  // The reason names the Fable window when it is the tighter one.
  const only = ask('review', { models: readModels([row('claude', ['claude-fable-5-2'])]), usage: usageOf({ claude: limits('claude', { weekly: weekly(10, DAY), fableWeekly: weekly(90, DAY) }) }) }) as any
  assert.match(only.reason, /claude Fable weekly 90% used/)
})

test('a task that already changed provider stays or stops', () => {
  const usage = usageOf({ claude: limits('claude', { session: session(100, 3 * H) }) })
  assert.equal((ask('normal', { usage, current: 'claude' }) as any).agent, 'codex')
  assert.equal((ask('normal', { usage, current: 'claude', switched: true }) as any).ok, false)
})

test('no email, id or organisation name from the account list reaches any output or error', async () => {
  const SECRETS = ['person@sample.invalid', 'acct-9f3b', 'Sample Organisation Ltd', 'org-77aa']
  const account = { id: SECRETS[1], email: SECRETS[0], organizationName: SECRETS[2], organizationUuid: SECRETS[3] }
  const accounts = {
    claude: { accounts: [account], activeAccountId: SECRETS[1] },
    codex: { accounts: [account], systemDefault: { hasAuth: true, email: SECRETS[0] } },
    rateLimits: { claude: limits('claude', { weekly: weekly(40, DAY), email: SECRETS[0], accountId: SECRETS[1], usageMetadata: { organizationName: SECRETS[2] } }), codex: { provider: 'codex', status: 'error', updatedAt: NOW, error: `failed for ${SECRETS[0]} in ${SECRETS[2]}` } }
  }
  const clean = (text: string) => {
    for (const s of SECRETS) assert.ok(!text.includes(s), `leaked ${s}`)
  }
  clean(JSON.stringify(readUsage(accounts)))
  const dir = mkdtempSync(join(tmpdir(), 'pick-'))
  const live = join(dir, 'live')
  mkdirSync(live)
  copyFileSync(new URL('../bundled/defaults.json', import.meta.url), join(live, 'defaults.json'))
  const fake = (mode: string) => (_cmd: string, args: string[], _o: any, done: any) => {
    if (args[0] === 'agent') return done(null, JSON.stringify({ ok: true, result: [CLAUDE, CODEX] }))
    if (mode === 'fails') return done(new Error(`boom ${SECRETS[0]}`), JSON.stringify(accounts))
    if (mode === 'garbled') return done(null, `{ ${SECRETS[0]} ${SECRETS[1]}`)
    return done(null, JSON.stringify({ ok: true, result: accounts }))
  }
  for (const mode of ['ok', 'fails', 'garbled']) {
    for (const argv of [['normal'], ['review', '--author-provider', 'claude', '--json'], ['nonsense']]) clean((await main(argv, { run: fake(mode) as any, dir: live, now: NOW })).text)
  }
  rmSync(dir, { recursive: true, force: true })
})

test('with every provider ahead of the clock, much more of the week left beats the order', () => {
  const models = readModels([CLAUDE, CODEX])
  // Both are over ten points ahead: claude 60% of the way through its week, codex 4% through.
  const both = (claude: number, codex: number) => usageOf({ claude: limits('claude', { weekly: weekly(claude, 3 * DAY - 5 * H) }), codex: limits('codex', { weekly: weekly(codex, 7 * DAY - 7 * H) }) })

  const wide: any = ask('complex', { models, usage: both(74, 17) })
  assert.equal(short(wide), 'codex:gpt-6.2-sol@high')
  assert.match(wide.reason, /more of its week left/)
  assert.match(wide.reason, /skipped claude: weekly 74% used.*saved for later/)

  // 19 points apart keeps the order, 20 does not.
  assert.equal((ask('complex', { models, usage: both(74, 55) }) as any).agent, 'claude')
  assert.equal((ask('complex', { models, usage: both(74, 54) }) as any).agent, 'codex')
  // The order still wins when it is the one with more left.
  assert.equal((ask('normal', { models, usage: both(74, 17) }) as any).agent, 'codex')

  // One provider at its limit is not a choice, however the other stands.
  assert.equal((ask('complex', { models, usage: both(74, 100) }) as any).agent, 'claude')
  // One provider on track: it is ready, and no comparison is made.
  assert.equal((ask('complex', { models, usage: both(65, 5) }) as any).agent, 'claude')
})

test('the week-left rule leaves reviews in their order', () => {
  const models = readModels([CLAUDE, CODEX, AG])
  const usage = usageOf({
    codex: limits('codex', { weekly: weekly(80, 6 * DAY) }),
    claude: limits('claude', { weekly: weekly(20, 7 * DAY - 7 * H) }),
    antigravity: limits('antigravity', { weekly: weekly(100, DAY) })
  })
  assert.equal((ask('review', { models, usage }) as any).agent, 'codex')
  assert.equal((ask('complex', { models, usage }) as any).agent, 'claude')
})

test('a nearly full 5-hour limit sends new work elsewhere, even to a week that is saved for later', () => {
  const models = readModels([CLAUDE, CODEX])
  const usage = (codex5h: number) => usageOf({ claude: limits('claude', { session: session(6, 4 * H), weekly: weekly(90, 2 * DAY) }), codex: limits('codex', { session: session(codex5h, 2 * H), weekly: weekly(22, 6 * DAY) }) })
  assert.equal((ask('complex', { models, usage: usage(55) }) as any).agent, 'codex')
  const r: any = ask('complex', { models, usage: usage(73) })
  assert.equal(r.agent, 'claude')
  assert.match(r.reason, /codex: 5-hour limit 73% used, .*nearly full/)
  // Work already running stays where it is, and a full list of nearly full providers still answers.
  assert.equal((ask('complex', { models, usage: usage(73), current: 'codex' }) as any).agent, 'codex')
  assert.equal((ask('complex', { models: readModels([CODEX]), usage: usage(73) }) as any).agent, 'codex')
  assert.equal((ask('complex', { models, usage: usage(73), eff: { ...eff, shortPercent: 80 } }) as any).agent, 'codex')
})
