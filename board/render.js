import { botsView } from './bots.js'
import { botPageView } from './botpage.js'
import { createStatusView, usageProblems } from './statusview.js'
import { applicable, clearSelection, createSelection, forArchive, forBoard, matches } from './filter.mjs'
import { filterBar } from './filterbar.js'
import { friendlyModel, projectPills, providerName } from './names.js'
// Finished items stay in the Done list for this many days after Orca's completion time (`closedAt`);
// older ones move to the Archive list. The one place to change it.
export const DONE_DAYS = 3
const DAY_MS = 86400000
const ARCHIVE_PAGE = 50
// Rows of the Done list before "Show 10 more": fewer in the narrow sidebar, matching board.css.
const DONE_ROWS = 10
const DONE_ROWS_NARROW = 5
const NARROW_PX = 760
// Orca raises no event when a chat closes or goes quiet, so an open Status page also reads on a timer.
const STATUS_EVERY_MS = 60000

const LANES = [
  { id: 'planned', label: 'Planned', empty: 'Nothing planned.' },
  { id: 'in_progress', label: 'In progress', short: 'Active', empty: 'Nothing in progress.' },
  { id: 'waiting', label: 'Waiting', empty: 'Nothing waiting.' },
  { id: 'needs_you', label: 'Needs you', empty: 'Nothing needs you.' }
]

const el = (tag, cls, text) => {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text !== undefined) n.textContent = text
  return n
}

const clock = (ms) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
const countLine = (n, b, at) => `Updated ${clock(at)} · ${n} open · ${b} ${b === 1 ? 'bot' : 'bots'}`
/** The status line. Board and Archive count what they show; the Bots tab still counts every bot. */
function headline(data, view) {
  const src = view === 'board' || view === 'archive' ? forBoard(data) : data
  return countLine(src.items.length, src.bots, data.fetchedAt)
}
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

/** A worker on two lines: state dot, state and model; then its workspace. */
function workerLine(w, tag = 'div') {
  const line = el(tag, 'worker')
  const st = String(w.state || '').toLowerCase().replace(/[^a-z0-9]+/g, '-')
  const dot = el('span', `state-dot state-${st || 'none'}`)
  dot.setAttribute('aria-hidden', 'true')
  const first = el('span', 'worker-first')
  first.append(dot)
  if (w.state) first.append(el('span', 'worker-state', w.state.charAt(0).toUpperCase() + w.state.slice(1)))
  first.append(el('span', 'worker-name', friendlyModel(w.agent, w.model)))
  line.append(first)
  if (w.workspace) line.append(el('span', 'worker-ws', w.workspace))
  return line
}

/** The bot's pill and the project's, side by side. */
function itemTags(item) {
  const tags = el('span', 'tags')
  tags.append(botTag(item.bot))
  tags.append(...projectPills(item))
  return tags
}

/** The title is the card's one control: a real button whose hit area covers the whole card. */
function openTitle(item, onOpen) {
  const h = el('h3', 'title')
  const b = el('button', 'title-btn', item.name ?? item.title)
  b.type = 'button'
  b.title = item.title
  b.dataset.uid = item.id
  b.setAttribute('aria-label', `Open item ${item.number}: ${item.title}`)
  b.addEventListener('click', () => onOpen(item, b))
  h.append(b)
  return h
}

/** Title and number share a line, so the number never drops to a line of its own. */
function cardHead(item, onOpen) {
  const head = el('div', 'card-head')
  head.append(openTitle(item, onOpen), el('span', 'id', `#${item.number}`))
  return head
}

/** Open work: title first, then one meta line (bot, project, provider). Status is the lane's job; the
 *  chat and the workers are on the item's own page. */
function card(item, onOpen) {
  const asks = item.kind === 'action'
  const c = el('article', `card${asks ? ' card-action' : ''}`)
  c.setAttribute('aria-label', `Item ${item.number}, ${item.statusLabel}`)
  const badge = asks ? text('badge badge-action', 'Question') : null
  if (badge) badge.title = 'Orca holds a question for you on this item'
  const names = (item.providers ?? []).map(providerName)
  const provider = names.length ? text('provider-pill', names.join(' + ')) : null
  if (provider) provider.title = `AI provider: ${names.join(', ')}`
  c.append(cardHead(item, onOpen), metaLine([itemTags(item), badge, provider]))
  return c
}

/** A done item no worker reported completing. Cancelled items are never marked. */
const noProofMark = (item) => (item.proof === false ? el('span', 'noproof', 'No proof') : null)

const percent = (w) => Math.max(0, Math.min(100, Math.round(w.usedPercent)))
const exact = (ms) => new Date(ms).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

/** How far off a time is: "in 45m", "in 3h 10m", "in 1d 6h", "in 4d"; "now" once it has passed. */
export function until(at, now) {
  const min = Math.ceil((at - now) / 60000)
  if (min <= 0) return 'now'
  if (min < 60) return `in ${min}m`
  const h = Math.floor(min / 60)
  if (h < 24) return min % 60 ? `in ${h}h ${min % 60}m` : `in ${h}h`
  const d = Math.floor(h / 24)
  return d < 2 && h % 24 ? `in ${d}d ${h % 24}h` : `in ${d}d`
}

/** Small bars for one window's recent readings (latest per hour or day; a gap is a stub), then the pace.
 *  With too little data it says so; it never guesses. */
function trendBlock(name, label, t, perDay) {
  const box = el('div', 'trend')
  const readings = t && Array.isArray(t.bars) ? t.bars : []
  const real = readings.filter((b) => b !== null).length
  const spark = el('div', 'spark')
  if (real < 2) spark.className = 'spark spark-empty'
  else {
    spark.setAttribute('role', 'img')
    spark.setAttribute('aria-label', `${name} ${label.toLowerCase()} used, ${t.label.toLowerCase()}: ${readings.map((b) => (b === null ? 'no reading' : `${b}%`)).join(', ')}`)
    for (const b of readings) {
      const bar = el('span', b === null ? 'spark-bar spark-gap' : 'spark-bar')
      bar.style.setProperty('--h', String(b === null ? 0 : Math.max(2, b)))
      spark.append(bar)
    }
  }
  let line = 'Not enough data yet.'
  if (t && t.verdict === 'full') line = 'Used up.'
  else if (t && ['steady', 'runs-out', 'lasts'].includes(t.verdict)) {
    const rate = perDay ? t.pace * 24 : t.pace
    line = `${rate < 1 ? 'Under 1' : `About ${Math.round(rate)}`}% ${perDay ? 'a day' : 'an hour'}.`
  }
  // The label and bar space are always there, so the two windows line up.
  box.append(el('p', 'trend-label', (t && t.label) || (perDay ? 'Last 14 days' : 'Last 24 hours')), spark, el('p', 'trend-text', line))
  return box
}

/** One provider's card: a line per window with how much is used and when it resets, and a warning only
 *  when a window is used up or will run out first. The whole card opens its history. `ticks` collects
 *  the functions that rewrite the relative times. */
function usageCard(u, tr, open, ticks, now) {
  const details = el('details', 'usage-more')
  details.open = open.has(u.provider)
  details.addEventListener('toggle', () => (details.open ? open.add(u.provider) : open.delete(u.provider)))
  const summary = el('summary', 'usage-summary')
  summary.id = `usage-${u.provider}`
  const name = el('span', 'usage-name', u.provider)
  const chev = el('span', 'usage-chev')
  chev.setAttribute('aria-hidden', 'true')
  const top = el('span', 'usage-top')
  top.append(name, chev)
  summary.append(top)
  const said = [] // the screen reader label, one part per line and warning
  const alerts = []
  const trends = el('div', 'trends')
  for (const [key, label, w] of [['session', 'Session', u.session], ['weekly', 'Week', u.weekly]]) {
    if (!w) continue
    const t = tr ? tr[key] : null
    const used = percent(w)
    const out = used === 100
    const runsOut = !out && t && t.verdict === 'runs-out' && t.runsOutAt ? t.runsOutAt : null
    const row = el('span', `usage-line${out ? ' is-out' : runsOut ? ' is-warn' : ''}`)
    const track = el('span', 'meter-track')
    track.setAttribute('role', 'meter')
    track.setAttribute('aria-label', `${u.provider} ${label.toLowerCase()} used`)
    track.setAttribute('aria-valuemin', '0')
    track.setAttribute('aria-valuemax', '100')
    track.setAttribute('aria-valuenow', String(used))
    const fill = el('span', 'meter-fill')
    fill.style.setProperty('--pct', String(used))
    track.append(fill)
    const reset = el('span', 'usage-reset')
    row.append(el('span', 'usage-window', label), track, el('span', 'usage-used', `${used}%`), reset)
    summary.append(row)
    if (w.resetsAt) {
      reset.title = `Resets ${exact(w.resetsAt)}`
      const icon = el('span', null, '↻ ')
      icon.setAttribute('aria-hidden', 'true')
      const time = el('span')
      reset.append(icon, el('span', 'sr-only', 'resets '), time)
      ticks.push(() => (time.textContent = until(w.resetsAt, now())))
    }
    said.push(() => `${label} ${used}% used${w.resetsAt ? `, resets ${until(w.resetsAt, now())}, ${exact(w.resetsAt)}` : ''}`)
    if (out || runsOut) {
      const alert = el('span', `usage-alert${out ? ' is-out' : ''}`)
      const at = out ? w.resetsAt : runsOut
      if (at) alert.title = out ? `Resets ${exact(at)}` : `Runs out around ${exact(at)}, resets ${exact(t.resetsAt)}`
      const words = () => {
        if (out) return `${label} used up${at ? `, back ${until(at, now())}` : ''}`
        return at > now() ? `${label} runs out ${until(at, now())}, before reset` : `${label} may have run out`
      }
      ticks.push(() => (alert.textContent = `${out ? '✕' : '⚠'} ${words()}`))
      said.push(() => `${words()}${at ? `, ${exact(at)}` : ''}`)
      alerts.push(alert)
    }
    trends.append(trendBlock(u.provider, key === 'session' ? 'Session' : 'Weekly', t, key === 'weekly'))
  }
  summary.append(...alerts)
  ticks.push(() => summary.setAttribute('aria-label', `${[u.provider, ...said.map((f) => f())].join('. ')}. History`))
  details.append(summary, trends)
  const li = el('li', 'usage-row')
  li.append(details)
  return li
}

/** A column with one card per provider Orca reports; not tied to any item. `open` holds the providers
 *  whose history is showing, so it survives redraws. `tick()` brings the relative times up to date. */
function usageSection(usage, trend = [], open, now) {
  const sec = el('section', 'usage')
  sec.setAttribute('aria-labelledby', 'usage-head')
  const h = el('h2', 'section-head', 'Usage')
  h.id = 'usage-head'
  const key = el('span', 'usage-key', '% used · ↻ resets')
  key.setAttribute('aria-hidden', 'true')
  const head = el('div', 'usage-head')
  head.append(h, key)
  const list = el('ul', 'usage-list')
  const ticks = []
  for (const u of usage) list.append(usageCard(u, Array.isArray(trend) ? trend.find((x) => x && x.provider === u.provider) : null, open, ticks, now))
  sec.append(head, list)
  const tick = () => ticks.forEach((f) => f())
  tick()
  return { node: sec, tick }
}

/** One finished item of the Done list. */
function doneRow(it, onOpen) {
  const li = el('li', 'done-item')
  const row = el('button', 'done-row')
  row.type = 'button'
  row.dataset.uid = it.id
  const cancelled = it.outcome.toLowerCase() === 'cancelled'
  const said = [it.title, it.bot, cancelled ? it.outcome : null, it.proof === false ? 'No proof' : null, `finished ${finishedAt(it.closedAt)}`]
  row.setAttribute('aria-label', `Open item ${it.number}: ${said.filter(Boolean).join(', ')}`)
  row.addEventListener('click', () => onOpen(it, row))
  const title = el('span', 'done-title', it.name ?? it.title)
  title.title = it.title
  const outcome = el('span', 'done-outcome')
  const mark = cancelled ? el('span', 'badge badge-quiet', it.outcome) : noProofMark(it)
  if (mark) outcome.append(mark)
  row.append(title, itemTags(it), outcome, el('span', 'done-time', clock(it.closedAt)), el('span', 'id', `#${it.number}`))
  li.append(row)
  return li
}

/** Recently finished items under the lanes, grouped by day, newest first. `total` counts them before
 *  the filter; `shown` keeps how many rows are open across redraws. */
function doneView({ items, total, older, shown, page, now, onOpen }) {
  const sec = el('section', 'done')
  sec.setAttribute('aria-labelledby', 'done-head')
  const head = el('div', 'done-head')
  const h = el('h2', 'section-head')
  h.id = 'done-head'
  h.append(el('span', null, 'Done'), el('span', 'count', String(items.length)))
  head.append(h, el('span', 'done-order', 'Newest first'))
  sec.append(head)
  const box = el('div', 'done-box')
  if (!items.length) box.append(el('p', 'lane-empty', total ? 'No done items match these filters.' : 'Nothing finished yet.'))
  const more = el('button', 'done-more', 'Show 10 more')
  more.type = 'button'
  more.id = 'done-more'
  let drawn = 0
  let lastKey = null
  let list = null
  const groups = el('div', 'done-groups')
  const drawTo = (end) => {
    for (const it of items.slice(drawn, end)) {
      if (dayKey(it.closedAt) !== lastKey) {
        lastKey = dayKey(it.closedAt)
        const group = el('section', 'done-group')
        list = el('ul', 'done-list')
        group.append(el('h3', 'group-head', dayLabel(it.closedAt, now)), list)
        groups.append(group)
      }
      list.append(doneRow(it, onOpen))
    }
    drawn = Math.min(items.length, end)
    more.hidden = drawn >= items.length
  }
  more.addEventListener('click', () => {
    shown.extra += DONE_ROWS
    drawTo(page + shown.extra)
  })
  drawTo(page + shown.extra)
  box.append(groups, more)
  sec.append(box)
  if (older) sec.append(el('p', 'done-older', 'Older work is in Archive'))
  return sec
}

/** Finished items older than the Done window as an aligned list, grouped by day, newest first, a page at a time. */
function archiveView(items, onOpen, now, hidden = 0) {
  const sec = el('section', 'archive')
  sec.setAttribute('aria-labelledby', 'archive-head')
  const h = el('h2', 'section-head')
  h.id = 'archive-head'
  h.append(el('span', null, 'Archive'), el('span', 'count', String(items.length)))
  sec.append(h)
  if (items.length === 0) {
    sec.append(el('p', 'lane-empty', hidden ? `${hidden} hidden by the filter.` : `Nothing finished more than ${DONE_DAYS} days ago.`))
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
      const title = el('span', 'archive-title', it.name ?? it.title)
      title.title = it.title
      const sub = el('span', 'archive-sub')
      const cancelled = it.outcome.toLowerCase() === 'cancelled'
      const outcome = el('span', 'archive-outcome')
      const mark = noProofMark(it)
      outcome.append(el('span', cancelled ? 'badge' : 'outcome-quiet', it.outcome))
      if (mark) outcome.append(mark)
      sub.append(itemTags(it), outcome)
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

// ---- Item detail ----
const GITHUB_URL = /^https:\/\/github\.com\/[A-Za-z0-9_.-]+(\/[^\s]*)?$/
const GITHUB_PR = /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/pull\/[0-9]+$/
// 1 label and 2 target of [label](target); 3 item number in it; 4 a bare link; 5 repo and 6 number
// of owner/repo#12; 7 a bare "item 28", "item #28" or "item:28".
const TOKEN = /\[([^\]\n]{1,100})\]\((item:(\d{1,7})|https?:\/\/[^\s)]{1,300})\)|(https?:\/\/[^\s<>"'`]{1,300})|\b([A-Za-z0-9_.-]{1,60}\/[A-Za-z0-9_.-]{1,60})#(\d{1,7})\b|\b[Ii]tem(?::\s?| #?)(\d{1,7})\b/g
const CLAMP_CHARS = 280
const CLAMP_LINES = 3

/** "just now", "5 min ago", "3 h ago", "2 d ago", else the date. */
function ago(ms, now = Date.now()) {
  const s = Math.max(0, (now - ms) / 1000)
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)} min ago`
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`
  if (s < 7 * 86400) return `${Math.floor(s / 86400)} d ago`
  return finishedAt(ms)
}

/** Text as parts, with real links where they are safe: a github.com link or owner/repo#12 opens
 *  in the browser (on a click, through the host), and an item reference opens that item here when
 *  the board lists it. Everything else stays plain text. */
function linkify(str, ctx) {
  const parts = []
  let last = 0
  const plain = (t) => t && parts.push(el('span', null, t))
  const action = (label, aria, run) => {
    const b = el('button', 'inline-link', label)
    b.type = 'button'
    b.setAttribute('aria-label', aria)
    b.addEventListener('click', run)
    parts.push(b)
  }
  const item = (n, shown) => {
    const it = ctx.findItem(n)
    if (!it) return plain(shown)
    action(shown, `Open item ${n}: ${it.title}`, () => ctx.openItem(it))
  }
  const web = (url, shown) => (GITHUB_URL.test(url) ? action(shown, `Open ${shown} on GitHub`, () => ctx.open(url)) : plain(shown))
  for (const m of str.matchAll(TOKEN)) {
    plain(str.slice(last, m.index))
    last = m.index + m[0].length
    if (m[1] !== undefined) {
      if (m[3] !== undefined) item(Number(m[3]), m[1])
      else web(m[2], m[1])
    } else if (m[4] !== undefined) {
      const url = m[4].replace(/[.,;:!?)\]]+$/, '')
      last -= m[4].length - url.length
      const bare = url.replace(/^https:\/\//, '')
      web(url, bare.length > 48 ? `${bare.slice(0, 45)}…` : bare)
    } else if (m[5] !== undefined) web(`https://github.com/${m[5]}/pull/${m[6]}`, `${m[5]}#${m[6]}`)
    else item(Number(m[7]), m[0])
  }
  plain(str.slice(last))
  return parts
}

/** Reading text with links, held to a few lines with Show more when it is long. */
function prose(str, ctx, { lines = CLAMP_LINES, cls = '' } = {}) {
  const box = el('div', 'prose-box')
  const p = el('p', `prose ${cls}`.trim())
  p.append(...linkify(str, ctx))
  box.append(p)
  if (str.length > CLAMP_CHARS || str.split('\n').length > lines) {
    let open = false
    const base = p.className
    p.className = `${base} clamp`
    const b = el('button', 'link-btn', 'Show more')
    b.type = 'button'
    b.setAttribute('aria-expanded', 'false')
    b.addEventListener('click', () => {
      open = !open
      p.className = open ? base : `${base} clamp`
      b.textContent = open ? 'Show less' : 'Show more'
      b.setAttribute('aria-expanded', String(open))
    })
    box.append(b)
  }
  return box
}

const pill = (t) => el('span', 'pill', t)

/** A comment: who, when, and the text. The owner's entries are set apart from the bot's. */
function commentEntry(e, ctx, bot) {
  const owner = e.actor === 'owner'
  const li = el('li', `event event-comment${owner ? ' event-owner' : ''}`)
  const head = el('div', 'entry-head')
  const name = e.actorName || (e.actor === 'bot' ? 'Another bot' : 'Someone')
  head.append(owner ? el('span', 'avatar', 'Y') : botDot(e.actorName || bot), el('strong', 'entry-name', name), ...(owner || e.actorName || e.actor !== 'bot' ? [el('span', 'entry-role', owner ? 'owner' : 'bot')] : []), el('time', 'entry-at', clock(e.at)))
  li.append(head, prose(e.text, ctx))
  return li
}

function botDot(name) {
  const d = el('span', 'bot-dot')
  let h = 0
  for (const ch of String(name || '')) h = (h * 31 + ch.charCodeAt(0)) % 360
  d.style.setProperty('--bot-hue', String(h))
  d.setAttribute('aria-hidden', 'true')
  return d
}

/** A status change or other event as one compact line (and its note, if any). */
function lineEntry(e, ctx) {
  const li = el('li', 'event event-line')
  const line = el('p', 'line')
  const who = e.actorName ? `${e.actorName}` : null
  if (e.kind === 'status') {
    if (e.from && e.to && e.from !== e.to) line.append(el('span', 'line-label', 'Status'), pill(e.from), el('span', 'arrow', '→'), pill(e.to))
    else line.append(el('span', 'line-label', 'Status'), pill(e.to || e.from || 'changed'))
    if (e.from && e.from === e.to) line.append(el('span', 'line-quiet', 'updated'))
  } else if (e.kind === 'created') line.append(el('span', 'line-label', 'Created'))
  else if (e.kind === 'linked') line.append(el('span', 'line-label', e.count ? `Linked ${e.count} ${e.count === 1 ? 'link' : 'links'}` : 'Linked'))
  else line.append(el('span', 'line-label', 'Edited'))
  if (who) line.append(el('span', 'line-quiet', `by ${who}`))
  line.append(el('time', 'entry-at', clock(e.at)))
  li.append(line)
  if (e.text) li.append(prose(e.text, ctx, { cls: 'prose-quiet' }))
  return li
}

/** The activity, newest first, one group per day. */
function timeline(events, ctx, bot, now) {
  const wrap = el('div', 'days')
  let key = null
  let list = null
  for (const e of events) {
    const k = dayKey(e.at)
    if (k !== key) {
      key = k
      const day = el('section', 'day')
      list = el('ol', 'timeline')
      day.append(el('h4', 'day-head', dayLabel(e.at, now)), list)
      wrap.append(day)
    }
    list.append(e.kind === 'comment' ? commentEntry(e, ctx, bot) : lineEntry(e, ctx))
  }
  return wrap
}

const chip = (text, aria, run) => {
  const b = el('button', 'chip')
  b.type = 'button'
  b.setAttribute('aria-label', aria)
  b.append(el('span', 'chip-text', text), el('span', 'chip-icon', '↗'))
  b.addEventListener('click', run)
  return b
}

const PROOF_KINDS = {
  report: 'Worker report',
  failed: 'Reported failure · not proof',
  unfinished: 'Stopped before finishing · not proof'
}
const silentLabel = (state) => (state === 'completed' ? 'Finished without a report · not proof' : 'Stopped without reporting · not proof')

/** What each finished worker said, and what is attached. Plain text with the page's link rules.
 *  Boatyard does not check any of it, so nothing here is called verified. */
function proofView(d, ctx) {
  const reports = d.reports ?? []
  const attached = d.attached ?? []
  const done = d.statusLabel === 'Done'
  if (!done && !reports.length && !attached.length) return null
  const box = el('div', 'proof')
  if (done && !reports.some((r) => r.kind === 'report')) box.append(el('p', 'proof-none', 'No proof: no worker reported completing this.'))
  if (reports.length) box.append(el('p', 'proof-note', 'What the workers said. Boatyard has not checked it.'))
  const list = el('ul', 'detail-list')
  for (const r of reports) {
    const ok = r.kind === 'report'
    const li = el('li', ok ? 'proof-entry' : 'proof-entry proof-bad')
    const model = (d.workers.find((w) => w.ref === r.ref) || {}).model
    const who = [r.title || 'Worker', r.agent || model ? friendlyModel(r.agent, model) : null].filter(Boolean).join(' · ')
    li.append(el('span', 'proof-kind', r.kind === 'silent' ? silentLabel(r.state) : PROOF_KINDS[r.kind]))
    const head = el('p', 'meta-line')
    head.append(el('span', 'origin', who))
    if (r.at) head.append(el('time', 'origin', finishedAt(r.at)))
    li.append(head)
    if (r.subject) li.append(el('p', 'proof-subject', r.subject))
    if (r.body) li.append(prose(r.body, ctx, { cls: 'prose-tight' }))
    list.append(li)
  }
  if (reports.length) box.append(list)
  if (attached.length) {
    const names = el('ul', 'proof-files')
    for (const n of attached) names.append(el('li', 'proof-file', n))
    box.append(el('p', 'proof-note', 'Attached to this item. Boatyard lists names only; open them on the item in Orca.'), names)
  }
  return box
}

/** One item's real fields, as read on demand. A field Orca did not give is not shown. */
/** One question Orca holds: its line and its choices, listed to read, not to press. */
function decisionView(q, context) {
  const box = el('div', 'decision')
  if (q.question && q.question !== context) box.append(el('p', 'decision-question', q.question))
  if (q.options.length) {
    const list = el('ol', 'options')
    for (const o of q.options) {
      const li = el('li', 'option')
      li.append(el('span', 'option-label', o.label))
      if (o.recommended) li.append(el('span', 'badge', 'Recommended'))
      if (o.detail) li.append(el('span', 'option-detail', o.detail))
      list.append(li)
    }
    box.append(list)
  }
  return box
}

function detailView(d, { item = {}, openExternal, onNote, onShow, onChat, onOpenInOrca, findItem, openItem }) {
  const now = Date.now()
  const open = (url) =>
    Promise.resolve()
      .then(() => (openExternal ? openExternal(url) : Promise.reject(new Error('unavailable'))))
      .then((r) => onNote(r && r.opened === false ? 'The link was not opened.' : ''), () => onNote('The link could not be opened.'))
  const ctx = { open, openItem, findItem: (n) => (n === d.number ? null : findItem(n)) }
  const sec = el('article', 'detail')

  // Summary: number, status, bot, the title, the times, and where it stands.
  const head = el('header', 'detail-head')
  const top = el('div', 'card-top')
  top.append(el('span', 'id', `#${d.number}`))
  if (d.statusLabel) top.append(el('span', `badge${d.statusLabel === 'Done' || d.statusLabel === 'Cancelled' ? ' badge-quiet' : ''}`, d.statusLabel))
  if (d.bot) top.append(botTag(d.bot))
  top.append(...projectPills(item))
  if (d.origin) top.append(el('span', 'origin', d.origin))
  const last = d.lastActivityAt || (d.events[0] && d.events[0].at) || null
  const times = el('p', 'meta-line')
  if (d.createdAt) times.append(text('origin', `Created ${finishedAt(d.createdAt)}`))
  if (d.closedAt) times.append(text('origin', `Finished ${finishedAt(d.closedAt)}`))
  else if (last) {
    const t = text('origin', `Last activity ${ago(last, now)}`)
    t.title = finishedAt(last)
    times.append(t)
  }
  head.append(top, el('h2', 'detail-title', item.project ? item.name : d.title), times)
  if (d.canOpenInOrca && onOpenInOrca) {
    const b = el('button', 'btn btn-primary detail-open', 'Open in Orca')
    b.type = 'button'
    b.title = 'Open this item in Orca, where you can change it'
    b.addEventListener('click', onOpenInOrca)
    head.append(b)
  }
  const stand = d.question
    ? ['Question for you', d.question.text || 'Orca holds a question for you.', null]
    : d.waitNote
      ? ['Waiting', d.waitNote.text, d.waitNote.at]
      : null
  if (stand) {
    const box = el('div', 'standing')
    const line = el('p', 'standing-text')
    line.append(...linkify(stand[1], ctx))
    box.append(el('span', 'standing-label', stand[0]), line)
    if (stand[2]) box.append(el('span', 'standing-at', ago(stand[2], now)))
    if (d.question) {
      for (const q of d.question.decisions) box.append(decisionView(q, d.question.text))
      const how = el('div', 'standing-how')
      how.append(el('p', 'standing-hint', d.canChat ? 'Boatyard cannot answer for you. Answer in the chat that asked, or on the item in Orca.' : 'Boatyard cannot answer for you. Answer on the item in Orca.'))
      if (d.canChat && onChat) {
        const b = el('button', 'btn btn-primary', 'Open chat')
        b.type = 'button'
        b.addEventListener('click', onChat)
        how.append(b)
      }
      box.append(how)
    }
    head.append(box)
  }
  sec.append(head)

  const grid = el('div', 'detail-grid')
  const facts = el('div', 'facts')
  const main = el('div', 'main')
  const block = (parent, heading, node, cls = '') => {
    const s = el('section', `detail-block${cls}`)
    s.append(el('h3', 'section-head', heading), node)
    parent.append(s)
  }
  if (d.doneMeans) block(facts, 'Done means', prose(d.doneMeans, ctx, { cls: 'prose-tight' }), ' callout')
  if (d.workers.length) {
    const list = el('ul', 'detail-list')
    for (const w of d.workers) {
      const li = el('li', 'worker-card')
      li.append(workerLine(w))
      if (w.title) li.append(el('span', 'detail-sub', w.title))
      if (w.canOpen === true && onShow) {
        const b = el('button', 'btn', 'Show workspace')
        b.type = 'button'
        b.setAttribute('aria-label', `Show workspace${w.workspace ? ` ${w.workspace}` : ''}`)
        if (w.workspace) b.title = w.workspace
        b.addEventListener('click', () => onShow(w.ref))
        li.append(b)
      }
      list.append(li)
    }
    block(facts, 'Workers', list)
  }
  const prs = d.prs.filter((p) => GITHUB_PR.test(p.url))
  if (prs.length || d.urls.length) {
    const chips = el('div', 'chips')
    for (const p of prs) {
      const ref = p.ref || `pull request${p.number ? ` #${p.number}` : ''}`
      chips.append(chip(`PR ${ref}${p.state ? ` · ${p.state}` : ''}`, `Open ${ref} on GitHub`, () => open(p.url)))
    }
    for (const u of d.urls) chips.append(chip(u.label ? `${u.label} · ${u.host}` : u.host, `Open link ${u.host}`, () => open(u.url)))
    block(facts, 'Links', chips)
  }
  if (d.description) block(facts, 'Description', prose(d.description, ctx))
  const proof = proofView(d, ctx)
  if (proof) block(main, 'Proof', proof)
  if (d.events.length) {
    const hint = d.eventsTotal > d.events.length ? `newest ${d.events.length} of ${d.eventsTotal}` : String(d.eventsTotal)
    const s = el('section', 'detail-block')
    const h = el('h3', 'section-head')
    h.append(el('span', null, 'Activity'), el('span', 'count', hint))
    s.append(h, timeline(d.events, ctx, d.bot, now))
    main.append(s)
  }
  grid.append(facts)
  if (main.children.length) grid.append(main)
  sec.append(grid)
  return sec
}

/** With no bots at all: what this is and the one next step, in place of five empty lanes. */
function welcome(onStart) {
  const box = el('section', 'welcome')
  const go = el('button', 'btn btn-primary', 'Get Shipwright')
  go.type = 'button'
  go.addEventListener('click', onStart)
  box.append(
    el('h2', 'welcome-title', 'No bots yet'),
    el('p', '', 'Boatyard shows what your Orca bots are working on.'),
    el('p', '', 'Start with Shipwright, the bot that designs your other bots.'),
    go,
    el('p', 'welcome-note', 'Items appear here when a bot starts tracking work.')
  )
  return box
}

/** True while a text field in the page has focus: an event refresh must not redraw under someone typing. */
function typing(root) {
  const a = typeof document !== 'undefined' ? document.activeElement : null
  return Boolean(a && root.contains(a) && /^(input|textarea|select)$/i.test(a.tagName))
}
/** What had focus before an event refresh redraws the board: a card title or a lane tab, found again by id. */
function focusMark(root) {
  const a = typeof document !== 'undefined' ? document.activeElement : null
  if (!a || !root.contains(a)) return null
  return a.dataset && a.dataset.uid ? { uid: a.dataset.uid } : a.id ? { id: a.id } : null
}
function restoreFocus(root, mark) {
  const n = mark.uid ? [...root.querySelectorAll('.title-btn, .done-row')].find((b) => b.dataset.uid === mark.uid) : root.querySelector(`#${CSS.escape(mark.id)}`)
  if (n && typeof n.focus === 'function') n.focus()
}

const withTimeout = (p, ms) =>
  new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(Object.assign(new Error('timeout'), { timedOut: true })), ms)
    p.then((v) => (clearTimeout(t), resolve(v)), (e) => (clearTimeout(t), reject(e)))
  })

/** `request()` resolves with the worker's `board.read` answer; nothing else supplies data. */
export function mount(root, request, { timeoutMs = 30000, openExternal, subscribe, fullView = false, now = Date.now, every = setInterval } = {}) {
  root.classList.add('by')
  let active = 'planned'
  let view = 'board' // board | status | bots | archive
  let busy = false
  let detail = null // { item, phase: loading | ok | error, data?, message?, note? } while one item is open
  let botPage = null // { bot, tab, filter, cache } while one bot's page is open, under any open item
  let state = { phase: 'loading' } // loading | ok | error
  const draft = {} // Design a bot form text, kept in memory between redraws
  const usageOpen = new Set() // providers whose usage history is showing
  let usageTick = null
  // Which bots and projects the board and Archive show. Memory only, so it survives live updates.
  const selection = createSelection()
  const filterState = { open: false }
  const doneShown = { extra: 0 } // rows opened with "Show 10 more"

  const head = el('header', 'head')
  const info = el('div', 'head-info')
  const scope = el('p', 'scope', 'All bots · This computer')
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
  const attention = el('span', 'count count-warn')
  attention.hidden = true
  for (const [id, label] of [['board', 'Board'], ['status', 'Status'], ['bots', 'Bots'], ['archive', 'Archive']]) {
    const b = el('button', 'view', label)
    b.type = 'button'
    b.addEventListener('click', () => {
      view = id
      if (state.phase === 'ok') draw()
      if (id === 'status') readStatusPage()
    })
    if (id === 'status') b.append(attention)
    viewButtons[id] = b
    views.append(b)
  }
  // The sidebar panel offers the wide board; the wide board itself does not.
  const actions = el('div', 'actions')
  const fullNote = el('p', 'notice')
  fullNote.hidden = true
  if (fullView) {
    const full = el('button', 'btn full', 'Full view')
    full.type = 'button'
    full.title = 'Open Boatyard full size in the main editor'
    const say = (text) => {
      fullNote.textContent = text
      fullNote.hidden = !text
    }
    full.addEventListener('click', () => {
      full.disabled = true
      say('')
      Promise.resolve()
        .then(() => request('view.full'))
        .then((a) => say(a && a.ok === true ? '' : (a && a.message) || 'Orca could not open the full view.'), () => say('Orca could not open the full view.'))
        .finally(() => {
          full.disabled = false
        })
    })
    actions.append(full)
  }
  actions.append(refresh)
  head.append(info, actions, views, notice)
  const filterBox = el('div', 'filter-wrap')
  const tabs = el('div', 'tabs')
  tabs.setAttribute('role', 'tablist')
  tabs.setAttribute('aria-label', 'Lanes')
  const board = el('div', 'board')
  const message = el('div', 'message')
  const done = el('div', 'done-wrap')
  const archive = el('div', 'archive-wrap')
  const botsBox = el('div', 'bots-wrap')
  const back = el('button', 'btn back')
  back.type = 'button'
  back.hidden = true
  const detailBox = el('div', 'detail-wrap')
  detailBox.hidden = true
  const statusView = createStatusView({ request, openExternal, timeoutMs, now, onChange: () => showStatus() })
  statusView.node.hidden = true
  root.append(head, fullNote, back, message, filterBox, tabs, board, done, archive, botsBox, statusView.node, detailBox)

  /** The tab's problem count, and the header line while the Status page is open. */
  function showStatus() {
    const n = statusView.attention()
    attention.hidden = !n
    attention.textContent = n ? String(n) : ''
    if (n === null) viewButtons.status.removeAttribute?.('aria-label')
    else viewButtons.status.setAttribute('aria-label', n ? `Status, ${n} need attention` : 'Status')
    if (view === 'status' && !detail && state.phase === 'ok' && statusView.headline()) fresh.textContent = statusView.headline()
  }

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
  function openItem(it, trigger, prev = null) {
    detail = { item: it, phase: 'loading', trigger, prev }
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
    if (detail.prev) return void openItem(detail.prev.item, detail.prev.trigger, detail.prev.prev)
    const trigger = detail.trigger
    detail = null
    detailSeq += 1
    draw()
    // A bot page is drawn again underneath, so the card is found by its id.
    if (botPage && trigger?.dataset?.uid && typeof root.querySelectorAll === 'function') restoreFocus(root, { uid: trigger.dataset.uid })
    else if (trigger && typeof trigger.focus === 'function') trigger.focus()
  }
  function openBot(bot) {
    botPage = { bot, tab: 'work', filter: 'open', cache: {} }
    if (typeof window !== 'undefined' && window.scrollTo) window.scrollTo(0, 0)
    draw()
    if (typeof back.focus === 'function') back.focus()
  }
  function goBack() {
    if (detail) return closeItem()
    if (!botPage) return
    botPage = null
    draw()
  }
  back.addEventListener('click', goBack)
  if (typeof document.addEventListener === 'function') document.addEventListener('keydown', (e) => e.key === 'Escape' && goBack())

  function drawDetail() {
    tabs.hidden = board.hidden = done.hidden = archive.hidden = botsBox.hidden = filterBox.hidden = views.hidden = statusView.node.hidden = true
    notice.hidden = true
    message.hidden = true
    back.hidden = false
    back.textContent = detail.prev ? `← Back to #${detail.prev.item.number}` : `← Back to ${botPage ? botPage.bot : view === 'archive' ? 'Archive' : view === 'bots' ? 'Bots' : view === 'status' ? 'Status' : 'Board'}`
    detailBox.hidden = false
    const { item, phase } = detail
    if (phase === 'loading') return void detailBox.replaceChildren(el('p', 'info', `Reading item #${item.number}…`))
    if (phase === 'error') {
      const box = el('div', 'message')
      box.append(el('p', 'error', detail.message))
      const retry = el('button', 'refresh', 'Try again')
      retry.type = 'button'
      retry.addEventListener('click', () => openItem(item, detail.trigger, detail.prev))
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
    detailBox.replaceChildren(note, detailView(detail.data, { item: detail.item, openExternal, onShow: (ref) => Promise.resolve().then(() => request('workspace.open', { uid: detail.item.id, ref })).then((a) => setNote(a && a.ok === true ? '' : (a && a.message) || 'The workspace could not be shown.'), () => setNote('The workspace could not be shown.')), onChat: () => Promise.resolve().then(() => request('item.chat', { uid: detail.item.id })).then((a) => setNote(a && a.ok === true ? '' : (a && a.message) || 'Orca could not open that chat.'), () => setNote('Orca could not open that chat.')), onOpenInOrca: () => Promise.resolve().then(() => request('item.open', { uid: detail.item.id })).then((a) => setNote(a && a.ok === true ? `Asked Orca to open #${detail.item.number}.` : (a && a.message) || 'Orca could not open that item.'), () => setNote('Orca could not open that item.')), onNote: setNote, findItem: (n) => [...state.data.items, ...state.data.finished].find((i) => i.number === n) || null, openItem: (it) => openItem(it, detail.trigger, detail) }))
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
    if (botPage && state.phase === 'ok' && !(state.data.botNames ?? []).includes(botPage.bot)) botPage = null
    tabs.replaceChildren()
    board.replaceChildren()
    done.replaceChildren()
    archive.replaceChildren()
    botsBox.replaceChildren()
    filterBox.replaceChildren()
    tabs.hidden = board.hidden = done.hidden = archive.hidden = botsBox.hidden = filterBox.hidden = statusView.node.hidden = true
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
    // The Board draws this slice, including a hidden bot's Needs you item. The Archive lists the
    // same finished rows. Its filter drops only hidden bots and the projects only they use.
    // The Bots tab keeps `data` whole.
    const slice = forBoard(data)
    const cutoff = data.fetchedAt - DONE_DAYS * DAY_MS
    const recent = slice.finished.filter((i) => i.closedAt >= cutoff)
    const older = slice.finished.filter((i) => i.closedAt < cutoff)
    fresh.textContent = headline(data, view)
    const section = data.usage.length ? usageSection(data.usage, data.usageTrend, usageOpen, now) : null
    usageTick = section?.tick ?? null
    statusView.setUsage({ node: view === 'status' ? section?.node ?? null : null, providers: data.usage.map((u) => u.provider), problems: usageProblems(data.usage, data.usageTrend, now(), until) })
    // Drawn even while hidden, so the usage panel is only ever on the page you are looking at.
    statusView.draw()
    showStatus()
    if (view === 'status') {
      statusView.node.hidden = false
      if (!data.usageKnown) {
        notice.textContent = 'Usage could not be read.'
        notice.hidden = false
      }
      showStatus()
      return
    }
    const warnings = []
    if (data.truncated) warnings.push(`Showing the first ${data.items.length} open items; more exist.`)
    if (data.finishedTruncated) warnings.push(`Showing the newest ${data.finished.length} finished items; older ones exist.`)
    if (data.skippedBots > 0) warnings.push(`${data.skippedBots} bot(s) were not read.`)
    if (!data.finishedKnown) warnings.push('Finished items could not be read, so Done and Archive are empty.')
    if (data.projectsKnown === false) warnings.push('Projects could not be read, so the board cannot be filtered by project.')
    if (data.hidden > 0) warnings.push(`${data.hidden} open item(s) with an unrecognised status are not shown.`)
    if (data.finishedHidden > 0) warnings.push(`${data.finishedHidden} finished item(s) without a completion time are not shown.`)
    if (data.countsMatch === false || data.finishedMatch === false) warnings.push('An item count does not match the command line summary.')
    if (warnings.length) {
      notice.textContent = warnings.join(' ')
      notice.hidden = false
    }
    if (botPage) {
      views.hidden = true
      back.hidden = false
      back.textContent = '← Back to Bots'
      botsBox.replaceChildren(botPageView({ page: botPage, data, request, onOpen: openItem }))
      botsBox.hidden = false
      return
    }
    if (view === 'bots') {
      botsBox.replaceChildren(botsView({ data, now: data.fetchedAt, request, openExternal, onBot: openBot, draft }))
      botsBox.hidden = false
      return
    }
    const viewData = { ...data, items: slice.items, finished: slice.finished, botNames: slice.botNames, projects: slice.projects, bots: slice.bots }
    const listed = forArchive(slice, data)
    // Items stay the Board's, so a filter still counts hidden Needs you items. The saved choice is
    // judged against the Board too: opening Archive must not forget a bot or project with nothing archived.
    const archiveData = { ...viewData, botNames: listed.botNames, projects: listed.projects }
    const sel = applicable(selection, viewData)
    const shown = (list) => list.filter((i) => matches(i, sel))
    const clear = () => {
      clearSelection(selection)
      redraw('filter-toggle')
    }
    const showFilter = (items, noun, source) => {
      const bar = filterBar({ items, data: source, sel, state: filterState, noun, onChange: redraw, onClear: clear })
      if (!bar) return
      filterBox.replaceChildren(bar)
      filterBox.hidden = false
    }

    if (view === 'archive') {
      showFilter(older, 'archived items', archiveData)
      const kept = shown(older)
      archive.replaceChildren(archiveView(kept, openItem, data.fetchedAt, older.length - kept.length))
      archive.hidden = false
      return
    }

    if (data.bots === 0 && !data.skippedBots && !data.items.length && !data.finished.length) {
      board.replaceChildren(
        welcome(() => {
          view = 'bots'
          draft.sub = 'overview'
          draw()
        })
      )
      board.hidden = false
      return
    }

    showFilter([...slice.items, ...recent], 'items', viewData)
    const lanes = LANES
    const buttons = {}
    const sections = {}
    tabs.hidden = board.hidden = false
    tabs.style.setProperty('--lanes', String(lanes.length))
    for (const lane of lanes) {
      const all = slice.items.filter((i) => i.status === lane.id)
      const items = shown(all)
      const hidden = all.length - items.length
      // A hidden Needs you item is marked on the lane itself, never only in the filter line.
      const lost = lane.id === 'needs_you' ? hidden : 0
      const lostMark = () => (lost ? [el('span', 'count count-lost', `+${lost}`)] : [])
      const btn = el('button', 'tab')
      btn.type = 'button'
      btn.id = `tab-${lane.id}`
      btn.setAttribute('role', 'tab')
      btn.setAttribute('aria-controls', `lane-${lane.id}`)
      btn.setAttribute('aria-label', `${lane.label}, ${items.length}${lost ? `, ${lost} hidden by the filter` : ''}`)
      btn.append(el('span', lane.short ? 'tab-label tab-full' : 'tab-label', lane.label), ...(lane.short ? [el('span', 'tab-label tab-short', lane.short)] : []), el('span', `count${lane.id === 'needs_you' && items.length > 0 ? ' count-alert' : ''}`, String(items.length)), ...lostMark())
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
      const counts = el('span', 'lane-counts')
      counts.append(el('span', `count${lane.id === 'needs_you' && items.length > 0 ? ' count-alert' : ''}`, String(items.length)), ...lostMark())
      h.append(el('span', null, lane.label), counts)
      sec.append(h)
      if (hidden) sec.append(el('p', `lane-hidden${lost ? ' lane-lost' : ''}`, `${hidden} hidden by the filter.`))
      else if (items.length === 0) sec.append(el('p', 'lane-empty', lane.empty))
      for (const it of items) sec.append(card(it, openItem))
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
    const narrow = root.clientWidth > 0 && root.clientWidth < NARROW_PX
    done.replaceChildren(doneView({ items: shown(recent), total: recent.length, older: older.length > 0, shown: doneShown, page: narrow ? DONE_ROWS_NARROW : DONE_ROWS, now: data.fetchedAt, onOpen: openItem }))
    done.hidden = false
  }

  /** Draws again after a filter toggle and puts focus back on the control that was used. */
  function redraw(id) {
    draw()
    if (typeof root.querySelector === 'function') restoreFocus(root, { id })
  }

  // `silent` is an event-driven refresh: no loading state, no flicker, and it never redraws over
  // something you are using (an open item, the Bots forms, a text field). A failure keeps what is shown.
  async function load({ silent = false } = {}) {
    if (busy) return
    silent = silent && state.phase === 'ok'
    busy = true
    if (!silent) {
      if (state.phase !== 'ok') state = { phase: 'loading' }
      if (botPage) botPage.cache = {} // Refresh reads the page's numbers again too
      draw()
    }
    try {
      const answer = await withTimeout(Promise.resolve().then(() => request('board.read')), timeoutMs)
      state =
        answer && answer.ok === true && Array.isArray(answer.items)
          ? { phase: 'ok', data: answer }
          : { phase: 'error', at: Date.now(), message: (answer && typeof answer.message === 'string' && answer.message) || 'The board could not be read.' }
    } catch (e) {
      if (silent) {
        busy = false
        return
      }
      state = {
        phase: 'error',
        at: Date.now(),
        message: e && e.timedOut ? 'Reading the board took too long. Try again.' : 'Boatyard could not reach its reader. It may need approval before it can run.'
      }
    }
    busy = false
    // A bot page's Work tab follows the board like the lanes do; its other tabs stay as they are.
    if (silent && (state.phase !== 'ok' || detail || (view === 'bots' && botPage?.tab !== 'work') || typing(root))) {
      // Keep the new data for the next draw, but leave the screen alone.
      if (state.phase === 'ok') fresh.textContent = (view === 'status' && statusView.headline()) || headline(state.data, view)
      return
    }
    try {
      const keep = silent ? focusMark(root) : null
      draw()
      if (keep) restoreFocus(root, keep)
    } catch {
      // A render failure must never leave the screen on Reading with Refresh disabled.
      state = { phase: 'error', at: Date.now(), message: 'The board could not be shown. Try again.' }
      draw()
    }
  }

  // A Status read is many Orca commands. On another tab only its count shows, so there a change is
  // read at most once a minute, and the timer catches up on what was skipped.
  let statusReadAt = -Infinity
  let statusStale = false
  function readStatusPage() {
    statusReadAt = now()
    statusStale = false
    statusView.load()
  }
  refresh.addEventListener('click', () => {
    load()
    readStatusPage()
  })
  // Orca's events reach the worker, which re-reads (at most every 5 seconds) and tells us.
  if (typeof subscribe === 'function') {
    subscribe('board.changed', () => {
      load({ silent: true })
      if (!detail && (view === 'status' || now() - statusReadAt >= STATUS_EVERY_MS)) readStatusPage()
      else statusStale = true
    })
  }
  // Relative reset times move on while the board is open, without a redraw that would take focus.
  every(() => usageTick?.(), 15000)?.unref?.()
  if (typeof document.addEventListener === 'function') document.addEventListener('visibilitychange', () => usageTick?.())
  every(() => {
    if (detail || (typeof document !== 'undefined' && document.hidden)) return
    if (view === 'status') {
      readStatusPage()
      load({ silent: true })
    } else if (statusStale) readStatusPage()
  }, STATUS_EVERY_MS)?.unref?.()
  load()
  readStatusPage() // for the count on the Status tab
}
