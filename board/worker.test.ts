import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { createActivate } from '../worker.mjs'

// These mounts must not read the settings file in the real home folder.
const settingsStub = { read: async () => ({ privateBots: [] as string[], packs: {} }), publish: async () => false, projects: () => ({}) }

const board = { items: [], bots: 2, skippedBots: 0, pageCount: 1, truncated: false, countsMatch: true, usage: [], usageKnown: true, finished: [], finishedKnown: true, workersRead: 0, workersTotal: 0 }

test('answers board.read with scope and freshness, and stores nothing', async () => {
  const host = mockHost({})
  let t = 1000
  const worker = await mountWorker({ default: createActivate({ defaults: settingsStub, read: async () => board, now: () => t }) }, { host })
  const out: any = await worker.request('board.read')
  assert.equal(out.ok, true)
  assert.equal(out.fetchedAt, 1000)
  assert.deepEqual(out.scope, { bot: 'All bots', where: 'This computer' })
  assert.deepEqual(host.data().storage, {})
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('failures answer a fixed message that never echoes CLI output', async () => {
  const worker = await mountWorker({ default: createActivate({ defaults: settingsStub, read: async () => { throw Object.assign(new Error('SECRET stderr'), { code: 'cli_failed' }) } }) }, { host: mockHost({}) })
  const out: any = await worker.request('board.read')
  assert.equal(out.ok, false)
  assert.equal(out.code, 'cli_failed')
  assert.ok(!JSON.stringify(out).includes('SECRET'))
  await worker.deactivate()
})

test('concurrent and rapid refreshes share one read', async () => {
  let reads = 0
  let t = 0
  const worker = await mountWorker({ default: createActivate({ defaults: settingsStub, read: async () => { reads += 1; return board }, now: () => t }) }, { host: mockHost({}) })
  await Promise.all([worker.request('board.read'), worker.request('board.read')])
  t = 500
  await worker.request('board.read')
  assert.equal(reads, 1)
  t = 5000
  await worker.request('board.read')
  assert.equal(reads, 2)
  await worker.deactivate()
})
