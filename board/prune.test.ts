import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { assert, test } from 'orca/testing'
import { addSkills } from '../bundled/add-skills.mjs'
import { BUNDLED, createDefaults } from './defaults.mjs'
import { skillsLine } from './offer.mjs'

// The homes and bots here are invented. The old version is the real one, read from this repository.
const OLD = '40bc0c8'
const REPO = fileURLToPath(new URL('..', import.meta.url))
const temp = () => mkdtempSync(join(tmpdir(), 'pr-'))
const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((e) => e.isFile())
    .map((e) => relative(dir, join(e.parentPath, e.name)).split(sep).join('/'))
    .sort()
const put = (file: string, text: string | Buffer) => {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, text)
}
const publish = (home: string, bundled = BUNDLED) => createDefaults({ home, bundled, execPath: process.execPath, probe: async () => true }).publish()

/** The bundled folder as `OLD` shipped it. */
function oldBundled() {
  const dir = temp()
  const git = (args: string[], input?: string) => execFileSync('git', args, { cwd: REPO, input, maxBuffer: 1 << 26 })
  const rows = git(['ls-tree', '-r', OLD, '--', 'bundled']).toString().trim().split('\n').map((l) => /^\d+ blob (\w+)\t(.+)$/.exec(l)!)
  const out = git(['cat-file', '--batch'], rows.map((r) => r[1]).join('\n') + '\n')
  let at = 0
  for (const [, , path] of rows) {
    const eol = out.indexOf('\n', at)
    const size = Number(out.toString('utf8', at, eol).split(' ')[2])
    put(join(dir, path), out.subarray(eol + 1, eol + 1 + size))
    at = eol + size + 2
  }
  return join(dir, 'bundled')
}

test('publishing over an older version leaves a new bot with only what ships now', async () => {
  const home = temp()
  const old = oldBundled()
  // This test uses the current publisher to simulate the old skill set.
  for (const f of ['verifier.md', 'security.md', 'marketing-lead.md', 'writer.md', 'growth.md', 'asks.md']) cpSync(join(BUNDLED, f), join(old, f))
  await publish(home, old)
  const live = join(home, '.orca', 'boatyard', 'live')
  const skills = join(live, 'skills')
  // The old version kept no record of what it published.
  rmSync(join(live, 'published-skills.json'))
  assert.ok(existsSync(join(skills, 'poteto-mode', 'playbooks', 'bug-fix.md')))

  // The owner's own things: a new file, an edited old one, and a junction out of the folder that
  // holds the very file Boatyard published.
  put(join(skills, 'poteto-mode', 'playbooks', 'mine.md'), 'mine')
  put(join(skills, 'tdd', 'SKILL.md'), 'my own text')
  const outside = temp()
  cpSync(join(skills, 'how'), outside, { recursive: true })
  rmSync(join(skills, 'how'), { recursive: true })
  symlinkSync(outside, join(skills, 'how'), 'junction')

  await publish(home)
  assert.deepEqual(files(outside), ['SKILL.md'], 'nothing is removed through a junction')
  assert.equal(readFileSync(join(skills, 'tdd', 'SKILL.md'), 'utf8'), 'my own text')
  assert.equal(readFileSync(join(skills, 'poteto-mode', 'playbooks', 'mine.md'), 'utf8'), 'mine')
  assert.deepEqual(readdirSync(join(skills, 'poteto-mode', 'playbooks')), ['mine.md'])
  for (const gone of ['_pstack', 'why', 'poteto-mode/references', 'poteto-mode/agents']) assert.ok(!existsSync(join(skills, gone)), gone)

  rmSync(join(skills, 'poteto-mode', 'playbooks'), { recursive: true })
  rmSync(join(skills, 'tdd'), { recursive: true })
  rmSync(join(skills, 'how'))
  assert.deepEqual(files(skills), files(join(BUNDLED, 'skills')))

  const bot = join(home, '.orca', 'bots', 'newbot')
  const names = ['poteto-mode']
  mkdirSync(join(bot, 'skills'), { recursive: true })
  put(join(bot, 'bot.json'), JSON.stringify({ id: 'id-new' }))
  put(join(bot, 'SOUL.md'), `- Does: ${skillsLine(names)}\n`)
  await addSkills(names, { cwd: bot, home, source: live })
  assert.deepEqual(files(join(bot, 'skills', 'poteto-mode')), ['LICENSE.txt', 'SKILL.md', 'pull-requests.md', 'worker.md'])
  assert.deepEqual(readdirSync(join(bot, 'skills')).filter((n) => !n.startsWith('.')).sort(), ['blast-radius', 'poteto-mode', 'unslop'])
  for (const dir of [home, outside, dirname(old)]) rmSync(dir, { recursive: true, force: true })
})

test('a file dropped by a later version goes on the next publish, with nothing listed by hand', async () => {
  const home = temp()
  const next = temp()
  cpSync(BUNDLED, next, { recursive: true })
  put(join(next, 'skills', 'unslop', 'extra', 'page.md'), 'An invented page.\n')
  await publish(home, next)
  const page = join(home, '.orca', 'boatyard', 'live', 'skills', 'unslop', 'extra', 'page.md')
  assert.ok(existsSync(page))
  await publish(home)
  assert.ok(!existsSync(dirname(page)))
  for (const dir of [home, next]) rmSync(dir, { recursive: true, force: true })
})
