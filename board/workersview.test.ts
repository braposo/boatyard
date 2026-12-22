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
const stats = (over: object = {}) => ({ attention: { total: 1, blocked: 1, waiting: 0 }, working: { count: 1, running: 2, terminals: 2 }, finished: { total: 2, open: 1, settled: 1 }, failed: { count: 1 }, agents: [['claude', 2]], models: [['model-a', 1]], modelsUnreported: 1, workspaces: 2, prs: 1, ...over })
const fin = (over: object = {}) => ({ key: 'f1', name: 'Done thing', bot: 'Alpha', agent: 'codex', model: null, workspace: 'ws-f', state: 'done', since: 1000, outcome: 'completed', terminalOpen: true, settled: false, pr: { number: 142, url: 'https://github.com/example/repo/pull/142' }, canRead: true, canFocus: true, ...over })
const list = (running: any[], finished: any[] = []) => ({ ok: true, fetchedAt: 1000 + 125 * 60000, running, finished, stats: stats(), truncated: false, skipped: 0, finishedHidden: 0, ledger: { bots: true, supervised: true } })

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
  for (const part of ['Parser fix', 'Alpha', 'claude model-a', 'feature-a', 'Working 2h 5m', 'Waiting', 'Running workers']) assert.ok(text.includes(part), part)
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

test('stats show the four tiles and one quiet breakdown, from reported numbers only', async () => {
  const v = createWorkersView({ request: async () => list([row({ state: 'blocked', stateLabel: 'Blocked' })], [fin()]) })
  await v.load()
  const t = v.node.textContent
  for (const part of ['Needs attention', '1 blocked · 0 waiting', 'Working', '2 of 2 with a terminal', 'Finished', '1 open · 1 settled', 'Failed', 'in recent bot work', 'Agents', 'claude 2', 'Models', 'model-a 1', '1 not reported', '2 workspaces', '1 PR']) assert.ok(t.includes(part), part)
  assert.equal(v.node.all((n) => n.className.includes('wk-tile-alert')).length, 1, 'highlighted only when something needs attention')
  assert.ok(!/token|cost|\$/i.test(t))
  const quiet = createWorkersView({ request: async () => ({ ...list([row()]), stats: stats({ attention: { total: 0, blocked: 0, waiting: 0 }, models: [], modelsUnreported: 2 }) }) })
  await quiet.load()
  assert.equal(quiet.node.all((n) => n.className.includes('wk-tile-alert')).length, 0)
  assert.ok(!quiet.node.textContent.includes('Models'), 'no models are listed when Orca reported none')
})

test('an urgent row gets the primary Focus button; a working row does not', async () => {
  const v = createWorkersView({ request: async () => list([row({ key: 'u', state: 'blocked', stateLabel: 'Blocked' }), row({ key: 'k2' })]) })
  await v.load()
  const focus = button(v.node, 'Focus')
  assert.equal(focus.filter((b) => b.className.includes('btn-primary')).length, 1)
  assert.equal(v.node.all((n) => n.className.includes('wk-urgent')).length, 1)
})

test('finished workers: PR chip opens a GitHub link on a click, output only while the terminal is open, else Terminal closed', async () => {
  const opened: string[] = []
  const closed = fin({ key: null, name: 'Gone', terminalOpen: false, settled: true, canRead: false, canFocus: false, pr: null, since: null })
  const v = createWorkersView({ request: async () => list([], [fin(), closed, fin({ key: null, name: 'Bad', outcome: 'failed', terminalOpen: false, canRead: false, canFocus: false, pr: { number: 9, url: 'https://evil.example/pull/9' } })]), openExternal: async (u: string) => (opened.push(u), { opened: true }) })
  await v.load()
  const t = v.node.textContent
  assert.ok(t.includes('Finished workers') && t.includes('Done · terminal open') && t.includes('Failed') && t.includes('Terminal closed'))
  assert.equal(button(v.node, 'Show output').length, 1)
  assert.deepEqual(opened, [])
  v.node.all((n) => n.tag === 'button' && n.className === 'chip')[0].click()
  v.node.all((n) => n.tag === 'button' && n.className === 'chip')[1].click()
  await settle()
  assert.deepEqual(opened, ['https://github.com/example/repo/pull/142'], 'a link that is not a GitHub pull request is never opened')
})

test('output opens inside its own row with Refresh output and Hide output', async () => {
  const v = createWorkersView({ request: async (n: string) => (n === 'workers.read' ? list([row()]) : { ok: true, lines: ['a'] }) })
  await v.load()
  button(v.node, 'Show output')[0].click()
  await settle()
  const article = v.node.all((n) => n.tag === 'article')[0]
  assert.ok(article.all((n) => n.tag === 'pre').length === 1, 'the preview sits in the row, not in a grid cell')
  assert.equal(article.all((n) => n.tag === 'button' && n.textContent === 'Refresh output').length, 1)
})
