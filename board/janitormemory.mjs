// The Janitor's summaries, and their command line. Run it with Orca's own Node while Orca is open (see
// README). Every summary and report passes the same checks before it is kept. They are for the
// Janitor's own analysis and are never shown to the owner. It changes only its own files.
import { mkdirSync, readFileSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { main } from './cleanfind.mjs'
import { stop } from './collect.mjs'
import { orcaDataDir } from './collectread.mjs'
import { mentions } from './digest.mjs'
import { flags, openJanitor } from './janitorstore.mjs'
import { dayOf } from './patterns.mjs'
import { runCli } from './read.mjs'
import { refuseUnsafe } from './savecheck.mjs'
import { LEVELS, PATTERN, REPORT_MAX_CHARS, SUMMARY_BYTES, daysCovered, due, runPeriod } from './summaries.mjs'

const USAGE = 'Use: start | sources --period <name> | save --level <daily|weekly|monthly|quarterly|yearly> --file <text> (--until <time> for daily, --period <name> for the others) | check --file <report>, each with --self <your bot name>.'

export async function janitorMemory(argv, { now = Date.now(), run = runCli, home = homedir(), dataDir = orcaDataDir() } = {}) {
  const a = flags(argv, ['start', 'sources', 'save', 'check'], ['self', 'period', 'level', 'file', 'until'], USAGE)
  const j = await openJanitor(a.self, { now, run, home, dataDir })
  const today = dayOf(now)
  const names = (level) => {
    try {
      return readdirSync(j.file(level)).filter((f) => f.endsWith('.md') && PATTERN[level].test(f.slice(0, -3))).map((f) => f.slice(0, -3)).sort()
    } catch (e) {
      if (e?.code === 'ENOENT') return []
      throw stop('The Janitor’s files could not be read. Nothing was changed.')
    }
  }
  const saved = () => Object.fromEntries(LEVELS.map((l) => [l, names(l)]))
  const dueNow = () => {
    const have = saved()
    const covers = {}
    for (const name of have.daily) {
      const m = /^Period: (\S+) to (\S+)$/m.exec(j.read(`daily/${name}.md`, ''))
      // A day before the first summary was never missed: the first run's look back does not make a week of its own.
      if (m) covers[name] = daysCovered(m[1], m[2]).filter((d) => d >= have.daily[0])
    }
    return due(have, today, covers)
  }
  // A line that names a bot since made private is not shown again.
  const shown = (level, name) => j.read(`${level}/${name}.md`, '').split('\n').filter((l) => !mentions(l, j.names)).join('\n').trim()
  const textIn = () => {
    if (!a.file) throw stop(USAGE)
    try {
      return readFileSync(a.file, 'utf8').replaceAll('\r\n', '\n').trim()
    } catch {
      throw stop('That file could not be read.')
    }
  }
  /** The end of the last day saved before today, so a second run today covers the same days again. */
  const lastEnd = () => {
    const day = names('daily').filter((d) => d < today).at(-1)
    const m = day && /^Period: \S+ to (\S+)$/m.exec(j.read(`daily/${day}.md`, ''))
    return m ? Date.parse(m[1]) : null
  }

  if (a.command === 'check') {
    const body = textIn()
    refuseUnsafe(body, await j.guard())
    if (body.length > REPORT_MAX_CHARS) throw stop(`Too long for an item description: ${body.length} characters, at most ${REPORT_MAX_CHARS}. Shorten the collapsed details and check again.`)
    return { ok: true }
  }
  if (a.command === 'start') {
    const have = saved()
    const latest = LEVELS.map((level) => [level, have[level].filter((n) => level !== 'daily' || n < today).at(-1)]).filter(([, n]) => n)
    return { period: runPeriod(lastEnd(), now), due: dueNow(), summaries: latest.map(([level, name]) => ({ level, name, text: shown(level, name) })) }
  }
  if (a.command === 'sources') {
    const d = dueNow().find((x) => x.period === a.period)
    if (!d) throw stop('No summary is due for that period.')
    const below = LEVELS[LEVELS.indexOf(d.level) - 1]
    return { ...d, sources: d.from.map((name) => ({ name, text: shown(below, name) })) }
  }

  if (!LEVELS.includes(a.level)) throw stop(USAGE)
  const body = textIn()
  if (!body) throw stop('There is nothing to save.')
  const guard = await j.guard()
  return j.alone(async () => {
    let name
    let head
    if (a.level === 'daily') {
      const until = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(a.until ?? '') ? Date.parse(a.until) : NaN
      if (!(until <= now) || until < now - 86400000) throw stop('Give --until the end of the period this run covered, as the start command printed it.')
      name = today
      head = `Period: ${runPeriod(lastEnd(), now).since} to ${a.until}`
    } else {
      const d = dueNow().find((x) => x.level === a.level && x.period === a.period)
      if (!d) throw stop('That summary is not due: its period has not ended, it is already saved, or the level below comes first.')
      name = d.period
      head = `${d.period}, made from ${d.parts - d.missing.length} of ${d.parts}.${d.missing.length ? ` Missing: ${d.missing.join(', ')}.` : ''}`
    }
    const text = `${head}\n\n${body}\n`
    const size = Buffer.byteLength(text)
    if (size > SUMMARY_BYTES) throw stop(`Too long: ${size} bytes with its first line, at most ${SUMMARY_BYTES}. Shorten it.`)
    refuseUnsafe(body, guard)
    mkdirSync(j.file(a.level), { recursive: true })
    await j.write(`${a.level}/${name}.md`, text)
    return { saved: `${a.level} ${name}`, bytes: size, due: dueNow() }
  })
}
await main(import.meta.url, janitorMemory, 'The summary script failed. Nothing was changed.')
