import { botsView } from './bots.js'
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

const clock = (ms) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
const when = (ms) => new Date(ms).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })
const finishedAt = (ms) => new Date(ms).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
const dayKey = (ms) => {
  const d = new Date(ms)
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`
}
/** "Today", "Yesterday", else the day (with the year only when it is not this year). */
function dayLabel(ms, now) {
  if (dayKey(ms) === dayKey(now)) return 'Today'
  if (dayKey(ms) === dayKey(now - DAY_MS)) return 'Yesterday'
  const sameYear = new Date(ms).getFullYear() === new Date(now).getFullYear()
  return new Date(ms).toLocaleDateString([], sameYear ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' })
}

/** Same name, same colour: a small dot hue from the bot's name, so you can scan by bot. */
function botTag(name) {
  const tag = el('span', 'bot')
  let h = 0
  for (const ch of String(name)) h = (h * 31 + ch.charCodeAt(0)) % 360
  tag.style.setProperty('--bot-hue', String(h))
  tag.title = `Bot: ${name}`
  tag.append(el('span', 'bot-dot'), el('span', 'bot-name', name))
  return tag
}

/** One compact line under a title. A value Orca did not give is simply not shown. */
function metaLine(parts) {
  const p = el('p', 'meta-line')
  for (const n of parts) if (n) p.append(n)
  return p
}
const text = (cls, v) => (v ? el('span', cls, v) : null)

/** A worker as one line: state dot, agent and model, state, workspace. */
function workerLine(w, tag = 'div') {
  const line = el(tag, 'worker')
  const st = String(w.state || '').toLowerCase().replace(/[^a-z0-9]+/g, '-')
  const dot = el('span', `state-dot state-${st || 'none'}`)
  dot.setAttribute('aria-hidden', 'true')
  line.append(dot)
  line.append(el('span', 'worker-name', [w.agent, w.model].filter(Boolean).join(' ') || 'Worker'))
  if (w.state) line.append(el('span', 'worker-state', w.state))
  if (w.workspace) line.append(el('span', 'worker-ws', w.workspace))
  return line
}

/** The title is the card's one control: a real button whose hit area covers the whole card. */
function openTitle(item, onOpen) {
  const h = el('h3', 'title')
  const b = el('button', 'title-btn', item.title)
  b.type = 'button'
  b.title = item.title
  b.dataset.uid = item.id
  b.setAttribute('aria-label', `Open item ${item.number}: ${item.title}`)
  b.addEventListener('click', () => onOpen(item, b))
  h.append(b)
  return h
}

/** Open work: title first, one meta line (bot, origin, number), then workers. Status is the lane's job. */
function card(item, onOpen) {
  const asks = item.kind === 'action'
  const c = el('article', `card${asks ? ' card-action' : ''}`)
  c.setAttribute('aria-label', `Item ${item.number}, ${item.statusLabel}`)
  const badge = asks ? text('badge badge-action', 'Question') : null
  if (badge) badge.title = 'Orca holds a question for you on this item'
  c.append(openTitle(item, onOpen), metaLine([botTag(item.bot), text('origin', item.origin), badge, el('span', 'id', `#${item.number}`)]))
  if (item.workers.length) {
    const workers = el('div', 'workers')
    for (const w of item.workers) workers.append(workerLine(w))
    c.append(workers)
  }
  return c
}

/** Finished work is quieter: no status (the lane says it), only a cancelled mark. */
function doneCard(item, onOpen) {
  const c = el('article', 'card card-done')
  c.setAttribute('aria-label', `Item ${item.number}, ${item.outcome}`)
  const cancelled = item.outcome.toLowerCase() === 'cancelled'
  c.append(openTitle(item, onOpen), metaLine([botTag(item.bot), cancelled ? text('badge', item.outcome) : null, text('origin', finishedAt(item.closedAt)), el('span', 'id', `#${item.number}`)]))
  return c
}

/** One small meter: label and percent, a bar, then when it resets. */
function meter(label, name, w) {
  const pct = Math.max(0, Math.min(100, Math.round(w.usedPercent)))
  const cell = el('div', `meter${pct >= 90 ? ' meter-high' : ''}`)
  cell.append(el('p', 'meter-head', label), el('span', 'meter-pct', `${pct}%`))
  const track = el('div', 'meter-track')
  track.setAttribute('role', 'meter')
  track.setAttribute('aria-label', `${name} ${label.toLowerCase()} used`)
  track.setAttribute('aria-valuemin', '0')
  track.setAttribute('aria-valuemax', '100')
  track.setAttribute('aria-valuenow', String(pct))
  const fill = el('div', 'meter-fill')
  fill.style.setProperty('--pct', String(pct))
  track.append(fill)
  cell.append(track)
  if (w.resetsAt) cell.append(el('p', 'meter-reset', `Resets ${when(w.resetsAt)}`))
  return cell
}

/** A strip with one block per provider Orca reports; not tied to any item. */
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
    const meters = el('div', 'meters')
    if (u.session) meters.append(meter('Session', u.provider, u.session))
    if (u.weekly) meters.append(meter('Weekly', u.provider, u.weekly))
    li.append(meters)
    list.append(li)
  }
  sec.append(list)
  return sec
}

/** Finished items older than the Done window as an aligned list, grouped by day, newest first, a page at a time. */
function archiveView(items, onOpen, now) {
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
  const cols = el('div', 'archive-cols')
  cols.setAttribute('aria-hidden', 'true')
  for (const t of ['Item', 'Title', 'Bot', 'Outcome', 'Finished']) cols.append(el('span', null, t))
  const groups = el('div', 'archive-groups')
  const more = el('button', 'btn more')
  more.type = 'button'
  let shown = 0
  let lastKey = null
  let list = null
  const showMore = () => {
    for (const it of items.slice(shown, shown + ARCHIVE_PAGE)) {
      const key = dayKey(it.closedAt)
      if (key !== lastKey) {
        lastKey = key
        const group = el('section', 'archive-group')
        const gh = el('h3', 'group-head', dayLabel(it.closedAt, now))
        list = el('ul', 'archive-list')
        group.append(gh, list)
        groups.append(group)
      }
      const li = el('li', 'archive-item')
      const row = el('button', 'archive-row')
      row.type = 'button'
      row.dataset.uid = it.id
      row.setAttribute('aria-label', `Open item ${it.number}: ${it.title}`)
      row.addEventListener('click', () => onOpen(it, row))
      const title = el('span', 'archive-title', it.title)
      title.title = it.title
      const sub = el('span', 'archive-sub')
      const cancelled = it.outcome.toLowerCase() === 'cancelled'
      sub.append(botTag(it.bot), el('span', cancelled ? 'badge' : 'outcome-quiet', it.outcome))
      row.append(el('span', 'id', `#${it.number}`), title, sub, el('span', 'archive-date', clock(it.closedAt)))
      li.append(row)
      list.append(li)
    }
    shown = Math.min(items.length, shown + ARCHIVE_PAGE)
    more.hidden = shown >= items.length
    more.textContent = `Show more (${items.length - shown} left)`
  }
  more.addEventListener('click', showMore)
  showMore()
  sec.append(cols, groups, more)
  return sec
}

const eventLabel = (e) => (e.kind === 'comment' ? 'commented' : e.kind === 'status' ? (e.from && e.to ? `${e.from} → ${e.to}` : e.to ? `status ${e.to}` : 'status changed') : e.kind === 'created' ? 'created the item' : 'edited')
const GITHUB_PR = /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/pull\/[0-9]+$/

/** One item's real fields, as read on demand. A field Orca did not give is not shown. */
function detailView(d, { openExternal, onNote, onShow }) {
  const sec = el('article', 'detail')
  const head = el('header', 'detail-head')
  const top = el('div', 'card-top')
  top.append(el('span', 'id', `#${d.number}`))
  if (d.statusLabel) top.append(el('span', `badge${d.statusLabel === 'Done' || d.statusLabel === 'Cancelled' ? ' badge-quiet' : ''}`, d.statusLabel))
  head.append(top, el('h2', 'detail-title', d.title), metaLine([botTag(d.bot), d.createdAt ? text('origin', `Created ${finishedAt(d.createdAt)}`) : null, d.closedAt ? text('origin', `Finished ${finishedAt(d.closedAt)}`) : null]))
  sec.append(head)

  // Actions together: pull requests, then Show workspace.
  const prs = d.prs.filter((p) => GITHUB_PR.test(p.url))
  const actions = el('div', 'actions')
  for (const p of prs) {
    const b = el('button', 'btn pr', `Open ${p.ref || `pull request${p.number ? ` #${p.number}` : ''}`} on GitHub`)
    b.type = 'button'
    if (p.state) b.title = `Pull request ${p.state}`
    b.addEventListener('click', () => {
      Promise.resolve()
        .then(() => (openExternal ? openExternal(p.url) : Promise.reject(new Error('unavailable'))))
        .then((r) => onNote(r && r.opened === false ? 'The link was not opened.' : ''), () => onNote('The link could not be opened.'))
    })
    actions.append(b)
  }
  for (const w of d.workers) {
    if (w.canOpen === true && onShow) {
      const b = el('button', 'btn pr', 'Show workspace')
      b.type = 'button'
      b.setAttribute('aria-label', `Show workspace${w.workspace ? ` ${w.workspace}` : ''}`)
      if (w.workspace) b.title = w.workspace
      b.addEventListener('click', () => onShow(w.ref))
      actions.append(b)
    }
  }
  if (actions.children.length) sec.append(actions)

  const block = (heading, node, cls = '') => {
    const s = el('section', `detail-block${cls}`)
    s.append(el('h3', 'section-head', heading), node)
    sec.append(s)
  }
  if (d.doneMeans) block('Done means', el('p', 'detail-text', d.doneMeans), ' callout')
  if (d.description) block('Description', el('p', 'detail-text', d.description))
  if (d.workers.length) {
    const list = el('ul', 'detail-list')
    for (const w of d.workers) {
      const li = el('li', 'detail-row')
      li.append(workerLine(w))
      if (w.title) li.append(el('span', 'detail-sub', w.title))
      list.append(li)
    }
    block('Workers', list)
  }
  if (d.events.length) {
    const list = el('ol', 'timeline')
    for (const e of d.events) {
      const li = el('li', 'event')
      const headLine = el('p', 'event-head')
      headLine.append(...[e.actor ? el('strong', 'event-actor', e.actor) : null, el('span', null, eventLabel(e)), el('span', 'event-at', finishedAt(e.at))].filter(Boolean))
      li.append(headLine)
      if (e.text) li.append(el('p', 'detail-text', e.text))
      list.append(li)
    }
    block(d.eventsTotal > d.events.length ? `Recent activity (newest ${d.events.length} of ${d.eventsTotal})` : 'Recent activity', list)
  }
  return sec
}

const withTimeout = (p, ms) =>
  new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(Object.assign(new Error('timeout'), { timedOut: true })), ms)
    p.then((v) => (clearTimeout(t), resolve(v)), (e) => (clearTimeout(t), reject(e)))
  })

/** `request()` resolves with the worker's `board.read` answer; nothing else supplies data. */
export function mount(root, request, { timeoutMs = 30000, openExternal } = {}) {
  root.classList.add('wb')
  let active = 'planned'
  let view = 'board' // board | archive | bots
  let busy = false
  let detail = null // { item, phase: loading | ok | error, data?, message?, note? } while one item is open
  let state = { phase: 'loading' } // loading | ok | error
  const draft = {} // Design a bot form text, kept in memory between redraws

  const head = el('header', 'head')
  const info = el('div', 'head-info')
  const scope = el('p', 'scope', 'All bots · This computer · read-only')
  const fresh = el('p', 'fresh')
  fresh.setAttribute('role', 'status')
  info.append(scope, fresh)
  const refresh = el('button', 'refresh', 'Refresh')
  refresh.type = 'button'
  const notice = el('p', 'notice')
  notice.hidden = true
  const views = el('div', 'views')
  views.setAttribute('role', 'group')
  views.setAttribute('aria-label', 'View')
  const viewButtons = {}
  for (const [id, label] of [['board', 'Board'], ['archive', 'Archive'], ['bots', 'Bots']]) {
    const b = el('button', 'view', label)
    b.type = 'button'
    b.addEventListener('click', () => {
      view = id
      if (state.phase === 'ok') draw()
    })
    viewButtons[id] = b
    views.append(b)
  }
  head.append(info, refresh, views, notice)
  const tabs = el('div', 'tabs')
  tabs.setAttribute('role', 'tablist')
  tabs.setAttribute('aria-label', 'Lanes')
  const board = el('div', 'board')
  const message = el('div', 'message')
  const archive = el('div', 'archive-wrap')
  const botsBox = el('div', 'bots-wrap')
  const usage = el('div', 'usage-wrap')
  const back = el('button', 'btn back')
  back.type = 'button'
  back.hidden = true
  const detailBox = el('div', 'detail-wrap')
  detailBox.hidden = true
  root.append(head, back, message, usage, tabs, board, archive, botsBox, detailBox)

  function showMessage(text, tone, retry) {
    message.replaceChildren(el('p', tone, text))
    if (tone === 'info') {
      const sk = el('div', 'skeleton')
      sk.setAttribute('aria-hidden', 'true')
      sk.append(el('span'), el('span'), el('span'))
      message.append(sk)
    }
    if (retry) {
      const b = el('button', 'refresh', 'Try again')
      b.type = 'button'
      b.addEventListener('click', load)
      message.append(b)
    }
    message.hidden = false
  }

  let detailSeq = 0
  function openItem(it, trigger) {
    detail = { item: it, phase: 'loading', trigger }
    const seq = (detailSeq += 1)
    if (typeof window !== 'undefined' && window.scrollTo) window.scrollTo(0, 0)
    draw()
    withTimeout(Promise.resolve().then(() => request('item.read', { uid: it.id })), timeoutMs).then(
      (a) => {
        if (!detail || seq !== detailSeq) return
        detail = a && a.ok === true && a.item && a.item.id === it.id ? { ...detail, phase: 'ok', data: a.item } : { ...detail, phase: 'error', message: (a && typeof a.message === 'string' && a.message) || 'The item could not be read.' }
        draw()
      },
      (e) => {
        if (!detail || seq !== detailSeq) return
        detail = { ...detail, phase: 'error', message: e && e.timedOut ? 'Reading the item took too long. Try again.' : 'The item could not be read.' }
        draw()
      }
    )
  }
  function closeItem() {
    if (!detail) return
    const trigger = detail.trigger
    detail = null
    detailSeq += 1
    draw()
    if (trigger && typeof trigger.focus === 'function') trigger.focus()
  }
  back.addEventListener('click', closeItem)
  if (typeof document.addEventListener === 'function') document.addEventListener('keydown', (e) => e.key === 'Escape' && detail && closeItem())

  function drawDetail() {
    tabs.hidden = board.hidden = archive.hidden = botsBox.hidden = usage.hidden = views.hidden = true
    notice.hidden = true
    message.hidden = true
    back.hidden = false
    back.textContent = `← Back to ${view === 'archive' ? 'Archive' : view === 'bots' ? 'Bots' : 'Board'}`
    detailBox.hidden = false
    const { item, phase } = detail
    if (phase === 'loading') return void detailBox.replaceChildren(el('p', 'info', `Reading item #${item.number}…`))
    if (phase === 'error') {
      const box = el('div', 'message')
      box.append(el('p', 'error', detail.message))
      const retry = el('button', 'refresh', 'Try again')
      retry.type = 'button'
      retry.addEventListener('click', () => openItem(item, detail.trigger))
      box.append(retry)
      return void detailBox.replaceChildren(box)
    }
    const note = el('p', 'notice')
    note.setAttribute('role', 'status')
    note.hidden = !detail.note
    note.textContent = detail.note || ''
    const setNote = (t) => {
      note.textContent = t
      note.hidden = !t
      detail.note = t
    }
    detailBox.replaceChildren(note, detailView(detail.data, { openExternal, onShow: (ref) => Promise.resolve().then(() => request('workspace.open', { uid: detail.item.id, ref })).then((a) => setNote(a && a.ok === true ? '' : (a && a.message) || 'The workspace could not be shown.'), () => setNote('The workspace could not be shown.')), onNote: (t) => { note.textContent = t; note.hidden = !t; detail.note = t } }))
    if (typeof back.focus === 'function') back.focus()
  }

  function draw() {
    refresh.disabled = busy
    back.hidden = true
    detailBox.hidden = true
    if (detail && state.phase === 'ok') {
      drawDetail()
      return
    }
    detail = null
    tabs.replaceChildren()
    board.replaceChildren()
    archive.replaceChildren()
    botsBox.replaceChildren()
    usage.replaceChildren()
    tabs.hidden = board.hidden = archive.hidden = botsBox.hidden = usage.hidden = true
    views.hidden = state.phase !== 'ok'
    for (const id of Object.keys(viewButtons)) viewButtons[id].setAttribute('aria-pressed', String(view === id))
    notice.hidden = true
    message.hidden = true
    if (state.phase === 'loading') {
      fresh.textContent = 'Updating…'
      return showMessage('Reading the board…', 'info')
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
    if (view === 'bots') {
      botsBox.replaceChildren(botsView({ data, now: data.fetchedAt, request, openExternal, onOpen: openItem, draft }))
      botsBox.hidden = false
      return
    }
    if (view === 'archive') {
      archive.replaceChildren(archiveView(older, openItem, data.fetchedAt))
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
      btn.append(el('span', 'tab-label', lane.label), el('span', `count${lane.id === 'needs_you' && items.length > 0 ? ' count-alert' : ''}`, String(items.length)))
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
      sec.dataset.lane = lane.id
      sec.id = `lane-${lane.id}`
      sec.setAttribute('aria-labelledby', `head-${lane.id}`)
      const h = el('h2', 'lane-head')
      h.id = `head-${lane.id}`
      h.append(el('span', null, lane.label), el('span', `count${lane.id === 'needs_you' && items.length > 0 ? ' count-alert' : ''}`, String(items.length)))
      sec.append(h)
      if (items.length === 0) sec.append(el('p', 'lane-empty', lane.empty))
      for (const it of items) sec.append(lane.id === 'done' ? doneCard(it, openItem) : card(it, openItem))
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
      const answer = await withTimeout(Promise.resolve().then(() => request('board.read')), timeoutMs)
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
