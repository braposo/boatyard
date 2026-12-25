// Live pieces, all pure and memory-only: a throttle for event-driven refreshes, the "newly needs you"
// diff, the "agent needs a person" notifier, and the shape of the Workers list. Nothing here touches
// the disk, the CLI or the network; the worker passes in what it reads and what it may call.

/** At most one background refresh per this many milliseconds, however many events arrive. */
export const REFRESH_GAP_MS = 5000
/** Lines of a worker's terminal shown on an explicit click, and the limits on what is kept. */
export const OUTPUT_LINES = 20
const MAX_LINE = 400
const MAX_OUTPUT = 8000
export const MAX_WORKSPACES = 60
export const MAX_WORKERS = 80
const READ_CONCURRENCY = 4

/**
 * Runs `task` at most once per `gap` ms. Calls while it is waiting or running are folded into one
 * follow-up run. No timer runs while nothing was asked: it is driven by events only.
 */
export function createThrottle({ task, gap = REFRESH_GAP_MS, now = () => Date.now(), setTimer = setTimeout, clearTimer = clearTimeout }) {
  let timer = null
  let running = false
  let dirty = false
  let lastStart = -Infinity
  let stopped = false
  function arm() {
    if (stopped || timer !== null || running) return
    const wait = Math.max(0, lastStart + gap - now())
    timer = setTimer(fire, wait)
  }
  async function fire() {
    timer = null
    if (stopped) return
    running = true
    dirty = false
    lastStart = now()
    try {
      await task()
    } catch {
      // A failed refresh is dropped; the next event asks again.
    }
    running = false
    if (dirty) arm()
  }
  return {
    request() {
      if (stopped) return
      if (running) dirty = true
      else arm()
    },
    stop() {
      stopped = true
      if (timer !== null) clearTimer(timer)
      timer = null
    }
  }
}

const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

/**
 * Compares the Needs you items of this read with the last one. The first read (`prev` null) only
 * sets the baseline, so nothing is announced at startup. An item is "new" only when it was not in
 * the lane at the previous read; one that stays, or leaves, never announces again.
 */
export function diffNeedsYou(prev, items) {
  const next = new Map()
  for (const it of items) if (it && it.status === 'needs_you' && typeof it.id === 'string') next.set(it.id, { number: it.number, title: typeof it.title === 'string' ? it.title : '', bot: it.bot })
  const added = []
  if (prev) for (const [id, v] of next) if (!prev.has(id)) added.push(v)
  return { next, added }
}

/** The one notification for newly arrived Needs you items. */
export function needsYouNotice(added) {
  if (added.length === 0) return null
  if (added.length === 1) {
    const a = added[0]
    return { title: 'Needs you', body: clip(`${a.bot ? `${a.bot}: ` : ''}${a.title || `Item #${a.number}`}`, 140) }
  }
  return { title: `${added.length} items need you`, body: clip(added.map((a) => a.title || `#${a.number}`).join(' · '), 140) }
}

const BOAT_MARK = '\u26F5\uFE0E'

export function statusBarState(count) {
  const n = Number.isFinite(count) && count > 0 ? Math.trunc(count) : 0
  return n > 0
    ? { text: `${BOAT_MARK} ${n}`, tone: 'warning', tooltip: `${n} ${n === 1 ? 'item needs' : 'items need'} you. Click to open Boatyard.` }
    : { text: `${BOAT_MARK} 0`, tone: 'neutral', tooltip: 'Nothing needs you. Click to open Boatyard.' }
}

const NEEDS_PERSON = new Set(['blocked', 'waiting'])

/**
 * Notifies once when an agent moves to blocked or waiting. `blocked` and `waiting` mean the same
 * thing (it needs a person), so going from one to the other is not a new change. Until `ready()`
 * is called (after the first look at the running agents) events only record state, so a worker that
 * was already waiting when Orca or the plugin started is not announced.
 */
export function createAgentAlerts({ notify }) {
  const last = new Map() // pane or terminal id -> 'needs' | 'other'; memory only, bounded
  let started = false
  const remember = (key, needs) => {
    last.delete(key)
    last.set(key, needs)
    if (last.size > 500) last.delete(last.keys().next().value)
  }
  return {
    seed(agents) {
      for (const a of agents) if (a && typeof a.terminalId === 'string') remember(a.terminalId, NEEDS_PERSON.has(a.state))
    },
    ready() {
      started = true
    },
    onEvent(p) {
      if (!p || typeof p !== 'object') return
      const key = typeof p.terminalId === 'string' ? p.terminalId : typeof p.paneKey === 'string' ? p.paneKey : null
      if (!key) return
      const needs = NEEDS_PERSON.has(p.state)
      const before = last.get(key)
      remember(key, needs)
      if (!needs || before === true || !started) return
      const who = typeof p.title === 'string' && p.title.trim() ? clip(p.title.trim(), 60) : 'An agent'
      return notify({ title: p.state === 'blocked' ? 'Agent blocked' : 'Agent waiting for you', body: `${who} needs you.` })
    }
  }
}

const STATE_LABEL = { working: 'Working', blocked: 'Blocked', waiting: 'Waiting', done: 'Done' }
const lastSegment = (p) => String(p || '').split(/[\\/]+/).filter(Boolean).pop() || null

/** Plain text from terminal output: control sequences removed, trailing blanks trimmed, bounded. */
export function cleanOutput(lines) {
  const out = []
  for (const raw of Array.isArray(lines) ? lines : []) {
    if (typeof raw !== 'string') continue
    // eslint-disable-next-line no-control-regex
    const s = raw.replace(/\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(\u0007|\u001b\\)?|[\u0000-\u0008\u000b-\u001f\u007f]/g, '').replace(/\s+$/, '')
    out.push(clip(s, MAX_LINE))
  }
  while (out.length && out[out.length - 1] === '') out.pop()
  if (out.length === 0) return []
  let text = out.slice(-OUTPUT_LINES).join('\n')
  if (text.length > MAX_OUTPUT) text = text.slice(text.length - MAX_OUTPUT)
  return text.split('\n').slice(-OUTPUT_LINES)
}

/**
 * The running agents across workspaces, as rows for the Workers view. `rows` come from
 * `workspace.list` and `agents.list`. A model or bot name is added only when the board's own worker
 * list matches exactly one entry by agent and workspace name; otherwise it is left out, never guessed.
 * Terminal ids stay with the worker: a row carries an opaque `key` and whether it can be read or focused.
 */
export function buildWorkers({ workspaces, agentsByWorkspace, board, now, makeKey }) {
  const known = []
  for (const it of board && Array.isArray(board.items) ? board.items : []) {
    for (const w of Array.isArray(it.workers) ? it.workers : []) known.push({ bot: it.bot, agent: w.agent, model: w.model, workspace: w.workspace })
  }
  const rows = []
  const done = []
  for (const ws of workspaces) {
    const list = agentsByWorkspace.get(ws.id) ?? []
    for (const a of list) {
      if (!a || typeof a !== 'object') continue
      if (!Object.hasOwn(STATE_LABEL, a.state)) continue
      const wsName = lastSegment(ws.path) || ws.name
      const kind = typeof a.agent === 'string' ? a.agent : null
      const hits = kind ? known.filter((k) => typeof k.agent === 'string' && k.agent.toLowerCase() === kind.toLowerCase() && k.workspace && k.workspace === wsName) : []
      const hit = hits.length === 1 ? hits[0] : null
      const terminalId = typeof a.terminalId === 'string' && a.terminalId ? a.terminalId : null
      const given = (a.task && typeof a.task.title === 'string' && a.task.title) || (typeof a.title === 'string' && a.title) || null
      const row = {
        key: terminalId ? makeKey(terminalId) : null,
        name: given || kind || 'Agent',
        nameIsFallback: !given,
        bot: hit ? hit.bot : null,
        agent: kind,
        model: hit && hit.model ? hit.model : null,
        workspace: ws.name || wsName,
        workspaceId: ws.id,
        state: a.state,
        stateLabel: STATE_LABEL[a.state],
        since: Number.isFinite(a.stateStartedAt) && a.stateStartedAt > 0 && a.stateStartedAt <= now ? a.stateStartedAt : null,
        canRead: terminalId !== null,
        canFocus: terminalId !== null
      }
      if (a.state === 'done') done.push({ ...row, terminalId })
      else rows.push(row)
    }
  }
  const order = { blocked: 0, waiting: 0, working: 1 }
  rows.sort((x, y) => order[x.state] - order[y.state] || (x.since ?? now) - (y.since ?? now))
  done.sort((x, y) => (y.since ?? 0) - (x.since ?? 0))
  return { rows: rows.slice(0, MAX_WORKERS), done, truncated: rows.length > MAX_WORKERS, finished: done.length }
}

/** Reads every workspace that has terminals, a few at a time. A workspace Orca refuses is counted, not fatal. */
export async function readAgents(host) {
  const out = await host.call('workspace.list', { includeStatus: true })
  const all = out && Array.isArray(out.workspaces) ? out.workspaces.filter((w) => w && typeof w.id === 'string') : []
  // A workspace that reports no terminals has no agents to ask about.
  const eligible = all.filter((w) => !w.status || w.status.terminalCount > 0)
  const asked = eligible.slice(0, MAX_WORKSPACES)
  const agentsByWorkspace = new Map()
  let skipped = 0
  let at = 0
  async function lane() {
    while (at < asked.length) {
      const ws = asked[at++]
      try {
        const r = await host.call('agents.list', { workspaceId: ws.id })
        agentsByWorkspace.set(ws.id, r && Array.isArray(r.agents) ? r.agents : [])
      } catch {
        skipped += 1
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(READ_CONCURRENCY, asked.length) }, lane))
  return { all, workspaces: asked, agentsByWorkspace, skipped, truncated: Boolean(out && out.truncated) || eligible.length > MAX_WORKSPACES }
}
