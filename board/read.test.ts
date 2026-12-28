import { assert, test } from 'orca/testing'
import { readBoard, readItem } from './read.mjs'

// Synthetic only: a fake CLI keyed by the exact argv the plugin builds.
const bots = { ok: true, result: { bots: [{ id: 'b1', name: 'Alpha' }, { id: 'b2', name: 'Beta' }], unreachable: [] } }
const itemPage = (bot, id, items, nextCursor, counts) => ({ ok: true, result: { botId: id, botName: bot, items, counts, ...(nextCursor ? { nextCursor } : {}) } })
const it = (n, links = []) => ({ uid: `u${n}`, number: n, title: `T${n}`, status: 'planned', chat: { kind: 'chat' }, links })
const dispatch = (ref, agent = 'claude') => ({ kind: 'dispatch', ref, state: 'working', agent })
const accounts = { ok: true, result: { rateLimits: { claude: { provider: 'claude', status: 'ok', session: { usedPercent: 40, resetsAt: 5 }, weekly: { usedPercent: 60, resetsAt: 9 } } } } }
const closed = (n, status, closedAt) => ({ uid: `f${n}`, number: n, title: `F${n}`, status, closedAt, links: [] })
const show = (ref) => ({ ok: true, result: { dispatchId: ref, settings: { configured: { model: 'model-a' } }, workspace: `/x/y/ws-${ref}` } })

function fake(overrides = {}) {
  const calls: string[][] = []
  const run = async (args: string[]) => {
    calls.push(args)
    const key = args.join(' ')
    if (key in overrides) {
      const v = overrides[key]
      if (v instanceof Error) throw v
      return typeof v === 'string' ? v : JSON.stringify(v)
    }
    if (key === 'bot list --json') return JSON.stringify(bots)
    if (key === 'account list --json') return JSON.stringify(accounts)
    if (key === 'project list --json') return JSON.stringify({ ok: true, result: { projects: [{ id: 'repo:one', displayName: 'One', sourceRepoIds: ['r1'] }] } })
    if (key === 'orchestration worker-list --json --limit 100') return JSON.stringify({ ok: true, result: { workers: [{ dispatchId: 'ctx_1', workspace: 'r1::/x/y' }] } })
    let m = key.match(/^orchestration worker-show --dispatch (\S+) --json$/)
    if (m) return JSON.stringify(show(m[1]))
    if (key === 'bot item list --bot Alpha --status done,canceled --limit 100 --json') return JSON.stringify(itemPage('Alpha', 'b1', [closed(10, 'done', 100), closed(11, 'canceled', 300)], undefined, { planned: 1, done: 3, canceled: 1 }))
    if (key === 'bot item list --bot Beta --status done,canceled --limit 100 --json') return JSON.stringify(itemPage('Beta', 'b2', [closed(12, 'done', 200)], undefined, { planned: 2, done: 1 }))
    m = key.match(/^bot item list --bot (\w+) --limit 100 --json$/)
    if (m && m[1] === 'Alpha') return JSON.stringify(itemPage('Alpha', 'b1', [it(1, [dispatch('ctx_1')])], undefined, { planned: 1, done: 3 }))
    if (m && m[1] === 'Beta') return JSON.stringify(itemPage('Beta', 'b2', [it(2, [dispatch('ctx_2', 'codex')]), it(3)], undefined, { planned: 2 }))
    throw new Error('unexpected ' + key)
  }
  return { run, calls }
}
const code = async (fn) => { try { await fn() } catch (e) { return e.code } return null }

test('a private or paused bot is named for the board and its items stay for the Bots panel', async () => {
  const ids = { Alpha: 'b1', Quill: 'b2', Reed: 'b3' }
  const page = (name, items) => JSON.stringify({ ok: true, result: { botId: ids[name], botName: name, items, counts: { planned: items.length } } })
  const run = async (args: string[]) => {
    const key = args.join(' ')
    if (key === 'bot list --json') return JSON.stringify({ ok: true, result: { bots: [{ id: 'b1', name: 'Alpha', paused: false }, { id: 'b2', name: 'Quill', paused: false }, { id: 'b3', name: 'Reed', paused: true }] } })
    if (key === 'account list --json') return JSON.stringify({ ok: true, result: { rateLimits: {} } })
    if (key === 'project list --json') return JSON.stringify({ ok: true, result: { projects: [] } })
    if (key.startsWith('orchestration worker-list')) return JSON.stringify({ ok: true, result: { workers: [] } })
    const name = args[args.indexOf('--bot') + 1]
    const item = args.includes('--status') ? [] : [{ uid: `u-${name}`, number: 1, title: `${name} item`, status: 'planned', chat: { kind: 'chat' }, links: [] }]
    return page(name, item)
  }
  const out = await readBoard(run, {}, ['quill'])
  assert.deepEqual(out.hiddenBots, ['Quill', 'Reed'])
  assert.deepEqual(out.botNames, ['Alpha', 'Quill', 'Reed'])
  assert.deepEqual(out.items.map((i) => i.bot), ['Alpha', 'Quill', 'Reed'])
})

test('reads every bot and fills owner, model, workspace and quota from real answers', async () => {
  const { run, calls } = fake()
  const out = await readBoard(run)
  assert.deepEqual(out.items.map((i) => [i.bot, i.number]), [['Alpha', 1], ['Beta', 2], ['Beta', 3]])
  assert.equal(out.bots, 2)
  assert.equal(out.countsMatch, true)
  assert.deepEqual(out.items[0].workers[0], { ref: 'ctx_1', state: 'working', agent: 'claude', model: 'model-a', workspace: 'ws-ctx_1' })
  assert.deepEqual(out.usage.map((u) => u.provider), ['claude'])
  assert.equal(out.usageKnown, true)
  // Finished items of every bot, newest completion first; cancelled is marked.
  assert.deepEqual(out.finished.map((f) => [f.bot, f.number, f.outcome, f.closedAt]), [['Alpha', 11, 'Cancelled', 300], ['Beta', 12, 'Done', 200], ['Alpha', 10, 'Done', 100]])
  assert.equal(out.finishedKnown, true)
  assert.equal(out.workersRead, 2)
  // Only these read-only commands ever run.
  const kinds = new Set(calls.map((a) => a.slice(0, 3).join(' ')))
  assert.deepEqual([...kinds].sort(), ['account list --json', 'bot item list', 'bot list --json', 'orchestration worker-list --json', 'orchestration worker-show --dispatch', 'project list --json'])
  // Only list, show and read commands: nothing that writes.
  assert.ok(calls.every((a) => !['add', 'set', 'comment', 'done', 'cancel', 'link', 'reassign'].includes(a[2])))
})

test('a failed worker stops counting only when another worker on the item retried it', async () => {
  const link = (ref: string, state: string, latest?: string) => ({ kind: 'dispatch', ref, latest: latest ?? null, state, settledAt: 1000 })
  const full = (ref: string, retryOf: string | null) => ({ ok: true, result: { dispatch: { id: ref, retryOfDispatchId: retryOf } } })
  const read = async (links: any[], retries: Record<string, any>) => {
    const overrides: any = { 'bot item list --bot Alpha --limit 100 --json': itemPage('Alpha', 'b1', [it(1, links)], undefined, { planned: 1, done: 3 }) }
    for (const l of links) overrides[`orchestration worker-show --dispatch ${l.ref} --full --json`] = l.ref in retries ? retries[l.ref] : full(l.ref, null)
    const { run, calls } = fake(overrides)
    const item: any = (await readBoard(run)).items.find((i: any) => i.number === 1)
    assert.equal('retryCheck' in item, false)
    return { failed: item.failedAt.length, full: calls.filter((a) => a.includes('--full')).length }
  }
  const two = [link('ctx_a', 'failed'), link('ctx_b', 'working')]
  assert.equal((await read(two, { ctx_b: full('ctx_b', 'ctx_a') })).failed, 0)
  // A later worker that is not a retry, such as a reviewer, hides nothing.
  assert.equal((await read(two, {})).failed, 1)
  // The retry failed too: it counts, the one it replaced does not.
  assert.equal((await read([link('ctx_a', 'failed'), link('ctx_b', 'failed')], { ctx_b: full('ctx_b', 'ctx_a') })).failed, 1)
  // The retry names the latest follow-up of the failed link.
  assert.equal((await read([link('ctx_a', 'failed', 'ctx_a2'), link('ctx_b', 'completed')], { ctx_b: full('ctx_b', 'ctx_a2') })).failed, 0)
  assert.equal((await read(two, { ctx_b: new Error('gone') })).failed, 1)
  // Nothing extra is read for an item with no failure, or with only the failed worker.
  assert.equal((await read([link('ctx_a', 'completed'), link('ctx_b', 'working')], {})).full, 0)
  assert.equal((await read([link('ctx_a', 'failed')], {})).full, 0)
})

test('follows nextCursor per bot and passes it only from the CLI answer', async () => {
  const seen: any[] = []
  const pages = [itemPage('Alpha', 'b1', [it(1)], '1:1', { planned: 2 }), itemPage('Alpha', 'b1', [it(2)], undefined, { planned: 2 })]
  const run = async (args: string[]) => {
    if (args.join(' ') === 'bot list --json') return JSON.stringify({ ok: true, result: { bots: [{ id: 'b1', name: 'Alpha' }] } })
    if (args[0] === 'account') return JSON.stringify(accounts)
    if (args[0] !== 'bot') throw new Error('not faked')
    if (args.includes('--status')) return JSON.stringify(itemPage('Alpha', 'b1', [], undefined, { planned: 2 }))
    seen.push(args.includes('--cursor') ? args[args.indexOf('--cursor') + 1] : undefined)
    return JSON.stringify(pages[seen.length - 1])
  }
  const out = await readBoard(run)
  assert.deepEqual(seen, [undefined, '1:1'])
  assert.equal(out.items.length, 2)
  assert.equal(out.pageCount, 2)
})

test('a hostile or repeated cursor is refused', async () => {
  const mk = (cursor) => async (args: string[]) => {
    if (args.join(' ') === 'bot list --json') return JSON.stringify({ ok: true, result: { bots: [{ id: 'b1', name: 'Alpha' }] } })
    return JSON.stringify(itemPage('Alpha', 'b1', [it(1)], cursor, { planned: 1 }))
  }
  assert.equal(await code(() => readBoard(mk('--evil x'))), 'bad_output')
  assert.equal(await code(() => readBoard(mk('1:1'))), 'bad_output')
})

test('stops at the page cap and says so', async () => {
  let n = 0
  const run = async (args: string[]) => {
    if (args.join(' ') === 'bot list --json') return JSON.stringify({ ok: true, result: { bots: [{ id: 'b1', name: 'Alpha' }] } })
    if (args[0] === 'account') return JSON.stringify(accounts)
    if (args.includes('--status')) return JSON.stringify(itemPage('Alpha', 'b1', [], undefined, { planned: 999 }))
    n += 1
    return JSON.stringify(itemPage('Alpha', 'b1', [it(n)], `${n}:${n}`, { planned: 999 }))
  }
  const out = await readBoard(run)
  assert.equal(out.truncated, true)
  assert.equal(out.items.length, 10)
  assert.equal(out.countsMatch, null)
})

test('an unsafe bot name is never passed as an argument', async () => {
  const { run, calls } = fake({ 'bot list --json': { ok: true, result: { bots: [{ id: 'b1', name: '--evil' }, { id: 'b2', name: 'Beta' }] } } })
  const out = await readBoard(run)
  assert.equal(out.skippedBots, 1)
  assert.ok(calls.every((a) => !a.includes('--evil')))
})

test('worker and account failures only leave their values out', async () => {
  const boom = Object.assign(new Error('x'), { code: 'cli_failed' })
  const { run } = fake({ 'orchestration worker-show --dispatch ctx_1 --json': boom, 'account list --json': boom })
  const out = await readBoard(run)
  assert.equal(out.items[0].workers[0].model, null)
  assert.equal(out.items[0].workers[0].workspace, null)
  assert.equal(out.items[1].workers[0].model, 'model-a')
  assert.equal(out.usageKnown, false)
  assert.deepEqual(out.usage, [])
  assert.equal(out.workersRead, 1)
  assert.equal(out.workersTotal, 2)
})

test('item list failures keep their code; non-JSON becomes bad_output', async () => {
  const boom = Object.assign(new Error('x'), { code: 'cli_missing' })
  assert.equal(await code(() => readBoard(fake({ 'bot list --json': boom }).run)), 'cli_missing')
  assert.equal(await code(() => readBoard(fake({ 'bot list --json': 'not json' }).run)), 'bad_output')
  assert.equal(await code(() => readBoard(fake({ 'bot item list --bot Beta --limit 100 --json': 'not json' }).run)), 'bad_output')
})

test('a workspace given only as an internal id falls back to the bot work list name', async () => {
  const idOnly = { ok: true, result: { dispatchId: 'ctx_1', settings: { configured: { model: 'model-a' } }, workspace: 'a1b2c3:d4e5-f6' } }
  const work = { ok: true, result: { items: [{ dispatchId: 'ctx_1', workspace: 'ws-named' }, { dispatchId: 'ctx_9', workspace: 'not-listed' }], workspaces: [{ id: 'w1', name: 'ws-named' }] } }
  const { run, calls } = fake({ 'orchestration worker-show --dispatch ctx_1 --json': idOnly, 'bot work list --bot Alpha --json': work })
  const out = await readBoard(run)
  assert.equal(out.items[0].workers[0].workspace, 'ws-named')
  assert.equal(out.items[1].workers[0].workspace, 'ws-ctx_2')
  // The work list is read only for a bot that still lacks a workspace.
  assert.deepEqual(calls.filter((a) => a[1] === 'work').map((a) => a[4]), ['Alpha'])
})

test('a failed finished read leaves Done and Archive unavailable without failing the board', async () => {
  const boom = Object.assign(new Error('x'), { code: 'cli_failed' })
  const out = await readBoard(fake({ 'bot item list --bot Beta --status done,canceled --limit 100 --json': boom }).run)
  assert.equal(out.items.length, 3)
  assert.equal(out.finishedKnown, false)
  assert.deepEqual(out.finished, [])
})

test('finished items page through nextCursor and stop at the page cap', async () => {
  let n = 0
  const run = async (args: string[]) => {
    if (args.join(' ') === 'bot list --json') return JSON.stringify({ ok: true, result: { bots: [{ id: 'b1', name: 'Alpha' }] } })
    if (args[0] === 'account') return JSON.stringify(accounts)
    if (!args.includes('--status')) return JSON.stringify(itemPage('Alpha', 'b1', [], undefined, { planned: 0 }))
    n += 1
    return JSON.stringify(itemPage('Alpha', 'b1', [closed(n, 'done', n)], `${n}:${n}`, { done: 999 }))
  }
  const out = await readBoard(run)
  assert.equal(n, 10)
  assert.equal(out.finishedTruncated, true)
  assert.equal(out.finished.length, 10)
})

// Orca gives `bot item show` 50 events at a time, oldest first, with a cursor to the rest.
const longEvents = Array.from({ length: 113 }, (_, i) => ({ id: `e${i + 1}`, kind: 'commented', at: 1000 + i, actor: { kind: 'user' }, data: { text: `note ${i + 1}` } }))
longEvents[9].data = { text: 'old ask', ask: true }
longEvents[9].actor = { kind: 'bot', botId: 'b1', chatId: '00000000-0000-0000-0000-000000000001' } as any
longEvents[111].data = { text: 'new ask', ask: true, images: [{ name: 'late.png' }] } as any
longEvents[111].actor = { kind: 'bot', botId: 'b1', chatId: '00000000-0000-0000-0000-000000000002' } as any
const longItem = { uid: 'u1', number: 1, title: 'Long', status: 'needs_you', chat: { id: 'chat-home' }, question: { text: 'Synthetic?' }, links: [] }
const longPage = (from: number) => ({ ok: true, result: { item: longItem, events: longEvents.slice(from, from + 50), ...(from + 50 < longEvents.length ? { nextCursor: `e${from + 50}` } : {}) } })
const longPages = { 'bot item show u1 --json': longPage(0), 'bot item show u1 --json --after e50': longPage(50), 'bot item show u1 --json --after e100': longPage(100) }

test('a long item shows its newest events, read to the end of the history', async () => {
  const asked: any = {}
  const detail = await readItem('u1', fake(longPages).run, new Map(), asked)
  assert.equal(detail.events[0].text, 'note 113')
  assert.equal(detail.eventsTotal, 113)
  assert.deepEqual(detail.attached, ['late.png'])
  assert.equal(asked.chat, '00000000-0000-0000-0000-000000000002')
})

test('a history that cannot be read to its end fails rather than showing an older one', async () => {
  await assert.rejects(() => readItem('u1', fake({ ...longPages, 'bot item show u1 --json --after e100': new Error('boom') }).run))
})
