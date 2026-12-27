// Usage history: one small snapshot per provider each time the board reads usage (no extra
// polling), kept 14 days in the plugin's own storage, and the trend maths on top of it. Pure
// functions; the worker does the storage reads and writes. Nothing here is guessed: with too
// little data a window says so and offers no estimate.
export const HISTORY_KEY = 'usageHistory'
export const DAY_MS = 86400000
export const HOUR_MS = 3600000
export const KEEP_MS = 14 * DAY_MS
export const MIN_GAP_MS = 60 * 1000 // a second read inside this gap adds no sample
export const MAX_SAMPLES = 1500 // per provider, a hard ceiling on what is stored
export const MAX_STORAGE_BYTES = 262144 // Orca's per-value plugin storage limit
const STORAGE_HEADROOM_BYTES = 1024 // leave room for serialization differences on the next save
const CYCLE_TOL_MS = 10 * 60 * 1000 // reset times within this are the same window
const DROP_TOL = 0.5 // a fall bigger than this inside a window means a new window began
export const MIN_READINGS = 3
export const MIN_SPAN_MS = { session: 20 * 60 * 1000, weekly: 3 * HOUR_MS } // how long the readings must span

const PROVIDER_RE = /^[a-z][a-z0-9_-]{0,31}$/
const WINDOWS = { session: { pct: 's', reset: 'sr', buckets: 24, bucketMs: HOUR_MS, label: 'Last 24 hours' }, weekly: { pct: 'w', reset: 'wr', buckets: 14, bucketMs: DAY_MS, label: 'Last 14 days' } }

const pctOk = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100
const timeOk = (v) => typeof v === 'number' && Number.isFinite(v) && v > 0

/** Whatever storage held -> a clean `{ [provider]: [sample] }`; anything odd is dropped. A sample is
 *  `{ t, s, sr, w, wr }`: time, session percent and reset time, weekly percent and reset time. */
export function sanitize(raw) {
  const out = {}
  const src = raw && typeof raw === 'object' && raw.providers && typeof raw.providers === 'object' ? raw.providers : {}
  for (const [name, list] of Object.entries(src)) {
    if (!PROVIDER_RE.test(name) || !Array.isArray(list)) continue
    const rows = []
    for (const x of list) {
      if (!x || typeof x !== 'object' || !timeOk(x.t)) continue
      const row = { t: x.t, s: pctOk(x.s) ? x.s : null, sr: timeOk(x.sr) ? x.sr : null, w: pctOk(x.w) ? x.w : null, wr: timeOk(x.wr) ? x.wr : null }
      if (row.s !== null || row.w !== null) rows.push(row)
    }
    rows.sort((a, b) => a.t - b.t)
    if (rows.length) out[name] = rows
  }
  return out
}

/** Adds one snapshot per provider in `usage` (the board's own usage answer), drops samples older
 *  than 14 days and caps each provider's list. Returns a new object; the input is not changed. */
export function addSnapshot(history, usage, now) {
  const next = {}
  for (const [name, rows] of Object.entries(history)) {
    const kept = rows.filter((r) => r.t > now - KEEP_MS && r.t <= now + MIN_GAP_MS)
    if (kept.length) next[name] = kept
  }
  for (const u of Array.isArray(usage) ? usage : []) {
    if (!u || !PROVIDER_RE.test(u.provider)) continue
    const row = { t: now, s: u.session ? u.session.usedPercent : null, sr: u.session ? u.session.resetsAt : null, w: u.weekly ? u.weekly.usedPercent : null, wr: u.weekly ? u.weekly.resetsAt : null }
    if (!pctOk(row.s ?? 0) || !pctOk(row.w ?? 0) || (row.s === null && row.w === null)) continue
    const rows = next[u.provider] ?? []
    const last = rows[rows.length - 1]
    if (last && now - last.t < MIN_GAP_MS) continue
    rows.push(row)
    next[u.provider] = rows.length > MAX_SAMPLES ? rows.slice(rows.length - MAX_SAMPLES) : rows
  }
  // Keep the actual serialized value below the host limit, preserving the newest samples across
  // providers. Provider names and sample values are ASCII, but measure UTF-8 bytes explicitly.
  const maxBytes = MAX_STORAGE_BYTES - STORAGE_HEADROOM_BYTES
  let bytes = new TextEncoder().encode(JSON.stringify(toStored(next))).length
  while (bytes > maxBytes) {
    const oldest = Object.entries(next)
      .flatMap(([provider, rows]) => rows.map((row, index) => ({ provider, index, t: row.t })))
      .sort((a, b) => a.t - b.t || a.provider.localeCompare(b.provider))
    if (!oldest.length) break
    const removeCount = Math.max(1, Math.ceil((bytes - maxBytes) / 64))
    const removals = new Map()
    for (const sample of oldest.slice(0, removeCount)) removals.set(sample.provider, (removals.get(sample.provider) ?? 0) + 1)
    for (const [provider, count] of removals) {
      const rows = next[provider].slice(count)
      if (rows.length) next[provider] = rows
      else delete next[provider]
    }
    bytes = new TextEncoder().encode(JSON.stringify(toStored(next))).length
  }
  return next
}

/** Value as stored: `{ v: 1, providers }`. */
export const toStored = (history) => ({ v: 1, providers: history })

/** The readings of the window that is running now: the same reset time, with no fall in percent. */
function currentCycle(rows, key) {
  const { pct, reset } = WINDOWS[key]
  const pts = rows.filter((r) => r[pct] !== null)
  if (pts.length === 0) return []
  const last = pts[pts.length - 1]
  if (last[reset] === null) return [last]
  const cycle = [last]
  for (let i = pts.length - 2; i >= 0; i -= 1) {
    const p = pts[i]
    if (p[reset] === null || Math.abs(p[reset] - last[reset]) > CYCLE_TOL_MS) break
    if (p[pct] > cycle[0][pct] + DROP_TOL) break
    cycle.unshift(p)
  }
  return cycle
}

/** Bars for the small trend: the latest reading in each time bucket ending now, null where none. */
function bars(rows, key, now) {
  const { pct, buckets, bucketMs } = WINDOWS[key]
  const out = new Array(buckets).fill(null)
  for (const r of rows) {
    if (r[pct] === null) continue
    const age = now - r.t
    if (age < 0 || age >= buckets * bucketMs) continue
    out[buckets - 1 - Math.floor(age / bucketMs)] = Math.round(r[pct])
  }
  return out
}

/** One window's trend. `verdict` is one of: 'runs-out' (will hit 100% before reset at the recent
 *  pace), 'lasts' (will not), 'steady' (no real movement), 'full' (already at 100%), or null when
 *  the readings do not support an estimate. Pace is percent per hour. */
export function analyzeWindow(rows, key, now) {
  const { pct, reset, label } = WINDOWS[key]
  const spark = bars(rows, key, now)
  const base = { label, bars: spark, readings: spark.filter((b) => b !== null).length, pace: null, verdict: null, runsOutAt: null, resetsAt: null }
  const cycle = currentCycle(rows, key)
  const last = cycle[cycle.length - 1]
  if (!last) return base
  const resetsAt = last[reset] !== null && last[reset] > now - CYCLE_TOL_MS ? last[reset] : null
  const out = { ...base, resetsAt, percent: Math.round(last[pct]) }
  if (last[pct] >= 100) return { ...out, verdict: 'full' }
  const first = cycle[0]
  const span = last.t - first.t
  if (cycle.length < MIN_READINGS || span < MIN_SPAN_MS[key] || resetsAt === null || last[reset] === null) return out
  const rise = last[pct] - first[pct]
  const pace = rise / (span / HOUR_MS)
  if (rise < 1) return { ...out, pace: 0, verdict: 'steady' }
  const runsOutAt = last.t + ((100 - last[pct]) / pace) * HOUR_MS
  return { ...out, pace, runsOutAt, verdict: runsOutAt < resetsAt ? 'runs-out' : 'lasts' }
}

/** Trend for every provider in the board's usage answer, in its order. */
export function analyzeUsage(history, usage, now) {
  return (Array.isArray(usage) ? usage : []).map((u) => {
    const rows = history[u.provider] ?? []
    return { provider: u.provider, session: u.session ? analyzeWindow(rows, 'session', now) : null, weekly: u.weekly ? analyzeWindow(rows, 'weekly', now) : null }
  })
}
