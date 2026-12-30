import { strict } from './teststand.ts'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { createActivate } from '../worker.mjs'
import { itemLink, openLink } from './openlink.mjs'
import { mount } from './render.js'

// These mounts must not read the settings file in the real home folder.
const settingsStub = { read: async () => ({ privateBots: [] as string[], packs: {} }), publish: async () => false, projects: () => ({}) }

// A minimal DOM, just enough for render.js. Synthetic data only.
class Node_ {
  tag: string; className = ''; children: Node_[] = []; attrs: Record<string, string> = {}; handlers: Record<string, Function[]> = {}
  hidden = false; disabled = false; id = ''; title = ''; type = ''; tabIndex = 0; dataset: Record<string, string> = {}; style = { setProperty() {} }
  _text = ''
  constructor(tag: string) { this.tag = tag }
  get classList() { return { add: (c: string) => { this.className += ` ${c}` } } }
  get textContent(): string { return this.hidden ? '' : this._text + this.children.map((c) => c.textContent).filter(Boolean).join(' ') }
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

const listed = { id: 'u1', number: 12, bot: 'Beta', title: 'Synthetic title', status: 'planned', statusLabel: 'Planned', workers: [] }
const board = { items: [listed], finished: [], usage: [], bots: 1, botNames: ['Beta'], hidden: 0 }
const detail = { ...listed, attached: [], reports: [], prs: [], urls: [], events: [], eventsTotal: 0 }

async function setup({ bots = [{ id: 'b2', name: 'Beta' }], openUrl }: { bots?: object[]; openUrl: (url: string) => Promise<void> }) {
  const run = async () => JSON.stringify({ ok: true, result: { bots, unreachable: [] } })
  return mountWorker({ default: createActivate({ defaults: settingsStub, read: async () => board as any, readOne: async () => ({ ...detail }) as any, run, openUrl }) }, { host: mockHost({}) })
}

test('Open item on the item page opens the link for that bot and item number', async () => {
  const opened: string[] = []
  const worker = await setup({ openUrl: async (url) => void opened.push(url) })
  const root = new Node_('div')
  mount(root as any, strict((name: string, input?: any) => worker.request(name, input)))
  await settle()
  root.find((n) => n.tag === 'button' && n.textContent === 'Synthetic title')!.click()
  await settle()
  assert.deepEqual(opened, []) // only on a click
  root.find((n) => n.tag === 'button' && n.textContent === 'Open item')!.click()
  await settle()
  assert.deepEqual(opened, ['orca://bot/b2?botItem=12'])
  assert.ok(root.textContent.includes('Asked Orca to open #12.'))
  await worker.deactivate()
})

test('item.open refuses an item not opened here or an unlisted bot, and reports a failed opener', async () => {
  const opened: string[] = []
  const gone = await setup({ bots: [{ id: 'b1', name: 'Alpha' }], openUrl: async (url) => void opened.push(url) })
  await gone.request('board.read')
  assert.equal(((await gone.request('item.open', { uid: 'u1' })) as any).ok, false) // not read yet
  await gone.request('item.read', { uid: 'u1' })
  assert.ok(((await gone.request('item.open', { uid: 'u1' })) as any).message.includes('not in your Orca bot list'))
  assert.deepEqual(opened, [])
  await gone.deactivate()

  const broken = await setup({ openUrl: (url) => openLink(url, { exec: ((_f: string, _a: string[], _o: object, done: (e: Error) => void) => done(new Error('no'))) as any }) })
  await broken.request('board.read')
  await broken.request('item.read', { uid: 'u1' })
  assert.deepEqual(await broken.request('item.open', { uid: 'u1' }), { ok: false, message: 'This computer could not open the Orca link.' })
  await broken.deactivate()
})

test('only a well formed bot id and item number make a link, run by a fixed opener with no shell', async () => {
  assert.equal(itemLink('bot_1-a', 7), 'orca://bot/bot_1-a?botItem=7')
  for (const [id, n] of [['a b', 1], ['a&calc', 1], ['../x', 1], ['', 1], ['b', 0], ['b', 1.5], ['b', '1'], ['b', 1e11]] as [string, any][]) assert.equal(itemLink(id, n), null, `${id} ${n}`)
  const ran: any[] = []
  const exec = ((file: string, args: string[], options: any, done: (e: null) => void) => (ran.push({ file, args, shell: options.shell }), done(null))) as any
  for (const platform of ['win32', 'darwin', 'linux'] as const) await openLink('orca://bot/b?botItem=1', { platform, exec })
  assert.ok(ran[0].file.endsWith('rundll32.exe'))
  assert.deepEqual(ran.map((r) => r.args), [['url.dll,FileProtocolHandler', 'orca://bot/b?botItem=1'], ['orca://bot/b?botItem=1'], ['orca://bot/b?botItem=1']])
  assert.deepEqual([ran[1].file, ran[2].file], ['/usr/bin/open', 'xdg-open'])
  assert.ok(ran.every((r) => r.shell === false))
})

test('an item page opened from a filtered board hides the filter, and Back returns with it still on', async () => {
  const other = { ...listed, id: 'u2', number: 13, bot: 'Alpha', title: 'Other synthetic title' }
  const opened: string[] = []
  const run = async () => JSON.stringify({ ok: true, result: { bots: [{ id: 'b1', name: 'Alpha' }, { id: 'b2', name: 'Beta' }], unreachable: [] } })
  const two = { ...board, items: [listed, other], bots: 2, botNames: ['Alpha', 'Beta'] }
  const worker = await mountWorker({ default: createActivate({ defaults: settingsStub, read: async () => two as any, readOne: async () => ({ ...detail }) as any, run, openUrl: async (url: string) => void opened.push(url) }) }, { host: mockHost({}) })
  const root = new Node_('div')
  mount(root as any, strict((name: string, input?: any) => worker.request(name, input)))
  await settle()
  const bar = () => root.find((n) => n.className === 'filter-wrap')!
  const card = (title: string) => root.find((n) => n.tag === 'button' && n.textContent === title)
  root.find((n) => n.id === 'filter-bots-Beta')!.click()
  assert.ok(card('Synthetic title') && !card('Other synthetic title'))
  card('Synthetic title')!.click()
  await settle()
  assert.equal(bar().hidden, true)
  root.find((n) => n.tag === 'button' && n.textContent === 'Open item')!.click()
  await settle()
  assert.deepEqual(opened, ['orca://bot/b2?botItem=12'])
  root.find((n) => n.tag === 'button' && n.textContent.startsWith('← Back'))!.click()
  assert.equal(bar().hidden, false)
  assert.equal(root.find((n) => n.id === 'filter-bots-Beta')!.attrs['aria-pressed'], 'true')
  assert.ok(card('Synthetic title') && !card('Other synthetic title'))
  await worker.deactivate()
})
