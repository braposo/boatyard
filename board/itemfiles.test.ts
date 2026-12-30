import { strict } from './teststand.ts'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createActivate } from '../worker.mjs'
import { canOpenFile, isAttachmentPath, splitAttachments } from './attachments.mjs'
import { normalizeDetail } from './normalize.mjs'
import { openableFile } from './openlink.mjs'
import { mount } from './render.js'

// Synthetic data only.
const ID = '11111111-2222-4333-8444-555555555555'
const ROOT = 'C:\\fake\\agent-session-attachments'
const at = (name: string) => `${ROOT}\\${ID}\\${name}`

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
  removeAttribute(k: string) { delete this.attrs[k] }
  addEventListener(t: string, f: Function) { (this.handlers[t] ??= []).push(f) }
  focus() {}
  click() { for (const f of this.handlers.click ?? []) f() }
  all(pred: (n: Node_) => boolean): Node_[] { return [...(pred(this) ? [this] : []), ...this.children.flatMap((c) => c.all(pred))] }
}
;(globalThis as any).document = { createElement: (t: string) => new Node_(t) }
const until = async (done: () => boolean) => { for (let i = 0; i < 100 && !done(); i += 1) await new Promise((r) => setTimeout(r, 10)) }

const page = (text: string, more: any = {}) => ({ ok: true, result: {
  item: { uid: 'u1', number: 1, owner: { botId: 'b1', name: 'Alpha' }, title: 'T', status: 'planned', links: [] },
  events: [{ id: 'e1', kind: 'commented', actor: { kind: 'bot', botId: 'b1' }, data: { text, ...more }, at: 1 }]
} })

test('attachment lines leave the words and are listed by name, with the paths kept back', () => {
  const files = new Map()
  const text = `Here they are.\n\n- one\n- two\n\n@${at('a.png')}\n@"${at('b c.md')}"\n@${at('run.exe')}`
  const [c] = normalizeDetail(page(text, { images: [{ path: at('pasted.jpg'), name: 'x', bytes: 1 }] }), 'u1', files, ROOT).events as any[]
  assert.equal(c.text, 'Here they are.\n\n- one\n- two')
  assert.deepEqual(c.files, [{ name: 'pasted.jpg', key: 'e1:0' }, { name: 'a.png', key: 'e1:1' }, { name: 'b c.md', key: 'e1:2' }, { name: 'run.exe' }])
  assert.ok(!JSON.stringify(c).includes('agent-session-attachments'))
  assert.equal(files.get('e1:2'), at('b c.md'))
})

test('a comment that is only attachments is still shown', () => {
  const [c] = normalizeDetail(page(`@${at('a.png')}`), 'u1', new Map(), ROOT).events as any[]
  assert.equal(c.text, '')
  assert.equal(c.files.length, 1)
})

test('only paths Orca treats as attachments become files; the rest stays text', () => {
  const others = ['@someone', '@C:\\fake\\notes.txt', `@agent-session-attachments\\${ID}\\a.png`, `@\\\\evil.example\\s\\agent-session-attachments\\${ID}\\a.png`,
    `@//evil.example/s/agent-session-attachments/${ID}/a.png`, `@file:///x/agent-session-attachments/${ID}/a.png`, `@${at('.upload.part')}`,
    '@C:\\fake\\agent-session-attachments\\not-an-id\\a.png']
  for (const t of others) assert.deepEqual(splitAttachments(t, ROOT), { words: t, paths: [] }, t)
  assert.ok(isAttachmentPath(`/home/x/agent-session-attachments/${ID}/a.png`, '/home/x/agent-session-attachments'))
  assert.ok(isAttachmentPath(at('a.png').toUpperCase().replaceAll('\\', '/'), ROOT))
  assert.ok(!isAttachmentPath(at('a.png')), 'no folder, no attachments')
  for (const name of ['a.exe', 'a.bat', 'a.lnk', 'a.html', 'a.svg', 'a.js', 'a.png.cmd', 'a.txt:b.exe', 'a.txt:b.png', 'a.exe ', 'noext', 'a.csv', 'a.pdf']) assert.ok(!canOpenFile(at(name), ROOT), name)
})

test('markup in a comment or a file name stays text', () => {
  const [c] = normalizeDetail(page(`<img src=x onerror=alert(1)>\n@"${at("<b>.png")}"`), 'u1', new Map(), ROOT).events as any[]
  assert.equal(c.text, '<img src=x onerror=alert(1)>')
  assert.equal(c.files[0].name, '<b>.png')
})

const root = async () => {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'boatyard-files-')))
  const dir = join(base, 'agent-session-attachments', ID)
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'a b.txt'), 'x')
  return { base, dir, top: join(base, 'agent-session-attachments') }
}

test('a click opens only a real attachment file, checked where the path really leads', async () => {
  const { base, dir, top } = await root()
  try {
    assert.equal(await openableFile(join(dir, 'a b.txt'), top), join(dir, 'a b.txt'))
    assert.equal(await openableFile(join(dir, 'gone.txt'), top), null)
    await mkdir(join(dir, 'folder.txt'))
    assert.equal(await openableFile(join(dir, 'folder.txt'), top), null)
    // A junction needs no special right on Windows. It looks like an attachment and leads outside.
    const outside = join(base, 'outside')
    await mkdir(outside)
    await writeFile(join(outside, 'secret.txt'), 'x')
    const bent = join(base, 'agent-session-attachments', '99999999-2222-4333-8444-555555555555')
    await symlink(outside, bent, 'junction')
    // A folder that only looks like Orca's, and a junction from Orca's folder into it.
    const fake = join(base, 'repo', 'agent-session-attachments', ID)
    await mkdir(fake, { recursive: true })
    await writeFile(join(fake, 'report.txt'), 'x')
    assert.equal(await openableFile(join(fake, 'report.txt'), top), null)
    const across = join(top, '88888888-2222-4333-8444-555555555555')
    await symlink(fake, across, 'junction')
    assert.equal(await openableFile(join(across, 'report.txt'), top), null)
    assert.equal(await openableFile(join(bent, 'secret.txt'), top), null)
  } finally {
    await rm(base, { recursive: true, force: true })
  }
})

test('the worker opens the file behind a key it gave, and nothing the panel names itself', async () => {
  const { base, dir, top } = await root()
  const opened: string[] = []
  const board = { ok: true, items: [{ id: 'u1' }], finished: [], projects: [], fetchedAt: 1 }
  const worker = await mountWorker({ default: createActivate({
    read: async () => board as any,
    readOne: (async (_u: string, _r: unknown, _p: unknown, _a: unknown, files: Map<string, string>, folder: string) => normalizeDetail(page(`@"${join(dir, 'a b.txt')}"`), 'u1', files, folder)) as any,
    attachmentRoot: top,
    openUrl: (async (p: string) => { opened.push(p) }) as any,
    defaults: { read: async () => ({ privateBots: [], packs: {} }), publish: async () => false, projects: () => ({}) } as any
  }) }, { host: mockHost({}) })
  try {
    await worker.request('board.read')
    const read: any = await worker.request('item.read', { uid: 'u1' })
    const { key } = read.item.events[0].files[0]
    assert.equal((await worker.request('item.attachment', { uid: 'u1', key: join(dir, 'a b.txt') }) as any).ok, false)
    assert.equal((await worker.request('item.attachment', { uid: 'other', key }) as any).ok, false)
    assert.deepEqual(opened, [])
    assert.equal((await worker.request('item.attachment', { uid: 'u1', key }) as any).ok, true)
    assert.deepEqual(opened, [join(dir, 'a b.txt')])
  } finally {
    await worker.deactivate()
    await rm(base, { recursive: true, force: true })
  }
})

test('a comment shows its words, safe links and file names; a click asks for that file or link', async () => {
  const words = `**Bold** [site](https://example.com/a) and https://example.org/b, [bad](javascript:alert(1)) data:text/html,x [who](https://u:p@example.com) <a href=x>no</a>\n\n@${at('a.png')}\n@${at('run.exe')}`
  const detail = { ...normalizeDetail(page(words), 'u1', new Map(), ROOT) }
  const listed = { id: 'u1', number: 1, bot: 'Alpha', title: 'Synthetic title', status: 'planned', statusLabel: 'Planned', workers: [] }
  const asked: any[] = []
  const opened: string[] = []
  const tree = new Node_('div')
  mount(tree as any, strict(async (name: string, input: any) => {
    if (name === 'board.read') return { ok: true, items: [listed], finished: [], usage: [], bots: 1, botNames: ['Alpha'], hidden: 0 }
    if (name === 'item.read') return { ok: true, item: detail }
    asked.push([name, input])
    return { ok: true }
  }), { openExternal: async (url: string) => { opened.push(url); return { opened: true } } })
  const button = (label: string) => tree.all((n) => n.tag === 'button' && n.textContent === label)[0]
  await until(() => Boolean(button('Synthetic title')))
  button('Synthetic title').click()
  await until(() => Boolean(button('a.png')))
  assert.ok(!button('run.exe') && tree.textContent.includes('run.exe'))
  assert.ok(!button('bad') && !button('who') && !tree.all((n) => n.tag === 'a' || n.tag === 'img').length)
  button('site').click()
  button('example.org/b').click()
  button('a.png').click()
  await until(() => opened.length === 2 && asked.some(([n]) => n === 'item.attachment'))
  assert.deepEqual(opened, ['https://example.com/a', 'https://example.org/b'])
  assert.deepEqual(asked.find(([n]) => n === 'item.attachment')[1], { uid: 'u1', key: 'e1:0' })
})

test('a question offers Open item as the primary button, with Open chat beside the head', async () => {
  const detail = { ...normalizeDetail(page('Which one?'), 'u1', new Map(), ROOT), canChat: true, canOpenInOrca: true, question: { eventId: 'e1', text: 'Which one?', decisions: [] } }
  const asked: string[] = []
  const tree = new Node_('div')
  mount(tree as any, strict(async (name: string) => {
    if (name === 'board.read') return { ok: true, items: [{ id: 'u1', number: 1, bot: 'Alpha', title: 'Synthetic title', status: 'planned', statusLabel: 'Planned', workers: [] }], finished: [], usage: [], bots: 1, botNames: ['Alpha'], hidden: 0 }
    if (name === 'item.read') return { ok: true, item: detail }
    asked.push(name)
    return { ok: true }
  }))
  const all = (label: string) => tree.all((n) => n.tag === 'button' && n.textContent === label)
  await until(() => all('Synthetic title').length > 0)
  all('Synthetic title')[0].click()
  await until(() => all('Open item').length === 2)
  assert.deepEqual(all('Open item').map((b) => b.className), ['btn btn-primary detail-open', 'btn btn-primary detail-open'])
  assert.deepEqual(all('Open chat').map((b) => b.className), ['btn'])
  assert.ok(!all('Answer in chat').length && !all('Open in Orca').length)
  all('Open item')[1].click()
  await until(() => asked.includes('item.open'))
  assert.ok(asked.includes('item.open') && !asked.includes('item.chat'))
})

test('a path outside Orca’s folder stays as typed words and is never a file', () => {
  const files = new Map()
  const typed = `See\n@C:\\repo\\agent-session-attachments\\${ID}\\report.txt\n@Z:\\agent-session-attachments\\${ID}\\report.txt`
  const [c] = normalizeDetail(page(typed, { images: [{ path: `C:\\repo\\agent-session-attachments\\${ID}\\a.png` }] }), 'u1', files, ROOT).events as any[]
  assert.equal(c.text, typed)
  assert.equal(c.files, undefined)
  assert.equal(files.size, 0)
})

test('only the answered question shrinks to its context; a later one keeps its choices', async () => {
  const bot = { kind: 'bot', botId: 'b1' }
  const ask = (id: string, at: number, n: string) => ({ id, at, actor: bot, kind: 'commented', data: { text: `Context ${n}.\n\nQuestion ${n}?\n - choice ${n}`, ask: { context: `Context ${n}.`, questions: [{ prompt: `Question ${n}?` }] } } })
  const detail = normalizeDetail({ ok: true, result: { item: page('').result.item, events: [
    ask('e1', 1, 'one'),
    { id: 'e2', at: 2, actor: { kind: 'owner' }, kind: 'commented', data: { text: 'Picked.', answers: 'e1' } },
    ask('e3', 3, 'two'),
    { id: 'e4', at: 4, actor: { kind: 'owner' }, kind: 'commented', data: { text: 'Answered in words.' } }
  ] } }, 'u1', new Map(), ROOT)
  const tree = new Node_('div')
  mount(tree as any, strict(async (name: string) => (name === 'board.read' ? { ok: true, items: [{ id: 'u1', number: 1, bot: 'Alpha', title: 'Synthetic title', status: 'planned', statusLabel: 'Planned', workers: [] }], finished: [], usage: [], bots: 1, botNames: ['Alpha'], hidden: 0 } : { ok: true, item: detail })))
  const title = () => tree.all((n) => n.tag === 'button' && n.textContent === 'Synthetic title')[0]
  await until(() => Boolean(title()))
  title().click()
  await until(() => tree.textContent.includes('Context two.'))
  assert.ok(tree.textContent.includes('choice two'))
  assert.ok(!tree.textContent.includes('choice one'))
})

test('a comment card with an open question below it keeps its bottom border', async () => {
  const css = await readFile(new URL('./board.css', import.meta.url), 'utf8')
  assert.match(css, /\.event-comment > \.md:has\(\+ \.standing\),[^{]*\{ border-bottom-width: 1px;/)
})
