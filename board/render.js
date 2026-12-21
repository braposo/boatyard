import { LANES, ITEMS } from './data.js'

const el = (tag, cls, text) => {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text !== undefined) n.textContent = text
  return n
}

const KIND = { action: 'Action', review: 'Review' }

function card(item) {
  const c = el('article', 'card')
  c.setAttribute('aria-label', `${item.id} ${KIND[item.kind]}`)
  const top = el('div', 'card-top')
  top.append(el('span', 'id', item.id), el('span', `kind kind-${item.kind}`, KIND[item.kind]))
  const title = el('h3', 'title', item.title)
  title.title = item.title
  const meta = el('dl', 'meta')
  for (const [k, v] of [['Project', item.project], ['Workspace', item.workspace], ['Owner', item.owner], ['Origin', item.origin]]) {
    meta.append(el('dt', null, k), el('dd', null, v))
  }
  const workers = el('div', 'workers')
  if (item.workers.length === 0) {
    workers.append(el('span', 'chip chip-none', 'No workers yet (demo)'))
  } else {
    for (const w of item.workers) workers.append(el('span', 'chip', `${w.name} · ${w.model}`))
  }
  const nums = el('ul', 'nums')
  for (const t of [item.quota, item.tokens, item.cost]) nums.append(el('li', t.includes('unknown') ? 'unknown' : '', t))
  c.append(top, title, meta, workers, nums)
  return c
}

export function mount(root) {
  let active = LANES[0].id
  root.classList.add('wb')

  const banner = el('p', 'banner', 'Synthetic demo. No live data. Every figure is made up or unknown.')
  const tabs = el('div', 'tabs')
  tabs.setAttribute('role', 'tablist')
  tabs.setAttribute('aria-label', 'Lanes')
  const board = el('div', 'board')
  root.append(banner, tabs, board)

  const sections = {}
  const buttons = {}
  for (const lane of LANES) {
    const items = ITEMS.filter((i) => i.lane === lane.id)
    const btn = el('button', 'tab')
    btn.type = 'button'
    btn.id = `tab-${lane.id}`
    btn.setAttribute('role', 'tab')
    btn.setAttribute('aria-controls', `lane-${lane.id}`)
    btn.append(el('span', 'tab-label', lane.label), el('span', 'count', String(items.length)))
    btn.addEventListener('click', () => select(lane.id))
    btn.addEventListener('keydown', (e) => {
      const i = LANES.findIndex((l) => l.id === lane.id)
      const next = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? LANES.length - 1 : null
      if (next === null) return
      e.preventDefault()
      const target = LANES[(next + LANES.length) % LANES.length].id
      select(target)
      buttons[target].focus()
    })
    buttons[lane.id] = btn
    tabs.append(btn)

    const sec = el('section', 'lane')
    sec.id = `lane-${lane.id}`
    sec.setAttribute('aria-labelledby', `head-${lane.id}`)
    const head = el('h2', 'lane-head')
    head.id = `head-${lane.id}`
    head.append(el('span', null, lane.label), el('span', 'count', String(items.length)))
    sec.append(head)
    for (const it of items) sec.append(card(it))
    sections[lane.id] = sec
    board.append(sec)
  }

  function select(id) {
    active = id
    for (const lane of LANES) {
      const on = lane.id === id
      buttons[lane.id].setAttribute('aria-selected', String(on))
      buttons[lane.id].tabIndex = on ? 0 : -1
      sections[lane.id].dataset.active = String(on)
    }
  }
  select(active)
}
