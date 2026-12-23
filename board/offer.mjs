// Builds the one fixed `orca bot create --offer` command from the Design a bot form. Pure: it
// never runs anything. `orca bot create --offer` works only from inside a bot's chat ("Run this
// from a bot's chat"), so Boatyard shows the exact command for you to give a bot, and Orca still
// asks you to accept the offer. Values are checked here and passed as separate arguments; they
// are never joined into a shell string except for the display text, which only quotes what is safe.
export const LIMITS = { name: 40, purpose: 200, audience: 80, never: 200 }
const LABELS = { name: 'Name', purpose: 'Purpose', audience: 'Who it works for', never: 'What it must never do' }
const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9 ._-]*$/
// Control characters, quotes (plain and curly), backtick, $, backslash and shell operators.
const BAD_TEXT = /[\u0000-\u001f\u007f-\u009f\u2028\u2029'"`$\\<>|&*\u2018\u2019\u201a\u201b\u201c\u201d\u201e\u201f]/

const refuse = (field, code, message) => ({ ok: false, field, code, message })

function check(field, raw) {
  if (typeof raw !== 'string') return refuse(field, 'empty', `${LABELS[field]} is required.`)
  const v = raw.trim()
  if (v === '') return refuse(field, 'empty', `${LABELS[field]} is required.`)
  if (v.length > LIMITS[field]) return refuse(field, 'too_long', `${LABELS[field]} is too long (${v.length} of ${LIMITS[field]} characters).`)
  if (v.startsWith('-')) return refuse(field, 'bad_start', `${LABELS[field]} cannot start with a dash.`)
  if (field === 'name' ? !NAME_RE.test(v) : BAD_TEXT.test(v)) {
    return refuse(field, 'bad_chars', field === 'name' ? 'Name can use letters, numbers, spaces, dots, dashes and underscores.' : `${LABELS[field]} cannot contain quotes, $, backticks, backslashes, shell symbols or line breaks. Use plain words.`)
  }
  return { ok: true, value: v }
}

const quote = (a) => (/^[A-Za-z0-9_./:=-]+$/.test(a) ? a : `'${a}'`)

/** form -> { ok: true, argv, command, message } or { ok: false, field, code, message }.
 *  argv is the exact argument list after `orca`; nothing else is ever run. */
export function buildOffer(form, extra = null) {
  if (!form || typeof form !== 'object') return refuse('name', 'empty', 'Fill in the form first.')
  const v = {}
  for (const field of Object.keys(LIMITS)) {
    const r = check(field, form[field])
    if (!r.ok) return r
    v[field] = r.value
  }
  const add = skillsLine(extra?.skills, extra?.packs)
  const does = add && andThen(`Never: ${v.never}`, add).length <= CARD.does ? andThen(`Never: ${v.never}`, add) : `Never: ${v.never}`
  const argv = ['bot', 'create', '--offer', '--name', v.name, '--purpose', v.purpose, '--does', does, '--reports', extra ? `Reports to ${v.audience.replace(/[.\s]+$/, '')}. ${RULES_LINE}` : `Reports to ${v.audience}`]
  const s = extra?.suggestion
  if (s && SUGGESTED.test(s.agent ?? '') && SUGGESTED.test(s.model ?? '')) argv.push('--agent', s.agent, '--model', s.model, ...(s.effort && SUGGESTED.test(s.effort) ? ['--effort', s.effort] : []))
  const command = `orca ${argv.map(quote).join(' ')}`
  const message = `Please propose a new bot to me. Run exactly this command and nothing else, then tell me to accept or decline the offer card in Orca:\n\n${command}`
  return { ok: true, argv, command, message }
}

// ---- Create from a template ----
// Same checks, more fields. name and purpose are required; the rest may be empty. `template` must
// be one of Orca's built-in ids (see BUILTIN_TEMPLATES) or empty.
const OPTIONAL = { watches: 200, does: 200, reports: 200 }
export const CREATE_LIMITS = { name: LIMITS.name, purpose: LIMITS.purpose, ...OPTIONAL }
const BUILTIN_ID = /^[a-z][a-z-]{0,39}$/
const SUGGESTED = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,100}$/

/** What Boatyard adds to every card it builds, so the bot carries the house rules from its first turn. */
export const RULES_LINE = 'Reads ~/.orca/boatyard/live/rules.md before starting any work, and follows it'
export const PROOF_LINE = 'Proves coding work in the real app before calling it done'
const andThen = (text, line) => (text ? `${text.replace(/[.\s]+$/, '')}. ${line}` : line)

// Orca's own limits on a card.
const CARD = { does: 500, watches: 300 }
const SKILL = /^[a-z0-9-]{1,64}$/
/** The sentence that lists a new bot's skills and has it add them itself; accepting the card approves it. */
export function skillsLine(names, packs = []) {
  const list = (Array.isArray(names) ? names : []).filter((n) => SKILL.test(n))
  const from = packs.filter((p) => SKILL.test(p))
  return list.length ? `Add these skills once, before other work${from.length ? ` (${from.join(', ')})` : ''}: ~/.orca/boatyard/live/add-skills ${list.join(' ')}` : ''
}

/** `extra` ({ suggestion?: { agent, model, effort }, skills?, packs?, when? }) adds the house rules, the
 *  proof requirement for a bot that writes code, a suggested agent, model and effort, and the skills the
 *  new bot adds for itself with the line saying when to use them. `skillsOnCard` says whether they fit.
 *  Without it the form is used as it is. */
export function buildCreate(form, builtinIds = null, extra = null) {
  if (!form || typeof form !== 'object') return refuse('name', 'empty', 'Fill in the form first.')
  const values = {}
  for (const f of ['name', 'purpose']) {
    const r = check(f, form[f])
    if (!r.ok) return r
    values[f] = r.value
  }
  for (const [f, max] of Object.entries(OPTIONAL)) {
    const raw = form[f]
    if (raw === undefined || raw === null || (typeof raw === 'string' && raw.trim() === '')) {
      values[f] = ''
      continue
    }
    if (typeof raw !== 'string') return refuse(f, 'bad_chars', `${f} must be text.`)
    const v = raw.trim()
    if (v.length > max) return refuse(f, 'too_long', `${f} is too long (${v.length} of ${max} characters).`)
    if (v.startsWith('-') || BAD_TEXT.test(v)) return refuse(f, 'bad_chars', `${f} cannot start with a dash or contain quotes, $, backticks, backslashes, shell symbols or line breaks.`)
    values[f] = v
  }
  const t = form.template
  if (t === undefined || t === null || t === '') values.template = ''
  else if (typeof t !== 'string' || !BUILTIN_ID.test(t) || (builtinIds && !builtinIds.includes(t))) return refuse('template', 'bad_template', 'That is not one of Orca’s built-in templates.')
  else values.template = t
  let { watches, does, reports } = values
  let skillsOnCard = false
  if (extra) {
    // A built-in template fills the fields left empty, so the proof line must not replace its job text.
    const proofInDoes = form.coding === true && (does || !values.template)
    if (proofInDoes) does = andThen(does, PROOF_LINE)
    reports = andThen(reports || (values.template ? 'Reports to you' : ''), form.coding === true && !proofInDoes ? `${PROOF_LINE}. ${RULES_LINE}` : RULES_LINE)
    const add = skillsLine(extra.skills, extra.packs)
    if (add) {
      // As with the proof line, a built-in template's own text must not be replaced.
      const when = typeof extra.when === 'string' ? extra.when.trim() : ''
      const usable = when && when.length <= 200 && !when.startsWith('-') && !BAD_TEXT.test(when)
      const all = usable ? `${when.replace(/[.\s]+$/, '')}. ${add}` : add
      if ((does || !values.template) && andThen(does, all).length <= CARD.does) {
        does = andThen(does, all)
        skillsOnCard = true
      } else if (!watches && !values.template && all.length <= CARD.watches) {
        watches = all
        skillsOnCard = true
      }
    }
  }
  const argv = ['bot', 'create', '--offer', '--name', values.name, '--purpose', values.purpose]
  const s = extra?.suggestion
  if (s && SUGGESTED.test(s.agent ?? '') && SUGGESTED.test(s.model ?? '')) {
    argv.push('--agent', s.agent, '--model', s.model)
    if (s.effort && SUGGESTED.test(s.effort)) argv.push('--effort', s.effort)
  }
  if (values.template) argv.push('--template', values.template)
  if (watches) argv.push('--watches', watches)
  if (does) argv.push('--does', does)
  if (reports) argv.push('--reports', reports)
  const command = `orca ${argv.map(quote).join(' ')}`
  return { ok: true, values, argv, command, skillsOnCard }
}
