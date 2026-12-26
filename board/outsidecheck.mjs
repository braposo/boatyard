// The outside-influence check as the worker uses it: one read of everything, what the panel is shown,
// and the two changes it offers (switch off, undo).
import { homedir } from 'node:os'
import { join } from 'node:path'
import { KINDS, PROVIDERS, fresh, planFix, rows } from './outside.mjs'
import { createMemory } from './outsidefix.mjs'
import { json, readOutside, tomlPath, tomlSections } from './outsideread.mjs'
import { slashes } from './collectread.mjs'
import { normalizeBots } from './normalize.mjs'
import { runCli } from './read.mjs'
import { readFileSync } from 'node:fs'

const refuse = (userMessage) => Object.assign(new Error('refused'), { code: 'refused', userMessage })
const maybe = (read, or) => {
  try {
    return read()
  } catch {
    return or
  }
}

/** Whether a bot's own folder already switches a row off. A file that cannot be read counts as not. */
export function offInBot(bot, row) {
  if (row.provider === 'claude') {
    const s = ['settings.json', 'settings.local.json'].map((f) => maybe(() => json(join(bot.dir, '.claude', f)), {}))
    const map = (key, name) => s.reduce((v, x) => x[key]?.[name] ?? v, undefined)
    const list = (key) => s.flatMap((x) => (Array.isArray(x[key]) ? x[key] : []))
    if (row.kind === 'skill') return map('skillOverrides', row.name) === 'off'
    if (row.kind === 'plugin') return Boolean(row.ref.plugin?.every((id) => map('enabledPlugins', id) === false))
    if (row.kind === 'rules') return Boolean(row.ref.path?.every((p) => list('claudeMdExcludes').some((x) => slashes(String(x)) === slashes(p))))
    if (row.kind === 'connector') return list('deniedMcpServers').some((x) => x?.serverName === row.name)
    return false
  }
  if (row.provider === 'codex' && bot.codexTrusted && (row.kind === 'plugin' || row.kind === 'connector')) {
    const sections = maybe(() => tomlSections(readFileSync(join(bot.dir, '.codex', 'config.toml'), 'utf8')), new Map())
    const off = (table, id) => [...sections].some(([h, v]) => tomlPath(h).join('\n') === `${table}\n${id}` && v.get('enabled') === 'false')
    if (row.kind === 'connector') return off('mcp_servers', row.name)
    return Boolean(row.ref.plugin?.every((id) => off('plugins', id)))
  }
  if (row.provider === 'antigravity' && (row.kind === 'skill' || row.kind === 'plugin')) {
    const excluded = maybe(() => json(join(bot.dir, '.agents', `${row.kind}s.json`)).exclude, null)
    return Boolean(row.ref.folder?.every((n) => excluded?.includes(n)))
  }
  return false
}

/** `deps` are passed on to the reader, so a test can point it at a made-up computer. */
export function createOutside({ home = homedir(), run = runCli, now = () => Date.now(), ...deps } = {}) {
  const memory = createMemory(home)

  async function botTools(name) {
    if (name.startsWith('-')) return null
    const page = JSON.parse(await run(['bot', 'tools', '--bot', name, '--json']))
    return page?.ok === true && Array.isArray(page.result?.own) && Array.isArray(page.result?.inherited) ? page.result : null
  }

  let last = null // the newest check, so keeping an item does not read everything again

  async function check() {
    const page = JSON.parse(await run(['bot', 'list', '--json']))
    const agents = new Map(page.result.bots.map((b) => [b.id, b.agent]))
    const listed = normalizeBots(page).bots.map((b) => ({ id: b.id, name: b.name, agent: typeof agents.get(b.id) === 'string' ? agents.get(b.id) : null }))
    const read = await readOutside({ home, listed, botTools, ...deps })
    let state = { kept: {}, alerted: [], changes: [] }
    let memoryOk = true
    try {
      state = await memory.load()
    } catch {
      memoryOk = false
      read.unknown.unshift('What you kept and changed before could not be read (~/.orca/boatyard/outside.json).')
    }
    // A chat that started before you moved something aside still lists it: that is history.
    const moved = state.changes.filter((c) => c.ops.some((o) => o.op === 'move'))
    const facts = read.facts.filter((f) => !(f.chatAt && moved.some((c) => c.id === `${f.provider}:${f.kind}:${f.name}` && f.chatAt < c.at)))
    const off = (bot, row) => offInBot(bot, row)
    last = { checkedAt: now(), list: rows(facts, read.bots, { off, changes: state.changes }), bots: read.bots, unknown: read.unknown, state, memoryOk }
    return last
  }

  /** What the panel is shown. No file contents and no values, only names and where they are. */
  function view({ checkedAt, list, bots, unknown, state }) {
    return {
      ok: true,
      checkedAt,
      bots: bots.length,
      unknown,
      items: list
        .filter((r) => r.reaches.length || r.workers || r.offIn.length)
        .map((r) => {
          const fix = planFix(r, bots)
          return {
            id: r.id,
            provider: PROVIDERS[r.provider],
            kind: KINDS[r.kind],
            name: r.name,
            why: r.why,
            sources: r.sources,
            reaches: r.reaches,
            offIn: r.offIn,
            stillLoaded: r.stillLoaded,
            workers: r.workers,
            kept: Object.hasOwn(state.kept, r.id),
            canFix: Boolean(fix.ops),
            global: fix.global === true,
            manual: fix.manual ?? null
          }
        }),
      changes: state.changes.map((c) => ({ key: c.key, name: c.name, bots: c.bots, at: c.at }))
    }
  }

  return {
    check,
    view,
    read: async () => view(await check()),
    /** The rows that are new since the last alert, marked as alerted. */
    async added() {
      const found = await check()
      if (!found.memoryOk) return []
      const list = fresh(found.list, found.state)
      if (list.length) await memory.alerted(list.map((r) => r.id))
      return list
    },
    async keep(id, keep) {
      const found = last ?? (await check())
      if (!found.list.some((r) => r.id === id)) throw refuse('That item is not listed any more. Check again.')
      await memory.keep(id, keep === true, now())
      return view({ ...found, state: await memory.load() })
    },
    /** Plans only. Nothing is written until exec runs. */
    async plan(input) {
      if (input.kind === 'outside.undo') {
        const change = (await memory.load()).changes.find((c) => c.key === input.key)
        if (!change) throw refuse('That change is not listed any more.')
        const summary = [`Undo: ${change.name}${change.bots.length ? ` for ${change.bots.join(', ')}` : ''}.`, 'What Boatyard added is taken out, or what it moved is put back. Your other edits stay.']
        return { summary, exec: async () => `Undone: ${await memory.undo(change.key)}. New chats pick it up.` }
      }
      const found = await check()
      const row = found.list.find((r) => r.id === input.id)
      if (!row) throw refuse('That item is not listed any more. Check again.')
      if (!found.memoryOk) throw refuse('Boatyard cannot record an undo now, so it will not change anything.')
      const fix = planFix(row, found.bots)
      if (!fix.ops) throw refuse(fix.manual)
      return {
        summary: fix.lines,
        exec: async () => {
          const n = await memory.apply(row.id, row.name, fix.bots, fix.ops, now())
          return n ? `Switched off ${row.name}. Start a new chat and check again to confirm.` : 'It was already switched off.'
        }
      }
    }
  }
}
