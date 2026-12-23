// Per-bot health from the open and finished items Boatyard already read. Pure, read-only, no new data.
export const CHECKUP_DAYS = 3
const DAY_MS = 86400000

const isDone = (item) => String(item?.outcome ?? item?.status ?? '').toLowerCase() === 'done'

/** items: normalized open items; botNames: every bot read (so an idle bot still shows). */
export function checkup(items, botNames, now, finished = [], finishedKnown = true) {
  const cutoff = now - CHECKUP_DAYS * DAY_MS
  const fin = Array.isArray(finished) ? finished : []
  const names = [...new Set([...botNames, ...items.map((i) => i.bot), ...fin.map((i) => i.bot)])].sort((a, b) => a.localeCompare(b))
  return names.map((bot) => {
    const mine = items.filter((i) => i.bot === bot)
    const byStatus = { planned: 0, in_progress: 0, waiting: 0, needs_you: 0 }
    for (const i of mine) if (Object.hasOwn(byStatus, i.status)) byStatus[i.status] += 1
    let oldest = null
    for (const i of mine) if (i.createdAt !== null && (oldest === null || i.createdAt < oldest.createdAt || (i.createdAt === oldest.createdAt && i.number < oldest.number))) oldest = i
    const done = finishedKnown === false ? null : fin.filter((i) => i.bot === bot && isDone(i)).length
    // Waiting here means Waiting or Needs you with no sign of life for more than the window.
    const stale = mine.filter((i) => (i.status === 'waiting' || i.status === 'needs_you') && i.waitingSince !== null && i.waitingSince < cutoff)
    // Only a worker with a real settled time inside the window; an unknown time is never guessed.
    const failed = mine.reduce((n, i) => n + i.failedAt.filter((t) => t !== null && t >= cutoff).length, 0)
    return { bot, open: mine.length, byStatus, needsYou: byStatus.needs_you, done, oldest, staleCount: stale.length, stale, failed }
  })
}
