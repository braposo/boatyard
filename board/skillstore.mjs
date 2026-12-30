// Skills and templates on disk. This is the only file that writes anything, and only here:
//   - <bot home>/skills/<name>        (add a skill: a copy; turn off: moved away)
//   - <bot home>/skills-disabled/<name> (a turned-off skill, kept so it can be turned back on)
//   - <templates folder>/<id>/template.json (your own templates)
// Never touched: AGENTS.md, CLAUDE.md, bot.json, SOUL.md, MEMORY.md, memory/, .claude/, .agents/,
// .orca/ and Orca's bot-linked-skills folder. Nothing is ever deleted: the only removal is cleaning
// up the half-copied temporary folder of a copy that failed. No network, no process, no code run.
import { lstat, stat, mkdir, readdir, readFile, realpath, rename, rm, open } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'
import { buildCreate } from './offer.mjs'
import { writeWhole } from './write.mjs'
import { BUILTIN_TEMPLATES } from './templates.mjs'
import { closure, copyInto, moveInto, RETIRED, RM, setListed } from '../bundled/add-skills.mjs'

export const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/
export const isName = (s) => typeof s === 'string' && NAME_RE.test(s) && !s.includes('..')
export const LIMITS = { files: 500, bytes: 5 * 1024 * 1024, depth: 6 }
const SKIP = new Set(['.git', 'node_modules'])
const EXAMPLES = fileURLToPath(new URL('../templates/examples', import.meta.url))
const BUNDLED_SKILLS = fileURLToPath(new URL('../bundled/skills', import.meta.url))
// The folder some skills share. Its name is not a skill name, so it never shows as a skill switch.
const SHARED = '_pstack'

const unfound = (name) => (RETIRED.has(name) ? 'No longer shipped with Boatyard, left off' : 'Not found on this computer')
const refuse = (code, message) => Object.assign(new Error(code), { code, userMessage: message })
const is = async (p, kind) => {
  try {
    const s = await lstat(p)
    return kind === 'dir' ? s.isDirectory() : kind === 'link' ? s.isSymbolicLink() : s.isFile()
  } catch {
    return false
  }
}
const isDirFollow = async (p) => {
  try {
    return (await stat(p)).isDirectory()
  } catch {
    return false
  }
}
const real = async (p) => {
  try {
    return await realpath(p)
  } catch {
    return null
  }
}
const inside = (child, root) => child === root || child.toLowerCase().startsWith(root.toLowerCase() + sep.toLowerCase())

/** name and description from SKILL.md front matter; reads at most 8 KB; never fails. */
export async function readMeta(dir, fallback) {
  let text = ''
  try {
    const fh = await open(join(dir, 'SKILL.md'), 'r')
    try {
      const buf = Buffer.alloc(8192)
      const { bytesRead } = await fh.read(buf, 0, 8192, 0)
      text = buf.toString('utf8', 0, bytesRead)
    } finally {
      await fh.close()
    }
  } catch {
    return { name: fallback, description: '', hasSkillFile: false }
  }
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)
  const lines = m ? m[1].split(/\r?\n/) : []
  const out = { name: fallback, description: '', hasSkillFile: true }
  for (let i = 0; i < lines.length; i++) {
    const kv = /^(name|description):\s*(.*)$/.exec(lines[i])
    if (!kv) continue
    let v = kv[2].trim()
    if (/^[|>][+-]?$/.test(v)) {
      const parts = []
      while (i + 1 < lines.length && /^\s+\S/.test(lines[i + 1])) parts.push(lines[++i].trim())
      v = parts.join(' ')
    }
    v = v.replace(/^["']|["']$/g, '')
    if (kv[1] === 'description') out.description = v.slice(0, 300)
  }
  return out
}

// `listBots` is Orca's own `bot list` (id and name); `getHandler` is the bot you chose to receive create requests.
export function createStore({ home = homedir(), examples = EXAMPLES, bundled = BUNDLED_SKILLS, listBots = async () => [], getHandler = async () => null, packs = null } = {}) {
  // The skill packs as they are now, and what each shipped skill reads.
  const json = async (name) => JSON.parse(await readFile(join(dirname(bundled), name), 'utf8').catch(() => '{}'))
  const readPacks = packs ?? (async () => (await json('defaults.json')).packs ?? {})
  const botsRoot = join(home, '.orca', 'bots')
  const templatesRoot = join(home, '.orca', 'boatyard', 'templates')
  // Skills from an imported zip or a snapshot, written there after a confirm and copied from there.
  const stagingRoot = join(home, '.orca', 'boatyard', 'staging')
  const userRoots = { 'user-claude': join(home, '.claude', 'skills'), 'user-agents': join(home, '.agents', 'skills') }

  async function subdirs(dir, { follow = false } = {}) {
    let rows
    try {
      rows = await readdir(dir, { withFileTypes: true })
    } catch {
      return []
    }
    const out = []
    for (const r of rows) {
      if (!isName(r.name)) continue
      if (r.isDirectory()) out.push(r.name)
      else if (follow && r.isSymbolicLink() && (await isDirFollow(join(dir, r.name)))) out.push(r.name)
    }
    return out.sort((a, b) => a.localeCompare(b))
  }

  /** True when the bot with this id names `text` in its own SOUL.md or MEMORY.md. A card writes a
   *  bot's duties into SOUL.md; a bot made by hand notes them in MEMORY.md. */
  async function notes(id, text) {
    for (const folder of await subdirs(botsRoot)) {
      const read = async (file) => {
        try {
          const fh = await open(join(botsRoot, folder, file), 'r')
          try {
            const buf = Buffer.alloc(65536)
            const { bytesRead } = await fh.read(buf, 0, 65536, 0)
            return buf.toString('utf8', 0, bytesRead)
          } finally {
            await fh.close()
          }
        } catch {
          return ''
        }
      }
      let found = null
      try {
        found = JSON.parse(await read('bot.json')).id
      } catch {}
      if (found !== id) continue
      return `${await read('SOUL.md')}\n${await read('MEMORY.md')}`.replaceAll('\\', '/').includes(text)
    }
    return false
  }

  /** Every bot Orca lists whose home is found under <your home>/.orca/bots: the home is the folder whose
   *  bot.json carries that bot's id. No names or ids are assumed. */
  async function bots() {
    const listed = await listBots()
    const out = []
    for (const folder of await subdirs(botsRoot)) {
      const homeDir = join(botsRoot, folder)
      let id = null
      try {
        const fh = await open(join(homeDir, 'bot.json'), 'r')
        try {
          const buf = Buffer.alloc(65536)
          const { bytesRead } = await fh.read(buf, 0, 65536, 0)
          const j = JSON.parse(buf.toString('utf8', 0, bytesRead))
          if (j && typeof j.id === 'string') id = j.id
        } finally {
          await fh.close()
        }
      } catch {}
      const hit = id === null ? null : listed.find((l) => l.id === id)
      if (!hit) continue
      const name = hit.name
      const skillsDir = join(homeDir, 'skills')
      let writable = false
      let reason = ''
      if (!(await is(skillsDir, 'dir'))) reason = 'This bot has no skills folder, so Orca does not load skills for it.'
      else {
        const target = await real(skillsDir)
        const linked = []
        for (const l of [join(homeDir, '.claude', 'skills'), join(homeDir, '.agents', 'skills')]) if ((await real(l)) === target) linked.push(l)
        if (linked.length === 0) reason = 'Orca does not link this bot’s skills folder, so a change here would not reach the bot.'
        else writable = true
      }
      out.push({ folder, id, name, homeDir, skillsDir, disabledDir: join(homeDir, 'skills-disabled'), writable, reason })
    }
    return out
  }

  async function listDir(dir, source, follow) {
    const out = []
    for (const n of await subdirs(dir, { follow })) {
      const m = await readMeta(join(dir, n), n)
      out.push({ name: n, description: m.description, hasSkillFile: m.hasSkillFile, source })
    }
    return out
  }

  /** Everything the Bots tab shows, in one read. Paths never leave the worker. */
  async function readAll() {
    const bs = await bots()
    const botRows = []
    const library = []
    for (const b of bs) {
      const on = await listDir(b.skillsDir, `bot:${b.folder}`, true)
      const off = await listDir(b.disabledDir, `bot:${b.folder}`, true)
      botRows.push({ folder: b.folder, name: b.name, writable: b.writable, reason: b.reason, on, off })
      for (const s of on) library.push({ id: `bot:${b.folder}:${s.name}`, name: s.name, description: s.description, label: `Skill of ${b.name}` })
    }
    for (const [kind, dir] of Object.entries(userRoots)) {
      for (const s of await listDir(dir, kind, true)) library.push({ id: `${kind}:${s.name}`, name: s.name, description: s.description, label: kind === 'user-claude' ? 'Your Claude skills' : 'Your agent skills' })
    }
    for (const s of await listDir(bundled, 'bundled', false)) library.push({ id: `bundled:${s.name}`, name: s.name, description: s.description, label: 'Bundled with Boatyard' })
    const all = await readPacks()
    const templates = await readTemplates(library, all)
    const core = (all.core ?? []).map((n) => packRow(library, n))
    return { bots: botRows, library, core, templates, builtin: BUILTIN_TEMPLATES, templatesDir: 'your local templates folder' }
  }

  // ---- templates ----
  const T_FIELDS = ['name', 'purpose', 'watches', 'does', 'reports']
  async function readTemplateFolder(root, source) {
    const out = []
    for (const id of await subdirs(root)) {
      let j
      try {
        const fh = await open(join(root, id, 'template.json'), 'r')
        try {
          const buf = Buffer.alloc(65536)
          const { bytesRead } = await fh.read(buf, 0, 65536, 0)
          j = JSON.parse(buf.toString('utf8', 0, bytesRead))
        } finally {
          await fh.close()
        }
      } catch {
        continue
      }
      if (!j || typeof j !== 'object') continue
      const t = { id: `${source}:${id}`, folder: id, source }
      for (const f of T_FIELDS) t[f] = typeof j[f] === 'string' ? j[f].trim() : ''
      if (!t.name || !t.purpose) continue
      // A bot from this template writes code, so its card carries the proof requirement.
      t.coding = j.coding === true
      t.builtin = typeof j.template === 'string' && BUILTIN_TEMPLATES.some((b) => b.id === j.template) ? j.template : ''
      t.skillNames = Array.isArray(j.skills) ? j.skills.filter(isName).slice(0, 40) : []
      t.packs = Array.isArray(j.packs) ? j.packs.filter(isName).slice(0, 10) : []
      t.when = typeof j.when === 'string' ? j.when.trim().slice(0, 200) : ''
      t.root = join(root, id)
      out.push(t)
    }
    return out
  }

  /** A skill of a pack is always Boatyard's own copy. */
  const packRow = (library, name) => {
    const hit = library.find((l) => l.id === `bundled:${name}`)
    return { name, id: hit?.id ?? null, description: hit?.description ?? '', label: hit ? 'Bundled with Boatyard' : unfound(name) }
  }

  async function readTemplates(library, all_ = {}) {
    const mine = await readTemplateFolder(templatesRoot, 'mine')
    const all = [...(await readTemplateFolder(examples, 'example')), ...mine]
    const out = []
    for (const t of all) {
      const bundled = await subdirs(join(t.root, 'skills'))
      // Every bot gets the core pack; a template adds its own packs and then its own skills.
      const listed = [...new Set([...(all_.core ?? []), ...t.packs.flatMap((p) => all_[p] ?? [])])]
      const skills = listed.map((n) => packRow(library, n))
      for (const n of t.skillNames.filter((x) => !listed.includes(x))) {
        let id = null
        let description = ''
        let label = ''
        if (bundled.includes(n)) {
          id = `template:${t.source}:${t.folder}:${n}`
          description = (await readMeta(join(t.root, 'skills', n), n)).description
          label = 'Bundled with this template'
        } else {
          // A template that ships with Boatyard means Boatyard's own copy of a skill, not a same-named one.
          const hit = (t.source === 'example' && library.find((l) => l.id === `bundled:${n}`)) || library.find((l) => l.name === n)
          if (hit) ({ id, description, label } = hit)
        }
        skills.push({ name: n, id, description, label: label || unfound(n) })
      }
      const { root, skillNames, ...pub } = t
      out.push({ ...pub, skills })
    }
    return out
  }

  // ---- resolving ids to paths (the panel never sends a path) ----
  async function templateRoot(source, folder) {
    if (!isName(folder)) return null
    if (source === 'example') return join(examples, folder)
    if (source === 'mine') return join(templatesRoot, folder)
    return null
  }

  /** library id -> { dir, name } with the real path checked to sit inside an allowed skills folder. */
  async function resolveSource(id) {
    if (typeof id !== 'string' || id.length > 200) throw refuse('bad_source', 'That skill could not be found.')
    const p = id.split(':')
    let dir
    let name
    const allowed = []
    if ((p[0] === 'user-claude' || p[0] === 'user-agents') && p.length === 2) {
      name = p[1]
      dir = join(userRoots[p[0]], name)
    } else if (p[0] === 'bundled' && p.length === 2) {
      name = p[1]
      dir = join(bundled, name)
    } else if (p[0] === 'bot' && p.length === 3 && isName(p[1])) {
      name = p[2]
      dir = join(botsRoot, p[1], 'skills', name)
    } else if (p[0] === 'staged' && p.length === 3 && isName(p[1])) {
      name = p[2]
      dir = join(stagingRoot, p[1], name)
    } else if (p[0] === 'template' && p.length === 4 && isName(p[2])) {
      name = p[3]
      const root = await templateRoot(p[1], p[2])
      if (!root) throw refuse('bad_source', 'That skill could not be found.')
      dir = join(root, 'skills', name)
    } else throw refuse('bad_source', 'That skill could not be found.')
    if (!isName(name)) throw refuse('bad_name', 'That skill name is not allowed.')
    // A linked skill may point anywhere inside the user skill folders or another bot's skills; nothing else.
    for (const r of [...Object.values(userRoots), bundled, examples, templatesRoot, stagingRoot]) allowed.push(await real(r))
    for (const b of await subdirs(botsRoot)) allowed.push(await real(join(botsRoot, b, 'skills')))
    const rp = await real(dir)
    if (!rp || !allowed.some((a) => a && inside(rp, a))) throw refuse('outside', 'That skill is outside the folders Boatyard may read.')
    if (!(await is(rp, 'dir'))) throw refuse('bad_source', 'That skill is not a folder.')
    if (!(await is(join(rp, 'SKILL.md'), 'file'))) throw refuse('no_skill_file', `${name} has no SKILL.md, so it is not a skill.`)
    return { dir: rp, name }
  }

  async function botByFolder(folder) {
    if (!isName(folder)) throw refuse('bad_bot', 'That bot could not be found.')
    const b = (await bots()).find((x) => x.folder === folder)
    if (!b) throw refuse('bad_bot', 'That bot could not be found.')
    if (!b.writable) throw refuse('read_only', b.reason)
    const root = await real(botsRoot)
    for (const d of [b.homeDir, b.skillsDir]) {
      const r = await real(d)
      if (!r || !root || !inside(r, root)) throw refuse('outside', 'That bot’s folder is outside the bots folder.')
    }
    return b
  }

  /** Counts a skill folder: refuses links, odd files and anything too large. */
  async function measure(dir, depth = 0, acc = { files: 0, bytes: 0 }) {
    if (depth > LIMITS.depth) throw refuse('too_big', 'That skill folder is nested too deeply.')
    for (const e of await readdir(dir, { withFileTypes: true })) {
      if (SKIP.has(e.name)) continue
      const p = join(dir, e.name)
      if (e.isSymbolicLink()) throw refuse('has_link', `That skill contains a link (${e.name}), so it was not copied.`)
      if (e.isDirectory()) await measure(p, depth + 1, acc)
      else if (e.isFile()) {
        acc.files += 1
        acc.bytes += (await lstat(p)).size
        if (acc.files > LIMITS.files || acc.bytes > LIMITS.bytes) throw refuse('too_big', 'That skill is too large to copy here (over 500 files or 5 MB).')
      } else throw refuse('bad_file', `That skill contains something that is not a plain file (${e.name}).`)
    }
    return acc
  }
  async function copyTree(src, dest) {
    await mkdir(dest)
    for (const e of await readdir(src, { withFileTypes: true })) {
      if (SKIP.has(e.name)) continue
      if (e.isDirectory()) await copyTree(join(src, e.name), join(dest, e.name))
      else if (e.isFile()) await copyInto(join(src, e.name), join(dest, e.name))
    }
  }

  /** The shared folder a skill's pages point into, when it sits beside the skill and they really do. */
  async function sharedFor(dir) {
    const shared = join(dirname(dir), SHARED)
    if (!(await is(shared, 'dir'))) return null
    const uses = async (d, depth) => {
      for (const e of await readdir(d, { withFileTypes: true })) {
        if (e.isDirectory() && depth < LIMITS.depth && !SKIP.has(e.name)) {
          if (await uses(join(d, e.name), depth + 1)) return true
        } else if (e.isFile() && e.name.endsWith('.md')) {
          const fh = await open(join(d, e.name), 'r')
          try {
            const buf = Buffer.alloc(65536)
            const { bytesRead } = await fh.read(buf, 0, 65536, 0)
            if (buf.toString('utf8', 0, bytesRead).includes(SHARED)) return true
          } finally {
            await fh.close()
          }
        }
      }
      return false
    }
    return (await uses(dir, 0)) ? shared : null
  }

  /** `listed` is false for a shipped skill that only comes along because another one reads it. */
  async function addOne(b, source, listed = true) {
    const src = await resolveSource(source)
    const dest = join(b.skillsDir, src.name)
    if ((await is(dest, 'dir')) || (await is(dest, 'link'))) {
      // A skill that is there without the pages it shares with others gets them back.
      const lost = source.startsWith('bundled:') ? await sharedFor(src.dir) : null
      const has = !lost || (await is(join(b.skillsDir, SHARED), 'dir')) || (await is(join(b.skillsDir, SHARED), 'link'))
      return { name: src.name, status: 'skipped', note: 'already on', ...(has ? {} : { repair: lost }) }
    }
    if ((await is(join(b.disabledDir, src.name), 'dir')) || (await is(join(b.disabledDir, src.name), 'link'))) return { name: src.name, status: 'skipped', note: 'is turned off; turn it on instead' }
    const size = await measure(src.dir)
    let shared = await sharedFor(src.dir)
    if (shared && ((await is(join(b.skillsDir, SHARED), 'dir')) || (await is(join(b.skillsDir, SHARED), 'link')))) shared = null
    if (shared) await measure(shared)
    return { name: src.name, status: 'ready', note: `${size.files} files, ${Math.ceil(size.bytes / 1024)} KB`, src, dest, shared, shipped: source.startsWith('bundled:'), listed }
  }

  /** Builds a confirmable plan; nothing is written. `exec` runs only after the panel confirms the token. */
  async function plan(input) {
    if (!input || typeof input !== 'object') throw refuse('bad_input', 'Nothing to do.')
    const kind = input.kind
    if (kind === 'skill.add' || kind === 'template.apply') {
      const sources = kind === 'skill.add' ? [input.source] : input.sources
      if (!Array.isArray(sources) || sources.length === 0 || sources.length > 40) throw refuse('bad_input', 'Choose at least one skill.')
      const b = await botByFolder(input.bot)
      const rows = []
      for (const s of sources) rows.push(await addOne(b, s))
      // What Boatyard's own skills read comes with them, hidden.
      const asked = sources.filter((s) => typeof s === 'string' && s.startsWith('bundled:')).map((s) => s.slice(8))
      const have = new Set(rows.map((r) => r.name))
      const extra = []
      for (const n of closure(asked, await json('needs.json'))) {
        if (!have.has(n) && (await is(join(bundled, n), 'dir'))) extra.push(await addOne(b, `bundled:${n}`, false))
      }
      // One shared folder is enough for the lot.
      rows.push(...extra)
      const todo = rows.filter((r) => r.status === 'ready')
      // Shared pages that skills already there have lost.
      const repair = todo.some((r) => r.shared) ? null : (rows.find((r) => r.repair)?.repair ?? null)
      if (repair) await measure(repair)
      if (todo.length === 0 && !repair) throw refuse('nothing', 'Nothing to add: ' + rows.map((r) => `${r.name} ${r.note}`).join('; ') + '.')
      const needsShared = Boolean(repair) || todo.some((r) => r.shared)
      const along = extra.filter((r) => r.status === 'ready').length
      const named = rows.filter((r) => !extra.includes(r))
      return {
        summary: [`Copy into ${b.name}’s skills folder:`, ...named.map((r) => (r.status === 'ready' ? `  + ${r.name} (${r.note})` : `  = ${r.name}: ${r.note}, skipped`)), ...(along ? [`  + ${along} more that these read, kept hidden`] : []), ...(needsShared ? [`  + ${SHARED} (pages these skills share; not a skill)`] : []), 'Copies only. Nothing in the original is changed.'],
        exec: async () => {
          const done = []
          if (repair) {
            await mkdir(b.disabledDir, { recursive: true })
            const tmp = join(b.disabledDir, `.tmp-${randomUUID().slice(0, 8)}`)
            try {
              await copyTree(repair, tmp)
              await moveInto(tmp, join(b.skillsDir, SHARED))
            } catch (e) {
              await rm(tmp, RM).catch(() => {})
              throw Object.assign(refuse('copy_failed', `Copying ${SHARED} failed.`), { cause: e })
            }
          }
          for (const r of todo) {
            if ((await is(r.dest, 'dir')) || (await is(r.dest, 'link'))) throw refuse('exists', `${r.name} appeared meanwhile; nothing more was copied.`)
            await mkdir(b.disabledDir, { recursive: true })
            const tmp = join(b.disabledDir, `.tmp-${randomUUID().slice(0, 8)}`)
            try {
              const sharedDest = join(b.skillsDir, SHARED)
              if (r.shared && !(await is(sharedDest, 'dir')) && !(await is(sharedDest, 'link'))) {
                await copyTree(r.shared, tmp)
                await moveInto(tmp, sharedDest)
              }
              await copyTree(r.src.dir, tmp)
              if (r.shipped) await setListed(tmp, r.listed)
              await moveInto(tmp, r.dest)
              done.push(r.name)
            } catch (e) {
              await rm(tmp, RM).catch(() => {})
              throw Object.assign(refuse('copy_failed', `Copying ${r.name} failed${done.length ? ` (already copied: ${done.join(', ')})` : ''}.`), { cause: e })
            }
          }
          return done.length ? `Added ${done.join(', ')} to ${b.name}.` : `Put back ${SHARED} for ${b.name}.`
        }
      }
    }
    if (kind === 'skill.remove' || kind === 'skill.enable') {
      const b = await botByFolder(input.bot)
      if (!isName(input.skill)) throw refuse('bad_name', 'That skill name is not allowed.')
      const from = join(kind === 'skill.remove' ? b.skillsDir : b.disabledDir, input.skill)
      const to = join(kind === 'skill.remove' ? b.disabledDir : b.skillsDir, input.skill)
      if (!((await is(from, 'dir')) || (await is(from, 'link')))) throw refuse('missing', `${input.skill} is not ${kind === 'skill.remove' ? 'on' : 'turned off'} for ${b.name}.`)
      if ((await is(to, 'dir')) || (await is(to, 'link'))) throw refuse('exists', `${input.skill} is already in the other folder; Boatyard will not overwrite it.`)
      const verb = kind === 'skill.remove' ? 'Turn off' : 'Turn on'
      return {
        summary: [`${verb} ${input.skill} for ${b.name}:`, kind === 'skill.remove' ? `  move skills/${input.skill} to skills-disabled/${input.skill}` : `  move skills-disabled/${input.skill} to skills/${input.skill}`, 'Moved, never deleted. You can reverse it here.'],
        exec: async () => {
          if ((await is(to, 'dir')) || (await is(to, 'link'))) throw refuse('exists', 'The target appeared meanwhile; nothing was moved.')
          await mkdir(b.disabledDir, { recursive: true })
          await rename(from, to)
          return `${input.skill} is now ${kind === 'skill.remove' ? 'off' : 'on'} for ${b.name}.`
        }
      }
    }
    if (kind === 'template.save') {
      const v = buildCreate(input.form, BUILTIN_TEMPLATES.map((t) => t.id))
      if (!v.ok) throw refuse('bad_form', v.message)
      const id = String(v.values.name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40)
      if (!isName(id)) throw refuse('bad_form', 'Give the template a name with letters or numbers.')
      const skills = Array.isArray(input.skillNames) ? input.skillNames.filter(isName).slice(0, 40) : []
      const dir = join(templatesRoot, id)
      if (await is(dir, 'dir')) throw refuse('exists', `You already have a template called ${id}; Boatyard will not overwrite it.`)
      const json = { name: v.values.name, purpose: v.values.purpose, watches: v.values.watches, does: v.values.does, reports: v.values.reports, template: v.values.template, ...(input.form.coding === true ? { coding: true } : {}), ...(typeof input.form.when === 'string' && input.form.when.trim() ? { when: input.form.when.trim().slice(0, 200) } : {}), skills }
      return {
        summary: [`Save your template “${v.values.name}”:`, `  a new file template.json in your local templates folder (${id}), with ${skills.length} skill name(s).`, 'It stays on this computer, outside Git.'],
        exec: async () => {
          await mkdir(dir, { recursive: true })
          await writeWhole(join(dir, 'template.json'), JSON.stringify(json, null, 2) + '\n', { exclusive: true })
          return `Saved the template “${v.values.name}”.`
        }
      }
    }
    throw refuse('bad_input', 'That action is not supported.')
  }

  /** The text to give the handler bot. A plugin has no sender terminal, so Orca cannot send it for you:
   *  you paste it into that bot's chat. Nothing is run or written. */
  async function handoff(input, extra = null) {
    const v = buildCreate(input && input.form, BUILTIN_TEMPLATES.map((t) => t.id), extra)
    if (!v.ok) throw refuse('bad_form', v.message)
    const handler = await getHandler()
    if (!handler) throw refuse('no_handler', 'Choose which bot handles create requests first.')
    const skills = Array.isArray(input.skillNames) ? input.skillNames.filter(isName).slice(0, 40) : []
    const ask =
      handler.name === 'Shipwright'
        ? `Read ~/.orca/boatyard/live/shipwright.md and follow it. I want a new bot, and this is my starting point. Check first whether something I already have is enough. If it is not, improve the design where needed and send the card:`
        : 'Please propose a new bot to me. Run exactly this command in this chat, changing nothing, then tell me to press Create bot on the card Orca shows:'
    const onCard = v.skillsOnCard ? (extra?.skills ?? []) : []
    const later = skills.filter((n) => !onCard.includes(n))
    const notes = [
      ...(onCard.length ? [`The card lists ${onCard.length} of Boatyard’s skills and the new bot adds them itself, so do not copy any.`] : []),
      ...(later.length ? [`Do not copy any skill files yourself: after the bot exists I add these skills in Boatyard (Bots tab, Skills): ${later.join(', ')}.`] : [])
    ]
    const text = `${ask}\n\n${v.command}\n\n${notes.join(' ') || 'No skills are to be added.'}`
    return { handler: handler.name, text, files: v.files }
  }

  return { bots, notes, readAll, plan, handoff, resolveSource, measure, paths: { botsRoot, templatesRoot } }
}

