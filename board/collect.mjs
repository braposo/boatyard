// The Janitor's collector, the pure half: who a chat belongs to, how long each bot worked, what is
// stuck, and the small summary. No files, no CLI, no text from a chat. Every value here is a number,
// an id, a name, a status or a time. A source that could not be read is null, never zero.
import { median } from './botstats.mjs'
import { checkup } from './checkup.mjs'
import { skillLines } from './skillloads.mjs'

export const DAY_MS = 86400000
const HOUR_MS = 3600000
export const MAX_WINDOW_DAYS = 30
export const HEAVY_TOKENS = 20e6
export const HEAVY_CONTEXT = 200000
/** An average over fewer requests than this says little, so it never makes a chat heavy. */
export const HEAVY_MIN_REQUESTS = 20
/** With fewer finished turns than this in either period, a change is chance as often as not. */
export const TREND_MIN_TURNS = 10
const TREND_SHARE = 0.25
const TREND_SECONDS = 10
export const LIMIT_PERCENT = 90
export const MEMORY_BYTES = 4096
export const MAX_JSON = 16 * 1024
export const MAX_STUCK = 20
export const MAX_HEAVY = 20

export const stop = (message) => Object.assign(new Error(message), { code: 'stop', message })

// ---- the window ----
export const localMidnight = (now) => new Date(new Date(now).setHours(0, 0, 0, 0)).getTime()

function parseTime(text, now) {
  if (text === 'now') return now
  if (text === 'today') return localMidnight(now)
  const ago = /^(\d{1,4})([hd])$/.exec(text)
  if (ago) return now - Number(ago[1]) * (ago[2] === 'h' ? HOUR_MS : DAY_MS)
  // A date alone is that day's local midnight; JavaScript would read it as UTC.
  if (/^\d{4}-\d{2}-\d{2}(T[\d:.]+(Z|[+-]\d{2}:\d{2})?)?$/.test(text)) return Date.parse(text.includes('T') ? text : `${text}T00:00`)
  return NaN
}

export function parseArgs(argv, now) {
  const out = { since: '24h', until: 'now', bot: null, self: null, json: false }
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i]
    if (a === '--json') out.json = true
    else if (['--since', '--until', '--bot', '--self'].includes(a) && argv[i + 1] !== undefined) out[a.slice(2)] = argv[(i += 1)]
    else throw stop('Use: --since <24h|7d|today|date> --until <now|date> --bot <name> --self <your bot name> --json')
  }
  const since = parseTime(out.since, now)
  const until = parseTime(out.until, now)
  if (!Number.isFinite(since) || !Number.isFinite(until)) throw stop('A time must look like 24h, 7d, today, 2026-01-31 or 2026-01-31T07:00.')
  if (since >= until || until > now) throw stop('The period must start before it ends, and end no later than now.')
  if (since < now - MAX_WINDOW_DAYS * DAY_MS) throw stop(`The period can start at most ${MAX_WINDOW_DAYS} days ago: Claude deletes its older logs.`)
  return { since, until, bot: out.bot, self: out.self, json: out.json }
}

// ---- bots ----
const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.trim().toLowerCase() === b.trim().toLowerCase()

/** Splits bots into kept and private. `folders`: { slug, id, name } per bot folder, id null when its
 *  file could not be read. `listed`: Orca's own list. Every private name must be found, with its
 *  folder: otherwise its work could not be recognised, so nothing is collected at all. */
export function splitBots(folders, listed, privateNames) {
  if (!Array.isArray(privateNames) || !privateNames.every((n) => typeof n === 'string' && n.trim())) throw stop('The private bots in your Boatyard settings are not a list of names. Nothing was collected.')
  const privateIds = new Set()
  const privateSlugs = new Set()
  for (const n of privateNames) {
    const ids = [...folders, ...listed].filter((b) => same(b.name, n) || same(b.slug, n) || b.id === n).map((b) => b.id).filter(Boolean)
    const slugs = folders.filter((f) => same(f.slug, n) || ids.includes(f.id)).map((f) => f.slug)
    // Said without the name, so it stays out of any log.
    if (!ids.length || !slugs.length) throw stop('A private bot in your Boatyard settings does not match any bot, so its work could not be left out. Nothing was collected.')
    for (const id of ids) privateIds.add(id)
    for (const s of slugs) privateSlugs.add(s)
  }
  const kept = new Map()
  for (const f of folders) if (f.id && !privateIds.has(f.id) && !privateSlugs.has(f.slug)) kept.set(f.id, { id: f.id, name: f.name, listed: false })
  for (const b of listed) if (!privateIds.has(b.id)) kept.set(b.id, { id: b.id, name: b.name, listed: true })
  const bySlug = new Map(folders.map((f) => [f.slug.toLowerCase(), privateSlugs.has(f.slug) || privateIds.has(f.id) ? PRIVATE : f.id ?? UNKNOWN]))
  return { kept, privateIds, bySlug }
}

// ---- whose chat is it ----
export const PRIVATE = '(private)'
export const UNKNOWN = '(unknown)'
export const OUTSIDE = '(outside)'

/** Where each chat belongs: a bot id, OUTSIDE (no bot), PRIVATE, or UNKNOWN when Orca's records do
 *  not say. PRIVATE and UNKNOWN chats are never read. A worker belongs to the bot that started it,
 *  through any number of steps, and one private step anywhere makes it private.
 *  chats: { id, workspace, kind, slug } where slug is the bot folder it was launched in, '' for a
 *  folder that is no bot's, or null when not recorded. privateCwd: chats that have worked in a
 *  private bot's folder. dispatches: { creator, assignee, botId }, oldest first.
 *  itemChats: { chat, botId }. */
export function placeChats({ chats, bySlug, kept, privateIds, dispatches, itemChats, privateCwd }) {
  const ownerOf = (slug) => (slug === '' ? OUTSIDE : bySlug.get(slug.toLowerCase()) ?? UNKNOWN)
  // A bot's chats share one home workspace, and only some of them record the folder.
  const homes = new Map()
  for (const c of chats) {
    if (c.kind !== 'folder' || c.slug === null || !c.workspace) continue
    const owner = ownerOf(c.slug)
    const had = homes.get(c.workspace)
    homes.set(c.workspace, had === undefined || had === owner ? owner : had === PRIVATE || owner === PRIVATE ? PRIVATE : UNKNOWN)
  }
  // A record that names a bot: it counts only when that bot is known here.
  const named = (botId) => (privateIds.has(botId) ? PRIVATE : kept.has(botId) ? botId : UNKNOWN)
  const itemOwner = new Map()
  for (const { chat, botId } of itemChats) {
    const owner = named(botId)
    const had = itemOwner.get(chat)
    itemOwner.set(chat, had === undefined || had === owner ? owner : had === PRIVATE || owner === PRIVATE ? PRIVATE : UNKNOWN)
  }
  const isPrivate = new Set(privateCwd)
  const starts = new Map()
  for (const d of dispatches) {
    if (!starts.has(d.assignee)) starts.set(d.assignee, [])
    starts.get(d.assignee).push(d)
    if (privateIds.has(d.botId)) isPrivate.add(d.assignee)
  }
  const direct = new Map()
  for (const c of chats) direct.set(c.id, c.kind === 'folder' ? homes.get(c.workspace) ?? UNKNOWN : c.kind === 'git-worktree' ? null : UNKNOWN)

  const memo = new Map()
  const place = (id, path) => {
    if (memo.has(id)) return memo.get(id)
    if (path.has(id)) return UNKNOWN
    const next = new Set(path).add(id)
    // A chat in a project, or one deleted since, is known by the bot whose item it holds.
    const own = direct.get(id) ?? itemOwner.get(id) ?? (direct.has(id) ? null : UNKNOWN)
    const above = (starts.get(id) ?? []).map((d) => {
      const from = d.creator ? place(d.creator, next) : UNKNOWN
      return from === UNKNOWN && d.botId ? named(d.botId) : from
    })
    let out
    if (isPrivate.has(id) || own === PRIVATE || above.includes(PRIVATE)) out = PRIVATE
    else if (own) out = own
    else if (above.includes(UNKNOWN)) out = UNKNOWN
    else out = above.at(-1) ?? OUTSIDE // the latest start, for a worker used twice
    if (path.size === 0) memo.set(id, out)
    return out
  }
  return new Map(chats.map((c) => [c.id, place(c.id, new Set())]))
}

/** The bot folder a Claude log folder stands for: its slug, '' for none, or null for a bot folder
 *  that no longer exists. Claude names a log folder after the working folder, with every other
 *  character turned into "-", so the longest known bot name wins. */
export const encodePath = (p) => p.replace(/[^A-Za-z0-9]/g, '-').toLowerCase()
export function slugOfLogDir(dir, botsRoot, slugs) {
  const base = encodePath(botsRoot) + '-'
  const name = dir.toLowerCase()
  if (!name.startsWith(base)) return ''
  const rest = name.slice(base.length)
  const hits = slugs.filter((s) => rest === encodePath(s) || rest.startsWith(encodePath(s) + '-')).sort((a, b) => b.length - a.length)
  return hits[0] ?? null
}

/** Which log files may be opened, decided from names alone. files: { path, dir, chat } with `chat`
 *  the Claude session id in the file name. handles: Claude session id -> [Orca chat ids]. */
export function chooseLogs({ files, handles, places, bySlug, botsRoot }) {
  const slugs = [...bySlug.keys()]
  const placeOf = (f) => {
    const slug = slugOfLogDir(f.dir, botsRoot, slugs)
    const folder = slug === '' ? OUTSIDE : slug === null ? UNKNOWN : bySlug.get(slug)
    const known = (handles.get(f.chat) ?? []).map((id) => places.get(id) ?? UNKNOWN)
    if (folder === PRIVATE || known.includes(PRIVATE)) return PRIVATE
    if (!known.length) return folder
    const sure = known.filter((p) => p !== UNKNOWN)
    // A chat Orca cannot place is still known by the bot folder its log sits in.
    return sure.at(-1) ?? (folder === OUTSIDE ? UNKNOWN : folder)
  }
  const rated = files.map((f) => ({ ...f, owner: placeOf(f), recorded: handles.has(f.chat) }))
  // A log Orca has no record of could belong to a private bot's work if one ran in the same folder.
  const shared = new Set(rated.filter((f) => f.owner === PRIVATE).map((f) => f.dir))
  for (const f of rated) if (f.owner === OUTSIDE && !f.recorded && shared.has(f.dir)) f.owner = UNKNOWN
  return { open: rated.filter((f) => f.owner !== PRIVATE && f.owner !== UNKNOWN), unplaced: rated.filter((f) => f.owner === UNKNOWN) }
}

// ---- time and tokens ----
/** Total time covered by spans, counting an overlap once. */
export function union(spans) {
  let total = 0
  let end = -Infinity
  for (const [a, b] of [...spans].sort((x, y) => x[0] - y[0])) {
    if (b > end) (total += b - Math.max(a, end)), (end = b)
  }
  return total
}

const seconds = (ms) => Math.round(ms / 1000)

/** How long turns took, for turns that ended in the period, against the period of the same length
 *  before it. turns: { chat, start, end, finished, waits } where a wait is an approval or a question
 *  put to the owner, [asked, answered], answered null when Orca does not say. Waits are taken out.
 *  Only turns that finished their work count: a failed or stopped one is short or long for other
 *  reasons. Commands and tools stay in, because Orca does not time them all.
 *  `reachesBack` is false when Orca's records start after the earlier period does. */
export function turnTimes(turns, { since, until }, reachesBack) {
  const before = since - (until - since)
  const times = { now: [], earlier: [] }
  let skipped = 0
  for (const t of turns) {
    const current = t.end >= since && t.end < until
    if (!current && !(t.end >= before && t.end < since)) continue
    // An unanswered one belongs only to the turn it was asked in, never to the chat's later turns.
    const waits = t.waits.filter(([asked, answered]) => asked < t.end && (answered === null ? asked >= t.start : answered > t.start))
    if (!t.finished || waits.some(([, answered]) => answered === null)) {
      if (current) skipped += 1
      continue
    }
    const waited = union(waits.map(([a, b]) => [Math.max(a, t.start), Math.min(b, t.end)]))
    times[current ? 'now' : 'earlier'].push({ chat: t.chat, ms: t.end - t.start - waited })
  }
  const { now, earlier } = times
  if (!now.length) return { turns: 0, skipped }
  const slowest = now.reduce((a, b) => (b.ms > a.ms ? b : a))
  const typical = median(now.map((t) => t.ms))
  const was = reachesBack && earlier.length ? median(earlier.map((t) => t.ms)) : null
  const enough = was !== null && now.length >= TREND_MIN_TURNS && earlier.length >= TREND_MIN_TURNS
  const change = typical - was
  const moved = Math.abs(change) >= Math.max(was * TREND_SHARE, TREND_SECONDS * 1000)
  return {
    turns: now.length,
    skipped,
    typicalSeconds: seconds(typical),
    slowestSeconds: seconds(slowest.ms),
    slowestChat: slowest.chat,
    earlierTurns: reachesBack ? earlier.length : null,
    earlierTypicalSeconds: was === null ? null : seconds(was),
    trend: !enough ? null : !moved ? 'same' : change > 0 ? 'longer' : 'shorter'
  }
}

/** One usage row from a Claude log line, or null. Only numbers, ids, the time and the folder are taken. */
export function usageRow(line) {
  if (!line.includes('"assistant"')) return null
  let e
  try {
    e = JSON.parse(line)
  } catch {
    return null // the last line of a log still being written
  }
  const u = e?.type === 'assistant' ? e.message?.usage : null
  if (!u || typeof u !== 'object') return null
  const n = (k) => (Number.isFinite(u[k]) && u[k] >= 0 ? u[k] : 0)
  const context = n('input_tokens') + n('cache_creation_input_tokens') + n('cache_read_input_tokens')
  const tokens = context + n('output_tokens')
  const at = Date.parse(e.timestamp)
  if (!tokens || !Number.isFinite(at) || typeof e.message.id !== 'string') return null
  return { key: `${e.message.id} ${e.requestId ?? ''}`, at, tokens, context, cwd: typeof e.cwd === 'string' ? e.cwd : '' }
}

/** Claude writes one answer on several lines, and copies them into a resumed chat's log. Each answer
 *  counts once, at its largest, for the chat that had it first. */
export function addUsage(byKey, row, chat, owner) {
  const had = byKey.get(row.key)
  if (!had) byKey.set(row.key, { at: row.at, tokens: row.tokens, context: row.context, chat, owner })
  else if (row.tokens > had.tokens) Object.assign(had, { tokens: row.tokens, context: row.context })
}

function chatTokens(rows, until) {
  const chats = new Map()
  for (const r of rows) {
    if (!chats.has(r.chat)) chats.set(r.chat, { chat: r.chat, owner: r.owner, tokens: 0, requests: 0, context: 0, days: new Map() })
    const c = chats.get(r.chat)
    c.tokens += r.tokens
    c.requests += 1
    c.context += r.context
    const day = Math.floor((until - r.at) / DAY_MS)
    c.days.set(day, (c.days.get(day) ?? 0) + r.tokens)
  }
  return [...chats.values()].map(({ days, context, ...c }) => ({ ...c, averageContext: Math.round(context / c.requests), busiestDay: Math.max(...days.values()) }))
}

// ---- items ----
const STATUS = { working: 'in_progress', in_progress: 'in_progress', planned: 'planned', waiting: 'waiting', needs_you: 'needs_you' }
const CLOSED = new Set(['done', 'canceled'])

/** What is stuck, by the plan's rules. Waiting and Needs you use Boatyard's own overdue rule. */
export function stuckItems(items, health, now) {
  const overdue = new Set(health.flatMap((h) => h.stale))
  return items
    .filter((i) => !(i.snoozedUntil > now))
    .filter((i) => overdue.has(i) || (i.status === 'in_progress' && !i.workerRunning && i.lastActivityAt < now - DAY_MS) || (i.status === 'planned' && i.lastActivityAt < now - 7 * DAY_MS))
    .map((i) => ({ bot: i.bot, number: i.number, status: i.status, days: Math.floor((now - (overdue.has(i) ? i.waitingSince : i.lastActivityAt)) / DAY_MS) }))
    .sort((a, b) => b.days - a.days)
}

// ---- the summary ----
const minutes = (ms) => Math.round(ms / 60000)
const tally = (list, key) => list.reduce((m, x) => m.set(x[key], (m.get(x[key]) ?? 0) + 1), new Map())

/** Items that are not closed, in the shape the stuck rules read. */
export const openItems = (items, now) => items.filter((i) => !CLOSED.has(i.status)).map((i) => ({ ...i, bot: i.botId, status: STATUS[i.status] ?? 'other', waitingSince: i.snoozedUntil > now ? null : i.waitingSince, failedAt: [] }))

/** Everything the reader found -> the summary. Any part of `data` may be null: not measured. */
export function summarise({ window, now, bots, data, missing = [] }) {
  const { since, until } = window
  const inside = (t) => Number.isFinite(t) && t >= since && t < until
  const { items, events, turns, usage, workers, automations, responses } = data
  const chats = usage ? chatTokens(usage.rows, until) : null
  const total = chats ? chats.reduce((n, c) => n + c.tokens, 0) : null

  const open = openItems(items ?? [], now)
  const moved = (events ?? []).filter((e) => inside(e.at) && e.to !== e.from)
  const doneItems = new Map(moved.filter((e) => e.to === 'done').map((e) => [e.uid, { bot: e.botId, status: 'done' }]))
  const health = checkup(open, [...bots.keys()], now, [...doneItems.values()])
  const opened = tally((events ?? []).filter((e) => e.kind === 'made' && inside(e.at)), 'botId')
  const cancelled = tally(moved.filter((e) => e.kind === 'status' && e.to === 'canceled'), 'botId')
  const asked = tally(moved.filter((e) => e.to === 'needs_you'), 'botId')

  const spans = new Map()
  for (const t of turns?.rows ?? []) {
    const a = Math.max(t.start, since)
    const b = Math.min(t.end ?? until, until)
    if (b <= a) continue
    if (!spans.has(t.owner)) spans.set(t.owner, [])
    spans.get(t.owner).push([a, b])
  }

  const timesOf = (id, worker) => (responses ? turnTimes(responses.turns.filter((t) => t.owner === id && t.worker === worker), window, responses.oldest <= since - (until - since)) : null)
  const row = (id) => {
    const h = health.find((x) => x.bot === id)
    const mine = (chats ?? []).filter((c) => c.owner === id)
    const requests = mine.reduce((n, c) => n + c.requests, 0)
    const tokens = mine.reduce((n, c) => n + c.tokens, 0)
    const jobs = (workers ?? []).filter((w) => w.owner === id && inside(w.at))
    const runs = automations?.get(id)
    const own = spans.get(id) ?? []
    const isBot = id !== OUTSIDE
    return {
      bot: isBot ? bots.get(id).name : 'Not tied to a bot',
      ...(isBot && !bots.get(id).listed ? { removed: true } : {}),
      ...(isBot
        ? {
            done: items ? h.done : null,
            opened: items ? opened.get(id) ?? 0 : null,
            cancelled: items ? cancelled.get(id) ?? 0 : null,
            neededYou: items ? asked.get(id) ?? 0 : null,
            needsYouNow: items ? h.needsYou : null,
            openNow: items ? h.open : null
          }
        : {}),
      workingMinutes: turns ? minutes(union(own)) : null,
      agentMinutes: turns ? minutes(own.reduce((n, [a, b]) => n + b - a, 0)) : null,
      turns: turns ? own.length : null,
      ownTurnTimes: timesOf(id, false),
      workerTurnTimes: timesOf(id, true),
      claudeTokens: usage ? tokens : null,
      sharePercent: usage && total ? Math.round((1000 * tokens) / total) / 10 : null,
      averageContext: requests ? Math.round(mine.reduce((n, c) => n + c.averageContext * c.requests, 0) / requests) : null,
      workers: workers ? jobs.length : null,
      workersFailed: workers ? jobs.filter((w) => w.state === 'failed').length : null,
      workersStopped: workers ? jobs.filter((w) => w.state === 'stopped').length : null,
      ...(isBot ? { automationRuns: automations ? runs?.runs ?? 0 : null, automationsFailed: automations ? runs?.failed ?? 0 : null } : {})
    }
  }
  const busy = (r) => ['done', 'opened', 'cancelled', 'neededYou', 'turns', 'claudeTokens', 'workers', 'automationRuns'].some((k) => r[k])
  const ids = [...bots.keys()].filter((id) => !window.botId || id === window.botId)
  const rows = ids.map((id) => [id, row(id)])
  const active = rows.filter(([id, r]) => window.botId || busy(r) || (r.openNow && bots.get(id).listed)).map(([, r]) => r)
  active.sort((a, b) => (b.claudeTokens ?? 0) - (a.claudeTokens ?? 0) || a.bot.localeCompare(b.bot))
  // Idle is a claim about every source, so it is made only when each one was read.
  const complete = items && turns && usage && workers && automations
  const idle = complete ? rows.filter(([id, r]) => bots.get(id).listed && !busy(r)).map(([, r]) => r.bot) : null
  // The short report's table: every bot there is, the idle ones too, and a removed one only if it did something.
  const overview = window.botId
    ? null
    : rows
        .filter(([id, r]) => bots.get(id).listed || busy(r))
        .map(([, r]) => ({ bot: r.bot, done: r.done, waiting: r.needsYouNow, tokens: r.claudeTokens, sharePercent: r.sharePercent }))
        .sort((a, b) => (b.tokens ?? 0) - (a.tokens ?? 0) || a.bot.localeCompare(b.bot))
  if (!window.botId) active.push(row(OUTSIDE))

  const visible = (id) => !window.botId || id === window.botId
  const nameOf = (id) => bots.get(id)?.name ?? null
  const stuck = items ? stuckItems(open, health, now).filter((s) => visible(s.bot) && s.bot !== window.selfId).map((s) => ({ ...s, bot: nameOf(s.bot) })) : null
  const heavy = chats
    ? chats
        .filter((c) => visible(c.owner) && (c.busiestDay > HEAVY_TOKENS || (c.requests >= HEAVY_MIN_REQUESTS && c.averageContext > HEAVY_CONTEXT)))
        .sort((a, b) => b.busiestDay - a.busiestDay || b.averageContext - a.averageContext || a.chat.localeCompare(b.chat))
        .map((c) => ({ chat: c.chat, bot: nameOf(c.owner), tokens: c.tokens, busiestDay: c.busiestDay, requests: c.requests, averageContext: c.averageContext }))
    : null
  const notMeasured = [...missing, 'Codex and Antigravity tokens', 'Codex skill loads', 'retired models', 'overlapping bots', 'quality of the work']
  if (responses && responses.oldest > since - (until - since)) notMeasured.push('change in turn times (Orca has no turns from the start of the period before)')
  const noLog = (usage?.withoutLog ?? []).filter((owner) => !window.botId || owner === window.botId).length
  if (noLog) notMeasured.push(`tokens of ${count(noLog, 'Claude chat')} with no log`)
  const all = [...spans.values()].flat()
  return {
    version: 1,
    since: new Date(since).toISOString(),
    until: new Date(until).toISOString(),
    ...(window.botId ? { bot: nameOf(window.botId) } : {}),
    ...(window.botId
      ? {}
      : {
          totals: {
            done: items ? doneItems.size : null,
            opened: items ? [...opened.values()].reduce((a, b) => a + b, 0) : null,
            claudeTokens: total,
            automationsFailed: automations ? [...bots.keys()].reduce((n, id) => n + (automations.get(id)?.failed ?? 0), 0) : null,
            workingMinutes: turns ? minutes(union(all)) : null
          }
        }),
    bots: active,
    ...(overview ? { overview } : {}),
    idle: window.botId ? null : idle,
    health: {
      limits: data.limits ? data.limits.filter((l) => l.weekly).map((l) => ({ provider: l.provider, weeklyPercent: l.weekly.usedPercent, resetsAt: l.weekly.resetsAt ? new Date(l.weekly.resetsAt).toISOString() : null })) : null,
      stuck: stuck?.slice(0, MAX_STUCK) ?? null,
      stuckTotal: stuck?.length ?? null,
      heavyChats: heavy?.slice(0, MAX_HEAVY) ?? null,
      heavyTotal: heavy?.length ?? null,
      largeMemory: data.memory ? data.memory.filter((m) => m.bytes > MEMORY_BYTES && visible(m.botId)).map((m) => ({ bot: nameOf(m.botId), bytes: m.bytes })) : null,
      workspacesToClean: window.botId ? null : data.workspacesToClean ?? null
    },
    leftOut: { chats: turns?.unplaced ?? null, logs: usage?.unplaced ?? null },
    runningTurns: turns ? turns.rows.filter((t) => t.end === null && visible(t.owner)).length : null,
    notMeasured
  }
}

/** The summary as text no longer than `max`. Long lists shrink first; their totals stay. */
export function toJson(summary, max = MAX_JSON) {
  const s = structuredClone(summary)
  let text = JSON.stringify(s)
  while (Buffer.byteLength(text) > max) {
    const longest = [s.health.stuck, s.health.heavyChats, s.idle, s.health.largeMemory, s.skills?.often, s.skills?.unused, s.skills?.bots, s.skills?.antigravity, s.bots].filter((l) => l?.length).sort((a, b) => JSON.stringify(b).length - JSON.stringify(a).length)[0]
    if (!longest) throw stop('The summary is too large to print.')
    longest.pop()
    s.shortened = true
    text = JSON.stringify(s)
  }
  return text
}

const NM = 'not measured'
const million = (n) => (n === null ? NM : n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M` : `${Math.round(n / 1000)}k`)
const span = (m) => (m === null ? NM : m >= 60 ? `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m` : `${m}m`)
const count = (n, what) => `${n} ${what}${n === 1 ? '' : 's'}`
const clock = (sec) => (sec >= 3600 ? span(Math.round(sec / 60)) : sec >= 60 ? `${Math.floor(sec / 60)}m ${String(sec % 60).padStart(2, '0')}s` : `${sec}s`)
const pace = (t) => (t === null ? NM : t.turns === 0 ? 'none' : `${clock(t.typicalSeconds)} / ${clock(t.slowestSeconds)}${t.trend === 'longer' || t.trend === 'shorter' ? ` (${t.trend}, was ${clock(t.earlierTypicalSeconds)})` : ''}`)
const val = (v) => (v === null || v === undefined ? NM : String(v))
const listed = (total, rows, show) => {
  if (rows === null) return NM
  if (total === 0) return 'none'
  if (!rows.length) return `${total} (not listed)`
  const omitted = total - rows.length
  return `${total}: ${rows.map(show).join(', ')}${omitted > 0 ? `, and ${omitted} more` : ''}`
}

/** The short readable form, from the same capped summary the machine form prints. */
export function toText(s) {
  const when = (iso) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
  const lines = [`${s.bot ? `${s.bot}, ` : ''}${when(s.since)} to ${when(s.until)}`]
  if (s.totals) lines.push(`${val(s.totals.done)} items done, ${val(s.totals.opened)} opened, ${million(s.totals.claudeTokens)} Claude tokens, something running for ${span(s.totals.workingMinutes)}, ${s.totals.automationsFailed === null ? `failed automation runs ${NM}` : count(s.totals.automationsFailed, 'failed automation run')}`)
  lines.push('', '| Bot | Done | Needed you (now) | Working | Turn: typical / slowest | Claude tokens | Notes |', '| --- | --- | --- | --- | --- | --- | --- |')
  for (const b of s.bots) {
    const notes = [
      b.removed ? 'removed bot' : '',
      b.workers ? `${count(b.workers, 'worker')}${b.workersFailed ? `, ${b.workersFailed} failed` : ''}${b.workersStopped ? `, ${b.workersStopped} stopped` : ''}` : '',
      b.workerTurnTimes?.turns ? `worker turns ${pace(b.workerTurnTimes)}` : '',
      b.agentMinutes > b.workingMinutes * 1.5 && b.agentMinutes - b.workingMinutes > 30 ? `${span(b.agentMinutes)} agent time` : '',
      b.averageContext > HEAVY_CONTEXT ? `${Math.round(b.averageContext / 1000)}k average context` : '',
      b.automationsFailed ? `${count(b.automationsFailed, 'automation run')} failed` : ''
    ].filter(Boolean)
    const items = 'done' in b ? [val(b.done), b.neededYou === null ? NM : `${b.neededYou} (${b.needsYouNow})`] : ['', '']
    lines.push(`| ${b.bot} | ${items.join(' | ')} | ${span(b.workingMinutes)} | ${pace(b.ownTurnTimes)} | ${million(b.claudeTokens)}${b.sharePercent === null ? '' : `, ${b.sharePercent}%`} | ${notes.join('; ')} |`)
  }
  const h = s.health
  lines.push('')
  if (s.idle?.length) lines.push(`Idle: ${s.idle.join(', ')}`)
  lines.push(`Weekly limits: ${h.limits === null ? NM : h.limits.map((l) => `${l.provider} ${Math.round(l.weeklyPercent)}%${Math.round(l.weeklyPercent) >= 100 ? ' (full)' : l.weeklyPercent >= LIMIT_PERCENT ? ' (high)' : ''}`).join(', ') || 'none reported'}`)
  lines.push(`Stuck items: ${listed(h.stuckTotal, h.stuck, (i) => `${i.bot} #${i.number} (${i.status.replace('_', ' ')}, ${i.days}d)`)}`)
  lines.push(`Heavy chats: ${listed(h.heavyTotal, h.heavyChats, (c) => `${c.bot ?? 'no bot'} ${c.home ? 'Home Chat ' : ''}${c.chat.slice(0, 8)} (${million(c.busiestDay)} in a day, ${Math.round(c.averageContext / 1000)}k average context)`)}`)
  if (h.largeMemory?.length) lines.push(`Large MEMORY.md: ${h.largeMemory.map((m) => `${m.bot} ${m.bytes} bytes`).join(', ')}`)
  if (h.workspacesToClean) lines.push(`Workspaces ready to clean up: ${h.workspacesToClean}`)
  if (s.leftOut.chats || s.leftOut.logs) lines.push(`Left out because Orca does not say whose they are: ${val(s.leftOut.chats)} chats, ${val(s.leftOut.logs)} logs`)
  if (s.runningTurns) lines.push(`${count(s.runningTurns, 'turn')} still running, counted up to the end of the period.`)
  if (s.skills !== undefined) lines.push(...skillLines(s.skills))
  lines.push(`Not measured: ${s.notMeasured.join('; ')}`)
  if (s.shortened) lines.push('Some lists were shortened.')
  if (s.overview) {
    lines.push('', 'Overview for the short report:', '', '| Bot | Done | Waiting on you | Tokens |', '| --- | --- | --- | --- |')
    // Claude's only for now: other models' tokens join this column once they can be measured.
    const tokens = (o) => (o.tokens === null ? NM : `${o.tokens ? million(o.tokens) : 0}${o.sharePercent === null ? '' : `, ${o.sharePercent}%`}`)
    for (const o of s.overview) lines.push(`| ${o.bot} | ${val(o.done)} | ${val(o.waiting)} | ${tokens(o)} |`)
  }
  return lines.join('\n')
}
