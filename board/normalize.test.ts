import { assert, test } from 'orca/testing'
import { applyWorkerInfo, isCursor, normalizeBots, normalizeItem, normalizePages, normalizeQuota, normalizeWorkList, normalizeWorkerInfo } from './normalize.mjs'

// Synthetic only. Shapes mirror the CLI envelopes; every value is invented.
const BOT = { id: 'bot-1', name: 'Example Bot' }
const LONG = 'Decide whether the synthetic planning summary keeps the long form with the full appendix of every sample project, or switches to the short one-page version for the whole sample portfolio'
const raw = (over = {}) => ({
  uid: 'item-aaa',
  number: 7,
  title: '  Exact   Title  ',
  status: 'planned',
  chat: { id: 'c1', kind: 'home', title: 'SECRET CHAT TITLE' },
  description: { text: 'SECRET DESCRIPTION' },
  doneMeans: 'SECRET DONE',
  question: null,
  links: [
    { kind: 'dispatch', ref: 'ctx_abc123', title: 'SECRET LINK TITLE', state: 'working', agent: 'claude', report: { text: 'SECRET REPORT' } },
    { kind: 'pr', ref: 'pr:o/r#1', state: 'open' }
  ],
  ...over
})
const page = (items, extra = {}) => ({ ok: true, result: { botId: BOT.id, botName: BOT.name, items, counts: { done: 9, planned: items.length }, ...extra } })

test('allowlist keeps exact title and owner bot and drops every other free-text field', () => {
  const out = normalizeItem(raw(), BOT.name)
  assert.equal(out.title, '  Exact   Title  ')
  assert.equal(out.id, 'item-aaa')
  assert.equal(out.number, 7)
  assert.equal(out.bot, 'Example Bot')
  assert.equal(out.origin, 'Home chat')
  assert.equal(out.kind, 'unknown')
  assert.deepEqual(out.workers, [{ ref: 'ctx_abc123', state: 'working', agent: 'claude', model: 'unknown', workspace: 'unknown' }])
  assert.ok(!JSON.stringify(out).includes('SECRET'))
})

test('action only from a real question on a Needs you item; review is never derived', () => {
  const ask = { text: 'SECRET QUESTION', options: [{ label: 'SECRET OPTION' }] }
  const needs = normalizeItem(raw({ status: 'needs_you', question: ask }), BOT.name)
  assert.equal(needs.kind, 'action')
  assert.ok(!JSON.stringify(needs).includes('SECRET'))
  assert.equal(normalizeItem(raw({ status: 'needs_you', question: null }), BOT.name).kind, 'unknown')
  assert.equal(normalizeItem(raw({ status: 'in_progress', question: ask }), BOT.name).kind, 'unknown')
  const withPr = normalizeItem(raw({ status: 'needs_you', question: null, links: [{ kind: 'pr', ref: 'pr:o/r#1', pr: { review: 'requested' } }] }), BOT.name)
  assert.equal(withPr.kind, 'unknown')
})

test('long exact title is not truncated', () => {
  assert.equal(normalizeItem(raw({ title: LONG }), BOT.name).title, LONG)
})

test('unknown or hostile values degrade to unknown, never pass through', () => {
  const out = normalizeItem(raw({ status: 'surprise', chat: { kind: '<b>x</b>' }, links: [{ kind: 'dispatch', ref: '<img onerror=1>', state: 'odd', agent: 'Bad Agent!' }] }), BOT.name)
  assert.equal(out.status, 'unknown')
  assert.equal(out.statusLabel, 'Unknown status')
  assert.equal(out.origin, 'unknown')
  assert.deepEqual(out.workers, [{ ref: 'unknown', state: 'unknown', agent: 'unknown', model: 'unknown', workspace: 'unknown' }])
})

test('rejects items without a stable id, number or title', () => {
  assert.equal(normalizeItem(raw({ uid: '' }), BOT.name), null)
  assert.equal(normalizeItem(raw({ number: 0 }), BOT.name), null)
  assert.equal(normalizeItem(raw({ title: 5 }), BOT.name), null)
  assert.equal(normalizeItem(null, BOT.name), null)
})

test('pages merge in order, dedupe by id, and counts are checked', () => {
  const a = page([raw({ uid: 'a', number: 1 }), raw({ uid: 'b', number: 2, status: 'in_progress' })], { counts: { done: 4, planned: 1, in_progress: 2 } })
  const b = page([raw({ uid: 'b', number: 2 }), raw({ uid: 'c', number: 3 })], { counts: { done: 4, planned: 1, in_progress: 2 } })
  const out = normalizePages([a, b], BOT)
  assert.deepEqual(out.items.map((i) => i.id), ['a', 'b', 'c'])
  assert.equal(out.pageCount, 2)
  assert.equal(out.countsMatch, true)
  assert.equal(normalizePages([page([raw()], { counts: { planned: 5 } })], BOT).countsMatch, false)
})

test('empty open list is valid', () => {
  const out = normalizePages([page([], { counts: { done: 3 } })], BOT)
  assert.deepEqual(out.items, [])
  assert.equal(out.countsMatch, true)
})

test('answers for a different bot and malformed envelopes throw coded errors', () => {
  const code = (fn) => { try { fn() } catch (e) { return e.code } return null }
  assert.equal(code(() => normalizePages([{ ok: true, result: { botId: 'x', botName: 'Someone Else', items: [] } }], BOT)), 'wrong_bot')
  assert.equal(code(() => normalizePages([{ ok: true, result: { botId: 'other', botName: BOT.name, items: [] } }], BOT)), 'wrong_bot')
  assert.equal(code(() => normalizePages([{ ok: false, error: { code: 'x' } }], BOT)), 'bad_output')
  assert.equal(code(() => normalizePages([page([{ nope: 1 }])], BOT)), 'bad_output')
  assert.equal(code(() => normalizePages([], BOT)), 'bad_output')
})

test('bot list keeps safe unique names and counts the rest as skipped', () => {
  const out = normalizeBots({ ok: true, result: { bots: [{ id: 'b1', name: 'Alpha' }, { id: 'b2', name: 'Beta Two', specialty: 'SECRET' }, { id: 'b3', name: '--evil' }, { id: 'b4', name: 'Alpha' }, { id: 'b5' }] } })
  assert.deepEqual(out.bots, [{ id: 'b1', name: 'Alpha' }, { id: 'b2', name: 'Beta Two' }])
  assert.equal(out.skipped, 3)
  assert.ok(!JSON.stringify(out).includes('SECRET'))
})

test('worker info reads the model and reduces the workspace to its last segment', () => {
  const show = (r) => ({ ok: true, result: { dispatchId: 'ctx_1', ...r } })
  assert.deepEqual(normalizeWorkerInfo(show({ settings: { configured: { model: 'model-a' } }, workspace: 'C:\\Users\\someone\\work\\repo\\ws-one' }), 'ctx_1'), { model: 'model-a', workspace: 'ws-one' })
  assert.deepEqual(normalizeWorkerInfo(show({ settings: { runtime: { model: 'model-b' } }, workspace: 'ws-two' }), 'ctx_1'), { model: 'model-b', workspace: 'ws-two' })
  assert.deepEqual(normalizeWorkerInfo(show({ settings: {}, workspace: '/' }), 'ctx_1'), { model: 'unknown', workspace: 'unknown' })
  assert.deepEqual(normalizeWorkerInfo(show({ settings: { configured: { model: '<b>x</b>' } } }), 'ctx_1'), { model: 'unknown', workspace: 'unknown' })
  assert.deepEqual(normalizeWorkerInfo(show({}), 'ctx_other'), { model: 'unknown', workspace: 'unknown' })
  assert.deepEqual(normalizeWorkerInfo({ ok: false }, 'ctx_1'), { model: 'unknown', workspace: 'unknown' })
  const out = normalizeWorkerInfo(show({ workspace: '/home/u/secret-root/ws' }), 'ctx_1')
  assert.ok(!JSON.stringify(out).includes('secret-root'))
})

test('applyWorkerInfo fills only workers the CLI answered for', () => {
  const items = [normalizeItem(raw(), BOT.name)]
  applyWorkerInfo(items, new Map([['ctx_abc123', { model: 'model-a', workspace: 'ws-one' }]]))
  assert.equal(items[0].workers[0].model, 'model-a')
  assert.equal(items[0].workers[0].workspace, 'ws-one')
  const other = [normalizeItem(raw(), BOT.name)]
  applyWorkerInfo(other, new Map())
  assert.equal(other[0].workers[0].model, 'unknown')
})

test('quota keeps only ok providers with real percentages and no account data', () => {
  const win = (p, at) => ({ usedPercent: p, windowMinutes: 300, resetsAt: at, resetDescription: '13:00' })
  const out = normalizeQuota({
    ok: true,
    result: {
      claude: { email: 'SECRET' },
      rateLimits: {
        claude: { status: 'ok', session: win(36, 1000), weekly: win(51, 2000), extraUsage: { spent: 12 } },
        codex: { status: 'unavailable', session: win(10, 1) },
        antigravity: { status: 'ok', session: win(150, 1), weekly: { usedPercent: 'x' } },
        gemini: { status: 'ok', session: win(1, 1) }
      }
    }
  })
  assert.deepEqual(out, { claude: { session: { usedPercent: 36, resetsAt: 1000 }, weekly: { usedPercent: 51, resetsAt: 2000 } } })
  assert.deepEqual(normalizeQuota({ ok: false }), {})
  assert.deepEqual(normalizeQuota(null), {})
})

test('cursor pattern', () => {
  assert.ok(isCursor('1766300000000:42'))
  assert.ok(!isCursor('a b'))
  assert.ok(!isCursor('--json'.repeat(20)))
  assert.ok(!isCursor(''))
  assert.ok(!isCursor(5))
})

test('work list names count only when the CLI also lists the workspace', () => {
  const out = normalizeWorkList({ ok: true, result: { items: [{ dispatchId: 'ctx_1', workspace: 'ws-a' }, { dispatchId: 'ctx_2', workspace: 'ws-x' }, { dispatchId: '--bad', workspace: 'ws-a' }], workspaces: [{ id: 'i', name: 'ws-a' }] } })
  assert.deepEqual([...out], [['ctx_1', 'ws-a']])
  assert.equal(normalizeWorkList(null).size, 0)
})
