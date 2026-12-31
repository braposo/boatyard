// Pure, strict allowlist over the read-only CLI answers. Nothing outside the fields read here
// ever leaves this module. The board read keeps no description, comment, question, note, link title
// or report text: of a report it keeps only that one exists. One item's detail, read on demand, also
// carries bounded text, worker reports included. Chat titles, emails and full paths are never kept.

import { canOpenFile, fileName, isAttachmentPath, splitAttachments } from './attachments.mjs'
import { CHAT_ID_RE } from './controls.mjs'

export const MAX_PAGES = 10
export const MAX_BOTS = 20
export const MAX_WORKERS = 60

const STATUS = {
  needs_you: 'Needs you',
  in_progress: 'In progress',
  waiting: 'Waiting',
  planned: 'Planned'
}
const CLOSED = { done: 'Done', canceled: 'Cancelled', cancelled: 'Cancelled' }
const ORIGIN = { home: 'Home chat', chat: 'Chat' }
const WORKER_STATE = new Set(['working', 'completed', 'failed', 'blocked', 'waiting', 'stopped', 'abandoned'])
const ID_RE = /^[A-Za-z0-9_.:-]{1,80}$/
const DISPATCH_RE = /^[A-Za-z0-9_][A-Za-z0-9_.:-]{0,79}$/
const AGENT_RE = /^[a-z0-9][a-z0-9._-]{0,39}$/
const BOT_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9 ._'-]{0,63}$/
const MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._:/[\]-]{0,79}$/
const WORKSPACE_RE = /^[A-Za-z0-9][A-Za-z0-9 ._()+@-]{0,79}$/
const CURSOR_RE = /^[A-Za-z0-9:._-]{1,64}$/
const PROVIDER_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/

export const isCursor = (v) => typeof v === 'string' && CURSOR_RE.test(v)
export const isItemRef = (v) => typeof v === 'string' && ID_RE.test(v) && !v.startsWith('-')
export const isDispatchRef = (v) => typeof v === 'string' && DISPATCH_RE.test(v)

const str = (v, re) => (typeof v === 'string' && re.test(v) ? v : null)
const fail = (code) => Object.assign(new Error(code), { code })

// Orca marks a worker failed when someone closes its chat. That is a choice, not a failure to warn
// about. An item link carries only this sentence, so any other wording still counts.
const CLOSED_BY_USER = "The worker's chat was closed in Orca"

// A field Orca does not give is null, never a placeholder. The screen shows only real values.
function worker(link) {
  return {
    ref: str(link.ref, ID_RE),
    state: WORKER_STATE.has(link.state) ? link.state : null,
    agent: str(link.agent, AGENT_RE),
    // Filled from `orchestration worker-show` only; never guessed.
    model: null,
    workspace: null
  }
}

export function normalizeItem(raw, botName) {
  if (!raw || typeof raw !== 'object') return null
  const id = str(raw.uid, ID_RE)
  const number = Number.isSafeInteger(raw.number) && raw.number > 0 ? raw.number : null
  if (!id || number === null || typeof raw.title !== 'string') return null
  const status = Object.hasOwn(STATUS, raw.status) ? raw.status : 'unknown'
  const chatKind = raw.chat && typeof raw.chat === 'object' ? raw.chat.kind : undefined
  const links = Array.isArray(raw.links) ? raw.links : []
  // Only a real, explicit signal: Orca stores a question (an ask with options) on a Needs you
  // item when it waits on a decision. Only its presence is read, never its text. Orca has no
  // field that marks an item as "review", so everything else stays unknown. Never inferred.
  const asked = status === 'needs_you' && raw.question !== null && typeof raw.question === 'object'
  const providers = providersOf(links)
  const dispatches = links.filter((l) => l && typeof l === 'object' && l.kind === 'dispatch')
  const failures = dispatches.filter((l) => l.state === 'failed' && l.reason !== CLOSED_BY_USER)
  const retries = retriedBy(links)
  return {
    id,
    number,
    bot: botName,
    // `providers` feeds the card's pill; `chatId` is only for the board read, which removes it.
    ...(providers.length ? { providers } : {}),
    ...(CHAT_ID_RE.test(raw.chat?.id ?? '') ? { chatId: raw.chat.id } : {}),
    title: raw.title, // exact, never trimmed or truncated
    status,
    statusLabel: STATUS[status] ?? 'Unknown status',
    origin: Object.hasOwn(ORIGIN, chatKind) ? ORIGIN[chatKind] : null,
    kind: asked ? 'action' : null,
    // Real times from Orca only, else null. For the Bots checkup; never shown as a guess.
    createdAt: time(raw.createdAt),
    waitingSince: time(raw.wait && typeof raw.wait === 'object' ? raw.wait.at : null) ?? time(raw.lastActivityAt) ?? time(raw.updatedAt),
    failedAt: failures.map((l) => time(l.settledAt)),
    // Another worker on the item may be a retry of a failed one. The board read checks, then removes this.
    ...(failures.length && dispatches.length > 1 ? { retryCheck: { failed: failures.map((l) => [l.ref, l.latest]), refs: dispatches.map((l) => l.ref) } } : {}),
    // Like `chatId`: only for the board read, which removes it.
    ...(retries.length ? { retries } : {}),
    workers: dispatches.map(worker)
  }
}

/** Each provider an item's workers ran on, once: running workers first, then the latest. */
function providersOf(links) {
  const rank = (l) => (RUNNING.has(l.state) ? 1 : 0)
  const sorted = (Array.isArray(links) ? links : []).filter((l) => l && typeof l === 'object' && l.kind === 'dispatch' && str(l.agent, AGENT_RE)).sort((a, b) => rank(b) - rank(a) || (time(b.startedAt) ?? 0) - (time(a.startedAt) ?? 0))
  return [...new Set(sorted.map((l) => l.agent))]
}

/** A finished item: done or cancelled, with Orca's own `closedAt` completion time. A missing or
 *  invalid time gives `closedAt: null` (never guessed); such an item is listed in the Archive. */
export function normalizeFinished(raw, botName) {
  if (!raw || typeof raw !== 'object') return null
  const id = str(raw.uid, ID_RE)
  const number = Number.isSafeInteger(raw.number) && raw.number > 0 ? raw.number : null
  if (!id || number === null || typeof raw.title !== 'string') return null
  const closedAt = Number.isFinite(raw.closedAt) && raw.closedAt > 0 ? raw.closedAt : null
  const outcome = Object.hasOwn(CLOSED, raw.status) ? raw.status : null
  const item = { id, number, bot: botName, title: raw.title, createdAt: time(raw.createdAt), outcome: outcome && CLOSED[outcome], closedAt: outcome ? closedAt : null }
  const providers = providersOf(raw.links)
  if (providers.length) item.providers = providers
  // With no worker, the chat names the provider. Only for the board read, which removes it.
  const worked = Array.isArray(raw.links) && raw.links.some((l) => l && l.kind === 'dispatch')
  if (!worked && CHAT_ID_RE.test(raw.chat?.id ?? '')) item.chatId = raw.chat.id
  // Only to find the item's projects; the board read removes it again.
  const refs = dispatchRefs(raw.links)
  if (refs.length) item.refs = refs
  const retries = retriedBy(raw.links)
  if (retries.length) item.retries = retries
  // A cancelled item is not marked either way.
  if (outcome === 'done') item.proof = (Array.isArray(raw.links) ? raw.links : []).some((l) => l && reportKind(l) === 'report')
  return item
}

const dispatchRefs = (links) => (Array.isArray(links) ? links : []).filter((l) => l && typeof l === 'object' && l.kind === 'dispatch' && isDispatchRef(l.ref)).map((l) => l.ref)

/** The dispatch that retried a linked one. Orca names it on the link instead of linking it too. */
const retriedBy = (links) => (Array.isArray(links) ? links : []).filter((l) => l && typeof l === 'object' && l.kind === 'dispatch' && l.latest !== l.ref && isDispatchRef(l.latest)).map((l) => l.latest)

const filled = (v) => typeof v === 'string' && v.trim() !== ''
const RUNNING = new Set(['working', 'blocked', 'waiting'])
/** What a linked worker left behind, from Orca's own state: only a completed worker's report is
 *  `report`. A failed or unfinished one is named as such, and a worker that ended with nothing is
 *  `silent`. Null for links that are not a finished worker. */
function reportKind(l) {
  if (l.kind !== 'dispatch' || RUNNING.has(l.state)) return null
  const text = l.report && typeof l.report === 'object' && (filled(l.report.subject) || filled(l.report.body))
  if (!text) return 'silent'
  return l.state === 'completed' ? 'report' : l.state === 'failed' ? 'failed' : 'unfinished'
}

/** Counts of open work the CLI itself reports: every status except the closed ones. */
function cliOpenCount(counts) {
  if (!counts || typeof counts !== 'object') return null
  let n = 0
  for (const [k, v] of Object.entries(counts)) {
    if (!Number.isSafeInteger(v) || v < 0) return null
    if (k !== 'done' && k !== 'canceled' && k !== 'cancelled') n += v
  }
  return n
}

/** `orca bot list --json` envelope -> the bots to read. Names that are not safe to pass as one
 *  argument are counted in `skipped`, never passed on. */
export function normalizeBots(page) {
  if (!page || page.ok !== true || !page.result || !Array.isArray(page.result.bots)) throw fail('bad_output')
  const bots = []
  let skipped = 0
  for (const b of page.result.bots) {
    const id = b && typeof b === 'object' ? str(b.id, ID_RE) : null
    const name = b && typeof b === 'object' ? str(b.name, BOT_NAME_RE) : null
    if (!id || !name || bots.some((x) => x.name === name) || bots.length >= MAX_BOTS) skipped += 1
    else {
      const bot = { id, name, paused: b.paused === true }
      // Kept so a private name can match a folder slug, the same way `privateIds` does. Other fields stay off.
      if (typeof b.slug === 'string' && b.slug) bot.slug = b.slug
      bots.push(bot)
    }
  }
  return { bots, skipped }
}

const sameName = (a, b) => typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase()

/** Bot names the main board leaves out. A private name matches the way `privateIds` does (name, slug
 *  or id), one name at a time: a name that matches nothing is skipped, so it cannot hide every bot
 *  or put a matched one back. Paused is Orca's own flag on the bot list. */
export function boardHidden(bots, privateNames) {
  const names = Array.isArray(privateNames) ? privateNames : []
  const out = []
  for (const b of bots ?? []) {
    if (!b || typeof b.name !== 'string') continue
    const priv = names.some((n) => sameName(b.name, n) || sameName(b.slug, n) || b.id === n)
    if (b.paused === true || priv) out.push(b.name)
  }
  return out
}

/** What the CLI itself counts as finished: done plus cancelled. */
function cliClosedCount(counts) {
  if (!counts || typeof counts !== 'object') return null
  let n = 0
  for (const [k, v] of Object.entries(counts)) {
    if (!Number.isSafeInteger(v) || v < 0) return null
    if (k === 'done' || k === 'canceled' || k === 'cancelled') n += v
  }
  return n
}

const KINDS = {
  open: { map: normalizeItem, count: cliOpenCount, hidden: (i) => i.status === 'unknown' },
  finished: { map: normalizeFinished, count: cliClosedCount, hidden: (i) => i.outcome === null }
}

/** pages: parsed CLI JSON envelopes of one bot, in order. Throws a coded Error on any contract break.
 *  `kind` is 'open' (default) or 'finished'. Items that cannot be shown (an unrecognised status)
 *  are left out and counted in `hidden`. */
export function normalizePages(pages, bot, { truncated = false, kind = 'open' } = {}) {
  const k = KINDS[kind]
  if (!Array.isArray(pages) || pages.length === 0 || !bot) throw fail('bad_output')
  const items = []
  const seen = new Set()
  let hidden = 0
  let cliCount = null
  for (const page of pages) {
    if (!page || page.ok !== true || !page.result || typeof page.result !== 'object') throw fail('bad_output')
    const r = page.result
    if (r.botName !== bot.name || r.botId !== bot.id) throw fail('wrong_bot')
    if (!Array.isArray(r.items)) throw fail('bad_output')
    for (const raw of r.items) {
      const item = k.map(raw, bot.name)
      if (!item) throw fail('bad_output')
      if (seen.has(item.id)) continue
      seen.add(item.id)
      if (k.hidden(item)) hidden += 1
      else items.push(item)
    }
    cliCount = k.count(r.counts)
  }
  return {
    items,
    hidden,
    pageCount: pages.length,
    truncated,
    // null when the CLI gave no countable summary; false means the totals disagree.
    countsMatch: cliCount === null || truncated ? null : cliCount === items.length + hidden
  }
}

/** One `orchestration worker-show --dispatch <ref> --json` envelope -> model and workspace.
 *  Anything missing or odd stays null. The workspace is reduced to its last path segment,
 *  so no local path ever leaves this module. */
export function normalizeWorkerInfo(page, ref) {
  const info = { model: null, workspace: null }
  if (!page || page.ok !== true || !page.result || typeof page.result !== 'object') return info
  const r = page.result
  if (r.dispatchId !== ref) return info
  const s = r.settings && typeof r.settings === 'object' ? r.settings : {}
  const model = str(s.configured && s.configured.model, MODEL_RE) ?? str(s.runtime && s.runtime.model, MODEL_RE)
  if (model) info.model = model
  if (typeof r.workspace === 'string') {
    const leaf = r.workspace.split(/[\\/]+/).filter(Boolean).pop()
    const ws = str(leaf, WORKSPACE_RE)
    if (ws) info.workspace = ws
  }
  return info
}

/** `orca bot work list --json` -> workspace name per dispatch id. Used only to fill a workspace that
 *  worker-show gave as an internal id. A name counts only if the CLI also lists it as a workspace. */
export function normalizeWorkList(page) {
  const out = new Map()
  const r = page && page.ok === true && page.result && typeof page.result === 'object' ? page.result : null
  if (!r || !Array.isArray(r.items) || !Array.isArray(r.workspaces)) return out
  const names = new Set(r.workspaces.map((w) => (w && typeof w === 'object' ? w.name : null)))
  for (const w of r.items) {
    if (!w || typeof w !== 'object' || !isDispatchRef(w.dispatchId) || !names.has(w.workspace)) continue
    const ws = str(w.workspace, WORKSPACE_RE)
    if (ws) out.set(w.dispatchId, ws)
  }
  return out
}

export function applyWorkerInfo(items, infoByRef) {
  for (const it of items) {
    for (const w of it.workers) {
      const info = infoByRef.get(w.ref)
      if (info) Object.assign(w, info)
    }
  }
}

// ---- Projects: which project each worker ran in, for the board's project filter ----
const PROJECT_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_.:/@-]{0,199}$/
const PROJECT_NAME_RE = /^[^\u0000-\u001f\u007f]{1,80}$/

/** `orca project list --json` -> the projects, and which project each of Orca's repo ids belongs to. */
export function normalizeProjects(page) {
  if (!page || page.ok !== true || !page.result || !Array.isArray(page.result.projects)) throw fail('bad_output')
  const projects = []
  const byRepo = new Map()
  for (const p of page.result.projects) {
    const id = p && typeof p === 'object' ? str(p.id, PROJECT_ID_RE) : null
    const name = id ? str(p.displayName, PROJECT_NAME_RE) : null
    if (!name) continue
    projects.push({ id, name })
    for (const repo of Array.isArray(p.sourceRepoIds) ? p.sourceRepoIds : []) if (typeof repo === 'string') byRepo.set(repo, id)
  }
  return { projects, byRepo }
}

/** One `orca orchestration worker-list --json` page -> dispatch id and repo id of each worker whose
 *  workspace is a repository worktree (`<repo id>::<path>`). The id stays after the worktree is
 *  deleted. A folder workspace names no project, so it is left out. The path is never read. */
export function normalizeWorkerRepos(page) {
  if (!page || page.ok !== true || !page.result || !Array.isArray(page.result.workers)) throw fail('bad_output')
  const out = []
  for (const w of page.result.workers) {
    if (!w || !isDispatchRef(w.dispatchId) || typeof w.workspace !== 'string') continue
    const at = w.workspace.indexOf('::')
    if (at > 0) out.push([w.dispatchId, w.workspace.slice(0, at)])
  }
  return out
}

// ---- One name per project ----
// The owner's names and other spellings come from their settings, never from this code.
const TAG_RE = /^\s*\[([^[\]\n]{1,40})\]\s*/
const PREFIX_RE = /^\s*([^:[\]\n]{1,40}):\s+/
const nameKey = (name) => name.trim().toLowerCase()

/** Every known spelling -> the one name shown. `configured` is { name: [other spellings] }; Orca's
 *  own project names are known too, and give way to the owner's. */
export function nameLookup(configured = {}, orcaNames = []) {
  const out = new Map()
  for (const name of orcaNames) out.set(nameKey(name), name)
  for (const [name, others] of Object.entries(configured)) {
    for (const spelling of [name, ...others]) out.set(nameKey(spelling), name)
  }
  // An Orca name that is another spelling of the owner's name follows it.
  for (const [key, name] of out) out.set(key, out.get(nameKey(name)) ?? name)
  return out
}

const VERSION_RE = /^\[v?(\d{1,4}(?:\.\d{1,4}){1,2}(?:-[0-9A-Za-z.]{1,20})?)\]\s*/

/** The project a title names: a leading [tag], or a leading "Name:" for a known name, which is how
 *  items were titled before tags. `title` carries the one spelling; `name` is the title without it.
 *  A version tag right after the project's, such as [1.2.0], is `version` and leaves `name` too. */
export function readTitle(title, lookup) {
  const tag = TAG_RE.exec(title)
  if (tag && tag[1].trim()) {
    const project = lookup.get(nameKey(tag[1])) ?? tag[1].trim()
    const name = title.slice(tag[0].length)
    const release = VERSION_RE.exec(name)
    const shown = release ? name.slice(release[0].length) : name
    return { project, ...(release ? { version: release[1] } : {}), name: shown || project, title: `[${project}] ${name}`.trimEnd() }
  }
  const prefix = PREFIX_RE.exec(title)
  const project = prefix && lookup.get(nameKey(prefix[1]))
  if (project) {
    const name = title.slice(prefix[0].length)
    return { project, name: name || project, title: `${project}: ${name}` }
  }
  return { project: null, name: title, title }
}

/** Gives every item its title's project (`project`, `name`), the projects it is filtered by
 *  (`projects`): the title's, else those its workers ran in, and their names for the pills
 *  (`pills`), so a pill never disagrees with the filter. `known` is null when Orca's projects could
 *  not be read: there is no filter then, and only a title's project has a pill. Returns the projects that have at least one item, by name. */
export function applyProjects(items, known, repoByDispatch, configured = {}) {
  const lookup = nameLookup(configured, known?.projects.map((p) => p.name))
  const byId = new Map(known?.projects.map((p) => [p.id, lookup.get(nameKey(p.name))]))
  const used = new Map() // key -> name shown
  for (const it of items) {
    const refs = it.refs ?? (it.workers ?? []).map((w) => w.ref)
    delete it.refs
    const read = readTitle(it.title, lookup)
    // A name nobody listed keeps the first spelling seen.
    if (read.project && !lookup.has(nameKey(read.project))) lookup.set(nameKey(read.project), read.project)
    Object.assign(it, read, { pills: read.project ? [read.project] : [] })
    if (!known) continue
    const names = read.project ? [read.project] : refs.map((ref) => byId.get(known.byRepo.get(repoByDispatch.get(ref)))).filter(Boolean)
    it.projects = [...new Set(names.map(nameKey))]
    for (const name of names) if (!used.has(nameKey(name))) used.set(nameKey(name), name)
    it.pills = it.projects.map((key) => used.get(key))
  }
  return [...used].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name))
}

const pct = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100 ? v : null)
function window(w) {
  if (!w || typeof w !== 'object') return null
  const usedPercent = pct(w.usedPercent)
  if (usedPercent === null) return null
  const at = Number.isFinite(w.resetsAt) && w.resetsAt > 0 ? w.resetsAt : null
  return { usedPercent, resetsAt: at }
}

/** `orca account list --json` -> one entry per provider Orca reports as ok with a real session or
 *  weekly percentage, in the CLI's order. No email, account id, plan or spend figure is kept. */
export function normalizeUsage(page) {
  const out = []
  const limits = page && page.ok === true && page.result && typeof page.result === 'object' ? page.result.rateLimits : null
  if (!limits || typeof limits !== 'object') return out
  for (const [key, l] of Object.entries(limits)) {
    if (!l || typeof l !== 'object' || l.status !== 'ok') continue
    const provider = str(l.provider, PROVIDER_RE) ?? str(key, PROVIDER_RE)
    const session = window(l.session)
    const weekly = window(l.weekly)
    // When Orca fetched these numbers; a cached answer keeps the older time.
    const fetched = Number.isFinite(l.updatedAt) && l.updatedAt > 0 ? { updatedAt: l.updatedAt } : {}
    if (provider && (session || weekly)) out.push({ provider, session, weekly, ...fetched })
  }
  return out
}

// ---- One item's detail (`orca bot item show <uid> --json`), read only when a card is opened ----
export const MAX_EVENTS = 40
const TEXT_MAX = 1500
const REPORT_MAX = 20000
const MAX_ATTACHED = 30
const PR_URL_RE = /^https:\/\/github\.com\/[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}\/pull\/[0-9]{1,8}$/
const LINK_URL_RE = /^https:\/\/[A-Za-z0-9][A-Za-z0-9.-]{0,120}(:[0-9]{1,5})?(\/[^\s<>"'`\\]{0,300})?$/
const ACTOR_RE = /^[a-z]{1,12}$/
const PR_STATE = new Set(['open', 'merged', 'closed', 'draft'])
export const isGithubPrUrl = (v) => typeof v === 'string' && PR_URL_RE.test(v)

const long = (v, max = TEXT_MAX) => {
  if (typeof v !== 'string') return null
  const t = v.trim()
  if (!t) return null
  return t.length > max ? `${t.slice(0, max).trimEnd()}…` : t
}
const label = (s) => (Object.hasOwn(STATUS, s) ? STATUS[s] : Object.hasOwn(CLOSED, s) ? CLOSED[s] : null)
const time = (v) => (Number.isFinite(v) && v > 0 ? v : null)

/** Who wrote an entry, as a name a person can read. The owner is the person using Orca ("You").
 *  A bot is named when the item itself names it (its owner or assignee); any other bot stays
 *  unnamed rather than guessed. */
function actorOf(e, names) {
  const kind = str(e.actor && e.actor.kind, ACTOR_RE)
  if (kind === 'owner' || kind === 'user') return { actor: 'owner', actorName: 'You' }
  if (kind === 'bot') {
    const id = e.actor && typeof e.actor.botId === 'string' ? e.actor.botId : null
    return { actor: 'bot', actorName: (id && names.get(id)) || null }
  }
  return { actor: kind, actorName: null }
}

/** The files of one comment, for the page: a name, and a key where a click may open it. The path
 *  goes only into `files`, which stays in the worker. */
function filesFor(id, paths, files, root) {
  return [...new Set(paths)].slice(0, MAX_ATTACHED).map((path, i) => {
    if (!files || !canOpenFile(path, root)) return { name: fileName(path).slice(0, 120) }
    const key = `${id}:${i}`
    files.set(key, path)
    return { name: fileName(path).slice(0, 120), key }
  })
}

function detailEvent(e, names, files, root) {
  if (!e || typeof e !== 'object') return null
  const at = time(e.at)
  const id = str(e.id, ID_RE)
  if (at === null || !id) return null
  const d = e.data && typeof e.data === 'object' ? e.data : {}
  const base = { id, at, ...actorOf(e, names) }
  switch (e.kind) {
    case 'commented': {
      // Whole comments: the page shows them in full.
      const said = splitAttachments(typeof d.text === 'string' ? d.text : '', root)
      const asked = splitAttachments(d.ask && typeof d.ask === 'object' && typeof d.ask.context === 'string' ? d.ask.context : '', root)
      const pasted = (Array.isArray(d.images) ? d.images : []).map((i) => i?.path).filter((p) => isAttachmentPath(p, root))
      const attached = filesFor(id, [...pasted, ...said.paths, ...asked.paths], files, root)
      const text = long(said.words, REPORT_MAX) ?? (attached.length ? '' : null)
      if (text === null) return null
      const context = long(asked.words, REPORT_MAX)
      return { ...base, kind: 'comment', text, ...(context ? { context } : {}), ...(attached.length ? { files: attached } : {}) }
    }
    case 'status':
      return { ...base, kind: 'status', from: label(d.from), to: label(d.to), text: long(d.note, 400) }
    case 'made':
      return { ...base, kind: 'created' }
    case 'edited':
      return { ...base, kind: 'edited' }
    case 'linked': {
      const links = Array.isArray(d.links) ? d.links : null
      // A linked automation is a wake-up the bot set for itself.
      const wakeups = links ? links.filter((l) => String(l?.ref ?? l?.kind ?? l).startsWith('automation')).length : 0
      return { ...base, kind: 'linked', count: links ? Math.min(links.length, 99) : null, ...(wakeups ? { wakeups: Math.min(wakeups, 99) } : {}) }
    }
    default:
      return null
  }
}

function prFrom(raw) {
  if (!raw || typeof raw !== 'object' || !isGithubPrUrl(raw.url)) return null
  return {
    url: raw.url,
    number: Number.isSafeInteger(raw.number) && raw.number > 0 ? raw.number : null,
    ref: str(raw.ref, /^[A-Za-z0-9_.\/#-]{1,120}$/),
    state: PR_STATE.has(raw.state) ? raw.state : null
  }
}

/** A plain https link someone attached to the item (not a pull request, a worker or an automation). */
function urlFrom(l) {
  const url = [l.url, l.ref].find((v) => typeof v === 'string' && LINK_URL_RE.test(v))
  if (!url || isGithubPrUrl(url)) return null
  let host
  try {
    host = new URL(url).hostname
  } catch {
    return null
  }
  return { url, host, label: long(l.name, 80) || long(l.title, 80) }
}

/** The question Orca holds for the owner: `text` is the context, and each of `decisions` is one
 *  question line with its `replies`. A single ask with `options` (also as `questions[]` or a list) is
 *  still read. Only text and short choice labels are kept. Null when there is none. */
function questionFrom(raw) {
  const q = Array.isArray(raw) ? raw[0] : raw && typeof raw === 'object' && Array.isArray(raw.questions) ? raw.questions[0] : raw
  if (!q || typeof q !== 'object') return null
  const held = Array.isArray(q.decisions) ? q.decisions.filter((d) => d && typeof d === 'object') : []
  // The event the question was asked in, so the page can show it at its place in the activity.
  const eventId = str(q.eventId ?? raw.eventId, ID_RE)
  const text = long(q.text ?? (held.length ? q.gist : q.question ?? q.ask ?? q.prompt), eventId ? REPORT_MAX : 300)
  const decisions = (held.length ? held : [{ options: q.options }])
    .slice(0, 4)
    .map((d) => ({ question: long(d.question, 300), options: choicesFrom(Array.isArray(d.replies) ? d.replies : d.options) }))
    .filter((d) => d.question || d.options.length)
  return { ...(eventId ? { eventId } : {}), text, decisions }
}

/** An owner's answer points at the event that asked, so the question can be quoted above it. The
 *  answer's "question → answer" lines lose the question they would repeat. */
function quoteAnswers(events, raw) {
  const asked = new Map()
  for (const e of raw) {
    const list = e?.data?.ask?.questions
    if (typeof e?.id === 'string' && Array.isArray(list)) asked.set(e.id, list.map((q) => long(q?.prompt ?? q?.question, 300)).filter(Boolean).slice(0, 4))
  }
  const byId = new Map(raw.map((e) => [e?.id, e?.data?.answers]))
  return events.map((e) => {
    const prompts = e.kind === 'comment' ? asked.get(byId.get(e.id)) : null
    if (!prompts?.length) return e
    const text = prompts.reduce((t, q) => t.replace(`${q} → `, ''), e.text)
    return { ...e, quote: prompts, answers: byId.get(e.id), text }
  })
}

function choicesFrom(list) {
  const options = []
  for (const o of Array.isArray(list) ? list : []) {
    const name = typeof o === 'string' ? long(o, 120) : o && typeof o === 'object' ? long(o.label ?? o.text ?? o.title, 120) : null
    if (name && options.length < 6) options.push({ label: name, detail: o && typeof o === 'object' ? long(o.detail ?? o.hint ?? o.description, 200) : null, recommended: o?.recommended === true })
  }
  return options
}

/** One settled worker's report for the Proof section, or null. */
function reportFrom(l) {
  const kind = reportKind(l)
  if (!kind) return null
  const r = kind === 'silent' ? null : l.report
  return { ref: str(l.ref, ID_RE), kind, state: str(l.state, /^[a-z]{1,20}$/), title: long(l.title, 120), agent: str(l.agent, AGENT_RE), at: time(l.settledAt), subject: r ? long(r.subject, 300) : null, body: r ? long(r.body, REPORT_MAX) : null }
}

/** Names of the images and files on an item: comment attachments and linked files. The name only,
 *  never a path: Orca gives a plugin no way to show or open these. */
function attachedNames(links, events) {
  const found = [...links.filter((l) => l.kind === 'file').map((l) => l.name ?? l.ref)]
  for (const e of events) {
    for (const list of [e?.data?.images, e?.data?.files]) if (Array.isArray(list)) for (const a of list) found.push(typeof a === 'string' ? a : (a?.name ?? a?.path))
  }
  const names = found.map((v) => (typeof v === 'string' ? long(v.split(/[\\/]/).filter(Boolean).pop(), 120) : null)).filter(Boolean)
  return [...new Set(names)].slice(0, MAX_ATTACHED)
}

/** The `item show` envelope -> what the detail view shows: only fields Orca really gives, text
 *  bounded, a bounded number of recent events newest first, only github.com pull request links.
 *  Throws a coded error if the answer is not for the item asked about. */
export function normalizeDetail(page, uid, files, root) {
  if (!page || page.ok !== true || !page.result || typeof page.result !== 'object') throw fail('bad_output')
  const raw = page.result.item
  if (!raw || typeof raw !== 'object' || raw.uid !== uid) throw fail('wrong_item')
  const number = Number.isSafeInteger(raw.number) && raw.number > 0 ? raw.number : null
  if (number === null || typeof raw.title !== 'string') throw fail('bad_output')
  const links = Array.isArray(raw.links) ? raw.links.filter((l) => l && typeof l === 'object') : []
  const workers = []
  const reports = []
  const prs = []
  const urls = []
  const addPr = (p) => p && !prs.some((x) => x.url === p.url) && prs.push(p)
  for (const l of links) {
    if (l.kind === 'dispatch') {
      if (workers.length < 20) workers.push({ ...worker(l), title: long(l.title, 120), startedAt: time(l.startedAt) })
      const report = reports.length < 20 ? reportFrom(l) : null
      if (report) reports.push(report)
      addPr(prFrom(l.pr))
    } else if (l.kind === 'pr') addPr(prFrom(l.pr))
    else if (l.kind !== 'automation') {
      const u = urlFrom(l)
      if (u && urls.length < 10 && !urls.some((x) => x.url === u.url)) urls.push(u)
    }
  }
  const names = new Map()
  for (const who of [raw.owner, raw.assignee]) {
    const name = who && typeof who === 'object' ? str(who.name, BOT_NAME_RE) : null
    if (name && typeof who.botId === 'string') names.set(who.botId, name)
  }
  const status = Object.hasOwn(STATUS, raw.status) ? raw.status : null
  const rawEvents = Array.isArray(page.result.events) ? page.result.events : []
  const all = quoteAnswers(rawEvents.map((e) => detailEvent(e, names, files, root)).filter(Boolean), rawEvents)
  all.sort((a, b) => b.at - a.at)
  const wait = raw.wait && typeof raw.wait === 'object' ? long(raw.wait.text, 300) : null
  return {
    id: uid,
    number,
    bot: str(raw.owner && raw.owner.name, BOT_NAME_RE),
    title: raw.title,
    origin: Object.hasOwn(ORIGIN, raw.chat?.kind) ? ORIGIN[raw.chat.kind] : null,
    chatTitle: long(raw.chat?.title, 120),
    assignee: raw.assignee?.kind === 'owner' || raw.assignee?.kind === 'user' ? 'You' : str(raw.assignee?.name, BOT_NAME_RE),
    statusLabel: label(raw.status),
    doneMeans: long(raw.doneMeans, 1200),
    description: long(raw.description, 2000),
    createdAt: time(raw.createdAt),
    closedAt: time(raw.closedAt),
    lastActivityAt: time(raw.lastActivityAt),
    // What the item is waiting on, where Orca records it: the Waiting note, or the open question.
    waitNote: status === 'waiting' && wait ? { text: wait, at: time(raw.wait.at) } : null,
    question: status === 'needs_you' ? questionFrom(raw.question) : null,
    workers,
    reports,
    attached: attachedNames(links, Array.isArray(page.result.events) ? page.result.events : []),
    prs: prs.slice(0, 10),
    urls,
    events: all.slice(0, MAX_EVENTS),
    eventsTotal: all.length
  }
}

/** Which chat a held question was asked from, for the worker only: the chat of the newest ask
 *  event, else the item's own chat. Null without an exact chat id and bot id. */
export function askedFrom(page) {
  const r = page && page.result
  const item = r && r.item
  if (!item || typeof item !== 'object') return null
  let ask = null
  for (const e of Array.isArray(r.events) ? r.events : []) if (e?.data?.ask && Number.isFinite(e.at) && (!ask || e.at >= ask.at)) ask = e
  const chat = ask?.actor?.chatId ?? item.chat?.id
  const botId = ask?.actor?.botId ?? item.owner?.botId
  return typeof chat === 'string' && CHAT_ID_RE.test(chat) && typeof botId === 'string' ? { chat, botId } : null
}

/** The full workspace path worker-show gives for a dispatch, for the worker only: it is matched
 *  against `workspace.list` and never sent to a panel. Null if missing or odd. */
export function workspacePath(page, ref) {
  const r = page && page.ok === true && page.result && typeof page.result === 'object' ? page.result : null
  if (!r || r.dispatchId !== ref || typeof r.workspace !== 'string') return null
  return r.workspace.length > 0 && r.workspace.length <= 500 && !r.workspace.includes('\0') ? r.workspace : null
}

/** One comparable key per path: slashes unified, no trailing slash, case-folded on Windows. */
export const pathKey = (p, platform = process.platform) => {
  const k = p.replace(/\\/g, '/').replace(/\/+$/, '')
  return platform === 'win32' ? k.toLowerCase() : k
}
