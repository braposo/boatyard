import { assert, test } from 'orca/testing'
import { age, createWorkersView } from './workersview.js'

// A minimal DOM, just enough for workersview.js. Synthetic data only.
class N {
  tag: string; className = ''; children: N[] = []; attrs: Record<string, string> = {}; handlers: Record<string, Function[]> = {}
  hidden = false; disabled = false; type = ''; tabIndex = 0; dataset: Record<string, string> = {}; style = { setProperty() {} }; title = ''; _text = ''
  constructor(tag: string) { this.tag = tag }
  get textContent(): string { return this._text + this.children.map((c) => c.textContent).join(' ') }
  set textContent(v: string) { this._text = v; this.children = [] }
  append(...n: N[]) { this.children.push(...n) }
  replaceChildren(...n: N[]) { this.children = n; this._text = '' }
  setAttribute(k: string, v: string) { this.attrs[k] = v }
  addEventListener(t: string, f: Function) { (this.handlers[t] ??= []).push(f) }
  focus() {}
  contains() { return false }
  querySelectorAll() { return this.all((n) => n.tag === 'button') }
  click() { for (const f of this.handlers.click ?? []) f() }
  all(pred: (n: N) => boolean): N[] { return [...(pred(this) ? [this] : []), ...this.children.flatMap((c) => c.all(pred))] }
}
;(globalThis as any).document = { createElement: (t: string) => new N(t) }
const settle = () => new Promise((r) => setTimeout(r, 30))
const button = (root: N, label: string) => root.all((n) => n.tag === 'button' && n.textContent === label)

const row = (over: object = {}) => ({ key: 'k1', name: 'Parser fix', bot: 'Alpha', agent: 'claude', model: 'model-a', workspace: 'feature-a', state: 'working', stateLabel: 'Working', since: 1000, canRead: true, canFocus: true, ...over })
const list = (workers: any[]) => ({ ok: true, fetchedAt: 1000 + 125 * 60000, workers, finished: 2, truncated: false, skipped: 0 })

test('age is plain and compact', () => {
  assert.equal(age(0, 30000), 'under 1m')
  assert.equal(age(0, 5 * 60000), '5m')
  assert.equal(age(0, 125 * 60000), '2h 5m')
  assert.equal(age(0, (26 * 60) * 60000), '1d 2h')
})

test('lists each agent with name, bot, agent, model, workspace, status and time; no output until asked', async () => {
  const calls: string[] = []
  const v = createWorkersView({ request: async (name: string) => { calls.push(name); return list([row(), row({ key: 'k2', name: 'Review', bot: null, model: null, state: 'waiting', stateLabel: 'Waiting' })]) } })
  await v.load()
  const text = v.node.textContent
  for (const part of ['Parser fix', 'Alpha', 'claude model-a', 'feature-a', 'Working for 2h 5m', 'Waiting', '2 running agents', '2 finished agents are not shown']) assert.ok(text.includes(part), part)
  assert.deepEqual(calls, ['workers.read'])
  assert.equal(button(v.node, 'Show output').length, 2)
  assert.equal(button(v.node, 'Focus').length, 2)
})

test('Show output reads once on click and shows the lines; Focus asks Orca; nothing else is called', async () => {
  const calls: any[] = []
  const v = createWorkersView({ request: async (name: string, input: any) => { calls.push([name, input]); return name === 'workers.read' ? list([row()]) : name === 'workers.output' ? { ok: true, lines: ['hello', 'world'] } : { ok: true } } })
  await v.load()
  button(v.node, 'Show output')[0].click()
  await settle()
  assert.deepEqual(calls.at(-1), ['workers.output', { key: 'k1' }])
  const pre = v.node.all((n) => n.tag === 'pre')[0]
  assert.equal(pre.textContent, 'hello\nworld')
  assert.ok(button(v.node, 'Refresh output').length === 1 && button(v.node, 'Hide output').length === 1)
  button(v.node, 'Focus')[0].click()
  await settle()
  assert.deepEqual(calls.at(-1), ['workers.focus', { key: 'k1' }])
  button(v.node, 'Hide output')[0].click()
  assert.equal(v.node.all((n) => n.tag === 'pre').length, 0)
  assert.deepEqual([...new Set(calls.map((c) => c[0]))].sort(), ['workers.focus', 'workers.output', 'workers.read'])
})

test('open output survives a refresh while the agent is listed and goes when it is not', async () => {
  let rows = [row()]
  const v = createWorkersView({ request: async (name: string) => (name === 'workers.read' ? list(rows) : { ok: true, lines: ['kept'] }) })
  await v.load()
  button(v.node, 'Show output')[0].click()
  await settle()
  await v.load()
  assert.equal(v.node.all((n) => n.tag === 'pre')[0].textContent, 'kept')
  rows = []
  await v.load()
  assert.ok(v.node.textContent.includes('No agents are running.'))
  rows = [row()]
  await v.load()
  assert.equal(v.node.all((n) => n.tag === 'pre').length, 0)
})

test('an agent with no terminal has no buttons; errors are shown with a retry', async () => {
  const v = createWorkersView({ request: async () => list([row({ key: null, canRead: false, canFocus: false })]) })
  await v.load()
  assert.equal(button(v.node, 'Focus').length, 0)
  assert.ok(v.node.textContent.includes('no terminal'))
  const bad = createWorkersView({ request: async () => { throw new Error('x') } })
  await bad.load()
  assert.ok(bad.node.textContent.includes('could not be read'))
  assert.equal(button(bad.node, 'Try again').length, 1)
  const refused = createWorkersView({ request: async (n: string) => (n === 'workers.read' ? list([row()]) : { ok: false, message: 'Orca could not read that terminal.' }) })
  await refused.load()
  button(refused.node, 'Show output')[0].click()
  await settle()
  assert.ok(refused.node.textContent.includes('Orca could not read that terminal.'))
})
