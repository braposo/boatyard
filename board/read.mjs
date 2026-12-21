// The only place that touches the CLI. Fixed argv, no user-controlled arguments, no shell,
// no network, no writes, no persistence. The sole variable argument is the pagination cursor,
// which comes from the CLI's own previous answer and must match a strict pattern.
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BOT_NAME, MAX_PAGES, isCursor, normalizePages } from './normalize.mjs'

const BASE_ARGS = ['bot', 'item', 'list', '--bot', BOT_NAME, '--limit', '100', '--json']
const ENV_KEYS = ['PATH', 'Path', 'SystemRoot', 'USERPROFILE', 'HOME', 'APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMP']

function cleanEnv() {
  const env = {}
  for (const k of ENV_KEYS) if (typeof process.env[k] === 'string') env[k] = process.env[k]
  return env
}

/** Absolute path of the CLI launcher inside the running Orca's own resources folder. A bare
 *  "orca.exe" is wrong here: the worker's cwd is Orca's install folder, where Windows matches the
 *  GUI `Orca.exe` case-insensitively and starts a second app instead of the CLI. */
function launcherPath() {
  const resources = process.env.ORCA_APP_RESOURCES_PATH
  if (typeof resources !== 'string' || resources === '') return null
  const file = join(resources, 'bin', process.platform === 'win32' ? 'orca.exe' : 'orca')
  return existsSync(file) ? file : null
}

/** Real runner: resolves with stdout text, rejects with a coded Error that carries no CLI output. */
export function runCli(cursor) {
  const args = cursor === undefined ? BASE_ARGS : [...BASE_ARGS, '--cursor', cursor]
  const file = launcherPath()
  if (!file) return Promise.reject(Object.assign(new Error('cli_missing'), { code: 'cli_missing', detail: 'no launcher' }))
  return new Promise((resolve, reject) => {
    execFile(
      file,
      args,
      { shell: false, cwd: tmpdir(), windowsHide: true, timeout: 20000, maxBuffer: 8 * 1024 * 1024, encoding: 'utf8', env: cleanEnv() },
      (error, stdout) => {
        if (!error) return resolve(stdout)
        const code = error.code === 'ENOENT' ? 'cli_missing' : error.killed ? 'timeout' : 'cli_failed'
        // `detail` is only a system error code or exit status, never CLI output.
        const detail = typeof error.code === 'string' && /^[A-Z0-9_]{1,40}$/.test(error.code) ? error.code : typeof error.code === 'number' ? `exit ${error.code}` : error.signal ? `signal ${error.signal}` : 'none'
        reject(Object.assign(new Error(code), { code, detail }))
      }
    )
  })
}

/** Reads every open page. `run(cursor?)` is injectable so tests never start the CLI. */
export async function readBoard(run = runCli) {
  const pages = []
  let cursor
  let truncated = false
  for (let i = 0; ; i += 1) {
    if (i >= MAX_PAGES) {
      truncated = true
      break
    }
    let page
    try {
      page = JSON.parse(await run(cursor))
    } catch (e) {
      if (e && typeof e.code === 'string' && !(e instanceof SyntaxError)) throw e
      throw Object.assign(new Error('bad_output'), { code: 'bad_output' })
    }
    pages.push(page)
    const next = page && page.result ? page.result.nextCursor : undefined
    if (next === undefined || next === null) break
    if (!isCursor(next) || next === cursor) throw Object.assign(new Error('bad_output'), { code: 'bad_output' })
    cursor = next
  }
  return normalizePages(pages, { truncated })
}
