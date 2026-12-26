// Adds skills Boatyard ships to the bot whose folder this is run in. A new bot runs it once, with the
// names its creation card listed. It takes skill names only, never a path, and it writes nothing
// outside that bot's skills folder. It never overwrites, and once it has finished it never runs again
// for that bot. A run that failed part way can be run again.
import { copyFile, lstat, mkdir, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { realpathSync } from 'node:fs'
import { randomUUID } from 'node:crypto'

export const MARKER = '.boatyard-added'
const SHARED = '_pstack'
const HIDDEN = 'disable-model-invocation: true'
const FINISHED = 'finished'
/** Skills Boatyard shipped once and has since deleted. An older card, saved pack or template may still
 *  name one: it is left out with a note instead of failing the rest. */
export const RETIRED = new Set([
  'architect', 'arena', 'correct', 'figure-it-out', 'handoff', 'house-rules', 'how', 'in-your-own-words', 'interrogate', 'model-picker', 'recall', 'reflect', 'setup-pstack', 'show-me-your-work', 'swarm', 'tdd', 'teach', 'technical-writing', 'why',
  ...[
    'attack-the-premise', 'boundary-discipline', 'build-the-lever', 'encode-lessons-in-structure', 'exhaust-the-design-space', 'experience-first', 'explain-the-number', 'fix-root-causes', 'foundational-thinking', 'guard-the-context-window', 'laziness-protocol', 'make-operations-idempotent',
    'migrate-callers-then-delete-legacy-apis', 'minimize-reader-load', 'model-the-domain', 'never-block-on-the-human', 'outcome-oriented-execution', 'prove-it-works', 'redesign-from-first-principles', 'separate-before-serializing-shared-state', 'sequence-verifiable-units', 'subtract-before-you-add', 'test-behavior-not-implementation', 'type-system-discipline'
  ].map((n) => `principle-${n}`)
])
// The one sentence a creation card writes (skillsLine in board/offer.mjs), ending its line.
const CARD_LINE = /Add these skills once, before other work(?: \([a-z0-9-]+(?:, [a-z0-9-]+)*\))?: ~\/\.orca\/boatyard\/live\/add-skills((?: [a-z0-9-]+)+)\.?[ \t]*\r?$/gm

/** The listed skills and, followed all the way down, the ones they read. */
export function closure(listed, needs) {
  const out = []
  const queue = [...listed]
  for (let i = 0; i < queue.length; i++) {
    const n = queue[i]
    if (out.includes(n)) continue
    out.push(n)
    queue.push(...(Object.hasOwn(needs, n) ? needs[n] : []))
  }
  return out
}

/** A copied skill is shown to the model only if it was asked for by name; one that came along stays hidden. */
export async function setListed(dir, listed) {
  const file = join(dir, 'SKILL.md')
  const text = await readFile(file, 'utf8')
  const front = /^---\r?\n[\s\S]*?\r?\n---/.exec(text)
  if (!front) return
  const eol = front[0].includes('\r\n') ? '\r\n' : '\n'
  let head = front[0].split(/\r?\n/).filter((l) => !l.startsWith('disable-model-invocation:'))
  if (!listed) head.splice(head.length - 1, 0, HIDDEN)
  const next = head.join(eol) + text.slice(front[0].length)
  if (next !== text) await writeFile(file, next)
  // Codex ignores the front matter and reads this file instead.
  const codex = join(dir, 'agents', 'openai.yaml')
  const old = await readFile(codex, 'utf8').catch(() => null)
  if (old === null && listed) return
  const want = `allow_implicit_invocation: ${listed}`
  const yaml = old === null ? `policy:\n  ${want}\n` : old.replace(/allow_implicit_invocation:\s*\w+/, want)
  if (yaml !== old) {
    await mkdir(dirname(codex), { recursive: true })
    await writeFile(codex, yaml)
  }
}

const LIST = /^list-[0-9a-f]{16}$/
/** The same fingerprint Boatyard names a list file by, so a list cannot change under an approved card. */
function fingerprint(text) {
  let h = 0xcbf29ce484222325n
  for (let i = 0; i < text.length; i++) h = BigInt.asUintN(64, (h ^ BigInt(text.charCodeAt(i))) * 0x100000001b3n)
  return h.toString(16).padStart(16, '0')
}

/** A name, or the names in a list file Boatyard wrote. */
async function expand(name, source) {
  if (!LIST.test(name)) return [name]
  const text = await readFile(join(source, 'lists', `${name}.txt`), 'utf8').catch(() => '')
  if (`list-${fingerprint(text)}` !== name) throw stop('The skill list your instructions name is missing or has changed. Nothing was changed.')
  return text.split('\n').filter(Boolean)
}

const exists = async (p) => Boolean(await lstat(p).catch(() => null))
const within = (child, root) => {
  const r = relative(root, child)
  return r !== '' && !r.startsWith('..') && r !== child
}
const stop = (message) => Object.assign(new Error(message), { expected: true })

/** The bot folder `cwd` is in: <home>/.orca/bots/<folder> with its bot.json and a real skills folder. */
async function botHome(cwd, home) {
  const no = stop('Run this from a bot’s own folder. Nothing was changed.')
  const root = await realpath(join(home, '.orca', 'bots')).catch(() => null)
  const here = await realpath(cwd).catch(() => null)
  if (!root || !here || !within(here, root)) throw no
  const dir = join(root, relative(root, here).split(sep)[0])
  let id
  try {
    id = JSON.parse(await readFile(join(dir, 'bot.json'), 'utf8')).id
  } catch {}
  if (typeof id !== 'string' || !id) throw no
  const skills = join(dir, 'skills')
  const stat = await lstat(skills).catch(() => null)
  if (!stat?.isDirectory() || stat.isSymbolicLink()) throw stop('This bot has no skills folder of its own. Nothing was changed.')
  return { dir, skills }
}

/** The names the bot's own instructions give this command. A bot whose instructions give none gets nothing. */
async function named(dir, known) {
  const soul = await readFile(join(dir, 'SOUL.md'), 'utf8').catch(() => '')
  const out = new Set()
  for (const m of soul.matchAll(CARD_LINE)) {
    // A sentence that runs on after the command has words in it that are not skills.
    const names = m[1].trim().split(' ')
    if (names.every((n) => known(n) || LIST.test(n))) for (const n of names) out.add(n)
  }
  return out
}

// On Windows a file just written can be held for a moment by a scanner or indexer, and copying or
// renaming it is refused. Those three codes are tried again, about two seconds in all.
const WAITS = [50, 100, 200, 400, 500, 750]
const PASSING = new Set(['EPERM', 'EBUSY', 'EACCES'])
/** The file calls, in one place so tests can make them fail. */
export const io = { copyFile, rename, sleep: (ms) => new Promise((done) => setTimeout(done, ms)) }

async function patiently(attempt) {
  for (let i = 0; ; i++) {
    try {
      return await attempt()
    } catch (e) {
      if (!PASSING.has(e.code) || i >= WAITS.length) throw e
      await io.sleep(WAITS[i])
    }
  }
}

export const copyInto = (src, dest) => patiently(() => io.copyFile(src, dest))
/** A rename that never replaces anything: it looks for the destination before every try. */
export const moveInto = (from, to) =>
  patiently(async () => {
    if (await exists(to)) throw Object.assign(new Error('EEXIST'), { code: 'EEXIST' })
    await io.rename(from, to)
  })
export const RM = { recursive: true, force: true, maxRetries: 5 }

async function copyTree(src, dest) {
  await mkdir(dest)
  for (const e of await readdir(src, { withFileTypes: true })) {
    if (e.isDirectory()) await copyTree(join(src, e.name), join(dest, e.name))
    else if (e.isFile()) await copyInto(join(src, e.name), join(dest, e.name))
  }
}

async function usesShared(dir) {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    if (e.isDirectory() && (await usesShared(join(dir, e.name)))) return true
    if (e.isFile() && e.name.endsWith('.md') && (await readFile(join(dir, e.name), 'utf8')).includes(SHARED)) return true
  }
  return false
}

/** Copies a folder into place in one step. False if something else put it there first. */
async function place(src, dest, prepare) {
  const tmp = join(dirname(dest), `.tmp-${randomUUID().slice(0, 8)}`)
  try {
    await copyTree(src, tmp)
    await prepare?.(tmp)
    await moveInto(tmp, dest)
    return true
  } catch (e) {
    await rm(tmp, RM).catch(() => {})
    if (await exists(dest)) return false
    throw e
  }
}

/** names -> what was added. `source` holds skills.json (what ships and what each reads) and skills/. */
export async function addSkills(names, { cwd = process.cwd(), home = homedir(), source = dirname(fileURLToPath(import.meta.url)) } = {}) {
  const shipped = JSON.parse(await readFile(join(source, 'skills.json'), 'utf8'))
  const given = [...new Set(names)]
  if (!given.length) throw stop('Give the skill names your instructions list. Nothing was changed.')
  const known = (n) => shipped.names.includes(n) || RETIRED.has(n)
  if (!given.every((n) => known(n) || LIST.test(n))) throw stop('Only skills Boatyard ships can be added, by name. Nothing was changed.')
  const bot = await botHome(cwd, home)
  const allowed = await named(bot.dir, known)
  if (!given.every((n) => allowed.has(n))) throw stop('Your instructions (SOUL.md) do not ask for those skills. Nothing was changed.')
  const asked = [...new Set((await Promise.all(given.map((n) => expand(n, source)))).flat())]
  if (!asked.every(known)) throw stop('Only skills Boatyard ships can be added, by name. Nothing was changed.')
  const listed = asked.filter((n) => shipped.names.includes(n))
  const skipped = asked.filter((n) => !shipped.names.includes(n))
  // The marker says `finished` only once everything is in. From then on nothing is added again, so a
  // skill you remove later does not come back.
  const marker = join(bot.skills, MARKER)
  const before = await readFile(marker, 'utf8').catch(() => '')
  if (before.split('\n').includes(FINISHED)) return { already: true, added: [], kept: [], skipped }
  await writeFile(marker, `${listed.join('\n')}\n`)
  const wanted = closure(listed, shipped.needs).filter((n) => shipped.names.includes(n))
  // The shared pages go in first, so no skill is ever there without them.
  const sharedDest = join(bot.skills, SHARED)
  for (const name of wanted) {
    if ((await exists(sharedDest)) || !(await usesShared(join(source, 'skills', name)))) continue
    await place(join(source, 'skills', SHARED), sharedDest)
  }
  const added = []
  const kept = []
  for (const name of wanted) {
    const dest = join(bot.skills, name)
    const there = (await exists(dest)) || (await exists(join(bot.dir, 'skills-disabled', name)))
    if (!there && (await place(join(source, 'skills', name), dest, (tmp) => setListed(tmp, listed.includes(name))))) added.push(name)
    else kept.push(name)
  }
  await writeFile(marker, `${listed.join('\n')}\n${FINISHED}\n`)
  return { already: false, added, kept, skipped }
}

const invoked = (() => {
  try {
    return Boolean(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
  } catch {
    return false
  }
})()
if (invoked) {
  try {
    const r = await addSkills(process.argv.slice(2))
    console.log(r.already ? 'Skills were already added once for this bot. Nothing was changed.' : `Added: ${r.added.join(', ') || 'nothing'}.${r.kept.length ? ` Already there, left alone: ${r.kept.join(', ')}.` : ''}${r.skipped.length ? ` Skipped, Boatyard no longer ships them: ${r.skipped.join(', ')}.` : ''} They are usable from your next turn.`)
  } catch (e) {
    console.log(e.expected ? e.message : `The skills could not be added (${e.code ?? 'error'}). Use Add chosen skills in Boatyard, Bots.`)
    process.exitCode = 1
  }
}
