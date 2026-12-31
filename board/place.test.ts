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
  get textContent(): string { return this.hidden ? '' : this._text + this.children.map((c: any) => (typeof c === 'string' ? c : c.textContent)).filter(Boolean).join(' ') }
  set textContent(v: string) { this._text = v; this.children = [] }
  get lastChild() { return this.children[this.children.length - 1] }
  append(...n: Node_[]) { this.children.push(...n) }
  replaceChildren(...n: Node_[]) { this.children = n; this._text = '' }
  setAttribute(k: string, v: string) { this.attrs[k] = v }
  removeAttribute(k: string) { delete this.attrs[k] }
  addEventListener(t: string, f: Function) { (this.handlers[t] ??= []).push(f) }
  focus() {}
  click() { for (const f of this.handlers.click ?? []) f() }
  find(pred: (n: Node_) => boolean): Node_ | null { if (pred(this)) return this; for (const c of this.children) { if (typeof c === 'string') continue; const r = c.find(pred); if (r) return r } return null }
}
;(globalThis as any).document = { createElement: (t: string) => new Node_(t) }
const settle = (ms = 100) => new Promise((r) => setTimeout(r, ms))
const tab = (root: Node_, label: string) => root.find((n) => n.tag === 'button' && n.className.includes('view') && n.textContent.startsWith(label))!
const search = (root: Node_) => root.find((n) => n.id === 'board-search')!

const row = { id: 'u1', number: 1, bot: 'Alpha', title: 'Pick a colour', status: 'needs_you', links: [], workers: [], projects: [] }
const board = { ok: true, items: [row], finished: [], finishedKnown: true, usage: [], usageKnown: true, bots: 1, botNames: ['Alpha'], fetchedAt: 1 }
const detail = (statusLabel: string) => ({ id: 'u1', number: 1, title: 'Pick a colour', bot: 'Alpha', statusLabel, events: [], eventsTotal: 0, workers: [], prs: [], urls: [] })
const saved = (more: object = {}) => cleanPlace({ v: 2, view: 'board', filter: { bots: ['Alpha'], query: 'colour' }, ...more })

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
  assert.equal(cleanPlace({ v: 1, view: 'board', status: { output: ['w1'] } }), null)
  const p = cleanPlace({ v: 2, view: 'elsewhere', typed: 'a draft', filter: { bots: ['A', 7, 'x'.repeat(201)], query: 9 }, items: [{ id: 'u1', from: -4 }, {}], scroll: { y: 'top', anchors: [{ id: 'a', top: 1.4 }, { top: 2 }] }, status: { group: 'x', more: ['w1'] } })!
  assert.equal(p.view, 'board')
  assert.equal('typed' in p, false)
  assert.deepEqual(p.filter, { bots: ['A'], projects: [], query: '' })
  assert.deepEqual(p.items, [{ id: 'u1', from: 0 }])
  assert.deepEqual(p.scroll, { y: 0, anchors: [{ id: 'a', top: 1 }] })
  assert.equal(p.status.group, 'bot')
  assert.equal('more' in p.status, false, 'nothing kept by row key')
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
  assert.equal(tab(root, 'Board').attrs['aria-pressed'], 'true')
  assert.ok(root.find((n) => n.className === 'archive'), 'the Archive comes back')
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
  assert.equal(tab(root, 'Board').attrs['aria-pressed'], 'true')
  assert.ok(root.find((n) => n.className === 'archive'), 'the Archive comes back')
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

test('a remounted Status page reads no terminal until you click Output, whoever has the row key now', async () => {
  const worker = (key: string, name: string) => ({ key, name, state: 'working', agent: 'claude', project: 'demo', workspace: 'ws', canRead: true, canFocus: true })
  const host = { place: cleanPlace({ v: 2, view: 'status', }) as any, rows: [worker('w1', 'Worker A'), worker('w2', 'Worker B')], reads: 0 }
  const open = async () => {
    const root = new Node_('div')
    mount(root as any, strict(async (name: string, input?: any) => {
      if (name === 'place.read') return { ok: true, place: host.place }
      if (name === 'place.write') return (host.place = cleanPlace(input)), { ok: true }
      if (name === 'board.read') return board
      if (name === 'workers.read') return { ok: true, running: host.rows, finished: [], chats: [], fetchedAt: 1 }
      if (name === 'workers.output') return (host.reads += 1), { ok: true, lines: ['synthetic line'] }
      return { ok: false }
    }), { remember: true })
    await settle(500)
    return root
  }
  const output = (root: Node_) => root.find((n) => n.tag === 'button' && n.attrs['aria-label']?.startsWith('Show output'))!
  const more = (root: Node_) => root.find((n) => n.tag === 'button' && n.textContent.startsWith('More'))!
  const first = await open()
  more(first).click()
  output(first).click()
  for (const f of first.handlers.click ?? []) f()
  await settle(500)
  assert.equal(host.reads, 1)
  assert.equal(JSON.stringify(host.place).includes('output'), false)
  await open()
  host.rows = [worker('w1', 'Worker B'), worker('w2', 'Worker A')]
  const last = await open()
  assert.equal(output(last), null, 'no More panel opens by itself')
  assert.equal(host.reads, 1)
  more(last).click()
  output(last).click()
  await settle()
  assert.equal(host.reads, 2)
})

test('the saved place holds no text from an item', async () => {
  const long = 'Synthetic secret sentence. '.repeat(40)
  const offscreen = { id: 'e0', kind: 'comment', actor: 'bot', actorName: 'Alpha', at: 2, text: 'Synthetic offscreen sentinel' }
  const events = [offscreen, { id: 'e1', kind: 'comment', actor: 'bot', actorName: 'Alpha', at: 1, text: `<details><summary>Synthetic hidden title</summary>\n<details><summary>Synthetic nested title</summary>\nMore\n</details>\n</details>\n\n${long}` }]
  const host = { place: saved({ items: [{ id: 'u1', from: 0 }] }) as any }
  // Enough of a page to find the entries on screen and the opened Show more.
  const all = (n: any, pred: (x: any) => boolean): any[] => (typeof n === 'string' ? [] : [...(pred(n) ? [n] : []), ...n.children.flatMap((c: any) => all(c, pred))])
  const proto = Node_.prototype as any
  proto.querySelectorAll = function (q: string) {
    return q === '.event' ? all(this, (n) => n.className.split(' ').includes('event')) : all(this, (n) => n.className === 'link-btn' && 'aria-expanded' in n.attrs)
  }
  proto.getBoundingClientRect = function () { return { top: this.dataset.event === 'e0' ? -500 : 100 } }
  proto.getAttribute = function (k: string) { return this.attrs[k] ?? null }
  const root = new Node_('div')
  Object.defineProperty(proto, 'previousElementSibling', { configurable: true, get() { const around = all(root, (n) => n.children.includes(this))[0]; return around?.children[around.children.indexOf(this) - 1] ?? null } })
  ;(globalThis as any).document.scrollingElement = { scrollTop: 50 }
  try {
    mount(root as any, strict(async (name: string, input?: any) => {
      if (name === 'place.read') return { ok: true, place: host.place }
      if (name === 'place.write') return (host.place = cleanPlace(input)), { ok: true }
      if (name === 'board.read') return board
      if (name === 'item.read') return { ok: true, item: { ...detail('Needs you'), events, eventsTotal: 2, reports: [{ kind: 'report', ref: 'r1', title: 'Synthetic task', subject: 'Synthetic subject', body: long }] } }
      return { ok: false }
    }), { remember: true })
    await settle(500)
    ;(globalThis as any).document.scrollingElement.scrollTop = 50
    for (const title of ['Synthetic hidden title', 'Synthetic nested title']) {
      const fold = root.find((n) => n.tag === 'details' && (n.children[0] as any)?.textContent === title) as any
      fold.open = true
      for (const f of fold.handlers.toggle) f()
    }
    root.find((n) => n.className === 'link-btn' && n.textContent === 'Show more')!.click()
    for (const f of root.handlers.click ?? []) f()
    await settle(500)
    assert.deepEqual(host.place.folds, ['e1/0', 'e1/0/0'])
    assert.deepEqual(host.place.more, ['proof:1/r1'])
    assert.deepEqual(host.place.scroll.anchors, [{ id: 'e1', top: 100 }])
    assert.equal(JSON.stringify(host.place).includes('Synthetic'), false)
  } finally {
    delete (globalThis as any).document.scrollingElement
    delete proto.querySelectorAll
    delete proto.getBoundingClientRect
    delete proto.getAttribute
    delete proto.previousElementSibling
  }
})

test('the saved scroll is used once the list is there, not on the empty page', async () => {
  const closed = { id: 'u2', number: 2, bot: 'Alpha', title: 'Synthetic done', status: 'done', outcome: 'Done', closedAt: 1, links: [], workers: [], projects: [] }
  const root = new Node_('div')
  let top = 0
  const height = () => (root.find((n) => n.className === 'archive' && !n.hidden) && !root.find((n) => n.hidden && !!n.find((c) => c.className === 'archive')) ? 2000 : 0)
  ;(globalThis as any).document.scrollingElement = { get scrollTop() { return Math.min(top, height()) }, set scrollTop(v: number) { top = Math.min(v, height()) } }
  try {
    mount(root as any, strict(async (name: string) => {
      if (name === 'place.read') return { ok: true, place: cleanPlace({ v: 2, view: 'archive', scroll: { y: 900, anchors: [] } }) }
      if (name === 'board.read') return { ...board, finished: [closed] }
      return { ok: false }
    }), { remember: true })
    await settle(500)
    assert.equal(top, 900)
  } finally {
    delete (globalThis as any).document.scrollingElement
  }
})

test('the saved scroll into Done survives the redraw that brings the finished rows', async () => {
  const closed = { id: 'u2', number: 2, bot: 'Alpha', title: 'Synthetic done', status: 'done', outcome: 'Done', closedAt: Date.now(), links: [], workers: [], projects: [] }
  const cold = { ...board, finishedKnown: false, detailsPending: true, fetchedAt: Date.now() }
  const warm = { ...board, finished: [closed], fetchedAt: Date.now() }
  let data: any = cold
  let changed = () => {}
  const root = new Node_('div')
  let top = 0
  // The lanes alone make a short page; the finished rows make it long enough for the saved place.
  const height = () => (root.find((n) => n.className === 'done-row') ? 2000 : 300)
  ;(globalThis as any).document.scrollingElement = { get scrollTop() { return Math.min(top, height()) }, set scrollTop(v: number) { top = Math.min(v, height()) } }
  try {
    mount(root as any, strict(async (name: string) => {
      if (name === 'place.read') return { ok: true, place: cleanPlace({ v: 2, view: 'board', scroll: { y: 900, anchors: [] } }) }
      if (name === 'board.read') return data
      return { ok: false }
    }), { remember: true, subscribe: (_: string, f: () => void) => { changed = f } })
    await settle(300)
    assert.equal(top, 300)
    data = warm
    changed()
    await settle(300)
    assert.equal(top, 900)
  } finally {
    delete (globalThis as any).document.scrollingElement
  }
})
