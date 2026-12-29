// The last board read, held in memory only, so the panel is answered at once and the reading happens
// behind it. Two kinds of read feed it: `full`, the whole board in two stages, and `light`, the lanes
// alone. The newest lanes are kept apart from the newest full board, and each read is numbered when
// it starts, so one that started earlier never puts back what a later one found.

/** A finished read answers again for this long without a new one. */
export const MIN_GAP_MS = 2000
/** With a panel only following along, workers, usage and Done are read again after this long. */
export const DETAIL_MS = 2 * 60 * 1000
/** Sooner than that when an item has appeared or left since they were read. */
export const CHANGED_MS = 30 * 1000

const ids = (items) => items.map((i) => i.id).sort().join(' ')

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
    if (was && was.name === it.name) Object.assign(out, { title: was.title, project: was.project, pills: was.pills, projects: was.projects })
    else if (board.projectsKnown) out.projects = (out.pills ?? []).map((p) => p.toLowerCase())
    return out
  })
}

/**
 * `full(onLanes, privateNames)` and `light(privateNames)` read; `finish(board)` adds what the worker
 * puts on a full board, `dress(lanes)` what it puts on the lanes. `onLanes(board)` runs for every
 * newer set of lanes, `onBoard(board)` whenever what would be answered has changed.
 */
export function createBoardCache({ full, light, finish, dress, onLanes, onBoard, failure, now }) {
  let key // the settings the cache was read under
  let epoch = 0
  let seq = 0
  let open, detail, error, fullRun, lightRun, fullEnded
  let notUpdated = false
  let detailsFailed = false

  function drop() {
    epoch += 1
    open = detail = error = fullRun = lightRun = fullEnded = undefined
    notUpdated = detailsFailed = false
  }

  function compose() {
    if (!open) return null
    const extra = { refreshing: Boolean(fullRun), ...(notUpdated ? { notUpdated: true } : {}) }
    if (!detail) {
      if (!detailsFailed) return { ...open.board, ...extra }
      const { detailsPending, ...lanes } = open.board
      return { ...lanes, ...extra, detailsFailed: true }
    }
    if (open.seq <= detail.seq) return { ...detail.board, ...extra }
    const lanes = open.board
    const live = new Set(lanes.items.map((i) => i.id))
    return {
      ...detail.board,
      ...extra,
      fetchedAt: lanes.fetchedAt,
      detailsAt: detail.board.fetchedAt,
      items: carry(lanes.items, detail.board),
      finished: detail.board.finished.filter((i) => !live.has(i.id)),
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

  /** Takes in one read's answer, unless a later read already has. */
  async function commit(board, mine, at) {
    if (at !== epoch) return
    const newer = !open || mine > open.seq
    if (newer) {
      open = { seq: mine, board }
      notUpdated = false
      error = undefined
    }
    if (!board.detailsPending && (!detail || mine > detail.seq)) {
      detail = { seq: mine, board }
      detailsFailed = false
    }
    tell()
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
    const run = {}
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
      const kept = compose()
      if (!kept) {
        if (error && now() - error.at < MIN_GAP_MS && !fullRun) return error.result
        await readFull(privateNames).lanes
        return compose() ?? error?.result ?? failure(new Error('dropped'))
      }
      const age = fullEnded === undefined ? Infinity : now() - fullEnded
      const changed = detail && open.seq > detail.seq && ids(open.board.items) !== ids(detail.board.items)
      if (age >= (silent ? (changed ? CHANGED_MS : DETAIL_MS) : MIN_GAP_MS)) readFull(privateNames)
      return compose()
    },
    /** The worker's own refresh: everything the first time, so the panel has it, then the lanes. */
    background: (privateNames) => (detail || fullEnded !== undefined || fullRun ? refresh(privateNames) : readFull(privateNames).alerted)
  }
}
