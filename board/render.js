const LANES = [
  { id: 'planned', label: 'Planned' },
  { id: 'in_progress', label: 'In progress' },
  { id: 'waiting', label: 'Waiting' },
  { id: 'needs_you', label: 'Needs you' },
  { id: 'unknown', label: 'Unknown status' }
]
// Action = Orca holds a question for you on a Needs you item. Orca has no real signal for
// "review", so it is never shown; everything else is honestly unknown.
const KIND = { action: 'Action', unknown: 'Type unknown' }

const el = (tag, cls, text) => {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text !== undefined) n.textContent = text
  return n
}

const clock = (ms) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
const when = (ms) => new Date(ms).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })
const win = (label, w) => (w ? `${label} ${Math.round(w.usedPercent)}%${w.resetsAt ? ` (resets ${when(w.resetsAt)})` : ''}` : null)

/** Real provider quota for each agent the card's workers ran on; unknown when Orca gives none. */
function quotaLines(item, quota) {
  const agents = [...new Set(item.workers.map((w) => w.agent))]
  if (agents.length === 0) return ['Quota: unknown']
  return agents.map((a) => {
    const q = quota[a]
    const parts = q ? [win('session', q.session), win('week', q.weekly)].filter(Boolean) : []
    return parts.length ? `Quota ${a}: ${parts.join(' · ')}` : `Quota ${a}: unknown`
  })
}

/** The workspaces the card's workers ran in; unknown when Orca names none. */
function workspaceText(item) {
  const names = [...new Set(item.workers.map((w) => w.workspace).filter((n) => n !== 'unknown'))]
  return names.length ? names.join(', ') : 'unknown'
}

function card(item, quota) {
  const c = el('article', 'card')
  c.setAttribute('aria-label', `Item ${item.number}, ${item.statusLabel}`)
  const top = el('div', 'card-top')
  top.append(el('span', 'id', `#${item.number}`), el('span', `kind kind-${item.kind}`, KIND[item.kind] ?? KIND.unknown))
  if (item.kind === 'action') top.lastChild.title = 'Orca holds a question for you on this item'
  const title = el('h3', 'title', item.title)
  title.title = item.title
  const meta = el('dl', 'meta')
  for (const [k, v] of [['Bot', item.bot], ['Status', item.statusLabel], ['Origin', item.origin], ['Workspace', workspaceText(item)]]) {
    meta.append(el('dt', null, k), el('dd', v === 'unknown' ? 'unknown' : null, v))
  }
  const workers = el('div', 'workers')
  if (item.workers.length === 0) {
    workers.append(el('span', 'chip chip-none', 'No linked workers'))
  } else {
    for (const w of item.workers) workers.append(el('span', 'chip', `${w.agent} · model ${w.model} · ${w.state}`))
  }
  const nums = el('ul', 'nums')
  for (const t of quotaLines(item, quota)) nums.append(el('li', t.endsWith('unknown') ? 'unknown' : null, t))
  // Orca records no tokens or cost per worker or item.
  for (const t of ['Tokens: unknown', 'Cost: unknown']) nums.append(el('li', 'unknown', t))
  c.append(top, title, meta, workers, nums)
  return c
}

const withTimeout = (p, ms) =>
  new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(Object.assign(new Error('timeout'), { timedOut: true })), ms)
    p.then((v) => (clearTimeout(t), resolve(v)), (e) => (clearTimeout(t), reject(e)))
  })

/** `request()` resolves with the worker's `board.read` answer; nothing else supplies data. */
export function mount(root, request, { timeoutMs = 30000 } = {}) {
  root.classList.add('wb')
  let active = 'planned'
  let busy = false
  let state = { phase: 'loading' } // loading | ok | error

  const head = el('header', 'head')
  const scope = el('p', 'scope', 'All bots · This computer · read-only')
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
    fresh.textContent = `Updated ${clock(data.fetchedAt)} · ${data.items.length} open · ${data.bots} ${data.bots === 1 ? 'bot' : 'bots'}`
    const warnings = []
    if (data.truncated) warnings.push(`Showing the first ${data.items.length} open items; more exist.`)
    if (data.skippedBots > 0) warnings.push(`${data.skippedBots} bot(s) were not read.`)
    if (!data.quotaKnown) warnings.push('Quota could not be read, so it shows unknown.')
    if (data.workersRead < data.workersTotal) warnings.push('Some workers could not be read, so their model and workspace show unknown.')
    if (data.countsMatch === false) warnings.push('The item count does not match the command line summary.')
    if (warnings.length) {
      notice.textContent = warnings.join(' ')
      notice.hidden = false
    }
    if (data.items.length === 0) return showMessage('No open items for any bot.', 'empty')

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
      for (const it of items) sec.append(card(it, data.quota))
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
      const answer = await withTimeout(Promise.resolve().then(request), timeoutMs)
      state =
        answer && answer.ok === true && Array.isArray(answer.items)
          ? { phase: 'ok', data: answer }
          : { phase: 'error', at: Date.now(), message: (answer && typeof answer.message === 'string' && answer.message) || 'The board could not be read.' }
    } catch (e) {
      state = {
        phase: 'error',
        at: Date.now(),
        message: e && e.timedOut ? 'Reading the board took too long. Try again.' : 'Watchbuoy could not reach its reader. It may need approval before it can run.'
      }
    }
    busy = false
    try {
      draw()
    } catch {
      // A render failure must never leave the screen on Reading with Refresh disabled.
      state = { phase: 'error', at: Date.now(), message: 'The board could not be shown. Try again.' }
      draw()
    }
  }

  refresh.addEventListener('click', load)
  load()
}
