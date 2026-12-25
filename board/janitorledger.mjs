// The Janitor's pattern ledger and the gate for action items, and its command line. Run it with Orca's
// own Node while Orca is open (see README). It changes only its own files.
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { main } from './cleanfind.mjs'
import { stop } from './collect.mjs'
import { orcaDataDir } from './collectread.mjs'
import { flags, openJanitor } from './janitorstore.mjs'
import { TEXT_MAX, dayOf, daysBefore, room, standing, trim, withAnswers } from './patterns.mjs'
import { runCli } from './read.mjs'
import { mentions } from './digest.mjs'
import { refuseUnsafe } from './savecheck.mjs'

const USAGE = 'Use: show | seen (--id <p> | --file <text> --bot <name|All> --source <messages|instruction|figures>) [--on <date>] | propose --id <p> --title <title> --ask <question> --file <item text> | record --id <p> --item <number> | answer --id <p> --is <yes|no|later>, each with --self <your bot name>.'
const SOURCES = ['messages', 'instruction', 'figures']

const damaged = () => stop('The pattern ledger is damaged. Nothing was changed. Your owner has to look at ~/.orca/boatyard/janitor.')
function load(j, name) {
  const text = j.read(name, null)
  if (text === null) return { next: 1, entries: [] }
  try {
    const s = JSON.parse(text)
    if (Number.isInteger(s.next) && s.entries.every((e) => typeof e.id === 'string' && typeof e.text === 'string' && Array.isArray(e.days))) return s
  } catch {}
  throw damaged()
}

const textIn = (file) => {
  try {
    return readFileSync(file, 'utf8')
  } catch {
    throw stop('That file could not be read.')
  }
}

export async function janitorLedger(argv, { now = Date.now(), run = runCli, home = homedir(), dataDir = orcaDataDir() } = {}) {
  const a = flags(argv, ['show', 'seen', 'propose', 'record', 'answer'], ['self', 'id', 'file', 'bot', 'source', 'on', 'item', 'is', 'title', 'ask'], USAGE)
  const j = await openJanitor(a.self, { now, run, home, dataDir })
  const today = dayOf(now)
  return j.alone(async () => {
    const s = load(j, 'ledger.json')
    const items = await j.items()
    s.entries = withAnswers(s.entries, items, now)
    // A pattern of a bot since made private, or naming one, is kept but never shown.
    const hidden = (e) => (e.bot !== 'all' && !j.kept.has(e.bot)) || mentions(e.text, j.names)
    const view = (e) => {
      const at = standing(e, items, today)
      return { id: e.id, bot: e.bot === 'all' ? 'All' : j.kept.get(e.bot).name, pattern: e.text, days: e.days.length, within14: at.seen, last: e.days.at(-1), status: at.status, ...(e.item === null ? {} : { item: e.item }), maySuggest: at.may, why: at.why }
    }
    const find = () => {
      const e = s.entries.find((x) => x.id === a.id && !hidden(x))
      if (!e) throw stop('There is no pattern with that id.')
      return e
    }
    const save = async () => {
      const { live, gone } = trim(s.entries, items, today)
      if (gone.length) {
        const old = load(j, 'ledger-archive.json')
        await j.write('ledger-archive.json', JSON.stringify({ next: 1, entries: [...old.entries, ...gone] }, null, 1))
      }
      await j.write('ledger.json', JSON.stringify({ next: s.next, entries: live }, null, 1))
    }

    if (a.command === 'show') {
      await save()
      return { today, newActionItems: room(items, today), patterns: s.entries.filter((e) => !hidden(e)).map(view) }
    }

    if (a.command === 'seen') {
      const on = a.on ?? today
      if (!/^\d{4}-\d{2}-\d{2}$/.test(on) || daysBefore(on, 0) !== on || on > today || on < daysBefore(today, 30)) throw stop('The date must be one of the last 30 days, as 2026-01-31.')
      let e
      if (a.id) e = find()
      else {
        if (!a.file || !SOURCES.includes(a.source) || !a.bot) throw stop(USAGE)
        const text = textIn(a.file).replace(/\s+/g, ' ').trim()
        if (!text || [...text].length > TEXT_MAX) throw stop(`A pattern is one line of at most ${TEXT_MAX} characters.`)
        const bot = a.bot.toLowerCase() === 'all' ? 'all' : [...j.kept.values()].find((b) => b.listed && b.name.toLowerCase() === a.bot.toLowerCase())?.id
        if (!bot) throw stop('There is no bot with that name.')
        refuseUnsafe(text, await j.guard())
        e = s.entries.find((x) => x.bot === bot && x.text.toLowerCase() === text.toLowerCase())
        if (!e) s.entries.push((e = { id: `p${s.next++}`, bot, text, source: a.source, days: [], item: null, answer: null }))
      }
      // A clear instruction counts at once, also for a pattern first noticed in passing.
      if (a.source === 'instruction') e.source = 'instruction'
      e.days = [...new Set([...e.days, on])].sort()
      await save()
      return view(e)
    }

    const e = find()
    if (a.command === 'propose') {
      if (!a.file || !a.title || !a.ask) throw stop(USAGE)
      const at = standing(e, items, today)
      if (!at.may) throw stop(`Do not suggest it: ${at.why}.`)
      const space = room(items, today)
      if (!space.left) throw stop(`No new action item: ${space.madeToday} made today and ${space.unanswered} unanswered.`)
      const guard = await j.guard()
      for (const text of [a.title, a.ask, textIn(a.file)]) refuseUnsafe(text, guard)
      return { ok: true, id: e.id, left: space.left }
    }
    if (a.command === 'record') {
      const item = items.find((i) => String(i.number) === a.item)
      if (!item || item.closed || /^(Daily report|Cleanup), /.test(item.title)) throw stop('That is not an open action item of yours.')
      if (s.entries.some((x) => x !== e && x.item === item.number)) throw stop('That item belongs to another pattern.')
      Object.assign(e, { item: item.number, answer: null, answeredOn: undefined })
      await save()
      return view(e)
    }
    // answer: for a reply the script could not read. Without a reply or a closed item there is none.
    const item = items.find((i) => i.number === e.item)
    if (!item || !['yes', 'no', 'later'].includes(a.is)) throw stop(USAGE)
    if (!item.replies.length && !item.closed) throw stop('Your owner has not answered that item.')
    Object.assign(e, { answer: a.is, answeredOn: today })
    await save()
    return view(e)
  })
}
await main(import.meta.url, janitorLedger, 'The ledger script failed. Nothing was changed.')
