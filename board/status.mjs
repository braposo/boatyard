// The Status page's data, pure: which chats are running, which bot each chat and worker belongs to,
// and what a private or paused bot must keep off the page. Nothing here runs a command. Orca names no
// bot on a chat or a worker, so it is worked out from several answers, and a row that cannot be tied
// to a bot is treated as possibly a hidden bot's (see `admit`).
import { CHAT_ID_RE } from './controls.mjs'
import { isDispatchRef, nameLookup, readTitle } from './normalize.mjs'

/** A working agent Orca has heard nothing from for this long is flagged. Orca has no "stalled" state,
 *  so this is our own limit and a long command can trip it. */
export const QUIET_MS = 15 * 60 * 1000
/** How long a failed worker counts as needing attention. */
export const FAILED_MS = 24 * 60 * 60 * 1000

const AGENT_RE = /^[a-z0-9][a-z0-9._-]{0,39}$/
const WORKTREE_RE = /^[^\u0000-\u001f]{1,600}$/
const STATES = new Set(['working', 'blocked', 'waiting', 'done'])
const str = (v, re) => (typeof v === 'string' && re.test(v) ? v : null)
const time = (v) => (Number.isFinite(v) && v > 0 ? v : null)
const clip = (v, max = 120) => {
  const t = typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : ''
  return t ? (t.length > max ? `${t.slice(0, max - 1)}…` : t) : null
}
const result = (page) => (page && page.ok === true && page.result && typeof page.result === 'object' ? page.result : null)

/** The session id inside a pane key such as `structured-agent-session-<id>:<tab>`, else null. */
export function sessionOfPane(paneKey) {
  if (typeof paneKey !== 'string') return null
  const id = paneKey.replace(/^structured-agent-session-/, '').split(':')[0]
  return CHAT_ID_RE.test(id) ? id : null
}

/** `orca agent list --json` -> one row per chat or terminal agent. No message text is kept. */
export function normalizeAgents(page) {
  const r = result(page)
  if (!r || !Array.isArray(r.agents)) return null
  return r.agents
    .filter((a) => a && typeof a === 'object' && CHAT_ID_RE.test(a.orcaSessionId ?? ''))
    .map((a) => ({
      id: a.orcaSessionId,
      kind: a.kind === 'terminal' ? 'terminal' : 'chat',
      agent: str(a.agent, AGENT_RE),
      state: STATES.has(a.state) ? a.state : null,
      mainState: STATES.has(a.mainAgentState) ? a.mainAgentState : null,
      worktreeId: str(a.worktreeId, WORKTREE_RE),
      repo: clip(a.repo, 80),
      title: clip(a.title),
      updatedAt: time(a.updatedAt)
    }))
}

/** `orca bot chats --bot <name> --all --json` -> that bot's chats. Null if the answer is not its. */
export function normalizeChats(page, botName) {
  const r = result(page)
  if (!r || r.bot !== botName || !Array.isArray(r.chats)) return null
  return r.chats
    .filter((c) => c && CHAT_ID_RE.test(c.id ?? ''))
    .map((c) => ({ id: c.id, title: clip(c.title), home: c.home === true, closed: c.closed === true }))
}

/** `orca worktree ps --json` -> who started each agent session, and which bot owns each workspace. */
export function normalizeWorktrees(page) {
  const r = result(page)
  if (!r || !Array.isArray(r.worktrees)) return null
  const worktrees = new Map()
  const sessions = new Map()
  for (const w of r.worktrees) {
    if (!w || typeof w !== 'object') continue
    const id = str(w.worktreeId, WORKTREE_RE)
    // A bot's own home folder has no `botOwner`: Orca marks it with `bot` (the name) and `botHome`.
    // Workspaces a bot made can carry `bot` too, so only `botHome` says it is the folder itself.
    const home = typeof w.bot === 'string' && w.bot ? w.bot : null
    if (id) worktrees.set(id, { home, botHome: w.botHome === true, botId: typeof w.botOwner?.botId === 'string' ? w.botOwner.botId : null, repo: clip(w.repo, 80), origin: CHAT_ID_RE.test(w.botOwner?.originChatSessionId ?? '') ? w.botOwner.originChatSessionId : null })
    for (const a of Array.isArray(w.agents) ? w.agents : []) {
      if (!a || !CHAT_ID_RE.test(a.orcaSessionId ?? '')) continue
      sessions.set(a.orcaSessionId, { parent: sessionOfPane(a.parentPaneKey), worktreeId: id, task: Boolean(a.taskTitle), since: time(a.stateStartedAt) })
    }
  }
  return { worktrees, sessions }
}

/** A bot's own folder, or a workspace Orca ties to a bot, whether or not that bot can be named. */
export const isBotPlace = (ws) => Boolean(ws && (ws.botHome || ws.home || ws.botId))

/**
 * Which bot a worker or session belongs to. Every signal is collected: the bot's own work list, the
 * chain of chats that started the session, and the bot that owns its workspace. `hidden` wins over
 * any other signal. `bot` is the first one found; `none` means a chat of yours with no bot started
 * it; `unknown` means Orca gave nothing to go by.
 */
export function createOwnership({ bots, hiddenBots, chatOwner, workOwner, tree }) {
  const hidden = new Set(hiddenBots)
  const byId = new Map(bots.map((b) => [b.id, b.name]))
  const byName = new Set(byId.values())
  function chain(sessionId) {
    const found = []
    const seen = new Set()
    let at = sessionId
    let top = null
    while (at && !seen.has(at)) {
      seen.add(at)
      if (chatOwner.has(at)) found.push(chatOwner.get(at))
      top = at
      at = tree?.sessions.get(at)?.parent ?? null
    }
    // A chain that ends at a chat Orca still lists, which no bot and no task owns, is your own chat's.
    const root = top ? tree?.sessions.get(top) : null
    return { found, ownChat: Boolean(root && !root.task && top !== sessionId) }
  }
  return function ownerOf({ dispatchId = null, sessionId = null, worktreeId = null } = {}) {
    const names = []
    const work = dispatchId ? workOwner.get(dispatchId) : null
    if (work) names.push(work)
    const up = sessionId ? chain(sessionId) : { found: [], ownChat: false }
    names.push(...up.found)
    const ws = worktreeId ? tree?.worktrees.get(worktreeId) : null
    if (ws?.botId) names.push(byId.get(ws.botId) ?? null)
    if (ws?.home) names.push(byId.get(ws.home) ?? (byName.has(ws.home) ? ws.home : null))
    if (ws?.origin && chatOwner.has(ws.origin)) names.push(chatOwner.get(ws.origin))
    const hiddenName = names.find((n) => n && hidden.has(n))
    if (hiddenName) return { kind: 'hidden', bot: hiddenName }
    const bot = names.find(Boolean)
    if (bot) return { kind: 'bot', bot }
    // A workspace owned by a bot Orca no longer lists is not proof of anything.
    if (up.ownChat && !isBotPlace(ws)) return { kind: 'none', bot: null }
    return { kind: 'unknown', bot: null }
  }
}

/**
 * The one place that says what a row of unknown bot may do. A hidden bot's row never shows. An
 * unknown one could be a hidden bot's, so while any bot is private or paused (or could not be read)
 * it is left out and counted; otherwise it shows under No known bot.
 */
export function admit(owner, strict) {
  if (owner.kind === 'hidden') return { show: false, counted: false, bot: null }
  if (owner.kind === 'unknown' && strict) return { show: false, counted: true, bot: null }
  return { show: true, counted: false, bot: owner.bot }
}

/** The project a title or a workspace names, in the board's one spelling. */
export function projectNamer(configured = {}, orcaProjects = null) {
  const lookup = nameLookup(configured, orcaProjects?.projects.map((p) => p.name))
  const byId = new Map(orcaProjects?.projects.map((p) => [p.id, lookup.get(p.name.trim().toLowerCase())]))
  return {
    fromTitle: (title) => (title ? readTitle(title, lookup).project : null),
    // The title without its [Project] tag, which the card shows on its own line.
    plainTitle: (title) => (title ? readTitle(title, lookup).name : title),
    // The version tag `plainTitle` leaves off, as a row's own field.
    versionOf: (title) => {
      const version = title ? readTitle(title, lookup).version : null
      return version ? { version } : {}
    },
    fromRepoName: (name) => (name ? lookup.get(name.trim().toLowerCase()) ?? name : null),
    fromWorktree: (id) => {
      const at = typeof id === 'string' ? id.indexOf('::') : -1
      return at > 0 ? byId.get(orcaProjects?.byRepo.get(id.slice(0, at))) ?? null : null
    }
  }
}

/** Dispatch id -> the project of the first item linking it whose bot id is in `visible`. Items of other
 *  bots are not looked at, so none of their names or spellings reaches a row. */
export function linkedProjects(links, visible, names) {
  const spelled = new Map()
  const out = new Map()
  for (const { botId, tag, refs } of links) {
    if (!botId || !visible.has(botId)) continue
    const project = names.fromTitle(`[${tag}]`)
    const key = project.toLowerCase()
    if (!spelled.has(key)) spelled.set(key, project)
    for (const ref of refs) if (isDispatchRef(ref) && !out.has(ref)) out.set(ref, spelled.get(key))
  }
  return out
}

const personState = (s) => s === 'blocked' || s === 'waiting'
/** Working, with no word for QUIET_MS. A main agent that is done and waits on its own background work
 *  is not quiet. */
export const quietSince = (a, now) => (a && a.state === 'working' && a.mainState !== 'done' && a.updatedAt && now - a.updatedAt >= QUIET_MS ? a.updatedAt : null)

/**
 * The running chats, and a tally of the idle ones per bot, project and provider. Terminal agents are
 * left to the worker rows. A session a task or another chat started is a worker, not a chat.
 */
export function buildChats({ agents, chatsByBot, tree, ownerOf, strict, skippedBots = 0, hiddenBots, names, itemProjects = new Map(), workerSessions = new Set(), unreadWorkerPlaces = new Set(), now }) {
  const hidden = new Set(hiddenBots)
  const chats = new Map() // id -> { bot, chat }
  for (const [bot, list] of chatsByBot) for (const chat of list) chats.set(chat.id, { bot, chat })
  const running = []
  const tallies = new Map()
  // Which chats those counts are, for Close all. A chat with no bot has a null one.
  const idleChats = []
  const tally = (id, bot, project, provider) => {
    const k = JSON.stringify([bot, project, provider])
    let t = tallies.get(k)
    if (!t) tallies.set(k, (t = { bot, project, provider, count: 0, closable: 0 }))
    t.count += 1
    // Orca never closes a Home Chat, and a close is asked bot by bot, by a name that is safe to pass
    // as an argument. Any other idle chat stays in the count, out of Close all.
    if (chats.get(id)?.chat.home) return
    idleChats.push({ id, bot, project, provider })
    if (bot && !bot.startsWith('-')) t.closable += 1
  }
  const listed = new Set()
  // Running chats left off because nothing ties them to a bot: only counted.
  const omitted = { running: 0, waiting: 0 }
  // `doubtful`: it may not be the bot's whose folder it is in, so it is counted all the same.
  const leaveOut = (a, doubtful = false) => {
    if (a.state !== 'working' && !personState(a.state)) return
    const { kind } = ownerOf({ sessionId: a.id, worktreeId: a.worktreeId })
    if (kind === 'hidden' || (kind === 'bot' && !doubtful)) return
    omitted.running += 1
    if (personState(a.state)) omitted.waiting += 1
  }
  for (const a of agents) {
    if (a.kind !== 'chat') continue
    const mine = chats.get(a.id)
    let bot = mine?.bot ?? null
    let unlisted = false
    if (!mine) {
      const s = tree?.sessions.get(a.id)
      // A task's session, or a worker's, shows as a worker.
      if (s?.task || workerSessions.has(a.id)) continue
      // A session another chat started is not listed as a chat. A bot that was not read may own an
      // unlisted one. While a bot is hidden, so may a chat with no session row yet (a helper that began
      // between the two reads), or one beside a worker whose session could not be read.
      const doubtful = strict && Boolean(tree) && !s?.parent && (!s || !tree.worktrees.has(a.worktreeId) || unreadWorkerPlaces.has(a.worktreeId))
      if (!tree || s?.parent || skippedBots > 0 || doubtful) {
        leaveOut(a, doubtful)
        continue
      }
      const owner = ownerOf({ worktreeId: a.worktreeId })
      if (owner.kind === 'hidden') continue
      const ws = tree.worktrees.get(a.worktreeId)
      // A bot's folder or workspace whose bot cannot be named could be a hidden bot's.
      if (owner.kind === 'unknown' && strict && isBotPlace(ws)) {
        leaveOut(a)
        continue
      }
      if (owner.kind === 'bot') {
        // In the bot's own folder a chat it does not list is still its chat, shown while it runs.
        // In a workspace the bot made, it is a worker's session.
        if (!ws?.botHome || (a.state !== 'working' && !personState(a.state))) continue
        bot = owner.bot
        unlisted = true
      }
    } else if (hidden.has(bot) || mine.chat.closed) continue
    listed.add(a.id)
    const title = mine?.chat.title ?? a.title ?? 'Chat'
    const project = names.fromTitle(title) ?? itemProjects.get(a.id) ?? names.fromWorktree(a.worktreeId) ?? names.fromRepoName(a.repo)
    if (a.state !== 'working' && !personState(a.state)) {
      tally(a.id, bot, project, a.agent)
      continue
    }
    const quiet = quietSince(a, now)
    running.push({
      id: a.id,
      worktreeId: a.worktreeId,
      title: names.plainTitle(title),
      ...names.versionOf(title),
      bot,
      // `bot chats open` only knows the chats a bot lists.
      ...(unlisted ? { unlisted } : {}),
      project,
      agent: a.agent,
      state: personState(a.state) ? 'waiting' : 'working',
      since: tree?.sessions.get(a.id)?.since ?? null,
      quietSince: quiet
    })
  }
  // An open chat Orca lists no agent for is idle too.
  for (const [id, { bot, chat }] of chats) if (!listed.has(id) && !chat.closed && !hidden.has(bot)) tally(id, bot, names.fromTitle(chat.title) ?? itemProjects.get(id) ?? null, null)
  running.sort((x, y) => (x.state === 'waiting' ? 0 : 1) - (y.state === 'waiting' ? 0 : 1) || (x.since ?? now) - (y.since ?? now))
  return { running, idle: [...tallies.values()], idleChats, omitted }
}
