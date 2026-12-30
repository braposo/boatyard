import { strict } from './teststand.ts'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createActivate } from '../worker.mjs'
import { botPageView } from './botpage.js'
import { chatSummary, median, runSummary, statusTimes } from './botstats.mjs'
import { readBotStats, readStatusTimes } from './read.mjs'

// Synthetic data only.
class N {
  tag: string; className = ''; children: N[] = []; attrs: Record<string, string> = {}; handlers: Record<string, Function[]> = {}
  hidden = false; id = ''; title = ''; type = ''; value = ''; disabled = false; _text = ''
  classList = { add() {}, remove() {} }
  style = { setProperty() {} }; dataset: Record<string, string> = {}
  constructor(tag: string) { this.tag = tag }
  get textContent(): string { return this.hidden ? '' : this._text + this.children.map((c) => c.textContent).filter(Boolean).join(' ') }
  set textContent(v: string) { this._text = v; this.children = [] }
  append(...n: N[]) { this.children.push(...n) }
  replaceChildren(...n: N[]) { this.children = n; this._text = '' }
  setAttribute(k: string, v: string) { this.attrs[k] = v }
  addEventListener(t: string, f: Function) { (this.handlers[t] ??= []).push(f) }
  fire(t: string) { for (const f of this.handlers[t] ?? []) f({ preventDefault() {} }) }
  find(p: (n: N) => boolean): N | null { if (p(this)) return this; for (const c of this.children) { const r = c.find(p); if (r) return r } return null }
  all(p: (n: N) => boolean): N[] { return [...(p(this) ? [this] : []), ...this.children.flatMap((c) => c.all(p))] }
}
;(globalThis as any).document = { createElement: (t: string) => new N(t) }
const settle = () => new Promise((r) => setTimeout(r, 30))
const NOW = 1800000000000
const H = 3600000
const ok = (result: any) => JSON.stringify({ ok: true, result })
const made = (at: number) => ({ kind: 'made', at, data: { status: 'planned' } })
const moved = (at: number, from: string, to: string) => ({ kind: 'status', at, data: { from, to } })

test('time in a status adds every stay, counts open items up to now and stops at closing', () => {
  const events = [made(0), moved(1 * H, 'planned', 'in_progress'), moved(3 * H, 'in_progress', 'waiting'), moved(4 * H, 'waiting', 'in_progress')]
  assert.deepEqual(statusTimes({ createdAt: 0, status: 'in_progress' }, events, 5 * H), { in_progress: 3 * H, waiting: 1 * H })
  assert.deepEqual(statusTimes({ createdAt: 0, closedAt: 6 * H }, [...events, moved(6 * H, 'in_progress', 'done')], 99 * H), { in_progress: 4 * H, waiting: 1 * H })
  assert.deepEqual(statusTimes({ createdAt: 0, status: 'planned' }, [made(0)], 5 * H), {})
  assert.equal(median([3, 1, 2]), 2)
  assert.equal(median([1, 3]), 2)
  assert.equal(median([]), null)
})

test('run sums say how many runs carried a value, and no value stays null', () => {
  const s = runSummary('Nightly', [
    { status: 'completed', createdAt: 20, usage: { totalTokens: 100, estimatedCostUsd: 0.5 } },
    { status: 'completed', createdAt: 10, usage: { totalTokens: 50, estimatedCostUsd: null } },
    { status: 'dispatch_failed', createdAt: 30, usage: null },
    { status: 'skipped_missed', createdAt: 40 }
  ])
  assert.deepEqual(s, { name: 'Nightly', runs: 4, finished: 2, failed: 1, skipped: 1, tokens: 150, tokenRuns: 2, cost: 0.5, costRuns: 1, since: 10 })
  assert.equal(runSummary('x', [{ status: 'completed' }]).tokens, null)
  assert.deepEqual(chatSummary({ ok: true, result: { chats: [{ lastActivityAt: 5, lastSaid: 'SECRET' }, { lastActivityAt: 9 }] } }), { count: 2, lastAt: 9 })
  assert.equal(chatSummary({ ok: false }), null)
})

test('bot stats keep only that bot\'s automations and no message or prompt text', async () => {
  const run = async (args: string[]) => {
    if (args[1] === 'chats') return ok({ chats: [{ lastActivityAt: 5, title: 'SECRET', lastAsked: 'SECRET' }] })
    if (args[1] === 'list') return ok({ automations: [{ id: 'a1', name: 'Mine', prompt: 'SECRET', bot: { botId: 'b1' } }, { id: 'a2', name: 'Other', bot: { botId: 'b2' } }] })
    assert.deepEqual(args, ['automations', 'runs', '--id', 'a1', '--json'])
    return ok({ runs: [{ status: 'completed', outputSnapshot: 'SECRET' }] })
  }
  const r = await readBotStats({ id: 'b1', name: 'Alpha' }, run)
  assert.deepEqual(r.automations.map((a: any) => a.name), ['Mine'])
  assert.equal(r.chats.count, 1)
  assert.ok(!JSON.stringify(r).includes('SECRET'))
  const failed = await readBotStats({ id: 'b1', name: 'Alpha' }, async () => { throw new Error('no') })
  assert.deepEqual(failed, { chats: null, automations: null })
})

test('item histories are read to the end, and an unreadable one is left out and counted', async () => {
  const calls: string[][] = []
  const run = async (args: string[]) => {
    calls.push(args)
    const uid = args[3]
    if (uid === 'bad') throw new Error('no')
    if (args.includes('--after')) return ok({ item: { uid }, events: [moved(3 * H, 'in_progress', 'done')] })
    return ok({ item: { uid }, events: [made(0), moved(1 * H, 'planned', 'in_progress')], nextCursor: 'e2' })
  }
  const r = await readStatusTimes([{ id: 'u1', createdAt: 0, closedAt: 3 * H }, { id: 'bad', createdAt: 0 }], run, 9 * H)
  assert.deepEqual(r.rows, [{ status: 'in_progress', items: 1, median: 2 * H }])
  assert.equal(r.read, 1)
  assert.equal(r.asked, 2)
  assert.ok(calls.some((a) => a.join(' ') === 'bot item show u1 --json --after e2'))
})

const data = {
  fetchedAt: NOW, finishedKnown: true,
  items: [{ id: 'u1', number: 1, bot: 'Alpha', title: 'Open one', status: 'in_progress', createdAt: NOW - 5 * H }],
  finished: [
    { id: 'f1', number: 2, bot: 'Alpha', title: 'Shipped one', outcome: 'Done', createdAt: NOW - 10 * H, closedAt: NOW - 4 * H, proof: false },
    { id: 'f2', number: 3, bot: 'Other', title: 'Not mine', outcome: 'Done', createdAt: NOW - H, closedAt: NOW }
  ]
}
const view = (request: any, tab = 'work', onOpen = (_: any) => {}) => botPageView({ page: { bot: 'Alpha', tab, filter: 'open', cache: {} }, data, request: strict(request), onOpen }) as any as N
const button = (root: N, label: string) => root.find((n) => n.tag === 'button' && n.textContent.trim().startsWith(label))!

test('Work hides finished items until you ask for them', () => {
  let opened: any = null
  const root = view(async () => ({}), 'work', (i) => (opened = i))
  assert.ok(root.textContent.includes('Open one') && !root.textContent.includes('Shipped one'))
  button(root, 'Finished').fire('click')
  assert.ok(root.textContent.includes('Shipped one') && !root.textContent.includes('Open one') && !root.textContent.includes('Not mine'))
  root.find((n) => n.attrs['aria-label'] === 'Open item 2: Shipped one')!.fire('click')
  assert.equal(opened.id, 'f1')
  button(root, 'Waiting').fire('click')
  assert.ok(root.textContent.includes('No items with this status.'))
})

test('Stats shows what Orca gave and says when it gave nothing', async () => {
  const root = view(async (name: string) => (name === 'bot.times' ? { ok: true, rows: [{ status: 'waiting', items: 1, median: 2 * H }], read: 2, asked: 2, total: 2, since: NOW - 10 * H } : { ok: true, chats: { count: 3, lastAt: null }, automations: [] }), 'stats')
  await settle()
  const text = root.textContent
  assert.ok(text.includes('6h') && text.includes('median of 1, calendar time'))
  assert.ok(text.includes('2h') && text.includes('No automations run for this bot.'))
  const down = view(async () => ({ ok: false }), 'stats')
  await settle()
  assert.ok(down.textContent.includes('Automations could not be read.') && down.textContent.includes('Item histories could not be read.') && down.textContent.includes('Not read'))
})

test('the default model changes only through a plan and a confirm, with listed choices', async () => {
  const calls: string[][] = []
  const run = async (args: string[]) => {
    calls.push(args)
    if (args[1] === 'list' && args[0] === 'bot') return ok({ bots: [{ id: 'b1', name: 'Alpha', agent: 'claude' }] })
    if (args[0] === 'agent') return ok([{ agent: 'claude', models: [{ id: 'claude-sonnet-5-6', efforts: [{ value: 'low' }] }] }])
    if (args[1] === 'set') return ok({ bot: { agent: 'claude', launch: { model: 'claude-sonnet-5-6', options: { effort: 'low' } } } })
    return ok({})
  }
  const home = mkdtempSync(join(tmpdir(), 'bt-page-'))
  try {
    const host = mockHost()
    const worker = await mountWorker({ default: createActivate({ home, run, read: async () => ({ items: [], finished: [], usage: [] }), agents: async () => ({ agentsByWorkspace: new Map(), workspaces: [] }), timers: { setTimer: () => 0, clearTimer() {} } }) }, { host })
    const ask = (name: string, input: any) => worker.request(name, input) as Promise<any>
    assert.deepEqual((await ask('bot.setup', { bot: 'Alpha' })).agents, [{ agent: 'claude', models: [{ id: 'claude-sonnet-5-6', efforts: ['low'] }] }])
    assert.equal((await ask('bot.setup', { bot: 'Nobody' })).ok, false)
    const base = { kind: 'bot.default', bot: 'Alpha', agent: 'claude' }
    assert.equal((await ask('action.plan', { ...base, model: 'made-up' })).ok, false)
    assert.equal((await ask('action.plan', { ...base, effort: 'max' })).ok, false)
    assert.equal((await ask('action.plan', base)).ok, false)
    const plan = await ask('action.plan', { ...base, model: 'claude-sonnet-5-6', effort: 'low' })
    assert.equal(plan.ok, true)
    assert.ok(!calls.some((a) => a[1] === 'set'), 'planning writes nothing')
    const done = await ask('action.apply', { token: plan.token })
    assert.equal(done.message, 'Saved. Orca now has claude, claude-sonnet-5-6, low effort.')
    assert.deepEqual(calls.filter((a) => a[1] === 'set'), [['bot', 'set', '--bot', 'Alpha', '--model', 'claude-sonnet-5-6', '--effort', 'low', '--json']])
    await worker.deactivate()
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})
