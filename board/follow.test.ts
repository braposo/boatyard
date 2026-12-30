import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { effective, readModels, readUsage } from '../bundled/pick.mjs'
import { decide, privateIds, roleType } from './follow.mjs'

// All data here is invented.
// The weekly line is off here; weekly.test.ts covers it.
const eff = effective(JSON.parse(readFileSync(new URL('../bundled/defaults.json', import.meta.url), 'utf8')), { weeklyPercent: 101 })
const NOW = 1_800_000_000_000
const H = 3_600_000
const row = (agent: string, ids: string[]) => ({ agent, error: null, models: ids.map((id, i) => ({ id, isDefault: i === 0, efforts: [{ value: 'high' }] })) })
const models = readModels([row('claude', ['claude-sonnet-5-6', 'claude-opus-5-6']), row('codex', ['gpt-6.2-sol'])])
// Halfway through both weeks, so up to 60% used is on track.
const provider = (name: string, used: number, more: any = {}) => ({ provider: name, status: 'ok', updatedAt: NOW - 60_000, weekly: { usedPercent: used, resetsAt: NOW + 84 * H, windowMinutes: 10080 }, ...more })
const usage = (claude: number, codex: number, more: any = {}) => readUsage({ rateLimits: { claude: provider('claude', claude, more), codex: provider('codex', codex) } })
const ask = (more: any = {}) => decide({ type: 'complex', agent: 'claude', model: 'claude-sonnet-5-6', models, usage: usage(30, 30), eff, now: NOW, ...more }) as any
// claude is saved for later (65% at half the week), so the picker takes codex.
const saved = (codex: number) => usage(65, codex)

test('the type follows the role, and the Janitor has none', () => {
  assert.deepEqual(['Engineering Lead', 'bug fixer', 'Shipwright', 'Coordinator', 'Verifier', 'Gardener', 'Alpha', 'Janitor'].map(roleType), ['complex', 'complex', 'complex', 'normal', 'normal', 'normal', 'normal', null])
})

test('private bots are found by name, folder or id, and an unknown name hides everything', () => {
  const listed = [{ id: 'b1', name: 'Quill' }, { id: 'b2', name: 'Alpha' }]
  const folders = [{ slug: 'quill-folder', id: 'b1', name: 'Quill' }]
  for (const n of ['quill', 'quill-folder', 'b1']) assert.deepEqual([...privateIds(listed, folders, [n])!], ['b1'], n)
  assert.equal(privateIds(listed, folders, ['Quill', 'Ghost']), null)
})

test('provider changes only for a limit, a sign-out or 20 points more of the week', () => {
  const to = ask({ usage: saved(45) })
  assert.deepEqual([to.change, to.agent, to.model, to.effort], [true, 'codex', 'gpt-6.2-sol', 'high'])
  assert.equal(to.why, 'codex has 20 points more of its week left than claude')
  assert.equal(ask({ usage: saved(46) }).change, false)
  assert.match(ask({ usage: saved(46) }).note, /20 points more/)

  assert.match(ask({ usage: usage(100, 90) }).why, /^claude is at its limit for 4 d/)
  const out = readUsage({ rateLimits: { claude: { provider: 'claude', status: 'error', updatedAt: 0, usageMetadata: { failureKind: 'missing-credentials' } }, codex: provider('codex', 90) } })
  assert.equal(ask({ usage: out }).why, 'claude is signed out')
  // A wait the picker would sit out moves nothing.
  const short = usage(30, 30, { session: { usedPercent: 100, resetsAt: NOW + H / 2, windowMinutes: 300 } })
  assert.equal(ask({ usage: short }).change, false)
})

test('a recent provider change still switches when another has 20 points more of the week', () => {
  const recent = { switchedAt: NOW - 1 }
  assert.equal(ask({ usage: saved(10), ...recent }).change, true)
  assert.equal(ask({ usage: saved(46), ...recent }).change, false)
  assert.equal(ask({ usage: usage(100, 90), ...recent }).change, true)
})

test('a newer model alone never changes anything', () => {
  const newer = readModels([row('claude', ['claude-sonnet-9-1', 'claude-sonnet-5-6']), row('codex', ['gpt-6.2-sol'])])
  assert.match(ask({ models: newer }).note, /stays on claude-sonnet-5-6/)
  // Gone from the list, never to be used, or nothing set yet: then the picker's choice.
  assert.equal(ask({ models: readModels([row('claude', ['claude-sonnet-9-1'])]) }).model, 'claude-sonnet-9-1')
  assert.equal(ask({ models: newer, eff: { ...eff, avoid: ['claude-sonnet-5-6'] } }).model, 'claude-sonnet-9-1')
  assert.equal(ask({ models: newer, model: null }).model, 'claude-sonnet-9-1')
})

test('no usage data or a failed listing changes nothing', () => {
  const stale = readUsage({ rateLimits: { claude: provider('claude', 100, { updatedAt: NOW - 2 * H }), codex: provider('codex', 10, { updatedAt: NOW - 2 * H }) } })
  const onlyTheirs = readUsage({ rateLimits: { codex: provider('codex', 10) } })
  const onlyMine = readUsage({ rateLimits: { claude: provider('claude', 100) } })
  for (const u of [{}, stale, onlyTheirs, onlyMine]) assert.equal(ask({ usage: u }).change, false)
  assert.equal(ask({ usage: {}, model: null }).change, false)
  assert.match(ask({ models: {} }).note, /no models/)
  assert.match(ask({ models: readModels([row('codex', ['gpt-6.2-sol'])]), usage: usage(30, 10) }).note, /did not list the models of claude/)
  assert.match(ask({ usage: usage(100, 100) }).note, /no model is available/)
  assert.equal(ask({ agent: null }).change, false)
})

// The 28 December stall: the week looked fine while the 5-hour limit was about to run out.
const short = (claude: number, codex: number) =>
  readUsage({ rateLimits: { claude: provider('claude', 30, { session: { usedPercent: claude, resetsAt: NOW + 2 * H, windowMinutes: 300 } }), codex: provider('codex', 26, { session: { usedPercent: codex, resetsAt: NOW + 2 * H, windowMinutes: 300 } }) } })

test('a nearly full 5-hour limit moves the bot, and is never moved onto', () => {
  const on = { agent: 'codex', model: 'gpt-6.2-sol' }
  const away = ask({ ...on, usage: short(10, 73) })
  assert.deepEqual([away.change, away.agent], [true, 'claude'])
  assert.equal(away.why, 'codex is nearly full: 5-hour limit 73% used, weekly 26% used, resets in 4 d')
  assert.equal(ask({ ...on, usage: short(10, 69) }).change, false)
  assert.match(ask({ usage: short(5, 73) }).note ?? '', /still the one/)
  assert.equal(ask({ ...on, usage: short(75, 80) }).change, false, 'nowhere better to go')
})
