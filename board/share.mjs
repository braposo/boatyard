// Format 1 of a Boatyard zip, the same for a skill, a bot, a team, a backup and a snapshot: README.md,
// manifest.json and Markdown or text files in fixed folders. Everything here is pure: it turns a
// bundle into files and files back into a bundle, and checks what an untrusted zip claims.
import { isSettings, isRoute, TYPES, projectNames } from '../bundled/pick.mjs'
import { refuse } from './zip.mjs'
import { isName } from './skillstore.mjs'

export const FORMAT_VERSION = 1
export const KINDS = ['skill', 'bot', 'team', 'backup', 'snapshot']
/** Only these carry this computer's settings and Boatyard's own files. */
export const LOCAL_KINDS = ['backup', 'snapshot']
export const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,39}$/
const SEGMENT_RE = /^[A-Za-z0-9_][A-Za-z0-9 ._-]{0,63}$/
const SKILL_DEPTH = 6

export const slugOf = (name, taken = new Set()) => {
  const base = String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 36) || 'bot'
  let slug = base
  for (let i = 2; taken.has(slug); i++) slug = `${base}-${i}`
  taken.add(slug)
  return slug
}

// ---- what a skill may hold ----
// Front matter keys that only describe a skill. Anything else, hooks and allowed tools among them, can
// make an agent run or permit something, so it is refused rather than guessed at.
const FRONT_KEYS = new Set(['name', 'title', 'description', 'license', 'licence', 'version', 'author', 'source', 'homepage', 'metadata', 'tags', 'compatibility', 'disable-model-invocation', 'user-invocable', 'argument-hint', 'when_to_use', 'icon', 'color', 'modified'])
const lines = (text) => text.replace(/^\uFEFF/, '').split(/\r\n|[\r\n\u0085\u2028\u2029]/)

/** A line in the block at the top that is not `name: value`, named so its writer can change it. */
function uncheckable(line, number) {
  const shown = line.replace(/[\u0000-\u001f\u007f]/g, ' ').trimEnd().slice(0, 80)
  // An indented list line is a list first: moving it left would not get it accepted.
  const fix = /^\s*-(\s|$)/.test(line) ? 'Put the list on one line, such as tags: [one, two]' : /^\s/.test(line) ? 'Start the line at the left' : 'Write it as name: value, starting at the left'
  return `a line Boatyard does not accept in the block at the top. Line ${number} is “${shown}”. Boatyard cannot tell whether it would run a command. ${fix}`
}

/** Why this Markdown would run a command when a skill loads, or null. */
export function commandIn(text) {
  const all = lines(text)
  if (/^---\s*$/.test(all[0])) {
    // Only `---` closes it here, so a `...` line is refused below like any other line without a key.
    const end = all.findIndex((l, i) => i > 0 && /^---\s*$/.test(l))
    if (end === -1) return 'front matter that is never closed'
    for (const [i, line] of all.slice(1, end).entries()) {
      if (!line.trim() || /^\s*#/.test(line)) continue
      // Indented and list lines can nest any key, so only a plain `key: value` line passes.
      const [, key, value = ''] = /^([A-Za-z0-9_-]+):(?:\s+(.*))?$/.exec(line) ?? []
      if (!key) return uncheckable(line, i + 2)
      if (!FRONT_KEYS.has(key.toLowerCase())) return `the front matter key ${key}`
      // A flow mapping, or an anchor, alias or tag that could bring one in.
      if (/^[{&*!]/.test(value) || (value.startsWith('[') && value.includes('{'))) return `a front matter value Boatyard cannot check (${key})`
    }
  }
  if (/!`[^`]+`/.test(text) || /^\s*(`{3,}|~{3,})\s*!/m.test(text)) return 'a command that runs when the skill loads'
  return null
}

/** One file of a packed skill: its path inside the skill, and its text. */
export function checkSkillFile(skill, rel, text) {
  const parts = rel.split('/')
  const no = (why) => refuse(`${skill} cannot be shared or imported: ${why}.`, 'bad_skill')
  if (!/\.(md|txt)$/i.test(rel)) throw no(`it contains ${rel}. Only .md and .txt files can be packed`)
  if (parts.length > SKILL_DEPTH || !parts.every((p) => SEGMENT_RE.test(p))) throw no(`it has a file name Boatyard does not accept (${rel})`)
  if (parts.some((p) => /^memory(\.md)?$/i.test(p))) throw no(`it contains ${rel}, and memory is never packed`)
  const command = /\.md$/i.test(rel) ? commandIn(text) : null
  if (command) throw no(`${rel} has ${command}`)
}

/** The licence a skill states, from its front matter or its LICENSE.txt. */
export function licenceOf(skillText = '', licenceText = '') {
  if (/MIT License/i.test(licenceText)) return 'MIT'
  if (/Apache License/i.test(licenceText)) return 'Apache-2.0'
  const front = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/.exec(skillText)?.[1] ?? ''
  const stated = /^licen[cs]e:\s*(.+)$/im.exec(front)?.[1] ?? licenceText.split(/\r?\n/).find((l) => l.trim()) ?? ''
  return oneLine(stated.replace(/^["']|["']$/g, ''), 80)
}
export const sourceOf = (skillText = '') => {
  const front = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/.exec(skillText)?.[1] ?? ''
  return oneLine(/^(?:source|homepage):\s*(.+)$/im.exec(front)?.[1] ?? '', 160)
}

export const oneLine = (v, max = 200) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').trim().slice(0, max) : '')

// ---- settings ----
const CONTROL = /[\u0000-\u001f\u007f\u2028\u2029]/
const PLAIN_NAME = /^[A-Za-z0-9._:/ -]{1,100}$/
// A weeklyPercent of 101 turns the weekly line off.
const NUMBERS = { waitMinutes: 600, shortPercent: 100, aheadPoints: 100, weeklyPercent: 101, limitPercent: 100 }

/** Settings from a zip, keeping only what Boatyard itself would have saved. */
export function cleanSettings(raw) {
  if (!isSettings(raw)) throw refuse('The settings in that zip are not Boatyard settings.', 'bad_settings')
  const out = {}
  const dropped = []
  const map = (key, ok) => {
    const kept = Object.entries(raw[key] ?? {}).filter(([k, v]) => {
      const fine = k !== '__proto__' && ok(k, v)
      if (!fine) dropped.push(`${key}.${k}`)
      return fine
    })
    if (kept.length) out[key] = Object.fromEntries(kept)
  }
  map('rules', (k, v) => isName(k) && typeof v === 'string' && v.length <= 400 && !CONTROL.test(v))
  map('routes', (k, v) => TYPES.includes(k) && Array.isArray(v) && v.length > 0 && v.length <= 16 && v.every(isRoute))
  map('packs', (k, v) => isName(k) && Array.isArray(v) && v.length <= 30 && v.every(isName))
  map('charts', (k, v) => isName(k) && typeof v === 'string' && v.length <= 2000 && !/[\u0000-\u0008\u000b-\u001f\u007f]|```/.test(v))
  const projects = projectNames(raw)
  if (Object.keys(projects).length) out.projects = projects
  const list = (key, ok, max) => {
    const all = Array.isArray(raw[key]) ? raw[key] : []
    const kept = [...new Set(all.filter((v) => typeof v === 'string' && ok(v)))].slice(0, max)
    if (kept.length < all.length) dropped.push(`${all.length - kept.length} in ${key}`)
    if (kept.length) out[key] = kept
  }
  list('ownRules', (v) => v.length >= 1 && v.length <= 300 && !CONTROL.test(v), 30)
  list('avoid', (v) => PLAIN_NAME.test(v), 40)
  list('privateBots', (v) => PLAIN_NAME.test(v), 200)
  for (const [key, max] of Object.entries(NUMBERS)) {
    if (raw[key] === undefined) continue
    if (Number.isInteger(raw[key]) && raw[key] >= 0 && raw[key] <= max) out[key] = raw[key]
    else dropped.push(key)
  }
  return { value: out, dropped }
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

/** A setting's value as the restore preview names it. */
const said = (v) => (v === undefined ? '(none)' : v === '' ? '(turned off)' : Array.isArray(v) ? (v.length ? `“${v.join(', ')}”` : '(empty)') : `“${v}”`)
const becomes = (from, to) => `${said(from)} becomes ${said(to)}`

/**
 * What restoring `saved` over `current` does. Settings hold only changes, so a shipped one that `raw`, the
 * settings as the zip has them, leaves out was at its default and goes back to it. What the person added
 * is kept and listed. `shipped` is the shipped defaults.json.
 */
export function mergeSettings(current, saved, shipped, raw = saved) {
  const next = structuredClone(current)
  const changes = []
  const kept = []
  const own = (o, k) => Object.hasOwn(o ?? {}, k)
  const defaults = {
    rules: Object.fromEntries(shipped.rules.map((r) => [r.id, r.text])),
    routes: shipped.routes,
    packs: shipped.packs,
    charts: Object.fromEntries((shipped.setups ?? []).map((s) => [s.id, s.chart])),
    projects: {}
  }
  for (const key of ['rules', 'routes', 'packs', 'charts', 'projects']) {
    for (const [k, v] of Object.entries(saved[key] ?? {})) {
      if (own(next[key], k) && same(next[key][k], v)) continue
      const now = own(next[key], k) ? next[key][k] : own(defaults[key], k) ? defaults[key][k] : undefined
      changes.push(`${now === undefined ? 'Add' : 'Put back'} setting ${key}.${k}: ${becomes(now, v)}`)
      next[key] = { ...next[key], [k]: v }
    }
    for (const k of Object.keys(current[key] ?? {})) {
      if (own(raw[key], k)) continue
      if (!own(defaults[key], k)) {
        kept.push(`Setting ${key}.${k}, added since`)
        continue
      }
      changes.push(`Put setting ${key}.${k} back to the shipped default: ${becomes(current[key][k], defaults[key][k])}`)
      delete next[key][k]
    }
    if (next[key] && !Object.keys(next[key]).length) delete next[key]
  }
  for (const [key, label, max] of [['ownRules', 'your rule', 30], ['avoid', 'never-use model', 40], ['privateBots', 'private bot', 200]]) {
    // Never use keeps models out of automatic picks, so only a zip that holds the list may change it.
    if (key === 'avoid' && raw.avoid === undefined) {
      if (current.avoid?.length) kept.push(`Your never-use model list, because this zip holds none: ${said(current.avoid)}`)
      continue
    }
    if (key === 'avoid' && Array.isArray(raw.avoid) && !raw.avoid.length) {
      if (current.avoid?.length) {
        changes.push(`Empty the never-use model list, as this zip holds it: ${becomes(current.avoid, [])}`)
        delete next.avoid
      }
      continue
    }
    const now = current[key] ?? []
    const was = saved[key] ?? []
    const add = was.filter((v) => !now.includes(v))
    const fits = add.slice(0, Math.max(0, max - now.length))
    for (const v of fits) changes.push(`Add ${label}: ${v}`)
    for (const v of add.slice(fits.length)) kept.push(`No room to put back ${label}: ${v}`)
    for (const v of now) if (!was.includes(v)) kept.push(`${label[0].toUpperCase()}${label.slice(1)} added since: ${v}`)
    if (fits.length) next[key] = [...now, ...fits]
  }
  for (const key of Object.keys(NUMBERS)) {
    if (raw[key] === undefined) {
      if (current[key] !== undefined) {
        changes.push(`Put setting ${key} back to the shipped default: ${becomes(current[key], shipped[key])}`)
        delete next[key]
      }
    } else if (saved[key] !== undefined && current[key] !== saved[key]) {
      changes.push(`Set ${key}: ${becomes(current[key] ?? shipped[key], saved[key])}`)
      next[key] = saved[key]
    }
  }
  return { next, changes, kept }
}

// ---- bundle <-> files ----
const empty = (kind) => ({ kind, author: '', version: '', licence: '', chart: null, houseRules: null, ownRules: null, bots: [], skills: [], settings: null, templates: {}, imports: {}, skipped: [] })
export const newBundle = empty
const listText = (title, rules) => `# ${title}\n\n${rules.map((r) => `- ${r}`).join('\n')}\n`
const listFrom = (text) => lines(text).filter((l) => l.startsWith('- ')).map((l) => l.slice(2).trim()).filter(Boolean)
export const skillDir = (s) => (s.bot ? `bots/${s.bot}/skills/${s.name}` : `skills/${s.name}`)

function readme(b) {
  const out = [`# Boatyard ${b.kind}`, '', 'Format 1. Open it in Boatyard, Bots, Setups. See every file before you choose what to add.', '', `Author: ${b.author || 'not stated'}`, `Version: ${b.version || 'not stated'}`, `Licence: ${b.licence || 'not stated'}`]
  if (LOCAL_KINDS.includes(b.kind)) out.push('', 'This holds private rules and settings. Keep it on your own computer.')
  const list = (title, rows) => rows.length && out.push('', `## ${title}`, '', ...rows.map((r) => `- ${r}`))
  list('Bots', b.bots.map((x) => `${x.name} (${x.type} work)`))
  list('Skills', b.skills.map((s) => `${s.name}${s.bot ? ` of ${s.bot}` : ''}: ${s.shipped ? 'ships with Boatyard, listed by name' : 'in this zip'}${s.licence ? `, licence ${s.licence}` : ''}`))
  list('Left out', b.skipped)
  return out.join('\n') + '\n'
}

export function packBundle(b) {
  const manifest = {
    formatVersion: FORMAT_VERSION,
    kind: b.kind,
    author: b.author,
    version: b.version,
    licence: b.licence,
    bots: b.bots.map(({ slug, name, type, coding, purpose }) => ({ slug, name, type, coding, purpose })),
    skills: b.skills.map(({ name, bot, shipped, hidden, source, licence }) => ({ name, bot, shipped, ...(hidden ? { hidden: true } : {}), source, licence })),
    skipped: b.skipped
  }
  const files = [{ name: 'README.md', text: readme(b) }, { name: 'manifest.json', text: JSON.stringify(manifest, null, 2) + '\n' }]
  const add = (name, text) => files.push({ name, text })
  if (b.settings) add('settings/boatyard.txt', JSON.stringify(b.settings, null, 2) + '\n')
  if (b.chart) add('team/chart.md', b.chart)
  if (b.houseRules?.length) add('rules/house.md', listText('House rules', b.houseRules))
  if (b.ownRules?.length) add('rules/own.md', listText('Own rules', b.ownRules))
  for (const bot of b.bots) if (bot.instructions !== null) add(`bots/${bot.slug}/instructions.md`, bot.instructions)
  for (const s of b.skills) if (!s.shipped) for (const [rel, text] of Object.entries(s.files)) add(`${skillDir(s)}/${rel}`, text)
  for (const [id, text] of Object.entries(b.templates)) add(`templates/${id}.txt`, text)
  for (const [rel, text] of Object.entries(b.imports)) add(`imports/${rel}`, text)
  return files
}

const json = (text, what) => {
  try {
    return JSON.parse(text)
  } catch {
    throw refuse(`${what} is not valid JSON.`, 'bad_manifest')
  }
}

/** The files of a zip -> a bundle. Every file must have its place; one that has none is refused. */
export function openBundle(files) {
  const left = new Map(files.map((f) => [f.name, f.text]))
  const take = (name) => {
    const text = left.get(name)
    left.delete(name)
    return text ?? null
  }
  if (!left.has('manifest.json') || !left.has('README.md')) throw refuse('A Boatyard zip has a README.md and a manifest.json.', 'bad_manifest')
  take('README.md')
  const m = json(take('manifest.json'), 'manifest.json')
  if (m?.formatVersion !== FORMAT_VERSION) throw refuse('That zip is not format version 1, the only one this Boatyard reads.', 'bad_version')
  if (!KINDS.includes(m.kind) || !Array.isArray(m.bots) || !Array.isArray(m.skills)) throw refuse('manifest.json does not describe a Boatyard zip.', 'bad_manifest')
  const b = empty(m.kind)
  for (const k of ['author', 'version', 'licence']) b[k] = oneLine(m[k])
  b.skipped = (Array.isArray(m.skipped) ? m.skipped : []).slice(0, 200).map((x) => oneLine(x, 300))
  const chart = take('team/chart.md')
  b.chart = chart === null ? null : chart
  const house = take('rules/house.md')
  if (house !== null) b.houseRules = listFrom(house)
  const own = take('rules/own.md')
  if (own !== null) b.ownRules = listFrom(own)

  const slugs = new Set()
  for (const x of m.bots) {
    const name = oneLine(x?.name, 64)
    if (!SLUG_RE.test(x?.slug ?? '') || slugs.has(x.slug) || !name) throw refuse('manifest.json lists a bot Boatyard cannot read.', 'bad_manifest')
    slugs.add(x.slug)
    b.bots.push({ slug: x.slug, name, type: TYPES.includes(x.type) ? x.type : 'normal', coding: x.coding === true, purpose: oneLine(x.purpose), instructions: take(`bots/${x.slug}/instructions.md`) })
  }
  const dirs = new Set()
  for (const x of m.skills) {
    const bot = x?.bot ?? null
    if (!isName(x?.name) || (bot !== null && !slugs.has(bot))) throw refuse('manifest.json lists a skill Boatyard cannot read.', 'bad_manifest')
    const s = { name: x.name, bot, shipped: x.shipped === true, hidden: x.hidden === true, source: oneLine(x.source, 160), licence: oneLine(x.licence, 80), files: null }
    const dir = skillDir(s)
    if (dirs.has(dir.toLowerCase())) throw refuse(`manifest.json lists ${x.name} twice.`, 'bad_manifest')
    dirs.add(dir.toLowerCase())
    if (!s.shipped) {
      s.files = {}
      for (const name of [...left.keys()]) {
        if (!name.startsWith(`${dir}/`)) continue
        const rel = name.slice(dir.length + 1)
        const text = take(name)
        checkSkillFile(s.name, rel, text)
        s.files[rel] = text
      }
      if (!Object.hasOwn(s.files, 'SKILL.md')) throw refuse(`${s.name} has no SKILL.md, so it is not a skill.`, 'no_skill_file')
    }
    b.skills.push(s)
  }

  if (LOCAL_KINDS.includes(b.kind)) {
    const settings = take('settings/boatyard.txt')
    if (settings !== null) b.settings = json(settings, 'settings/boatyard.txt')
    for (const name of [...left.keys()]) {
      const t = /^templates\/([A-Za-z0-9][A-Za-z0-9._-]{0,63})\.txt$/.exec(name)
      const i = /^imports\/([A-Za-z0-9][A-Za-z0-9._-]{0,63}\/[A-Za-z0-9][A-Za-z0-9._-]{0,79}\.md)$/.exec(name)
      if (t) b.templates[t[1]] = take(name)
      else if (i) b.imports[i[1]] = take(name)
    }
  }
  if (left.size) throw refuse(`The zip has a file Boatyard does not expect: ${[...left.keys()][0]}.`, 'unexpected_file')
  return b
}
