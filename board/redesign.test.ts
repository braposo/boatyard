import { assert, test } from 'orca/testing'
import { deflateSync, crc32 } from 'node:zlib'
import { shrinkPng } from './avatar.mjs'
import { markdown } from './markdown.js'
import { normalizeDetail } from './normalize.mjs'
import { shipwrightStart } from './skillsui.js'

// Synthetic data only.
class Node_ {
  tag: string; className = ''; children: Node_[] = []; _text = ''; start?: number
  constructor(tag: string) { this.tag = tag }
  set textContent(v: string) { this._text = v; this.children = [] }
  get textContent(): string { return this._text + this.children.map((c) => c.textContent).join('') }
  append(...n: any[]) { this.children.push(...n) }
  setAttribute() {}
  addEventListener() {}
}
const tags = (n: Node_): string[] => [n.tag, ...n.children.flatMap(tags)]
const render = (source: string) => {
  const before = (globalThis as any).document
  ;(globalThis as any).document = { createElement: (t: string) => new Node_(t) }
  try {
    return markdown(source, (text: string) => { const s = new Node_('#text'); s.textContent = text; return [s] }) as unknown as Node_
  } finally {
    ;(globalThis as any).document = before
  }
}

test('comment formatting builds only its own elements, and markup in the text stays text', () => {
  const out = render('**Bold** and `code`\n\n- one\n  - inner\n- two\n\n```\n<b>raw</b>\n```\n\n<img src=x onerror=alert(1)>')
  const made = tags(out)
  for (const t of ['strong', 'code', 'ul', 'li', 'pre']) assert.ok(made.includes(t), t)
  assert.ok(!made.includes('img') && !made.includes('b'))
  assert.ok(out.textContent.includes('<img src=x onerror=alert(1)>') && out.textContent.includes('<b>raw</b>'))
})

test('a comment in the short-then-details style shows tables, quotes and collapsed sections', () => {
  const out = render('**Clean up?** Yes.\n\n> **The risk:** a detail.\n\n| # | Chat |\n| --- | --- |\n| 1 | a \\| b <img> |\n\n<details><summary>Mason (1)</summary>\n\n- `only 2`\n\n| A | B |\n| - | - |\n| c | d |\n\n</details>\nafter')
  const made = tags(out)
  for (const t of ['blockquote', 'table', 'th', 'td', 'details', 'summary', 'li']) assert.ok(made.includes(t), t)
  assert.equal(made.filter((t) => t === 'table').length, 2)
  assert.ok(!made.includes('img'))
  assert.ok(out.textContent.includes('a | b <img>') && out.textContent.endsWith('after'))
  assert.ok(!out.textContent.includes('details') && !out.textContent.includes('---'))
  // Anything but the one form stays text, and so does a section that never closes.
  for (const source of ['<details open><summary>x</summary>\ny\n</details>', '<details><summary>x</summary>\nno end']) assert.ok(!tags(render(source)).includes('details') && render(source).textContent.includes('<summary>'))
})

test('quotes and collapsed sections nest only so deep, and the rest stays text', () => {
  const quotes = render(`${'>'.repeat(100000)} end`)
  assert.equal(tags(quotes).filter((t) => t === 'blockquote').length, 8)
  assert.ok(quotes.textContent.endsWith('> end'))
  const folds = render(`${'<details><summary>x</summary>\n'.repeat(2000)}end\n${'</details>\n'.repeat(2000)}`)
  assert.equal(tags(folds).filter((t) => t === 'details').length, 8)
  assert.ok(folds.textContent.includes('<summary>') && folds.textContent.includes('end'))
})

const chunk = (type: string, data: Buffer) => {
  const body = Buffer.concat([Buffer.from(type), data])
  const out = Buffer.alloc(body.length + 8)
  out.writeUInt32BE(data.length, 0)
  body.copy(out, 4)
  out.writeUInt32BE(crc32(body), body.length + 4)
  return out
}
const png = (w: number, h: number) => {
  const head = Buffer.alloc(13)
  head.writeUInt32BE(w, 0)
  head.writeUInt32BE(h, 4)
  head[8] = 8
  head[9] = 6
  const rows = Buffer.alloc((w * 4 + 1) * h, 200)
  for (let y = 0; y < h; y += 1) rows[y * (w * 4 + 1)] = 0
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', head), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))])
}

test('a bot picture is sent small, and a file that is not one is left out', () => {
  const small = shrinkPng(png(256, 256), 64)!
  assert.equal(small.readUInt32BE(16), 64)
  assert.equal(small.readUInt32BE(20), 64)
  assert.ok(!shrinkPng(Buffer.from('not a picture'), 64))
})

test('an answer comment quotes the question it answered', () => {
  const ask = { kind: 'commented', id: 'q1', actor: { kind: 'bot' }, data: { text: 'Which one?', ask: { questions: [{ prompt: 'Which one?' }] } }, at: 1 }
  const reply = { kind: 'commented', id: 'a1', actor: { kind: 'owner' }, data: { text: 'Which one? → The second', answers: 'q1' }, at: 2 }
  const d = normalizeDetail({ ok: true, result: { item: { uid: 'u1', number: 1, owner: { name: 'Alpha' }, title: 'T', status: 'planned', links: [] }, events: [ask, reply] } }, 'u1')
  const answer = d.events.find((e: any) => e.id === 'a1')
  assert.deepEqual(answer.quote, ['Which one?'])
  assert.equal(answer.text, 'The second')
})

test('Copy takes the text box through the copy command, which a plugin panel is allowed', () => {
  class Box extends Node_ {
    value = ''; scrollTop = 0; press = () => {}; picked = false
    focus() {}
    select() { this.picked = true }
    addEventListener(type?: string, fn?: any) { if (type === 'click') this.press = fn }
  }
  const before = (globalThis as any).document
  let allowed = true
  const asked: string[] = []
  ;(globalThis as any).document = { createElement: (t: string) => new Box(t), execCommand: (c: string) => (asked.push(c), allowed) }
  try {
    const all = (n: any): any[] => [n, ...n.children.flatMap(all)]
    const made = all(shipwrightStart({ text: 'invented text' }))
    const area = made.find((n) => n.tag === 'textarea')
    const copy = made.find((n) => n.tag === 'button')
    const said = () => made.map((n) => n._text).join('|')
    copy.press()
    assert.deepEqual(asked, ['copy'])
    assert.ok(area.picked && said().includes('Copied.'))
    allowed = false
    copy.press()
    assert.ok(said().includes('Could not copy.'))
  } finally {
    ;(globalThis as any).document = before
  }
})
