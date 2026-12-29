import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { createActivate } from '../worker.mjs'
import { DAY_MS, HISTORY_KEY, HOUR_MS, KEEP_MS, MAX_SAMPLES, addSnapshot, analyzeUsage, analyzeWindow, sanitize, toStored } from './history.mjs'

// These mounts must not read the settings file in the real home folder.
const settingsStub = { read: async () => ({ privateBots: [] as string[], packs: {} }), publish: async () => false, projects: () => ({}) }

// Synthetic numbers only.
const T0 = 1800000000000
const win = (p: number, at: number) => ({ usedPercent: p, resetsAt: at })
const use = (s: [number, number] | null, w: [number, number] | null, provider = 'claude') => ({ provider, session: s ? win(...s) : null, weekly: w ? win(...w) : null })

test('a snapshot is added per provider, with a minimum gap between samples', () => {
  let h = addSnapshot({}, [use([10, T0 + 5 * HOUR_MS], [20, T0 + 7 * DAY_MS]), use([5, T0 + HOUR_MS], null, 'codex')], T0)
  assert.deepEqual(Object.keys(h).sort(), ['claude', 'codex'])
  assert.equal(h.claude[0].s, 10)
  assert.equal(h.codex[0].w, null)
  h = addSnapshot(h, [use([11, T0 + 5 * HOUR_MS], [20, T0 + 7 * DAY_MS])], T0 + 30000)
  assert.equal(h.claude.length, 1) // inside the gap: no new sample
  h = addSnapshot(h, [use([12, T0 + 5 * HOUR_MS], [20, T0 + 7 * DAY_MS])], T0 + 61000)
  assert.equal(h.claude.length, 2)
})

test('samples older than 14 days are pruned, and a provider with none left disappears', () => {
  let h = addSnapshot({}, [use([10, T0 + HOUR_MS], null), use([1, T0 + HOUR_MS], null, 'old')], T0)
  h = addSnapshot(h, [use([20, T0 + HOUR_MS], null)], T0 + KEEP_MS - 1000)
  assert.equal(h.claude.length, 2)
  assert.equal(h.old.length, 1)
  h = addSnapshot(h, [use([30, T0 + HOUR_MS], null)], T0 + KEEP_MS + 61000)
  assert.deepEqual(h.claude.map((r: any) => r.s), [20, 30])
  assert.equal(h.old, undefined)
})

test('the per-provider list is capped', () => {
  const rows = Array.from({ length: MAX_SAMPLES + 50 }, (_, i) => ({ t: T0 + i * 60000, s: 1, sr: T0 + HOUR_MS, w: null, wr: null }))
  const h = addSnapshot({ claude: rows }, [use([2, T0 + HOUR_MS], null)], T0 + (MAX_SAMPLES + 50) * 60000)
  assert.equal(h.claude.length, MAX_SAMPLES)
  assert.equal(h.claude[MAX_SAMPLES - 1].s, 2)
})

test('a snapshot keeps the stored history under the plugin value cap and retains the newest reading', () => {
  const history: Record<string, any[]> = {}
  for (const provider of ['claude', 'codex', 'grok']) {
    history[provider] = Array.from({ length: 1245 }, (_, i) => ({
      t: T0 + i * 60000,
      s: 1,
      sr: T0 + 7 * HOUR_MS,
      w: 2,
      wr: T0 + 7 * DAY_MS
    }))
  }
  const beforeBytes = new TextEncoder().encode(JSON.stringify(toStored(history))).length
  assert.ok(beforeBytes < 262144)
  assert.ok(beforeBytes >= 262144 - 1024)
  const now = T0 + 1245 * 60000
  const next = addSnapshot(history, [use([3, T0 + 7 * HOUR_MS], [4, T0 + 7 * DAY_MS]), use([5, T0 + 7 * HOUR_MS], [6, T0 + 7 * DAY_MS], 'codex'), use([7, T0 + 7 * HOUR_MS], [8, T0 + 7 * DAY_MS], 'grok')], now)
  const bytes = new TextEncoder().encode(JSON.stringify(toStored(next))).length
  assert.ok(bytes <= 262144)
  assert.ok(bytes <= 262144 - 1024)
  assert.equal(next.claude[next.claude.length - 1].s, 3)
  assert.equal(next.codex[next.codex.length - 1].s, 5)
  assert.equal(next.grok[next.grok.length - 1].s, 7)
})

test('stored data is sanitised: odd providers, values and shapes are dropped', () => {
  const h = sanitize({ v: 1, providers: { claude: [{ t: T0 + 2, s: 5, sr: 1, w: 120, wr: 'x' }, { t: 'bad', s: 1 }, null, { t: T0, s: 4, sr: 1, w: null, wr: null }], 'Bad Name': [{ t: T0, s: 1 }], x: 'no' } })
  assert.deepEqual(Object.keys(h), ['claude'])
  assert.deepEqual(h.claude.map((r: any) => [r.t, r.s, r.w]), [[T0, 4, null], [T0 + 2, 5, null]])
  assert.deepEqual(sanitize(null), {})
  assert.deepEqual(sanitize('x'), {})
})

// Readings every 10 minutes from `from` percent rising `perHour`, in one window that resets at `reset`.
const series = (n: number, from: number, perHour: number, reset: number, start = T0) =>
  Array.from({ length: n }, (_, i) => ({ t: start + i * 600000, s: from + (perHour * i) / 6, sr: reset, w: null, wr: null }))

test('trend maths: pace, run-out time and the before-reset verdict', () => {
  const rows = series(7, 20, 12, T0 + 7 * HOUR_MS) // 1 hour, 20% -> 32%
  const now = T0 + 6 * 600000
  const a = analyzeWindow(rows, 'session', now)
  assert.equal(a.pace, 12)
  assert.equal(a.verdict, 'runs-out') // 68% left at 12%/h = 5.67h after the last reading (6.67h), the reset is at 7h
  assert.equal(Math.round((a.runsOutAt - T0) / HOUR_MS * 100) / 100, 6.67)
  assert.equal(analyzeWindow(series(7, 20, 12, T0 + 6 * HOUR_MS), 'session', now).verdict, 'lasts') // the reset comes first
  assert.equal(a.percent, 32)
  const slow = analyzeWindow(series(7, 20, 6, T0 + 7 * HOUR_MS), 'session', now)
  assert.equal(slow.verdict, 'lasts') // 74% left at 6%/h = 12h
  assert.equal(slow.pace, 6)
  const flat = analyzeWindow(series(7, 20, 0, T0 + 5 * HOUR_MS), 'session', now)
  assert.equal(flat.verdict, 'steady')
  const full = analyzeWindow([{ t: now, s: 100, sr: T0 + HOUR_MS, w: null, wr: null }], 'session', now)
  assert.equal(full.verdict, 'full')
})

test('no estimate without enough data: too few readings, too short a span, no reset time, or a window that rolled over', () => {
  const now = T0 + HOUR_MS
  const reset = T0 + 5 * HOUR_MS
  assert.equal(analyzeWindow([], 'session', now).verdict, null)
  assert.equal(analyzeWindow(series(2, 20, 30, reset), 'session', now).verdict, null) // two readings
  const brief = [0, 1, 2].map((i) => ({ t: T0 + i * 60000, s: 20 + i * 5, sr: reset, w: null, wr: null }))
  assert.equal(analyzeWindow(brief, 'session', T0 + 120000).verdict, null) // three readings but only two minutes
  assert.equal(analyzeWindow(series(4, 20, 30, null as any), 'session', now).verdict, null) // no reset time
  // weekly needs three hours of readings
  const weekly = Array.from({ length: 6 }, (_, i) => ({ t: T0 + i * 600000, s: null, sr: null, w: 10 + i, wr: T0 + 3 * DAY_MS }))
  assert.equal(analyzeWindow(weekly, 'weekly', T0 + 3600000).verdict, null)
  // a fall in percent (a new window) starts a new cycle, so old readings do not count
  const rolled = [...series(6, 80, 6, T0 + HOUR_MS), { t: T0 + 3600000, s: 2, sr: T0 + 6 * HOUR_MS, w: null, wr: null }]
  const r = analyzeWindow(rolled, 'session', T0 + 3600000)
  assert.equal(r.verdict, null)
  assert.equal(r.percent, 2)
  // a changed reset time is another window
  const moved = [...series(5, 10, 6, T0 + HOUR_MS), ...series(1, 20, 6, T0 + 9 * HOUR_MS, T0 + 3000000)]
  assert.equal(analyzeWindow(moved, 'session', T0 + 3000000).verdict, null)
})

test('weekly pace and bars cover the stored days', () => {
  const rows = Array.from({ length: 13 }, (_, i) => ({ t: T0 + i * 3600000, s: null, sr: null, w: 10 + i, wr: T0 + 6 * DAY_MS }))
  const now = T0 + 12 * 3600000
  const a = analyzeWindow(rows, 'weekly', now)
  assert.equal(a.pace, 1)
  assert.equal(a.verdict, 'runs-out') // 77% left at 1%/h = 77h (3.2 days), reset in 5.5 days
  const sooner = analyzeWindow(rows.map((r) => ({ ...r, wr: T0 + 2 * DAY_MS })), 'weekly', now)
  assert.equal(sooner.verdict, 'lasts') // the same pace outlasts a reset 1.5 days away
  assert.equal(a.bars.length, 14)
  assert.equal(a.bars[13], 22)
  assert.equal(a.bars[0], null)
  const old = analyzeWindow([{ t: T0 - 20 * DAY_MS, s: null, sr: null, w: 5, wr: T0 }], 'weekly', T0)
  assert.equal(old.readings, 0)
})

test('analyzeUsage follows the board usage list', () => {
  const t = analyzeUsage({}, [use([10, T0 + HOUR_MS], null)], T0)
  assert.equal(t.length, 1)
  assert.equal(t[0].weekly, null)
  assert.equal(t[0].session.verdict, null)
})

const board = { items: [], bots: 1, skippedBots: 0, pageCount: 1, truncated: false, countsMatch: true, usage: [use([40, T0 + HOUR_MS * 3], [60, T0 + 3 * DAY_MS])], usageKnown: true, finished: [], finishedKnown: true, workersRead: 0, workersTotal: 0 }

test('board.read stores one snapshot per read in the plugin storage and returns the trend', async () => {
  const host = mockHost({})
  let t = T0
  const worker = await mountWorker({ default: createActivate({ defaults: settingsStub, read: async () => board, now: () => t }) }, { host })
  const out: any = await worker.request('board.read')
  assert.equal(out.ok, true)
  assert.equal(out.usageTrend[0].provider, 'claude')
  assert.equal(out.usageTrend[0].session.verdict, null)
  const stored: any = host.data().storage[HISTORY_KEY]
  assert.equal(stored.providers.claude.length, 1)
  assert.deepEqual(Object.keys(stored.providers.claude[0]).sort(), ['s', 'sr', 't', 'w', 'wr'])
  // A later read answers from memory and records when the read behind it finishes.
  const settle = () => new Promise((r) => setTimeout(r, 50))
  t = T0 + 10000
  await worker.request('board.read')
  await settle()
  t = T0 + 70000
  await worker.request('board.read')
  await settle()
  assert.equal((host.data().storage[HISTORY_KEY] as any).providers.claude.length, 2)
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('a failed history save still returns the trend from saved readings', async () => {
  const rows = Array.from({ length: 13 }, (_, i) => ({
    t: T0 + i * 30 * 60000,
    s: 20 + i,
    sr: T0 + 8 * HOUR_MS,
    w: 40 + i,
    wr: T0 + 7 * DAY_MS
  }))
  const host = mockHost({
    storage: { [HISTORY_KEY]: { v: 1, providers: { claude: rows } } },
    results: { 'storage.set': () => { throw new Error('storage full') } }
  })
  const worker = await mountWorker({ default: createActivate({ defaults: settingsStub, read: async () => board, now: () => T0 + 6 * HOUR_MS }) }, { host })
  const out: any = await worker.request('board.read')
  assert.equal(out.ok, true)
  assert.equal(out.usageTrend[0].provider, 'claude')
  assert.equal(out.usageTrend[0].weekly.readings, 1)
  assert.equal(out.usageTrend[0].weekly.bars[13], 52)
  await worker.deactivate()
})

test('nothing is recorded when usage is empty, and corrupt stored history is replaced', async () => {
  const host = mockHost({ storage: { [HISTORY_KEY]: 'garbage' } })
  const worker = await mountWorker({ default: createActivate({ defaults: settingsStub, read: async () => ({ ...board, usage: [] }), now: () => T0 }) }, { host })
  const out: any = await worker.request('board.read')
  assert.equal(out.usageTrend, undefined)
  assert.equal(host.data().storage[HISTORY_KEY], 'garbage')
  await worker.deactivate()
  const host2 = mockHost({ storage: { [HISTORY_KEY]: 'garbage' } })
  const w2 = await mountWorker({ default: createActivate({ defaults: settingsStub, read: async () => board, now: () => T0 }) }, { host: host2 })
  const o2: any = await w2.request('board.read')
  assert.equal(o2.ok, true)
  assert.equal((host2.data().storage[HISTORY_KEY] as any).providers.claude.length, 1)
  await w2.deactivate()
})

test('toStored wraps the history with a version', () => {
  assert.deepEqual(toStored({}), { v: 1, providers: {} })
})
