import { strict } from './teststand.ts'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { createActivate } from '../worker.mjs'
import { cleanPlace } from './place.mjs'
import { mount } from './render.js'
import { watchShown } from './shown.js'

const settingsStub = { read: async () => ({ privateBots: [] as string[], packs: {} }), publish: async () => false, projects: () => ({}) }

// A minimal DOM, just enough for render.js. Synthetic data only.
class Node_ {
  tag: string; className = ''; children: Node_[] = []; attrs: Record<string, string> = {}; handlers: Record<string, Function[]> = {}
  hidden = false; disabled = false; id = ''; title = ''; type = ''; value = ''; tabIndex = 0; dataset: Record<string, string> = {}; style = { setProperty() {} }
  _text = ''
  constructor(tag: string) { this.tag = tag }
  get classList() { return { add: (c: string) => { this.className += ` ${c}` } } }
  get textContent(): string { return this.hidden ? '' : this._text + this.children.map((c) => c.textContent).filter(Boolean).join(' ') }
  set textContent(v: string) { this._text = v; this.children = [] }
  get lastChild() { return this.children[this.children.length - 1] }
  append(...n: Node_[]) { this.children.push(...n) }
  replaceChildren(...n: Node_[]) { this.children = n; this._text = '' }
  setAttribute(k: string, v: string) { this.attrs[k] = v }
  removeAttribute(k: string) { delete this.attrs[k] }
  addEventListener(t: string, f: Function) { (this.handlers[t] ??= []).push(f) }
  focus() {}
  click() { for (const f of this.handlers.click ?? []) f() }
  find(pred: (n: Node_) => boolean): Node_ | null { if (pred(this)) return this; for (const c of this.children) { const r = c.find(pred); if (r) return r } return null }
}
;(globalThis as any).document = { createElement: (t: string) => new Node_(t) }
const settle = (ms = 100) => new Promise((r) => setTimeout(r, ms))
const tab = (root: Node_, label: string) => root.find((n) => n.tag === 'button' && n.className.includes('view') && n.textContent.startsWith(label))!
const search = (root: Node_) => root.find((n) => n.id === 'board-search')!

const row = { id: 'u1', number: 1, bot: 'Alpha', title: 'Pick a colour', status: 'needs_you', links: [], workers: [], projects: [] }
const board = { ok: true, items: [row], finished: [], finishedKnown: true, usage: [], usageKnown: true, bots: 1, botNames: ['Alpha'], fetchedAt: 1 }
const detail = (statusLabel: string) => ({ id: 'u1', number: 1, title: 'Pick a colour', bot: 'Alpha', statusLabel, events: [], eventsTotal: 0, workers: [], prs: [], urls: [] })
const saved = (more: object = {}) => cleanPlace({ v: 1, view: 'board', filter: { bots: ['Alpha'], query: 'colour' }, ...more })

/** One panel over a stand-in worker that keeps the place. */
function panel(place: unknown, data: any = board) {
  const host = { place, status: 'Needs you', calls: [] as string[], shown: (_: boolean) => {}, changed: () => {} }
  const root = new Node_('div')
  mount(root as any, strict(async (name: string, input?: any) => {
    host.calls.push(name)
    if (name === 'place.read') return { ok: true, place: host.place }
    if (name === 'place.write') return (host.place = cleanPlace(input)), { ok: true }
    if (name === 'board.read') return data
    if (name === 'item.read') return { ok: true, item: detail(host.status) }
    return { ok: false }
  }), {
    remember: true,
    subscribe: (_: string, f: () => void) => { host.changed = f },
    watchShown: (f: (shown: boolean) => void) => { host.shown = f }
  })
  return { host, root }
}

test('a stored or sent place is made clean, and anything else is no place', () => {
  assert.equal(cleanPlace(null), null)
  assert.equal(cleanPlace('x'), null)
  assert.equal(cleanPlace({ v: 2, view: 'board' }), null)
  const p = cleanPlace({ v: 1, view: 'elsewhere', typed: 'a draft', filter: { bots: ['A', 7, 'x'.repeat(201)], query: 9 }, items: [{ id: 'u1', from: -4 }, {}], scroll: { y: 'top', anchors: [{ text: 'a', top: 1.4 }, { top: 2 }] }, status: { group: 'x', more: Array(500).fill('k') } })!
  assert.equal(p.view, 'board')
  assert.equal('typed' in p, false)
  assert.deepEqual(p.filter, { bots: ['A'], projects: [], query: '' })
  assert.deepEqual(p.items, [{ id: 'u1', from: 0 }])
  assert.deepEqual(p.scroll, { y: 0, anchors: [{ text: 'a', top: 1 }] })
  assert.equal(p.status.group, 'bot')
  assert.equal(p.status.more.length, 100)
  assert.equal(p.newest, null)
  assert.deepEqual(cleanPlace(p), p)
})

test('the worker keeps the place in the plugin storage, so it survives a restart', async () => {
  const host = mockHost({})
  const start = () => mountWorker({ default: createActivate({ defaults: settingsStub, read: async () => board }) }, { host })
  const first = await start()
  assert.deepEqual(await first.request('place.read'), { ok: true, place: null })
  assert.deepEqual(await first.request('place.write', { nonsense: true }), { ok: false })
  assert.deepEqual(await first.request('place.write', saved()), { ok: true })
  const second = await start()
  assert.deepEqual(await second.request('place.read'), { ok: true, place: saved() })
})

test('the panel opens where you left it: tab, filter and search', async () => {
  const { root } = panel(saved({ view: 'archive' }))
  await settle()
  assert.equal(tab(root, 'Archive').attrs['aria-pressed'], 'true')
  assert.equal(search(root).value, 'colour')
})

test('the open item and Back come back, and the order you flipped to', async () => {
  const { root, host } = panel(saved({ items: [{ id: 'u1', from: 0 }], newest: false }))
  await settle(500)
  assert.ok(root.textContent.includes('Pick a colour'))
  assert.ok(root.textContent.includes('← Back to Board'))
  assert.deepEqual((host.place as any).items, [{ id: 'u1', from: 0 }])
  assert.equal((host.place as any).newest, false)
  assert.deepEqual((host.place as any).filter.bots, ['Alpha'])
})

test('a saved item that is gone leaves you on its tab, with no error', async () => {
  const { root } = panel(saved({ view: 'archive', items: [{ id: 'gone', from: 0 }] }))
  await settle()
  assert.equal(tab(root, 'Archive').attrs['aria-pressed'], 'true')
  assert.equal(root.textContent.includes('Back to'), false)
})

test('a change is saved, and nothing is saved over the place before it is read', async () => {
  const { root, host } = panel(saved({ view: 'archive' }))
  assert.equal(host.calls.includes('place.write'), false)
  await settle()
  tab(root, 'Board').click()
  for (const f of root.handlers.click ?? []) f()
  await settle(500)
  assert.equal((host.place as any).view, 'board')
  assert.equal((host.place as any).filter.query, 'colour')
})

test('shown again, the open item is read again, so your answer shows; hidden, nothing is read', async () => {
  const { root, host } = panel(saved({ items: [{ id: 'u1', from: 0 }] }))
  await settle()
  assert.ok(root.textContent.includes('Needs you'))
  host.shown(false)
  host.status = 'In progress'
  const before = host.calls.length
  host.changed()
  await settle()
  assert.equal(host.calls.length, before)
  host.shown(true)
  await settle()
  assert.ok(root.textContent.includes('In progress'))
})

test('the panel is hidden when Orca says so or stops giving it frames, and shown when they return', () => {
  const heard: boolean[] = []
  let tick = () => {}
  let visibility = () => {}
  let frame: (() => void) | null = null
  let at = 0
  const doc = { visibilityState: 'visible', addEventListener: (_: string, f: () => void) => { visibility = f } }
  const win = { document: doc, setInterval: (f: () => void) => { tick = f }, requestAnimationFrame: (f: () => void) => { frame = f } }
  watchShown((s: boolean) => heard.push(s), win as any, () => at)
  const pass = () => { at += 1000; tick() }
  const draw = () => { const f = frame; frame = null; f?.() }
  pass(); draw()
  assert.deepEqual(heard, [])
  pass(); pass(); pass()
  assert.deepEqual(heard, [false])
  draw()
  assert.deepEqual(heard, [false, true])
  doc.visibilityState = 'hidden'
  visibility()
  doc.visibilityState = 'visible'
  visibility()
  assert.deepEqual(heard, [false, true, false, true])
})
