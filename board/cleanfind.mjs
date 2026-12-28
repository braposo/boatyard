// The Janitor's cleanup finder, and its command line. Run it with Orca's own Node while Orca is open
// (see README). It looks for leftovers and writes the card for the owner to answer. It removes nothing.
import { realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { FOLDS, MAX_CARD, MAX_ROWS, OPTIONS, QUESTION, cardText, pickRows } from './cleanup.mjs'
import { day, exec as realExec, findAll, openContext } from './cleanread.mjs'
import { openState, readCardItem } from './cleanstate.mjs'
import { stop } from './collect.mjs'
import { orcaDataDir } from './collectread.mjs'

const USAGE = 'Use: --self <your bot name> [--preview], or --keep-list, or --unkeep <number>.'

/** Everything it returns may be shown: no private bot and no chat text beyond a chat's title. */
export async function cleanFind(argv, { now = Date.now(), home = homedir(), dataDir = orcaDataDir(), exec = realExec } = {}) {
  const state = openState(home)
  if (argv[0] === '--keep-list' && argv.length === 1) return { keep: state.load().keep.map((k, i) => `${i + 1}. ${k.what}`) }
  if (argv[0] === '--unkeep' && argv.length === 2) {
    return state.alone(async () => {
      const s = state.load()
      const [gone] = /^\d+$/.test(argv[1]) ? s.keep.splice(Number(argv[1]) - 1, argv[1] === '0' ? 0 : 1) : []
      if (!gone) throw stop('There is no row with that number on the keep list.')
      await state.save(s)
      return { removed: gone.what, keep: s.keep.map((k, i) => `${i + 1}. ${k.what}`) }
    })
  }
  const preview = argv.length === 3 && argv[2] === '--preview'
  if (argv[0] !== '--self' || !argv[1] || !(argv.length === 2 || preview)) throw stop(USAGE)

  const look = async () => {
    const s = state.load()
    const ctx = await openContext({ self: argv[1], now, home, dataDir, exec })
    const old = s.current ? state.card(s.current) : null
    const item = old && old.status !== 'closed' ? await readCardItem(dataDir, ctx.selfId, old) : null
    if (!preview && item?.valid && !item.closed && (item.replies.length || old.status === 'applying')) throw stop(`Item ${item.number}, the last cleanup card, has an answer that was not carried out. Run the cleanup apply script on it first.`)
    const { rows: found, notes, leftOpen } = await findAll(ctx)
    const code = randomBytes(4).toString('hex')
    let picked
    let text
    for (let max = MAX_ROWS; ; max = Math.floor(max * 0.7)) {
      picked = pickRows(found, s, now, max)
      const card = { code, date: day(now), notes, replaces: item?.closed === false ? item.number : null, ...picked }
      for (const long of FOLDS) if ((text = cardText(card, false, long)).length <= MAX_CARD) break
      if (text.length <= MAX_CARD || max < 5) break
    }
    return { s, old, item, found, notes, leftOpen, code, text, ...picked }
  }
  if (preview) {
    const { rows, later, notes, leftOpen, text } = await look()
    return { rows: rows.length, safe: rows.filter((r) => r.safe).length, later, notes, leftOpen, text: rows.length ? text : null }
  }
  return state.alone(async () => {
    const { s, old, item, found, notes, leftOpen, code, text, rows, later } = await look()
    const replaces = item && !item.closed ? item.number : null
    const seen = Object.fromEntries(found.map((r) => [r.key, s.seen[r.key] ?? now]))
    const hidden = Object.fromEntries(Object.entries(s.hidden).filter(([, until]) => until > now))
    // The old card stops counting first: a cut here leaves no card, never two.
    if (old && old.status !== 'closed') await state.saveCard({ ...old, status: 'replaced', by: rows.length ? code : null })
    const list = cardText({ code, date: day(now), rows, later, notes, replaces }, true)
    const card = { code, at: now, title: `Cleanup, ${day(now)}`, status: 'open', rows, text, list, results: {}, handled: 0 }
    if (rows.length) {
      await state.saveCard(card)
      await state.write(`card-${code}.md`, text)
      await state.write(`card-${code}.list.md`, list)
    }
    await state.save({ ...s, seen, hidden, current: rows.length ? code : null })
    state.sweep(now, code)
    if (!rows.length) return { rows: 0, replaces, notes, leftOpen }
    return { rows: rows.length, safe: rows.filter((r) => r.safe).length, later, replaces, title: card.title, text: state.file(`card-${code}.md`), list: state.file(`card-${code}.list.md`), question: QUESTION, options: OPTIONS, leftOpen }
  })
}

/** Runs a script from the command line: its answer as JSON, a stop in one plain line. */
export async function main(url, use, failed) {
  const invoked = () => {
    try {
      return Boolean(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(url))
    } catch {
      return false
    }
  }
  if (!invoked()) return
  try {
    process.stdout.write(JSON.stringify(await use(process.argv.slice(2)), null, 1) + '\n')
  } catch (e) {
    process.stderr.write(`${e?.code === 'stop' ? e.message : failed}\n`)
    process.exitCode = 2
  }
}
await main(import.meta.url, cleanFind, 'The cleanup finder failed. Nothing was removed.')
