// The only place that touches the CLI. Read-only commands with fixed arguments, no shell, no
// network, no writes, no persistence. The only variable arguments come from the CLI's own
// answers and must match a strict pattern: a bot name, a pagination cursor, a dispatch, item or
// automation id.
import { execFile } from 'node:child_process'
import { tmpdir } from 'node:os'
import { launcherPath } from './orcapath.mjs'
import { normalizeBotWork, normalizeSupervised } from './ledger.mjs'
import { normalizeAgents, normalizeChats, normalizeWorktrees, sessionOfPane } from './status.mjs'
import { TIMED, chatSummary, median, runSummary, statusTimes } from './botstats.mjs'
import { MAX_PAGES, MAX_WORKERS, applyProjects, readTitle, applyWorkerInfo, askedFrom, boardHidden, normalizeProjects, normalizeWorkerRepos, normalizeDetail, isItemRef, workspacePath, isCursor, isDispatchRef, normalizeBots, normalizePages, normalizeUsage, normalizeWorkList, normalizeWorkerInfo } from './normalize.mjs'

const ENV_KEYS = ['PATH', 'Path', 'SystemRoot', 'USERPROFILE', 'HOME', 'APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMP']

function cleanEnv() {
  const env = {}
  for (const k of ENV_KEYS) if (typeof process.env[k] === 'string') env[k] = process.env[k]
  return env
}

/** Real runner: resolves with stdout text, rejects with a coded Error that carries no CLI output. */
export function runCli(args) {
  const file = launcherPath()
  if (!file) return Promise.reject(Object.assign(new Error('cli_missing'), { code: 'cli_missing', detail: 'no launcher' }))
  return new Promise((resolve, reject) => {
    execFile(
      file,
      args,
      { shell: false, cwd: tmpdir(), windowsHide: true, timeout: 20000, maxBuffer: 8 * 1024 * 1024, encoding: 'utf8', env: cleanEnv() },
      (error, stdout) => {
        if (!error) return resolve(stdout)
        // `bot chats close` exits 1 when it leaves a chat open, with its answer still on stdout.
        const answer = typeof error.code === 'number' && args[0] === 'bot' && args[1] === 'chats' && args[2] === 'close' ? stdout : ''
        if (answer) return resolve(answer)
        const code = error.code === 'ENOENT' ? 'cli_missing' : error.killed ? 'timeout' : 'cli_failed'
        // `detail` is only a system error code or exit status, never CLI output.
        const detail = typeof error.code === 'string' && /^[A-Z0-9_]{1,40}$/.test(error.code) ? error.code : typeof error.code === 'number' ? `exit ${error.code}` : error.signal ? `signal ${error.signal}` : 'none'
        reject(Object.assign(new Error(code), { code, detail }))
      }
    )
  })
}

// Every command the plugin can run. All are read-only; each has fixed arguments apart from the
// one validated value named above.
const botListArgs = () => ['bot', 'list', '--json']
const itemListArgs = (bot, cursor, closed) => ['bot', 'item', 'list', '--bot', bot, ...(closed ? ['--status', 'done,canceled'] : []), '--limit', '100', '--json', ...(cursor === undefined ? [] : ['--cursor', cursor])]
const workerShowArgs = (ref) => ['orchestration', 'worker-show', '--dispatch', ref, '--json']
const workListArgs = (bot) => ['bot', 'work', 'list', '--bot', bot, '--json']
const workerListArgs = () => ['orchestration', 'worker-list', '--json']
const projectListArgs = () => ['project', 'list', '--json']
const workerPageArgs = (cursor) => [...workerListArgs(), '--limit', '100', ...(cursor === undefined ? [] : ['--cursor', cursor])]
const accountListArgs = () => ['account', 'list', '--json']
const chatListArgs = (bot) => ['bot', 'chats', '--bot', bot, '--all', '--json']
const agentListArgs = () => ['agent', 'list', '--json']
const worktreeArgs = () => ['worktree', 'ps', '--limit', '200', '--json']
const workerFullArgs = (ref) => ['orchestration', 'worker-show', '--dispatch', ref, '--full', '--json']
const automationListArgs = () => ['automations', 'list', '--json']
const runListArgs = (id) => ['automations', 'runs', '--id', id, '--json']
const itemShowArgs = (uid, after) => ['bot', 'item', 'show', uid, '--json', ...(after === undefined ? [] : ['--after', after])]

const badOutput = () => Object.assign(new Error('bad_output'), { code: 'bad_output' })

async function getJson(run, args) {
  try {
    return JSON.parse(await run(args))
  } catch (e) {
    if (e && typeof e.code === 'string' && !(e instanceof SyntaxError)) throw e
    throw badOutput()
  }
}

/** One bot's open items, or with `closed` its done and cancelled ones (same bounded paging). */
async function readBotItems(run, bot, closed = false) {
  const pages = []
  let cursor
  let truncated = false
  for (let i = 0; ; i += 1) {
    if (i >= MAX_PAGES) {
      truncated = true
      break
    }
    const page = await getJson(run, itemListArgs(bot.name, cursor, closed))
    pages.push(page)
    const next = page && page.result ? page.result.nextCursor : undefined
    if (next === undefined || next === null) break
    if (!isCursor(next) || next === cursor) throw badOutput()
    cursor = next
  }
  return normalizePages(pages, bot, { truncated, kind: closed ? 'finished' : 'open' })
}

/** Fallback for a workspace worker-show gave only as an internal id: the bot's own work list. */
async function nameWorkspaces(run, bot, workers, infoByRef) {
  const lacking = workers.filter((w) => w.workspace === null && infoByRef.has(w.ref))
  if (lacking.length === 0) return
  try {
    const names = normalizeWorkList(await getJson(run, workListArgs(bot)))
    for (const w of lacking) if (names.has(w.ref)) w.workspace = names.get(w.ref)
  } catch {
    // stays unknown
  }
}

/** Model and workspace per worker. A failure here only leaves those values out; it never fails
 *  the board. Small fixed concurrency, no retries. */
async function enrich(run, items, bots) {
  const refs = [...new Set(items.flatMap((i) => i.workers.map((w) => w.ref)).filter(isDispatchRef))].slice(0, MAX_WORKERS)
  const infoByRef = new Map()
  let next = 0
  const lane = async () => {
    while (next < refs.length) {
      const ref = refs[next]
      next += 1
      try {
        infoByRef.set(ref, normalizeWorkerInfo(await getJson(run, workerShowArgs(ref)), ref))
      } catch {
        // stays unknown
      }
    }
  }
  await Promise.all([lane(), lane(), lane(), lane()])
  applyWorkerInfo(items, infoByRef)
  for (const bot of bots) await nameWorkspaces(run, bot.name, items.filter((i) => i.bot === bot.name).flatMap((i) => i.workers), infoByRef)
  return { workersRead: infoByRef.size, workersTotal: refs.length }
}

/** A failed worker that another worker on the same item retried no longer counts. Only Orca's own
 *  retry link says so; a reviewer or unrelated later worker changes nothing. The retry is judged by
 *  its own state, and a worker that cannot be read hides no failure. */
async function dropRetried(run, items) {
  const checked = items.filter((i) => i.retryCheck)
  const read = await readWorkerSessions(checked.flatMap((i) => i.retryCheck.refs), run)
  for (const it of checked) {
    const { failed, refs } = it.retryCheck
    delete it.retryCheck
    const retried = new Set(refs.map((ref) => read.get(ref)?.retryOf).filter(Boolean))
    it.failedAt = it.failedAt.filter((_, n) => !failed[n].some((ref) => retried.has(ref)))
  }
}

/** Every bot's finished items (done and cancelled with Orca's `closedAt`), newest first. A failure
 *  only leaves the Done lane and Archive unavailable; it never fails the open board. */
async function readFinished(run, bots) {
  const items = []
  let hidden = 0
  let truncated = false
  const matches = []
  try {
    for (const bot of bots) {
      const r = await readBotItems(run, bot, true)
      items.push(...r.items)
      hidden += r.hidden
      truncated ||= r.truncated
      matches.push(r.countsMatch)
    }
  } catch {
    return { finished: [], finishedKnown: false, finishedHidden: 0, finishedTruncated: false, finishedMatch: null }
  }
  items.sort((a, b) => b.closedAt - a.closedAt || a.bot.localeCompare(b.bot) || b.number - a.number)
  return { finished: items, finishedKnown: true, finishedHidden: hidden, finishedTruncated: truncated, finishedMatch: matches.includes(false) ? false : null }
}

export const MAX_WORKER_PAGES = 30
// Orca's worker cursor is longer than its item cursor.
const WORKER_CURSOR_RE = /^[A-Za-z0-9_][A-Za-z0-9_=-]{0,999}$/

/** The projects, and the repo each worker ran in. Null when either cannot be read: the board is then
 *  shown without a project filter. Workers older than the page limit have no known project. */
async function readProjects(run) {
  try {
    const known = normalizeProjects(await getJson(run, projectListArgs()))
    const repoByDispatch = new Map()
    let cursor
    for (let i = 0; i < MAX_WORKER_PAGES; i += 1) {
      const page = await getJson(run, workerPageArgs(cursor))
      for (const [ref, repo] of normalizeWorkerRepos(page)) repoByDispatch.set(ref, repo)
      const next = page.result.nextCursor
      if (next === undefined || next === null) break
      if (typeof next !== 'string' || !WORKER_CURSOR_RE.test(next) || next === cursor) throw badOutput()
      cursor = next
    }
    return { known, repoByDispatch }
  } catch {
    return null
  }
}

/** How many bots' open items are read at once. */
const ITEM_LANES = 4

/** The first stage: the bot list and every bot's open items, nothing else. */
async function readOpen(run, privateNames) {
  const { bots, skipped } = normalizeBots(await getJson(run, botListArgs()))
  const hiddenBots = boardHidden(bots, privateNames)
  const byBot = new Array(bots.length)
  let at = 0
  const lane = async () => {
    while (at < bots.length) {
      const n = at++
      byBot[n] = await readBotItems(run, bots[n])
    }
  }
  await Promise.all(Array.from({ length: ITEM_LANES }, lane))
  const items = []
  const seen = new Set()
  let pageCount = 0
  let truncated = false
  let hidden = 0
  const matches = []
  for (const r of byBot) {
    for (const it of r.items) if (!seen.has(it.id)) (seen.add(it.id), items.push(it))
    pageCount += r.pageCount
    truncated ||= r.truncated
    hidden += r.hidden
    matches.push(r.countsMatch)
  }
  // false if any bot disagrees with its CLI summary; true only when every bot agrees.
  const countsMatch = matches.includes(false) ? false : matches.length > 0 && matches.every((m) => m === true) ? true : null
  return { bots, skipped, hiddenBots, items, hidden, pageCount, truncated, countsMatch }
}

/** The first stage as a board. What it has not read is marked unread, never given as empty. Works on
 *  copies, as the second stage goes on with the same items. */
function lanesView({ bots, skipped, hiddenBots, items, hidden, pageCount, truncated, countsMatch }, names) {
  const copies = items.map(({ retryCheck, retries, chatId, ...it }) => ({ ...it, workers: it.workers.map((w) => ({ ...w })) }))
  applyProjects(copies, null, undefined, names)
  return { detailsPending: true, projects: [], projectsKnown: false, items: copies, hidden, bots: bots.length, botNames: bots.map((b) => b.name), hiddenBots, skippedBots: skipped, pageCount, truncated, countsMatch, usage: [], usageKnown: false, workersRead: 0, workersTotal: 0, finished: [], finishedKnown: false, finishedHidden: 0, finishedTruncated: false, finishedMatch: null }
}

/** The lanes alone: what an event needs for the counts and alerts. */
export async function readLanes(run = runCli, names = {}, privateNames = []) {
  return lanesView(await readOpen(run, privateNames), names)
}

/** The finished items of the named bots alone, for items that have just left the open list. */
export async function readDone(run = runCli, only = [], names = {}) {
  const { bots } = normalizeBots(await getJson(run, botListArgs()))
  const read = await readFinished(run, bots.filter((b) => only.includes(b.name)))
  applyProjects(read.finished, null, undefined, names)
  await chatProviders(run, read.finished)
  for (const it of read.finished) {
    delete it.retries
    delete it.chatId
  }
  return read
}

/** Reads every open and finished item of every bot, and provider usage. `run(args)` is injectable
 *  so tests never start the CLI. `privateNames` are the owner's private bots; paused comes from the
 *  bot list. Both are named in `hiddenBots`. The items themselves stay, for the Bots panel. */
export async function readBoard(run = runCli, names = {}, privateNames = [], chatProjects = new Map(), workerLinks = [], onLanes) {
  const open = await readOpen(run, privateNames)
  // A caller that wants the lanes early gets them before anything slower is asked.
  onLanes?.(lanesView(open, names))
  const { bots, skipped, hiddenBots, items, hidden, pageCount, truncated, countsMatch } = open
  const usageRead = getJson(run, accountListArgs()).then(normalizeUsage, () => null)
  const projectRead = readProjects(run)
  const { workersRead, workersTotal } = await enrich(run, items, bots)
  await dropRetried(run, items)
  const fin = await readFinished(run, bots)
  const usage = await usageRead
  const found = await projectRead
  const every = [...items, ...fin.finished]
  // Taken before the projects are named: that rewrites titles from every bot's spellings and removes a
  // finished item's dispatch ids. With no names to go by, only a [Project] tag is read. Open items first.
  const linked = every.map((it) => ({ botId: bots.find((b) => b.name === it.bot)?.id, tag: readTitle(it.title, new Map()).project, refs: [...(it.refs ?? (it.workers ?? []).map((w) => w.ref)), ...(it.retries ?? [])] }))
  const projects = applyProjects(every, found?.known ?? null, found?.repoByDispatch, names)
  // Status picks among these, as it knows which bots may show when it is read.
  workerLinks.length = 0
  workerLinks.push(...linked.filter((l) => l.tag))
  for (const it of every) delete it.retries
  await chatProviders(run, every)
  for (const it of fin.finished) delete it.chatId
  chatProjects.clear()
  for (const it of items) {
    if (it.chatId && it.pills.length) chatProjects.set(it.chatId, it.pills[0])
    delete it.chatId
  }
  return { projects, projectsKnown: found !== null, items, hidden, bots: bots.length, botNames: bots.map((b) => b.name), hiddenBots, skippedBots: skipped, pageCount, truncated, countsMatch, usage: usage ?? [], usageKnown: usage !== null, workersRead, workersTotal, ...fin }
}

/** An item with no worker shows its chat's provider, unless it is still only planned. One call, and
 *  only when some item needs it. A chat Orca does not list gets no pill: a bot's default could be wrong. */
async function chatProviders(run, items) {
  const lacking = items.filter((i) => !i.workers?.length && i.chatId && i.status !== 'planned')
  if (!lacking.length) return
  const agents = await getJson(run, agentListArgs()).then(normalizeAgents, () => null)
  if (!agents) return
  const byId = new Map(agents.map((a) => [a.id, a.agent]))
  for (const it of lacking) if (byId.get(it.chatId)) it.providers = [byId.get(it.chatId)]
}

const MAX_EVENT_PAGES = 40

/** `bot item show` with the item's whole history: Orca gives the events in pages, oldest first, so
 *  one page alone hides the newest. Follows the cursor to the end. A history that cannot be read to
 *  its end is a failure, not a shorter history. */
async function readShow(run, uid) {
  const events = []
  let after
  for (let i = 0; i < MAX_EVENT_PAGES; i += 1) {
    const page = await getJson(run, itemShowArgs(uid, after))
    if (page?.ok !== true || !page.result?.item) throw badOutput()
    if (page.result.item.uid !== uid) throw Object.assign(new Error('wrong_item'), { code: 'wrong_item' })
    if (!Array.isArray(page.result.events)) throw badOutput()
    events.push(...page.result.events)
    const next = page.result.nextCursor
    if (next === undefined || next === null) return { ...page, result: { ...page.result, events } }
    if (!isItemRef(next) || next === after) throw badOutput()
    after = next
  }
  throw badOutput()
}

/** One item's detail, read on demand when its card is opened: `bot item show <uid>` (every page
 *  of it) plus `worker-show` for each linked worker (the 20 the page lists). A worker that cannot be read only
 *  loses its model and workspace. `uid` must match a strict pattern; the answer must be for that
 *  item. */
export async function readItem(uid, run = runCli, paths = new Map(), asked = {}, files = new Map(), attachmentRoot) {
  if (!isItemRef(uid)) throw badOutput()
  const page = await readShow(run, uid)
  const detail = normalizeDetail(page, uid, files, attachmentRoot)
  // For the worker only, like the paths: the chat ids never reach a panel.
  // With a question, the chat that asked it; else the item's own chat.
  Object.assign(asked, askedFrom(detail.question ? page : { result: { item: page.result.item, events: [] } }) ?? {})
  const refs = [...new Set(detail.workers.map((w) => w.ref).filter(isDispatchRef))]
  const infoByRef = new Map()
  await Promise.all(
    refs.map(async (ref) => {
      try {
        const page = await getJson(run, workerShowArgs(ref))
        infoByRef.set(ref, normalizeWorkerInfo(page, ref))
        const full = workspacePath(page, ref)
        if (full) paths.set(ref, full) // for the worker only, to find the workspace id
      } catch {
        // stays unknown
      }
    })
  )
  applyWorkerInfo([detail], infoByRef)
  if (detail.bot) await nameWorkspaces(run, detail.bot, detail.workers, infoByRef)
  return detail
}

/** Recent workers from both read-only sources: each bot's work list and the supervised worker list.
 *  A source that cannot be read is reported as unavailable; it never fails the Workers view. */
export async function readLedger(run = runCli) {
  const records = []
  let botsKnown = false
  let supervisedKnown = false
  let listed = null // { bots, skipped }, null when the bot list could not be read
  const unread = [] // bots whose work list could not be read
  try {
    listed = normalizeBots(await getJson(run, botListArgs()))
    const { bots } = listed
    const names = bots.map((b) => b.name)
    let ok = 0
    let at = 0
    const lane = async () => {
      while (at < names.length) {
        const name = names[at]
        at += 1
        try {
          records.push(...normalizeBotWork(await getJson(run, workListArgs(name)), name))
          ok += 1
        } catch {
          unread.push(name) // this bot's work stays out
        }
      }
    }
    await Promise.all([lane(), lane(), lane()])
    botsKnown = names.length === 0 || ok === names.length
  } catch {
    // no bots read
  }
  try {
    // Every page: an old worker that still holds a terminal is often past the first.
    let page = await getJson(run, workerListArgs())
    records.push(...normalizeSupervised(page))
    let cursor
    for (let i = 1; i < MAX_WORKER_PAGES; i += 1) {
      const next = page.result?.nextCursor
      if (next === undefined || next === null) break
      if (typeof next !== 'string' || !WORKER_CURSOR_RE.test(next) || next === cursor) throw badOutput()
      cursor = next
      page = await getJson(run, workerPageArgs(cursor))
      records.push(...normalizeSupervised(page))
    }
    supervisedKnown = true
  } catch {
    // supervised workers stay out
  }
  return { records, botsKnown, supervisedKnown, listed, unread }
}

/** What the Status page needs beyond the ledger: every chat and terminal agent, each bot's chats,
 *  who started each session, and the projects. A part that cannot be read is null or named. */
export async function readStatus(bots, run = runCli) {
  const chatsByBot = new Map()
  const unread = []
  let at = 0
  const lane = async () => {
    while (at < bots.length) {
      const { name } = bots[at]
      at += 1
      const chats = await getJson(run, chatListArgs(name)).then((p) => normalizeChats(p, name), () => null)
      if (chats) chatsByBot.set(name, chats)
      else unread.push(name)
    }
  }
  const [agents, tree, projects] = await Promise.all([
    getJson(run, agentListArgs()).then(normalizeAgents, () => null),
    getJson(run, worktreeArgs()).then(normalizeWorktrees, () => null),
    getJson(run, projectListArgs()).then(normalizeProjects).catch(() => null),
    lane(),
    lane(),
    lane()
  ])
  return { agents, tree, projects, chatsByBot, unread }
}

/** The chat session, completion time and retried dispatch of each worker asked about. One that cannot be read is left
 *  out, so it keeps an unknown session. */
export async function readWorkerSessions(refs, run = runCli) {
  const out = new Map()
  const list = [...new Set(refs.filter(isDispatchRef))].slice(0, MAX_WORKERS)
  let at = 0
  const lane = async () => {
    while (at < list.length) {
      const ref = list[at]
      at += 1
      try {
        const d = (await getJson(run, workerFullArgs(ref)))?.result?.dispatch
        if (!d || d.id !== ref) continue
        // Orca writes this as UTC without a zone.
        const done = typeof d.completedAt === 'string' ? Date.parse(`${d.completedAt.replace(' ', 'T')}${/[zZ]|[+-]\d\d:?\d\d$/.test(d.completedAt) ? '' : 'Z'}`) : NaN
        out.set(ref, { sessionId: sessionOfPane(d.assigneePaneKey), completedAt: Number.isFinite(done) ? done : null, retryOf: isDispatchRef(d.retryOfDispatchId) ? d.retryOfDispatchId : null })
      } catch {
        // stays unknown
      }
    }
  }
  await Promise.all([lane(), lane(), lane(), lane()])
  return out
}

/** One bot's chat count and automation runs. Each part is null when it could not be read. */
export async function readBotStats(bot, run = runCli) {
  const chats = await getJson(run, chatListArgs(bot.name)).then(chatSummary, () => null)
  let automations = null
  try {
    const page = await getJson(run, automationListArgs())
    if (page?.ok !== true || !Array.isArray(page.result?.automations)) throw badOutput()
    const mine = page.result.automations.filter((a) => a?.bot?.botId === bot.id && isItemRef(a.id)).slice(0, 20)
    automations = []
    for (const a of mine) {
      const history = await getJson(run, runListArgs(a.id))
      if (history?.ok !== true || !Array.isArray(history.result?.runs)) throw badOutput()
      const name = typeof a.name === 'string' && a.name.trim() ? a.name.trim().slice(0, 120) : 'Automation'
      automations.push(runSummary(name, history.result.runs))
    }
  } catch {
    automations = null // a partial list would read as the whole of it
  }
  return { chats, automations }
}

export const MAX_TIMED = 150

/** The median time one bot's items sat in each timed status, over at most MAX_TIMED of them. */
export async function readStatusTimes(items, run = runCli, now = Date.now()) {
  const chosen = items.filter((i) => isItemRef(i.id)).slice(0, MAX_TIMED)
  const all = []
  let at = 0
  const lane = async () => {
    while (at < chosen.length) {
      const it = chosen[at]
      at += 1
      try {
        all.push({ item: it, times: statusTimes(it, (await readShow(run, it.id)).result.events, now) })
      } catch {
        // counted as unread below
      }
    }
  }
  await Promise.all([lane(), lane(), lane(), lane(), lane(), lane()])
  const rows = TIMED.map((status) => {
    const values = all.map((a) => a.times[status]).filter((v) => v !== undefined)
    return { status, items: values.length, median: median(values) }
  }).filter((r) => r.items > 0)
  const made = all.map((a) => a.item.createdAt).filter((t) => Number.isFinite(t))
  return { rows, read: all.length, asked: chosen.length, total: items.length, since: made.length ? Math.min(...made) : null }
}
