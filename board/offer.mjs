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
