import { assert, test } from 'orca/testing'
import { applyWorkerInfo, normalizeDetail, isCursor, normalizeBots, normalizeFinished, normalizeItem, normalizePages, normalizeUsage, normalizeWorkList, normalizeWorkerInfo } from './normalize.mjs'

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
  assert.equal(out.kind, null)
  assert.deepEqual(out.workers, [{ ref: 'ctx_abc123', state: 'working', agent: 'claude', model: null, workspace: null }])
  assert.ok(!JSON.stringify(out).includes('SECRET'))
})

test('action only from a real question on a Needs you item; review is never derived', () => {
  const ask = { text: 'SECRET QUESTION', options: [{ label: 'SECRET OPTION' }] }
  const needs = normalizeItem(raw({ status: 'needs_you', question: ask }), BOT.name)
  assert.equal(needs.kind, 'action')
  assert.ok(!JSON.stringify(needs).includes('SECRET'))
  assert.equal(normalizeItem(raw({ status: 'needs_you', question: null }), BOT.name).kind, null)
  assert.equal(normalizeItem(raw({ status: 'in_progress', question: ask }), BOT.name).kind, null)
  const withPr = normalizeItem(raw({ status: 'needs_you', question: null, links: [{ kind: 'pr', ref: 'pr:o/r#1', pr: { review: 'requested' } }] }), BOT.name)
  assert.equal(withPr.kind, null)
})

test('long exact title is not truncated', () => {
  assert.equal(normalizeItem(raw({ title: LONG }), BOT.name).title, LONG)
})

test('missing or hostile values become null, never a placeholder or a pass-through', () => {
  const out = normalizeItem(raw({ status: 'surprise', chat: { kind: '<b>x</b>' }, links: [{ kind: 'dispatch', ref: '<img onerror=1>', state: 'odd', agent: 'Bad Agent!' }] }), BOT.name)
  assert.equal(out.status, 'unknown')
  assert.equal(out.statusLabel, 'Unknown status')
  assert.equal(out.origin, null)
  assert.deepEqual(out.workers, [{ ref: null, state: null, agent: null, model: null, workspace: null }])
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
  const out = normalizeBots({ ok: true, result: { bots: [{ id: 'b1', name: 'Alpha' }, { id: 'b2', name: 'Beta Two', slug: 'beta-two', specialty: 'SECRET', paused: true }, { id: 'b3', name: '--evil' }, { id: 'b4', name: 'Alpha' }, { id: 'b5' }, { id: 'b6', name: 'Reed', paused: 'yes' }] } })
  assert.deepEqual(out.bots, [{ id: 'b1', name: 'Alpha', paused: false }, { id: 'b2', name: 'Beta Two', slug: 'beta-two', paused: true }, { id: 'b6', name: 'Reed', paused: false }])
  assert.equal(out.skipped, 3)
  assert.ok(!JSON.stringify(out).includes('SECRET'))
})

test('worker info reads the model and reduces the workspace to its last segment', () => {
  const show = (r) => ({ ok: true, result: { dispatchId: 'ctx_1', ...r } })
  assert.deepEqual(normalizeWorkerInfo(show({ settings: { configured: { model: 'model-a' } }, workspace: 'C:\\Users\\someone\\work\\repo\\ws-one' }), 'ctx_1'), { model: 'model-a', workspace: 'ws-one' })
  assert.deepEqual(normalizeWorkerInfo(show({ settings: { runtime: { model: 'model-b' } }, workspace: 'ws-two' }), 'ctx_1'), { model: 'model-b', workspace: 'ws-two' })
  assert.deepEqual(normalizeWorkerInfo(show({ settings: {}, workspace: '/' }), 'ctx_1'), { model: null, workspace: null })
  assert.deepEqual(normalizeWorkerInfo(show({ settings: { configured: { model: '<b>x</b>' } } }), 'ctx_1'), { model: null, workspace: null })
  assert.deepEqual(normalizeWorkerInfo(show({}), 'ctx_other'), { model: null, workspace: null })
  assert.deepEqual(normalizeWorkerInfo({ ok: false }, 'ctx_1'), { model: null, workspace: null })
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
  assert.equal(other[0].workers[0].model, null)
})

test('usage lists every ok provider with a real percentage and keeps no account data', () => {
  const win = (p, at) => ({ usedPercent: p, windowMinutes: 300, resetsAt: at, resetDescription: '13:00' })
  const out = normalizeUsage({
    ok: true,
    result: {
      claude: { email: 'SECRET' },
      rateLimits: {
        claude: { provider: 'claude', status: 'ok', session: win(36, 1000), weekly: win(51, 2000), extraUsage: { spent: 12 }, planType: 'SECRET' },
        codex: { provider: 'codex', status: 'unavailable', session: win(10, 1) },
        opencodeGo: { provider: 'opencode-go', status: 'ok', session: win(5, 7), weekly: null },
        antigravity: { status: 'ok', session: win(150, 1), weekly: { usedPercent: 'x' } },
        gemini: { provider: 'gemini', status: 'ok', session: null, weekly: null }
      }
    }
  })
  assert.deepEqual(out, [
    { provider: 'claude', session: { usedPercent: 36, resetsAt: 1000 }, weekly: { usedPercent: 51, resetsAt: 2000 } },
    { provider: 'opencode-go', session: { usedPercent: 5, resetsAt: 7 }, weekly: null }
  ])
  assert.ok(!JSON.stringify(out).includes('SECRET'))
  assert.deepEqual(normalizeUsage({ ok: false }), [])
  assert.deepEqual(normalizeUsage(null), [])
})

const done = (over = {}) => ({ uid: 'f1', number: 5, title: 'Finished', status: 'done', closedAt: 1700000000000, description: 'SECRET', closeNote: 'SECRET', links: [], ...over })

test('finished items keep Orca\'s closedAt, mark cancelled, and never guess a missing time', () => {
  assert.deepEqual(normalizeFinished(done(), BOT.name), { id: 'f1', number: 5, bot: 'Example Bot', title: 'Finished', createdAt: null, outcome: 'Done', closedAt: 1700000000000, proof: false })
  assert.equal(normalizeFinished(done({ status: 'canceled' }), BOT.name).outcome, 'Cancelled')
  assert.equal(normalizeFinished(done({ closedAt: null }), BOT.name).closedAt, null)
  assert.equal(normalizeFinished(done({ closedAt: 'x' }), BOT.name).closedAt, null)
  assert.equal(normalizeFinished(done({ status: 'planned' }), BOT.name).closedAt, null)
  assert.equal(normalizeFinished(done({ uid: '' }), BOT.name), null)
  assert.ok(!JSON.stringify(normalizeFinished(done(), BOT.name)).includes('SECRET'))
})

test('finished pages list undated items, hide an unrecognised status and count both against the CLI summary', () => {
  const p = page([done(), done({ uid: 'f2', number: 6, closedAt: undefined }), done({ uid: 'f3', number: 7, status: 'surprise' })], { counts: { done: 3, canceled: 0, planned: 4 } })
  const out = normalizePages([p], BOT, { kind: 'finished' })
  assert.deepEqual(out.items.map((i) => [i.id, i.closedAt === null]), [['f1', false], ['f2', true]])
  assert.equal(out.hidden, 1)
  assert.equal(out.countsMatch, true)
  assert.equal(normalizePages([page([done()], { counts: { done: 3 } })], BOT, { kind: 'finished' }).countsMatch, false)
})

test('open pages skip an unrecognised status and count it', () => {
  const out = normalizePages([page([raw(), raw({ uid: 'z', number: 2, status: 'surprise' })], { counts: { planned: 2 } })], BOT)
  assert.equal(out.items.length, 1)
  assert.equal(out.hidden, 1)
  assert.equal(out.countsMatch, true)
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

test('normalizeDetail keeps only real fields, bounded, newest first, github.com pull requests only', async () => {
  const { normalizeDetail, MAX_EVENTS } = await import('./normalize.mjs')
  const events = Array.from({ length: MAX_EVENTS + 5 }, (_, i) => ({ id: `e${i}`, kind: 'commented', actor: { kind: 'user' }, data: { text: 'c'.repeat(2000) }, at: 1000 + i }))
  const page = { ok: true, result: { item: { uid: 'u1', number: 4, owner: { name: 'Alpha' }, title: 'T', description: null, doneMeans: 'D', status: 'done', closedAt: 5000, links: [{ kind: 'pr', ref: 'a/b#1', pr: { url: 'https://github.com/a/b/pull/1', number: 1, state: 'merged' } }, { kind: 'pr', ref: 'x', pr: { url: 'http://github.com/a/b/pull/2' } }, { kind: 'pr', ref: 'y', pr: { url: 'https://github.com.evil.test/a/b/pull/3' } }, { kind: 'automation', ref: 'z', name: 'secret' }] }, events: [...events, { id: 'x', kind: 'wait_ended', at: 9999, data: { name: 'private' } }] } }
  const d = normalizeDetail(page, 'u1')
  assert.equal(d.statusLabel, 'Done')
  assert.equal(d.description, null)
  assert.deepEqual(d.prs.map((p) => p.url), ['https://github.com/a/b/pull/1'])
  assert.equal(d.events.length, MAX_EVENTS)
  assert.equal(d.eventsTotal, MAX_EVENTS + 5)
  assert.equal(d.events[0].id, `e${MAX_EVENTS + 4}`)
  assert.equal(d.events[0].actorName, 'You')
  assert.equal(d.events[0].text.length, 2000) // a comment is kept whole
  assert.ok(!JSON.stringify(d).includes('private') && !JSON.stringify(d).includes('secret'))
  let code = null
  try { normalizeDetail(page, 'other') } catch (e) { code = e.code }
  assert.equal(code, 'wrong_item')
})

test('normalizeDetail names bots from the item, reads the wait note and question, keeps only https links', async () => {
  const { normalizeDetail } = await import('./normalize.mjs')
  const base = { uid: 'u1', number: 4, owner: { botId: 'b1', name: 'Alpha' }, assignee: { botId: 'b2', name: 'Beta' }, title: 'T', links: [{ kind: 'url', ref: 'https://docs.example.com/x', name: 'Doc' }, { kind: 'url', ref: 'http://insecure.example/x' }, { kind: 'file', ref: 'C:\\secret\\file.txt' }, { kind: 'automation', ref: 'z', name: 'secret' }] }
  const events = [{ id: 'a', kind: 'commented', actor: { kind: 'bot', botId: 'b2' }, data: { text: 'x' }, at: 3 }, { id: 'b', kind: 'commented', actor: { kind: 'bot', botId: 'other' }, data: { text: 'y' }, at: 2 }, { id: 'c', kind: 'linked', actor: { kind: 'bot', botId: 'b1' }, data: { links: ['a', 'b'] }, at: 1 }]
  const w = normalizeDetail({ ok: true, result: { item: { ...base, status: 'waiting', wait: { text: 'Waiting on CI', at: 9 } }, events } }, 'u1')
  assert.deepEqual(w.events.map((e) => e.actorName), ['Beta', null, 'Alpha'])
  assert.deepEqual(w.waitNote, { text: 'Waiting on CI', at: 9 })
  assert.equal(w.question, null)
  assert.deepEqual(w.urls.map((u) => u.host), ['docs.example.com'])
  assert.equal(w.events[2].count, 2)
  assert.ok(!JSON.stringify(w).includes('secret') && !JSON.stringify(w).includes('insecure'))
  const q = normalizeDetail({ ok: true, result: { item: { ...base, status: 'needs_you', question: { text: 'Merge now?', options: [{ label: 'Yes', detail: 'ship it' }, 'Wait'] }, wait: { text: 'ignored', at: 1 } }, events: [] } }, 'u1')
  const no = { detail: null, recommended: false }
  assert.deepEqual(q.question, { text: 'Merge now?', decisions: [{ question: null, options: [{ ...no, label: 'Yes', detail: 'ship it' }, { ...no, label: 'Wait' }] }] })
  assert.equal(q.waitNote, null)
})

test('normalizeDetail reads the question lines and replies Orca stores', async () => {
  const { normalizeDetail } = await import('./normalize.mjs')
  const ask = (question: any) => normalizeDetail({ ok: true, result: { item: { uid: 'u1', number: 4, title: 'T', status: 'needs_you', question }, events: [] } }, 'u1').question
  const stored = { eventId: 'e1', text: 'Synthetic context.', gist: 'Short', decisions: [{ question: 'Which day?', replies: [{ label: 'Tuesday', recommended: true }, { label: 'Thursday' }] }, { question: 'Tell the team?', replies: [] }] }
  assert.deepEqual(ask(stored), { eventId: 'e1', text: 'Synthetic context.', decisions: [{ question: 'Which day?', options: [{ label: 'Tuesday', detail: null, recommended: true }, { label: 'Thursday', detail: null, recommended: false }] }, { question: 'Tell the team?', options: [] }] })
  assert.equal(ask({ gist: 'Only a gist', decisions: [{ question: 'Go?', replies: [] }] }).text, 'Only a gist')
  assert.deepEqual(ask({ question: 'Old ask?' }), { text: 'Old ask?', decisions: [] })
})

// ---- Proof: only a completed worker's report counts, and only as what the worker said ----
const dispatch = (ref: string, state: string, report: any, over = {}) => ({ kind: 'dispatch', ref, state, agent: 'claude', title: `Synthetic task ${ref}`, startedAt: 1700000000000, settledAt: 1700000100000, report, reason: null, pr: null, ...over })
const said = { subject: 'Synthetic subject', body: 'Synthetic body line one\nline two' }

test('a finished item says whether a worker reported completing it, and keeps none of the report', () => {
  const proofOf = (links: any[], status = 'done') => normalizeFinished(done({ links, status }), BOT.name).proof
  assert.equal(proofOf([dispatch('ctx_1', 'completed', said)]), true)
  for (const links of [[], [dispatch('ctx_1', 'failed', said)], [dispatch('ctx_1', 'stopped', null)], [dispatch('ctx_1', 'missing', null)], [dispatch('ctx_1', 'completed', null)], [dispatch('ctx_1', 'completed', { subject: ' ', body: '' })], [dispatch('ctx_1', 'stopped', said)], [{ kind: 'pr', ref: 'o/r#1' }]]) assert.equal(proofOf(links), false, JSON.stringify(links))
  assert.equal(proofOf([], 'canceled'), undefined, 'a cancelled item is not marked')
  assert.ok(!JSON.stringify(normalizeFinished(done({ links: [dispatch('ctx_1', 'completed', said)] }), BOT.name)).includes('Synthetic body'), 'the board read carries no report text')
})

test('item detail carries each settled worker report and names what is attached, never a path', () => {
  const links = [
    dispatch('ctx_1', 'completed', said),
    dispatch('ctx_2', 'failed', said),
    dispatch('ctx_3', 'stopped', null),
    dispatch('ctx_4', 'completed', null),
    dispatch('ctx_5', 'working', null, { settledAt: null }),
    dispatch('ctx_6', 'stopped', said),
    { kind: 'file', ref: 'C:\\invented\\folder\\notes.pdf' }
  ]
  const events = [{ id: 'e1', kind: 'commented', actor: { kind: 'bot', botId: 'b1' }, at: 1700000200000, data: { text: 'See the shot', images: [{ path: '/invented/dir/shot-one.png', name: 'shot-one.png', bytes: 1 }], files: [{ path: '/invented/dir/run.log' }] } }]
  const d = normalizeDetail({ ok: true, result: { item: { uid: 'f1', number: 5, title: 'Finished', status: 'done', links }, events } }, 'f1')
  assert.deepEqual(d.reports.map((r: any) => [r.ref, r.kind]), [['ctx_1', 'report'], ['ctx_2', 'failed'], ['ctx_3', 'silent'], ['ctx_4', 'silent'], ['ctx_6', 'unfinished']])
  assert.deepEqual(d.reports[0], { ref: 'ctx_1', kind: 'report', state: 'completed', title: 'Synthetic task ctx_1', agent: 'claude', at: 1700000100000, subject: 'Synthetic subject', body: 'Synthetic body line one\nline two' })
  assert.deepEqual(d.attached, ['notes.pdf', 'shot-one.png', 'run.log'])
  assert.ok(!JSON.stringify(d).includes('invented'), 'no local path leaves the worker')
})

test('a very long report body is bounded', () => {
  const d = normalizeDetail({ ok: true, result: { item: { uid: 'f1', number: 5, title: 'T', status: 'done', links: [dispatch('ctx_1', 'completed', { subject: 's', body: 'x'.repeat(50000) })] } } }, 'f1')
  assert.ok(d.reports[0].body.length <= 20001 && d.reports[0].body.endsWith('…'))
})
