#!/usr/bin/env node
// Opens a new, separate copy of the installed Orca, so Boatyard can be installed
// as a new user would. Windows only. See docs/fresh-orca.md.

import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { basename, dirname, isAbsolute, join, parse, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const MARKER = 'fresh-orca.json';
const SELF = fileURLToPath(import.meta.url);

const USAGE = `Usage: node scripts/fresh-orca.mjs [options]

  (no options)        Open a new copy of Orca in a new, empty folder.
  --install-boatyard  Also ask the copy to install Boatyard. It stops at the
                      access approval, which stays yours.
  --no-agent-clis     Leave Claude Code and Codex out of the copy.
  --base <folder>     Where test folders go (default: <system drive>\\boatyard-fresh).
  --orca <Orca.exe>   Which installed Orca to copy.
  --cleanup           Delete closed test folders in the base folder. Opens nothing.
`;

export function parseArgs(argv) {
  const options = { installBoatyard: false, agentClis: true, cleanup: false, help: false, base: null, orca: null, reopen: null, after: null };
  for (let i = 0; i < argv.length; i++) {
    const value = () => {
      const next = argv[++i];
      if (!next || next.startsWith('--')) throw new Error(`${argv[i - 1]} needs a value`);
      return next;
    };
    if (argv[i] === '--install-boatyard') options.installBoatyard = true;
    else if (argv[i] === '--no-agent-clis') options.agentClis = false;
    else if (argv[i] === '--cleanup') options.cleanup = true;
    else if (argv[i] === '--help' || argv[i] === '-h') options.help = true;
    else if (argv[i] === '--base') options.base = value();
    else if (argv[i] === '--orca') options.orca = value();
    // Used by the copy itself when Orca asks to restart.
    else if (argv[i] === '--reopen') options.reopen = value();
    else if (argv[i] === '--after') options.after = Number(value());
    else throw new Error(`Unknown option ${argv[i]}`);
  }
  if (options.cleanup && options.installBoatyard) throw new Error('--cleanup opens nothing, so it cannot take --install-boatyard');
  return options;
}

export function isInside(parent, child) {
  const rel = relative(resolve(parent).toLowerCase(), resolve(child).toLowerCase());
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

// Only these reach the copy. Everything else, including ORCA_*, CLAUDE_*,
// CODEX_*, API keys and tokens, stays behind.
const PASSED_THROUGH = [
  'SystemRoot', 'windir', 'SystemDrive', 'ComSpec', 'PATHEXT', 'OS', 'NUMBER_OF_PROCESSORS',
  'PROCESSOR_ARCHITECTURE', 'PROCESSOR_IDENTIFIER', 'PROCESSOR_LEVEL', 'PROCESSOR_REVISION',
  'ProgramData', 'ALLUSERSPROFILE', 'ProgramFiles', 'ProgramFiles(x86)', 'ProgramW6432',
  'CommonProgramFiles', 'CommonProgramFiles(x86)', 'CommonProgramW6432', 'PUBLIC', 'DriverData',
  'COMPUTERNAME', 'USERNAME', 'USERDOMAIN', 'SESSIONNAME',
];

export function folders(root) {
  const home = join(root, 'home');
  const appData = join(home, 'AppData', 'Roaming');
  const localAppData = join(home, 'AppData', 'Local');
  return {
    root,
    home,
    appData,
    localAppData,
    temp: join(localAppData, 'Temp'),
    userData: join(appData, 'orca'),
    blocked: join(root, 'blocked'),
    agents: join(root, 'agents'),
  };
}

// Drops PATH entries that lead into the real user folder, or to gh, which reads
// its token from Windows Credential Manager whatever folder it is in. Orca's own
// folder stays. Self-contained, because the copy runs it too.
export function cleanPath(path, { realHome, orcaDir }) {
  const tidy = (dir) => `${dir.replaceAll('/', '\\').replace(/\\+$/, '').toLowerCase()}\\`;
  return path.split(';').map((entry) => entry.trim()).filter((entry) => {
    if (!entry) return false;
    const dir = tidy(entry);
    if (dir.startsWith(tidy(orcaDir))) return true;
    return !dir.startsWith(tidy(realHome)) && !dir.endsWith('\\github cli\\');
  }).join(';');
}

export function copyPath({ dirs, machinePath, realHome, orcaDir }) {
  const own = [dirs.blocked, join(dirs.appData, 'npm'), join(dirs.home, '.local', 'bin'), dirs.agents];
  return [...new Set([...own, ...cleanPath(machinePath, { realHome, orcaDir }).split(';')])].join(';');
}

export function copyEnv({ dirs, parentEnv, path }) {
  const env = {};
  const parent = new Map(Object.entries(parentEnv).map(([key, value]) => [key.toLowerCase(), value]));
  for (const key of PASSED_THROUGH) if (parent.has(key.toLowerCase())) env[key] = parent.get(key.toLowerCase());
  const drive = parse(dirs.home).root.replace(/\\$/, '');
  // git hands this command to a shell, and ssh splits each value at spaces.
  const sshFile = (option, name) => `-o '${option}="${join(dirs.home, '.ssh', name).replaceAll('\\', '/').replaceAll("'", `'\\''`)}"'`;
  return Object.assign(env, {
    Path: path,
    USERPROFILE: dirs.home,
    HOME: dirs.home,
    HOMEDRIVE: drive,
    HOMEPATH: dirs.home.slice(drive.length),
    APPDATA: dirs.appData,
    LOCALAPPDATA: dirs.localAppData,
    TEMP: dirs.temp,
    TMP: dirs.temp,
    ORCA_USER_DATA_PATH: dirs.userData,
    // Codex and gh ask Windows for the profile folder instead of reading USERPROFILE.
    CODEX_HOME: join(dirs.home, '.codex'),
    GH_CONFIG_DIR: join(dirs.appData, 'GitHub CLI'),
    // A token that cannot work, so a gh started by full path cannot use or replace the real one.
    GH_TOKEN: 'fresh-orca-has-no-github-token',
    // Git sign-ins go to files in the copy, not to Windows Credential Manager.
    GIT_CONFIG_COUNT: '2',
    GIT_CONFIG_KEY_0: 'credential.helper',
    GIT_CONFIG_VALUE_0: '',
    GIT_CONFIG_KEY_1: 'credential.helper',
    GIT_CONFIG_VALUE_1: 'manager',
    GCM_CREDENTIAL_STORE: 'dpapi',
    GCM_DPAPI_STORE_PATH: join(dirs.home, '.gcm', 'dpapi_store'),
    // Windows ssh also ignores USERPROFILE, so git is told which keys to use.
    // "-F none" reads no config file at all. Git's own ssh rejects "-F NUL".
    GIT_SSH_COMMAND: `ssh -F none -o IdentityAgent=none -o IdentitiesOnly=yes ${sshFile('IdentityFile', 'id_ed25519')} ${sshFile('UserKnownHostsFile', 'known_hosts')}`,
    // Orca's browser helper also ignores USERPROFILE.
    AGENT_BROWSER_SOCKET_DIR: join(dirs.home, '.agent-browser'),
    // The agent CLIs may be the shared installs. Do not let the copy update them.
    DISABLE_AUTOUPDATER: '1',
  });
}

// Orca reads PATH from the registry, which holds the real user's, both for itself
// and for each new terminal. This hides the saved user environment from it and
// filters the machine PATH. Self-contained, because the copy loads it from a file.
export function filterRegistry(config, cleanPath) {
  const { join } = require('node:path');
  const registry = require(join(config.orcaDir, '..', 'node_modules', '@orca', 'windows-registry'));
  const { getRegistryKey } = registry;
  registry.getRegistryKey = (hive, key) => {
    if (hive === registry.HK.CU && /^environment$/i.test(key)) return {};
    const values = getRegistryKey(hive, key);
    if (hive !== registry.HK.LM || !/session manager\\environment$/i.test(key)) return values;
    return Object.fromEntries(Object.entries(values ?? {}).map(([name, entry]) => [name, /^path$/i.test(name) ? { ...entry, value: cleanPath(entry.value, config) } : entry]));
  };
}

// Runs inside the copy's main process before any Orca code. It must be self-contained.
export function guard(config) {
  const { app, shell } = require('electron');
  const childProcess = require('node:child_process');
  const fs = require('node:fs');
  for (const [name, dir] of Object.entries(config.electronPaths)) app.setPath(name, dir);

  app.setAsDefaultProtocolClient = () => false;
  app.removeAsDefaultProtocolClient = () => false;
  app.setLoginItemSettings = () => {};
  if (shell.writeShortcutLink) shell.writeShortcutLink = () => false;
  // A plain restart would lose everything below, so the launcher opens the folder again.
  app.relaunch = () => {
    childProcess.spawn(config.node, [config.script, '--reopen', config.root, '--after', String(process.pid)], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  };

  // A worker thread that inherits the startup flags waits forever for a
  // debugger, so none inherits them.
  // Worker threads have their own modules, so each loads the PATH filter too.
  fs.writeFileSync(config.preload, config.preloadSource);
  require(config.preload);
  const preload = ['--require', config.preload];
  const threads = require('node:worker_threads');
  threads.Worker = class extends threads.Worker {
    constructor(file, options) {
      super(file, { ...options, execArgv: [...(options?.execArgv ?? []), ...preload] });
    }
  };
  process.execArgv = process.execArgv.filter((arg) => !arg.startsWith('--inspect'));

  const forbidden = new RegExp(config.forbidden, 'i');
  const refuse = (parts) => {
    let text = parts.flat().filter((part) => typeof part === 'string').join(' ');
    const encoded = /-e(?:nc|ncodedcommand)?\s+([A-Za-z0-9+/=]{16,})/i.exec(text);
    if (encoded) text += ` ${Buffer.from(encoded[1], 'base64').toString('utf16le')}`;
    if (!forbidden.test(text)) return;
    fs.appendFileSync(config.blockedLog, `${new Date().toISOString()} ${text.slice(0, 400)}\n`);
    throw new Error('Blocked in this test copy: it would change the shared computer.');
  };
  for (const name of ['spawn', 'spawnSync', 'execFile', 'execFileSync', 'exec', 'execSync']) {
    const original = childProcess[name];
    const wrapped = function (file, args, ...rest) {
      refuse([String(file), Array.isArray(args) ? args : []]);
      return original.call(this, file, args, ...rest);
    };
    // Keeps util.promisify(execFile) returning { stdout, stderr }.
    for (const symbol of Object.getOwnPropertySymbols(original)) {
      const custom = original[symbol];
      wrapped[symbol] = typeof custom === 'function'
        ? (file, args, ...rest) => {
          refuse([String(file), Array.isArray(args) ? args : []]);
          return custom(file, args, ...rest);
        }
        : custom;
    }
    childProcess[name] = wrapped;
  }

  return Object.fromEntries(Object.keys(config.electronPaths).map((name) => [name, app.getPath(name)]));
}

// User PATH and environment, registry edits, scheduled tasks and Orca's own installer.
export const FORBIDDEN = String.raw`SetEnvironmentVariable\s*\(|HKEY_CURRENT_USER\\+Environment|\breg(\.exe)?["']?\s+(add|delete|import)\b|\bschtasks(\.exe)?\b.*\/(create|change|delete)|[\\/]orca-updater[\\/]|orca-windows-setup`;

export function makeRoot(base, now = new Date()) {
  const stamp = now.toISOString().replace(/\D/g, '').slice(0, 14);
  mkdirSync(base, { recursive: true });
  const root = join(base, `${stamp}-${randomBytes(3).toString('hex')}`);
  mkdirSync(root); // Fails rather than reuse a folder.
  return root;
}

// Windows reports some junctions, such as one made with a volume path, as plain
// folders. So a folder is only walked into if it resolves to its own place.
function resolvesInPlace(dir) {
  try {
    const own = join(realpathSync.native(dirname(dir)), basename(dir));
    return realpathSync.native(dir).toLowerCase() === own.toLowerCase();
  } catch {
    return false;
  }
}

// Removes a folder without ever going through a junction or symbolic link.
export function removeTree(dir) {
  const stat = lstatSync(dir);
  const retryWritable = (remove) => {
    try {
      remove(dir);
    } catch (error) {
      if (error.code !== 'EPERM' && error.code !== 'EACCES') throw error;
      chmodSync(dir, 0o700);
      remove(dir);
    }
  };
  if (stat.isSymbolicLink()) {
    // Removes the link itself. Windows wants rmdir for some and unlink for others.
    try {
      unlinkSync(dir);
    } catch {
      rmdirSync(dir);
    }
  } else if (stat.isDirectory()) {
    // rmdir takes a junction away without touching its target, and refuses a
    // real folder that still has something in it.
    if (resolvesInPlace(dir)) {
      for (const name of readdirSync(dir)) removeTree(join(dir, name));
      retryWritable(rmdirSync);
    } else {
      rmdirSync(dir);
    }
  } else {
    retryWritable(unlinkSync);
  }
}

// Test folders this command made: real folders, directly in the base, with its marker.
export function testFolders(base) {
  if (!existsSync(base)) return [];
  if (lstatSync(base).isSymbolicLink() || !resolvesInPlace(base)) throw new Error(`${base} is a link. Nothing was deleted.`);
  return readdirSync(base, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.isSymbolicLink())
    .map((entry) => join(base, entry.name))
    .filter((root) => {
      try {
        if (!resolvesInPlace(root)) return false;
        const marker = join(root, MARKER);
        return lstatSync(marker).isFile() && JSON.parse(readFileSync(marker, 'utf8')).root.toLowerCase() === root.toLowerCase();
      } catch {
        return false;
      }
    });
}

function powershell(command, env) {
  return execFileSync(join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    ['-NoProfile', '-NonInteractive', '-Command', command],
    { encoding: 'utf8', windowsHide: true, env: env ?? process.env, maxBuffer: 64 * 1024 * 1024 }).trim();
}

// The copy's own processes: programs running from inside the test folder, the
// copied Orca started on the copy's data, and whatever those started. A process
// that only mentions the folder is not one. `open` says the window is still up.
export function ownProcesses(all, { root, orca }) {
  const inside = `${root}\\`.toLowerCase();
  const flag = `--user-data-dir=${folders(root).userData}`.toLowerCase();
  const onCopyData = ({ command }) => ` ${(command ?? '').replaceAll('"', '').toLowerCase()} `.includes(` ${flag} `);
  const fromInside = ({ exe }) => !!exe?.toLowerCase().startsWith(inside);
  const found = all.filter((entry) => fromInside(entry) || (entry.exe?.toLowerCase() === orca.toLowerCase() && onCopyData(entry)));
  for (let i = 0; i < found.length; i++) {
    const parent = found[i];
    // A child older than its parent has a reused process id and is not its child.
    found.push(...all.filter((entry) => entry.ppid === parent.pid && entry.created >= parent.created && !found.includes(entry)));
  }
  // Keeping a folder is the safe mistake, so this does not ask which Orca.exe it is.
  const open = all.some((entry) => entry.name.toLowerCase() === 'orca.exe' && !fromInside(entry) && onCopyData(entry) && !entry.command.includes('--type='));
  return { found, open };
}

function allProcesses() {
  return JSON.parse(powershell(`
    [Console]::OutputEncoding = [Text.Encoding]::UTF8
    ConvertTo-Json -Compress -InputObject @(Get-CimInstance Win32_Process | ForEach-Object {
      @{ pid = $_.ProcessId; ppid = $_.ParentProcessId; created = [long]($_.CreationDate.Ticks / 10000); name = $_.Name; exe = $_.ExecutablePath; command = $_.CommandLine }
    })
  `));
}

// The marker goes last, so a folder that could not be fully deleted is found again.
export function removeTestFolder(root) {
  for (const name of readdirSync(root)) if (name !== MARKER) removeTree(join(root, name));
  removeTree(root);
}

function cleanup(base) {
  const roots = testFolders(base);
  if (roots.length === 0) return console.log(`No test folders in ${base}.`);
  for (const root of roots) {
    try {
      const { orca } = JSON.parse(readFileSync(join(root, MARKER), 'utf8'));
      const { found, open } = ownProcesses(allProcesses(), { root, orca: realpathSync.native(orca) });
      if (open) {
        console.log(`Kept ${root}: that copy is still open.`);
        continue;
      }
      // Orca's terminal host outlives the window. It belongs to this folder only.
      const stop = found.filter(({ pid }) => pid !== process.pid);
      for (const { pid } of stop) {
        try {
          process.kill(pid);
        } catch {}
      }
      if (stop.length) powershell('Start-Sleep -Seconds 2');
      removeTestFolder(root);
      console.log(`Deleted ${root}`);
    } catch (error) {
      console.log(`Kept part of ${root}: ${error.message}`);
      process.exitCode = 1;
    }
  }
}

const freePort = () => new Promise((done, fail) => {
  const server = createServer().once('error', fail);
  server.listen(0, '127.0.0.1', () => {
    const { port } = server.address();
    server.close(() => done(port));
  });
});

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

async function until(what, check, timeout = 60_000) {
  const end = Date.now() + timeout;
  for (;;) {
    const result = await Promise.resolve().then(check).catch(() => null);
    if (result) return result;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
    await sleep(250);
  }
}

// Orca must not run unless it resolves every folder inside the test folder.
export function checkPaths(wanted, actual) {
  const wrong = Object.entries(wanted).filter(([name, dir]) => actual?.[name]?.toLowerCase() !== dir.toLowerCase());
  if (wrong.length) throw new Error(`The guard failed: the copy still uses another ${wrong.map(([name]) => name).join(', ')} folder`);
}

// Orca is paused on its first line. Run the guard there, then let it go.
async function installGuard(port, config) {
  let timer;
  const late = new Promise((_, fail) => { timer = setTimeout(() => fail(new Error('The guard failed: Orca did not answer in time')), 90_000); });
  try {
    await Promise.race([pauseAndGuard(port, config), late]);
  } finally {
    clearTimeout(timer);
  }
}

async function pauseAndGuard(port, config) {
  const url = await until('Orca to start', async () => (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json())[0]?.webSocketDebuggerUrl);
  const socket = new WebSocket(url);
  const waiting = new Map();
  let paused;
  const firstPause = new Promise((done) => { paused = done; });
  socket.addEventListener('message', ({ data }) => {
    const message = JSON.parse(data);
    if (message.method === 'Debugger.paused') paused(message.params.callFrames[0].callFrameId);
    waiting.get(message.id)?.(message);
  });
  await new Promise((done, fail) => {
    socket.addEventListener('open', done);
    socket.addEventListener('error', () => fail(new Error('Could not reach the paused Orca')));
  });
  let id = 0;
  const send = (method, params) => new Promise((done, fail) => {
    const mine = ++id;
    waiting.set(mine, ({ error, result }) => (error ? fail(new Error(error.message)) : done(result)));
    socket.send(JSON.stringify({ id: mine, method, params }));
  });
  await send('Debugger.enable');
  await send('Runtime.runIfWaitingForDebugger');
  const callFrameId = await firstPause;
  const expression = `const paths = (${guard})(${JSON.stringify(config)});
    setTimeout(() => process.mainModule.require('node:inspector').close(), 3000);
    paths`;
  const { result, exceptionDetails } = await send('Debugger.evaluateOnCallFrame', { callFrameId, expression, returnByValue: true });
  if (exceptionDetails) throw new Error(`The guard failed: ${exceptionDetails.exception?.description}`);
  checkPaths(config.electronPaths, result.value);
  await send('Debugger.resume');
  socket.close();
}

async function launch(config) {
  const dirs = folders(config.root);
  const port = await freePort();
  const log = openSync(join(config.root, 'orca.log'), 'a');
  const child = spawn(config.orca, [`--user-data-dir=${dirs.userData}`, `--inspect-brk=127.0.0.1:${port}`], {
    cwd: dirs.home, env: config.env, detached: true, stdio: ['ignore', log, log],
  });
  await new Promise((done, fail) => child.once('spawn', done).once('error', fail));
  try {
    await installGuard(port, {
      node: process.execPath,
      script: SELF,
      root: config.root,
      blockedLog: join(config.root, 'blocked.log'),
      forbidden: FORBIDDEN,
      preload: join(config.root, 'path-filter.cjs'),
      // orcaDir is the folder of the orca CLI, which stays on PATH.
      preloadSource: `(${filterRegistry})(${JSON.stringify({ realHome: config.realHome, orcaDir: join(dirname(config.orca), 'resources', 'bin') })}, ${cleanPath});\n`,
      electronPaths: {
        home: dirs.home,
        appData: dirs.appData,
        ...Object.fromEntries(['Documents', 'Downloads', 'Desktop', 'Music', 'Pictures', 'Videos'].map((name) => [name.toLowerCase(), join(dirs.home, name)])),
      },
    });
  } catch (error) {
    child.kill(); // Never leave a copy running without its guard.
    throw error;
  }
  child.unref();
  return child.pid;
}

function orcaCli(config, args) {
  const cli = join(dirname(config.orca), 'resources', 'bin', 'orca.exe');
  return execFileSync(cli, args, { env: config.env, cwd: folders(config.root).home, encoding: 'utf8', windowsHide: true, timeout: 150_000, stdio: 'pipe' });
}

function findAgentClis(path, realHome) {
  const found = {};
  for (const name of ['claude', 'codex']) {
    for (const entry of path.split(';').filter(Boolean)) {
      const file = ['.exe', '.cmd'].map((ext) => join(entry, name + ext)).find((candidate) => existsSync(candidate));
      if (file) {
        found[name] = file;
        break;
      }
    }
  }
  return found;
}

async function open(options) {
  const realHome = process.env.USERPROFILE;
  const orca = resolve(options.orca ?? join(process.env.LOCALAPPDATA, 'Programs', 'orca', 'Orca.exe'));
  if (!existsSync(orca)) throw new Error(`No Orca at ${orca}. Pass --orca <Orca.exe>.`);
  const base = resolve(options.base ?? join(`${process.env.SystemDrive}\\`, 'boatyard-fresh'));
  // Agents look up through parent folders for instructions and skills.
  if (isInside(realHome, base)) throw new Error('--base must be outside your user folder, or agents in the copy would find your own files above it.');
  if (existsSync(base) && realpathSync.native(base).toLowerCase() !== base.toLowerCase()) throw new Error(`${base} goes through a link. Pick a real folder.`);

  const root = makeRoot(base);
  const dirs = folders(root);
  // Sign-ins made in the copy live here, so only this account may read it.
  execFileSync(join(process.env.SystemRoot, 'System32', 'icacls.exe'),
    [root, '/inheritance:r', '/grant:r', `${process.env.USERDOMAIN}\\${process.env.USERNAME}:(OI)(CI)F`, '*S-1-5-18:(OI)(CI)F', '*S-1-5-32-544:(OI)(CI)F'],
    { stdio: 'ignore', windowsHide: true });
  for (const dir of [dirs.temp, dirs.userData, dirs.blocked, dirs.agents, join(dirs.appData, 'npm'), join(dirs.home, '.local', 'bin'), join(dirs.home, '.ssh'), ...['Documents', 'Downloads', 'Desktop', 'Music', 'Pictures', 'Videos'].map((name) => join(dirs.home, name))]) {
    mkdirSync(dir, { recursive: true });
  }
  // A file where the updater wants a folder: no update can download, so none can
  // install itself over the shared Orca when the copy quits.
  writeFileSync(join(dirs.localAppData, 'orca-updater'), 'Updates are off in this test copy.\n');
  writeFileSync(join(dirs.blocked, 'gh.cmd'), '@echo gh is turned off in this test copy: it would use your real GitHub sign-in. 1>&2\r\n@exit /b 1\r\n');

  const machinePath = powershell("[Environment]::GetEnvironmentVariable('Path', 'Machine')");
  const agents = options.agentClis ? findAgentClis(process.env.Path ?? process.env.PATH, realHome) : {};
  for (const [name, file] of Object.entries(agents)) writeFileSync(join(dirs.agents, `${name}.cmd`), `@"${file}" %*\r\n`);

  const env = copyEnv({ dirs, parentEnv: process.env, path: copyPath({ dirs, machinePath, realHome, orcaDir: join(dirname(orca), 'resources', 'bin') }) });
  const config = { root, orca, env, realHome };
  writeFileSync(join(root, MARKER), JSON.stringify(config, null, 2));

  console.log(`New test folder: ${root}`);
  const pid = await launch(config);
  const status = await until('the copy to answer its CLI', () => {
    const parsed = JSON.parse(orcaCli(config, ['status', '--json']));
    return parsed.result?.runtime?.reachable && parsed;
  });
  console.log(`Orca ${status.result.runtime.appVersion} is open as a new user (process ${pid}).`);
  console.log(`Agent CLIs in the copy: ${Object.keys(agents).join(', ') || 'none'}. Each needs a new sign-in.`);
  console.log('orca:// links and the "Install to Orca" button still open your real Orca. Install from a terminal inside the copy.');

  if (options.installBoatyard) {
    console.log('\nAsking the copy to install Boatyard:');
    try {
      console.log(orcaCli(config, ['plugin', 'install', 'braposo/boatyard']));
    } catch (error) {
      // The CLI exits 1 when it stops for approval.
      console.log(`${error.stdout ?? ''}${error.stderr ?? ''}`.trim() || error.message);
    }
    console.log('To approve, run the printed --approve command in a terminal inside the copy.');
  }
  console.log(`\nWhen you are done, close the window. To delete closed test folders: node scripts/fresh-orca.mjs --cleanup`);
}

export async function main(argv) {
  const options = parseArgs(argv);
  if (options.help) return console.log(USAGE);
  if (process.platform !== 'win32') throw new Error('This command is for Windows only.');
  if (options.reopen) {
    if (options.after) await until('the old copy to quit', () => {
      try {
        process.kill(options.after, 0);
        return false;
      } catch {
        return true;
      }
    });
    return launch(JSON.parse(readFileSync(join(options.reopen, MARKER), 'utf8')));
  }
  if (options.cleanup) return cleanup(resolve(options.base ?? join(`${process.env.SystemDrive}\\`, 'boatyard-fresh')));
  return open(options);
}

if (process.argv[1] && resolve(process.argv[1]) === SELF) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
