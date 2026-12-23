import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { assert, test } from 'orca/testing'
import { createDefaults } from './defaults.mjs'
import { launcherPath, resourceDirs } from './orcapath.mjs'

// Invented installs in temp folders, laid out as Orca lays itself out on each system. Only the
// Windows layout has been tried on a real machine.
const LAYOUTS = {
  win32: { exec: 'Orca.exe', resources: 'resources', cli: 'orca.exe', app: 'Orca.exe' },
  darwin: { exec: 'Contents/MacOS/Orca', resources: 'Contents/Resources', cli: 'orca', app: 'MacOS/Orca' },
  linux: { exec: 'orca-ide', resources: 'resources', cli: 'orca', app: 'orca-ide' }
} as const

function install(platform: keyof typeof LAYOUTS) {
  const l = LAYOUTS[platform]
  const root = mkdtempSync(join(tmpdir(), 'op-'))
  const put = (p: string) => {
    mkdirSync(dirname(p), { recursive: true })
    writeFileSync(p, '')
    return p
  }
  const execPath = put(join(root, l.exec))
  const resources = join(root, l.resources)
  const cli = put(join(resources, 'bin', l.cli))
  return { root, execPath, resources, cli, done: () => rmSync(root, { recursive: true, force: true }) }
}

for (const platform of Object.keys(LAYOUTS) as (keyof typeof LAYOUTS)[]) {
  test(`without the variable the ${platform} command line is found inside the running Orca`, () => {
    const a = install(platform)
    const base = { env: {}, platform, electron: true }
    assert.equal(launcherPath({ ...base, execPath: a.execPath, resourcesPath: a.resources }), a.cli)
    assert.equal(launcherPath({ ...base, execPath: a.execPath, resourcesPath: undefined }), a.cli, 'from the program alone')
    assert.equal(launcherPath({ ...base, execPath: join(a.root, 'gone', 'x'), resourcesPath: a.resources }), a.cli)
    a.done()
  })
}

test('the variable stays the first choice, and nothing outside the running Orca is used', () => {
  const a = install('win32')
  const b = install('win32')
  const own = { execPath: a.execPath, resourcesPath: a.resources, platform: 'win32', electron: true }
  assert.equal(launcherPath({ ...own, env: { ORCA_APP_RESOURCES_PATH: b.resources } }), b.cli)
  assert.equal(launcherPath({ ...own, env: { ORCA_APP_RESOURCES_PATH: join(a.root, 'gone') } }), a.cli)
  // PATH is never searched.
  assert.equal(launcherPath({ env: { PATH: dirname(b.cli), Path: dirname(b.cli) }, execPath: join(a.root, 'gone', 'x'), resourcesPath: undefined, platform: 'win32', electron: true }), null)
  // Under plain Node the program folder is not Orca's, so only the variable counts.
  assert.equal(launcherPath({ ...own, env: {}, electron: false }), null)
  assert.deepEqual(resourceDirs({ env: { ORCA_APP_RESOURCES_PATH: 'resources' }, execPath: a.execPath, resourcesPath: 'resources', platform: 'win32', electron: false }), [])
  a.done()
  b.done()
})

test('pick and add-skills name the Orca app when the worker runs under another program', async () => {
  const a = install(process.platform === 'win32' ? 'win32' : process.platform === 'darwin' ? 'darwin' : 'linux')
  const app = process.platform === 'win32' ? join(a.root, 'Orca.exe') : process.platform === 'darwin' ? join(a.root, 'Contents', 'MacOS', 'Orca') : join(a.root, 'orca-ide')
  const home = mkdtempSync(join(tmpdir(), 'oph-'))
  // Orca's other runtime answers the probe too, but it is replaced on update.
  const d = createDefaults({ home, execPath: join(home, 'runtime', 'orca-runtime'), resources: [a.resources], probe: async () => true })
  await d.publish()
  for (const f of ['pick', 'add-skills']) {
    const text = readFileSync(join(d.paths.live, f), 'utf8')
    assert.ok(text.includes(`exec '${app}'`), `${f}: ${text}`)
  }
  rmSync(home, { recursive: true, force: true })
  a.done()
})
