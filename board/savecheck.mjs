// What the Janitor may not keep or post: a private bot's name, something that looks like a secret, or
// a run of the owner's own words. The scripts decide this, not the model.
import { stop } from './collect.mjs'
import { mentions } from './digest.mjs'

export const QUOTE_WORDS = 6
export const QUOTE_DAYS = 30

const SECRET = [
  /-----BEGIN [A-Z ]*PRIVATE KEY/,
  /\b(AKIA|ASIA)[0-9A-Z]{16}\b/,
  /\bgh[pousr]_[A-Za-z0-9]{20,}|\bgithub_pat_[A-Za-z0-9_]{20,}/,
  /\b(sk|pk|rk)[-_](live|test|ant|proj)?[-_]?[A-Za-z0-9]{16,}/,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\./,
  /\bAIza[0-9A-Za-z_-]{35}/,
  // A name such as password, also inside DATABASE_PASSWORD or SECRET_ACCESS_KEY, and a value with a
  // digit. "tokens: 200,000" is a count, not a secret.
  /(?<![A-Za-z0-9])(?:(?:pass(?:word|wd|phrase)?|secret|token|api[ _-]?key|credential)(?:[_-][A-Za-z0-9]+)*|(?:passwords|secrets|api[ _-]?keys|credentials)|tokens(?!\s*(?:is\s+|[:=]\s*)[\d.,]+[kKMG%]?(?![A-Za-z0-9])))\s*(?:is\s+|[:=]\s*)["']?(?=[^\s"']*\d)[^\s"']{6,}/i,
  // An environment variable of that kind holds a secret whatever its value looks like.
  /(?<![A-Za-z0-9])[A-Z0-9_]*(?:PASSWORD|PASSWD|SECRET|TOKEN|API_?KEY|CREDENTIALS?)(?:_[A-Z0-9]+)*=["']?[^\s"']{6,}/,
  /[a-z]+:\/\/[^\s/:@]+:[^\s/@]+@/i,
  // A long run of mixed letters and digits, which plain writing does not have.
  /(?<![A-Za-z0-9])(?=[A-Za-z0-9]*[A-Za-z])(?=[A-Za-z0-9]*\d)[A-Za-z0-9]{24,}(?![A-Za-z0-9])/,
  /\b(?=[A-Za-z0-9+/=_]*[A-Za-z])(?=[A-Za-z0-9+/=_]*\d)[A-Za-z0-9+/=_]{32,}/
]

const words = (s) => String(s).normalize('NFKD').replace(/[\p{M}\p{Cf}'’]/gu, '').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
const runs = (list, n) => list.slice(0, Math.max(0, list.length - n + 1)).map((_, i) => list.slice(i, i + n).join(' '))

/** Does the text copy six words in a row from a message, or the whole of a message of four or five? */
export function quotes(text, messages) {
  const mine = words(text)
  const sets = new Map()
  return messages.some((m) => {
    const theirs = words(m)
    const n = Math.min(QUOTE_WORDS, theirs.length)
    if (n < 4) return false
    if (!sets.has(n)) sets.set(n, new Set(runs(mine, n)))
    return runs(theirs, n).some((r) => sets.get(n).has(r))
  })
}

/** Why a text may not be kept, or null. */
export function rejection(text, { names, messages }) {
  if (mentions(text, names)) return 'it names a private bot'
  if (SECRET.some((r) => r.test(text))) return 'it looks like it holds a secret'
  if (quotes(text, messages)) return 'it copies a run of words from your owner’s messages: say it in your own words'
  return null
}

export function refuseUnsafe(text, guard) {
  const why = rejection(text, guard)
  if (why) throw stop(`Not saved: ${why}.`)
}
