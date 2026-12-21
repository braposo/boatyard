import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { createActivate } from '../worker.mjs'
import { botsView } from './bots.js'
import { mount } from './render.js'
import { TEMPLATES } from './templates.mjs'

class N {
  tag: string; className = ''; children: N[] = []; attrs: Record<string, string> = {}; handlers: Record<string, Function[]> = {}
  hidden = false; id = ''; title = ''; type = ''; value = ''; readOnly = false; rows = 0; maxLength = 0; name = ''; htmlFor = ''; autocomplete = ''; noValidate = false; _text = ''
  classList = { add() {}, remove() {} }
  style = { setProperty() {} }; dataset: Record<string, string> = {}; disabled = false; tabIndex = 0
  focus() {}
  constructor(tag: string) { this.tag = tag }
  get textContent(): string { return this._text + this.children.map((c) => c.textContent).join(' ') }
  set textContent(v: string) { this._text = v; this.children = [] }
  get lastChild() { return this.children[this.children.length - 1] }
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
const DAY = 86400000
const data = { botNames: ['Alpha', 'Idle'], items: [{ id: 'u1', number: 1, bot: 'Alpha', title: 'Old one', status: 'waiting', createdAt: NOW - 9 * DAY, waitingSince: NOW - 5 * DAY, failedAt: [], workers: [] }] }
const btn = (root: N, label: string) => root.find((n) => n.tag === 'button' && n.textContent === label)!

test('checkup shows each bot, its counts and an openable oldest item', () => {
  let opened: any = null
  const root = botsView({ data, now: NOW, request: async () => ({}), openExternal: async () => ({}), onOpen: (i: any) => (opened = i) }) as any as N
  const text = root.textContent
  assert.ok(text.includes('Alpha') && text.includes('Idle') && text.includes('Old one') && text.includes('9 days old'))
  assert.ok(text.includes('Waiting over 3 days'))
  btn(root, '#1 Old one').fire('click')
  assert.equal(opened.id, 'u1')
})

test('Add to Orca opens only the template links, on a click', async () => {
  const opened: string[] = []
  const root = botsView({ data, now: NOW, request: async () => ({}), openExternal: async (u: string) => (opened.push(u), { opened: true }), onOpen() {} }) as any as N
  assert.deepEqual(opened, [])
  btn(root, 'Add to Orca').fire('click')
  btn(root, 'View source on GitHub').fire('click')
  await settle()
  assert.deepEqual(opened, [(TEMPLATES[0] as any).share, (TEMPLATES[0] as any).source])
})

test('the form sends its four fields, shows the exact command and runs nothing', async () => {
  const calls: any[] = []
  const draft: any = {}
  const root = botsView({ data, now: NOW, request: async (n: string, i: any) => (calls.push([n, i]), { ok: true, message: 'EXACT TEXT' }), openExternal: async () => ({}), onOpen() {}, draft }) as any as N
  const fields = root.all((n) => n.className.includes('field-input'))
  assert.equal(fields.length, 4)
  const vals = ['Example Bot', 'Keeps things tidy.', 'the owner', 'Never email anyone.']
  fields.forEach((f, i) => { f.value = vals[i]; f.fire('input') })
  assert.deepEqual(draft, { name: vals[0], purpose: vals[1], audience: vals[2], never: vals[3] })
  root.find((n) => n.tag === 'form')!.fire('submit')
  await settle()
  assert.deepEqual(calls, [['offer.build', { name: vals[0], purpose: vals[1], audience: vals[2], never: vals[3] }]])
  assert.equal(root.find((n) => n.className === 'offer-text')!.value, 'EXACT TEXT')
})

test('a refused form shows the reason and no command', async () => {
  const root = botsView({ data, now: NOW, request: async () => ({ ok: false, message: 'Name is required.' }), openExternal: async () => ({}), onOpen() {} }) as any as N
  root.find((n) => n.tag === 'form')!.fire('submit')
  await settle()
  assert.ok(root.textContent.includes('Name is required.'))
  assert.equal(root.find((n) => n.className === 'offer-text'), null)
})

test('the worker answers offer.build, starts no process and stores nothing', async () => {
  const host = mockHost({})
  const worker = await mountWorker({ default: createActivate({ read: async () => { throw new Error('unused') } }) }, { host })
  const ok: any = await worker.request('offer.build', { name: 'Example Bot', purpose: 'Keeps things tidy.', audience: 'the owner', never: 'Never email anyone.' })
  assert.equal(ok.ok, true)
  assert.equal(ok.argv[0], 'bot')
  const bad: any = await worker.request('offer.build', { name: '', purpose: 'x', audience: 'y', never: 'z' })
  assert.equal(bad.ok, false)
  assert.deepEqual(host.data().storage, {})
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('the Bots switch sits next to Board and Archive and shows the three sections', async () => {
  const answer = { ok: true, scope: {}, fetchedAt: NOW, items: data.items, finished: [], finishedKnown: true, usage: [], usageKnown: true, bots: 2, botNames: data.botNames, skippedBots: 0, hidden: 0, finishedHidden: 0, truncated: false, finishedTruncated: false, workersRead: 0, workersTotal: 0, countsMatch: true, finishedMatch: null }
  const root = new N('div')
  mount(root as any, async () => answer, { openExternal: async () => ({}) })
  await settle()
  const switches = root.all((n) => n.tag === 'button' && n.className.includes('view'))
  assert.deepEqual(switches.map((b) => b.textContent), ['Board', 'Archive', 'Bots'])
  switches[2].fire('click')
  const heads = root.all((n) => n.className === 'section-head').map((n) => n.textContent)
  assert.ok(['Checkup', 'Design a bot', 'Templates'].every((h) => heads.includes(h)), heads.join('|'))
})
