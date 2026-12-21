// Watchbuoy worker: read-only handlers, a pure form check (offer.build) and one click-only action that shows a workspace in Orca.
// Nothing is stored, logged or polled; each call comes from an open panel or editor.
import { pathKey } from './board/normalize.mjs'
import { readBoard, readItem } from './board/read.mjs'
import { buildOffer } from './board/offer.mjs'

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

export function createActivate({ read = readBoard, readOne = readItem, now = () => Date.now() } = {}) {
  return function activate(orca) {
    let inflight = null
    let last = null // { at, result } held in memory only, to absorb repeated clicks
    const openable = new Map() // `${uid} ${ref}` -> workspace id, from the last item.read; memory only
    let known = new Set() // ids from the last board read, in memory only; item.read answers only for these
    const scope = { bot: 'All bots', where: 'This computer' }

    orca.panels.handle('board.read', () => {
      if (inflight) return inflight
      if (last && now() - last.at < MIN_GAP_MS) return last.result
      inflight = (async () => {
        let result
        try {
          const board = await read()
          result = { ok: true, scope, fetchedAt: now(), ...board }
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
