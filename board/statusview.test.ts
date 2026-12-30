import { strict } from './teststand.ts'
import { assert, test } from 'orca/testing'
import { age, createStatusView, groupRows, usageProblems } from './statusview.js'

let focused: any = null
// A minimal DOM, just enough for statusview.js. Synthetic data only.
class N {
  tag: string; className = ''; children: N[] = []; attrs: Record<string, string> = {}; handlers: Record<string, Function[]> = {}
  hidden = false; disabled = false; id = ''; type = ''; tabIndex = 0; dataset: Record<string, string> = {}; style = { setProperty() {} }; title = ''; _text = ''
  constructor(tag: string) { this.tag = tag }
  get textContent(): string { return this._text + this.children.map((c) => c.textContent).filter(Boolean).join(' ') }
  set textContent(v: string) { this._text = v; this.children = [] }
  append(...n: N[]) { this.children.push(...n) }
  replaceChildren(...n: N[]) { this.children = n; this._text = '' }
  setAttribute(k: string, v: string) { this.attrs[k] = v }
  addEventListener(t: string, f: Function) { (this.handlers[t] ??= []).push(f) }
  focus() { focused = this }
  contains() { return false }
  querySelectorAll() { return this.all((n) => Boolean(n.dataset.act)) }
  click() { for (const f of this.handlers.click ?? []) f() }
  all(pred: (n: N) => boolean): N[] { return [...(pred(this) ? [this] : []), ...this.children.flatMap((c) => c.all(pred))] }
}
;(globalThis as any).document = { createElement: (t: string) => new N(t) }
const settle = () => new Promise((r) => setTimeout(r, 30))
const button = (root: N, label: string) => root.all((n) => n.tag === 'button' && n.textContent === label)
const cls = (root: N, name: string) => root.all((n) => n.className.split(' ').includes(name))
const press = (root: N, label: string) => button(root, label)[0].click()

const NOW = 100 * 60 * 60000
const M = 60000
const worker = (over: object = {}) => ({ key: 'k1', name: 'Parser fix', bot: 'Alpha', project: 'Ferry', agent: 'claude', model: 'model-a', state: 'working', since: NOW - 125 * M, canRead: true, canFocus: true, canStop: true, ...over })
const chat = (over: object = {}) => ({ key: 'c1', title: 'Plan the release', bot: 'Beta', project: null, agent: 'codex', state: 'working', since: NOW - 5 * M, quietSince: null, canOpenChat: true, ...over })
const fin = (over: object = {}) => ({ key: 'f1', name: 'Done thing', bot: 'Alpha', project: null, agent: 'codex', model: null, state: 'done', since: NOW - 60 * M, sinceKind: 'settled', outcome: 'completed', terminalOpen: true, canClose: true, pr: { number: 142, url: 'https://github.com/example/repo/pull/142' }, canRead: true, canFocus: true, ...over })
const list = (over: object = {}) => ({ ok: true, fetchedAt: NOW, bots: ['Alpha', 'Beta', 'Gamma'], chats: [], idle: [], running: [], finished: [], finishedHidden: 0, omittedRunning: 0, omittedFinished: 0, chatsKnown: true, truncated: false, skipped: 0, ledger: { bots: true, supervised: true }, ...over })

async function view(data: () => any, extra: (name: string, input: any) => any = () => ({ ok: true }), opts: object = {}) {
  const calls: [string, any][] = []
  const v = createStatusView({ now: () => NOW, request: strict(async (name: string, input: any) => (calls.push([name, input]), name === 'workers.read' ? data() : extra(name, input))), ...opts })
  await v.load()
  return { v, root: v.node as any as N, calls }
}

test('age is plain and compact', () => {
  assert.equal(age(0, 30000), 'under 1m')
  assert.equal(age(0, 5 * M), '5m')
  assert.equal(age(0, 125 * M), '2h 5m')
  assert.equal(age(0, 26 * 60 * M), '1d 2h')
  assert.equal(age(0, 3 * 60 * M), '3h')
  assert.equal(age(0, 24 * 60 * M), '1d')
})

test('each running chat and worker is one card; grouping switches; no output until asked', async () => {
  const { v, root, calls } = await view(() => list({ chats: [chat()], running: [worker()], idle: [{ bot: 'Gamma', project: null, provider: 'claude', count: 2 }] }))
  const columns = () => cls(root, 'st-column').map((c) => c.attrs['aria-label'])
  assert.deepEqual(columns(), ['Alpha', 'Beta', 'Gamma'], 'a group with only idle chats has a column')
  assert.ok(root.textContent.includes('1 chat, 1 worker'))
  assert.ok(!root.textContent.includes('Nothing is running'))
  assert.equal(cls(root, 'st-card').length, 2)
  assert.deepEqual(calls.map((c) => c[0]), ['workers.read'])
  press(root, 'Project')
  assert.deepEqual(columns(), ['Ferry', 'No project'])
  press(root, 'AI provider')
  assert.deepEqual(columns(), ['Claude', 'Codex'])
  assert.equal(cls(root, 'st-idle')[0].textContent, '2 idle chats', 'still counted under a group that is shown')
  assert.equal(button(root, 'AI provider')[0].attrs['aria-pressed'], 'true')
  assert.ok(v.headline()!.includes('2 running'))
})

const go = (root: N) => cls(root, 'st-go')

test('a running row goes to its workspace; Stop, Keep open and the PR sit on it, and More holds the rest', async () => {
  const pr = { number: 7, url: 'https://github.com/example/repo/pull/7' }
  const links: string[] = []
  const { root, calls } = await view(
    () => list({ running: [worker({ canOpenWorkspace: true, canKeepOpen: true, pr })] }),
    (name) => (name === 'workers.plan' ? { ok: true, token: 't', summary: 'Sum' } : { ok: true }),
    { openExternal: async (u: string) => (links.push(u), { opened: true }) }
  )
  assert.equal(go(root)[0].tag, 'button', 'a real button, so the keyboard reaches it')
  assert.equal(go(root)[0].attrs['aria-label'], 'Open the workspace of Parser fix')
  go(root)[0].click()
  await settle()
  assert.deepEqual(calls.at(-1), ['workers.openWorkspace', { key: 'k1' }])
  const asked = () => calls.filter((c) => c[0] !== 'workers.read').map((c) => c[0])
  press(root, 'PR #7 ↗')
  press(root, 'Keep open')
  press(root, 'More')
  await settle()
  assert.deepEqual(links, [pr.url])
  press(root, 'Stop')
  await settle()
  press(root, 'Keep running')
  assert.deepEqual(asked(), ['workers.openWorkspace', 'workers.keepOpen', 'workers.plan'], 'no button also opens the workspace')
  assert.equal(button(root, 'Workspace').length, 0)
  for (const label of ['Output', 'Go to terminal', 'Keep open', 'Stop', 'PR #7 ↗']) assert.equal(button(root, label).length, 1, label)
  assert.deepEqual(cls(root, 'st-pill').map((n) => n.textContent), ['Worker', 'Ferry', 'Claude model-a'])
})

test('a row offers only what applies, and More goes when it would be empty', async () => {
  const { root } = await view(() => list({ running: [worker({ canRead: false, canFocus: false, canStop: false })] }))
  assert.deepEqual(root.all((n) => n.tag === 'button' && n.attrs['aria-label']?.includes('Parser fix')), [])
  assert.equal(go(root).length, 0, 'no workspace, so the title is plain text')
  assert.equal(button(root, 'More').length, 0)
})

test('a chat row opens its chat, or its workspace when it has no chat to open', async () => {
  const { root, calls } = await view(() => list({ chats: [chat(), chat({ key: 'c2', title: 'Other', canOpenChat: false, canOpenWorkspace: true })] }))
  for (const g of go(root)) g.click()
  press(root, 'Open chat')
  await settle()
  assert.deepEqual(calls.slice(1).map((c) => [c[0], c[1].key]).sort(), [['workers.openChat', 'c1'], ['workers.openChat', 'c1'], ['workers.openWorkspace', 'c2']])
  assert.equal(button(root, 'Workspace').length, 0)
})

test('Output reads once on click; it survives a refresh and goes with its row', async () => {
  let running = [worker()]
  const { v, root, calls } = await view(() => list({ running }), (name) => (name === 'workers.output' ? { ok: true, lines: ['hello', 'world'] } : { ok: true }))
  press(root, 'More')
  press(root, 'Output')
  await settle()
  assert.deepEqual(calls.at(-1), ['workers.output', { key: 'k1' }])
  const pre = () => root.all((n) => n.tag === 'pre')
  assert.equal(pre()[0].textContent, 'hello\nworld')
  await v.load()
  assert.equal(pre()[0].textContent, 'hello\nworld')
  press(root, 'Go to terminal')
  await settle()
  assert.deepEqual(calls.at(-1), ['workers.focus', { key: 'k1' }])
  running = []
  await v.load()
  assert.ok(root.textContent.includes('Nothing is running.'))
  running = [worker()]
  await v.load()
  assert.equal(pre().length, 0)
})

test('no attention panel: waiting and quiet rows keep their warning, and the count still counts them', async () => {
  const { v, root } = await view(() =>
    list({
      chats: [chat({ state: 'waiting' })],
      running: [worker({ quietSince: NOW - 20 * M })],
      finished: [fin({ outcome: 'failed' }), fin({ key: 'f2', name: 'Long ago', outcome: 'failed', since: NOW - 30 * 60 * M })]
    })
  )
  v.setUsage({ problems: [{ key: 'u', tone: 'bad', title: 'Codex', text: 'Week used up' }] })
  v.draw()
  assert.equal(cls(root, 'st-attention').length, 0)
  assert.equal(cls(root, 'st-problem').length, 0)
  assert.ok(root.textContent.includes('Waiting for you'))
  assert.ok(root.textContent.includes('No activity for 20m'))
  assert.equal(v.attention(), 3)
  assert.equal(v.usageAttention(), 1) // usage is counted on the Usage tab
})

test('finished workers are closed by default; opened they offer Close, More and the PR link', async () => {
  const links: string[] = []
  const { root } = await view(() => list({ finished: [fin()], finishedHidden: 3 }), undefined, { openExternal: async (u: string) => (links.push(u), { opened: true }) })
  assert.equal(cls(root, 'st-row').length, 0)
  cls(root, 'st-toggle')[0].click()
  assert.equal(cls(root, 'st-row').length, 1)
  assert.ok(root.textContent.includes('3 older finished workers are not shown.'))
  assert.equal(button(root, 'Close').length, 1)
  press(root, 'More')
  press(root, 'PR #142 ↗')
  await settle()
  assert.deepEqual(links, ['https://github.com/example/repo/pull/142'])
})

test('grouped by provider, a card does not repeat the provider name', async () => {
  const { root } = await view(() => list({ running: [worker({ agent: 'codex', model: 'gpt-6.2' })] }))
  press(root, 'AI provider')
  assert.deepEqual(cls(root, 'st-pill').map((n) => n.textContent), ['Worker', 'Alpha', 'Ferry', 'gpt-6.2'])
})

test('chats of no known bot are one counted line, not counted as needing attention', async () => {
  const line = async (omittedChats: number, omittedChatsWaiting: number) => {
    const { v, root } = await view(() => list({ omittedChats, omittedChatsWaiting }))
    assert.equal(v.attention(), 0)
    return cls(root, 'st-quiet').map((n) => n.textContent).find((t) => t.includes('chat with') || t.includes('chats with'))
  }
  assert.equal(await line(0, 0), undefined)
  assert.equal(await line(1, 0), '1 running chat with no known bot is not shown.')
  assert.equal(await line(1, 1), '1 running chat with no known bot is not shown. It is waiting for you in Orca.')
  assert.equal(await line(3, 1), '3 running chats with no known bot are not shown. 1 is waiting for you in Orca.')
  assert.equal(await line(3, 2), '3 running chats with no known bot are not shown. 2 are waiting for you in Orca.')
})

test('a read that fails after a good one removes every chat and worker and offers Try again', async () => {
  let ok = true
  const { v, root } = await view(() => (ok ? list({ chats: [chat()], running: [worker()] }) : { ok: false, message: 'Not read.' }))
  ok = false
  await v.load()
  assert.equal(cls(root, 'st-card').length, 0)
  assert.ok(root.textContent.includes('Not read.'))
  assert.equal(button(root, 'Try again').length, 1)
})

test('workers of no known bot are counted, even with the finished list closed', async () => {
  const { root } = await view(() => list({ omittedRunning: 1, omittedFinished: 10 }))
  assert.ok(root.textContent.includes('1 running worker with no known bot is not shown.'))
  assert.ok(root.textContent.includes('10 workers with no known bot are not shown.'))
  const none = await view(() => list())
  assert.ok(!none.root.textContent.includes('no known bot'))
})

test('a failed read says so and can be tried again', async () => {
  let ok = false
  const { root } = await view(() => (ok ? list() : { ok: false, message: 'Not read.' }))
  assert.ok(root.textContent.includes('Not read.'))
  ok = true
  press(root, 'Try again')
  await settle()
  assert.ok(root.textContent.includes('Nothing is running.'))
})

test('groups and usage problems', () => {
  const idle = [{ bot: 'Alpha', project: null, provider: 'codex', count: 1 }]
  // A group with only idle chats follows the running ones; unknown names come last.
  for (const [mode, labels] of [['bot', ['Alpha', 'No known bot']], ['project', ['Ferry', 'No project']], ['provider', ['Claude', 'Codex']]] as const) {
    assert.deepEqual(groupRows({ chats: [], running: [worker({ bot: null })], idle, mode }).map((c) => c.label), labels, mode)
  }
  const until = () => 'in 1h'
  const usage = [{ provider: 'codex', session: { usedPercent: 40 }, weekly: { usedPercent: 100, resetsAt: NOW + M } }]
  const trend = [{ provider: 'codex', session: { verdict: 'runs-out', runsOutAt: NOW + M } }]
  assert.deepEqual(usageProblems(usage, trend, NOW, until).map((x: any) => x.text), ['Session runs out in 1h, before reset', 'Week used up, back in 1h'])
})

test('each idle line closes only its own column, keeps identical labels as one column, and a declined or failed close keeps it', async () => {
  let failing = false
  const tally = (bot: string, count: number, closable: number) => ({ bot, project: null, provider: 'claude', count, closable })
  const { root, calls } = await view(
    () => list({ running: [worker(), worker({ key: 'k2', bot: 'Beta' })], idle: [tally('Alpha', 2, 1), tally('Beta', 1, 1), tally('Gamma', 1, 1)] }),
    (name) => (name === 'workers.plan' ? { ok: true, token: 't', summary: 'Sum' } : failing ? { ok: false, message: 'Orca did not answer.' } : { ok: true, message: 'Closed 1 chat.' })
  )
  const lines = () => cls(root, 'st-idle').map((n) => n.textContent)
  assert.deepEqual(lines(), ['2 idle chats Close all 1', '1 idle chat Close all', '1 idle chat Close all'])
  assert.equal(cls(root, 'st-close-all').length, 0, 'no page-wide Close all')
  const of = (label: string) => root.all((n) => n.tag === 'button' && n.attrs['aria-label']?.endsWith(`in ${label}`))[0]
  assert.equal(of('Alpha').attrs['aria-label'], 'Close all 1 idle chat in Alpha')
  of('Beta').click()
  await settle()
  assert.deepEqual(calls.at(-1), ['workers.plan', { action: 'closeIdle', group: { mode: 'bot', label: 'Beta' } }])
  const column = (label: string) => cls(root, 'st-column').find((c) => c.attrs['aria-label'] === label)!
  assert.equal(cls(column('Beta'), 'st-confirm').length, 1)
  assert.equal(cls(column('Alpha'), 'st-confirm').length, 0)
  assert.ok(of('Alpha').disabled, 'one confirm at a time')
  press(root, 'Cancel')
  assert.deepEqual(lines(), ['2 idle chats Close all 1', '1 idle chat Close all', '1 idle chat Close all'])
  assert.ok(!calls.some((c) => c[0] === 'action.apply'), 'declined closes nothing')
  failing = true
  of('Beta').click()
  await settle()
  press(root, 'Close chats')
  await settle()
  assert.ok(root.textContent.includes('Orca did not answer.'))
  assert.deepEqual(lines(), ['2 idle chats Close all 1', '1 idle chat Close all', '1 idle chat Close all'])
  // Two bots' chats under one visible provider name are one column, closed as one.
  press(root, 'AI provider')
  assert.deepEqual(cls(root, 'st-idle').map((n) => n.textContent), ['4 idle chats Close all 3'])
  assert.equal(button(root, 'Close all').length, 0)
})

test('an all-idle page keeps every group reachable, and a group of Home Chats only shows its count', async () => {
  const tally = (bot: string | null, count: number, closable: number) => ({ bot, project: null, provider: 'claude', count, closable })
  const { root, calls } = await view(() => list({ idle: [tally('Alpha', 1, 1), tally('Gamma', 1, 0), tally(null, 1, 0)] }), (name) => (name === 'workers.plan' ? { ok: true, token: 't', summary: 'Sum' } : { ok: true }))
  assert.ok(root.textContent.includes('Nothing is running.'))
  assert.deepEqual(cls(root, 'st-column').map((c) => c.attrs['aria-label']), ['Alpha', 'Gamma', 'No known bot'])
  assert.deepEqual(cls(root, 'st-idle').map((n) => n.textContent), ['1 idle chat Close all', '1 idle chat', '1 idle chat'])
  press(root, 'Close all')
  await settle()
  assert.deepEqual(calls.at(-1), ['workers.plan', { action: 'closeIdle', group: { mode: 'bot', label: 'Alpha' } }])
  assert.equal(cls(root, 'st-confirm').length, 1)
})

test('a chat and a worker in the same working state have different marks', async () => {
  const { root } = await view(() => list({ chats: [chat()], running: [worker()] }))
  const svgs = root.all((n) => n.tag === 'svg')
  const chatMark = svgs.find((n) => n.attrs.class?.includes('st-chat'))
  const workerMark = svgs.find((n) => n.attrs.class?.includes('st-run'))
  assert.ok(chatMark && workerMark, 'each row has its own mark')
  assert.deepEqual(chatMark.children.map((n) => n.tag), ['path'], 'a chat is a speech bubble')
  assert.deepEqual(workerMark.children.map((n) => n.tag), ['circle', 'path'], 'a worker is a circle')
  const titles = root.all((n) => n.attrs.role === 'img').map((n) => n.title).sort()
  assert.deepEqual(titles, ['Chat, working', 'Worker, working'], 'each mark is named by its title, which is also its hover label')
  assert.ok(root.all((n) => n.attrs.role === 'img').every((n) => n.attrs['aria-label'] === undefined), 'the title alone is the name, so it is not read twice')
})
