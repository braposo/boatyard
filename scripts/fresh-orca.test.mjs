// Run with: node --test scripts/fresh-orca.test.mjs (Windows).
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { FORBIDDEN, checkPaths, cleanPath, copyEnv, copyPath, folders, guard, parseArgs, removeTree, testFolders } from './fresh-orca.mjs';

const windows = { skip: process.platform !== 'win32' };
const realHome = 'C:\\Users\\someone';
const orcaDir = `${realHome}\\AppData\\Local\\Programs\\orca\\resources\\bin`;

test('the copy gets none of the variables that point at the real setup', windows, () => {
  const dirs = folders('C:\\base\\one');
  const env = copyEnv({
    dirs,
    path: 'C:\\Windows',
    parentEnv: {
      SystemRoot: 'C:\\Windows', ORCA_USER_DATA_PATH: 'real', ORCA_MCP_TOKEN: 'secret', CLAUDE_CONFIG_DIR: 'real',
      CODEX_HOME: 'real', ANTHROPIC_API_KEY: 'secret', GITHUB_TOKEN: 'secret', NODE_OPTIONS: 'x', npm_config_prefix: 'real',
      APPDATA: 'real', USERPROFILE: realHome, XDG_CONFIG_HOME: 'real', Path: 'real',
    },
  });
  assert.equal(env.SystemRoot, 'C:\\Windows');
  assert.equal(env.ORCA_USER_DATA_PATH, dirs.userData);
  assert.equal(env.CODEX_HOME, join(dirs.home, '.codex'));
  assert.equal(env.Path, 'C:\\Windows');
  for (const name of ['ORCA_MCP_TOKEN', 'CLAUDE_CONFIG_DIR', 'ANTHROPIC_API_KEY', 'GITHUB_TOKEN', 'NODE_OPTIONS', 'npm_config_prefix', 'XDG_CONFIG_HOME']) assert.equal(env[name], undefined, name);
  for (const value of Object.values(env)) assert.ok(!value.includes('secret') && !value.startsWith(realHome), value);
});

test('PATH loses the real user folder and gh, and keeps the Orca CLI', () => {
  const path = ['C:\\Windows', `${realHome}\\AppData\\Roaming\\npm`, 'c:/users/SOMEONE/.local/bin', 'C:\\Program Files\\GitHub CLI\\', 'C:\\Users\\someone-else', orcaDir].join(';');
  assert.equal(cleanPath(path, { realHome, orcaDir }), `C:\\Windows;C:\\Users\\someone-else;${orcaDir}`);
});

test('the gh stand-in comes first on the copy PATH', windows, () => {
  const dirs = folders('C:\\base\\one');
  assert.equal(copyPath({ dirs, machinePath: 'C:\\Windows', realHome, orcaDir }).split(';')[0], dirs.blocked);
});

// Runs the guard against a stand-in for Electron, as the copy would.
function runGuard() {
  const dir = mkdtempSync(join(tmpdir(), 'fresh-guard-'));
  const set = {};
  const app = { setPath: (name, value) => { set[name] = value; }, getPath: (name) => set[name] ?? 'real', setAsDefaultProtocolClient: () => true, relaunch: () => {} };
  const calls = [];
  const childProcess = Object.fromEntries(['spawn', 'spawnSync', 'execFile', 'execFileSync', 'exec', 'execSync'].map((name) => [name, (...args) => { calls.push(args); return { unref() {} }; }]));
  const threads = { Worker: class { constructor(file, options) { this.options = options; } } };
  const real = createRequire(import.meta.url);
  const require = (id) => ({ electron: { app, shell: { writeShortcutLink: () => true } }, 'node:child_process': childProcess, 'node:worker_threads': threads })[id]
    ?? (id.endsWith('path-filter.cjs') ? {} : real(id));
  const config = {
    node: 'node.exe', script: 'fresh-orca.mjs', root: dir, preload: join(dir, 'path-filter.cjs'), preloadSource: '', blockedLog: join(dir, 'blocked.log'),
    forbidden: FORBIDDEN, electronPaths: { home: join(dir, 'home'), appData: join(dir, 'roaming') },
  };
  const process = { pid: 7, execArgv: ['--inspect-brk=127.0.0.1:1', '--keep'] };
  const paths = new Function('require', 'process', `return (${guard})`)(require, process)(config);
  return { dir, app, childProcess, threads, calls, config, paths, process };
}

test('the guard redirects the folders and switches off machine-wide changes', () => {
  const { dir, app, childProcess, threads, calls, config, paths, process } = runGuard();
  try {
    checkPaths(config.electronPaths, paths);
    assert.equal(app.setAsDefaultProtocolClient('orca'), false);
    assert.deepEqual(process.execArgv, ['--keep']);
    assert.deepEqual(new threads.Worker('w.js', { execArgv: [] }).options.execArgv, ['--require', config.preload]);
    app.relaunch();
    assert.deepEqual(calls.at(-1)[1], ['fresh-orca.mjs', '--reopen', dir, '--after', '7']);
    const encoded = Buffer.from("[Environment]::SetEnvironmentVariable('Path', 'x', 'User')", 'utf16le').toString('base64');
    for (const args of [['-EncodedCommand', encoded], ['-Command', "[Microsoft.Win32.Registry]::SetValue('HKEY_CURRENT_USER\\Environment', 'Path', 'x')"]]) {
      assert.throws(() => childProcess.spawn('powershell.exe', args), /Blocked/);
    }
    assert.throws(() => childProcess.execFile('reg.exe', ['add', 'HKCU\\Software\\x']), /Blocked/);
    assert.throws(() => childProcess.spawn('C:\\x\\orca-updater\\pending\\orca-windows-setup.exe', []), /Blocked/);
    childProcess.spawn('git.exe', ['clone', 'https://github.com/braposo/boatyard']);
    childProcess.execFile('reg.exe', ['query', 'HKCU\\Environment']);
    assert.match(readFileSync(config.blockedLog, 'utf8'), /SetEnvironmentVariable/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a folder that was not redirected stops the launch', () => {
  assert.throws(() => checkPaths({ home: 'C:\\base\\home' }, { home: 'C:\\Users\\someone' }), /home/);
  assert.throws(() => checkPaths({ home: 'C:\\base\\home' }, undefined), /home/);
});

test('cleanup deletes its own folders and never goes through a junction', windows, () => {
  const dir = mkdtempSync(join(tmpdir(), 'fresh-clean-'));
  try {
    const outside = join(dir, 'real');
    const base = join(dir, 'base');
    const root = join(base, 'run');
    for (const folder of [outside, join(root, 'home'), join(base, 'not-ours')]) mkdirSync(folder, { recursive: true });
    writeFileSync(join(outside, 'keep.txt'), 'keep');
    writeFileSync(join(root, 'fresh-orca.json'), JSON.stringify({ root }));
    writeFileSync(join(root, 'home', 'read-only.txt'), 'x', { mode: 0o400 });
    symlinkSync(outside, join(root, 'home', 'link'), 'junction');
    symlinkSync(outside, join(base, 'linked-run'), 'junction');
    writeFileSync(join(outside, 'fresh-orca.json'), JSON.stringify({ root: join(base, 'linked-run') }));

    assert.deepEqual(testFolders(base), [root]);
    removeTree(root);
    assert.equal(existsSync(root), false);
    assert.equal(readFileSync(join(outside, 'keep.txt'), 'utf8'), 'keep');

    symlinkSync(base, join(dir, 'linked-base'), 'junction');
    assert.throws(() => testFolders(join(dir, 'linked-base')), /is a link/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('options are checked', () => {
  assert.equal(parseArgs([]).installBoatyard, false);
  assert.equal(parseArgs(['--install-boatyard']).installBoatyard, true);
  assert.throws(() => parseArgs(['--base']), /needs a value/);
  assert.throws(() => parseArgs(['--cleanup', '--install-boatyard']), /opens nothing/);
  assert.throws(() => parseArgs(['--instal']), /Unknown/);
});
