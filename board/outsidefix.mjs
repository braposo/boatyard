// The outside-influence check, the writing half: the few operations that switch something off, their
// undo, and what Boatyard remembers (kept, already alerted, changes made). It writes only a bot's own
// settings files, or, after a warning, moves one of your own files or skill folders aside. It never
// deletes what was there, and never writes into a project.
import { existsSync } from 'node:fs'
import { lstat, mkdir, readFile, realpath, rename, rm } from 'node:fs/promises'
import { dirname, join, sep } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { writeWhole } from './write.mjs'
import { tomlPath } from './outsideread.mjs'

const refuse = (userMessage) => Object.assign(new Error('refused'), { code: 'refused', userMessage })
const read = async (file) => {
  try {
    return await readFile(file, 'utf8')
  } catch (e) {
    if (e.code === 'ENOENT') return null
    throw refuse(`${file} could not be read. Nothing was changed there.`)
  }
}
const parse = (file, body) => {
  try {
    const v = body?.trim() ? JSON.parse(body.replace(/^\uFEFF/, '')) : {}
    if (v && typeof v === 'object' && !Array.isArray(v)) return v
  } catch {}
  throw refuse(`${file} is not valid JSON, so Boatyard will not rewrite it.`)
}
const marker = (table) => [`# boatyard-off ${table} >>>`, `# <<< boatyard-off ${table}`]
const block = (o) => {
  const [a, b] = marker(o.table)
  return `${a}\n[${o.table}]\n${o.line}\n${b}\n`
}

/** A bot's settings file must really be inside that bot's folder, not behind a link to somewhere else. */
async function inBot(file, botsRoot) {
  const root = await realpath(botsRoot)
  let dir = dirname(file)
  while (!existsSync(dir)) dir = dirname(dir)
  const real = await realpath(dir)
  const link = await lstat(file).then((s) => s.isSymbolicLink(), () => false)
  if (link || !(real + sep).toLowerCase().startsWith(root.toLowerCase() + sep)) throw refuse(`${file} is a link out of the bot’s folder, so Boatyard will not write it.`)
}

/** One operation. Returns what undoes it, or null when there was nothing to do. */
async function run(o, botsRoot) {
  if (o.op === 'move') {
    if (!existsSync(o.from)) throw refuse(`${o.from} is not there any more.`)
    if (existsSync(o.to)) throw refuse(`${o.to} already exists, so nothing was moved.`)
    await mkdir(dirname(o.to), { recursive: true })
    await rename(o.from, o.to)
    return { ...o }
  }
  await inBot(o.file, botsRoot)
  const body = await read(o.file)
  const created = body === null
  if (o.op === 'toml-block') {
    const at = body ?? ''
    if (at.includes(marker(o.table)[0])) return null
    // The same table however it is quoted: declared twice, Codex could not read the file.
    const same = (h) => h !== undefined && tomlPath(h).join('\n') === tomlPath(o.table).join('\n')
    if (at.split(/\r?\n/).some((l) => same(/^\s*\[([^[\]].*)\]\s*(?:#.*)?$/.exec(l)?.[1]))) throw refuse(`${o.file} already has [${o.table}]. Change it there.`)
    await mkdir(dirname(o.file), { recursive: true })
    await writeWhole(o.file, `${at}${at && !at.endsWith('\n') ? '\n' : ''}${block(o)}`)
    return { ...o, created }
  }
  const value = parse(o.file, body)
  const keys = o.path.slice(0, -1)
  const last = o.path.at(-1)
  let at = value
  for (const k of keys) at = at[k] ??= {}
  const undo = { ...o, created }
  if (o.op === 'json-set') {
    if (isDeepStrictEqual(at[last], o.value)) return null
    if (Object.hasOwn(at, last)) undo.before = at[last]
    at[last] = o.value
  } else {
    const list = at[last] ?? []
    if (!Array.isArray(list)) throw refuse(`${o.file}: ${o.path.join('.')} is not a list, so Boatyard will not change it.`)
    if (list.some((x) => isDeepStrictEqual(x, o.value))) return null
    at[last] = [...list, o.value]
    // Antigravity reads a skills or plugins file only with an entries list beside the excludes.
    if (last === 'exclude') at.entries ??= []
  }
  await mkdir(dirname(o.file), { recursive: true })
  await writeWhole(o.file, `${JSON.stringify(value, null, 2)}\n`)
  return undo
}

/** Takes out exactly what one operation put in, so edits made since then stay. */
async function revert(o) {
  if (o.op === 'move') {
    if (!existsSync(o.to)) throw refuse(`${o.to} is not there any more, so it cannot be moved back.`)
    if (existsSync(o.from)) throw refuse(`${o.from} exists again, so nothing was moved over it.`)
    return rename(o.to, o.from)
  }
  const body = await read(o.file)
  if (body === null) return
  if (o.op === 'toml-block') {
    const left = body.replace(/\r\n/g, '\n').replace(block(o), '')
    if (o.created && !left.trim()) return rm(o.file)
    return writeWhole(o.file, left)
  }
  const value = parse(o.file, body)
  const chain = [value]
  for (const k of o.path.slice(0, -1)) chain.push(chain.at(-1)?.[k] ?? {})
  const at = chain.at(-1)
  const last = o.path.at(-1)
  if (o.op === 'json-set') {
    if (!isDeepStrictEqual(at[last], o.value)) return // changed since: it is yours now
    if (Object.hasOwn(o, 'before')) at[last] = o.before
    else delete at[last]
  } else if (Array.isArray(at[last])) {
    at[last] = at[last].filter((x) => !isDeepStrictEqual(x, o.value))
    if (!at[last].length) delete at[last]
  }
  for (let i = o.path.length - 2; i >= 0; i--) if (!Object.keys(chain[i + 1]).length) delete chain[i][o.path[i]]
  const empty = Object.keys(value).every((k) => k === 'entries' && !value[k].length)
  if (o.created && empty) return rm(o.file)
  return writeWhole(o.file, `${JSON.stringify(value, null, 2)}\n`)
}

/** What is remembered, in <home>/.orca/boatyard/outside.json. A broken file is never written over. */
export function createMemory(home) {
  const file = join(home, '.orca', 'boatyard', 'outside.json')
  const botsRoot = join(home, '.orca', 'bots')
  const load = async () => {
    const v = parse(file, await read(file))
    return { kept: v.kept ?? {}, alerted: v.alerted ?? [], changes: v.changes ?? [] }
  }
  let queue = Promise.resolve()
  // One change at a time, so two clicks never write over each other.
  const change = (fn) => {
    const next = queue.then(async () => {
      const state = await load()
      const out = await fn(state)
      await mkdir(dirname(file), { recursive: true })
      await writeWhole(file, `${JSON.stringify(state, null, 2)}\n`)
      return out
    })
    queue = next.catch(() => {})
    return next
  }
  return {
    load,
    keep: (id, keep, at) => change((s) => void (keep ? (s.kept[id] = at) : delete s.kept[id])),
    alerted: (ids) => change((s) => void (s.alerted = [...new Set([...s.alerted, ...ids])])),
    apply: ({ id, name, provider, kind, why, ref, sources, workers }, bots, ops, at) =>
      change(async (s) => {
        const done = []
        try {
          for (const o of ops) {
            const undo = await run(o, botsRoot)
            if (undo) done.push(undo)
          }
        } catch (e) {
          for (const o of done.reverse()) await revert(o).catch(() => {})
          throw e
        }
        if (!done.length) return 0
        s.changes.push({ key: `${at}-${s.changes.length}`, id, name, bots, at, ops: done, item: { provider, kind, why, ref, sources, workers } })
        delete s.kept[id]
        return done.length
      }),
    undo: (key) =>
      change(async (s) => {
        const c = s.changes.find((x) => x.key === key)
        if (!c) throw refuse('That change is not listed any more.')
        for (const o of [...c.ops].reverse()) await revert(o)
        s.changes = s.changes.filter((x) => x !== c)
        return c.name
      })
  }
}
