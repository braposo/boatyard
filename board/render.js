const LANES = [
  { id: 'planned', label: 'Planned' },
  { id: 'in_progress', label: 'In progress' },
  { id: 'waiting', label: 'Waiting' },
  { id: 'needs_you', label: 'Needs you' },
  { id: 'unknown', label: 'Unknown status' }
]
const KIND = { action: 'Action', review: 'Review', unknown: 'Type unknown' }

const el = (tag, cls, text) => {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text !== undefined) n.textContent = text
  return n
}

const clock = (ms) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })

function card(item) {
  const c = el('article', 'card')
  c.setAttribute('aria-label', `Item ${item.number}, ${item.statusLabel}`)
  const top = el('div', 'card-top')
  top.append(el('span', 'id', `#${item.number}`), el('span', `kind kind-${item.kind}`, KIND[item.kind] ?? KIND.unknown))
  const title = el('h3', 'title', item.title)
  title.title = item.title
  const meta = el('dl', 'meta')
  for (const [k, v] of [['Status', item.statusLabel], ['Origin', item.origin]]) {
    meta.append(el('dt', null, k), el('dd', v === 'unknown' ? 'unknown' : null, v))
  }
  const workers = el('div', 'workers')
  if (item.workers.length === 0) {
    workers.append(el('span', 'chip chip-none', 'No linked workers'))
  } else {
    for (const w of item.workers) workers.append(el('span', 'chip', `${w.agent} · model ${w.model} · ${w.state}`))
  }
  const nums = el('ul', 'nums')
  for (const t of ['Quota: unknown', 'Tokens: unknown', 'Cost: unknown']) nums.append(el('li', 'unknown', t))
  c.append(top, title, meta, workers, nums)
  return c
}

/** `request()` resolves with the worker's `board.read` answer; nothing else supplies data. */
export function mount(root, request) {
  root.classList.add('wb')
  let active = 'planned'
  let busy = false
  let state = { phase: 'loading' } // loading | ok | error

  const head = el('header', 'head')
  const scope = el('p', 'scope', 'Portfolio Coordinator · This computer · read-only')
  const bar = el('div', 'bar')
  const fresh = el('p', 'fresh')
  fresh.setAttribute('role', 'status')
  const refresh = el('button', 'refresh', 'Refresh')
  refresh.type = 'button'
  bar.append(fresh, refresh)
  const notice = el('p', 'notice')
  notice.hidden = true
  head.append(scope, bar, notice)
  const tabs = el('div', 'tabs')
  tabs.setAttribute('role', 'tablist')
  tabs.setAttribute('aria-label', 'Lanes')
  const board = el('div', 'board')
  const message = el('div', 'message')
  root.append(head, message, tabs, board)

  function showMessage(text, tone, retry) {
    message.replaceChildren(el('p', tone, text))
    if (retry) {
      const b = el('button', 'refresh', 'Try again')
      b.type = 'button'
      b.addEventListener('click', load)
      message.append(b)
    }
    message.hidden = false
  }

  function draw() {
    refresh.disabled = busy
    tabs.replaceChildren()
    board.replaceChildren()
    tabs.hidden = board.hidden = true
    notice.hidden = true
    message.hidden = true
    if (state.phase === 'loading') {
      fresh.textContent = 'Reading board…'
      return showMessage('Reading the open items from the Orca command line…', 'info')
    }
    if (state.phase === 'error') {
      fresh.textContent = `Not updated · last attempt ${clock(state.at)}`
      return showMessage(state.message, 'error', true)
    }
    const data = state.data
    fresh.textContent = `Updated ${clock(data.fetchedAt)} · ${data.items.length} open`
    const warnings = []
    if (data.truncated) warnings.push(`Showing the first ${data.items.length} open items; more exist.`)
    if (data.countsMatch === false) warnings.push('The item count does not match the command line summary.')
    if (warnings.length) {
      notice.textContent = warnings.join(' ')
      notice.hidden = false
    }
    if (data.items.length === 0) return showMessage('No open items for the Portfolio Coordinator.', 'empty')

    const lanes = LANES.filter((l) => l.id !== 'unknown' || data.items.some((i) => i.status === 'unknown'))
    if (!lanes.some((l) => l.id === active)) active = lanes[0].id
    const buttons = {}
    const sections = {}
    tabs.hidden = board.hidden = false
    tabs.style.setProperty('--lanes', String(lanes.length))
    for (const lane of lanes) {
      const items = data.items.filter((i) => i.status === lane.id)
      const btn = el('button', 'tab')
      btn.type = 'button'
      btn.id = `tab-${lane.id}`
      btn.setAttribute('role', 'tab')
      btn.setAttribute('aria-controls', `lane-${lane.id}`)
      btn.append(el('span', 'tab-label', lane.label), el('span', 'count', String(items.length)))
      btn.addEventListener('click', () => select(lane.id))
      btn.addEventListener('keydown', (e) => {
        const i = lanes.findIndex((l) => l.id === lane.id)
        const next = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? lanes.length - 1 : null
        if (next === null) return
        e.preventDefault()
        const target = lanes[(next + lanes.length) % lanes.length].id
        select(target)
        buttons[target].focus()
      })
      buttons[lane.id] = btn
      tabs.append(btn)

      const sec = el('section', 'lane')
      sec.id = `lane-${lane.id}`
      sec.setAttribute('aria-labelledby', `head-${lane.id}`)
      const h = el('h2', 'lane-head')
      h.id = `head-${lane.id}`
      h.append(el('span', null, lane.label), el('span', 'count', String(items.length)))
      sec.append(h)
      if (items.length === 0) sec.append(el('p', 'lane-empty', `Nothing ${lane.label.toLowerCase()}.`))
      for (const it of items) sec.append(card(it))
      sections[lane.id] = sec
      board.append(sec)
    }
    function select(id) {
      active = id
      for (const lane of lanes) {
        const on = lane.id === id
        buttons[lane.id].setAttribute('aria-selected', String(on))
        buttons[lane.id].tabIndex = on ? 0 : -1
        sections[lane.id].dataset.active = String(on)
      }
    }
    select(active)
  }

  async function load() {
    if (busy) return
    busy = true
    if (state.phase !== 'ok') state = { phase: 'loading' }
    draw()
    try {
      const answer = await request()
      state =
        answer && answer.ok === true && Array.isArray(answer.items)
          ? { phase: 'ok', data: answer }
          : { phase: 'error', at: Date.now(), message: (answer && typeof answer.message === 'string' && answer.message) || 'The board could not be read.' }
    } catch {
      state = { phase: 'error', at: Date.now(), message: 'Watchbuoy could not reach its reader. It may need approval before it can run.' }
    }
    busy = false
    draw()
  }

  refresh.addEventListener('click', load)
  load()
}
