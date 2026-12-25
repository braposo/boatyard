import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { readFileSync } from 'node:fs'
import { createActivate } from '../worker.mjs'
import { CHECK_NAME, VERSION_KEY, updateCheck } from './updatecheck.mjs'

const { version } = JSON.parse(readFileSync(new URL('../orca-plugin.json', import.meta.url), 'utf8'))
const on = { id: 'aaaa-1111', name: CHECK_NAME, enabled: true }

function setup(automations: any[], saved?: string) {
  const store = new Map<string, unknown>(saved === undefined ? [] : [[VERSION_KEY, saved]])
  const ran: string[] = []
  const logs: string[] = []
  const state = { fail: false }
  const orca = { storage: { get: async (k: string) => store.get(k), set: async (k: string, v: unknown) => void store.set(k, v) }, log: (m: string) => void logs.push(m) }
  const run = async (args: string[]) => {
    if (args[1] === 'list') return JSON.stringify({ ok: true, result: { automations } })
    if (state.fail) throw Object.assign(new Error('cli_failed'), { code: 'cli_failed' })
    ran.push(args[2])
    return '{"ok":true}'
  }
  return { orca, run, ran, logs, state, saved: () => store.get(VERSION_KEY) }
}

test('a new version runs the check once, on a first install too', async () => {
  for (const before of [undefined, '0.0.1']) {
    const s = setup([{ id: 'bbbb-2222', name: 'Other', enabled: true }, on], before)
    await updateCheck(s.orca, s.run)
    await updateCheck(s.orca, s.run)
    assert.deepEqual(s.ran, [on.id])
    assert.equal(s.saved(), version)
  }
})

test('a missing or disabled automation is not run, and the version is not saved', async () => {
  for (const list of [[], [{ ...on, enabled: false }]]) {
    const s = setup(list)
    await updateCheck(s.orca, s.run)
    assert.deepEqual(s.ran, [])
    assert.equal(s.saved(), undefined)
  }
})

test('a failed run is logged, never thrown, and tried again at the next start', async () => {
  const s = setup([on], '0.0.1')
  s.state.fail = true
  await updateCheck(s.orca, s.run)
  assert.equal(s.saved(), '0.0.1')
  assert.deepEqual(s.logs, ['update check failed: cli_failed'])
  s.state.fail = false
  await updateCheck(s.orca, s.run)
  assert.deepEqual(s.ran, [on.id])
  assert.equal(s.saved(), version)
})

test('the plugin checks at start only after the live files were published', async () => {
  for (const published of [true, false]) {
    const calls: string[] = []
    const run = async (args: string[]) => {
      if (args[0] !== 'automations') throw new Error('unused')
      calls.push(args[1])
      return JSON.stringify({ ok: true, result: { automations: [on] } })
    }
    // The real publish resolves with the live folder.
    const defaults = { publish: async () => { if (!published) throw new Error('no'); return 'live' } }
    const host = mockHost({})
    const worker = await mountWorker({ default: createActivate({ run, defaults, read: async () => { throw new Error('unused') } }) }, { host })
    await new Promise((r) => setTimeout(r, 200))
    assert.deepEqual(calls, published ? ['list', 'run'] : [])
    assert.equal(host.data().storage[VERSION_KEY], published ? version : undefined)
    await worker.deactivate()
  }
})
