// Per-bot health from the open items Boatyard already read. Pure, read-only, no new data.
export const CHECKUP_DAYS = 3
const DAY_MS = 86400000

export const STATUS_GROUPS = [
  ['needs_you', 'Needs you'],
  ['in_progress', 'In progress'],
  ['waiting', 'Waiting'],
  ['planned', 'Planned']
]

function byAge(a, b) {
  if (a.createdAt !== null && b.createdAt !== null && a.createdAt !== b.createdAt) return a.createdAt - b.createdAt
  if (a.createdAt !== null && b.createdAt === null) return -1
  if (a.createdAt === null && b.createdAt !== null) return 1
  return a.number - b.number
}

/** Group open items in priority status order, omitting empty groups and keeping any unknown status at the end. */
export function groupItemsByStatus(items) {
  const groups = []
  const known = new Set(STATUS_GROUPS.map(([k]) => k))
  for (const [status, label] of STATUS_GROUPS) {
    const matched = items.filter((i) => i.status === status)
    if (matched.length) groups.push({ status, label, items: matched })
  }
  const other = new Map()
  for (const i of items) {
    if (known.has(i.status)) continue
    const key = i.status || 'unknown'
    if (!other.has(key)) other.set(key, { status: key, label: i.statusLabel || 'Unknown status', items: [] })
    other.get(key).items.push(i)
  }
  return [...groups, ...other.values()]
}

/** items: normalized open items; botNames: every bot read (so an idle bot still shows). */
export function checkup(items, botNames, now) {
  const cutoff = now - CHECKUP_DAYS * DAY_MS
  const names = [...new Set([...botNames, ...items.map((i) => i.bot)])].sort((a, b) => a.localeCompare(b))
  return names.map((bot) => {
    const mine = items.filter((i) => i.bot === bot).sort(byAge)
    const byStatus = { planned: 0, in_progress: 0, waiting: 0, needs_you: 0 }
    for (const i of mine) if (Object.hasOwn(byStatus, i.status)) byStatus[i.status] += 1
    const oldest = mine.find((i) => i.createdAt !== null) ?? null
    // Waiting here means Waiting or Needs you with no sign of life for more than the window.
    const stale = mine.filter((i) => (i.status === 'waiting' || i.status === 'needs_you') && i.waitingSince !== null && i.waitingSince < cutoff)
    // Only a worker with a real settled time inside the window; an unknown time is never guessed.
    const failed = mine.reduce((n, i) => n + i.failedAt.filter((t) => t !== null && t >= cutoff).length, 0)
    return { bot, open: mine.length, byStatus, needsYou: byStatus.needs_you, oldest, items: mine, staleCount: stale.length, stale, failed }
  })
}
