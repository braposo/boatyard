import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { createActivate } from '../worker.mjs'
import { closeAllResult, closeIdle } from './closeidle.mjs'
import { found } from './filter.mjs'
import { normalizeFinished } from './normalize.mjs'
import { createStatusView } from './statusview.js'

// Synthetic ids, names and answers only. No test here reaches the real Orca.
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ok = (result: unknown) => JSON.stringify({ ok: true, result })
const settingsStub = { read: async () => ({ privateBots: ['Secret'] as string[], packs: {} }), publish: async () => false, projects: () => ({}) }
const HOME = id(1)
const GROUP = id(2)
const bots = [{ id: 'b1', name: 'Alpha' }, { id: 'b2', name: 'Beta' }, { id: 'b3', name: 'Resting', paused: true }, { id: 'b4', name: 'Secret' }]
const chatsOf: Record<string, number[]> = { Alpha: [1, 2, 3, 4], Beta: [5, 6], Resting: [7], Secret: [8] }
const REASONS: Record<string, string> = { [HOME]: 'It is a Home Chat.', [GROUP]: 'It belongs to a group chat.' }

function orcaStub({ failBot = '' } = {}) {
  const closed = new Set<string>()
  const closes: string[][] = []
  const run = async (args: string[]) => {
    const k = args.join(' ')
    if (k === 'bot list --json') return ok({ bots, unreachable: [] })
    if (k.startsWith('bot chats close ')) {
      closes.push(args)
      const bot = args[args.indexOf('--bot') + 1]
      if (bot === failBot) throw Object.assign(new Error('cli_failed'), { code: 'cli_failed', stdout: 'not json' })
      const chats = args.slice(3, args.indexOf('--bot')).map((chatId) => (REASONS[chatId] ? { chatId, status: 'refused', reason: REASONS[chatId] } : (closed.add(chatId), { chatId, status: 'closed' })))
      const out = ok({ bot, chats })
      // Orca exits 1 when it leaves any chat open.
      if (chats.some((c) => c.status === 'refused')) throw Object.assign(new Error('cli_failed'), { code: 'cli_failed', stdout: out })
      return out
    }
    if (k.startsWith('bot chats --bot ')) return ok({ bot: args[3], chats: chatsOf[args[3]].map((n) => ({ id: id(n), title: `Chat ${n}`, closed: closed.has(id(n)) })) })
    if (k === 'agent list --json') return ok({ agents: [] })
    if (k === 'worktree ps --json') return ok({ worktrees: [] })
    if (k === 'project list --json') return ok({ projects: [] })
    if (k.startsWith('bot work list')) return ok({ bot: args[4], work: [] })
    if (k.startsWith('orchestration worker-list')) return ok({ workers: [] })
    throw Object.assign(new Error('unexpected'), { code: 'cli_failed' })
  }
  return { run, closes }
}

async function mounted(opts = {}) {
  const orca = orcaStub(opts)
  let t = 1000
  const worker = await mountWorker({ default: createActivate({ defaults: settingsStub, run: orca.run, now: () => (t += 5000), agents: async () => ({ workspaces: [], agentsByWorkspace: new Map(), truncated: false, skipped: 0 }) }) }, { host: mockHost({}) })
  return { worker, ...orca }
}

test('Close all: planning closes nothing; confirm closes each shown bot by itself and says what stayed', async () => {
  const s = await mounted()
  const list: any = await s.worker.request('workers.read')
  assert.equal(list.idle.reduce((n: number, t: any) => n + t.count, 0), 6, 'private and paused chats are not counted')
  assert.ok(!JSON.stringify(list).includes(id(1)), 'no chat id leaves the worker')
  const plan: any = await s.worker.request('workers.plan', { action: 'closeAll' })
  assert.equal(plan.count, 6)
  assert.ok(plan.summary.startsWith('Close 6 idle chats?'))
  assert.equal(s.closes.length, 0, 'a confirm that is cancelled has run nothing')
  const done: any = await s.worker.request('action.apply', { token: plan.token })
  assert.equal(done.message, 'Closed 4 chats. Orca left 2 open: it is a Home Chat (1), it belongs to a group chat (1).')
  assert.deepEqual(s.closes.map((a) => a.slice(3)), [[id(1), id(2), id(3), id(4), '--bot', 'Alpha', '--json'], [id(5), id(6), '--bot', 'Beta', '--json']])
  const again: any = await s.worker.request('action.apply', { token: plan.token })
  assert.equal(again.ok, false, 'one confirm, one run')
  await s.worker.deactivate()
})

test('Close all: one bot that cannot be confirmed does not stop the next', async () => {
  const s = await mounted({ failBot: 'Alpha' })
  await s.worker.request('workers.read')
  const plan: any = await s.worker.request('workers.plan', { action: 'closeAll' })
  const done: any = await s.worker.request('action.apply', { token: plan.token })
  assert.equal(done.message, 'Closed 2 chats. Orca did not confirm 4 chats.')
  assert.equal(s.closes.length, 2)
  await s.worker.deactivate()
})

test('Close all counts only answers about the chats it asked that bot to close', async () => {
  const run = async () => ok({ bot: 'Alpha', chats: [{ chatId: id(1), status: 'closed' }, { chatId: id(1), status: 'closed' }, { chatId: id(9), status: 'closed' }, { chatId: id(2), status: 'something' }] })
  const out = await closeIdle([{ id: id(1), bot: 'Alpha' }, { id: id(2), bot: 'Alpha' }, { id: id(3), bot: 'Alpha' }, { id: '--all', bot: 'Alpha' }], run)
  assert.deepEqual([out.closed, out.unconfirmed, out.left.size], [1, 2, 0])
  assert.equal(closeAllResult(out, { noBot: 1 }), 'Closed 1 chat. Orca did not confirm 2 chats. 1 chat with no bot stayed open.')
})

test('the search finds by title, item number, bot, project and provider; every word must match', () => {
  const item = { title: '[Ferry] Fix the timetable', name: 'Fix the timetable', number: 128, bot: 'Alpha', pills: ['Ferry'], providers: ['claude'] }
  for (const q of ['', 'timeTABLE', '#128', '128', 'alpha', 'ferry', 'claude', 'fix claude']) assert.ok(found(item, q), q)
  for (const q of ['codex', '#129', 'fix beta']) assert.ok(!found(item, q), q)
})

test('a finished item carries the providers of its workers, for its tags and the search', () => {
  const link = { kind: 'dispatch', ref: 'ctx_1', agent: 'codex', state: 'completed' }
  assert.deepEqual(normalizeFinished({ uid: 'u1', number: 1, title: 'x', status: 'done', closedAt: 5, links: [link] }, 'Alpha')!.providers, ['codex'])
})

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
  focus() {}
  contains() { return false }
  querySelectorAll() { return this.all((n) => Boolean(n.dataset.act)) }
  all(pred: (n: N) => boolean): N[] { return [...(pred(this) ? [this] : []), ...this.children.flatMap((c) => c.all(pred))] }
}

test('Status shows the idle count with one Close all; Cancel runs nothing, confirm shows the line', async () => {
  ;(globalThis as any).document = { createElement: (t: string) => new N(t) }
  const calls: [string, any][] = []
  let idle = [{ bot: 'Alpha', project: null, provider: 'claude', count: 3 }, { bot: null, project: null, provider: 'codex', count: 1 }]
  const view = createStatusView({ request: async (name: string, input: any) => {
    calls.push([name, input])
    if (name === 'workers.plan') return { ok: true, token: 't', count: 3, summary: 'Close 3 idle chats?' }
    if (name === 'action.apply') return (idle = [], { ok: true, message: 'Closed 3 chats.' })
    return { ok: true, fetchedAt: 1, chats: [], idle, running: [], finished: [], finishedHidden: 0, omittedRunning: 0, omittedFinished: 0, truncated: false, skipped: 0 }
  } })
  await view.load()
  const root = view.node as any as N
  const press = async (label: string) => {
    for (const f of root.all((n) => n.tag === 'button' && n.textContent === label)[0].handlers.click) f()
    await new Promise((r) => setTimeout(r, 30))
  }
  assert.ok(root.textContent.includes('4 idle chats'))
  assert.equal(root.all((n) => n.textContent === 'Close all' && n.tag === 'button').length, 1)
  await press('Close all')
  assert.ok(root.textContent.includes('Close 3 idle chats?'))
  await press('Cancel')
  assert.ok(!root.textContent.includes('Close 3 idle chats?'))
  assert.ok(!calls.some((c) => c[0] === 'action.apply'))
  await press('Close all')
  await press('Close 3 chats')
  assert.ok(root.textContent.includes('Closed 3 chats.'))
  assert.equal(root.all((n) => n.textContent === 'Close all').length, 0, 'nothing idle is left')
})
