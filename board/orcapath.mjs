// Where the running Orca keeps its own files. Orca gives a plugin worker a short list of environment
// variables, and ORCA_APP_RESOURCES_PATH is among them only when it starts the worker with its bundled
// runtime. Started with the Orca app itself, the worker has to find the folder from that program.
// Nothing here looks at PATH or the working folder.
import { existsSync } from 'node:fs'
import { dirname, isAbsolute, join } from 'node:path'

/** Orca's resources folders, best first. The variable wins; the rest count only when the program
 *  running this is Electron, which in Orca is the app itself. */
export function resourceDirs({ env = process.env, execPath = process.execPath, resourcesPath = process.resourcesPath, platform = process.platform, electron = Boolean(process.versions.electron) } = {}) {
  const beside = platform === 'darwin' ? join(dirname(execPath), '..', 'Resources') : join(dirname(execPath), 'resources')
  const dirs = [env.ORCA_APP_RESOURCES_PATH, ...(electron ? [resourcesPath, beside] : [])]
  return [...new Set(dirs.filter((d) => typeof d === 'string' && isAbsolute(d)))]
}

/** The command line in the running Orca's resources folder, or null. A bare "orca.exe" is wrong here:
 *  the worker's cwd is Orca's install folder, where Windows matches the GUI `Orca.exe`
 *  case-insensitively and starts a second app instead of the CLI. */
export function launcherPath(opts = {}) {
  const name = (opts.platform ?? process.platform) === 'win32' ? 'orca.exe' : 'orca'
  return resourceDirs(opts).map((d) => join(d, 'bin', name)).find((f) => existsSync(f)) ?? null
}
