import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { addSkills, io } from '../bundled/add-skills.mjs'
import { createActivate } from '../worker.mjs'
import { createDefaults } from './defaults.mjs'
import { skillsLine } from './offer.mjs'
import { createStore } from './skillstore.mjs'

// All names and data here are invented. Windows can refuse a copy or rename for a moment while
// something else is reading the new file, so these make it do that on purpose.
const real = { ...io }
const coded = (code: string) => Object.assign(new Error(code), { code })

/** `fail(op, to)` returns the error code a copy or rename should throw this time, or nothing. */
function disturb(fail: (op: string, to: string) => string | void) {
  const seen = { waited: [] as number[], tries: 0 }
  io.sleep = async (ms: number) => void seen.waited.push(ms)
  for (const op of ['copyFile', 'rename'] as const) {
    io[op] = async (from: string, to: string) => {
      const code = fail(op, to)
      if (code) {
        seen.tries++
        throw coded(code)
      }
      return real[op](from, to)
    }
  }
  return seen
}
const restore = () => Object.assign(io, real)

async function world() {
  const home = mkdtempSync(join(tmpdir(), 'cr-'))
  const defaults = createDefaults({ home, execPath: process.execPath, probe: async () => false })
  await defaults.publish()
  const bot = join(home, '.orca', 'bots', 'alpha')
  mkdirSync(join(bot, 'skills'), { recursive: true })
  mkdirSync(join(bot, '.claude'))
  symlinkSync(join(bot, 'skills'), join(bot, '.claude', 'skills'), 'junction')
  writeFileSync(join(bot, 'bot.json'), JSON.stringify({ id: 'id-a' }))
  writeFileSync(join(bot, 'SOUL.md'), `- Does: ${skillsLine(['blast-radius'])}\n`)
  const skills = join(bot, 'skills')
  const leftovers = () => [skills, join(bot, 'skills-disabled')].flatMap((d) => (existsSync(d) ? readdirSync(d) : [])).filter((n) => n.startsWith('.tmp-'))
  const run = () => addSkills(['blast-radius'], { cwd: bot, home, source: defaults.paths.live })
  const store = createStore({ home, listBots: async () => [{ id: 'id-a', name: 'Alpha' }] })
  const add = async () => (await store.plan({ kind: 'template.apply', bot: 'alpha', sources: ['bundled:blast-radius'] })).exec()
  return { home, defaults, bot, skills, leftovers, run, add, done: () => (restore(), rmSync(home, { recursive: true, force: true })) }
}

for (const route of ['run', 'add'] as const) {
  const what = route === 'run' ? 'add-skills' : 'Add chosen skills'
  for (const code of ['EPERM', 'EBUSY', 'EACCES']) {
    test(`${what} gets past a passing ${code} on copy and rename`, async () => {
      const w = await world()
      const left: Record<string, number> = { copyFile: 2, rename: 3 }
      const seen = disturb((op) => (left[op]-- > 0 ? code : undefined))
      await w[route]()
      for (const n of ['blast-radius', 'unslop']) assert.ok(existsSync(join(w.skills, n)), n)
      assert.equal(seen.tries, 5)
      assert.deepEqual(w.leftovers(), [])
      w.done()
    })
  }

  test(`${what} gives up after about two seconds and leaves nothing half written`, async () => {
    const w = await world()
    const seen = disturb((op, to) => (op === 'rename' && to.endsWith('blast-radius') ? 'EPERM' : undefined))
    await assert.rejects(w[route]())
    const total = seen.waited.reduce((a, b) => a + b, 0)
    assert.ok(total >= 1500 && total <= 2100, `waited ${total}`)
    assert.ok(seen.waited.every((ms, i) => i === 0 || ms >= seen.waited[i - 1]), 'the waits grow')
    assert.ok(!existsSync(join(w.skills, 'blast-radius')))
    assert.deepEqual(w.leftovers(), [])
    w.done()
  })

  test(`${what} does not retry an error that will not pass`, async () => {
    const w = await world()
    const seen = disturb((op) => (op === 'rename' ? 'ENOSPC' : undefined))
    await assert.rejects(w[route]())
    assert.equal(seen.tries, 1)
    assert.deepEqual(seen.waited, [])
    w.done()
  })

  test(`${what} never overwrites a folder that appears while it waits`, async () => {
    const w = await world()
    disturb((op, to) => {
      if (op !== 'rename' || !to.endsWith('blast-radius') || existsSync(to)) return
      mkdirSync(to)
      writeFileSync(join(to, 'SKILL.md'), 'theirs')
      return 'EPERM'
    })
    await w[route]().catch(() => {})
    assert.equal(readFileSync(join(w.skills, 'blast-radius', 'SKILL.md'), 'utf8'), 'theirs')
    assert.deepEqual(w.leftovers(), [])
    w.done()
  })
}

test('the log names the system error code of a failed copy, and no path', async () => {
  const w = await world()
  disturb((op) => (op === 'rename' ? 'EPERM' : undefined))
  const run = async () => JSON.stringify({ ok: true, result: { bots: [{ id: 'id-a', name: 'Alpha' }] } })
  const worker: any = await mountWorker({ default: createActivate({ home: w.home, run, read: async () => { throw new Error('unused') } }) }, { host: mockHost({}) })
  const plan: any = await worker.request('action.plan', { kind: 'template.apply', bot: 'alpha', sources: ['bundled:blast-radius'] })
  const done: any = await worker.request('action.apply', { token: plan.token })
  assert.equal(done.ok, false)
  assert.ok(worker.logs.some((l: string) => l.includes('action.apply failed: copy_failed (EPERM)')), worker.logs.join('|'))
  assert.ok(!worker.logs.some((l: string) => l.includes(w.home)))
  w.done()
})
