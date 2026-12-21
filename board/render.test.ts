import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { createActivate } from '../worker.mjs'
import { readBoard } from './read.mjs'
import { mount } from './render.js'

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
const accounts = { ok: true, result: { rateLimits: { claude: { status: 'ok', session: { usedPercent: 36, windowMinutes: 300, resetsAt: 1797858000000 }, weekly: { usedPercent: 51, windowMinutes: 10080, resetsAt: 1798005600000 } } } } }
const cli = async (args: string[]) => {
  const k = args.join(' ')
  if (k === 'bot list --json') return JSON.stringify(bots)
  if (k === 'account list --json') return JSON.stringify(accounts)
  if (k.startsWith('orchestration worker-show')) return JSON.stringify({ ok: true, result: { dispatchId: args[3], settings: { configured: { model: 'model-a' } }, workspace: '/a/b/ws-one' } })
  if (k.includes('--bot Alpha')) return JSON.stringify({ ok: true, result: { botId: 'b1', botName: 'Alpha', items: [item(1, 'in_progress', [link('ctx_1', 'claude')]), item(2, 'needs_you', [], { text: 'q?' })], counts: { in_progress: 1, needs_you: 1, done: 4 } } })
  return JSON.stringify({ ok: true, result: { botId: 'b2', botName: 'Beta', items: [item(3, 'planned', []), item(4, 'waiting', [link('ctx_4', 'codex')])], counts: { planned: 1, waiting: 1 } } })
}

test('the real worker answer renders every card, with bot, model, workspace and quota', async () => {
  const worker = await mountWorker({ default: createActivate({ read: () => readBoard(cli) }) }, { host: mockHost({}) })
  const root = new Node_('div')
  mount(root as any, () => worker.request('board.read'))
  await settle()
  const text = root.textContent
  assert.ok(!text.includes('Reading the open items'))
  for (const t of ['Synthetic title 1', 'Synthetic title 2', 'Synthetic title 3', 'Synthetic title 4', 'Alpha', 'Beta', 'model-a', 'ws-one', 'session 36%', 'Action', '4 open · 2 bots']) assert.ok(text.includes(t), t)
  assert.equal(root.find((n) => n.className.includes('card'))?.tag, 'article')
  assert.equal(refreshOf(root).disabled, false)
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
  const broken = { ok: true, items: [{ id: 'x', number: 1, status: 'planned', statusLabel: 'Planned', title: 't', workers: null }], bots: 1, quota: {}, fetchedAt: 1 }
  mount(b as any, async () => broken)
  await settle()
  assert.ok(b.textContent.includes('could not be shown'))
  assert.equal(refreshOf(b).disabled, false)
})
