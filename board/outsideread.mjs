// The outside-influence check, the reading half. It reads skill and plugin folders, rule files, the names
// in provider settings and each bot's newest chat record. It writes nothing. Of settings it keeps names
// only, never a value or a command. Private bots' folders and chats are never opened.
import { createHash } from 'node:crypto'
import { closeSync, createReadStream, existsSync, openSync, readFileSync, readSync, readdirSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { readSettings } from '../bundled/pick.mjs'
import { encodePath, splitBots } from './collect.mjs'
import { orcaDataDir, slashes } from './collectread.mjs'
import { CLAUDE_BUILTINS, PROVIDERS, isOrcaPart } from './outside.mjs'

const BUNDLED = fileURLToPath(new URL('../bundled/skills', import.meta.url))
const RETIRED = fileURLToPath(new URL('../bundled/retired-files.json', import.meta.url))
const RECENT_LOGS = 400

/** The text of a file, '' when there is none. Anything else is thrown: unread is never clean. */
function text(path) {
  try {
    return readFileSync(path, 'utf8').replace(/^\uFEFF/, '')
  } catch (e) {
    if (e?.code === 'ENOENT') return ''
    throw e
  }
}
export function json(path) {
  const t = text(path).trim()
  return t ? JSON.parse(t) : {}
}
function entries(dir) {
  try {
    return readdirSync(dir, { withFileTypes: true })
  } catch (e) {
    if (e?.code === 'ENOENT' || e?.code === 'ENOTDIR') return []
    throw e
  }
}
const folders = (dir) => entries(dir).filter((e) => !e.name.startsWith('.') && (e.isDirectory() || (e.isSymbolicLink() && statSync(join(dir, e.name), { throwIfNoEntry: false })?.isDirectory()))).map((e) => e.name)
const real = (p) => {
  try {
    return realpathSync(p)
  } catch {
    return p
  }
}

/** name -> the folders under `dir` holding a SKILL.md of that name. */
function skillsIn(dir) {
  const out = new Map()
  for (const folder of folders(dir)) {
    const file = join(dir, folder, 'SKILL.md')
    if (!existsSync(file)) continue
    const name = /^name:\s*["']?([^"'\r\n]+?)["']?\s*$/m.exec(text(file).slice(0, 4000))?.[1] ?? folder
    out.set(name, { path: join(dir, folder), folder })
  }
  return out
}

/** Section names and their plain `key = value` lines. Enough to read switches, never to rewrite. */
export function tomlSections(source) {
  const out = new Map()
  let at = out.set('', new Map()).get('')
  for (const line of source.split(/\r?\n/)) {
    const head = /^\s*\[([^[\]].*)\]\s*(?:#.*)?$/.exec(line)
    if (head) {
      at = out.get(head[1]) ?? out.set(head[1], new Map()).get(head[1])
      continue
    }
    const kv = /^\s*([A-Za-z0-9_-]+)\s*=\s*(.*?)\s*$/.exec(line)
    if (kv) at.set(kv[1], kv[2])
  }
  return out
}
const unquote = (s) => (s.startsWith('"') ? JSON.parse(s) : s.startsWith("'") ? s.slice(1, -1) : s)
/** `plugins."a@b"` -> ['plugins', 'a@b']; a sub-table like `mcp_servers.x.env` has three parts. */
export const tomlPath = (header) => (header.match(/"(?:\\.|[^"\\])*"|'[^']*'|[^.'"\s]+/g) ?? []).map(unquote)
const tables = (sections, first) => [...sections].map(([h, v]) => [tomlPath(h), v]).filter(([p]) => p.length === 2 && p[0] === first).map(([p, v]) => [p[1], v])

const hash = (s) => createHash('sha256').update(s).digest('hex').slice(0, 8)
// Matched against JSON text, where a Windows path has two backslashes.
const ORCA_HOOK = /orca-agent-hook|[\\/]+\.orca[\\/]+agent-hooks|ORCA_/

/** Hooks by event, Orca's own left out. The command is only hashed, so a changed one counts as new. */
function hookFacts(provider, hooks, source) {
  const out = []
  for (const [event, list] of Object.entries(hooks ?? {})) {
    const theirs = [list].flat().flatMap((m) => (m?.hooks ? m.hooks : [m])).filter((h) => h && !ORCA_HOOK.test(JSON.stringify(h)))
    if (theirs.length) out.push({ provider, kind: 'hook', name: `${event} (${hash(JSON.stringify(theirs))})`, source, bot: null })
  }
  return out
}

/** Every bot and what is known about it, private ones gone. Throws when that cannot be told. */
function readBots(home, listed) {
  const settings = readSettings(join(home, '.orca', 'boatyard', 'settings.json'))
  if (settings.broken) throw new Error('settings')
  const root = join(home, '.orca', 'bots')
  const found = folders(root).map((slug) => {
    try {
      const { id, name } = json(join(root, slug, 'bot.json'))
      if (typeof id === 'string' && typeof name === 'string') return { slug, id, name }
    } catch {}
    return { slug, id: null, name: null }
  })
  const { kept, privateIds } = splitBots(found, listed, settings.value.privateBots ?? [])
  const hidden = new Set(found.filter((f) => !f.id || !kept.has(f.id) || privateIds.has(f.id)).map((f) => encodePath(join(root, f.slug))))
  return listed
    .filter((b) => kept.has(b.id))
    .flatMap((b) => {
      const f = found.find((x) => x.id === b.id)
      if (!f) return []
      const dir = join(root, f.slug)
      // Two folder names can share one log folder name. With a private one among them, its log is not read.
      return [{ id: b.id, name: b.name, provider: b.agent, dir, log: hidden.has(encodePath(dir)) ? null : encodePath(dir) }]
    })
}

// ---- chat records ----
async function lines(file, take) {
  for await (const line of createInterface({ input: createReadStream(file, 'utf8'), crlfDelay: Infinity })) take(line)
}

/** What a bot's newest Claude chat says it loaded, or null when no chat recorded a skill list. */
export async function claudeRecord(projectRoots, log) {
  if (!log) return null
  const files = []
  for (const root of projectRoots)
    for (const d of entries(root).filter((e) => e.name.toLowerCase() === log)) for (const f of entries(join(root, d.name))) if (f.name.endsWith('.jsonl')) files.push(join(root, d.name, f.name))
  files.sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)
  for (const file of files.slice(0, 5)) {
    const rec = { at: 0, skills: new Set(), instructions: new Map(), servers: new Set(), needsAuth: new Set() }
    let listedSkills = false
    await lines(file, (line) => {
      if (!line.includes('"attachment"')) return
      let e
      try {
        e = JSON.parse(line)
      } catch {
        return
      }
      const a = e?.type === 'attachment' ? e.attachment : null
      if (!a) return
      rec.at ||= Date.parse(e.timestamp) || 0
      if (a.type === 'skill_listing') {
        listedSkills = true
        for (const n of a.names ?? []) rec.skills.add(n)
      } else if (a.type === 'instructions') for (const f of a.files ?? []) rec.instructions.set(f.path, f.type)
      else if (a.type === 'deferred_tools_delta') {
        for (const n of a.addedNames ?? []) {
          const m = /^mcp__(.+?)__/.exec(n)
          if (m) rec.servers.add(m[1])
        }
        for (const n of a.needsAuthMcpServers ?? []) rec.needsAuth.add(n)
      } else if (a.type === 'mcp_instructions_delta') for (const n of a.addedNames ?? []) rec.servers.add(n)
    })
    if (listedSkills) return rec
  }
  return null
}

/** One server is named `claude.ai Google Drive` in some entries and `claude_ai_Google_Drive` in others. */
const serverName = (n) => (/^claude_ai_/.test(n) ? `claude.ai ${n.slice(10).replaceAll('_', ' ')}` : n)

/** The file's first line, cut at `limit` bytes. What follows the line break is never looked at. */
function firstLine(file, limit = 65536) {
  const fd = openSync(file, 'r')
  try {
    const buf = Buffer.alloc(limit)
    let size = 0
    while (size < limit) {
      const got = readSync(fd, buf, size, Math.min(1024, limit - size), size)
      if (!got) break
      const end = buf.subarray(size, size + got).indexOf('\n')
      if (end >= 0) return buf.toString('utf8', 0, size + end)
      size += got
    }
    return buf.toString('utf8', 0, size)
  } finally {
    closeSync(fd)
  }
}

/** For each bot folder, the skill list of its newest Codex chat: [name, SKILL.md path] pairs. */
export async function codexRecords(codexHome, bots) {
  const out = new Map()
  const want = new Map(bots.map((b) => [slashes(b.dir), b.name]))
  const files = []
  const walk = (dir) => {
    for (const e of entries(dir)) {
      if (e.isDirectory()) walk(join(dir, e.name))
      else if (e.name.startsWith('rollout-') && e.name.endsWith('.jsonl')) files.push(join(dir, e.name))
    }
  }
  walk(join(codexHome, 'sessions'))
  // The names start with the date and time, so this is newest first.
  files.sort((a, b) => (a.slice(-80) < b.slice(-80) ? 1 : -1))
  for (const file of files.slice(0, RECENT_LOGS)) {
    if (!want.size) break
    const cwd = /"cwd":("(?:\\.|[^"\\])*")/.exec(firstLine(file))?.[1]
    const bot = cwd ? want.get(slashes(JSON.parse(cwd))) : null
    if (!bot) continue
    let found = null
    await lines(file, (line) => {
      if (found || !line.includes('<skills_instructions>')) return
      const e = JSON.parse(line)
      const t = e.payload?.content?.map((c) => c.text ?? '').find((x) => x.startsWith('<skills_instructions>'))
      if (!t) return
      const roots = new Map([...t.matchAll(/^- `(r\d+)` = `([^`]+)`/gm)].map((m) => [m[1], m[2]]))
      found = [...t.matchAll(/^- (\S+?): .*?\(file: (r\d+)\/([^)]+)\)\s*$/gm)].map((m) => [m[1], `${roots.get(m[2])}/${m[3]}`])
      found.at = Date.parse(e.timestamp) || statSync(file).mtimeMs
    })
    if (found) (out.set(bot, found), want.delete(slashes(bots.find((b) => b.name === bot).dir)))
  }
  return out
}

// ---- the whole read ----
/** { bots, facts, unknown }. `listed`: Orca's bots, { id, name, agent }. `botTools(name)`: Orca's
 *  `bot tools` answer for one bot, or null. */
export async function readOutside({ home = homedir(), dataDir = orcaDataDir(process.env, home), env = process.env, listed, botTools = async () => null, managed = managedRules() }) {
  const unknown = []
  const facts = []
  const tilde = (p) => (slashes(p).startsWith(slashes(home) + '/') ? `~${p.slice(home.length).replaceAll('\\', '/')}` : p)
  const attempt = async (what, read) => {
    try {
      await read()
    } catch {
      unknown.push(what) // the reason could quote a file, so only the label is kept
    }
  }
  const add = (provider, kind, name, source, more = {}) => facts.push({ provider, kind, name, source: tilde(source), bot: null, ...more })

  let bots = []
  await attempt('Bots: Boatyard’s private bot setting or a bot folder could not be read, so no bot was checked.', async () => (bots = readBots(home, listed)))

  let shipped = new Set()
  await attempt('Boatyard’s own skill list could not be read.', async () => (shipped = new Set(folders(BUNDLED))))
  const named = (name) => ({ shipped: shipped.has(name.replace(/^.*:/, '')) })
  // A bot's older chat can still list a skill Boatyard has since removed. That one was never yours.
  let retired = new Set()
  await attempt('Boatyard’s list of removed skills could not be read.', async () => (retired = new Set(Object.keys(JSON.parse(readFileSync(RETIRED, 'utf8'))).map((path) => path.split('/')[0]))))

  const ownSkills = new Map()
  for (const b of bots)
    await attempt(`${b.name}: its own skill folders could not be read.`, async () => {
      ownSkills.set(b.name, new Set([...skillsIn(join(b.dir, 'skills')).keys(), ...skillsIn(join(b.dir, '.claude', 'skills')).keys(), ...skillsIn(join(b.dir, '.agents', 'skills')).keys()]))
    })

  // ---- Claude ----
  const userClaude = join(home, '.claude')
  const profiles = []
  await attempt('Claude: Orca’s account folders could not be read.', async () => {
    for (const d of folders(join(dataDir, 'claude-profiles'))) profiles.push(join(dataDir, 'claude-profiles', d, 'home'))
  })
  const claudeHomes = [userClaude, ...profiles].filter(existsSync)
  const userOff = { skills: new Set(), plugins: new Set() }
  const enabled = new Set()
  const userServers = new Set()
  for (const dir of claudeHomes) {
    await attempt(`Claude: ${tilde(join(dir, 'settings.json'))} could not be read.`, async () => {
      const s = json(join(dir, 'settings.json'))
      for (const [n, v] of Object.entries(s.skillOverrides ?? {})) if (v === 'off') userOff.skills.add(n)
      for (const [n, v] of Object.entries(s.enabledPlugins ?? {})) (v === false ? userOff.plugins : enabled).add(n)
      facts.push(...hookFacts('claude', s.hooks, tilde(join(dir, 'settings.json'))))
    })
  }
  const personal = new Map()
  const synced = new Map()
  await attempt('Claude: your skill folders could not be read.', async () => {
    for (const dir of claudeHomes) for (const [name, s] of skillsIn(join(dir, 'skills'))) if (name !== 'synced' && !personal.has(name)) personal.set(name, s.path)
    for (const bucket of folders(join(userClaude, 'skills', 'synced'))) for (const [name, s] of skillsIn(join(userClaude, 'skills', 'synced', bucket))) synced.set(`anthropic-skills:${name}`, s.path)
  })
  for (const [name, path] of [...personal, ...synced]) {
    if (isOrcaPart(name) || userOff.skills.has(name)) continue
    add('claude', 'skill', name, path, { ...named(name), account: synced.has(name) })
  }
  const pluginIds = new Map() // plugin name -> its full ids
  const pluginFrom = new Map()
  await attempt('Claude: your plugin folders could not be read.', async () => {
    const known = (name, id, source) => {
      pluginIds.set(name, [...new Set([...(pluginIds.get(name) ?? []), id])])
      pluginFrom.set(id, source)
    }
    for (const bucket of folders(join(userClaude, 'plugins', 'synced')))
      for (const d of folders(join(userClaude, 'plugins', 'synced', bucket))) {
        const dir = join(userClaude, 'plugins', 'synced', bucket, d)
        const name = json(join(dir, '.claude-plugin', 'plugin.json')).name
        if (typeof name === 'string') (known(name, `${name}@synced`, dir), enabled.add(`${name}@synced`))
      }
    for (const id of Object.keys(json(join(userClaude, 'plugins', 'installed_plugins.json')).plugins ?? {})) known(id.split('@')[0], id, join(userClaude, 'plugins'))
    for (const id of enabled) if (!pluginFrom.has(id)) known(id.split('@')[0], id, join(userClaude, 'settings.json'))
  })
  for (const id of enabled) if (!userOff.plugins.has(id)) add('claude', 'plugin', id.split('@')[0], pluginFrom.get(id) ?? userClaude, { ref: { plugin: id }, account: id.endsWith('@synced') })

  const importsOnly = (body) => body.split(/\r?\n/).every((l) => !l.trim() || l.trim().startsWith('@'))
  const ruleFiles = []
  await attempt('Claude: your rule files could not be read.', async () => {
    const files = claudeHomes.flatMap((d) => [join(d, 'CLAUDE.md'), ...entries(join(d, 'rules')).filter((e) => e.name.endsWith('.md')).map((e) => join(d, 'rules', e.name))])
    // Claude also reads CLAUDE.md in every folder above the one a chat starts in.
    for (let d = join(home, '.orca', 'bots'); ; d = dirname(d)) {
      files.push(join(d, 'CLAUDE.md'))
      if (slashes(d) === slashes(home) || dirname(d) === d) break
    }
    const have = [...new Set(files)].filter((f) => text(f).trim())
    // A file that only imports another, as Orca's account folder has, is one rule file with that one.
    const shims = have.filter((f) => importsOnly(text(f)))
    const main = have.filter((f) => !shims.includes(f))
    for (const f of main) {
      const own = slashes(f) === slashes(join(userClaude, 'CLAUDE.md'))
      ruleFiles.push({ path: f, name: tilde(f), also: own ? shims : [] })
    }
    if (!main.some((f) => slashes(f) === slashes(join(userClaude, 'CLAUDE.md')))) for (const f of shims) ruleFiles.push({ path: f, name: tilde(f), also: [] })
  })
  for (const r of ruleFiles) add('claude', 'rules', r.name, r.path, { ref: { path: [r.path, ...r.also] } })
  for (const f of managed) if (existsSync(f)) add('claude', 'rules', f, f, { managed: true })
  await attempt('Claude: your MCP server list could not be read.', async () => {
    for (const f of [join(home, '.claude.json'), ...profiles.map((d) => join(d, '.claude.json'))]) for (const n of Object.keys(json(f).mcpServers ?? {})) (userServers.add(n), add('claude', 'connector', n, f))
  })

  // ---- Codex ----
  const codexHome = env.CODEX_HOME || join(home, '.codex')
  let config = new Map()
  await attempt('Codex: config.toml could not be read.', async () => (config = tomlSections(text(join(codexHome, 'config.toml')))))
  const codexPlugins = new Map()
  const pluginsOff = config.get('features')?.get('plugins') === 'false'
  for (const [id, v] of tables(config, 'plugins')) {
    codexPlugins.set(id.split('@')[0], [...(codexPlugins.get(id.split('@')[0]) ?? []), id])
    if (!pluginsOff && v.get('enabled') !== 'false') add('codex', 'plugin', id.split('@')[0], join(codexHome, 'config.toml'), { ref: { plugin: id } })
  }
  for (const [name, v] of tables(config, 'mcp_servers')) if (v.get('enabled') !== 'false') add('codex', 'connector', name, join(codexHome, 'config.toml'))
  await attempt('Codex: AGENTS.md could not be read.', async () => {
    for (const name of ['AGENTS.override.md', 'AGENTS.md']) {
      const f = join(codexHome, name)
      if (text(f).trim()) add('codex', 'rules', tilde(f), f, { ref: { move: f } })
    }
  })
  await attempt('Codex: your skill folders could not be read.', async () => {
    for (const dir of [join(codexHome, 'skills'), join(home, '.agents', 'skills')])
      for (const [name, s] of skillsIn(dir)) if (!isOrcaPart(name)) add('codex', 'skill', name, s.path, { ...named(name), ref: { move: s.path } })
  })
  await attempt('Codex: hooks.json could not be read.', async () => facts.push(...hookFacts('codex', json(join(codexHome, 'hooks.json')).hooks, tilde(join(codexHome, 'hooks.json')))))

  // ---- Antigravity ----
  const agy = join(home, '.gemini', 'config')
  await attempt('Antigravity: your rule files could not be read.', async () => {
    const files = [join(home, '.gemini', 'GEMINI.md'), ...entries(join(agy, 'rules')).filter((e) => e.name.endsWith('.md')).map((e) => join(agy, 'rules', e.name))]
    for (const f of files) if (text(f).trim()) add('antigravity', 'rules', tilde(f), f, { ref: { move: f } })
  })
  await attempt('Antigravity: your skill folders could not be read.', async () => {
    for (const [name, s] of skillsIn(join(agy, 'skills'))) if (!isOrcaPart(name)) add('antigravity', 'skill', name, s.path, { ...named(name), ref: { folder: s.folder } })
  })
  await attempt('Antigravity: your plugins could not be read.', async () => {
    const switched = json(join(agy, 'config.json')).plugins ?? {}
    for (const name of folders(join(agy, 'plugins'))) if (switched[name]?.enabled !== false) add('antigravity', 'plugin', name, join(agy, 'plugins', name), { ref: { folder: name } })
  })
  await attempt('Antigravity: mcp_config.json could not be read.', async () => {
    for (const [n, v] of Object.entries(json(join(agy, 'mcp_config.json')).mcpServers ?? {})) if (!v?.disabled) add('antigravity', 'connector', n, join(agy, 'mcp_config.json'))
  })
  await attempt('Antigravity: hooks.json could not be read.', async () => facts.push(...hookFacts('antigravity', json(join(agy, 'hooks.json')), tilde(join(agy, 'hooks.json')))))

  // ---- what each bot's newest chat loaded, and what Orca says it inherits ----
  const projectRoots = [...new Set(claudeHomes.map((d) => join(d, 'projects')).filter(existsSync).map(real))]
  const codexBots = bots.filter((b) => b.provider === 'codex')
  let codexChats = new Map()
  await attempt('Codex: chat records could not be read.', async () => (codexChats = await codexRecords(codexHome, codexBots)))

  // Asked all at once: one command per bot would otherwise take most of the check's time.
  const checkable = (b) => Object.hasOwn(PROVIDERS, b.provider)
  const allTools = await Promise.all(bots.map((b) => (checkable(b) ? botTools(b.name).catch(() => null) : null)))
  for (const [i, b] of bots.entries()) {
    // Nothing is listed for an agent Boatyard cannot check: a row must belong to one of PROVIDERS.
    if (!checkable(b)) {
      unknown.push(`${b.name}: Boatyard cannot check the agent it runs (${b.provider ?? 'not named'}).`)
      continue
    }
    const own = new Set()
    const tools = allTools[i]
    if (tools) {
      for (const t of tools.own ?? []) own.add(t.name)
      for (const t of tools.inherited ?? []) add(b.provider, 'connector', t.name, 'your own setup, as Orca lists it', { bot: b.name })
    } else unknown.push(`${b.name}: Orca did not list its tools.`)

    if (b.provider === 'claude') {
      let rec = null
      await attempt(`${b.name}: its chat record could not be read.`, async () => (rec = await claudeRecord(projectRoots, b.log)))
      if (!rec) {
        unknown.push(`${b.name}: no chat record was found, so connectors and account items are unknown.`)
        continue
      }
      const seen = (kind, name, source, more = {}) => add('claude', kind, name, source, { bot: b.name, chatAt: rec.at, ...more })
      for (const full of rec.skills) {
        const [plugin, rest] = full.includes(':') ? full.split(':') : [null, full]
        if (plugin === 'anthropic-skills') seen('skill', full, 'your claude.ai account', { ...named(full), account: true })
        else if (plugin) {
          if (!isOrcaPart(plugin)) seen('plugin', plugin, 'loaded in its latest chat', { ref: pluginIds.has(plugin) ? { plugin: pluginIds.get(plugin) } : {} })
        } else if (!isOrcaPart(rest) && !ownSkills.get(b.name)?.has(rest) && !CLAUDE_BUILTINS.has(rest)) {
          if (personal.has(rest)) seen('skill', rest, personal.get(rest), named(rest))
          else if (!shipped.has(rest) && !retired.has(rest)) seen('skill', rest, 'loaded in its latest chat, from a place Boatyard does not know')
        }
      }
      for (const [path, type] of rec.instructions) {
        if (slashes(path).startsWith(slashes(b.dir) + '/')) continue
        const rule = ruleFiles.find((r) => [r.path, ...r.also].some((p) => slashes(p) === slashes(path)))
        // Orca's account folder imports your own file: that is the same rule file.
        if (rule) continue
        seen('rules', tilde(path), path, { ref: { path }, managed: type === 'Managed' })
      }
      for (const raw of rec.servers) {
        const name = serverName(raw)
        // Plugin servers are covered by the plugin, and Claude's own cloud helper is built in.
        if (own.has(name) || /^plugin[_:]/.test(raw) || raw === 'claude-code-remote' || rec.needsAuth.has(name) || isOrcaPart(name)) continue
        // Not one of the bot's own tools, so it comes from your setup or your account, as a worker's would.
        seen('connector', name, name.startsWith('claude.ai ') ? 'your claude.ai account' : 'loaded in its latest chat', { account: true })
      }
    } else if (b.provider === 'codex') {
      const chat = codexChats.get(b.name)
      if (!chat) {
        unknown.push(`${b.name}: no Codex chat record was found, so account plugins and apps are unknown.`)
        continue
      }
      for (const [full, file] of chat) {
        const [plugin] = full.includes(':') ? full.split(':') : [null]
        const path = slashes(file)
        if (path.startsWith(slashes(b.dir) + '/') || path.includes('/skills/.system/')) continue
        if (plugin) {
          const id = /\/plugins\/cache\/([^/]+)\/([^/]+)\//.exec(path)
          const ids = codexPlugins.get(plugin) ?? (id ? [`${id[2]}@${id[1]}`] : null)
          add('codex', 'plugin', plugin, 'loaded in its latest chat', { bot: b.name, chatAt: chat.at, ref: ids ? { plugin: ids } : {}, account: true })
        } else if (!isOrcaPart(full)) {
          const folder = join(dirname(file))
          add('codex', 'skill', full, folder, { bot: b.name, chatAt: chat.at, ...named(full), ref: /[\\/]skills[\\/][^\\/]+$/.test(folder) ? { move: folder } : {} })
        }
      }
    } else {
      unknown.push(`${b.name}: Antigravity chat records are not read, so only its folders were checked.`)
    }
  }
  // Account items show up only in chats. With no bot on an agent, no chat of it was read.
  for (const [agent, label] of [['claude', 'Claude connectors and account items'], ['codex', 'Codex account plugins and apps'], ['antigravity', 'Antigravity built-in and account items']])
    if (!bots.some((b) => b.provider === agent)) unknown.push(`No bot runs ${agent === 'antigravity' ? 'Antigravity' : agent === 'codex' ? 'Codex' : 'Claude'}, so ${label} that workers get are unknown.`)
  unknown.push('Organisation policy set in the registry or by a server, and what a project’s own files add to a worker, are not checked.')

  const trusted = new Set(tables(config, 'projects').filter(([, v]) => /trusted/.test(v.get('trust_level') ?? '') && !/untrusted/.test(v.get('trust_level'))).map(([p]) => slashes(p)))
  return { bots: bots.map((b) => ({ ...b, codexTrusted: trusted.has(slashes(b.dir)) })), facts, unknown }
}

function managedRules() {
  if (process.platform === 'win32') return [join(process.env.ProgramFiles || 'C:\\Program Files', 'ClaudeCode', 'CLAUDE.md')]
  return [process.platform === 'darwin' ? '/Library/Application Support/ClaudeCode/CLAUDE.md' : '/etc/claude-code/CLAUDE.md']
}
