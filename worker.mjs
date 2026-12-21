// Watchbuoy worker: read-only handlers, a pure form check (offer.build), and click-only actions: show a workspace,
// and (each only after an explicit confirm) copy or move a skill inside a bot's skills folders, save a template.
// or save a template. The only thing stored is which bot you chose to handle create requests.
// Nothing is logged or polled; each call comes from an open panel or editor.
import { pathKey } from './board/normalize.mjs'
import { readBoard, readItem, runCli } from './board/read.mjs'
import { normalizeBots } from './board/normalize.mjs'
import { createStore } from './board/skillstore.mjs'
import { randomUUID } from 'node:crypto'
import { buildOffer, buildCreate } from './board/offer.mjs'
import { BUILTIN_TEMPLATES } from './board/templates.mjs'
import { HISTORY_KEY, addSnapshot, analyzeUsage, sanitize, toStored } from './board/history.mjs'

const MESSAGES = {
  cli_missing: 'The Orca command line was not found on this computer.',
  cli_failed: 'The Orca command line could not read that.',
  timeout: 'Reading the board timed out.',
  bad_output: 'The board answer was not in the expected shape.',
  wrong_item: 'The item answer was for a different item than asked, so it was discarded.',
  not_listed: 'That item is not on the board. Refresh and try again.',
  wrong_bot: 'A board answer was for a different bot than asked, so it was discarded.'
}
const MIN_GAP_MS = 2000

const HANDLER_KEY = 'handlerBot'
const TOKEN_MS = 5 * 60 * 1000
const FAIL = { cli_missing: MESSAGES.cli_missing, timeout: 'The Orca command line timed out.' }

export function createActivate({ read = readBoard, readOne = readItem, now = () => Date.now(), run = runCli, home, examples } = {}) {
  return function activate(orca) {
    let inflight = null
    let last = null // { at, result } held in memory only, to absorb repeated clicks
    const openable = new Map() // `${uid} ${ref}` -> workspace id, from the last item.read; memory only
    let known = new Set() // ids from the last board read, in memory only; item.read answers only for these
    const scope = { bot: 'All bots', where: 'This computer' }

    // Bots come from Orca's own list; the one you chose to handle create requests is the only thing stored.
    const listBots = async () => normalizeBots(JSON.parse(await run(['bot', 'list', '--json']))).bots
    async function handlerState() {
      const bots = await listBots()
      let saved = null
      try {
        const v = await orca.storage.get(HANDLER_KEY)
        if (typeof v === 'string') saved = v
      } catch {}
      const chosen = bots.find((b) => b.id === saved) ?? (bots.length === 1 ? bots[0] : null)
      return { bots, chosen }
    }
    const store = createStore({ home, examples, listBots, getHandler: async () => (await handlerState()).chosen })
    const pending = new Map() // token -> { exec, at }; one use, memory only, five minutes

    // Usage history: each board read that has usage records one snapshot per provider in the plugin's
    // own storage (14 days kept) and returns the trend. A storage failure only leaves the trend out.
    async function usageTrend(usage, at) {
      try {
        let raw = null
        try {
          raw = await orca.storage.get(HISTORY_KEY)
        } catch {}
        const history = addSnapshot(sanitize(raw), usage, at)
        await orca.storage.set(HISTORY_KEY, toStored(history))
        return analyzeUsage(history, usage, at)
      } catch {
        return null
      }
    }

    orca.panels.handle('board.read', () => {
      if (inflight) return inflight
      if (last && now() - last.at < MIN_GAP_MS) return last.result
      inflight = (async () => {
        let result
        try {
          const board = await read()
          result = { ok: true, scope, fetchedAt: now(), ...board }
          if (Array.isArray(board.usage) && board.usage.length) result.usageTrend = await usageTrend(board.usage, result.fetchedAt)
          known = new Set([...board.items, ...board.finished].map((i) => i.id))
        } catch (e) {
          const code = e && Object.hasOwn(MESSAGES, e.code) ? e.code : 'cli_failed'
          // Reason only: a fixed code and a system error code, never item or CLI content.
          orca.log(`board.read failed: ${code}${e && typeof e.detail === 'string' ? ` (${e.detail})` : ''}`)
          result = { ok: false, scope, fetchedAt: now(), code, message: MESSAGES[code] }
        }
        last = { at: now(), result }
        return result
      })().finally(() => {
        inflight = null
      })
      return inflight
    })

    // A worker's workspace is offered only when workspace.list has a real workspace at that exact
    // path. The id stays here; the panel only learns `canOpen`.
    async function resolveWorkspaces(uid, item, paths) {
      for (const k of [...openable.keys()]) if (k.startsWith(`${uid} `)) openable.delete(k)
      if (paths.size === 0) return
      let rows
      try {
        const out = await orca.host.call('workspace.list')
        rows = out && Array.isArray(out.workspaces) ? out.workspaces : []
      } catch {
        return
      }
      const byPath = new Map()
      for (const r of rows) if (r && typeof r.id === 'string' && typeof r.path === 'string') byPath.set(pathKey(r.path), r.id)
      for (const w of item.workers) {
        const full = paths.get(w.ref)
        const id = full && byPath.get(pathKey(full))
        if (id) {
          w.canOpen = true
          openable.set(`${uid} ${w.ref}`, id)
        }
      }
    }

    // One item's detail, read on demand and never cached or stored. Only an item the last board
    // read listed can be asked for; the id is checked again before it reaches the CLI.
    orca.panels.handle('item.read', async (input) => {
      const uid = input && typeof input === 'object' ? input.uid : null
      if (typeof uid !== 'string' || !known.has(uid)) return { ok: false, code: 'not_listed', message: MESSAGES.not_listed }
      try {
        const paths = new Map()
        const item = await readOne(uid, undefined, paths)
        await resolveWorkspaces(uid, item, paths)
        return { ok: true, item }
      } catch (e) {
        const code = e && Object.hasOwn(MESSAGES, e.code) ? e.code : 'cli_failed'
        orca.log(`item.read failed: ${code}${e && typeof e.detail === 'string' ? ` (${e.detail})` : ''}`)
        return { ok: false, code, message: MESSAGES[code] }
      }
    })

    // Design a bot: checks the form and returns the exact `orca bot create --offer` command. It runs
    // nothing; `bot create --offer` works only from a bot's chat, so you give the text to a bot.
    orca.panels.handle('offer.build', (input) => buildOffer(input))

    // Create from a template: the same pure check, returning the exact command. Runs nothing.
    orca.panels.handle('create.build', (input) => {
      const r = buildCreate(input, BUILTIN_TEMPLATES.map((t) => t.id))
      return r.ok ? { ok: true, command: r.command } : r
    })

    // Skills, templates and the handler bot: one read for the whole Bots tab.
    orca.panels.handle('skills.read', async () => {
      try {
        const { bots, chosen } = await handlerState()
        const all = await store.readAll()
        return { ok: true, ...all, handler: { chosen: chosen ? chosen.id : null, choices: bots.map((b) => ({ id: b.id, name: b.name })) } }
      } catch (e) {
        return fail('skills.read', e)
      }
    })
    orca.panels.handle('handoff.build', async (input) => {
      try {
        return { ok: true, ...(await store.handoff(input)) }
      } catch (e) {
        return fail('handoff.build', e)
      }
    })
    orca.panels.handle('handler.set', async (input) => {
      try {
        const { bots } = await handlerState()
        const id = input && typeof input === 'object' ? input.id : null
        if (!bots.some((b) => b.id === id)) return { ok: false, message: 'That bot is not in your Orca bot list.' }
        await orca.storage.set(HANDLER_KEY, id)
        return { ok: true }
      } catch (e) {
        return fail('handler.set', e)
      }
    })
    // Every write is two steps: plan (nothing is written; returns what will happen and a one-use token)
    // and apply (only with that token, from the confirm button).
    orca.panels.handle('action.plan', async (input) => {
      try {
        const p = await store.plan(input)
        const t = now()
        for (const [k, v] of pending) if (t - v.at > TOKEN_MS) pending.delete(k)
        if (pending.size >= 20) pending.clear()
        const token = randomUUID()
        pending.set(token, { exec: p.exec, at: t })
        return { ok: true, token, summary: p.summary }
      } catch (e) {
        return fail('action.plan', e)
      }
    })
    orca.panels.handle('action.apply', async (input) => {
      const token = input && typeof input === 'object' ? input.token : null
      const p = typeof token === 'string' ? pending.get(token) : null
      if (typeof token === 'string') pending.delete(token)
      if (!p || now() - p.at > TOKEN_MS) return { ok: false, message: 'That confirmation expired. Start again.' }
      try {
        return { ok: true, message: await p.exec() }
      } catch (e) {
        return fail('action.apply', e)
      }
    })
    function fail(where, e) {
      const known = e && typeof e.userMessage === 'string'
      orca.log(`${where} failed: ${e && typeof e.code === 'string' ? e.code : 'error'}`)
      return { ok: false, message: known ? e.userMessage : e && e.code && FAIL[e.code] ? FAIL[e.code] : 'That did not work.' }
    }

    // Shows a workspace the last item.read resolved, as clicking it in Orca's sidebar does.
    orca.panels.handle('workspace.open', async (input) => {
      const id = input && typeof input === 'object' && typeof input.uid === 'string' && typeof input.ref === 'string' ? openable.get(`${input.uid} ${input.ref}`) : null
      if (!id) return { ok: false, message: 'That workspace could not be found. Reopen the item and try again.' }
      try {
        await orca.host.call('workspace.open', { workspaceId: id })
        return { ok: true }
      } catch {
        return { ok: false, message: 'Orca could not show that workspace.' }
      }
    })
  }
}

export default createActivate()
