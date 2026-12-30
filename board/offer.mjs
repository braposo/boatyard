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

/** Orca's own limits on a card's fields (its bot-proposal schema). A card over any of them is refused. */
export const CARD_LIMITS = { name: 64, purpose: 1000, watches: 300, does: 500, reports: 200 }

/** A short fingerprint of a text, so the name of a file written for a card fixes what is in it. */
export function fingerprint(text) {
  let h = 0xcbf29ce484222325n
  for (let i = 0; i < text.length; i++) h = BigInt.asUintN(64, (h ^ BigInt(text.charCodeAt(i))) * 0x100000001b3n)
  return h.toString(16).padStart(16, '0')
}

/** Skill names kept in a file, for a card too short to name them all. */
export function skillList(names) {
  const text = `${names.join('\n')}\n`
  const token = `list-${fingerprint(text)}`
  return { token, file: { dir: 'lists', name: `${token}.txt`, text } }
}

/** Joins a card's `does`: the bot's own job, Boatyard's standing lines, then the skills sentence, which
 *  must come last. Lines that do not fit go to a notes file the card names, and skill names that still do
 *  not fit go to a list file. Nothing is left out and nothing goes into another field.
 *  -> { text, files } */
function fitDoes(job, lines, skills, packs) {
  const join = (parts) => parts.filter(Boolean).reduce((all, part) => (all ? andThen(all, part) : part), '')
  const sentence = skillsLine(skills, packs)
  let text = join([job, ...lines, sentence])
  const files = []
  if (text.length <= CARD_LIMITS.does) return { text, files }
  const list = skillList(skills)
  // A card with no standing lines has nothing to move to a notes file: only the skill names can go.
  if (!lines.length) return { text: join([job, skillsLine([list.token], packs)]), files: [list.file] }
  const notes = `# Notes for this bot\n\nWritten by Boatyard for its creation card. Follow all of these.\n\n${lines.map((l) => `- ${l}`).join('\n')}\n`
  const name = `card-${fingerprint(notes)}.md`
  const pointer = `Before any work, reads ~/.orca/boatyard/live/cards/${name} and follows it`
  files.push({ dir: 'cards', name, text: notes })
  text = join([job, pointer, sentence])
  if (text.length <= CARD_LIMITS.does) return { text, files }
  files.push(list.file)
  return { text: join([job, pointer, skillsLine([list.token], packs)]), files }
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
  const fitted = extra ? fitDoes(`Never: ${v.never}`, [RULES_LINE], extra.skills, extra.packs) : { text: `Never: ${v.never}`, files: [] }
  const argv = ['bot', 'create', '--offer', '--name', v.name, '--purpose', v.purpose, '--does', fitted.text, '--reports', `Reports to ${v.audience}`]
  const s = extra?.suggestion
  if (s && SUGGESTED.test(s.agent ?? '') && SUGGESTED.test(s.model ?? '')) argv.push('--agent', s.agent, '--model', s.model, ...(s.effort && SUGGESTED.test(s.effort) ? ['--effort', s.effort] : []))
  const command = `orca ${argv.map(quote).join(' ')}`
  const message = `Please propose a new bot to me. Run exactly this command and nothing else, then tell me to accept or decline the offer card in Orca:\n\n${command}`
  return { ok: true, argv, command, message, files: fitted.files }
}

// ---- Create from a template ----
// Same checks, more fields. name and purpose are required; the rest may be empty. `template` must
// be one of Orca's built-in ids (see BUILTIN_TEMPLATES) or empty.
// `does` takes the longest job a shipped setup card has, and still leaves room for Boatyard's lines.
const OPTIONAL = { watches: 200, does: 230, reports: 200 }
export const CREATE_LIMITS = { name: LIMITS.name, purpose: LIMITS.purpose, ...OPTIONAL }
const BUILTIN_ID = /^[a-z][a-z-]{0,39}$/
const SUGGESTED = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,100}$/

/** What Boatyard adds to every card it builds, so the bot carries the house rules from its first turn. */
export const RULES_LINE = 'Reads ~/.orca/boatyard/live/rules.md before starting any work, and follows it'
export const PROOF_LINE = 'Proves coding work in the real app before calling it done'
const andThen = (text, line) => (text ? `${text.replace(/[.\s]+$/, '')}. ${line}` : line)

const SKILL = /^[a-z0-9-]{1,64}$/
/** The sentence that lists a new bot's skills and has it add them itself; accepting the card approves it. */
export function skillsLine(names, packs = []) {
  const list = (Array.isArray(names) ? names : []).filter((n) => SKILL.test(n))
  const from = packs.filter((p) => SKILL.test(p))
  return list.length ? `Add these skills once, before other work${from.length ? ` (${from.join(', ')})` : ''}: ~/.orca/boatyard/live/add-skills ${list.join(' ')}` : ''
}

/** `extra` ({ suggestion?: { agent, model, effort }, skills?, packs?, when?, team? }) adds the house rules,
 *  the proof requirement for a bot that writes code, a suggested agent, model and effort, the skills the
 *  new bot adds for itself with the line saying when to use them, and where its team chart is. All of
 *  Boatyard's text goes in `does`; `watches` and `reports` keep only the form's own words. The files the
 *  card names come back as `files`, to be written before the card is used. `skillsOnCard` says whether the
 *  card has the bot add its skills. With `asWritten`, the form is a finished card: only the skills sentence
 *  is added, and the name is always quoted. Without `extra` the form is used as it is. */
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
  let files = []
  if (extra) {
    const proof = form.coding === true ? PROOF_LINE : ''
    if (values.template && !does) {
      // Orca fills an empty field from its template, so writing `does` here would replace the template's
      // job. The standing lines go with the reporting line instead, and no skills go on the card.
      reports = [reports || 'Reports to you', proof, RULES_LINE].filter(Boolean).reduce(andThen)
      if (reports.length > CARD_LIMITS.reports) return refuse('reports', 'too_long', 'Shorten “Who it reports to”, or fill in “What it does”, so the house rules fit on the card.')
    } else {
      const add = skillsLine(extra.skills, extra.packs)
      const when = typeof extra.when === 'string' ? extra.when.trim() : ''
      const usable = add && when && when.length <= 200 && !when.startsWith('-') && !BAD_TEXT.test(when)
      const lines = extra.asWritten ? [] : [proof, RULES_LINE, extra.team, usable ? when : ''].filter(Boolean)
      const fitted = fitDoes(does, lines, extra.skills, extra.packs)
      does = fitted.text
      files = fitted.files
      skillsOnCard = Boolean(add)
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
  const command = `orca ${argv.map((a, i) => (extra?.asWritten && argv[i - 1] === '--name' ? `'${a}'` : quote(a))).join(' ')}`
  return { ok: true, values, argv, command, skillsOnCard, files }
}
