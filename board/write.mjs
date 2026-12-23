// Every file under <home>/.orca/boatyard is written whole: to a file of its own name first, then moved
// into place, so two writers never share a half-written file and a cut-off one is never left behind.
import { link, rename, rm, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'

const BUSY = new Set(['EPERM', 'EACCES', 'EBUSY'])

/** `exclusive`: never replace a file that is already there. */
export async function writeWhole(path, text, { mode, exclusive = false } = {}) {
  const tmp = `${path}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`
  try {
    await writeFile(tmp, text, { mode, flag: 'wx' })
    if (exclusive) return await link(tmp, path)
    // Windows refuses a move while another writer or a reader holds the target; it lets go in a moment.
    for (let i = 0; ; i++) {
      try {
        return await rename(tmp, path)
      } catch (e) {
        if (i >= 20 || !BUSY.has(e?.code)) throw e
        await new Promise((r) => setTimeout(r, 10 * (i + 1)))
      }
    }
  } finally {
    await rm(tmp, { force: true }).catch(() => {})
  }
}
