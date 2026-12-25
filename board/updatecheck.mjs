// After an update, runs your "Boatyard update check" automation, if you made one and it is on.
// `orca automations run` also runs a disabled automation, so `enabled` is checked here.
import { readFile } from 'node:fs/promises'

export const CHECK_NAME = 'Boatyard update check'
export const VERSION_KEY = 'updateCheckVersion'

/** The version is saved only once Orca has accepted the run, so anything else tries again at the next
 *  start. A first install has no saved version and counts as new. Never throws. */
export async function updateCheck(orca, run) {
  try {
    const { version } = JSON.parse(await readFile(new URL('../orca-plugin.json', import.meta.url), 'utf8'))
    if ((await orca.storage.get(VERSION_KEY)) === version) return
    const { automations } = JSON.parse(await run(['automations', 'list', '--json'])).result
    const check = automations.find((a) => a.name === CHECK_NAME && a.enabled === true && /^[A-Za-z0-9-]{1,64}$/.test(a.id))
    if (!check) return
    await run(['automations', 'run', check.id, '--json'])
    await orca.storage.set(VERSION_KEY, version)
  } catch (e) {
    orca.log(`update check failed: ${e && typeof e.code === 'string' ? e.code : 'error'}`)
  }
}
