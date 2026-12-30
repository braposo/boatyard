// Setups: export, import, backup and snapshots. Everything Boatyard writes here stays under
// <home>/.orca/boatyard, through one writer that refuses anywhere else: snapshots/, imports/ and
// staging/ (skills waiting to be copied). Skills reach a bot only through the skill store's confirmed
// copy. Nothing here removes a bot, a skill or a rule; the only removal is of old snapshots.
import { lstat, mkdir, readFile, readdir, realpath, unlink } from 'node:fs/promises'
import { createHash, randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { TYPES, readSettings } from '../bundled/pick.mjs'
import { closure } from '../bundled/add-skills.mjs'
import { buildCreate, skillList, PROOF_LINE } from './offer.mjs'
import { isName } from './skillstore.mjs'
import { writeWhole } from './write.mjs'
import { ZIP_LIMITS, readZip, refuse, writeZip } from './zip.mjs'
import { LOCAL_KINDS, checkSkillFile, cleanSettings, licenceOf, mergeSettings, newBundle, oneLine, openBundle, packBundle, skillDir, slugOf, sourceOf } from './share.mjs'

export const SNAPSHOTS_KEPT = 20
const SNAPSHOT_RE = /^snapshot-\d{8}-\d{9}-[0-9a-f]{6}\.zip$/
// A snapshot leaves room for its README and manifest, so it never fails for being full.
const ROOM = { files: ZIP_LIMITS.entries - 20, bytes: ZIP_LIMITS.unpacked - 512 * 1024 }
/** Base64 characters in one answer or request: a panel answer is at most 1 MiB. */
export const CHUNK = 128 * 1024
const BUNDLED = fileURLToPath(new URL('../bundled', import.meta.url))
const ADD_LINE = /Add these skills once, before other work(?: \([^)\n]*\))?: ~\/\.orca\/boatyard\/live\/add-skills(?: [a-z0-9-]+)+\.?/g
// Boatyard writes this into a copied skill so Codex lists it, or not. The copy that receives it gets its own.
const CODEX_POLICY = /^policy:\r?\n {2}allow_implicit_invocation: (true|false)\r?\n$/
const HIDDEN_LINE = /^disable-model-invocation:.*\r?\n/m

const hash = (value, length = 16) => createHash('sha256').update(value).digest('hex').slice(0, length)
const inside = (child, root) => child === root || child.toLowerCase().startsWith(root.toLowerCase() + sep.toLowerCase())
const utf8 = new TextDecoder('utf-8', { fatal: true })
const bytesOf = (files) => Object.values(files).reduce((n, t) => n + Buffer.byteLength(t), 0)

/** Writes under `root` and nowhere else, links followed. */
export function boatyardWriter(root) {
  const outside = () => refuse('Boatyard writes only inside its own folder, so nothing was written there.', 'outside')
  return async function put(rel, data, { keep = false } = {}) {
    const parts = rel.split('/')
    if (!parts.every((p) => p && p !== '.' && p !== '..' && !/[\\:]/.test(p))) throw outside()
    await mkdir(root, { recursive: true })
    const base = await realpath(root)
    let dir = root
    for (const part of parts.slice(0, -1)) {
      dir = join(dir, part)
      await mkdir(dir).catch((e) => {
        if (e.code !== 'EEXIST') throw e
      })
      if (!inside(await realpath(dir), base)) throw outside()
    }
    const path = join(dir, parts.at(-1))
    const there = await lstat(path).catch(() => null)
    if (there && !there.isFile()) throw outside()
    // `keep`: a file already there must hold the same words, and is left alone.
    if (keep && there) {
      if ((await readFile(path, 'utf8')) !== data) throw refuse(`${rel} is already there with other words. Nothing was overwritten.`, 'exists')
      return path
    }
    await writeWhole(path, data, { exclusive: keep })
    return path
  }
}

export function createSetups({ home = homedir(), bundled = BUNDLED, store, own, listBots, suggest = async () => null, now = () => Date.now() }) {
  const root = join(home, '.orca', 'boatyard')
  const put = boatyardWriter(root)
  let exported = null // { id, files, zip }
  let upload = null // { id, total, parts, length, zip?, files?, bundle? }

  const shippedNames = async () => new Set(await own.skillNames())
  const text = async (path) => readFile(path, 'utf8').catch(() => null)
  const plainFile = async (path, max = 256 * 1024) => {
    const s = await lstat(path).catch(() => null)
    return s?.isFile() && s.size <= max ? readFile(path, 'utf8') : null
  }
  const settingsNow = () => {
    const s = readSettings(join(root, 'settings.json'))
    if (s.broken) throw refuse('Your Boatyard settings.json could not be read, so private bots cannot be told apart. Fix or remove that file.', 'broken')
    return s.value
  }
  const isPrivate = (bot, names) => names.some((n) => [bot.name, bot.folder, bot.id].some((x) => x.toLowerCase() === n.toLowerCase()))
  async function botTypes() {
    try {
      const saved = JSON.parse(await readFile(join(root, 'follow.json'), 'utf8')).bots
      return Object.fromEntries(Object.entries(saved).filter(([, v]) => TYPES.includes(v?.type)).map(([id, v]) => [id, v.type]))
    } catch {
      return {}
    }
  }

  // ---- reading this computer ----
  /** A bot's SOUL.md, without the line that had it add Boatyard's skills. Never MEMORY.md. */
  async function instructionsOf(bot) {
    const soul = await plainFile(join(bot.homeDir, 'SOUL.md'))
    return soul === null ? null : soul.replace(ADD_LINE, '').replace(/[ \t]+$/gm, '')
  }
  const purposeOf = (soul) => oneLine((soul ?? '').split(/\r?\n\s*\r?\n/).map((p) => p.trim()).find((p) => p && !p.startsWith('#') && !p.startsWith('---')) ?? '')

  /** Every file of a skill that is packed, or why it cannot be. */
  async function packedFiles(dir, name, notes) {
    const files = {}
    let size = 0
    let count = 0
    async function walk(at, prefix, depth) {
      if (depth > 6) throw refuse(`${name} is nested too deeply.`, 'too_big')
      for (const e of (await readdir(at, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
        const rel = `${prefix}${e.name}`
        const path = join(at, e.name)
        if (e.isSymbolicLink()) throw refuse(`${name} cannot be shared: it contains a link (${rel}).`, 'has_link')
        if (e.isDirectory()) {
          await walk(path, `${rel}/`, depth + 1)
          continue
        }
        if (!e.isFile()) throw refuse(`${name} cannot be shared: ${rel} is not a plain file.`, 'bad_file')
        size += (await lstat(path)).size
        if (++count > ZIP_LIMITS.entries || size > ZIP_LIMITS.unpacked) throw refuse(`${name} is too large to share.`, 'too_big')
        if (rel === 'agents/openai.yaml' && CODEX_POLICY.test(await readFile(path, 'utf8'))) {
          notes.push(`${name}: left out agents/openai.yaml, which Boatyard writes itself.`)
          continue
        }
        let body = ''
        if (/\.(md|txt)$/i.test(rel)) {
          try {
            body = utf8.decode(await readFile(path))
          } catch {
            throw refuse(`${name} cannot be shared: ${rel} is not UTF-8 text.`, 'not_text')
          }
        }
        checkSkillFile(name, rel, body)
        files[rel] = body
      }
    }
    await walk(dir, '', 0)
    return files
  }

  /** One ticked skill as a manifest entry: a shipped one by name, any other with its files. */
  async function skillEntry(id, bot, label, shipped, notes) {
    const name = id.split(':').at(-1)
    if (!isName(name)) throw refuse('That skill could not be found.', 'bad_name')
    const src = await store.resolveSource(id)
    const skillText = (await text(join(src.dir, 'SKILL.md'))) ?? ''
    if (shipped.has(name)) {
      const theirs = join(bundled, 'skills', name)
      const ours = (await text(join(theirs, 'SKILL.md'))) ?? ''
      const plain = (t) => t.replace(HIDDEN_LINE, '').replace(/\r\n/g, '\n')
      if (plain(ours) !== plain(skillText)) notes.push(`${name}: your copy differs from the shipped one. Only the name is written, so the receiver gets theirs.`)
      const licence = licenceOf(ours, (await text(join(theirs, 'LICENSE.txt'))) ?? '') || 'MIT'
      return { name, bot, shipped: true, hidden: HIDDEN_LINE.test(skillText), source: 'Boatyard', licence, files: null }
    }
    const files = await packedFiles(src.dir, name, notes)
    return { name, bot, shipped: false, hidden: false, source: sourceOf(skillText) || label, licence: licenceOf(skillText, files['LICENSE.txt'] ?? ''), files }
  }

  async function localFiles() {
    const templates = {}
    const imports = {}
    const folders = async (dir) => (await readdir(dir, { withFileTypes: true }).catch(() => [])).filter((e) => e.isDirectory() && isName(e.name)).map((e) => e.name).sort()
    for (const id of await folders(join(root, 'templates'))) {
      const body = await plainFile(join(root, 'templates', id, 'template.json'), 64 * 1024)
      if (body !== null) templates[id] = body
    }
    for (const id of await folders(join(root, 'imports'))) {
      for (const file of (await readdir(join(root, 'imports', id))).sort()) {
        if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}\.md$/.test(file)) continue
        const body = await plainFile(join(root, 'imports', id, file))
        if (body !== null) imports[`${id}/${file}`] = body
      }
    }
    return { templates, imports }
  }

  // ---- what the panel shows ----
  async function options() {
    const eff = await own.read()
    const shipped = await shippedNames()
    const all = await store.readAll()
    const types = await botTypes()
    const rows = await store.bots()
    const privateNames = eff.privateBots ?? []
    return {
      ok: true,
      bots: rows.map((b) => ({
        folder: b.folder,
        name: b.name,
        private: isPrivate(b, privateNames),
        type: types[b.id] ?? 'normal',
        skills: (all.bots.find((x) => x.folder === b.folder)?.on ?? []).map((s) => ({ id: `bot:${b.folder}:${s.name}`, name: s.name, shipped: shipped.has(s.name) }))
      })),
      library: all.library.filter((l) => !l.id.startsWith('bot:')).map((l) => ({ id: l.id, name: l.name, label: l.label })),
      chart: eff.setups.some((s) => s.chart.trim()),
      rules: eff.rules.filter((r) => r.text.trim()).length,
      ownRules: eff.ownRules.length,
      types: TYPES,
      snapshots: await listSnapshots(),
      kept: SNAPSHOTS_KEPT
    }
  }

  // ---- export ----
  async function gather(input) {
    const backup = input.mode === 'backup'
    const settings = settingsNow()
    const eff = await own.read()
    const shipped = await shippedNames()
    const rows = await store.bots()
    const all = await store.readAll()
    const types = await botTypes()
    const notes = []
    const b = newBundle(backup ? 'backup' : 'team')
    for (const k of ['author', 'version', 'licence']) b[k] = oneLine(input[k])
    const slugs = new Set()
    const slugByFolder = new Map()
    for (const folder of Array.isArray(input.bots) ? input.bots : []) {
      const bot = rows.find((r) => r.folder === folder)
      if (!bot) throw refuse('A ticked bot is not in your bot list any more.', 'bad_bot')
      const soul = await instructionsOf(bot)
      if (soul === null) notes.push(`${bot.name}: it has no SOUL.md Boatyard can read, so no instructions are packed.`)
      if (!backup && soul?.includes('.orca/boatyard/imports/')) notes.push(`${bot.name}: its instructions point to a file under ~/.orca/boatyard/imports/ on this computer. That file is not packed, so the receiver will not have it.`)
      const slug = slugOf(bot.name, slugs)
      slugByFolder.set(folder, slug)
      const chosen = input.types?.[folder]
      b.bots.push({ slug, name: bot.name, type: TYPES.includes(chosen) ? chosen : (types[bot.id] ?? 'normal'), coding: Boolean(soul?.includes(PROOF_LINE)), purpose: purposeOf(soul), instructions: soul })
    }
    const dirs = new Set()
    for (const id of Array.isArray(input.skills) ? input.skills : []) {
      const part = String(id).split(':')
      const slug = part[0] === 'bot' ? (slugByFolder.get(part[1]) ?? null) : null
      const label = part[0] === 'bot' ? `Bot ${rows.find((r) => r.folder === part[1])?.name ?? part[1]}` : (all.library.find((l) => l.id === id)?.label ?? 'Yours')
      const entry = await skillEntry(String(id), slug, label, shipped, notes)
      const dir = skillDir(entry).toLowerCase()
      if (dirs.has(dir)) throw refuse(`Two ticked skills are both called ${entry.name}. Untick one.`, 'twice')
      dirs.add(dir)
      b.skills.push(entry)
    }
    if (input.chart) b.chart = eff.setups.map((s) => s.chart).filter((c) => c.trim()).join('\n\n') || null
    if (input.rules) b.houseRules = eff.rules.map((r) => r.text.trim()).filter(Boolean)
    if (input.ownRules) b.ownRules = eff.ownRules
    if (backup) {
      if (input.settings !== false) {
        const kept = cleanSettings(settings).value
        if (!input.ownRules) delete kept.ownRules
        b.settings = kept
      }
      Object.assign(b, await localFiles())
    } else if (b.bots.length === 1 && !b.chart && !b.houseRules && !b.ownRules) b.kind = 'bot'
    else if (!b.bots.length && b.skills.length && !b.chart && !b.houseRules && !b.ownRules) b.kind = 'skill'
    if (!b.bots.length && !b.skills.length && !b.chart && !b.houseRules?.length && !b.ownRules?.length && !b.settings) throw refuse('Tick something to save.', 'nothing')
    return { bundle: b, notes }
  }

  async function exportZip(input = {}) {
    const { bundle, notes } = await gather(input)
    const files = packBundle(bundle)
    const zip = writeZip(files)
    exported = { id: randomUUID(), files, zip }
    const day = new Date(now()).toISOString().slice(0, 10)
    return {
      ok: true,
      id: exported.id,
      name: `boatyard-${bundle.kind}-${day}.zip`,
      size: zip.length,
      notes: [...(bundle.kind === 'backup' ? ['This backup holds your private rules and settings. Keep it on your own computer.'] : []), ...notes],
      files: files.map((f) => ({ name: f.name, size: Buffer.byteLength(f.text) }))
    }
  }

  /** The built zip, in pieces the panel can hold. */
  function zipPart({ id, offset = 0 } = {}) {
    if (!exported || exported.id !== id || !Number.isInteger(offset) || offset < 0) return { ok: false, message: 'Preview the zip again.' }
    const step = (CHUNK / 4) * 3
    return { ok: true, data: exported.zip.subarray(offset, offset + step).toString('base64'), next: offset + step, done: offset + step >= exported.zip.length }
  }

  /** One file's text, from the zip being saved or the one opened. */
  function file({ id, name, offset = 0 } = {}) {
    const from = [exported, upload].find((x) => x && x.id === id && x.files)
    const found = from?.files.find((f) => f.name === name)
    if (!found || !Number.isInteger(offset) || offset < 0) return { ok: false, message: 'Open that zip again.' }
    const step = 64 * 1024
    return { ok: true, text: found.text.slice(offset, offset + step), next: offset + step, done: offset + step >= found.text.length }
  }

  // ---- reading a zip from the panel ----
  async function receive({ id, data, total } = {}) {
    const bad = (message) => {
      upload = null
      return { ok: false, message }
    }
    if (typeof data !== 'string' || data.length > CHUNK || !Number.isInteger(total) || total < 1) return bad('That file could not be read.')
    if (total > ZIP_LIMITS.bytes) return bad('That zip is over 8 MB.')
    if (!id) upload = { id: randomUUID(), total, parts: [], length: 0 }
    else if (!upload || upload.id !== id || upload.total !== total) return bad('Choose the file again.')
    const part = Buffer.from(data, 'base64')
    upload.parts.push(part)
    upload.length += part.length
    if (upload.length > total || !part.length) return bad('That file could not be read.')
    if (upload.length < total) return { ok: true, id: upload.id, done: false }
    try {
      upload.zip = Buffer.concat(upload.parts)
      upload.files = readZip(upload.zip)
      upload.bundle = openBundle(upload.files)
    } catch (e) {
      return bad(e.userMessage ?? 'That zip could not be read.')
    }
    return { ok: true, done: true, ...(await describe()) }
  }

  /** Turned-off skills too: the copy skips those as well, so the panel must offer a new name for them. */
  const skillNamesOf = (row) => [...(row?.on ?? []), ...(row?.off ?? [])].map((s) => s.name)

  async function describe() {
    const { bundle: b, files, id } = upload
    const shipped = await shippedNames()
    const listed = (await listBots()).map((x) => x.name)
    const rows = await store.bots()
    const all = await store.readAll()
    return {
      id,
      kind: b.kind,
      author: b.author,
      version: b.version,
      licence: b.licence,
      restorable: LOCAL_KINDS.includes(b.kind),
      files: files.map((f) => ({ name: f.name, size: Buffer.byteLength(f.text) })),
      bots: b.bots.map((x) => ({ slug: x.slug, name: x.name, type: x.type, exists: listed.find((n) => n.toLowerCase() === x.name.toLowerCase()) ?? null })),
      skills: b.skills.map((s) => ({ key: skillDir(s), name: s.name, bot: s.bot, shipped: s.shipped, available: !s.shipped || shipped.has(s.name), taken: !s.shipped && shipped.has(s.name), source: s.source, licence: s.licence })),
      targets: rows.filter((r) => r.writable).map((r) => ({ folder: r.folder, name: r.name, skills: skillNamesOf(all.bots.find((x) => x.folder === r.folder)) })),
      rules: b.houseRules?.length ?? 0,
      ownRules: b.ownRules?.length ?? 0,
      chart: Boolean(b.chart),
      skipped: b.skipped
    }
  }

  const uploaded = (id) => {
    if (!upload?.bundle || upload.id !== id) throw refuse('Choose the zip again.', 'expired')
    return upload
  }

  /** Has the bot this skill, on or turned off? */
  const has = async (bot, name) => Boolean((await lstat(join(bot.skillsDir, name)).catch(() => null)) || (await lstat(join(bot.disabledDir, name)).catch(() => null)))

  /** A packed skill's files, waiting under Boatyard's folder for the confirmed copy. */
  function staged(name, files) {
    const id = hash(JSON.stringify([name, files]))
    return { source: `staged:${id}:${name}`, writes: Object.entries(files).map(([rel, body]) => [`staging/${id}/${name}/${rel}`, body]) }
  }

  // ---- import ----
  async function planImport(input) {
    const { bundle: b, zip } = uploaded(input.uploadId)
    const shipped = await shippedNames()
    const needs = JSON.parse((await text(join(bundled, 'needs.json'))) ?? '{}')
    const rows = await store.bots()
    const listed = async () => new Set((await listBots()).map((x) => x.name.toLowerCase()))
    const present = await listed()
    const newBots = []
    const names = new Set()
    for (const slug of Array.isArray(input.bots) ? input.bots : []) {
      const bot = b.bots.find((x) => x.slug === slug)
      if (!bot) throw refuse('That bot is not in the zip.', 'bad_input')
      const low = bot.name.toLowerCase()
      if (present.has(low)) throw refuse(`${bot.name} is already in your bot list, so it is the same bot: it gets no second card and nothing of it is changed.`, 'exists')
      if (names.has(low)) throw refuse(`The zip has two bots called ${bot.name}. Tick one.`, 'twice')
      names.add(low)
      newBots.push({ ...bot, card: [], packed: [] })
    }
    const summary = []
    const writes = []
    const direct = new Map() // folder -> { bot, sources, names }
    for (const choice of Array.isArray(input.skills) ? input.skills : []) {
      const s = b.skills.find((x) => skillDir(x) === choice?.key)
      if (!s) throw refuse('That skill is not in the zip.', 'bad_input')
      const fresh = choice.to ? null : newBots.find((x) => x.slug === s.bot)
      const target = choice.to ? rows.find((r) => r.folder === choice.to && r.writable) : null
      if (!fresh && !target) throw refuse(`Choose which bot gets ${s.name}.`, 'bad_input')
      const name = !s.shipped && typeof choice.rename === 'string' && choice.rename.trim() ? choice.rename.trim() : s.name
      if (!isName(name)) throw refuse(`${name} is not a skill name Boatyard accepts.`, 'bad_name')
      const skip = (why) => summary.push(`  = ${name}: ${why}`)
      if (s.shipped && !shipped.has(name)) {
        skip('this Boatyard does not ship it. Nothing is added.')
        continue
      }
      if (!s.shipped && shipped.has(name)) {
        skip('Boatyard ships a skill of that name, so it is skipped. Rename it to add it.')
        continue
      }
      let group = null
      if (target) {
        group = direct.get(target.folder) ?? direct.set(target.folder, { bot: target.name, sources: [], names: new Set() }).get(target.folder)
        if ((await has(target, name)) || group.names.has(name)) {
          skip(`${target.name} already has it, so it is skipped.`)
          continue
        }
        group.names.add(name)
      } else if ([...fresh.card.map((c) => c.name), ...fresh.packed.map((p) => p.name)].includes(name)) {
        skip('another ticked skill has this name, so it is skipped.')
        continue
      }
      if (s.shipped) {
        if (group) group.sources.push(`bundled:${name}`)
        else fresh.card.push({ name, hidden: s.hidden })
        continue
      }
      const files = { ...s.files }
      if (name !== s.name) files['SKILL.md'] = files['SKILL.md'].replace(/^(\uFEFF?---\r?\n(?:(?!---).*\r?\n)*?name:)[^\r\n]*/, `$1 ${name}`)
      const stage = staged(name, files)
      writes.push(...stage.writes)
      if (group) group.sources.push(stage.source)
      else fresh.packed.push({ name, source: stage.source })
    }

    const rules = [...(input.rules ? (b.houseRules ?? []) : []), ...(input.ownRules ? (b.ownRules ?? []) : [])]
    const chart = input.chart ? b.chart : null
    if ((rules.length || chart) && !newBots.length) throw refuse('Imported rules and the team chart are read only by new bots from this import. Tick a bot, or untick them.', 'bad_input')
    const id = hash(zip)
    const cards = []
    const commands = []
    const later = []
    for (const bot of newBots) {
      const body = [
        `# ${bot.name}`,
        'Imported with Boatyard. Follow this before any work.',
        '## Instructions',
        bot.instructions?.trim() || 'No instructions came with this bot.',
        ...(rules.length ? ['## Rules that came with this bot', 'They apply only to the bots of this import.', rules.map((r) => `- ${r}`).join('\n')] : []),
        ...(chart ? ['## Team chart that came with this bot', `\`\`\`text\n${chart.replaceAll('```', "'''").trim()}\n\`\`\``] : [])
      ].join('\n\n') + '\n'
      const there = await text(join(root, 'imports', id, `${bot.slug}.md`))
      const rel = `imports/${id}/${bot.slug}${there === null || there === body ? '' : `-${hash(body, 8)}`}.md`
      writes.push([rel, body])
      // A skill the listed ones read anyway comes along by itself, and stays hidden.
      const shown = bot.card.filter((c) => !c.hidden).map((c) => c.name)
      const listedNames = bot.card.filter((c) => !c.hidden || !closure(shown, needs).includes(c.name)).map((c) => c.name)
      const purpose = bot.purpose.replace(/['"`$\\<>|&*\u2018\u2019\u201a\u201b\u201c\u201d\u201e\u201f]/g, '').replace(/^[-\s]+/, '').slice(0, 200).trim()
      const suggestion = await suggest(bot.type)
      const form = { name: bot.name, purpose: purpose || `Imported bot ${bot.name}`, coding: bot.coding }
      const build = (skills) => buildCreate(form, null, { suggestion, skills, packs: [], team: `Before any work, reads ~/.orca/boatyard/${rel} and follows it` })
      let card = build(listedNames)
      // Too many names for a card go in a list file; nothing else of this card may move into live/.
      if (card.ok && card.files.some((f) => f.dir === 'cards')) {
        const list = skillList(listedNames)
        card = build([list.token])
        if (card.ok) card.files = [...card.files, list.file]
      }
      if (!card.ok) throw refuse(`${bot.name}: ${card.message}`, 'bad_form')
      cards.push(...card.files)
      commands.push({ bot: bot.name, command: card.command })
      if (bot.packed.length) later.push({ bot: bot.name, sources: bot.packed.map((p) => p.source) })
      summary.unshift(`  + ${bot.name}: a create command for you to paste into a bot’s chat${listedNames.length ? `; it adds ${listedNames.join(', ')} itself` : ''}${bot.packed.length ? `; ${bot.packed.map((p) => p.name).join(', ')} wait for the bot` : ''}`)
    }
    const nowRows = [...direct].filter(([, g]) => g.sources.length).map(([folder, g]) => ({ folder, bot: g.bot, sources: g.sources }))
    for (const g of nowRows) summary.push(`  + ${[...g.sources].map((s) => s.split(':').at(-1)).join(', ')} for ${g.bot}, after one more confirm`)
    if (!commands.length && !nowRows.length) throw refuse(summary.length ? `Nothing to add. ${summary.map((s) => s.trim()).join(' ')}` : 'Tick something to import.', 'nothing')
    return {
      summary: ['Import from this zip:', ...summary, 'A snapshot is taken first. Nothing that exists is overwritten.'],
      exec: async () => {
        const after = await listed()
        const appeared = newBots.find((x) => after.has(x.name.toLowerCase()))
        if (appeared) throw refuse(`${appeared.name} appeared meanwhile, so nothing was imported.`, 'exists')
        await takeSnapshot()
        for (const [rel, body] of writes) await put(rel, body, { keep: true })
        await own.keep(cards)
        return { message: commands.length ? 'Ready. Paste each command into a bot’s chat.' : 'Ready. Confirm each copy below.', commands, later, copy: nowRows }
      }
    }
  }

  /** Where a waiting copy goes, once the bot is there. */
  async function waiting({ bot, sources } = {}) {
    if (!Array.isArray(sources) || !sources.length || sources.length > 40 || !sources.every((s) => /^(bundled|staged:[0-9a-f]{16}):[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(s))) return { ok: false, message: 'Nothing to copy.' }
    const found = (await store.bots()).find((b) => b.name === bot)
    if (!found) return { ok: false, message: `${oneLine(bot, 64)} is not in your bot list yet. Its skills wait for the bot.` }
    return { ok: true, folder: found.folder, sources }
  }

  // ---- snapshots ----
  async function listSnapshots() {
    const dir = join(root, 'snapshots')
    const found = (await readdir(dir).catch(() => [])).filter((n) => SNAPSHOT_RE.test(n)).sort().reverse()
    return found.map((name) => ({ name, at: Date.UTC(+name.slice(9, 13), +name.slice(13, 15) - 1, +name.slice(15, 17), +name.slice(18, 20), +name.slice(20, 22), +name.slice(22, 24)) }))
  }

  /** What is on this computer now, private bots left out. What does not fit is named, not dropped silently. */
  async function snapshotBundle() {
    const settings = cleanSettings(settingsNow()).value
    const eff = await own.read()
    const shipped = await shippedNames()
    const rows = (await store.bots()).filter((bot) => !isPrivate(bot, eff.privateBots ?? []))
    const all = await store.readAll()
    const types = await botTypes()
    const b = newBundle('snapshot')
    b.settings = settings
    b.chart = eff.setups.map((s) => s.chart).filter((c) => c.trim()).join('\n\n') || null
    b.houseRules = eff.rules.map((r) => r.text.trim()).filter(Boolean)
    b.ownRules = eff.ownRules
    let files = 10
    let bytes = bytesOf({ a: JSON.stringify(settings), b: b.chart ?? '', c: b.houseRules.join('\n'), d: b.ownRules.join('\n') })
    const fits = (entries, what) => {
      const n = Object.keys(entries).length
      const size = bytesOf(entries)
      if (files + n > ROOM.files || bytes + size > ROOM.bytes) {
        b.skipped.push(`${what}: no room in the snapshot`)
        return false
      }
      files += n
      bytes += size
      return true
    }
    const local = await localFiles()
    for (const [id, body] of Object.entries(local.templates)) if (fits({ [id]: body }, `template ${id}`)) b.templates[id] = body
    for (const [rel, body] of Object.entries(local.imports)) if (fits({ [rel]: body }, `imports/${rel}`)) b.imports[rel] = body
    const slugs = new Set()
    const skills = []
    for (const bot of rows) {
      const slug = slugOf(bot.name, slugs)
      const soul = await instructionsOf(bot)
      const instructions = soul !== null && fits({ soul }, `instructions of ${bot.name}`) ? soul : null
      b.bots.push({ slug, name: bot.name, type: types[bot.id] ?? 'normal', coding: Boolean(soul?.includes(PROOF_LINE)), purpose: purposeOf(soul), instructions })
      for (const s of all.bots.find((x) => x.folder === bot.folder)?.on ?? []) skills.push({ bot, slug, name: s.name })
    }
    for (const s of skills) {
      try {
        const entry = await skillEntry(`bot:${s.bot.folder}:${s.name}`, s.slug, `Bot ${s.bot.name}`, shipped, [])
        if (entry.shipped || fits(entry.files, `${s.name} of ${s.bot.name}`)) b.skills.push(entry)
      } catch (e) {
        b.skipped.push(oneLine(`${s.name} of ${s.bot.name}: ${e.userMessage ?? 'it could not be read'}`, 300))
      }
    }
    return b
  }

  async function takeSnapshot() {
    try {
      const zip = writeZip(packBundle(await snapshotBundle()))
      const stamp = new Date(now()).toISOString().replace(/[-:.Z]/g, '').replace('T', '-')
      const name = `snapshot-${stamp}-${randomUUID().slice(0, 6)}.zip`
      await put(`snapshots/${name}`, zip)
      // The newest is always kept, whatever the clock says.
      const old = (await listSnapshots()).filter((s) => s.name !== name).slice(SNAPSHOTS_KEPT - 1)
      for (const s of old) await unlink(join(root, 'snapshots', s.name)).catch(() => {})
      return name
    } catch (e) {
      throw refuse(`The snapshot could not be saved, so nothing else was done. ${e?.userMessage ?? ''}`.trim(), 'snapshot_failed')
    }
  }

  const planSnapshot = () => ({
    summary: ['Take a snapshot now.', `Boatyard keeps the newest ${SNAPSHOTS_KEPT} and removes older ones.`],
    exec: async () => (await takeSnapshot(), { message: 'Snapshot taken.' })
  })

  // ---- restore ----
  async function planRestore(input) {
    let zip
    if (input.uploadId) zip = uploaded(input.uploadId).zip
    else {
      if (!SNAPSHOT_RE.test(input.snapshot ?? '')) throw refuse('That snapshot could not be found.', 'bad_input')
      // Read now: taking the next snapshot may remove this one.
      zip = await readFile(join(root, 'snapshots', input.snapshot)).catch(() => {
        throw refuse('That snapshot could not be found.', 'bad_input')
      })
    }
    const b = openBundle(readZip(zip))
    if (!LOCAL_KINDS.includes(b.kind)) throw refuse('Only a backup or a snapshot can be restored. Import a shared zip instead.', 'bad_input')
    const changes = []
    const kept = []
    const writes = []
    const copies = new Map() // bot name -> sources
    let saved = null
    let defaults = null
    if (b.settings) {
      const clean = cleanSettings(b.settings)
      saved = clean.value
      defaults = JSON.parse(await readFile(join(bundled, 'defaults.json'), 'utf8'))
      const merged = mergeSettings(settingsNow(), saved, defaults, b.settings)
      changes.push(...merged.changes)
      kept.push(...merged.kept, ...clean.dropped.map((d) => `Not restored, because Boatyard would not have saved it: ${d}`))
    }
    const local = await localFiles()
    const owned = [
      ...Object.entries(b.templates).map(([id, body]) => [`templates/${id}/template.json`, body, local.templates[id]]),
      ...Object.entries(b.imports).map(([rel, body]) => [`imports/${rel}`, body, local.imports[rel]])
    ]
    for (const [rel, body, current] of owned) {
      if (current === body) continue
      changes.push(`${current === undefined ? 'Put back' : 'Replace'} ${rel}`)
      writes.push([rel, body, false])
    }
    for (const id of Object.keys(local.templates)) if (!Object.hasOwn(b.templates, id)) kept.push(`Template ${id}, added since`)
    for (const rel of Object.keys(local.imports)) if (!Object.hasOwn(b.imports, rel)) kept.push(`imports/${rel}, added since`)

    const rows = await store.bots()
    const all = await store.readAll()
    const shipped = await shippedNames()
    const privateNames = settingsNow().privateBots ?? []
    for (const was of b.bots) {
      const bot = rows.find((r) => r.name === was.name)
      if (!bot) {
        kept.push(`${was.name} is not in your bot list. Boatyard cannot make a bot here; import the zip to get its command.`)
        continue
      }
      const soul = await instructionsOf(bot)
      if (was.instructions !== null && soul !== was.instructions) kept.push(`${bot.name}: its instructions differ. Boatyard does not edit them.`)
      const skills = b.skills.filter((s) => s.bot === was.slug)
      for (const s of skills) {
        if (await has(bot, s.name)) {
          if (!s.shipped) {
            const differs = await Promise.all(Object.entries(s.files).map(async ([rel, body]) => (await text(join(bot.skillsDir, s.name, ...rel.split('/')))) !== body))
            if (differs.some(Boolean)) kept.push(`${bot.name}: ${s.name} differs or is turned off, and is left as it is`)
          }
          continue
        }
        if (s.shipped && !shipped.has(s.name)) {
          kept.push(`${bot.name}: ${s.name} is not shipped by this Boatyard, so it cannot be put back`)
          continue
        }
        const stage = s.shipped ? { source: `bundled:${s.name}`, writes: [] } : staged(s.name, s.files)
        writes.push(...stage.writes.map(([rel, body]) => [rel, body, true]))
        copies.set(bot.name, [...(copies.get(bot.name) ?? []), stage.source])
        changes.push(`Copy ${s.name} back to ${bot.name}, after one more confirm`)
      }
      for (const s of all.bots.find((x) => x.folder === bot.folder)?.on ?? []) if (!skills.some((x) => x.name === s.name)) kept.push(`${bot.name}: skill ${s.name}, added since or not in the snapshot`)
    }
    for (const bot of rows) if (!isPrivate(bot, privateNames) && !b.bots.some((x) => x.name === bot.name)) kept.push(`Bot ${bot.name}, added since or not in the snapshot`)
    for (const s of b.skills) if (s.bot === null) kept.push(`${s.name} belongs to no bot; import it to choose one`)
    return {
      summary: [
        'Restore changes only Boatyard’s settings and files. A snapshot is taken first.',
        changes.length ? 'Will change:' : 'Nothing will change.',
        ...changes.map((c) => `  + ${c}`),
        ...(kept.length ? ['Stays as it is:', ...kept.map((k) => `  = ${k}`)] : []),
        'No bot, skill or rule is removed, and no bot’s model is changed.'
      ],
      exec: async () => {
        await takeSnapshot()
        for (const [rel, body, keep] of writes) await put(rel, body, { keep })
        if (saved) await own.change((current) => mergeSettings(current, saved, defaults, b.settings).next)
        const copy = [...copies].map(([bot, sources]) => ({ bot, sources }))
        return { message: copy.length ? 'Restored. Confirm each skill copy below.' : 'Restored.', later: copy }
      }
    }
  }

  async function plan(input) {
    if (input.kind === 'setups.import') return planImport(input)
    if (input.kind === 'setups.restore') return planRestore(input)
    if (input.kind === 'setups.snapshot') return planSnapshot()
    throw refuse('That action is not supported.', 'bad_input')
  }

  return { options, exportZip, zipPart, file, receive, plan, waiting, takeSnapshot, listSnapshots }
}
