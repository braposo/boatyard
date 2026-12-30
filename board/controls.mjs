// The five click-only controls (open workspace, stop, close, keep open, open bot chat), pure parts:
// what a row may offer, the plain sentences shown before and after, and which chat to open. Nothing
// here runs a command; the worker passes the answers in.

/** Terminal states in which Orca still holds a supervised worker's terminal. */
export const HELD = new Set(['active', 'reclaimable', 'retained'])

const UNRELEASED = new Set(['active', 'reclaimable', 'retained', 'release_pending', 'release_unknown'])

/** What one Workers row may offer, from ids the worker holds. `row.dispatchId` is only ever set from
 *  an exact terminal or dispatch match, never from a same-agent guess. */
export function controlsFor(row, { finished }) {
  const dispatch = Boolean(row.dispatchId)
  const state = row.terminalState ?? null
  const out = {}
  if (row.workspaceId) out.canOpenWorkspace = true
  if (!finished) {
    if (dispatch && row.live) out.canStop = true
  } else if (row.terminalOpen) {
    if (dispatch && UNRELEASED.has(state)) out.close = 'release'
    else if (row.terminalId) out.close = 'terminal'
    if (out.close) out.canClose = true
  }
  if (dispatch) {
    if (state === 'retained') out.keptOpen = true
    else if (state !== 'released' && (!finished ? row.live : state === 'active' || state === 'reclaimable' || Boolean(row.autoReleaseAt))) out.canKeepOpen = true
  }
  return out
}

const quoted = (name) => `"${name.length > 80 ? `${name.slice(0, 79)}…` : name}"`

export const stopSummary = (name) => `Stop ${quoted(name)}? This ends the worker and closes its agent terminal and the helpers it started, except ones you kept open. The workspace and files are not deleted.`

export function closeSummary(name, { kind, kept }) {
  const base = `Close the terminal of ${quoted(name)}? Only the terminal closes. No files or worktrees are deleted.`
  if (kind !== 'release') return base
  return `${base} Orca also closes the extra tabs this worker opened.${kept ? ' It was kept open, and closing ends that.' : ''}`
}

export function stopResult(r, name) {
  const helpers = Array.isArray(r.helpers) ? r.helpers : []
  const kept = helpers.filter((h) => h && h.outcome === 'kept_open').length
  const unsure = helpers.some((h) => h && (h.outcome === 'unconfirmed' || h.outcome === 'starting'))
  let text
  if (r.alreadySettled === true) text = `${quoted(name)} had already finished.`
  else if (r.state !== 'stopped') return { ok: false, message: 'Orca could not confirm the stop. Check the list again.' }
  else if (r.processAction === 'closed_agent_terminal') text = `Stopped ${quoted(name)}.`
  else text = `Stopped ${quoted(name)}. Orca did not close a terminal for it.`
  if (kept) text += ` ${kept} ${kept === 1 ? 'helper you kept open is' : 'helpers you kept open are'} still running.`
  if (unsure || r.helperStopError) text += ' Orca could not confirm every helper stopped.'
  return { ok: true, message: text }
}

export const closeIdleSummary = (n, group) => `Close ${n} idle ${n === 1 ? 'chat' : 'chats'}${group ? ` in ${group}` : ''}? History stays, and a closed chat can be opened again. Home Chats are not included. Orca leaves some open, such as one with open items.`

/** One line: how many closed, how many Orca said it left open with its own reason for each group, and
 *  how many it did not answer for, which may or may not have closed. */
export function closeIdleResult({ closed, already, reasons, unconfirmed, skipped = 0 }) {
  const why = new Map()
  for (const r of reasons) {
    const said = r.replace(/\s+/g, ' ').trim().replace(/\.+$/, '')
    why.set(said, (why.get(said) ?? 0) + 1)
  }
  const said = []
  // With nothing confirmed closed, "Closed 0" would claim the unanswered ones stayed open.
  if (closed || !unconfirmed) said.push(`Closed ${closed} ${closed === 1 ? 'chat' : 'chats'}.`)
  if (already) said.push(`${already} already closed.`)
  if (reasons.length) said.push(`Left ${reasons.length} open: ${[...why].map(([r, n]) => `${r} (${n})`).join('; ')}.`)
  if (unconfirmed) said.push(`Orca did not confirm ${unconfirmed}. Refresh the list to check.`)
  else if (!reasons.length && !skipped) said.push('None left open.')
  if (skipped) said.push(`Skipped ${skipped} no longer idle.`)
  return { ok: true, message: said.join(' ') }
}

export function releaseResult(r) {
  if (r.state === 'released' || r.state === 'already_released') return { ok: true, message: 'Terminal closed.' }
  if (r.state === 'release_pending') return { ok: true, message: 'Orca is still closing that terminal.' }
  if (r.state === 'retained') return { ok: false, message: 'Orca kept that terminal open, so nothing was closed.' }
  return { ok: false, message: 'Orca could not confirm the terminal closed. Check the list again.' }
}

export function keepResult(r) {
  if (r.state === 'retained') return { ok: true, message: 'Kept open.' }
  if (r.state === 'released' || r.state === 'already_released') return { ok: false, message: 'That terminal was already closed.' }
  return { ok: false, message: 'Orca did not keep that worker open.' }
}

export const CHAT_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/** From `orca bot chats --bot <name> --json`: the Home chat, else the most recent listed one.
 *  Null when there is no chat whose id has the exact expected shape. */
export function pickChat(page, botName) {
  const r = page && page.ok === true && page.result && typeof page.result === 'object' ? page.result : null
  if (!r || r.bot !== botName || !Array.isArray(r.chats)) return null
  const usable = r.chats.filter((c) => c && typeof c.id === 'string' && CHAT_ID_RE.test(c.id) && c.closed !== true)
  const at = (c) => (Number.isFinite(c.lastActivityAt) ? c.lastActivityAt : 0)
  return (usable.find((c) => c.home === true) ?? usable.sort((a, b) => at(b) - at(a))[0])?.id ?? null
}
