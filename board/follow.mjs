// "Switch model by usage": whether an opted-in bot's default should change now. Decisions only, no Orca
// calls. Anything that cannot be known keeps the bot as it is.
import { TYPE_NAMES, avoided, parseModel, pick, resolveRoute, standing } from '../bundled/pick.mjs'

export const FOLLOW_TYPES = ['small', 'normal', 'complex', 'hard']
export const SWITCH_GAP = 20

/** The roles Boatyard ships that do the heavier work. The Janitor's card fixes its own model. */
const COMPLEX_ROLES = ['engineering lead', 'bug fixer', 'security', 'shipwright']

/** The type of work a bot starts with, or null for a bot that is never offered the switch. */
export function roleType(name) {
  const n = String(name).trim().toLowerCase()
  if (n === 'janitor') return null
  return COMPLEX_ROLES.includes(n) ? 'complex' : 'normal'
}

const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase()

/** The ids of private bots. `folders`: { slug, id, name } per bot folder. Null when a private name
 *  matches no bot: it could be any of them, so none is changed. */
export function privateIds(listed, folders, names) {
  const out = new Set()
  for (const n of names) {
    const hits = [...listed, ...folders].filter((b) => b.id && (same(b.name, n) || same(b.slug, n) || b.id === n))
    if (!hits.length) return null
    for (const b of hits) out.add(b.id)
  }
  return out
}

const keep = (note) => ({ change: false, note })

/**
 * input: { type, agent (the bot's now), model (the one Boatyard last set, or null), switchedAt (the
 * last change of provider), models (readModels), usage (readUsage), eff (effective), now, open (whether
 * the bot has an open Home Chat, and any open chat; taken as yes until read) }
 * -> { change: false, note, waits? } | { change: true, agent, model, effort, why }
 */
export function decide({ type, agent, model = null, switchedAt = null, held = false, models, usage, eff, now, open = { home: true, any: true } }) {
  if (!FOLLOW_TYPES.includes(type)) return keep('its type of work is not recognised')
  if (!agent) return keep('Orca does not report its agent')
  if (!Object.keys(models).length) return keep('Orca listed no models')
  const signedOut = usage[agent]?.signedOut === true
  // A failed listing would look like a provider that cannot be used.
  if (!signedOut && !models[agent]) return keep(`Orca did not list the models of ${agent}`)

  const best = pick({ type, models, usage, eff, now })
  if (!best.ok) return keep('no model is available for this type of work')
  if (best.waitUntil) return keep('the model it would switch to is at its limit')
  const theirs = standing({ agent: best.agent, model: best.model, ...parseModel(best.model) }, usage, eff, now)
  if (!theirs.known) return keep(`there is no current usage data for ${best.agent}`)

  const running = model
    ? { agent, model, ...parseModel(model) }
    : (eff.routes[type].map((e) => resolveRoute(e, models)).find((c) => c?.agent === agent) ?? resolveRoute(`${agent}:*`, models))
  let mine = null
  if (!signedOut) {
    mine = standing(running, usage, eff, now)
    if (!mine.known && !mine.held) return keep(`there is no current usage data for ${agent}`)
  }
  // A wait the picker would sit out is not reason enough to move.
  const atLimit = Boolean(mine) && mine.waitMs > eff.waitMinutes * 60_000
  const pastWeek = mine?.held ? `${mine.held.agent} is at ${Math.round(mine.held.used)}% of its week` : null
  const change = (why) => ({ change: true, agent: best.agent, model: best.model, effort: best.effort, why })
  // Past the weekly line or turned off, short of the hard limit: a change must not move an open chat,
  // which is the owner's choice on Status. A new provider reaches the Home Chat; a new model, every one.
  const paused = pastWeek ?? (eff.avoid.includes(agent) ? `${agent} is turned off` : null)
  if (paused && !signedOut && !atLimit && open[best.agent === agent ? 'any' : 'home']) {
    return { ...keep(`${paused}, and it has an open chat there, so it stays until you choose on Status`), waits: true }
  }

  if (best.agent !== agent) {
    if (signedOut) return change(`${agent} is signed out`)
    if (atLimit) return change(`${agent} is ${mine.note}`)
    // Past the weekly line it is not a default, however little room the other has.
    if (pastWeek) return change(pastWeek)
    if (theirs.tight) return keep(`${best.agent} is nearly full too: ${theirs.note}`)
    if (mine.tight) return change(`${agent} is nearly full: ${mine.note}`)
    if (held) return keep(`it stays on ${agent}, which was chosen by hand, until that is nearly full`)
    const gap = theirs.weekLeft != null && mine.weekLeft != null ? theirs.weekLeft - mine.weekLeft : null
    if (gap === null || gap < SWITCH_GAP) return keep(`${best.agent} does not have ${SWITCH_GAP} points more of its week left than ${agent}`)
    return change(`${best.agent} has ${Math.floor(gap)} points more of its week left than ${agent}`)
  }

  // The same provider. A newer or different model alone is never a reason.
  if (pastWeek && !atLimit) return change(pastWeek)
  if (held) return keep(`it stays on ${agent}, which was chosen by hand, until that is nearly full`)
  if (!model) return change(`it is the model to use for ${TYPE_NAMES[type]} right now, from your Defaults list`)
  if (best.model === model) return keep('its model is still the one for this work')
  if (!models[agent].some((m) => m.id === model)) return change(`Orca no longer lists ${model}`)
  if (avoided(running, eff.avoid)) return change(`you set ${model} never to be used`)
  if (atLimit) return change(`${model} is ${mine.note}`)
  return keep(`it stays on ${model}, because a different model alone is not a reason to change`)
}
