// The Janitor's cleanup card, the pure half: what the card says, what the owner's reply means and
// which rows it covers. No files, no commands. See cleanfind.mjs and cleanapply.mjs for the two
// scripts, and cleanread.mjs for how a row is found and checked again.
import { DAY_MS } from './collect.mjs'

export const MAX_ROWS = 100
const MAX_EYE = 40
/** Longest card text. Orca takes 8,000 characters for a comment, with the question and the attached
 *  list's path under the text. */
export const MAX_CARD = 7500
/** More rows of one kind and place than this are named as a range; the attached list has each one. */
const LONG = 8
/** How far long groups are folded, gentlest first, before rows are left for a later card. */
export const FOLDS = [LONG, 4, 1]
export const NO_DAYS = 14
export const QUESTION = 'Clean these up?'
/** What the item says counts as done. Anything else there could tell the owner a yes means less. */
export const DONE_MEANS = 'This card is answered.'
export const OPTIONS = ['Yes, the proven safe ones', 'Yes, everything listed', 'Save uncommitted work, then remove those workspaces', 'No', 'Not now']

/** What each kind of row is, what a yes does, and what that can cost. */
export const KINDS = {
  chat: { title: 'Bot chats', does: 'closes the chat', undo: 'yes, the history stays and the chat can be opened again', lose: 'nothing' },
  missing: { title: 'Records of workspace folders that are gone', does: 'removes the record from Git', undo: 'no, and nothing is needed', lose: 'only the record; if you moved the folder yourself, say no to this one' },
  branch: { title: 'Local branches already merged', does: 'deletes the branch on this computer', undo: 'yes, from the commit id kept in the result', lose: 'nothing, the work is in the default branch' },
  remote: { title: 'Branches on GitHub already merged', does: 'deletes the branch on GitHub', undo: 'yes, from the commit id kept in the result or its pull request', lose: 'nothing, the work is in the default branch' },
  worker: { title: 'Terminals of finished workers', does: 'releases the terminal', undo: 'no', lose: 'scrollback; Orca keeps an archive' },
  workspace: { title: 'Quiet workspaces', does: 'removes the folder; its branch stays', undo: 'the branch can be opened in a new workspace; ignored files cannot be brought back', lose: 'ignored files in the folder' },
  unsaved: { title: 'Workspaces with uncommitted changes', does: 'copies the files the row names into orca/saved-leftovers, checks every copy, and then removes the folder. The branch stays', undo: 'the branch can be opened in a new workspace. The copies stay in orca/saved-leftovers', lose: 'only the rebuilt folders the row names. A failed copy, a hash that does not match, a file that changed or appeared, a workspace a program is using, a second repository inside, or a junction or symlink that leads outside leaves the folder in place' },
  item: { title: 'Stuck items', does: 'asks the bot that owns the item to close it', undo: 'yes, the bot can reopen it', lose: 'a decision or promise drops out of view' },
  automation: { title: 'Automations', does: 'turns the automation off', undo: 'yes, turn it on again', lose: 'its runs until then' },
  pr: { title: 'Pull requests not updated for 3 days', does: 'closes the pull request; its branch stays', undo: 'yes, reopen it', lose: 'review attention' }
}
const ORDER = Object.keys(KINDS)

/** Any name from outside, made safe to show: one line, no Markdown or tags, not long. */
export const tidy = (s) => String(s ?? '').replace(/[\p{C}`<>|*[\]\\]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 80)

/** Found rows -> the numbered rows of a card: safe ones first. Rows the owner keeps always, or said No
 *  to in the last 14 days, are left out. Rows over the limit wait for a later card. */
export function pickRows(found, { keep, hidden, seen }, now, max = MAX_ROWS) {
  const kept = new Set(keep.map((k) => k.key))
  const wanted = found.filter((r) => !kept.has(r.key) && !(hidden[r.key] > now)).sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || a.where.localeCompare(b.where) || a.key.localeCompare(b.key))
  const eye = wanted.filter((r) => !r.safe).slice(0, Math.min(MAX_EYE, max))
  const safe = wanted.filter((r) => r.safe).slice(0, max - eye.length)
  const rows = [...safe, ...eye].map((r, i) => ({ ...r, n: i + 1, days: Math.floor((now - (seen[r.key] ?? now)) / DAY_MS) }))
  return { rows, later: wanted.length - rows.length }
}

const github = (repo) => `https://github.com/${repo}`
/** Addresses on GitHub. A branch name keeps its slashes; anything else in it is encoded. */
export const repoUrl = (repo) => github(repo)
export const branchUrl = (repo, name) => `${github(repo)}/tree/${name.split('/').map(encodeURIComponent).join('/')}`
export const pullUrl = (repo, number) => `${github(repo)}/pull/${number}`
export const commitUrl = (repo, oid) => `${github(repo)}/commit/${oid}`

/** `text` with each [phrase, url, mayGo] made a link, at the phrase's last place in it. `keep` leaves
 *  out links to what a yes may have deleted. */
export function linked(text, links = [], keep = false) {
  const found = links.filter(([, url, mayGo]) => url && !(keep && mayGo)).map(([phrase, url]) => ({ at: text.lastIndexOf(phrase), phrase, url }))
  return found.filter((f) => f.at >= 0).sort((a, b) => b.at - a.at).reduce((s, f) => `${s.slice(0, f.at)}[${f.phrase}](${f.url})${s.slice(f.at + f.phrase.length)}`, text)
}

const waited = (r) => (r.days ? ` Listed for ${r.days} day${r.days === 1 ? '' : 's'}.` : '')
export const rowLine = (r, whole = false) => {
  const why = whole && r.detail ? r.detail : r.why
  return `${r.n}. ${linked(r.what, r.links?.what)}: ${linked(why, r.links?.why)}.${r.lose ? ` Can be lost: ${r.lose}.` : ''}${waited(r)}`
}

function section(rows, whole, long) {
  const out = []
  for (const kind of ORDER) {
    const mine = rows.filter((r) => r.kind === kind)
    if (!mine.length) continue
    const k = KINDS[kind]
    out.push('', `**${k.title}.** Yes ${k.does}. Can be lost: ${k.lose}. Can be undone: ${k.undo}.`, '')
    for (const where of [...new Set(mine.map((r) => r.where))]) {
      const group = mine.filter((r) => r.where === where)
      // Each chat, and each workspace with uncommitted changes, stays named on the card itself.
      if (whole || kind === 'chat' || kind === 'unsaved' || group.length <= long) out.push(...group.map((r) => rowLine(r, whole)))
      else out.push(`- ${group[0].n} to ${group.at(-1).n}: ${group.length} in ${linked(where, [[where, group[0].repoUrl]])}. Each one is in the attached list.${waited({ days: Math.max(...group.map((r) => r.days)) })}`)
    }
  }
  return out
}

export function cardText({ code, date, rows, later = 0, notes = [], replaces = null }, whole = false, long = LONG) {
  const safe = rows.filter((r) => r.safe)
  const eye = rows.filter((r) => !r.safe)
  const out = [`Cleanup card ${code}, ${date}. ${rows.length} leftover${rows.length === 1 ? '' : 's'}. Nothing is removed without your yes, and each row is checked again just before.`]
  if (replaces) out.push('', `Replaces [item ${replaces}](item:${replaces}). An answer there no longer does anything.`)
  if (safe.length) out.push('', `## Proven safe (${safe.length})`, ...section(safe, whole, long))
  if (eye.length) out.push('', `## Needs your eye (${eye.length})`, ...section(eye, whole, long))
  if (later) out.push('', `${later} more will be on a later card.`)
  if (notes.length) out.push('', '## Left alone', '', ...notes.map((n) => `- ${n}`))
  if (rows.some((r) => r.kind === 'unsaved')) out.push('', 'Save uncommitted work, then remove those workspaces copies the files the row says are saved, checks every copy, and removes only those workspaces. The branch stays.')
  out.push('', 'You can also reply `yes except 3, 7` (the proven safe ones without those), `everything except 3`, `only 2 and 5`, `save uncommitted work, then remove those workspaces`, or add `keep 4 always`.')
  return out.join('\n')
}

// ---- the card as it was posted ----
const lines = (s) => String(s ?? '').replaceAll('\r\n', '\n').trim()

/** Is this comment, as Orca keeps it, the card and nothing else: its text, the attached list, its one
 *  question and its answers? `readFile` gives the text of the attached file. */
export function isCardPost({ text, ask }, card, readFile) {
  const context = lines(ask?.context)
  const mine = lines(card.text)
  // Orca puts an attached file under the text, as @path or a quoted @"path".
  const file = context.startsWith(mine) && /^\n\n@(?:"([^"\n]+)"|'([^'\n]+)'|(\S+))$/.exec(context.slice(mine.length))
  const [q, ...more] = Array.isArray(ask?.questions) ? ask.questions : []
  if (!file || !q || more.length || q.prompt !== QUESTION || q.multi || (q.recommended ?? 0) !== 0) return false
  if (q.options?.length !== OPTIONS.length || q.options.some((o, i) => o.label !== OPTIONS[i] || o.detail)) return false
  const shown = [context, '', QUESTION, ...OPTIONS.map((o, i) => `   - ${o}${q.recommended === i ? ' (recommended)' : ''}`)].join('\n')
  if (lines(text) !== shown) return false
  try {
    return lines(readFile(file[1] ?? file[2] ?? file[3])) === lines(card.list)
  } catch {
    return false
  }
}

// ---- the owner's reply ----
const NUMS = String.raw`(\d{1,3}(?:\s*-\s*\d{1,3})?(?:(?:\s*,\s*and\s+|\s*,\s*|\s+and\s+|\s*&\s*|\s+)\d{1,3}(?:\s*-\s*\d{1,3})?)*)`
const KEEP = new RegExp(String.raw`(?:(?:^|[,;.\n])\s*(?:and\s+)?|\s+and\s+)keep\s+${NUMS}\s+always(?=\s*(?:$|[,;.\n]|and\s))`, 'g')

function numbers(text) {
  const out = []
  for (const [, a, b] of text.matchAll(/(\d+)(?:\s*-\s*(\d+))?/g)) for (let n = Number(a); n <= Number(b ?? a); n += 1) out.push(n)
  return out
}

/** What a reply means: { decision, keep } or null when it is not one of the known forms. The decision is
 *  'some' with the row numbers, 'no', 'later', or null when it only names rows to keep. Nothing is
 *  guessed: any other word, or a number that is not on the card, makes the whole reply unclear. */
export function parseReply(text, rows) {
  const known = new Set(rows.map((r) => r.n))
  const keep = []
  const rest = String(text)
    .toLowerCase()
    .replace(/[–—]/g, '-')
    .replace(KEEP, (_, nums) => (keep.push(...numbers(nums)), ' '))
    .replace(/\s+/g, ' ')
    .replace(/^[\s,;.]+|[\s,;.!]+$/g, '')
  const all = rows.map((r) => r.n)
  const safe = rows.filter((r) => r.safe).map((r) => r.n)
  let decision
  let named = []
  const match = (source) => new RegExp(`^${source}$`).exec(rest)
  const except = String.raw`(?:,? (?:except|but not) ${NUMS})?`
  let m
  if (rest === '') decision = keep.length ? null : undefined
  else if (/^no(,? thanks|,? thank you)?$/.test(rest)) decision = { kind: 'no' }
  else if (rest === 'not now') decision = { kind: 'later' }
  else if ((m = match(`(?:yes|ok|okay)(?:,? please)?(?:,? the proven safe ones)?${except}`))) (named = numbers(m[1] ?? '')), (decision = { kind: 'some', numbers: safe.filter((n) => !named.includes(n)) })
  else if ((m = match(`(?:yes,? )?(?:everything|all)(?: listed)?${except}`))) (named = numbers(m[1] ?? '')), (decision = { kind: 'some', numbers: all.filter((n) => !named.includes(n)) })
  else if ((m = match(`(?:yes,? )?only ${NUMS}`))) (named = numbers(m[1])), (decision = { kind: 'some', numbers: all.filter((n) => named.includes(n)) })
  else if (rest === 'save uncommitted work, then remove those workspaces') decision = { kind: 'some', numbers: rows.filter((r) => r.kind === 'unsaved').map((r) => r.n) }
  if (decision === undefined || [...named, ...keep].some((n) => !known.has(n))) return null
  return { decision, keep: [...new Set(keep)] }
}

/** Several replies in order -> one answer. Every row named to keep is kept, and the last decision counts.
 *  One unclear reply makes all of them unclear: it may have taken something back. */
export function readReplies(texts, rows) {
  const parsed = texts.map((t) => parseReply(t, rows))
  if (parsed.includes(null)) return null
  const keep = [...new Set(parsed.flatMap((p) => p.keep))]
  const decision = parsed.map((p) => p.decision).filter(Boolean).at(-1) ?? null
  return { keep, decision: decision?.kind === 'some' ? { ...decision, numbers: decision.numbers.filter((n) => !keep.includes(n)) } : decision }
}

/** What was done, skipped and failed, with the commit ids that bring a branch back. */
export function resultText({ code, rows, results, pending = 0 }) {
  const of = (state) => rows.filter((r) => results[r.n]?.state === state)
  const out = [`Result of cleanup card ${code}: ${of('done').length} done, ${of('ask').length} to ask a bot for, ${of('skipped').length} skipped, ${of('failed').length} failed${pending ? `, ${pending} not reached` : ''}.`]
  const part = (title, list) => list.length && out.push('', `**${title}**`, '', ...list.map((r) => `${r.n}. ${linked(r.what, r.links?.what, true)}${results[r.n].note ? `: ${results[r.n].note}` : ''}`))
  part('Done', of('done'))
  part('To ask the bot for', of('ask'))
  part('Skipped', of('skipped'))
  part('Failed', of('failed'))
  return out.join('\n')
}
