// The Janitor's pattern ledger, the pure half: dates, counting, what may be suggested and what moves
// to the archive. Whether something is the same pattern is the model's judgement, not this file's.
import { DAY_MS } from './collect.mjs'

export const NEEDED_DAYS = 3
export const WITHIN_DAYS = 14
export const LATER_DAYS = 14
export const NEW_A_DAY = 3
export const UNANSWERED = 5
export const LIVE = 50
export const TEXT_MAX = 160
const QUIET_DAYS = 90

const pad = (n) => String(n).padStart(2, '0')
/** The local date of a time, as 2026-01-31. */
export const dayOf = (ms) => {
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
/** A date a number of days before another, by the calendar, so a clock change moves nothing. */
export const daysBefore = (day, n) => new Date(Date.parse(`${day}T00:00Z`) - n * DAY_MS).toISOString().slice(0, 10)

const lastSeen = (e) => e.days.at(-1)

/** The owner's answer on an item: the latest reply that begins with one of the three choices. */
export function answerOf(item) {
  for (const r of [...item.replies].reverse()) {
    const m = /^\s*(not now|yes|no)\b/i.exec(r.text)
    if (m) return { answer: { 'not now': 'later', yes: 'yes', no: 'no' }[m[1].toLowerCase()], at: r.at }
  }
  // An item cancelled without a reply was turned down.
  return item.status === 'canceled' ? { answer: 'no', at: null } : null
}

/** Takes in the answers given since the last look. */
export function withAnswers(entries, items, now) {
  return entries.map((e) => {
    if (e.item === null || e.answer !== null) return e
    const item = items.find((i) => i.number === e.item)
    const got = item && answerOf(item)
    return got ? { ...e, answer: got.answer, answeredOn: dayOf(got.at ?? now) } : e
  })
}

/** Where a pattern stands, and whether it may be suggested today. */
export function standing(e, items, today) {
  const seen = e.days.filter((d) => d > daysBefore(today, WITHIN_DAYS)).length
  const atOnce = e.source !== 'messages'
  const enough = atOnce ? e.days.length > 0 : seen >= NEEDED_DAYS
  const no = (status, why) => ({ status, seen, may: false, why })
  if (e.answer === 'no') return no('rejected', 'your owner said no')
  if (e.answer === 'later' && daysBefore(today, LATER_DAYS) < e.answeredOn) return no('not now', 'your owner said not now, less than 14 days ago')
  if (e.answer === 'yes') {
    if (lastSeen(e) > e.answeredOn) return { status: 'came back', seen, may: true, why: 'it came back after a yes: suggest a stronger fix' }
    return no(daysBefore(today, WITHIN_DAYS) >= e.answeredOn ? 'held' : 'accepted', 'your owner said yes and it has not come back')
  }
  if (e.answer === null && e.item !== null) {
    const item = items.find((i) => i.number === e.item)
    if (item && !item.closed) return no('suggested', `item ${e.item} is open`)
    return no('answer not read', `item ${e.item} is closed: record what your owner answered`)
  }
  if (!enough) return no('watching', `seen on ${seen} of the ${NEEDED_DAYS} days needed within ${WITHIN_DAYS}`)
  return { status: 'watching', seen, may: true, why: atOnce ? `from ${e.source}` : `seen on ${seen} days within ${WITHIN_DAYS}` }
}

const actionItems = (items) => items.filter((i) => !/^(Daily report|Cleanup), /.test(i.title))
/** How many action items may still be made now, by the two limits. */
export function room(items, today) {
  const mine = actionItems(items)
  const made = mine.filter((i) => dayOf(i.createdAt) === today).length
  const waiting = mine.filter((i) => !i.closed && !i.replies.length).length
  const left = waiting >= UNANSWERED ? 0 : Math.max(0, Math.min(NEW_A_DAY - made, UNANSWERED - waiting))
  return { left, madeToday: made, unanswered: waiting }
}

/** Keeps the ledger at 50: the longest unseen leave first, rejected ones only after the rest, and one
 *  with an open item never. Anything unseen for 90 days leaves too, unless rejected. */
export function trim(entries, items, today) {
  const open = (e) => e.answer === null && e.item !== null && items.some((i) => i.number === e.item && !i.closed)
  const quiet = (e) => !open(e) && e.answer !== 'no' && lastSeen(e) < daysBefore(today, QUIET_DAYS)
  let live = entries.filter((e) => !quiet(e))
  const order = live.filter((e) => !open(e)).sort((a, b) => (a.answer === 'no') - (b.answer === 'no') || lastSeen(a).localeCompare(lastSeen(b)))
  const out = new Set(order.slice(0, Math.max(0, live.length - LIVE)))
  live = live.filter((e) => !out.has(e))
  return { live, gone: [...entries.filter(quiet), ...out] }
}
