// The Boatyard model picker. One file, no dependencies: it runs with Orca's own Node, and the
// plugin imports the same functions. It reads `orca agent models` and `orca account list`, keeps
// only percentages, reset times and status from the second, and prints one choice with its reason.
import { execFile } from 'node:child_process'
import { readFileSync, realpathSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const TYPES = ['small', 'normal', 'complex', 'hard', 'review']
export const TYPE_NAMES = { small: 'small work', normal: 'normal work', complex: 'complex work', hard: 'a hard decision', review: 'a review' }
/** Never chosen unless the route names them. */
const RESERVED = ['carbon', 'orchestrator']
/** The one model of a reserved family that routine work may use. */
const ROUTINE = ['gemini-pro-orchestrator-neon']
const reserved = (model, family) => RESERVED.includes(family) && !ROUTINE.includes(model)
const STALE_MS = 30 * 60 * 1000
/** A week this used is not picked by default until the owner allows it. */
export const WEEKLY_PERCENT = 80
/** A short (5-hour) window this used is nearly full: parallel work can finish it within minutes. */
const SHORT_PERCENT = 70
const AGENT_RE = /^[a-z][a-z0-9-]{0,39}$/
const MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,100}$/
const ROUTE_RE = /^([a-z][a-z0-9-]{0,39}):([A-Za-z0-9._/-]{1,100}|\*)(?:@([a-z]{1,12}))?$/

const PROJECT_RE = /^[^[\]:\u0000-\u001f\u007f\u2028\u2029]{1,40}$/

export const isRoute = (s) => typeof s === 'string' && ROUTE_RE.test(s)

// ---- defaults and the owner's changes ----
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
/** settings.json as it was parsed: usable only as an object whose known entries have the right shape. */
export const isSettings = (s) =>
  isObject(s) && ['rules', 'ruleSeen', 'routes', 'packs', 'charts', 'projects'].every((k) => s[k] === undefined || isObject(s[k])) && ['avoid', 'privateBots', 'ownRules'].every((k) => s[k] === undefined || Array.isArray(s[k]))
export const SETTINGS_WARNING = 'your settings.json could not be read, so the defaults were used. Fix or remove that file'

/** The owner's project names, each with its other spellings, from their settings. */
export function projectNames(settings) {
  const out = {}
  for (const [name, others] of Object.entries(isObject(settings?.projects) ? settings.projects : {})) {
    if (PROJECT_RE.test(name)) out[name] = (Array.isArray(others) ? others : []).filter((x) => typeof x === 'string' && PROJECT_RE.test(x))
  }
  return out
}

/** The shipped defaults with the owner's changes on top. `settings` holds only changes. */
export function effective(defaults, settings) {
  const s = settings && typeof settings === 'object' ? settings : {}
  const rules = defaults.rules.map((r) => {
    const mine = s.rules?.[r.id]
    if (typeof mine !== 'string') return { ...r, changed: false }
    // `ruleSeen` is the shipped text the owner last had in front of them for a rule they changed. Without
    // it (changed before it was kept) all that can be said is that the two differ.
    const seen = s.ruleSeen?.[r.id]
    return { ...r, text: mine, changed: true, ...(seen === r.text || mine === r.text ? {} : { shippedNow: r.text, shippedMoved: typeof seen === 'string' }) }
  })
  const routes = {}
  for (const t of TYPES) {
    const mine = Array.isArray(s.routes?.[t]) ? s.routes[t].filter(isRoute) : []
    routes[t] = mine.length ? mine : defaults.routes[t]
  }
  const packs = {}
  for (const [id, shipped] of Object.entries(defaults.packs ?? {})) {
    const mine = s.packs?.[id]
    packs[id] = Array.isArray(mine) ? mine.filter((x) => typeof x === 'string') : shipped
  }
  const setups = (defaults.setups ?? []).map((x) => {
    const mine = s.charts?.[x.id]
    return typeof mine === 'string' ? { ...x, chart: mine, changed: true } : { ...x, changed: false }
  })
  const number = (key) => (Number.isFinite(s[key]) && s[key] >= 0 ? s[key] : defaults[key])
  const list = (key, fallback) => (Array.isArray(s[key]) ? s[key].filter((x) => typeof x === 'string') : fallback)
  return { rules, routes, packs, setups, projects: projectNames(s), waitMinutes: number('waitMinutes'), shortPercent: number('shortPercent') ?? SHORT_PERCENT, aheadPoints: number('aheadPoints'), weeklyPercent: number('weeklyPercent') ?? WEEKLY_PERCENT, limitPercent: number('limitPercent'), avoid: list('avoid', defaults.avoid), privateBots: list('privateBots', []), ownRules: list('ownRules', []), cleanChatNames: s.cleanChatNames === true, itemCheck: s.itemCheck === true }
}

/** The house rules as the text every bot reads. */
export function renderRules(eff, pickerCommand, addCommand) {
  const on = eff.rules.filter((r) => r.text.trim() !== '')
  const lines = ['# House rules', '', 'Written by Boatyard from its defaults and your changes. Change them in Boatyard, Bots, Defaults: edits to this file are overwritten.', '', '## Every bot', '', ...on.filter((r) => !r.coding && !r.skill).map((r) => `- ${r.text}`)]
  const names = Object.entries(eff.projects ?? {}).map(([name, others]) => (others.length ? `${name} (not ${others.join(' or ')})` : name))
  if (names.length) lines.push(`- Your owner’s project names, spelled exactly so: ${names.join(', ')}.`)
  const skills = on.filter((r) => r.skill)
  if (skills.length) lines.push('', '## Core skills, if you have them', '', 'When a line applies, load that skill before going on. Knowing its name is not enough.', '', ...skills.map((r) => `- ${r.text}`))
  const coding = on.filter((r) => r.coding)
  if (coding.length) lines.push('', '## Bots that write code', '', ...coding.map((r) => `- ${r.text}`))
  if (eff.ownRules.length) lines.push('', '## Your owner’s own rules', '', 'Every bot follows these too.', '', ...eff.ownRules.map((r) => `- ${r}`))
  if (eff.privateBots.length) lines.push('', '## Private bots', '', `Leave these out of any checkup: ${eff.privateBots.join(', ')}.`)
  lines.push('', '## Picking a model', '', '- Before starting a worker, run the model picker and use its agent, model and effort. Say its reason if asked.',
    '- Never use paid overage or a manual usage reset. Change provider at most once in one task.',
    `- A provider at ${eff.weeklyPercent ?? WEEKLY_PERCENT}% or more of its week is not a default: the picker leaves it out until your owner allows it. When your owner names that provider or one of its models, use it. By hand, leave it out too.`, '', '```sh', pickerCommand, '```', '',
    'Types: `small`, `normal`, `complex`, `hard` (a hard decision), `review` (add `--author-provider` and `--author-model`).',
    'For work already running, add `--current <agent>`, and `--switched` if it has changed provider once.',
    'If the command cannot run, apply the same order by hand: read `defaults.json` beside this file and `orca agent models`.')
  if (addCommand) {
    lines.push('', '## Adding skills, only if your own SOUL.md gives an add-skills command', '',
      'Ignore this section otherwise. The owner approved that command with your card, so run it once, with exactly the names it lists, from your own bot folder, when your owner first gives you work and before doing it.',
      'The skills are listed from your next turn. Until then, read `skills/<name>/SKILL.md` in your bot folder for the ones the work needs.',
      'If it fails or is refused, say so in one line and ask the owner to use Add chosen skills in Boatyard, Bots. Do not try another way.', '', '```sh', addCommand, '```')
  }
  return lines.join('\n') + '\n'
}

// ---- models ----
/** `orca agent models --json` result -> { agent -> [{ id, isDefault, efforts }] }. A failed listing is left out. */
export function readModels(result) {
  const out = {}
  for (const row of Array.isArray(result) ? result : []) {
    if (!row || !AGENT_RE.test(row.agent ?? '') || row.error || !Array.isArray(row.models)) continue
    const models = row.models
      .filter((m) => m && MODEL_RE.test(m.id ?? ''))
      .map((m) => ({ id: m.id, isDefault: m.isDefault === true, efforts: (Array.isArray(m.efforts) ? m.efforts : []).map((e) => (typeof e === 'string' ? e : e?.value ?? e?.id)).filter(Boolean) }))
    if (models.length) out[row.agent] = models
  }
  return out
}

/** A model id -> its family, maker and version, read from the name so new versions keep working. */
export function parseModel(id) {
  let m = /^claude-([a-z]+)-(\d{1,2})(?:-(\d{1,2}))?(?:-\d{6,})?$/.exec(id)
  if (m) return { family: m[1], vendor: 'anthropic', version: [Number(m[2]), Number(m[3] ?? 0)] }
  m = /^gpt-(\d+(?:\.\d+)*)-([a-z]+)$/.exec(id)
  if (m) return { family: m[2], vendor: 'openai', version: m[1].split('.').map(Number) }
  m = /^gemini-(?:pro-)?orchestrator(?:-([a-z]+))?$/.exec(id)
  if (m) return { family: 'orchestrator', vendor: 'google', version: [] }
  m = /^gemini-(?:(\d+(?:\.\d+)*)-)?([a-z]+)$/.exec(id)
  if (m) return { family: m[2], vendor: 'google', version: m[1] ? m[1].split('.').map(Number) : [] }
  const vendor = /^(claude|opus|sonnet|haiku|fable)/.test(id) ? 'anthropic' : /^(gpt|o\d)/.test(id) ? 'openai' : /^gemini/.test(id) ? 'google' : /^grok/.test(id) ? 'xai' : null
  return { family: null, vendor, version: [] }
}

const newer = (a, b) => {
  for (let i = 0; i < Math.max(a.length, b.length); i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (b[i] ?? 0) - (a[i] ?? 0)
  return 0
}

/** The model a route entry means on this computer: the newest of its family, or null. */
export function resolveRoute(entry, models) {
  const m = ROUTE_RE.exec(entry)
  if (!m) return null
  const [, agent, want, effort] = m
  const list = models[agent]
  if (!list) return null
  let hit = null
  const open = (x) => !reserved(x.id, parseModel(x.id).family)
  // An agent may list models with none marked as its default: then the first one it lists.
  if (want === '*') hit = list.find((x) => x.isDefault && open(x)) ?? list.find(open) ?? null
  else
    // The family first, so a short alias such as `sonnet` never wins over the newest versioned id.
    hit =
      list.map((x) => ({ x, p: parseModel(x.id) })).filter((c) => c.p.family === want).sort((a, b) => newer(a.p.version, b.p.version))[0]?.x ??
      list.find((x) => x.id === want) ??
      null
  if (!hit) return null
  return { agent, model: hit.id, effort: effort && hit.efforts.includes(effort) ? effort : null, ...parseModel(hit.id), untested: agent === 'cursor' || agent === 'grok' }
}

// ---- usage: reduced at the point of reading ----
const windowOf = (w, kind, group = null) =>
  w && Number.isFinite(w.usedPercent)
    ? { kind, group, used: Math.min(100, Math.max(0, w.usedPercent)), resetsAt: Number.isFinite(w.resetsAt) ? w.resetsAt : null, minutes: Number.isFinite(w.windowMinutes) ? w.windowMinutes : null }
    : null

/** `orca account list --json` result -> { agent -> { signedOut, updatedAt, windows } }. Nothing else
 *  from that answer (emails, ids, organisation names, plans, spend) is kept. */
export function readUsage(result) {
  const out = {}
  const limits = result?.rateLimits ?? {}
  for (const [key, p] of Object.entries(limits)) {
    if (!p || typeof p !== 'object' || !('provider' in p)) continue
    const agent = key === 'opencodeGo' ? 'opencode' : key
    if (!AGENT_RE.test(agent)) continue
    let windows = []
    if (p.status === 'ok') {
      const buckets = Array.isArray(p.buckets) ? p.buckets : []
      windows = buckets.length
        ? buckets.map((b) => windowOf(b, b?.windowMinutes > 1000 ? 'weekly' : 'session', /gemini/i.test(b?.group ?? '') ? 'google' : 'other'))
        : [windowOf(p.session, 'session'), windowOf(p.weekly, 'weekly'), windowOf(p.monthly, 'monthly'), windowOf(p.fableWeekly, 'weekly', 'fable')]
    }
    out[agent] = { signedOut: p.usageMetadata?.failureKind === 'missing-credentials', updatedAt: Number.isFinite(p.updatedAt) ? p.updatedAt : 0, windows: windows.filter(Boolean) }
  }
  const codex = result?.codex
  if (codex && Array.isArray(codex.accounts) && codex.accounts.length === 0 && codex.systemDefault?.hasAuth === false) out.codex = { signedOut: true, updatedAt: 0, windows: [] }
  return out
}

const inHours = (ms) => {
  const h = ms / 3_600_000
  return h < 1 ? `${Math.max(1, Math.round(ms / 60_000))} min` : h < 48 ? `${Math.round(h)} h` : `${Math.round(h / 24)} d`
}

// ---- the weekly line: what the owner decided, kept by the plugin in weekly.json ----
const HOUR = 60 * 60 * 1000

/** weekly.json -> { choices: { key: { choice, until } } }. No file, or one that cannot be read, is no
 *  choice, so a provider past the line stays held. */
export function readChoices(path) {
  try {
    const value = JSON.parse(readFileSync(path, 'utf8'))
    if (isObject(value?.choices)) return value.choices
  } catch {}
  return {}
}

/** One provider's week, or one of its own weeks: `codex`, `antigravity:google`, `claude:fable`. */
export const weeklyKey = (agent, group) => (group === null || group === undefined ? agent : `${agent}:${group}`)

/** The owner's choice for this window, while it lasts: until the window it was made in resets. An
 *  early reset starts a window that ends later, so it ends the choice too. */
export function choiceFor(choices, key, resetsAt, now) {
  const c = choices?.[key]
  if (!c || (c.choice !== 'allow' && c.choice !== 'off') || !Number.isFinite(c.until) || now >= c.until) return null
  return resetsAt !== null && resetsAt > c.until + HOUR ? null : c.choice
}

/** Every week at or past the line now, whatever the owner chose. A reading older than half an hour
 *  still counts until its reset: use only grows inside a window. */
export function pastLine(usage, eff, now) {
  const line = eff.weeklyPercent ?? WEEKLY_PERCENT
  const out = []
  for (const [agent, u] of Object.entries(usage)) {
    const fresh = now - u.updatedAt <= STALE_MS
    for (const w of u.windows) {
      if (w.kind !== 'weekly' || w.used < line || (w.resetsAt === null ? !fresh : w.resetsAt <= now)) continue
      const key = weeklyKey(agent, w.group)
      if (out.some((x) => x.key === key)) continue
      out.push({ key, agent, group: w.group, used: w.used, resetsAt: w.resetsAt, choice: choiceFor(eff.choices, key, w.resetsAt, now) })
    }
  }
  return out
}

const appliesTo = (group, c) => (group === 'fable' ? c.family === 'fable' : group === null || (group === 'google') === (c.vendor === 'google'))

/** The week that keeps this model from being picked, or null. */
export function heldBy(candidate, usage, eff, now) {
  const own = usage[candidate.agent]
  if (!own) return null
  return pastLine({ [candidate.agent]: own }, eff, now).find((h) => h.choice !== 'allow' && appliesTo(h.group, candidate)) ?? null
}

/** Where one model stands: ready, saved for later, at its limit, or unknown; and `held` when the
 *  weekly line keeps it from being picked. */
export function standing(candidate, usage, eff, now) {
  const held = heldBy(candidate, usage, eff, now)
  return { ...room(candidate, usage, eff, now), ...(held ? { held } : {}) }
}

function room(candidate, usage, eff, now) {
  const u = usage[candidate.agent]
  const fresh = u && now - u.updatedAt <= STALE_MS
  const windows = (fresh ? u.windows : [])
    .filter((w) => appliesTo(w.group, candidate))
    .filter((w) => w.resetsAt === null || w.resetsAt > now)
  if (!windows.length) return { known: false, saved: false, waitMs: 0, note: 'no current usage data, so chosen on fit alone' }
  const full = windows.filter((w) => w.used >= eff.limitPercent)
  if (full.length) {
    const until = full.every((w) => w.resetsAt !== null) ? Math.max(...full.map((w) => w.resetsAt)) : null
    return { known: true, saved: false, waitMs: until === null ? Infinity : until - now, until, note: until === null ? 'at its limit, reset time unknown' : `at its limit for ${inHours(until - now)}` }
  }
  // The short window fills fast and stops running work, so it counts long before it reads full.
  const short = windows.filter((w) => w.kind === 'session').sort((a, b) => b.used - a.used)[0]
  const tight = Boolean(short) && short.used >= (eff.shortPercent ?? SHORT_PERCENT)
  const shortNote = tight ? `${short.minutes === 300 ? '5-hour' : 'short'} limit ${Math.round(short.used)}% used` : ''
  // How far a window's use is ahead of the share of it already gone.
  const lead = (w) => (w.resetsAt !== null && w.minutes ? w.used - 100 * (1 - (w.resetsAt - now) / (w.minutes * 60_000)) : -Infinity)
  // Fable has a weekly window of its own beside Claude's, and either one can be the tighter.
  const longs = windows.filter((w) => w.kind !== 'session')
  const long = longs.find((w) => w.group === 'fable' && lead(w) > lead(longs[0])) ?? longs[0]
  if (!long) return { known: true, saved: false, tight, waitMs: 0, note: shortNote || `session ${Math.round(windows[0].used)}% used` }
  // Saved for later: used more than `aheadPoints` ahead of the share of the window already gone.
  const saved = lead(long) > eff.aheadPoints
  return { known: true, saved, tight, waitMs: 0, weekLeft: long.kind === 'weekly' ? 100 - long.used : null, note: `${shortNote ? `${shortNote}, ` : ''}${long.group === 'fable' ? 'Fable ' : ''}${long.kind} ${Math.round(long.used)}% used${long.resetsAt === null ? '' : `, resets in ${inHours(long.resetsAt - now)}`}` }
}

/** When every usable choice is ahead of the clock, this much more of a week left beats the order. */
export const WEEK_LEFT_GAP = 20

/** Only some Claude plans include Fable; on the others each request bills usage credits. So it is
 *  picked only while Orca reports a Fable window for this account. */
export const unbacked = (c, usage, now) =>
  c.agent === 'claude' && /(^|-)fable(-|$)/.test(c.model) && !(usage.claude && now - usage.claude.updatedAt <= STALE_MS && usage.claude.windows.some((w) => w.group === 'fable'))

const resolveId = (agent, x) => ({ agent, model: x.id, effort: null, ...parseModel(x.id), untested: agent === 'cursor' || agent === 'grok' })

export const avoided = (c, avoid) => avoid.some((a) => a === c.agent || a === c.model || a === `${c.agent}:${c.family}`)

/**
 * input: { type, models (readModels), usage (readUsage), eff (effective), now,
 *          author?: { agent, model }, current?: agent, switched?: boolean, exclude?: agent[] }
 * -> { ok: true, agent, model, effort, waitUntil, reason } | { ok: false, availableAt, reason }
 */
export function pick({ type, models, usage, eff, now, author = null, current = null, switched = false, exclude = [] }) {
  if (!TYPES.includes(type)) return { ok: false, availableAt: null, reason: `Unknown type of work. Use one of: ${TYPES.join(', ')}.` }
  const usable = (agent) => Boolean(models[agent]) && !usage[agent]?.signedOut && !exclude.includes(agent)
  let routed = eff.routes[type].map((e) => resolveRoute(e, models)).filter(Boolean)
  // Nothing in the route is installed: any listed agent's own default, rather than nothing.
  if (!routed.some((c) => usable(c.agent))) routed = [...routed, ...Object.keys(models).map((a) => resolveRoute(`${a}:*`, models)).filter(Boolean).map((c) => ({ ...c, outside: true }))]
  const seen = new Set()
  const all = routed.filter((c) => usable(c.agent) && !avoided(c, eff.avoid) && !unbacked(c, usage, now) && !seen.has(`${c.agent} ${c.model}`) && seen.add(`${c.agent} ${c.model}`))
  const rated = all.map((c, order) => ({ ...c, order, s: standing(c, usage, eff, now) }))
  const limitMs = eff.waitMinutes * 60_000
  const usableNow = (c) => c.s.waitMs <= limitMs && !c.s.held
  const open = rated.filter(usableNow)

  let pool = open
  let label = ''
  let noOther = false // a review where the author's model is all there is
  let blocked = rated
  if (type === 'review' && author) {
    // With no model given, the two single-maker agents still say who made the author.
    const vendor = author.model ? parseModel(author.model).vendor : ({ claude: 'anthropic', codex: 'openai' }[author.agent] ?? null)
    pool = open.filter((c) => c.agent !== author.agent && (vendor === null || c.vendor !== vendor))
    if (!pool.length) {
      // Any other model the provider lists, not only those in the review order.
      const theirs = author.model ? parseModel(author.model) : null
      const sameModel = (c) => c.model === author.model || Boolean(theirs?.family && c.model === theirs.family)
      const listed = Object.keys(models)
        .filter((a) => usable(a) && (!author.agent || a === author.agent))
        .flatMap((a) =>
          [...models[a]]
            .sort((x, y) => Number(parseModel(y.id).family !== null) - Number(parseModel(x.id).family !== null) || Number(y.isDefault) - Number(x.isDefault))
            .map((x) => resolveId(a, x))
        )
        .filter((c) => !reserved(c.model, c.family) && !avoided(c, eff.avoid) && !unbacked(c, usage, now))
      const routedSame = rated.filter((c) => !sameModel(c))
      const extra = listed.filter((c) => !sameModel(c) && !rated.some((r) => r.agent === c.agent && r.model === c.model)).map((c, i) => ({ ...c, order: rated.length + i, s: standing(c, usage, eff, now) }))
      const others = [...routedSame, ...extra]
      noOther = Boolean(author.model) && !others.length && listed.every(sameModel)
      pool = others.filter(usableNow)
      blocked = others
      label = 'same provider as the author, a different model: no other provider is usable now'
    }
  }
  if (current) {
    const same = pool.filter((c) => c.agent === current)
    if (same.length) pool = same
    else if (switched) pool = []
  }
  // Ready first, then saved for later, then a nearly full short window, then a short wait; the route order decides within each.
  const tier = (c) => (c.s.held ? 5 : c.s.waitMs > limitMs ? 4 : c.s.waitMs > 0 ? 3 : c.s.tight ? 2 : c.s.saved ? 1 : 0)
  const ordered = [...pool].sort((a, b) => tier(a) - tier(b) || a.order - b.order)
  let best = ordered[0]
  // Nothing is ready and everything is ahead: the order alone would ignore how much each has left.
  let roomier = false
  if (type !== 'review' && best && tier(best) === 1 && best.s.weekLeft != null) {
    const ahead = ordered.filter((c) => tier(c) === 1 && c.s.weekLeft != null)
    const most = Math.max(...ahead.map((c) => c.s.weekLeft))
    if (most - best.s.weekLeft >= WEEK_LEFT_GAP) {
      best = ahead.find((c) => most - c.s.weekLeft < WEEK_LEFT_GAP)
      roomier = true
    }
  }

  const skipped = []
  for (const agent of [...new Set(rated.map((c) => c.agent))]) {
    // The agent's best entry: one model's own limit does not make the whole agent skipped.
    const c = rated.filter((x) => x.agent === agent).sort((a, b) => tier(a) - tier(b))[0]
    if (best && agent === best.agent) continue
    if (c.s.held) skipped.push(`${agent}: week ${Math.round(c.s.held.used)}% used${c.s.held.resetsAt === null ? '' : `, resets in ${inHours(c.s.held.resetsAt - now)}`}, ${c.s.held.choice === 'off' ? 'your owner keeps it off' : `past the ${eff.weeklyPercent ?? WEEKLY_PERCENT}% line until your owner allows it`}`)
    else if (c.s.waitMs > limitMs) skipped.push(`${agent}: ${c.s.note}`)
    else if (c.s.tight) skipped.push(`${agent}: ${c.s.note}, nearly full`)
    else if (c.s.saved) skipped.push(`${agent}: ${c.s.note}, saved for later`)
  }
  const noFable = routed.find((c) => usable(c.agent) && !avoided(c, eff.avoid) && unbacked(c, usage, now))
  if (noFable) skipped.push(`${noFable.model}: Orca reports no Fable window for this account, so it could bill usage credits`)
  for (const agent of Object.keys(usage)) if (usage[agent].signedOut && models[agent]) skipped.push(`${agent}: signed out`)

  if (!best) {
    if (noOther) return { ok: false, availableAt: null, reason: 'The only model listed here is the author’s own, so there is no different model to review with.' }
    const freeAt = (c) => (c.s.held ? c.s.held.resetsAt : c.s.until)
    const times = blocked.filter((c) => Number.isFinite(freeAt(c))).map(freeAt)
    const availableAt = times.length ? Math.min(...times) : null
    const atLimit = blocked.length && blocked.every((c) => c.s.waitMs > limitMs)
    const held = blocked.length && blocked.some((c) => c.s.held) && blocked.every((c) => !usableNow(c))
    const why = current && switched ? 'This task has already changed provider once.' : held ? 'Every usable model is at its limit or held at the weekly line. Ask your owner: they can allow it on Boatyard’s Usage page, or name a provider.' : atLimit ? 'Every usable model is at its limit.' : 'No installed and signed-in agent has a model to offer.'
    return { ok: false, availableAt, reason: [why, availableAt ? `Next one in ${inHours(availableAt - now)}.` : '', skipped.join('; ')].filter(Boolean).join(' ') }
  }
  const notes = [
    best.outside ? 'not in your model order, so its own default, untested' : `first fit for ${TYPE_NAMES[type]}`,
    `${best.agent} ${best.s.note}${roomier ? ', ahead of the clock like the rest but with more of its week left' : best.s.tight ? ', nearly full but nothing better is usable' : best.s.saved ? ', ahead of the clock but nothing better is usable' : ''}`,
    best.untested ? 'untested provider' : '',
    label,
    best.s.waitMs > 0 ? `wait ${inHours(best.s.waitMs)} first` : '',
    skipped.length ? `skipped ${skipped.join('; ')}` : ''
  ]
  return { ok: true, agent: best.agent, model: best.model, effort: best.effort, waitUntil: best.s.waitMs > 0 ? best.s.until : null, reason: notes.filter(Boolean).join('; ') + '.' }
}

// ---- command line ----
const readJson = (path) => {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return null
  }
}

/** The owner's changes. No file is no changes; a file that cannot be used is reported as broken. */
export function readSettings(path) {
  let text
  try {
    text = readFileSync(path, 'utf8')
  } catch (e) {
    return { value: {}, broken: e?.code !== 'ENOENT' }
  }
  try {
    const value = JSON.parse(text.replace(/^\uFEFF/, ''))
    if (isSettings(value)) return { value, broken: false }
  } catch {}
  return { value: {}, broken: true }
}

/** One fixed Orca command. Its output never reaches an error message. */
export function orcaResult(args, run = execFile) {
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  return new Promise((resolve) => {
    run(env.ORCA_CLI_COMMAND || 'orca', args, { env, timeout: 60_000, maxBuffer: 20 * 1024 * 1024, windowsHide: true }, (error, stdout) => {
      if (error) return resolve(null)
      try {
        const page = JSON.parse(stdout)
        resolve(page?.ok === true ? page.result : null)
      } catch {
        resolve(null)
      }
    })
  })
}

export function parseArgs(argv) {
  const out = { type: null, author: null, current: null, switched: false, exclude: [], json: false }
  const author = {}
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--type') out.type = argv[++i]
    else if (a === '--author-provider') author.agent = argv[++i]
    else if (a === '--author-model') author.model = argv[++i]
    else if (a === '--current') out.current = argv[++i]
    else if (a === '--switched') out.switched = true
    else if (a === '--exclude') out.exclude.push(...String(argv[++i]).split(','))
    else if (a === '--json') out.json = true
    else if (!a.startsWith('-') && !out.type) out.type = a
  }
  if (author.agent || author.model) out.author = { agent: author.agent ?? null, model: author.model ?? null }
  return out
}

export const format = (r) =>
  r.ok ? [`agent: ${r.agent}`, `model: ${r.model}`, `effort: ${r.effort ?? 'default'}`, ...(r.waitUntil ? [`wait until: ${new Date(r.waitUntil).toISOString()}`] : []), `why: ${r.reason}`].join('\n') : `nothing available\nwhy: ${r.reason}${r.availableAt ? `\navailable at: ${new Date(r.availableAt).toISOString()}` : ''}`

export async function main(argv, { run = execFile, dir = dirname(fileURLToPath(import.meta.url)), now = Date.now() } = {}) {
  const args = parseArgs(argv)
  const defaults = readJson(join(dir, 'defaults.json'))
  if (!defaults) return { code: 2, text: 'defaults.json is missing beside the picker.' }
  const mine = readSettings(join(dir, '..', 'settings.json'))
  const eff = { ...effective(defaults, mine.value), choices: readChoices(join(dir, '..', 'weekly.json')) }
  const [listed, accounts] = await Promise.all([orcaResult(['agent', 'models', '--json'], run), orcaResult(['account', 'list', '--json'], run)])
  if (!listed) return { code: 2, text: 'Orca did not list any models, so nothing can be picked.' }
  const result = pick({ ...args, models: readModels(listed), usage: accounts ? readUsage(accounts) : {}, eff, now })
  if (args.json) return { code: result.ok ? 0 : 1, text: JSON.stringify(mine.broken ? { ...result, warning: SETTINGS_WARNING } : result) }
  return { code: result.ok ? 0 : 1, text: format(result) + (mine.broken ? `\nwarning: ${SETTINGS_WARNING}` : '') }
}

const invoked = (() => {
  try {
    return Boolean(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
  } catch {
    return false
  }
})()
if (invoked) {
  const { code, text } = await main(process.argv.slice(2))
  process.stdout.write(text + '\n')
  process.exitCode = code
}
