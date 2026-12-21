// Watchbuoy worker: one read-only handler. No input is accepted or forwarded, nothing is
// stored, logged or polled; each call is a manual refresh from an open panel or editor.
import { readBoard, readItem } from './board/read.mjs'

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

    // One item's detail, read on demand and never cached or stored. Only an item the last board
    // read listed can be asked for; the id is checked again before it reaches the CLI.
    orca.panels.handle('item.read', async (input) => {
      const uid = input && typeof input === 'object' ? input.uid : null
      if (typeof uid !== 'string' || !known.has(uid)) return { ok: false, code: 'not_listed', message: MESSAGES.not_listed }
      try {
        return { ok: true, item: await readOne(uid) }
      } catch (e) {
        const code = e && Object.hasOwn(MESSAGES, e.code) ? e.code : 'cli_failed'
        orca.log(`item.read failed: ${code}${e && typeof e.detail === 'string' ? ` (${e.detail})` : ''}`)
        return { ok: false, code, message: MESSAGES[code] }
      }
    })
  }
}

export default createActivate()
