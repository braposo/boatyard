// Comment formatting: paragraphs, headings, lists, bold, inline and fenced code. Item text is
// untrusted, so it only ever becomes text inside elements built here, never markup. Links are left to
// the caller's `inline`, which applies the page's own link rules.
const el = (tag, cls, text) => {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text !== undefined) n.textContent = text
  return n
}

const BULLET = /^(\s*)[-*•]\s+(.*)$/
const NUMBER = /^(\s*)(\d{1,3})[.)]\s+(.*)$/
const HEADING = /^#{1,6}\s+(.*)$/
const FENCE = /^\s*```/
// Code first, so stars inside it stay as they are.
const SPAN = /`([^`\n]+)`|\*\*(?=\S)((?:[^*\n]|\*(?!\*))+?)\*\*/g

function spans(str, inline) {
  const parts = []
  let last = 0
  for (const m of str.matchAll(SPAN)) {
    if (m.index > last) parts.push(...inline(str.slice(last, m.index)))
    if (m[1] !== undefined) parts.push(el('code', '', m[1]))
    else {
      const b = el('strong')
      b.append(...spans(m[2], inline))
      parts.push(b)
    }
    last = m.index + m[0].length
  }
  if (last < str.length) parts.push(...inline(str.slice(last)))
  return parts
}

/** The blocks of a comment as elements. `inline(text)` returns the nodes for a run of plain text. */
export function markdown(source, inline) {
  const box = el('div', 'md')
  let para = []
  const lists = [] // { indent, node }, innermost last
  const flush = () => {
    if (!para.length) return
    const p = el('p')
    p.append(...spans(para.join('\n'), inline))
    box.append(p)
    para = []
  }
  const item = (indent, ordered, start, body) => {
    flush()
    while (lists.length && lists.at(-1).indent > indent) lists.pop()
    let top = lists.at(-1)
    if (!top || indent > top.indent || (indent === top.indent && top.ordered !== ordered)) {
      if (top && indent === top.indent) lists.pop()
      const node = el(ordered ? 'ol' : 'ul')
      if (ordered && start > 1) node.setAttribute('start', String(start))
      const parent = lists.at(-1)?.last
      ;(parent ?? box).append(node)
      top = { indent, ordered, node, last: null }
      lists.push(top)
    }
    const li = el('li')
    li.append(...spans(body, inline))
    top.node.append(li)
    top.last = li
  }
  const lines = String(source).replace(/\r\n?/g, '\n').split('\n')
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    if (FENCE.test(line)) {
      flush()
      lists.length = 0
      const code = []
      while ((i += 1) < lines.length && !FENCE.test(lines[i])) code.push(lines[i])
      const pre = el('pre')
      pre.append(el('code', '', code.join('\n')))
      box.append(pre)
      continue
    }
    const bullet = BULLET.exec(line)
    const number = bullet ? null : NUMBER.exec(line)
    const heading = HEADING.exec(line)
    if (bullet) item(bullet[1].length, false, 1, bullet[2])
    else if (number) item(number[1].length, true, Number(number[2]), number[3])
    else if (!line.trim()) flush()
    else if (heading) {
      flush()
      lists.length = 0
      const p = el('p', 'md-head')
      p.append(...spans(heading[1], inline))
      box.append(p)
    } else if (lists.length && /^\s/.test(line)) {
      // An indented line carries on the list entry above it.
      lists.at(-1).last.append(...spans(`\n${line.trim()}`, inline))
    } else {
      lists.length = 0
      para.push(line)
    }
  }
  flush()
  return box
}
