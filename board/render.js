// Finished items stay in the Done lane for this many days after Orca's completion time (`closedAt`);
// older ones move to the Archive list. The one place to change it.
export const DONE_DAYS = 3
const DAY_MS = 86400000
const ARCHIVE_PAGE = 50

const LANES = [
  { id: 'planned', label: 'Planned', empty: 'Nothing planned.' },
  { id: 'in_progress', label: 'In progress', empty: 'Nothing in progress.' },
  { id: 'waiting', label: 'Waiting', empty: 'Nothing waiting.' },
  { id: 'needs_you', label: 'Needs you', empty: 'Nothing needs you.' },
  { id: 'done', label: 'Done', empty: `Nothing finished in the last ${DONE_DAYS} days.` }
]

const el = (tag, cls, text) => {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text !== undefined) n.textContent = text
  return n
}

const clock = (ms) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
const when = (ms) => new Date(ms).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })
const finishedAt = (ms) => new Date(ms).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
const finishedOn = (ms) => new Date(ms).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' })

/** Rows of label/value; a value Orca did not give is simply not shown. */
function meta(rows) {
  const dl = el('dl', 'meta')
  for (const [k, v] of rows) if (v) dl.append(el('dt', null, k), el('dd', null, v))
  return dl
}

const names = (item, field) => [...new Set(item.workers.map((w) => w[field]).filter(Boolean))].join(', ')

function card(item) {
  const c = el('article', 'card')
  c.setAttribute('aria-label', `Item ${item.number}, ${item.statusLabel}`)
  const top = el('div', 'card-top')
  top.append(el('span', 'id', `#${item.number}`))
  if (item.kind === 'action') {
    top.append(el('span', 'kind kind-action', 'Action'))
    top.lastChild.title = 'Orca holds a question for you on this item'
  }
  const title = el('h3', 'title', item.title)
  title.title = item.title
  c.append(top, title, meta([['Bot', item.bot], ['Status', item.statusLabel], ['Origin', item.origin], ['Workspace', names(item, 'workspace')]]))
  const chips = item.workers
    .map((w) => [w.agent, w.model && `model ${w.model}`, w.state].filter(Boolean).join(' · '))
    .filter(Boolean)
  if (chips.length) {
    const workers = el('div', 'workers')
    for (const t of chips) workers.append(el('span', 'chip', t))
    c.append(workers)
  }
  return c
}

function doneCard(item) {
  const c = el('article', 'card')
  c.setAttribute('aria-label', `Item ${item.number}, ${item.outcome}`)
  const top = el('div', 'card-top')
  top.append(el('span', 'id', `#${item.number}`), el('span', `kind outcome-${item.outcome.toLowerCase()}`, item.outcome))
  const title = el('h3', 'title', item.title)
  title.title = item.title
  c.append(top, title, meta([['Bot', item.bot], ['Finished', finishedAt(item.closedAt)]]))
  return c
}

const usageWindow = (label, w) => (w ? `${label} ${Math.round(w.usedPercent)}% used${w.resetsAt ? ` · resets ${when(w.resetsAt)}` : ''}` : null)

/** One row per provider Orca reports; not tied to any item. */
function usageSection(usage) {
  const sec = el('section', 'usage')
  sec.setAttribute('aria-labelledby', 'usage-head')
  const h = el('h2', 'section-head', 'Usage')
  h.id = 'usage-head'
  sec.append(h)
  const list = el('ul', 'usage-list')
  for (const u of usage) {
    const li = el('li', 'usage-row')
    li.append(el('span', 'usage-name', u.provider))
    for (const t of [usageWindow('Session', u.session), usageWindow('Weekly', u.weekly)]) if (t) li.append(el('span', 'usage-win', t))
    list.append(li)
  }
  sec.append(list)
  return sec
}

/** Compact list of finished items older than the Done window, newest first, shown a page at a time. */
function archiveView(items) {
  const sec = el('section', 'archive')
  sec.setAttribute('aria-labelledby', 'archive-head')
  const h = el('h2', 'section-head')
  h.id = 'archive-head'
  h.append(el('span', null, 'Archive'), el('span', 'count', String(items.length)))
  sec.append(h)
  if (items.length === 0) {
    sec.append(el('p', 'lane-empty', `Nothing finished more than ${DONE_DAYS} days ago.`))
    return sec
  }
  const list = el('ul', 'archive-list')
  const more = el('button', 'refresh more')
  more.type = 'button'
  let shown = 0
  const showMore = () => {
    for (const it of items.slice(shown, shown + ARCHIVE_PAGE)) {
      const li = el('li', 'archive-row')
      const title = el('span', 'archive-title', it.title)
      title.title = it.title
      li.append(el('span', 'id', `#${it.number}`), title, el('span', 'archive-bot', it.bot), el('span', `kind outcome-${it.outcome.toLowerCase()}`, it.outcome), el('span', 'archive-date', finishedOn(it.closedAt)))
      list.append(li)
    }
    shown = Math.min(items.length, shown + ARCHIVE_PAGE)
    more.hidden = shown >= items.length
    more.textContent = `Show more (${items.length - shown} left)`
  }
  more.addEventListener('click', showMore)
  showMore()
  sec.append(list, more)
  return sec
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
  let view = 'board' // board | archive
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
  const views = el('div', 'views')
  views.setAttribute('role', 'group')
  views.setAttribute('aria-label', 'View')
  const viewButtons = {}
  for (const [id, label] of [['board', 'Board'], ['archive', 'Archive']]) {
    const b = el('button', 'view', label)
    b.type = 'button'
    b.addEventListener('click', () => {
      view = id
      if (state.phase === 'ok') draw()
    })
    viewButtons[id] = b
    views.append(b)
  }
  head.append(scope, bar, notice, views)
  const tabs = el('div', 'tabs')
  tabs.setAttribute('role', 'tablist')
  tabs.setAttribute('aria-label', 'Lanes')
  const board = el('div', 'board')
  const message = el('div', 'message')
  const archive = el('div', 'archive-wrap')
  const usage = el('div', 'usage-wrap')
  root.append(head, message, tabs, board, archive, usage)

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
    archive.replaceChildren()
    usage.replaceChildren()
    tabs.hidden = board.hidden = archive.hidden = usage.hidden = true
    views.hidden = state.phase !== 'ok'
    for (const id of Object.keys(viewButtons)) viewButtons[id].setAttribute('aria-pressed', String(view === id))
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
    const cutoff = data.fetchedAt - DONE_DAYS * DAY_MS
    const recent = data.finished.filter((i) => i.closedAt >= cutoff)
    const older = data.finished.filter((i) => i.closedAt < cutoff)
    fresh.textContent = `Updated ${clock(data.fetchedAt)} · ${data.items.length} open · ${data.bots} ${data.bots === 1 ? 'bot' : 'bots'}`
    const warnings = []
    if (data.truncated) warnings.push(`Showing the first ${data.items.length} open items; more exist.`)
    if (data.finishedTruncated) warnings.push(`Showing the newest ${data.finished.length} finished items; older ones exist.`)
    if (data.skippedBots > 0) warnings.push(`${data.skippedBots} bot(s) were not read.`)
    if (!data.finishedKnown) warnings.push('Finished items could not be read, so Done and Archive are empty.')
    if (!data.usageKnown) warnings.push('Usage could not be read.')
    if (data.hidden > 0) warnings.push(`${data.hidden} open item(s) with an unrecognised status are not shown.`)
    if (data.finishedHidden > 0) warnings.push(`${data.finishedHidden} finished item(s) without a completion time are not shown.`)
    if (data.workersRead < data.workersTotal) warnings.push('Some workers could not be read, so their model and workspace are not shown.')
    if (data.countsMatch === false || data.finishedMatch === false) warnings.push('An item count does not match the command line summary.')
    if (warnings.length) {
      notice.textContent = warnings.join(' ')
      notice.hidden = false
    }
    if (data.usage.length) {
      usage.replaceChildren(usageSection(data.usage))
      usage.hidden = false
    }
    if (view === 'archive') {
      archive.replaceChildren(archiveView(older))
      archive.hidden = false
      return
    }

    const lanes = LANES
    const buttons = {}
    const sections = {}
    tabs.hidden = board.hidden = false
    tabs.style.setProperty('--lanes', String(lanes.length))
    for (const lane of lanes) {
      const items = lane.id === 'done' ? recent : data.items.filter((i) => i.status === lane.id)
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
      if (items.length === 0) sec.append(el('p', 'lane-empty', lane.empty))
      for (const it of items) sec.append(lane.id === 'done' ? doneCard(it) : card(it))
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
