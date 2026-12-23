// Pure reducers for one bot's page. Each keeps only the numbers the page shows: no chat title or
// message text, no automation prompt or output. A value Orca did not give is null, never zero.

/** The statuses whose time is counted. */
export const TIMED = ['in_progress', 'waiting', 'needs_you']

/** How long one item sat in each timed status, from its made and status events. An open item counts
 *  up to `now`, a closed one up to `closedAt`. Only statuses the item was really in are keys. */
export function statusTimes(item, events, now) {
  const rows = events.filter((e) => e && Number.isFinite(e.at) && (e.kind === 'made' || e.kind === 'status')).sort((a, b) => a.at - b.at)
  const made = rows.find((e) => e.kind === 'made')
  const changes = rows.filter((e) => e.kind === 'status')
  let since = made?.at ?? item.createdAt
  let status = made?.data?.status ?? changes[0]?.data?.from ?? item.status ?? null
  const out = {}
  const add = (to) => {
    if (TIMED.includes(status) && Number.isFinite(since) && to >= since) out[status] = (out[status] ?? 0) + (to - since)
  }
  for (const e of changes) {
    add(e.at)
    status = e.data?.to
    since = e.at
  }
  add(item.closedAt ?? now)
  return out
}

export function median(values) {
  if (!values.length) return null
  const s = [...values].sort((a, b) => a - b)
  const mid = Math.floor(s.length / 2)
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2
}

/** `bot chats --all` -> how many, and when the latest was active. Null if the answer is odd. */
export function chatSummary(page) {
  const list = page?.ok === true ? page.result?.chats : null
  if (!Array.isArray(list)) return null
  const times = list.map((c) => c?.lastActivityAt).filter((t) => Number.isFinite(t) && t > 0)
  return { count: list.length, lastAt: times.length ? Math.max(...times) : null }
}

const count = (v) => (Number.isFinite(v) && v >= 0 ? v : null)

/** One automation's run history. Tokens and cost are sums over only the runs that carry them, and
 *  say how many that is. */
export function runSummary(name, runs) {
  const out = { name, runs: runs.length, finished: 0, failed: 0, skipped: 0, tokens: null, tokenRuns: 0, cost: null, costRuns: 0, since: null }
  for (const r of runs) {
    const status = typeof r?.status === 'string' ? r.status : ''
    if (status === 'completed') out.finished += 1
    else if (status === 'dispatch_failed') out.failed += 1
    else if (status.startsWith('skipped')) out.skipped += 1
    const at = count(r?.createdAt)
    if (at !== null && (out.since === null || at < out.since)) out.since = at
    const tokens = count(r?.usage?.totalTokens)
    if (tokens !== null) (out.tokens = (out.tokens ?? 0) + tokens), (out.tokenRuns += 1)
    const cost = count(r?.usage?.estimatedCostUsd)
    if (cost !== null) (out.cost = (out.cost ?? 0) + cost), (out.costRuns += 1)
  }
  return out
}
