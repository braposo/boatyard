// Builds the one fixed `orca bot create --offer` command from the Design a bot form. Pure: it
// never runs anything. `orca bot create --offer` works only from inside a bot's chat ("Run this
// from a bot's chat"), so Watchbuoy shows the exact command for you to give a bot, and Orca still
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
export function buildOffer(form) {
  if (!form || typeof form !== 'object') return refuse('name', 'empty', 'Fill in the form first.')
  const v = {}
  for (const field of Object.keys(LIMITS)) {
    const r = check(field, form[field])
    if (!r.ok) return r
    v[field] = r.value
  }
  const argv = ['bot', 'create', '--offer', '--name', v.name, '--purpose', v.purpose, '--does', `Never: ${v.never}`, '--reports', `Reports to ${v.audience}`]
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

export function buildCreate(form, builtinIds = null) {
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
  const argv = ['bot', 'create', '--offer', '--name', values.name, '--purpose', values.purpose]
  if (values.template) argv.push('--template', values.template)
  if (values.watches) argv.push('--watches', values.watches)
  if (values.does) argv.push('--does', values.does)
  if (values.reports) argv.push('--reports', values.reports)
  const command = `orca ${argv.map(quote).join(' ')}`
  return { ok: true, values, argv, command }
}
