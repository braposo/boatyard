// Pure, strict allowlist over one `orca bot item list --json` result per page.
// Nothing outside the fields read here ever leaves this module: descriptions, done-means,
// comments, questions, close notes, link titles, reports and chat titles are never read.

export const BOT_NAME = 'Portfolio Coordinator'
export const MAX_PAGES = 10

const STATUS = {
  needs_you: 'Needs you',
  in_progress: 'In progress',
  waiting: 'Waiting',
  planned: 'Planned'
}
const ORIGIN = { home: 'Home chat', chat: 'Chat' }
const WORKER_STATE = new Set(['working', 'completed', 'failed', 'blocked', 'waiting', 'stopped', 'abandoned'])
const ID_RE = /^[A-Za-z0-9_.:-]{1,80}$/
const AGENT_RE = /^[a-z0-9][a-z0-9._-]{0,39}$/
const CURSOR_RE = /^[A-Za-z0-9:._-]{1,64}$/

export const isCursor = (v) => typeof v === 'string' && CURSOR_RE.test(v)

const str = (v, re) => (typeof v === 'string' && re.test(v) ? v : null)

function worker(link) {
  return {
    ref: str(link.ref, ID_RE) ?? 'unknown',
    state: WORKER_STATE.has(link.state) ? link.state : 'unknown',
    agent: str(link.agent, AGENT_RE) ?? 'unknown',
    // The CLI does not report a model per worker; never guess one.
    model: 'unknown'
  }
}

export function normalizeItem(raw) {
  if (!raw || typeof raw !== 'object') return null
  const id = str(raw.uid, ID_RE)
  const number = Number.isSafeInteger(raw.number) && raw.number > 0 ? raw.number : null
  if (!id || number === null || typeof raw.title !== 'string') return null
  const status = Object.hasOwn(STATUS, raw.status) ? raw.status : 'unknown'
  const chatKind = raw.chat && typeof raw.chat === 'object' ? raw.chat.kind : undefined
  const links = Array.isArray(raw.links) ? raw.links : []
  return {
    id,
    number,
    title: raw.title, // exact, never trimmed or truncated
    status,
    statusLabel: STATUS[status] ?? 'Unknown status',
    origin: Object.hasOwn(ORIGIN, chatKind) ? ORIGIN[chatKind] : 'unknown',
    // No native action/review field exists in the CLI output; never infer one.
    kind: 'unknown',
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

/** pages: parsed CLI JSON envelopes in order. Throws a coded Error on any contract break. */
export function normalizePages(pages, { truncated = false } = {}) {
  const fail = (code) => Object.assign(new Error(code), { code })
  if (!Array.isArray(pages) || pages.length === 0) throw fail('bad_output')
  const items = []
  const seen = new Set()
  let botId = null
  let cliOpen = null
  for (const page of pages) {
    if (!page || page.ok !== true || !page.result || typeof page.result !== 'object') throw fail('bad_output')
    const r = page.result
    if (r.botName !== BOT_NAME) throw fail('wrong_bot')
    if (typeof r.botId !== 'string') throw fail('bad_output')
    if (botId !== null && r.botId !== botId) throw fail('wrong_bot')
    botId = r.botId
    if (!Array.isArray(r.items)) throw fail('bad_output')
    for (const raw of r.items) {
      const item = normalizeItem(raw)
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
