// The Workers ledger, pure and memory-only: normalizes the two read-only CLI answers about workers
// (`bot work list` and `orchestration worker-list`), merges them with the open terminals Orca
// reports, removes duplicates and computes the stats. Nothing is guessed: a model, PR or time that
// Orca did not report stays out, and no token or cost number exists here.
import { isGithubPrUrl, isDispatchRef } from './normalize.mjs'

export const MAX_FINISHED = 40
const AGENT_RE = /^[a-z0-9][a-z0-9._-]{0,39}$/
const MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._:/[\]-]{0,79}$/
const WORKSPACE_RE = /^[A-Za-z0-9][A-Za-z0-9 ._()+@-]{0,79}$/
const TERMINAL_RE = /^[A-Za-z0-9_.:-]{1,120}$/
const TITLE_MAX = 120

const str = (v, re) => (typeof v === 'string' && re.test(v) ? v : null)
const leaf = (p) => {
  const last = String(p ?? '').split('::').pop()
  return str(last.split(/[\\/]+/).filter(Boolean).pop() ?? '', WORKSPACE_RE)
}
const time = (v) => (Number.isFinite(v) && v > 0 ? v : null)
const clipTitle = (s) => {
  const t = typeof s === 'string' ? s.replace(/\s+/g, ' ').trim() : ''
  return t ? (t.length > TITLE_MAX ? `${t.slice(0, TITLE_MAX - 1)}…` : t) : null
}

/** Settled workers are completed, failed or stopped. A live or unknown state is never settled. */
const SETTLED = { completed: 'completed', succeeded: 'completed', done: 'completed', failed: 'failed', error: 'failed', stopped: 'stopped', abandoned: 'stopped', cancelled: 'stopped', canceled: 'stopped' }

/** `orca bot work list --bot <name> --json` -> one record per worker, with the bot's name. */
export function normalizeBotWork(page, botName) {
  const r = page && page.ok === true && page.result && typeof page.result === 'object' ? page.result : null
  if (!r || !Array.isArray(r.items)) return []
  const out = []
  for (const w of r.items) {
    if (!w || typeof w !== 'object') continue
    const dispatchId = isDispatchRef(w.dispatchId) ? w.dispatchId : null
    const pr = w.pr && typeof w.pr === 'object' && isGithubPrUrl(w.pr.url) && Number.isInteger(w.pr.number) ? { number: w.pr.number, url: w.pr.url } : null
    out.push({
      dispatchId,
      taskId: null,
      terminal: null,
      bot: botName,
      title: clipTitle(w.title),
      agent: str(w.agent, AGENT_RE),
      model: null,
      state: typeof w.state === 'string' ? w.state : '',
      workspace: leaf(w.workspace),
      startedAt: time(w.startedAt),
      settledAt: null,
      pr
    })
  }
  return out
}

/** `orca orchestration worker-list --json` -> supervised workers. `agent` arrives as `<kind>/<model>`. */
export function normalizeSupervised(page) {
  const r = page && page.ok === true && page.result && typeof page.result === 'object' ? page.result : null
  if (!r || !Array.isArray(r.workers)) return []
  const out = []
  for (const w of r.workers) {
    if (!w || typeof w !== 'object') continue
    const [kind, ...rest] = typeof w.agent === 'string' ? w.agent.split('/') : []
    const live = w.liveness === 'live'
    out.push({
      dispatchId: isDispatchRef(w.dispatchId) ? w.dispatchId : null,
      taskId: isDispatchRef(w.taskId) ? w.taskId : null,
      terminal: str(w.terminal, TERMINAL_RE),
      bot: null,
      title: null,
      agent: str(kind, AGENT_RE),
      model: str(rest.join('/'), MODEL_RE),
      state: live ? 'working' : typeof w.state === 'string' ? w.state : '',
      workspace: leaf(w.workspace),
      startedAt: null,
      settledAt: null,
      pr: null
    })
  }
  return out
}

/** Merges records for the same dispatch (bot work knows title, bot and PR; supervised knows model). */
function mergeSettled(records) {
  const byDispatch = new Map()
  const out = []
  for (const r of records) {
    if (!(r.state in SETTLED)) continue
    const cur = r.dispatchId ? byDispatch.get(r.dispatchId) : null
    if (cur) {
      for (const k of Object.keys(r)) if (cur[k] === null || cur[k] === undefined || cur[k] === '') cur[k] = r[k]
      continue
    }
    const copy = { ...r, outcome: SETTLED[r.state] }
    if (r.dispatchId) byDispatch.set(r.dispatchId, copy)
    out.push(copy)
  }
  return out
}

const sameWs = (a, b) => a.workspace && b.workspace && a.workspace === b.workspace
const sameAgent = (a, b) => a.agent && b.agent && a.agent.toLowerCase() === b.agent.toLowerCase()

/**
 * Combines the open done terminals with settled workers. A settled worker is the same as an open
 * done terminal when their terminal ids match, or (when ids are not shared) when exactly one of each
 * has the same agent and workspace. A matched pair becomes one row with a terminal and the extras.
 * `open` rows come from buildWorkers ({ terminalId } is kept only here, never sent out).
 */
export function mergeFinished({ open, records, now }) {
  const settled = mergeSettled(records)
  const used = new Set()
  const rows = []
  const guess = (o) => {
    const c = settled.filter((s) => !used.has(s) && sameAgent(o, s) && sameWs(o, s))
    const mine = open.filter((x) => x !== o && sameAgent(x, o) && sameWs(x, o)).length
    return c.length === 1 && mine === 0 ? c[0] : null
  }
  for (const o of open) {
    const byTerminal = o.terminalId ? settled.find((s) => !used.has(s) && s.terminal && s.terminal === o.terminalId) : null
    const hit = byTerminal || guess(o)
    if (hit) used.add(hit)
    rows.push({
      ...o,
      bot: o.bot ?? (hit && hit.bot) ?? null,
      model: o.model ?? (hit && hit.model) ?? null,
      pr: hit ? hit.pr : null,
      name: hit && hit.title && o.nameIsFallback ? hit.title : o.name,
      outcome: hit ? hit.outcome : 'completed',
      terminalOpen: true,
      settled: hit !== null && hit !== undefined
    })
  }
  for (const s of settled) {
    if (used.has(s)) continue
    rows.push({
      key: null,
      name: s.title || (s.bot ? 'Bot worker' : 'Supervised worker'),
      bot: s.bot,
      agent: s.agent,
      model: s.model,
      workspace: s.workspace,
      state: s.outcome,
      since: s.settledAt ?? s.startedAt,
      sinceKind: s.settledAt ? 'settled' : s.startedAt ? 'started' : null,
      pr: s.pr,
      outcome: s.outcome,
      canRead: false,
      canFocus: false,
      terminalOpen: false,
      settled: true
    })
  }
  // Open terminals first (newest first), then settled ones, newest known time first.
  rows.sort((a, b) => Number(b.terminalOpen) - Number(a.terminalOpen) || (b.since ?? 0) - (a.since ?? 0))
  return rows
}

const tally = (list) => {
  const m = new Map()
  for (const v of list) if (v) m.set(v, (m.get(v) ?? 0) + 1)
  return [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
}

/** The honest numbers for the stats card. Every count comes from rows Orca reported. */
export function computeStats({ running, finished }) {
  const blocked = running.filter((r) => r.state === 'blocked').length
  const waiting = running.filter((r) => r.state === 'waiting').length
  const working = running.filter((r) => r.state === 'working').length
  const openDone = finished.filter((r) => r.terminalOpen && !(r.settled && r.outcome !== 'completed')).length
  const settledDone = finished.filter((r) => r.settled && r.outcome === 'completed' && !r.terminalOpen).length
  const failed = finished.filter((r) => r.settled && (r.outcome === 'failed' || r.outcome === 'stopped')).length
  const all = [...running, ...finished]
  const prs = new Set(all.filter((r) => r.pr).map((r) => r.pr.url))
  const ws = new Set(all.map((r) => r.workspace).filter(Boolean))
  const models = tally(all.map((r) => r.model))
  return {
    attention: { total: blocked + waiting, blocked, waiting },
    working: { count: working, terminals: running.length },
    finished: { total: openDone + settledDone, open: openDone, settled: settledDone },
    failed: { count: failed },
    agents: tally(all.map((r) => r.agent)),
    models,
    modelsUnreported: all.filter((r) => !r.model).length,
    workspaces: ws.size,
    prs: prs.size
  }
}
