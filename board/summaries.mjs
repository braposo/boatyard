// The Janitor's summaries, the pure half: what each one covers, which are due and what is missing.
// Names: 2026-01-31, 2026-W05, 2026-01, 2026-Q1, 2026. A week runs Monday to Sunday and belongs to the
// month its Thursday is in, so no week is counted twice.
import { DAY_MS } from './collect.mjs'
import { dayOf, daysBefore } from './patterns.mjs'

export const LEVELS = ['daily', 'weekly', 'monthly', 'quarterly', 'yearly']
export const SUMMARY_BYTES = 4096
export const REPORT_MAX_CHARS = 20000
export const MESSAGE_DAYS = 7
export const MAX_DAYS = 30
export const PATTERN = { daily: /^\d{4}-\d{2}-\d{2}$/, weekly: /^\d{4}-W\d{2}$/, monthly: /^\d{4}-\d{2}$/, quarterly: /^\d{4}-Q[1-4]$/, yearly: /^\d{4}$/ }

const utc = (day) => Date.parse(`${day}T00:00Z`)
const after = (day, n) => daysBefore(day, -n)
const weekday = (day) => (new Date(utc(day)).getUTCDay() + 6) % 7 // Monday is 0

export function weekOf(day) {
  const thursday = after(day, 3 - weekday(day))
  const year = thursday.slice(0, 4)
  return `${year}-W${String(Math.floor((utc(thursday) - utc(`${year}-01-01`)) / (7 * DAY_MS)) + 1).padStart(2, '0')}`
}
/** The Monday of a week. */
function monday(week) {
  const [year, n] = week.split('-W')
  const jan4 = `${year}-01-04` // always in week 1
  return after(jan4, (Number(n) - 1) * 7 - weekday(jan4))
}

/** The period of the level above that one belongs to. */
export function parentOf(level, name) {
  if (level === 'daily') return weekOf(name)
  if (level === 'weekly') return after(monday(name), 3).slice(0, 7)
  if (level === 'monthly') return `${name.slice(0, 4)}-Q${Math.ceil(Number(name.slice(5)) / 3)}`
  return name.slice(0, 4)
}

/** Every part a period is made of, whether or not it was saved. */
export function partsOf(level, name) {
  if (level === 'weekly') return Array.from({ length: 7 }, (_, i) => after(monday(name), i))
  if (level === 'monthly') {
    const out = []
    for (let day = `${name}-01`; day.startsWith(name); day = after(day, 1)) if (weekday(day) === 3) out.push(weekOf(day))
    return out
  }
  if (level === 'quarterly') return [1, 2, 3].map((i) => `${name.slice(0, 4)}-${String((Number(name.at(-1)) - 1) * 3 + i).padStart(2, '0')}`)
  return [1, 2, 3, 4].map((q) => `${name}-Q${q}`)
}

/** The last day of a period, counting whole weeks. */
export function endOf(level, name) {
  if (level === 'daily') return name
  if (level === 'weekly') return after(monday(name), 6)
  return endOf(LEVELS[LEVELS.indexOf(level) - 1], partsOf(level, name).at(-1))
}

/** The days a run's period covers: those whose midday it takes in. */
export function daysCovered(since, until) {
  const out = []
  for (let day = since.slice(0, 10); day <= until.slice(0, 10); day = after(day, 1)) if (since <= `${day}T12:00` && `${day}T12:00` < until) out.push(day)
  return out
}

/** Which summaries should be made now, lowest first. saved: level -> names. One level waits until the
 *  parts it is made from are done. A period with nothing saved in it is left out. covers: daily name ->
 *  the days it took in, so that a day covered by a later run after a missed one is not missing. */
export function due(saved, today, covers = {}) {
  const out = []
  for (let i = 1; i < LEVELS.length; i += 1) {
    const [level, below] = [LEVELS[i], LEVELS[i - 1]]
    const have = below === 'daily' ? [...saved[below], ...saved[below].flatMap((n) => covers[n] ?? [])] : saved[below]
    for (const name of [...new Set(have.map((n) => parentOf(below, n)))].sort()) {
      if (saved[level].includes(name) || endOf(level, name) >= today) continue
      if (out.some((d) => d.level === below && parentOf(below, d.period) === name)) continue
      const parts = partsOf(level, name)
      const absent = parts.filter((p) => !saved[below].includes(p))
      const later = below === 'daily' ? saved[below].filter((n) => covers[n]?.some((d) => absent.includes(d))) : []
      const missing = absent.filter((p) => !later.some((n) => covers[n].includes(p)))
      out.push({ level, period: name, parts: parts.length, from: [...new Set([...parts.filter((p) => saved[below].includes(p)), ...later])].sort(), missing })
    }
  }
  return out
}

const two = (n) => String(n).padStart(2, '0')
/** A local time as the scripts take it: 2026-01-31T07:00. */
export const stamp = (ms) => `${dayOf(ms)}T${two(new Date(ms).getHours())}:${two(new Date(ms).getMinutes())}`

/** What this run has to cover, from the end of the last saved day. Messages go back 7 days at most;
 *  older days get figures only. `days` lists each day's span when more than one was missed. */
export function runPeriod(last, now) {
  const until = stamp(now)
  const end = Date.parse(until)
  // The scripts go back 30 days; a minute inside, so the start is still within it when they run.
  const from = Math.max(last ?? end - DAY_MS, end - MAX_DAYS * DAY_MS + 3600000)
  const messages = Math.max(from, end - MESSAGE_DAYS * DAY_MS)
  const days = []
  if (end - from > 1.5 * DAY_MS) {
    for (let at = from; at < end; ) {
      const next = Math.min(end, new Date(at).setHours(24, 0, 0, 0))
      days.push({ since: stamp(at), until: stamp(next) })
      at = next
    }
  }
  return { since: stamp(from), until, messagesSince: stamp(messages), figuresOnly: messages > from ? { since: stamp(from), until: stamp(messages) } : null, days, gapOlderThan30: last !== null && last !== undefined && last < from }
}
