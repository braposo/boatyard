// The last board read, held in memory only, so the panel is answered at once and the reading happens
// behind it. Two kinds of read feed it: `full`, the whole board in two stages, and `light`, the lanes
// alone. The newest lanes are kept apart from the newest full board, and each read is numbered when
// it starts, so one that started earlier never puts back what a later one found.
//
// An item that leaves the lanes is named until it is seen on a finished list or an open one again.
// Without a full read on the way, a small one reads only the finished items of its bot. An item that
// read does not list may have been reopened, so the open items are read once more. After that it is
// only named, and the next full read forgets it.

import { readTitle } from './normalize.mjs'

/** A finished read answers again for this long without a new one. */
export const MIN_GAP_MS = 2000
/** With a panel only following along, workers, usage and Done are read again after this long. */
export const DETAIL_MS = 2 * 60 * 1000
/** Sooner than that when an item has appeared since they were read. */
export const CHANGED_MS = 30 * 1000
/** The waits before each try at reading Done for what left. After the last, only a panel asks again. */
export const CATCH_UP_MS = [0, 5000, 30000]
/** The least time between two such reads, so items closing one after another share them. */
export const CATCH_UP_GAP_MS = 5000

/** What a title is called, knowing the names a full read learned from Orca's project list. */
const named = (it, board) => readTitle(it.title, new Map((board.projects ?? []).map((p) => [p.id, p.name]))).name
const titled = (was) => ({ title: was.title, project: was.project, ...(was.version ? { version: was.version } : {}), pills: was.pills, projects: was.projects })

/** The newer items, keeping what only the full read of the same item can say. */
function carry(items, board) {
  const old = new Map(board.items.map((i) => [i.id, i]))
  return items.map((it) => {
    const was = old.get(it.id)
    const refs = new Map((was?.workers ?? []).map((w) => [w.ref, w]))
    const same = was && was.workers.length === it.workers.length && it.workers.every((w) => refs.has(w.ref))
    const out = { ...it, workers: it.workers.map((w) => ({ ...w, model: refs.get(w.ref)?.model ?? w.model, workspace: refs.get(w.ref)?.workspace ?? w.workspace })) }
    if (!out.providers && was?.providers && same) out.providers = was.providers
    if (same) out.failedAt = was.failedAt
    if (was && was.version === it.version && (was.name === it.name || named(it, board) === was.name)) Object.assign(out, { name: was.name, ...titled(was) })
    else if (board.projectsKnown) out.projects = (out.pills ?? []).map((p) => p.toLowerCase())
    return out
  })
}

const finishedPart = ({ finished, finishedKnown, finishedHidden, finishedTruncated, finishedMatch }) => ({ finished, finishedKnown, finishedHidden, finishedTruncated, finishedMatch })

/** Done with these bots' finished items read again. */
function redone(done, read, bots, board) {
  const open = new Map(board.items.map((i) => [i.id, i]))
  const old = new Map(done.finished.map((i) => [i.id, i]))
  const fresh = read.finished.map((it) => {
    const was = old.get(it.id) ?? open.get(it.id)
    // A chat Orca no longer lists does not take away the provider already shown.
    const read = !it.providers && was?.providers ? { ...it, providers: was.providers } : it
    if (was && was.version === it.version && (was.name === it.name || named(it, board) === was.name)) return { ...read, name: was.name, ...titled(was) }
    return board.projectsKnown ? { ...read, projects: (it.pills ?? []).map((p) => p.toLowerCase()) } : read
  })
  const finished = [...done.finished.filter((i) => !bots.has(i.bot)), ...fresh].sort((a, b) => b.closedAt - a.closedAt || a.bot.localeCompare(b.bot) || b.number - a.number)
  return { ...done, finished, finishedTruncated: done.finishedTruncated || read.finishedTruncated, finishedMatch: read.finishedMatch === false ? false : done.finishedMatch }
}

/**
 * `full(onLanes, privateNames)` and `light(privateNames)` read; `closed(bots, privateNames)` reads the
 * named bots' finished items alone; `finish(board)` adds what the worker
 * puts on a full board, `dress(lanes)` what it puts on the lanes. `onLanes(board)` runs for every
 * newer set of lanes, `onBoard(board)` whenever what would be answered has changed.
 */
export function createBoardCache({ full, light, closed, finish, dress, onLanes, onBoard, failure, now, later = (fn, ms) => setTimeout(fn, ms).unref?.() }) {
  let key // the settings the cache was read under
  let epoch = 0
  let seq = 0
  let open, detail, error, fullRun, lightRun, fullEnded
  let notUpdated = false
  let detailsFailed = false
  let done // { seq, finished, ... }: the newest finished items, which may be newer than the rest of `detail`
  // id -> { bot, seq }: left the lanes and not seen since. Once a read of Done does not list it, also
  // { unlisted: the newest read then started, partial: that list was not whole, looked: open read again }
  const gone = new Map()
  let catching, waiting
  let tries = 0
  let caughtAt = -Infinity
  let asks = '' // the private names to read under

  function drop() {
    epoch += 1
    open = detail = error = fullRun = lightRun = fullEnded = undefined
    notUpdated = detailsFailed = false
    done = catching = waiting = undefined
    gone.clear()
    tries = 0
    caughtAt = -Infinity
  }

  /** What left and is in no list: not guessed to be finished, as it may have moved or been hidden. */
  const unconfirmed = () => {
    if (!done?.finishedKnown) return []
    const there = new Set(done.finished.map((i) => i.id))
    return [...gone].filter(([id]) => !there.has(id))
  }
  /** The part of it that no read on its way will cover. */
  const owed = () => unconfirmed().filter(([, e]) => e.unlisted === undefined && !(fullRun && fullRun.seq >= e.seq))

  function compose() {
    if (!open) return null
    const extra = { refreshing: Boolean(fullRun), ...(notUpdated ? { notUpdated: true } : {}) }
    if (!detail) {
      // A retry on its way is reading, whatever the last one did.
      if (!detailsFailed || fullRun) return { ...open.board, ...extra }
      const { detailsPending, ...lanes } = open.board
      return { ...lanes, ...extra, detailsFailed: true }
    }
    const left = unconfirmed().map(([id, e]) => ({ id, bot: e.bot, ...(e.unlisted !== undefined ? { unlisted: true } : {}), ...(e.partial ? { partial: true } : {}) }))
    if (left.length) extra.unconfirmed = left
    const lanes = open.board
    const live = new Set((open.seq <= detail.seq ? detail.board : lanes).items.map((i) => i.id))
    const shut = { ...done, finished: done.finished.filter((i) => !live.has(i.id)) }
    delete shut.seq
    if (open.seq <= detail.seq) return { ...detail.board, ...shut, ...extra }
    return {
      ...detail.board,
      ...shut,
      ...extra,
      fetchedAt: lanes.fetchedAt,
      detailsAt: detail.board.fetchedAt,
      items: carry(lanes.items, detail.board),
      hidden: lanes.hidden,
      bots: lanes.bots,
      botNames: lanes.botNames,
      hiddenBots: lanes.hiddenBots,
      skippedBots: lanes.skippedBots,
      pageCount: lanes.pageCount,
      truncated: lanes.truncated,
      countsMatch: lanes.countsMatch
    }
  }
  const tell = () => {
    const board = compose()
    if (board) onBoard(board)
  }

  /** Notes what newer lanes no longer hold, and forgets what they hold again. */
  function follow(before, board, mine) {
    const live = new Set(board.items.map((i) => i.id))
    for (const id of live) gone.delete(id)
    // A later departure must not bring back how an item was closed the time before.
    if (done) done = { ...done, finished: done.finished.filter((i) => !live.has(i.id)) }
    const listed = new Set(board.botNames)
    for (const [id, e] of gone) if (!listed.has(e.bot)) gone.delete(id)
    for (const it of before?.items ?? []) {
      if (live.has(it.id) || !listed.has(it.bot)) continue
      gone.set(it.id, { bot: it.bot, seq: mine })
      tries = 0
      waiting = undefined
    }
  }
  /** Takes in the finished items read `mine` listed, of every bot or only of `bots`. */
  function covered(mine, read, bots) {
    const listed = new Set(read.finished.map((i) => i.id))
    const partial = Boolean(read.finishedTruncated || read.finishedHidden > 0)
    for (const [id, e] of gone) {
      if (e.seq > mine || (bots && !bots.has(e.bot))) continue
      // A full read started since it was missed has had its say, so it is not named for good.
      if (listed.has(id) || (!bots && mine > e.unlisted)) gone.delete(id)
      else if (e.unlisted === undefined) gone.set(id, { ...e, unlisted: seq, partial })
    }
  }

  /** The open items, read by a read that starts now or later. */
  async function lookAgain() {
    const at = epoch
    await lightRun
    if (at === epoch) await refresh(asks)
  }

  /** Reads Done for what left, unless something already will. */
  function plan() {
    const missed = [...gone.values()].filter((e) => e.unlisted !== undefined && !e.looked)
    if (missed.length) {
      for (const e of missed) e.looked = true
      void lookAgain()
    }
    if (catching || waiting || tries >= CATCH_UP_MS.length || !owed().length) return
    const wait = Math.max(CATCH_UP_MS[tries], caughtAt + CATCH_UP_GAP_MS - now())
    if (wait <= 0) return void catchUp()
    const at = epoch
    const timer = (waiting = {})
    later(() => {
      if (at !== epoch || waiting !== timer) return
      waiting = undefined
      void catchUp()
    }, wait)
  }
  async function catchUp() {
    const left = owed()
    if (catching || !left.length) return
    waiting = undefined
    const at = epoch
    const mine = (seq += 1)
    const bots = new Set(left.map(([, e]) => e.bot))
    caughtAt = now()
    catching = true
    try {
      const read = await closed([...bots], asks)
      if (at !== epoch) return
      if (!read.finishedKnown) throw Object.assign(new Error('cli_failed'), { code: 'cli_failed' })
      if (done && mine > done.seq) {
        done = { seq: mine, ...finishedPart(redone(done, read, bots, detail.board)) }
        covered(mine, read, bots)
        tries = 0
        tell()
      }
    } catch (e) {
      if (at !== epoch) return
      tries += 1
      failure(e)
    } finally {
      if (at === epoch) catching = false
    }
    if (at === epoch) plan()
  }

  /** Takes in one read's answer, unless a later read already has. */
  async function commit(board, mine, at) {
    if (at !== epoch) return
    const newer = !open || mine > open.seq
    if (newer) {
      follow(open?.board, board, mine)
      open = { seq: mine, board }
      notUpdated = false
      error = undefined
    }
    if (!board.detailsPending && (!detail || mine > detail.seq)) {
      detail = { seq: mine, board }
      detailsFailed = false
      if (!done || mine > done.seq) {
        done = { seq: mine, ...finishedPart(board) }
        if (board.finishedKnown) covered(mine, board)
      }
    }
    tell()
    plan()
    if (newer) await onLanes(board).catch(() => {})
  }
  function failed(e, at) {
    if (at !== epoch) return
    error = { at: now(), result: failure(e) }
  }

  /** The whole board. `lanes` settles as soon as there is something to draw, and `alerted` once the
   *  alerts for those lanes are out too; both also settle when the read fails. */
  function readFull(privateNames) {
    if (fullRun) return fullRun
    const at = epoch
    const mine = (seq += 1)
    const run = { seq: mine }
    let show, settle
    run.lanes = new Promise((r) => (show = r))
    run.alerted = new Promise((r) => (settle = r))
    let early = null
    let listedAt
    ;(async () => {
      try {
        const board = await full((lanes) => {
          const board = dress(lanes)
          listedAt = board.fetchedAt
          early = commit(board, mine, at)
          // The lanes are in place; the alerts they raise need not hold up the answer.
          show()
          early.then(settle)
        }, privateNames)
        await early
        const whole = await finish(board)
        // The items are as old as their listing, not as the last thing read after them.
        if (listedAt !== undefined) whole.fetchedAt = listedAt
        if (fullRun === run) fullRun = undefined
        await commit(whole, mine, at)
      } catch (e) {
        if (at !== epoch) return
        if (fullRun === run) fullRun = undefined
        failed(e, at)
        // Lanes from this read or an earlier one stay; only what is missing or old is marked.
        if (detail) notUpdated = true
        else if (open) detailsFailed = true
        tell()
        plan()
      } finally {
        if (fullRun === run) fullRun = undefined
        if (at === epoch) fullEnded = now()
        show()
        settle()
      }
    })()
    // A read that answered at once is already done with, and must not look as if it were running.
    fullRun = run
    return run
  }

  /** The lanes alone. A full read already on its way may have listed the items before this change,
   *  so it is not waited for. */
  async function refresh(privateNames) {
    if (lightRun) return lightRun
    const at = epoch
    const mine = (seq += 1)
    const run = (async () => {
      try {
        await commit(dress(await light(privateNames)), mine, at)
      } catch (e) {
        failed(e, at)
        if (at === epoch && open) {
          notUpdated = true
          tell()
        }
      } finally {
        if (lightRun === run) lightRun = undefined
      }
    })()
    lightRun = run
    return run
  }

  /** Call first, with the settings as they are now: a change drops everything read under the old ones. */
  function under(settings) {
    if (key !== undefined && key !== settings) drop()
    key = settings
  }

  return {
    under,
    /** The panel's read. `silent` is one that follows a change rather than a person asking. */
    async read({ silent, privateNames }) {
      asks = privateNames
      const kept = compose()
      if (!kept) {
        if (error && now() - error.at < MIN_GAP_MS && !fullRun) return error.result
        await readFull(privateNames).lanes
        return compose() ?? error?.result ?? failure(new Error('dropped'))
      }
      const age = fullEnded === undefined ? Infinity : now() - fullEnded
      // What left is read on its own above; only something new needs the rest read again.
      const had = new Set(detail?.board.items.map((i) => i.id))
      const changed = detail && open.seq > detail.seq && open.board.items.some((i) => !had.has(i.id))
      if (age >= (silent ? (changed ? CHANGED_MS : DETAIL_MS) : MIN_GAP_MS)) readFull(privateNames)
      // Given up on its own, it is tried once more while someone is looking.
      else if (now() - caughtAt >= CATCH_UP_MS.at(-1)) void catchUp()
      return compose()
    },
    /** The worker's own refresh: everything the first time, so the panel has it, then the lanes. */
    background(privateNames) {
      asks = privateNames
      return detail || fullEnded !== undefined || fullRun ? refresh(privateNames) : readFull(privateNames).alerted
    }
  }
}
