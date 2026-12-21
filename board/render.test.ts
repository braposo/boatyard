import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { createActivate } from '../worker.mjs'
import { readBoard } from './read.mjs'
import { DONE_DAYS, mount } from './render.js'

// A minimal DOM, just enough for render.js. Synthetic data only.
class Node_ {
  tag: string; className = ''; children: Node_[] = []; attrs: Record<string, string> = {}; handlers: Record<string, Function[]> = {}
  hidden = false; disabled = false; id = ''; title = ''; type = ''; tabIndex = 0; dataset: Record<string, string> = {}; style = { setProperty() {} }
  _text = ''
  constructor(tag: string) { this.tag = tag }
  get classList() { return { add: (c: string) => { this.className += ` ${c}` } } }
  get textContent(): string { return this.hidden ? '' : this._text + this.children.map((c) => c.textContent).join(' ') }
  set textContent(v: string) { this._text = v; this.children = [] }
  get lastChild() { return this.children[this.children.length - 1] }
  append(...n: Node_[]) { this.children.push(...n) }
  replaceChildren(...n: Node_[]) { this.children = n; this._text = '' }
  setAttribute(k: string, v: string) { this.attrs[k] = v }
  addEventListener(t: string, f: Function) { (this.handlers[t] ??= []).push(f) }
  focus() {}
  click() { for (const f of this.handlers.click ?? []) f() }
  find(pred: (n: Node_) => boolean): Node_ | null { if (pred(this)) return this; for (const c of this.children) { const r = c.find(pred); if (r) return r } return null }
}
;(globalThis as any).document = { createElement: (t: string) => new Node_(t) }
const settle = () => new Promise((r) => setTimeout(r, 150))
const refreshOf = (root: Node_) => root.find((n) => n.tag === 'button' && n.className.includes('refresh') && n.textContent === 'Refresh')!

// The exact CLI envelopes the plugin reads, with invented values.
const bots = { ok: true, result: { bots: [{ id: 'b1', name: 'Alpha' }, { id: 'b2', name: 'Beta' }], unreachable: [] } }
const link = (ref: string, agent: string) => ({ kind: 'dispatch', ref, state: 'working', agent, host: null, pr: null, latest: null })
const item = (n: number, status: string, links: any[], question: any = null) => ({ uid: `u${n}`, number: n, title: `Synthetic title ${n}`, status, chat: { id: 'c', kind: 'home' }, question, wait: null, madeBy: null, links })
const win = (p: number, at: number) => ({ usedPercent: p, windowMinutes: 300, resetsAt: at, resetDescription: '13:00' })
const accounts = { ok: true, result: { rateLimits: {
  claude: { provider: 'claude', status: 'ok', session: win(36, 1797858000000), weekly: win(51, 1798005600000), extraUsage: { spent: 0 } },
  codex: { provider: 'codex', status: 'ok', session: win(100, 1797863762000), weekly: win(72, 1798325860000) },
  gemini: { provider: 'gemini', session: null, weekly: null, status: 'unavailable' }
} } }
const DAY = 86400000
const ago = (days: number) => Date.now() - days * DAY
const closed = (n: number, status: string, closedAt: number) => ({ uid: `u${n}`, number: n, title: `Synthetic title ${n}`, status, closedAt, chat: { id: 'c', kind: 'home' }, links: [] })
const cli = async (args: string[]) => {
  const k = args.join(' ')
  if (k === 'bot list --json') return JSON.stringify(bots)
  if (k === 'account list --json') return JSON.stringify(accounts)
  if (k.startsWith('orchestration worker-show')) return JSON.stringify({ ok: true, result: { dispatchId: args[3], settings: { configured: { model: 'model-a' } }, workspace: '/a/b/ws-one' } })
  const alpha = k.includes('--bot Alpha')
  if (k.includes('--status done,canceled')) {
    return JSON.stringify(alpha
      ? { ok: true, result: { botId: 'b1', botName: 'Alpha', items: [closed(5, 'done', ago(1)), closed(6, 'canceled', ago(2)), closed(7, 'done', ago(DONE_DAYS + 2))], counts: { in_progress: 1, needs_you: 1, done: 2, canceled: 1 } } }
      : { ok: true, result: { botId: 'b2', botName: 'Beta', items: [closed(8, 'done', ago(DONE_DAYS + 30))], counts: { planned: 1, waiting: 1, done: 1 } } })
  }
  if (alpha) return JSON.stringify({ ok: true, result: { botId: 'b1', botName: 'Alpha', items: [item(1, 'in_progress', [link('ctx_1', 'claude')]), item(2, 'needs_you', [], { text: 'q?' })], counts: { in_progress: 1, needs_you: 1, done: 2, canceled: 1 } } })
  return JSON.stringify({ ok: true, result: { botId: 'b2', botName: 'Beta', items: [item(3, 'planned', []), item(4, 'waiting', [link('ctx_4', 'codex')])], counts: { planned: 1, waiting: 1, done: 1 } } })
}
const switchOf = (root: Node_, label: string) => root.find((n) => n.tag === 'button' && n.className.includes('view') && n.textContent === label)!

test('the real worker answer renders all five lanes, the archive and usage, with no unknowns', async () => {
  const worker = await mountWorker({ default: createActivate({ read: () => readBoard(cli) }) }, { host: mockHost({}) })
  const root = new Node_('div')
  mount(root as any, () => worker.request('board.read'))
  await settle()
  const text = root.textContent
  assert.ok(!text.includes('Reading the open items'))
  for (const t of ['Planned', 'In progress', 'Waiting', 'Needs you', 'Done', 'Synthetic title 1', 'Synthetic title 2', 'Synthetic title 3', 'Synthetic title 4', 'Alpha', 'Beta', 'model-a', 'ws-one', 'Action', '4 open · 2 bots']) assert.ok(text.includes(t), t)
  // Done lane: recent items for every bot, cancelled marked; older ones are not on the board.
  const lane = root.find((n) => n.id === 'lane-done')!.textContent
  assert.ok(lane.includes('Synthetic title 5') && lane.includes('Synthetic title 6') && lane.includes('Cancelled'))
  assert.ok(!text.includes('Synthetic title 7') && !text.includes('Synthetic title 8'))
  assert.equal(root.find((n) => n.id === 'tab-done')?.textContent.includes('2'), true)
  // Usage: one row per provider Orca reports, tied to no item.
  const usage = root.find((n) => n.className === 'usage')!.textContent
  assert.ok(usage.includes('claude') && usage.includes('Session 36% used') && usage.includes('Weekly 51% used') && usage.includes('codex') && usage.includes('Session 100% used'))
  assert.ok(!usage.includes('gemini'))
  // Nothing Orca does not provide is shown.
  for (const t of ['unknown', 'Unknown', 'Tokens', 'Cost', 'Quota', 'No linked workers', 'Type']) assert.ok(!text.includes(t), t)
  assert.equal(root.find((n) => n.className.includes('card'))?.tag, 'article')
  assert.equal(refreshOf(root).disabled, false)
  await worker.deactivate()
})

test('Archive lists finished items older than the cutoff, newest first, with outcome and date', async () => {
  const worker = await mountWorker({ default: createActivate({ read: () => readBoard(cli) }) }, { host: mockHost({}) })
  const root = new Node_('div')
  mount(root as any, () => worker.request('board.read'))
  await settle()
  switchOf(root, 'Archive').click()
  const rows = root.find((n) => n.className === 'archive')!
  const list = rows.find((n) => n.className === 'archive-list')!.children
  assert.deepEqual(list.map((r) => r.children[0].textContent), ['#7', '#8'])
  assert.ok(list[0].textContent.includes('Synthetic title 7') && list[0].textContent.includes('Alpha') && list[0].textContent.includes('Done'))
  assert.ok(rows.textContent.includes('2'))
  assert.ok(!root.textContent.includes('Synthetic title 5'))
  assert.ok(root.find((n) => n.className === 'usage')!.textContent.includes('claude'))
  switchOf(root, 'Board').click()
  assert.ok(root.find((n) => n.id === 'lane-done')!.textContent.includes('Synthetic title 5'))
  await worker.deactivate()
})

test('a request that never answers ends in an error with Refresh usable', async () => {
  const root = new Node_('div')
  mount(root as any, () => new Promise(() => {}), { timeoutMs: 20 })
  await new Promise((r) => setTimeout(r, 60))
  assert.ok(root.textContent.includes('took too long'))
  assert.ok(!root.textContent.includes('Reading the open items'))
  assert.equal(refreshOf(root).disabled, false)
})

test('a rejected request and an answer that breaks rendering both end in an error', async () => {
  const a = new Node_('div')
  mount(a as any, async () => { throw new Error('boom') })
  await settle()
  assert.ok(a.textContent.includes('could not reach'))
  const b = new Node_('div')
  const broken = { ok: true, items: [{ id: 'x', number: 1, status: 'planned', statusLabel: 'Planned', title: 't', workers: null }], bots: 1, usage: [], finished: [], hidden: 0, fetchedAt: 1 }
  mount(b as any, async () => broken)
  await settle()
  assert.ok(b.textContent.includes('could not be shown'))
  assert.equal(refreshOf(b).disabled, false)
})
