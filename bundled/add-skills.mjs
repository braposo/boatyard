// Adds skills Boatyard ships to the bot whose folder this is run in. A new bot runs it once, with the
// names its creation card listed. It takes skill names only, never a path, and it writes nothing
// outside that bot's skills folder. It never overwrites, and it never runs twice for one bot.
import { copyFile, lstat, mkdir, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'

export const MARKER = '.boatyard-added'
const SHARED = '_pstack'
const HIDDEN = 'disable-model-invocation: true'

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
async function named(dir) {
  const soul = await readFile(join(dir, 'SOUL.md'), 'utf8').catch(() => '')
  const out = new Set()
  for (const m of soul.matchAll(/add-skills((?:[ \t]+[a-z0-9-]+)+)/g)) for (const n of m[1].trim().split(/[ \t]+/)) out.add(n)
  return out
}

async function copyTree(src, dest) {
  await mkdir(dest)
  for (const e of await readdir(src, { withFileTypes: true })) {
    if (e.isDirectory()) await copyTree(join(src, e.name), join(dest, e.name))
    else if (e.isFile()) await copyFile(join(src, e.name), join(dest, e.name))
  }
}

async function usesShared(dir) {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    if (e.isDirectory() && (await usesShared(join(dir, e.name)))) return true
    if (e.isFile() && e.name.endsWith('.md') && (await readFile(join(dir, e.name), 'utf8')).includes(SHARED)) return true
  }
  return false
}

/** names -> what was added. `source` holds skills.json (what ships and what each reads) and skills/. */
export async function addSkills(names, { cwd = process.cwd(), home = homedir(), source = dirname(fileURLToPath(import.meta.url)) } = {}) {
  const shipped = JSON.parse(await readFile(join(source, 'skills.json'), 'utf8'))
  const listed = [...new Set(names)]
  if (!listed.length) throw stop('Give the skill names your instructions list. Nothing was changed.')
  if (!listed.every((n) => shipped.names.includes(n))) throw stop('Only skills Boatyard ships can be added, by name. Nothing was changed.')
  const bot = await botHome(cwd, home)
  const allowed = await named(bot.dir)
  if (!listed.every((n) => allowed.has(n))) throw stop('Your instructions (SOUL.md) do not ask for those skills. Nothing was changed.')
  const marker = join(bot.skills, MARKER)
  try {
    // Written first and never again: a skill you remove later must not come back.
    await writeFile(marker, `${listed.join('\n')}\n`, { flag: 'wx' })
  } catch (e) {
    if (e.code === 'EEXIST') return { already: true, added: [], kept: [] }
    throw e
  }
  const added = []
  const kept = []
  let shared = false
  for (const name of closure(listed, shipped.needs)) {
    if (!shipped.names.includes(name)) continue
    const dest = join(bot.skills, name)
    if ((await exists(dest)) || (await exists(join(bot.dir, 'skills-disabled', name)))) {
      kept.push(name)
      continue
    }
    const from = join(source, 'skills', name)
    const tmp = join(bot.skills, `.tmp-${randomUUID().slice(0, 8)}`)
    try {
      await copyTree(from, tmp)
      await setListed(tmp, listed.includes(name))
      await rename(tmp, dest)
    } catch (e) {
      await rm(tmp, { recursive: true, force: true }).catch(() => {})
      throw e
    }
    added.push(name)
    shared ||= await usesShared(from)
  }
  if (shared && !(await exists(join(bot.skills, SHARED)))) {
    const tmp = join(bot.skills, `.tmp-${randomUUID().slice(0, 8)}`)
    await copyTree(join(source, 'skills', SHARED), tmp)
    await rename(tmp, join(bot.skills, SHARED))
  }
  return { already: false, added, kept }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    const r = await addSkills(process.argv.slice(2))
    console.log(r.already ? 'Skills were already added once for this bot. Nothing was changed.' : `Added: ${r.added.join(', ') || 'nothing'}.${r.kept.length ? ` Already there, left alone: ${r.kept.join(', ')}.` : ''} They are usable from your next turn.`)
  } catch (e) {
    console.log(e.expected ? e.message : `The skills could not be added (${e.code ?? 'error'}). Use Add chosen skills in Boatyard, Bots.`)
    process.exitCode = 1
  }
}
