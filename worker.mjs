// Watchbuoy worker: one read-only handler. No input is accepted or forwarded, nothing is
// stored, logged or polled; each call is a manual refresh from an open panel or editor.
import { readBoard } from './board/read.mjs'

const MESSAGES = {
  cli_missing: 'The Orca command line was not found on this computer.',
  cli_failed: 'The Orca command line could not read the board.',
  timeout: 'Reading the board timed out.',
  bad_output: 'The board answer was not in the expected shape.',
  wrong_bot: 'The board answer was for a different bot, so it was discarded.'
}
const MIN_GAP_MS = 2000

export function createActivate({ read = readBoard, now = () => Date.now() } = {}) {
  return function activate(orca) {
    let inflight = null
    let last = null // { at, result } held in memory only, to absorb repeated clicks
    const scope = { bot: 'Portfolio Coordinator', where: 'This computer' }

    orca.panels.handle('board.read', () => {
      if (inflight) return inflight
      if (last && now() - last.at < MIN_GAP_MS) return last.result
      inflight = (async () => {
        let result
        try {
          const board = await read()
          result = { ok: true, scope, fetchedAt: now(), ...board }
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
  }
}

export default createActivate()
