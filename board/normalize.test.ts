import { assert, test } from 'orca/testing'
import { normalizeItem, normalizePages, isCursor, BOT_NAME } from './normalize.mjs'

// Synthetic only. Shapes mirror the CLI envelope; every value is invented.
const LONG = 'Decide whether the synthetic planning summary keeps the long form with the full appendix of every sample project, or switches to the short one-page version for the whole sample portfolio'
const raw = (over = {}) => ({
  uid: 'item-aaa',
  number: 7,
  title: '  Exact   Title  ',
  status: 'planned',
  chat: { id: 'c1', kind: 'home', title: 'SECRET CHAT TITLE' },
  description: { text: 'SECRET DESCRIPTION' },
  doneMeans: 'SECRET DONE',
  question: { text: 'SECRET QUESTION' },
  links: [
    { kind: 'dispatch', ref: 'ctx_abc123', title: 'SECRET LINK TITLE', state: 'working', agent: 'claude', report: { text: 'SECRET REPORT' } },
    { kind: 'pr', ref: 'pr:o/r#1', state: 'open' }
  ],
  ...over
})
const page = (items, extra = {}) => ({ ok: true, result: { botId: 'bot-1', botName: BOT_NAME, items, counts: { done: 9, planned: items.length }, ...extra } })

test('allowlist keeps exact title and drops every other free-text field', () => {
  const out = normalizeItem(raw())
  assert.equal(out.title, '  Exact   Title  ')
  assert.equal(out.id, 'item-aaa')
  assert.equal(out.number, 7)
  assert.equal(out.origin, 'Home chat')
  assert.equal(out.kind, 'unknown')
  assert.deepEqual(out.workers, [{ ref: 'ctx_abc123', state: 'working', agent: 'claude', model: 'unknown' }])
  assert.ok(!JSON.stringify(out).includes('SECRET'))
})

test('long exact title is not truncated', () => {
  assert.equal(normalizeItem(raw({ title: LONG })).title, LONG)
})

test('unknown or hostile values degrade to unknown, never pass through', () => {
  const out = normalizeItem(raw({ status: 'surprise', chat: { kind: '<b>x</b>' }, links: [{ kind: 'dispatch', ref: '<img onerror=1>', state: 'odd', agent: 'Bad Agent!' }] }))
  assert.equal(out.status, 'unknown')
  assert.equal(out.statusLabel, 'Unknown status')
  assert.equal(out.origin, 'unknown')
  assert.deepEqual(out.workers, [{ ref: 'unknown', state: 'unknown', agent: 'unknown', model: 'unknown' }])
})

test('rejects items without a stable id, number or title', () => {
  assert.equal(normalizeItem(raw({ uid: '' })), null)
  assert.equal(normalizeItem(raw({ number: 0 })), null)
  assert.equal(normalizeItem(raw({ title: 5 })), null)
  assert.equal(normalizeItem(null), null)
})

test('pages merge in order, dedupe by id, and counts are checked', () => {
  const a = page([raw({ uid: 'a', number: 1 }), raw({ uid: 'b', number: 2, status: 'in_progress' })], { counts: { done: 4, planned: 1, in_progress: 2 } })
  const b = page([raw({ uid: 'b', number: 2 }), raw({ uid: 'c', number: 3 })], { counts: { done: 4, planned: 1, in_progress: 2 } })
  const out = normalizePages([a, b])
  assert.deepEqual(out.items.map((i) => i.id), ['a', 'b', 'c'])
  assert.equal(out.pageCount, 2)
  assert.equal(out.countsMatch, true)
  const bad = normalizePages([page([raw()], { counts: { planned: 5 } })])
  assert.equal(bad.countsMatch, false)
})

test('empty open list is valid', () => {
  const out = normalizePages([page([], { counts: { done: 3 } })])
  assert.deepEqual(out.items, [])
  assert.equal(out.countsMatch, true)
})

test('wrong bot, mixed bots and malformed envelopes throw coded errors', () => {
  const code = (fn) => { try { fn() } catch (e) { return e.code } return null }
  assert.equal(code(() => normalizePages([{ ok: true, result: { botId: 'x', botName: 'Someone Else', items: [] } }])), 'wrong_bot')
  assert.equal(code(() => normalizePages([page([]), { ok: true, result: { botId: 'other', botName: BOT_NAME, items: [] } }])), 'wrong_bot')
  assert.equal(code(() => normalizePages([{ ok: false, error: { code: 'x' } }])), 'bad_output')
  assert.equal(code(() => normalizePages([page([{ nope: 1 }])])), 'bad_output')
  assert.equal(code(() => normalizePages([])), 'bad_output')
})

test('cursor pattern', () => {
  assert.ok(isCursor('1766300000000:42'))
  assert.ok(!isCursor('a b'))
  assert.ok(!isCursor('--json'.repeat(20)))
  assert.ok(!isCursor(''))
  assert.ok(!isCursor(5))
})
