// What counts as a chat or worker stopped at a usage limit, and what its replacement is told. Decisions
// only, no Orca calls. Nothing here reads what was said: a mention of a limit never counts.

/** Work whose title names one of these may have been stopped halfway through it, so it is left to the owner. */
export const RISKY_RE = /\b(merg\w*|deploy\w*|releas\w*|publish\w*|migrat\w*|delet\w*|send\w*|ship\w*)\b/i
/** Time for the bot's own chat to deal with a stopped worker before Boatyard does. */
export const GRACE_MS = 5 * 60_000
export const MAX_AGE_MS = 12 * 60 * 60_000
export const NAME = 'Boatyard recovery'

const DISPATCH_RE = /^ctx_[A-Za-z0-9]{1,40}$/
const TASK_RE = /^task_[A-Za-z0-9]{1,40}$/
const RUN_RE = /^run_[A-Za-z0-9]{1,40}$/

/** Orca writes times both as ISO and as `2026-01-02 03:04:05` in UTC. */
export function timeOf(value) {
  if (typeof value !== 'string') return NaN
  return Date.parse(/(Z|[+-]\d\d:?\d\d)$/.test(value) ? value : `${value.replace(' ', 'T')}Z`)
}

/** One row of `orca orchestration inbox --full --json` -> the worker Orca says hit its limit, or null.
 *  Only Orca's own notice counts: its id, its structured failure kind, and the worker it is from. */
export function workerStall(row) {
  if (!row || typeof row.id !== 'string' || !row.id.startsWith('msg_rest_') || row.type !== 'escalation') return null
  let p
  try {
    p = typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload
  } catch {
    return null
  }
  if (p?.failureKind !== 'usageLimitReached') return null
  if (!DISPATCH_RE.test(p.dispatchId ?? '') || !TASK_RE.test(p.taskId ?? '')) return null
  const from = row.from_handle ?? row.from
  if (typeof p.handle !== 'string' || from !== p.handle) return null
  const at = timeOf(row.created_at)
  if (!Number.isFinite(at)) return null
  const run = typeof row.run_id === 'string' && RUN_RE.test(row.run_id) ? row.run_id : null
  return { dispatchId: p.dispatchId, taskId: p.taskId, handle: p.handle, agent: typeof p.agent === 'string' ? p.agent : null, run, at, resetsAt: timeOf(p.resetsAt) }
}

/** When this provider has a limit that is used up and resets later than the picker would wait: that
 *  time and the start of its window. Null otherwise, also without current data. */
export function blocked(agent, usage, eff, now) {
  const u = usage[agent]
  if (!u || now - u.updatedAt > 30 * 60_000) return null
  const full = u.windows.filter((w) => w.group === null && w.used >= eff.limitPercent && w.resetsAt !== null && w.minutes && w.resetsAt - now > eff.waitMinutes * 60_000)
  if (!full.length) return null
  const last = full.reduce((a, b) => (b.resetsAt > a.resetsAt ? b : a))
  return { until: last.resetsAt, from: last.resetsAt - last.minutes * 60_000 }
}

/** A turn that ended normally ends with the agent's own message. */
export const unfinished = (entries) => Array.isArray(entries) && entries.length > 0 && !(entries.at(-1)?.kind === 'message' && entries.at(-1)?.role === 'assistant')

// One line each: these travel as a command argument.
const CHECK = 'Before any merge, deploy, release, publish, send or delete, check the real system to see whether it already happened, and never repeat it. If you cannot tell, ask your owner.'
const RULES = 'This work has now changed provider once, so do not change it again. Never use paid overage or a manual usage reset.'

export function workerBrief({ run, taskId, dispatchId, agent, was, model, effort }) {
  return [
    `Boatyard stopped a worker of yours that hit the ${was} usage limit (Dispatch ${dispatchId}, task ${taskId}); Orca confirmed its process exited.`,
    `Carry on from where it stopped, with one worker only. First run \`orca orchestration run-use --id ${run}\`, then \`orca orchestration task-list --run ${run}\`: if the task already has a newer Dispatch or is completed, start nothing.`,
    `Otherwise run \`orca orchestration worker-read --dispatch ${dispatchId}\` to see how far it got, then \`orca orchestration worker-start --task ${taskId} --retry-of ${dispatchId} --agent ${agent} --model ${model}${effort ? ` --effort ${effort}` : ''}\`.`,
    'Its changes are still in its workspace. Then tell the worker what is already done.',
    CHECK,
    RULES
  ].join(' ')
}

export const chatBrief = ({ chat, was }) =>
  [
    `Boatyard closed a chat of yours that stopped at the ${was} usage limit, so nothing else is working on this.`,
    `Read it with \`orca agent read orca_session_id:${chat} --limit 100\` and carry on from where it stopped. Check \`orca bot work list\` first and start no worker for work that already has one. If another chat already carries this on, say so and do nothing.`,
    CHECK,
    RULES
  ].join(' ')

export const wakeBrief = (was) =>
  [`The ${was} usage limit that stopped your last turn has reset. Carry on from where you stopped.`, 'Check `orca bot work list` first: if a replacement or another chat already has the work, say so and do nothing else.', CHECK].join(' ')
