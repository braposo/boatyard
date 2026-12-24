// Opens one item in Orca by its own link, orca://bot/<botId>?botItem=<number>. A plugin frame's
// `shell.openExternal` takes only http, https and mailto, so the worker hands the link to the
// operating system, where Orca registers `orca://`. No shell, one fixed program per platform.
import { execFile } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// The same id and number rules Orca's link parser applies.
const BOT_ID_RE = /^[A-Za-z0-9_-]{1,128}$/
const NUMBER_RE = /^[1-9]\d{0,9}$/

const ENV_KEYS = ['PATH', 'Path', 'SystemRoot', 'USERPROFILE', 'HOME', 'APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMP', 'DISPLAY', 'WAYLAND_DISPLAY', 'XAUTHORITY', 'DBUS_SESSION_BUS_ADDRESS', 'XDG_RUNTIME_DIR', 'XDG_CURRENT_DESKTOP', 'XDG_DATA_DIRS', 'XDG_DATA_HOME']

/** The link for an item, or null when either part is not one Orca would accept. */
export function itemLink(botId, number) {
  if (typeof botId !== 'string' || !BOT_ID_RE.test(botId) || typeof number !== 'number' || !NUMBER_RE.test(String(number))) return null
  return `orca://bot/${botId}?botItem=${number}`
}

/** Resolves once the system opener has taken the link. It cannot tell what Orca then did. */
export function openLink(url, { platform = process.platform, exec = execFile } = {}) {
  const env = {}
  for (const k of ENV_KEYS) if (typeof process.env[k] === 'string') env[k] = process.env[k]
  const [file, args] =
    platform === 'win32'
      ? [join(env.SystemRoot ?? 'C:\\Windows', 'System32', 'rundll32.exe'), ['url.dll,FileProtocolHandler', url]]
      : [platform === 'darwin' ? '/usr/bin/open' : 'xdg-open', [url]]
  return new Promise((resolve, reject) => {
    exec(file, args, { shell: false, cwd: tmpdir(), windowsHide: true, timeout: 10000, env }, (error) =>
      error ? reject(Object.assign(new Error('open_failed'), { code: 'open_failed', userMessage: 'This computer could not open the Orca link.' })) : resolve()
    )
  })
}
