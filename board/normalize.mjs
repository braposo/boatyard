// Pure, strict allowlist over the read-only CLI answers. Nothing outside the fields read here
// ever leaves this module: descriptions, done-means, comments, question text and options, close
// notes, link titles, reports, chat titles, emails and full paths are never read or kept.

export const MAX_PAGES = 10
export const MAX_BOTS = 20
export const MAX_WORKERS = 60

const STATUS = {
  needs_you: 'Needs you',
  in_progress: 'In progress',
  waiting: 'Waiting',
  planned: 'Planned'
}
const ORIGIN = { home: 'Home chat', chat: 'Chat' }
const WORKER_STATE = new Set(['working', 'completed', 'failed', 'blocked', 'waiting', 'stopped', 'abandoned'])
const ID_RE = /^[A-Za-z0-9_.:-]{1,80}$/
const DISPATCH_RE = /^[A-Za-z0-9_][A-Za-z0-9_.:-]{0,79}$/
const AGENT_RE = /^[a-z0-9][a-z0-9._-]{0,39}$/
const BOT_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9 ._'-]{0,63}$/
const MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._:/[\]-]{0,79}$/
const WORKSPACE_RE = /^[A-Za-z0-9][A-Za-z0-9 ._()+@-]{0,79}$/
const CURSOR_RE = /^[A-Za-z0-9:._-]{1,64}$/
// CLI agent name -> key in `orca account list` rate limits. Others have no direct match: unknown.
const QUOTA_KEY = { claude: 'claude', codex: 'codex', antigravity: 'antigravity' }

export const isCursor = (v) => typeof v === 'string' && CURSOR_RE.test(v)
export const isDispatchRef = (v) => typeof v === 'string' && DISPATCH_RE.test(v)

const str = (v, re) => (typeof v === 'string' && re.test(v) ? v : null)
const fail = (code) => Object.assign(new Error(code), { code })

function worker(link) {
  return {
    ref: str(link.ref, ID_RE) ?? 'unknown',
    state: WORKER_STATE.has(link.state) ? link.state : 'unknown',
    agent: str(link.agent, AGENT_RE) ?? 'unknown',
    // Filled from `orchestration worker-show` only; never guessed.
    model: 'unknown',
    workspace: 'unknown'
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
  return {
    id,
    number,
    bot: botName,
    title: raw.title, // exact, never trimmed or truncated
    status,
    statusLabel: STATUS[status] ?? 'Unknown status',
    origin: Object.hasOwn(ORIGIN, chatKind) ? ORIGIN[chatKind] : 'unknown',
    kind: asked ? 'action' : 'unknown',
    workers: links.filter((l) => l && typeof l === 'object' && l.kind === 'dispatch').map(worker)
  }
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
    else bots.push({ id, name })
  }
  return { bots, skipped }
}

/** pages: parsed CLI JSON envelopes of one bot, in order. Throws a coded Error on any contract break. */
export function normalizePages(pages, bot, { truncated = false } = {}) {
  if (!Array.isArray(pages) || pages.length === 0 || !bot) throw fail('bad_output')
  const items = []
  const seen = new Set()
  let cliOpen = null
  for (const page of pages) {
    if (!page || page.ok !== true || !page.result || typeof page.result !== 'object') throw fail('bad_output')
    const r = page.result
    if (r.botName !== bot.name || r.botId !== bot.id) throw fail('wrong_bot')
    if (!Array.isArray(r.items)) throw fail('bad_output')
    for (const raw of r.items) {
      const item = normalizeItem(raw, bot.name)
      if (!item) throw fail('bad_output')
      if (seen.has(item.id)) continue
      seen.add(item.id)
      items.push(item)
    }
    cliOpen = cliOpenCount(r.counts)
  }
  return {
    items,
    pageCount: pages.length,
    truncated,
    // null when the CLI gave no countable summary; false means the totals disagree.
    countsMatch: cliOpen === null || truncated ? null : cliOpen === items.length
  }
}

/** One `orchestration worker-show --dispatch <ref> --json` envelope -> model and workspace.
 *  Anything missing or odd stays 'unknown'. The workspace is reduced to its last path segment,
 *  so no local path ever leaves this module. */
export function normalizeWorkerInfo(page, ref) {
  const info = { model: 'unknown', workspace: 'unknown' }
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

const pct = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100 ? v : null)
function window(w) {
  if (!w || typeof w !== 'object') return null
  const usedPercent = pct(w.usedPercent)
  if (usedPercent === null) return null
  const at = Number.isFinite(w.resetsAt) && w.resetsAt > 0 ? w.resetsAt : null
  return { usedPercent, resetsAt: at }
}

/** `orca account list --json` -> real provider quota (5 hour and weekly windows) per agent.
 *  Only providers the CLI reports as ok; no email, account id or spend figure is kept. */
export function normalizeQuota(page) {
  const out = {}
  const limits = page && page.ok === true && page.result && typeof page.result === 'object' ? page.result.rateLimits : null
  if (!limits || typeof limits !== 'object') return out
  for (const [agent, key] of Object.entries(QUOTA_KEY)) {
    const l = limits[key]
    if (!l || typeof l !== 'object' || l.status !== 'ok') continue
    const session = window(l.session)
    const weekly = window(l.weekly)
    if (session || weekly) out[agent] = { session, weekly }
  }
  return out
}
