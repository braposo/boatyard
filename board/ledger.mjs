// The Workers ledger, pure and memory-only: normalizes the two read-only CLI answers about workers
// (`bot work list` and `orchestration worker-list`), merges them with the open terminals Orca
// reports, removes duplicates and computes the stats. Nothing is guessed: a model, PR or time that
// Orca did not report stays out, and no token or cost number exists here.
import { HELD } from './controls.mjs'
import { isGithubPrUrl, isDispatchRef } from './normalize.mjs'

export const MAX_FINISHED = 40
const AGENT_RE = /^[a-z0-9][a-z0-9._-]{0,39}$/
const MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._:/[\]-]{0,79}$/
const WORKSPACE_RE = /^[A-Za-z0-9][A-Za-z0-9 ._()+@-]{0,79}$/
const TERMINAL_RE = /^[A-Za-z0-9_.:-]{1,120}$/
// An Orca workspace id as worker-list and bot work give it (`<repo>::<path>` or `folder:<id>`).
const WORKSPACE_ID_RE = /^[^\u0000-\u001f]{1,600}$/
const TERMINAL_STATES = new Set(['active', 'reclaimable', 'retained', 'release_pending', 'release_unknown', 'released'])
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
  // Work names a workspace; the same answer lists each workspace's id. A name used twice is left out.
  const ids = new Map()
  for (const ws of Array.isArray(r.workspaces) ? r.workspaces : []) {
    if (!ws || typeof ws.name !== 'string') continue
    ids.set(ws.name, ids.has(ws.name) ? null : str(ws.id, WORKSPACE_ID_RE))
  }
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
      workspaceId: ids.get(w.workspace) ?? null,
      terminalState: null,
      autoReleaseAt: null,
      live: false,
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
    // A finished task can still own a live terminal, so a settled word wins over liveness.
    const settled = [w.state, w.outcome].find((s) => typeof s === 'string' && Object.hasOwn(SETTLED, s))
    const live = w.liveness === 'live' && !settled
    out.push({
      dispatchId: isDispatchRef(w.dispatchId) ? w.dispatchId : null,
      taskId: isDispatchRef(w.taskId) ? w.taskId : null,
      terminal: str(w.terminal, TERMINAL_RE),
      bot: null,
      title: null,
      agent: str(kind, AGENT_RE),
      model: str(rest.join('/'), MODEL_RE),
      state: settled ?? (live ? 'working' : typeof w.state === 'string' ? w.state : ''),
      workspace: leaf(w.workspace),
      workspaceId: str(w.workspace, WORKSPACE_ID_RE),
      terminalState: TERMINAL_STATES.has(w.terminalState) ? w.terminalState : null,
      autoReleaseAt: w.autoReleaseAt ? true : null,
      live,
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
      // The supervised list (no bot) names the exact workspace id; bot work only matched it by name.
      if (r.bot === null && r.workspaceId) cur.workspaceId = r.workspaceId
      continue
    }
    const copy = { ...r, outcome: SETTLED[r.state] }
    if (r.dispatchId) byDispatch.set(r.dispatchId, copy)
    out.push(copy)
  }
  // A work list that still says working for a settled dispatch keeps its title, bot and PR.
  for (const r of records) {
    const cur = r.bot !== null && !(r.state in SETTLED) && r.dispatchId ? byDispatch.get(r.dispatchId) : null
    if (cur) for (const k of ['title', 'bot', 'pr', 'startedAt', 'workspace']) cur[k] = cur[k] || r[k]
  }
  return out
}

const sameWs = (a, b) => a.workspace && b.workspace && a.workspace === b.workspace
const sameAgent = (a, b) => a.agent && b.agent && a.agent.toLowerCase() === b.agent.toLowerCase()

const ACTIVE = new Set(['working', 'blocked', 'waiting'])

/** Workers that are still running, one per dispatch: live supervised ones, plus active bot work the
 *  supervised list has not settled. Bot work adds the title, bot, PR, start time and a blocked or
 *  waiting state. Most bot workers are chat sessions with no terminal pane, so these are the only
 *  places they show up. */
export function liveWorkers(records) {
  // Records from the supervised list carry no bot name; records from bot work always do.
  const settled = new Set(records.filter((r) => r.bot === null && Object.hasOwn(SETTLED, r.state)).map((r) => r.dispatchId))
  const out = new Map()
  for (const r of records) if (r.live && r.dispatchId) out.set(r.dispatchId, { ...r })
  for (const r of records) {
    if (r.bot === null) continue
    const active = ACTIVE.has(r.state)
    const cur = r.dispatchId ? out.get(r.dispatchId) : null
    if (cur) {
      for (const k of ['title', 'bot', 'pr', 'startedAt', 'agent', 'workspace', 'workspaceId']) cur[k] = cur[k] || r[k]
      if (active && r.state !== 'working') cur.activity = r.state
    } else if (active && !(r.dispatchId && settled.has(r.dispatchId))) {
      // A supervised record that is not live and not settled still names the terminal and model.
      const seen = r.dispatchId ? records.find((s) => s.bot === null && s.dispatchId === r.dispatchId) : null
      const row = { ...r, activity: r.state === 'working' ? undefined : r.state }
      if (seen) for (const k of ['terminal', 'model', 'terminalState', 'autoReleaseAt', 'workspaceId']) row[k] = seen[k] ?? row[k]
      out.set(r.dispatchId ?? row, row)
    }
  }
  return [...out.values()]
}

/**
 * Combines the open done terminals with settled workers. A settled worker is the same as an open
 * done terminal when their terminal ids match, or (when ids are not shared) when exactly one of each
 * has the same agent and workspace. A matched pair becomes one row with a terminal and the extras.
 * `open` rows come from buildWorkers ({ terminalId } is kept only here, never sent out).
 */
export function mergeFinished({ open, records, now }) {
  const running = new Set(liveWorkers(records).map((r) => r.dispatchId).filter(Boolean))
  const settled = mergeSettled(records).filter((s) => !running.has(s.dispatchId))
  const used = new Set()
  const rows = []
  const guess = (o) => {
    // A record that still holds its own terminal is its own row, never a guess for another one.
    const c = settled.filter((s) => !used.has(s) && !HELD.has(s.terminalState) && sameAgent(o, s) && sameWs(o, s))
    const mine = open.filter((x) => x !== o && sameAgent(x, o) && sameWs(x, o)).length
    return c.length === 1 && mine === 0 ? c[0] : null
  }
  for (const o of open) {
    const byTerminal = o.terminalId ? settled.find((s) => !used.has(s) && s.terminal && s.terminal === o.terminalId) : null
    const hit = byTerminal || guess(o)
    if (hit) used.add(hit)
    // Dispatch actions need an exact terminal match; a guess only lends title, model and PR.
    const exact = byTerminal ?? null
    rows.push({
      ...o,
      bot: o.bot ?? (hit && hit.bot) ?? null,
      model: o.model ?? (hit && hit.model) ?? null,
      pr: hit ? hit.pr : null,
      name: hit && hit.title && o.nameIsFallback ? hit.title : o.name,
      outcome: hit ? hit.outcome : 'completed',
      terminalOpen: true,
      settled: hit !== null && hit !== undefined,
      dispatchId: exact ? exact.dispatchId : null,
      terminalState: exact ? exact.terminalState : null,
      autoReleaseAt: exact ? exact.autoReleaseAt : null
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
      // Orca can still hold the terminal of a chat worker that has no pane to read or focus.
      terminalOpen: Boolean(s.dispatchId) && HELD.has(s.terminalState),
      settled: true,
      dispatchId: s.dispatchId,
      workspaceId: s.workspaceId,
      terminalState: s.terminalState,
      autoReleaseAt: s.autoReleaseAt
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
    working: { count: working, running: running.length, terminals: running.filter((r) => r.canRead || r.canFocus).length },
    finished: { total: openDone + settledDone, open: openDone, settled: settledDone },
    failed: { count: failed },
    agents: tally(all.map((r) => r.agent)),
    models,
    modelsUnreported: all.filter((r) => !r.model).length,
    workspaces: ws.size,
    prs: prs.size
  }
}
