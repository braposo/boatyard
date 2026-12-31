import { botsView } from './bots.js'
import { botPageView, leftNote } from './botpage.js'
import { createStatusView, usageProblems } from './statusview.js'
import { applicable, clearSelection, createSelection, forArchive, forBoard, matches } from './filter.mjs'
import { filterBar, showMenu } from './filterbar.js'
import { friendlyModel, projectPills, providerName, providerPills, versionPills } from './names.js'
import { icon, questionTag, statusIcon } from './icons.js'
import { face, setFaces } from './face.js'
import { markdown } from './markdown.js'
const DAY_MS = 86400000
// Finished items stay in the Done list for this long after Orca's completion time (`closedAt`), up to
// and at the boundary; older ones, and any with no completion time, are in the Archive list.
export const DONE_MS = DAY_MS
const ARCHIVE_PAGE = 50
// Rows of the Done list before "Show 10 more": fewer in the narrow sidebar, matching board.css.
const DONE_ROWS = 10
const DONE_ROWS_NARROW = 5
const NARROW_PX = 760
// Orca raises no event when a chat closes or goes quiet, so an open Status page also reads on a timer.
const STATUS_EVERY_MS = 60000

const LANES = [
  { id: 'planned', label: 'Planned', empty: 'Nothing planned.' },
  { id: 'in_progress', label: 'In progress', empty: 'Nothing in progress.' },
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
// The two pages drawn from the Status read, which they keep current while open.
const readsStatus = (view) => view === 'status' || view === 'usage'
/** What on screen is old or still on its way, for the end of the status line. */
function freshness(data) {
  const said = []
  if (data.detailsPending) said.push('still reading workers, projects, usage and Done')
  else if (data.refreshing) said.push('refreshing')
  if (data.notUpdated) said.push('the last refresh failed')
  if (data.detailsAt && data.fetchedAt - data.detailsAt >= 60000) said.push(`workers, usage and Done as of ${clock(data.detailsAt)}`)
  return said.map((s) => ` · ${s}`).join('')
}
/** The status line. Board and Archive count what they show; the Bots tab still counts every bot. */
function headline(data, view) {
  if (view === 'usage' && data.usageKnown) return `Limits read ${clock(data.detailsAt ?? data.fetchedAt)}${freshness(data)}`
  const src = view === 'board' || view === 'archive' ? forBoard(data) : data
  return countLine(src.items.length, src.bots, data.fetchedAt) + freshness(data)
}
/** In place of a list that has not been read, so it never looks empty. */
const unread = (data, what) => el('p', 'info', data.detailsPending ? `Reading ${what.toLowerCase()}…` : `${what} could not be read.`)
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

/** The bot's picture (else its dot) and name, as plain text. */
function botTag(name) {
  const tag = el('span', 'bot')
  tag.title = `Bot: ${name}`
  tag.append(face(name), el('span', 'bot-name', name))
  return tag
}

/** One compact line under a title. A value Orca did not give is simply not shown. */
function metaLine(parts) {
  const p = el('p', 'meta-line')
  for (const n of parts) if (n) p.append(n)
  return p
}
const text = (cls, v) => (v ? el('span', cls, v) : null)

/** A worker on two lines: state icon, state and model; then its workspace. */
function workerLine(w, tag = 'div') {
  const line = el(tag, 'worker')
  const first = el('span', 'worker-first')
  first.append(statusIcon(w.state))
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
  tags.append(...projectPills(item), ...versionPills(item))
  return tags
}

/** The card's and the Done row's tags, drawn as the Status page draws them: bot, project, provider.
 *  A card's bot tag also holds the bot's picture, else its dot. */
function itemPills(item, { picture = false } = {}) {
  const bots = []
  if (item.bot) {
    const bot = el('span', 'st-pill bot-pill', picture ? undefined : item.bot)
    bot.title = `Bot: ${item.bot}`
    if (picture) bot.append(face(item.bot), el('span', 'bot-name', item.bot))
    bots.push(bot)
  }
  const projects = projectPills(item)
  for (const p of projects) p.className = 'st-pill project-pill'
  const tags = el('span', 'tags st-pills')
  const versions = versionPills(item)
  for (const v of versions) v.className = 'st-pill version-pill'
  tags.append(...bots, ...projects, ...versions, ...providerPills(item))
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

/** Open work: title first, then its tags (bot with its picture, project, provider) and the number.
 *  Status is the lane's job; the chat and the workers are on the item's own page. */
function card(item, onOpen) {
  const asks = item.kind === 'action'
  const c = el('article', `card${asks ? ' card-action' : ''}`)
  c.setAttribute('aria-label', `Item ${item.number}, ${item.statusLabel}`)
  const head = el('div', 'card-head')
  const title = openTitle(item, onOpen)
  head.append(title)
  const words = el('span', 'meta-words')
  words.append(itemPills(item, { picture: true }))
  if (asks) words.append(questionTag(() => title.lastChild.click()))
  c.append(head, metaLine([words, el('span', 'id', `#${item.number}`)]))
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

const HISTORY = {
  session: { label: 'Last 24 hours', unit: '% of session limit', window: 'session window', span: '24-hour', ago: '24h ago', last: '24 hours', bucket: 'h', buckets: 'hours', per: 'an hour', times: 1 },
  weekly: { label: 'Last 14 days', unit: '% of week limit', window: 'weekly window', span: '14-day', ago: '14d ago', last: '14 days', bucket: 'd', buckets: 'days', per: 'a day', times: 24 }
}

function pace(t, h) {
  if (t.verdict === 'full') return 'Used up.'
  if (!['steady', 'runs-out', 'lasts'].includes(t.verdict)) return 'Not enough data for a pace.'
  const rate = t.pace * h.times
  return `${rate < 1 ? 'Under 1' : `About ${Math.round(rate)}`}% ${h.per}.`
}

/** One window's history: a bar per hour or day holding its last reading, a hatched slot where there is
 *  none, and a line where the window reset. With nothing to draw it says why; it never guesses. */
function historyBlock(provider, key, has, t) {
  const h = HISTORY[key]
  const box = el('section', 'hist')
  const head = el('div', 'hist-head')
  head.append(el('h4', 'hist-label', h.label), el('span', 'hist-unit', h.unit))
  box.append(head)
  const say = (text) => (box.append(el('p', 'hist-empty', text)), box)
  if (!has) return say(`${providerName(provider)} reports no ${h.window}, so there is no ${h.span} history here.`)
  if (!t) return say('History could not be read. Current limits are still shown.')
  if (!t.readings) return say(`No readings in the last ${h.last}. That does not mean nothing was used.`)
  if (t.only) return say(`One reading so far (${t.only.percent}% used, ${exact(t.only.at)}). Two are needed to draw a history.`)
  const n = t.bars.length
  const spark = el('div', 'spark')
  spark.setAttribute('role', 'img')
  spark.setAttribute('aria-label', `${provider} ${key} used, ${h.label.toLowerCase()}: ${t.bars.map((b) => (b === null ? 'no reading' : `${b}%`)).join(', ')}`)
  t.bars.forEach((b, i) => {
    const slot = el('span', `slot${b === null ? ' slot-gap' : ''}${t.resets?.includes(i) ? ' slot-reset' : ''}`)
    const ago = n - 1 - i
    slot.title = `${ago ? `${ago}${h.bucket} ago` : 'Latest'}: ${b === null ? 'no reading' : `${b}% used`}`
    const bar = el('span', 'spark-bar')
    if (b !== null) bar.style.setProperty('--h', String(b))
    slot.append(bar)
    spark.append(slot)
  })
  const scale = el('div', 'hist-scale')
  scale.setAttribute('aria-hidden', 'true')
  scale.append(el('span', null, '100%'), el('span', null, '0'))
  const plot = el('div', 'hist-plot')
  plot.append(spark, scale)
  const axis = el('div', 'hist-axis')
  axis.setAttribute('aria-hidden', 'true')
  axis.append(el('span', null, h.ago), el('span', null, 'now'))
  box.append(plot, axis, el('p', 'hist-stats', `Highest reading ${t.peak}% · read in ${t.readings} of ${n} ${h.buckets}. ${pace(t, h)}`))
  return box
}

/** One provider's card: a line per window with how much is used and when it resets, a warning only
 *  when a window is used up or will run out first, and both histories. `ticks` collects the functions
 *  that rewrite the relative times. */
function usageCard(u, tr, ticks, now) {
  const top = el('div', 'usage-top')
  top.append(el('h3', 'usage-name', u.provider))
  const alerts = []
  for (const [key, label, w] of [['session', 'Session', u.session], ['weekly', 'Week', u.weekly]]) {
    if (!w) continue
    const t = tr ? tr[key] : null
    const used = percent(w)
    const out = used === 100
    const runsOut = !out && t && t.verdict === 'runs-out' && t.runsOutAt ? t.runsOutAt : null
    const row = el('div', `usage-line${out ? ' is-out' : runsOut ? ' is-warn' : ''}`)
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
    top.append(row)
    if (w.resetsAt) {
      reset.title = `Resets ${exact(w.resetsAt)}`
      const icon = el('span', null, '↻ ')
      icon.setAttribute('aria-hidden', 'true')
      const time = el('span')
      reset.append(icon, el('span', 'sr-only', 'resets '), time)
      ticks.push(() => (time.textContent = until(w.resetsAt, now())))
    }
    if (out || runsOut) {
      const alert = el('p', `usage-alert${out ? ' is-out' : ''}`)
      const at = out ? w.resetsAt : runsOut
      if (at) alert.title = out ? `Resets ${exact(at)}` : `Runs out around ${exact(at)}, resets ${exact(t.resetsAt)}`
      const words = () => {
        if (out) return `${label} used up${at ? `, back ${until(at, now())}` : ''}`
        return at > now() ? `${label} runs out ${until(at, now())}, before reset` : `${label} may have run out`
      }
      ticks.push(() => (alert.textContent = `${out ? '✕' : '⚠'} ${words()}`))
      alerts.push(alert)
    }
  }
  top.append(...alerts)
  const li = el('li', 'usage-row')
  li.append(top, historyBlock(u.provider, 'session', Boolean(u.session), tr?.session), historyBlock(u.provider, 'weekly', Boolean(u.weekly), tr?.weekly))
  return li
}

/** One card per provider Orca reports; not tied to any item. `tick()` brings the relative times up
 *  to date. */
function usageSection(usage, trend, now) {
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
  for (const u of usage) list.append(usageCard(u, Array.isArray(trend) ? trend.find((x) => x && x.provider === u.provider) : null, ticks, now))
  const legend = el('p', 'usage-legend')
  for (const [cls, text] of [['lg-bar', 'Last reading in that hour or day'], ['lg-gap', 'No reading (not zero)'], ['lg-reset', 'Window reset']]) {
    const item = el('span')
    const swatch = el('i', `lg ${cls}`)
    swatch.setAttribute('aria-hidden', 'true')
    item.append(swatch, el('span', null, text))
    legend.append(item)
  }
  legend.append(el('span', null, 'History is how full a limit was, not how much was used in total. Do not add bars or compare providers.'))
  sec.append(head, list, legend)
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
  row.append(statusIcon(cancelled ? 'cancelled' : 'done'), el('span', 'id', `#${it.number}`), title, itemPills(it), outcome, el('span', 'done-time', clock(it.closedAt)))
  li.append(row)
  return li
}

/** The way to the Archive. It sits in the Done heading, so an empty or closed list keeps it. */
function archiveButton(onArchive) {
  const b = el('button', 'btn done-archive')
  b.type = 'button'
  b.id = 'done-archive'
  b.append(icon('archive', 14), el('span', null, 'Archive'))
  b.addEventListener('click', onArchive)
  return b
}

/** The Done section before its list has been read, with the Archive still in reach. */
function doneUnread(data, onArchive) {
  const sec = el('section', 'done')
  sec.setAttribute('aria-label', 'Done')
  const head = el('div', 'done-head')
  head.append(el('h2', 'section-head', 'Done'), archiveButton(onArchive))
  sec.append(head, unread(data, 'Finished items'))
  return sec
}

/** Recently finished items under the lanes, grouped by day, newest first. `total` counts them before
 *  the filter; `shown` keeps how many rows are open across redraws. */
function doneView({ items, total, older, shown, fold, page, now, onOpen, onArchive }) {
  const sec = el('section', 'done')
  sec.setAttribute('aria-labelledby', 'done-head')
  const head = el('div', 'done-head')
  const h = el('h2', 'section-head')
  h.id = 'done-head'
  const toggle = el('button', 'done-toggle')
  toggle.type = 'button'
  toggle.id = 'done-toggle'
  toggle.append(icon('chevron', 12, 'done-chev'), statusIcon('done', 15), el('span', null, 'Done'), el('span', 'count', String(items.length)))
  h.append(toggle)
  const side = el('span', 'done-side')
  side.append(el('span', 'done-order', 'Newest first'), archiveButton(onArchive))
  head.append(h, side)
  sec.append(head)
  const box = el('div', 'done-box')
  const show = () => {
    box.hidden = fold.shut
    toggle.setAttribute('aria-expanded', String(!fold.shut))
  }
  toggle.addEventListener('click', () => {
    fold.shut = !fold.shut
    show()
  })
  show()
  if (!items.length) box.append(el('p', 'lane-empty', total ? 'No done items match these filters.' : older ? 'Nothing finished in the last 24 hours.' : 'Nothing finished yet.'))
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
  const foot = el('div', 'done-foot')
  foot.append(more)
  if (older) foot.append(el('p', 'done-older', 'Older work is in Archive'))
  box.append(groups, foot)
  sec.append(box)
  return sec
}

/** Finished items older than the Done window as an aligned list, grouped by day, newest first, a page at a time. */
function archiveView(items, onOpen, now, hidden = 0, opened = { rows: 0 }) {
  const sec = el('section', 'archive')
  sec.setAttribute('aria-labelledby', 'archive-head')
  const h = el('h2', 'section-head')
  h.id = 'archive-head'
  h.append(el('span', null, 'Archive'), el('span', 'count', String(items.length)))
  sec.append(h)
  if (items.length === 0) {
    sec.append(el('p', 'lane-empty', hidden ? `${hidden} hidden by the filter.` : 'Nothing finished more than 24 hours ago.'))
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
    const end = Math.max(shown + ARCHIVE_PAGE, opened.rows)
    for (const it of items.slice(shown, end)) {
      const key = it.closedAt ? dayKey(it.closedAt) : 'undated'
      if (key !== lastKey) {
        lastKey = key
        const group = el('section', 'archive-group')
        const gh = el('h3', 'group-head', it.closedAt ? dayLabel(it.closedAt, now) : 'No completion time')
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
      row.append(statusIcon(cancelled ? 'cancelled' : 'done'), el('span', 'id', `#${it.number}`), title, sub, el('span', 'archive-date', it.closedAt ? clock(it.closedAt) : ''))
      li.append(row)
      list.append(li)
    }
    shown = Math.min(items.length, end)
    more.hidden = shown >= items.length
    more.textContent = `Show more (${items.length - shown} left)`
  }
  more.addEventListener('click', () => {
    opened.rows = shown + ARCHIVE_PAGE
    showMore()
  })
  showMore()
  sec.append(cols, groups, more)
  return sec
}

// ---- Item detail ----
const GITHUB_URL = /^https:\/\/github\.com\/[A-Za-z0-9_.-]+(\/[^\s]*)?$/
const GITHUB_PR = /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/pull\/[0-9]+$/
// 1 label and 2 target of [label](target); 3 item number in it; 4 a bare link; 5 repo and 6 number
// of owner/repo#12; 7 a bare "item 28", "item #28" or "item:28".
const TOKEN = /\[([^\]\n]{1,100})\]\((item:(\d{1,7})|(?:https?:\/\/|mailto:)[^\s)]{1,300})\)|(https?:\/\/[^\s<>"'`]{1,300})|\b([A-Za-z0-9_.-]{1,60}\/[A-Za-z0-9_.-]{1,60})#(\d{1,7})\b|\b[Ii]tem(?::\s?| #?)(\d{1,7})\b/g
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

/** The address as the browser will read it, for http, https and mailto only. Else null. */
function webUrl(url) {
  try {
    const u = new URL(url)
    return ['http:', 'https:', 'mailto:'].includes(u.protocol) && !u.username && !u.password ? u.href : null
  } catch {
    return null
  }
}

/** Text as parts, with real links where they are safe: a github.com link or owner/repo#12 opens
 *  in the browser (on a click, through the host), and an item reference opens that item here when
 *  the board lists it. Everything else stays plain text. */
function linkify(str, ctx, anyLink = false) {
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
  // A comment's links open as they do in Orca; Orca itself asks before an unfamiliar host.
  const web = (url, shown) => {
    if (GITHUB_URL.test(url)) return action(shown, `Open ${shown} on GitHub`, () => ctx.open(url))
    const safe = anyLink ? webUrl(url) : null
    if (!safe) return plain(shown)
    action(shown, `Open ${safe}`, () => ctx.open(safe))
    parts.at(-1).title = safe
  }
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
function prose(str, ctx, { lines = CLAMP_LINES, cls = '', key } = {}) {
  const box = el('div', 'prose-box')
  const p = el('p', `prose ${cls}`.trim())
  p.append(...linkify(str, ctx))
  box.append(p)
  holdLong(box, p, str, lines, key)
  return box
}

/** Holds `node` to a few lines, with Show more after it in `box`, when its text is long. */
function holdLong(box, node, str, lines = CLAMP_LINES, key) {
  if (str.length <= CLAMP_CHARS && str.split('\n').length <= lines) return
  let open = false
  const base = node.className
  node.className = `${base} clamp`
  const b = el('button', 'link-btn', 'Show more')
  b.type = 'button'
  if (key) b.dataset.more = key
  b.setAttribute('aria-expanded', 'false')
  b.addEventListener('click', () => {
    open = !open
    node.className = open ? base : `${base} clamp`
    b.textContent = open ? 'Show less' : 'Show more'
    b.setAttribute('aria-expanded', String(open))
  })
  box.append(b)
}

const list = (parts) => (parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`)
const times = (n) => (n > 1 ? ` ${n} times` : '')

/** You have no picture: the person icon stands where a bot's picture would. */
function youFace(size = '') {
  const s = el('span', `face face-you${size ? ` face-${size}` : ''}`)
  s.append(icon('you', size ? 12 : 14))
  return s
}

/** One comment, whole and formatted. An answer quotes its question. `body` is the text to show. */
function commentEntry(e, ctx, bot, body = e.text, folds) {
  const owner = e.actor === 'owner'
  const li = el('li', `event event-comment${owner ? ' event-owner' : ''}`)
  li.dataset.event = e.id
  const head = el('div', 'entry-head')
  const name = e.actorName || (e.actor === 'bot' ? 'Another bot' : 'Someone')
  const who = owner ? youFace() : face(e.actorName || bot)
  head.append(who, el('strong', 'entry-name', name), ...(owner || e.actorName || e.actor !== 'bot' ? [el('span', 'entry-role sr-only', owner ? 'owner' : 'bot')] : []), el('time', 'entry-at', clock(e.at)))
  li.append(head)
  for (const q of e.quote ?? []) {
    const p = el('p', 'quote')
    p.append(icon('reply', 13), el('span', '', q))
    li.append(p)
  }
  if (body) li.append(markdown(body, (t) => linkify(t, ctx, true), folds, e.id))
  if (e.files?.length) li.append(fileList(e.files, ctx))
  return li
}

/** A comment's attached files by name, below its words as in Orca. Only a file the worker gave a
 *  key can be opened. */
function fileList(files, ctx) {
  const ul = el('ul', 'md-files')
  for (const f of files) {
    const li = el('li')
    if (f.key && ctx.openFile) {
      const b = el('button', 'inline-link', f.name)
      b.type = 'button'
      b.setAttribute('aria-label', `Open attachment ${f.name}`)
      b.addEventListener('click', () => ctx.openFile(f.key))
      li.append(b)
    } else li.append(el('span', null, f.name))
    ul.append(li)
  }
  return ul
}

/** A status change or other event as one compact line (and its note, if any). */
function lineEntry(e, ctx) {
  const li = el('li', 'event event-line')
  li.dataset.event = e.id
  const line = el('p', 'line')
  const state = (label) => {
    const s = el('span', 'state-word')
    s.append(statusIcon(label, 12), el('span', '', label))
    return s
  }
  if (e.actorName) line.append(e.actor === 'owner' ? youFace('s') : face(e.actorName, 's'))
  if (e.kind === 'status') {
    if (e.from && e.to && e.from !== e.to) line.append(el('span', 'line-label', 'Status'), state(e.from), el('span', 'arrow', '→'), state(e.to))
    else line.append(el('span', 'line-label', 'Status'), e.to || e.from ? state(e.to || e.from) : el('span', '', 'changed'))
    if (e.from && e.from === e.to) line.append(el('span', 'line-quiet', 'updated'))
  } else if (e.kind === 'created') line.append(el('span', 'line-label', 'Created'))
  else if (e.kind === 'linked') line.append(el('span', 'line-label', e.count ? `Linked ${e.count} ${e.count === 1 ? 'link' : 'links'}` : 'Linked'))
  else line.append(el('span', 'line-label', 'Edited'))
  if (e.actorName) line.append(el('span', 'line-quiet', `by ${e.actorName}`))
  line.append(el('time', 'entry-at', clock(e.at)))
  li.append(line)
  if (e.text) li.append(prose(e.text, ctx, { cls: 'prose-quiet', key: `event:${e.id}` }))
  return li
}

/** What a run of events did, in a few words: "Alpha changed status 4 times and set 2 wake-ups". */
function summarize(run) {
  const count = (kind) => run.filter((e) => e.kind === kind).length
  const wakeups = run.reduce((n, e) => n + (e.wakeups ?? 0), 0)
  const links = run.reduce((n, e) => n + (e.kind === 'linked' ? Math.max(0, (e.count ?? 1) - (e.wakeups ?? 0)) : 0), 0)
  const parts = []
  if (count('created')) parts.push('added this item')
  if (count('status')) parts.push(`changed status${times(count('status'))}`)
  if (count('edited')) parts.push(`edited it${times(count('edited'))}`)
  if (links) parts.push(links === 1 ? 'added a link' : `added ${links} links`)
  if (wakeups) parts.push(wakeups === 1 ? 'set a wake-up' : `set ${wakeups} wake-ups`)
  const names = [...new Set(run.map((e) => e.actorName).filter(Boolean))]
  const did = list(parts)
  return { name: names.length === 1 ? names[0] : null, owner: run.every((e) => e.actor === 'owner'), text: names.length === 1 ? `${names[0]} ${did}` : `${did.charAt(0).toUpperCase()}${did.slice(1)}${names.length ? `, by ${list(names)}` : ''}` }
}

/** A run of events between comments: one line that opens to show them. */
function foldEntry(run, ctx, open) {
  const li = el('li', 'event event-fold')
  const box = el('details', 'fold')
  // Named by its oldest event, so it stays open whichever way round the list is.
  const key = run.reduce((a, b) => (b.at < a.at ? b : a)).id
  li.dataset.event = key
  box.open = open.has(key)
  box.addEventListener('toggle', () => (box.open ? open.add(key) : open.delete(key)))
  const summary = el('summary', 'fold-line')
  const { name, owner, text: said } = summarize(run)
  if (name) summary.append(owner ? youFace('s') : face(name, 's'))
  summary.append(el('span', 'fold-text', said), icon('chevron', 12, 'fold-chev'), el('time', 'entry-at', clock(run.at(-1).at)))
  const inner = el('ol', 'timeline fold-list')
  for (const e of run) inner.append(lineEntry(e, ctx))
  box.append(summary, inner)
  li.append(box)
  return li
}

/** The activity, one group per day, in the order asked. `ask` is the open question: its box
 *  follows the comment that asked it, or closes the list when that comment is not among these. */
function timeline(events, ctx, bot, now, { newest, ask, open }) {
  const wrap = el('div', 'days')
  const ordered = newest ? events : [...events].reverse()
  const answered = new Set(events.map((e) => e.answers).filter(Boolean))
  let key = null
  let list_ = null
  let run = []
  const flush = () => {
    if (run.length) list_.append(run.length === 1 ? lineEntry(run[0], ctx) : foldEntry(run, ctx, open))
    run = []
  }
  for (const e of ordered) {
    const k = dayKey(e.at)
    if (k !== key) {
      flush()
      key = k
      const day = el('section', 'day')
      list_ = el('ol', 'timeline')
      day.append(el('h4', 'day-head', dayLabel(e.at, now)), list_)
      wrap.append(day)
    }
    if (e.kind !== 'comment') {
      run.push(e)
      continue
    }
    flush()
    const asking = ask && e.id === ask.eventId
    const li = commentEntry(e, ctx, bot, e.context && (asking || answered.has(e.id)) ? e.context : e.text, open)
    if (asking) li.append(ask.box(true))
    list_.append(li)
  }
  flush()
  if (ask && !events.some((e) => e.kind === 'comment' && e.id === ask.eventId)) {
    const box = ask.box(false)
    if (newest) wrap.children.length ? wrap.replaceChildren(box, ...wrap.children) : wrap.append(box)
    else wrap.append(box)
  }
  return wrap
}

const chip = (name, text, aria, run) => {
  const b = el('button', 'chip')
  b.type = 'button'
  b.setAttribute('aria-label', aria)
  b.append(icon(name, 14), el('span', 'chip-text', text))
  b.addEventListener('click', run)
  return b
}

const PROOF_KINDS = {
  report: 'Worker report',
  failed: 'Reported failure · not proof',
  unfinished: 'Stopped before finishing · not proof'
}
const silentLabel = (state) => (state === 'completed' ? 'Finished without a report · not proof' : 'Stopped without reporting · not proof')

/** The line on the closed Proof panel: the result, and what else is inside. Only a worker's own
 *  report of finishing gets the green tick. */
function proofResult(reports, attached, done) {
  const latest = (list) => list.reduce((a, b) => ((b.at ?? 0) >= (a.at ?? 0) ? b : a))
  const good = reports.filter((r) => r.kind === 'report')
  const bad = reports.filter((r) => r.kind !== 'report')
  const files = attached.length ? `${attached.length} ${attached.length === 1 ? 'file' : 'files'}` : null
  const notProof = bad.length ? `${bad.length} not proof` : null
  const labelOf = (r) => (r.kind === 'silent' ? silentLabel(r.state) : PROOF_KINDS[r.kind])
  if (good.length) {
    const more = good.length > 1 ? `${good.length - 1} more` : null
    return { state: 'done', text: latest(good).subject || PROOF_KINDS.report, notes: ['Not checked by Boatyard', more, notProof, files] }
  }
  const last = bad.length ? latest(bad) : null
  const state = last ? (last.kind === 'failed' ? 'failed' : 'stopped') : done ? 'stopped' : null
  if (done) return { state, text: 'No proof', notes: [notProof, files] }
  if (last) return { state, text: labelOf(last), notes: [bad.length > 1 ? `${bad.length - 1} more` : null, files] }
  return { state, text: `${files} attached`, notes: [] }
}

/** What each finished worker said, and what is attached, in a panel that starts closed. A report is
 *  formatted like a comment, with a comment's link rules. Boatyard does not check any of it, so
 *  nothing here is called verified. */
function proofView(d, ctx, folds) {
  const reports = d.reports ?? []
  const attached = d.attached ?? []
  const done = d.statusLabel === 'Done'
  if (!done && !reports.length && !attached.length) return null
  const panel = el('details', 'proof')
  const key = `proof:${d.number}`
  panel.open = folds.has(key)
  panel.addEventListener('toggle', () => (panel.open ? folds.add(key) : folds.delete(key)))
  const result = proofResult(reports, attached, done)
  const summary = el('summary', 'proof-summary')
  const said = el('span', 'proof-result')
  said.append(el('span', 'proof-result-text', result.text))
  const notes = result.notes.filter(Boolean).join(' · ')
  if (notes) said.append(el('span', 'proof-result-notes', notes))
  summary.append(icon('chevron', 12, 'fold-chev'), el('h3', 'section-head', 'Proof'))
  if (result.state) summary.append(statusIcon(result.state, 15))
  summary.append(said)
  const box = el('div', 'proof-inner')
  panel.append(summary, box)
  if (done && !reports.some((r) => r.kind === 'report')) box.append(el('p', 'proof-none', 'No proof: no worker reported completing this.'))
  const list = el('ul', 'detail-list')
  for (const r of reports) {
    const ok = r.kind === 'report'
    const li = el('li', ok ? 'proof-entry' : 'proof-entry proof-bad')
    const model = (d.workers.find((w) => w.ref === r.ref) || {}).model
    const who = [r.title || 'Worker', r.agent || model ? friendlyModel(r.agent, model) : null].filter(Boolean).join(' · ')
    const label = r.kind === 'silent' ? silentLabel(r.state) : PROOF_KINDS[r.kind]
    // The result comes first. Only a worker's own report of finishing gets the green tick.
    const head = el('div', 'proof-head')
    head.append(statusIcon(ok ? 'done' : r.kind === 'failed' ? 'failed' : 'stopped', 15), el('p', 'proof-subject', r.subject || label))
    const small = el('p', 'meta-line')
    small.append(el('span', 'proof-kind', r.subject ? `${label}, not checked by Boatyard` : 'Not checked by Boatyard'), el('span', 'origin', who))
    if (r.at) small.append(el('time', 'origin', finishedAt(r.at)))
    li.append(head, small)
    if (r.body) {
      const held = el('div', 'prose-box')
      const text = markdown(r.body, (t) => linkify(t, ctx, true), folds, `${key}/${r.ref}`)
      held.append(text)
      holdLong(held, text, r.body, CLAMP_LINES, `${key}/${r.ref}`)
      li.append(held)
    }
    list.append(li)
  }
  if (reports.length) box.append(list)
  if (attached.length) {
    const names = el('ul', 'proof-files')
    for (const n of attached) names.append(el('li', 'proof-file', n))
    box.append(el('p', 'proof-note', 'Attached to this item. Open a file from its comment, or on the item in Orca.'), names)
  }
  return panel
}

/** One question Orca holds: its line and its choices, listed to read, not to press. */
function decisionView(q, context) {
  const box = el('div', 'decision')
  if (q.question && q.question !== context) box.append(el('p', 'decision-question', q.question))
  if (q.options.length) {
    const list_ = el('ol', 'options')
    for (const o of q.options) {
      const li = el('li', 'option')
      li.append(el('span', 'option-label', o.label))
      if (o.recommended) li.append(el('span', 'badge', 'Recommended'))
      if (o.detail) li.append(el('span', 'option-detail', o.detail))
      list_.append(li)
    }
    box.append(list_)
  }
  return box
}

/** One item's real fields, as read on demand. A field Orca did not give is not shown. */
function detailView(d, { item = {}, openExternal, onNote, onShow, onFile, onChat, onOpenInOrca, findItem, openItem, order, open: opened, onOrder }) {
  const now = Date.now()
  const open = (url) =>
    Promise.resolve()
      .then(() => (openExternal ? openExternal(url) : Promise.reject(new Error('unavailable'))))
      .then((r) => onNote(r && r.opened === false ? 'The link was not opened.' : ''), () => onNote('The link could not be opened.'))
  const ctx = { open, openItem, openFile: onFile, findItem: (n) => (n === d.number ? null : findItem(n)) }
  const sec = el('article', 'detail')
  const action = (name, label, title, run) => {
    const b = el('button', 'btn')
    b.type = 'button'
    b.title = title
    b.append(icon(name), el('span', '', label))
    b.addEventListener('click', run)
    return b
  }

  // The head: number and title, status and times, and the two ways out.
  const head = el('header', 'detail-head')
  const words = el('div', 'detail-words')
  const h = el('h2', 'detail-title')
  h.append(el('span', 'num', `#${d.number}`), el('span', '', item.project ? item.name : d.title))
  const meta = el('p', 'meta-line')
  if (d.statusLabel) {
    const s = el('span', 'state-word detail-status')
    s.append(statusIcon(d.statusLabel), el('span', 'badge', d.statusLabel))
    meta.append(s)
  }
  const last = d.lastActivityAt || (d.events[0] && d.events[0].at) || null
  if (d.createdAt) meta.append(text('origin', `Created ${finishedAt(d.createdAt)}`))
  if (d.closedAt) meta.append(text('origin', `Finished ${finishedAt(d.closedAt)}`))
  else if (last) {
    const t = text('origin', `Last activity ${ago(last, now)}`)
    t.title = finishedAt(last)
    meta.append(t)
  }
  words.append(h, meta)
  const actions = el('div', 'actions detail-actions')
  if (d.canChat && onChat) actions.append(action('chat', 'Open chat', 'Open the chat this item belongs to', onChat))
  // Orca's link for an item can move the main view to the bot's Home Chat; the label says where.
  const openInOrca = () => {
    const b = action('ext', 'Open item', 'Open this item in Orca’s sidebar, where you can change it. From another workspace, Orca also moves the main view to the bot’s Home Chat.', onOpenInOrca)
    b.className = 'btn btn-primary detail-open'
    return b
  }
  if (d.canOpenInOrca && onOpenInOrca) actions.append(openInOrca())
  head.append(words, actions)
  sec.append(head)

  // The facts beside the activity (above it in the sidebar).
  const grid = el('div', 'detail-grid')
  const facts = el('div', 'facts')
  const main = el('div', 'main')
  const block = (parent, heading, node, cls = '') => {
    const s = el('section', `detail-block${cls}`)
    s.append(el('h3', 'section-head', heading), node)
    parent.append(s)
  }
  const value = (...nodes) => {
    const v = el('div', 'fact')
    v.append(...nodes)
    return v
  }
  const assignee = d.assignee || d.bot
  if (assignee) block(facts, 'Assignee', value(...(assignee === 'You' ? [icon('you'), el('span', '', 'You')] : [botTag(assignee)])))
  if (d.bot && d.bot !== assignee) block(facts, 'Bot', value(botTag(d.bot)))
  if (item.pills?.length) block(facts, 'Project', value(...projectPills(item)))
  if (item.version) block(facts, 'Version', value(...versionPills(item)))
  const where = [d.origin, d.chatTitle && d.chatTitle !== d.origin ? d.chatTitle : null].filter(Boolean).join(' · ')
  if (where) block(facts, 'Chat', value(icon('chat'), el('span', 'origin', where)))
  const models = [...new Set(d.workers.filter((w) => w.model).map((w) => friendlyModel(w.agent, w.model)))]
  const made = models.length ? models : (item.providers ?? []).map(providerName)
  if (made.length) block(facts, 'Model', value(el('span', '', made.join(', '))))
  if (d.workers.length) {
    const rows = el('ul', 'detail-list')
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
      rows.append(li)
    }
    block(facts, 'Workers', rows)
  }
  const prs = d.prs.filter((p) => GITHUB_PR.test(p.url))
  if (prs.length || d.urls.length) {
    const chips = el('div', 'chips')
    for (const p of prs) {
      const ref = p.ref || `pull request${p.number ? ` #${p.number}` : ''}`
      chips.append(chip('pr', `PR ${ref}${p.state ? ` · ${p.state}` : ''}`, `Open ${ref} on GitHub`, () => open(p.url)))
    }
    for (const u of d.urls) chips.append(chip('link', u.label ? `${u.label} · ${u.host}` : u.host, `Open link ${u.host}`, () => open(u.url)))
    block(facts, 'Links', chips)
  }
  if (d.doneMeans) block(facts, 'Done means', prose(d.doneMeans, ctx, { cls: 'prose-tight', key: 'done-means' }))
  if (d.description) block(facts, 'Description', prose(d.description, ctx, { key: 'description' }))

  if (d.waitNote) {
    const box = el('div', 'standing standing-wait')
    const line = el('p', 'standing-text')
    line.append(...linkify(d.waitNote.text, ctx))
    box.append(statusIcon('waiting'), el('span', 'standing-label', 'Waiting'), line)
    if (d.waitNote.at) box.append(el('span', 'standing-at', ago(d.waitNote.at, now)))
    main.append(box)
  }
  const proof = proofView(d, ctx, opened)
  if (proof) {
    const s = el('section', 'detail-block')
    s.append(proof)
    main.append(s)
  }

  // The open question, listed to read. `inline` says the comment above already carries its words.
  const ask = d.question
    ? {
        eventId: d.question.eventId,
        box: (inline) => {
          const q = d.question
          const box = el('div', 'standing')
          const label = el('p', 'standing-label')
          // One question is its own heading.
          const title = q.decisions.length === 1 ? q.decisions[0].question : null
          label.append(statusIcon('needs_you', 15), el('span', '', title || 'Question for you'))
          box.append(label)
          if ((!inline && (!title || title !== q.text)) || !q.decisions.length) {
            const line = el('p', 'standing-text')
            line.append(...linkify(q.text || 'Orca holds a question for you.', ctx))
            box.append(line)
          }
          for (const one of q.decisions) box.append(decisionView(one, title || (inline ? null : q.text)))
          const how = el('div', 'standing-how')
          const here = d.canOpenInOrca && onOpenInOrca
          how.append(el('p', 'standing-hint', `Boatyard cannot answer for you. Answer ${here ? 'on the item' : 'on the item in Orca'}${d.canChat ? ', or in the chat that asked' : ''}.`))
          if (here) how.append(openInOrca())
          box.append(how)
          return box
        }
      }
    : null
  if (d.events.length || ask) {
    const hint = d.eventsTotal > d.events.length ? `newest ${d.events.length} of ${d.eventsTotal}` : String(d.eventsTotal)
    const s = el('section', 'detail-block activity')
    const bar = el('div', 'activity-head')
    const t = el('h3', 'section-head')
    t.append(el('span', null, 'Activity'), el('span', 'count', hint))
    const flip = el('button', 'btn btn-quiet sort')
    flip.type = 'button'
    flip.id = 'activity-order'
    flip.append(icon('sort', 13), el('span', '', order.newest ? 'Newest first' : 'Oldest first'))
    flip.title = order.newest ? 'Show the oldest first' : 'Show the newest first'
    flip.addEventListener('click', onOrder)
    bar.append(t, flip)
    s.append(bar, timeline(d.events, ctx, d.bot, now, { newest: order.newest, ask, open: opened }))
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
    el('p', 'welcome-note', 'You need an agent signed in to Orca, such as Claude Code or Codex.'),
    el('p', 'welcome-note', 'Items appear here when a bot starts tracking work.')
  )
  return box
}

/** True while a text field in the page has focus: an event refresh must not redraw under someone typing. */
function typing(root) {
  const a = typeof document !== 'undefined' ? document.activeElement : null
  // The search box is never redrawn, so it holds nothing back.
  return Boolean(a && root.contains(a) && a.id !== 'board-search' && /^(input|textarea|select)$/i.test(a.tagName))
}
/** What had focus before an event refresh redraws the board: a card title or a control, found again by id. */
function focusMark(root) {
  const a = typeof document !== 'undefined' ? document.activeElement : null
  if (!a || !root.contains(a)) return null
  return a.dataset && a.dataset.uid ? { uid: a.dataset.uid } : a.id ? { id: a.id } : null
}
function restoreFocus(root, mark) {
  const n = mark.uid ? [...root.querySelectorAll('.title-btn, .done-row')].find((b) => b.dataset.uid === mark.uid) : root.querySelector(`#${CSS.escape(mark.id)}`)
  if (n && typeof n.focus === 'function') n.focus()
}

// A "Show more" button is known by the entry it opens. The saved place holds ids, never item text.
const showMoreKey = (b) => b.dataset.more
const showMores = (node) => [...(node.querySelectorAll?.('.link-btn[aria-expanded]') ?? [])]
const expandedIn = (node) => showMores(node).filter((b) => b.getAttribute('aria-expanded') === 'true').map(showMoreKey).filter(Boolean)
function expandIn(node, keys) {
  for (const b of showMores(node)) if (b.getAttribute('aria-expanded') === 'false' && keys.includes(showMoreKey(b))) b.click()
}

/** The page's position. On the item page also the entries on screen, so it lands on them again when
 *  an answer or a new comment has moved them, in either activity order. */
function scrollMark(entries, below) {
  const page = typeof document !== 'undefined' ? document.scrollingElement : null
  const y = page?.scrollTop ?? 0
  const anchors = []
  if (y > 0 && entries) {
    for (const n of entries.querySelectorAll?.('.event') ?? []) {
      const top = n.getBoundingClientRect().top
      if (top < below || !n.dataset.event) continue
      anchors.push({ id: n.dataset.event, top })
      if (anchors.length === 3) break
    }
  }
  return { y, anchors }
}
/** Scrolls to a mark. False while the page is still too short to get there. */
function scrollToMark(mark, entries) {
  const page = typeof document !== 'undefined' ? document.scrollingElement : null
  if (!page) return true
  page.scrollTop = mark.y
  const reached = page.scrollTop >= mark.y - 1
  if (!mark.anchors.length || !entries) return reached
  const nodes = [...(entries.querySelectorAll?.('.event') ?? [])]
  for (const a of mark.anchors) {
    const n = nodes.find((x) => x.dataset.event === a.id)
    if (n) {
      page.scrollTop += n.getBoundingClientRect().top - a.top
      return true
    }
  }
  return reached
}

const withTimeout = (p, ms) =>
  new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(Object.assign(new Error('timeout'), { timedOut: true })), ms)
    p.then((v) => (clearTimeout(t), resolve(v)), (e) => (clearTimeout(t), reject(e)))
  })

/** `request()` resolves with the worker's `board.read` answer; nothing else supplies data. */
export function mount(root, request, { timeoutMs = 30000, openExternal, subscribe, saveAs, fullView = false, remember = false, watchShown, now = Date.now, every = setInterval } = {}) {
  root.classList.add('by')
  let view = 'board' // board | status | usage | bots | archive
  let busy = false
  let detail = null // { item, phase: loading | ok | error, data?, message?, note? } while one item is open
  let botPage = null // { bot, tab, filter, cache } while one bot's page is open, under any open item
  let state = { phase: 'loading' } // loading | ok | error
  const draft = {} // Design a bot form text, kept in memory between redraws
  let usageTick = null
  // Which bots and projects the board and Archive show. Memory only, so it survives live updates.
  const selection = createSelection()
  const filterState = { menu: null } // which filter menu is open
  const doneShown = { extra: 0 } // rows opened with "Show 10 more"
  const doneFold = { shut: false }
  const archiveShown = { rows: 0 }
  let doneUntil = Infinity // when the oldest row of the drawn Done list leaves it
  const order = { newest: false } // the item page's activity, oldest first as in Orca unless flipped
  const openFolds = new Set() // folded runs of events, sections and Proof panels that are open

  const head = el('header', 'head')
  const info = el('div', 'head-info')
  const scope = el('p', 'scope', 'All bots · This computer')
  const fresh = el('p', 'fresh')
  fresh.setAttribute('role', 'status')
  info.append(scope, fresh)
  const refresh = el('button', 'refresh bar-icon')
  refresh.type = 'button'
  refresh.title = 'Refresh'
  refresh.append(icon('refresh', 15), el('span', 'sr-only', 'Refresh'))
  const notice = el('p', 'notice')
  notice.hidden = true
  const views = el('div', 'views')
  views.setAttribute('role', 'group')
  views.setAttribute('aria-label', 'View')
  const viewButtons = {}
  const attention = el('span', 'count count-warn')
  attention.hidden = true
  const needsCount = el('span', 'count count-warn')
  needsCount.hidden = true
  const limitCount = el('span', 'count count-warn')
  limitCount.hidden = true
  for (const [id, label] of [['board', 'Board'], ['status', 'Work'], ['usage', 'Usage'], ['bots', 'Bots']]) {
    const b = el('button', 'view')
    b.type = 'button'
    b.addEventListener('click', () => {
      view = id
      filterState.menu = null
      // A view button leaves any open item or bot page.
      detail = null
      detailSeq += 1
      botPage = null
      if (state.phase === 'ok') draw()
      if (readsStatus(id)) readStatusPage()
    })
    b.append(icon(id, 15, 'view-icon'), el('span', null, label))
    if (id === 'board') b.append(needsCount)
    if (id === 'status') b.append(attention)
    if (id === 'usage') b.append(limitCount)
    viewButtons[id] = b
    views.append(b)
  }
  // The sidebar panel offers the wide board; the wide board itself does not.
  const actions = el('div', 'actions')
  const fullNote = el('p', 'notice')
  fullNote.hidden = true
  if (fullView) {
    const full = el('button', 'btn full bar-icon')
    full.type = 'button'
    full.title = 'Open Boatyard full size in the main editor. The first time, Orca adds Boatyard under Projects in your left sidebar.'
    full.append(icon('expand', 15), el('span', 'sr-only', 'Full view'))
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
  head.append(views, info, actions, notice)
  // Outside what a redraw replaces, so typing keeps its focus and caret.
  const search = el('input', 'search')
  search.type = 'search'
  search.id = 'board-search'
  search.hidden = true
  search.placeholder = 'Search title, number, bot, project or provider'
  search.setAttribute('aria-label', 'Search items')
  search.addEventListener('input', () => {
    selection.query = search.value
    drawRefresh() // keeps the page where it is
    // Scrolled out of sight, the box would end up behind the sticky header: bring it out from under it.
    search.style.scrollMarginTop = `${head.offsetHeight + 8}px`
    search.scrollIntoView?.({ block: 'nearest' })
  })
  const filterBox = el('div', 'filter-wrap')
  const board = el('div', 'board')
  const message = el('div', 'message')
  const done = el('div', 'done-wrap')
  const archive = el('div', 'archive-wrap')
  const botsBox = el('div', 'bots-wrap')
  const back = el('button', 'back')
  back.type = 'button'
  back.hidden = true
  const detailBox = el('div', 'detail-wrap')
  detailBox.hidden = true
  const statusView = createStatusView({ request, openExternal, timeoutMs, now, onChange: () => {
    showStatus()
    applyAim()
  } })
  statusView.node.hidden = true
  // The cards are drawn from the board read; Weekly limits under them keeps its own node, and focus.
  const usageWrap = el('div', 'usage-wrap')
  usageWrap.hidden = true
  const usageCards = el('div', 'usage-cards')
  usageWrap.append(usageCards, statusView.limitsNode)
  root.append(head, fullNote, back, message, search, filterBox, board, done, archive, botsBox, statusView.node, usageWrap, detailBox)

  /** The Archive is opened from the Board, so the Board tab stays marked while it shows. */
  function pressViews() {
    for (const id of Object.keys(viewButtons)) viewButtons[id].setAttribute('aria-pressed', String((view === 'archive' ? 'board' : view) === id))
  }

  /** From the Done list. Focus goes to the Board tab, which is the way back. */
  function openArchive() {
    view = 'archive'
    filterState.menu = null
    if (typeof window !== 'undefined' && window.scrollTo) window.scrollTo(0, 0)
    draw()
    viewButtons.board.focus?.()
  }

  /** The Board tab's count: the Needs you items the board shows, whatever the filter. */
  function showNeeds() {
    const n = state.phase === 'ok' ? forBoard(state.data).items.filter((i) => i.status === 'needs_you').length : 0
    needsCount.hidden = !n
    needsCount.textContent = n ? String(n) : ''
    if (n) viewButtons.board.setAttribute('aria-label', `Board, ${n} ${n === 1 ? 'item needs' : 'items need'} you`)
    else viewButtons.board.removeAttribute?.('aria-label')
  }

  /** The two tabs' problem counts, and the header line while the Status page is open. */
  function showStatus() {
    const n = statusView.attention()
    attention.hidden = !n
    attention.textContent = n ? String(n) : ''
    if (n === null) viewButtons.status.removeAttribute?.('aria-label')
    else viewButtons.status.setAttribute('aria-label', n ? `Work, ${n} need attention` : 'Work')
    const limits = statusView.usageAttention()
    limitCount.hidden = !limits
    limitCount.textContent = limits ? String(limits) : ''
    if (limits) viewButtons.usage.setAttribute('aria-label', `Usage, ${limits} need attention`)
    else viewButtons.usage.removeAttribute?.('aria-label')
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
    // Where Back returns to on the screen underneath.
    const from = document.scrollingElement?.scrollTop ?? 0
    openFolds.clear()
    filterState.menu = null
    detail = { item: it, phase: 'loading', trigger, prev, from }
    const seq = (detailSeq += 1)
    if (typeof window !== 'undefined' && window.scrollTo) window.scrollTo(0, 0)
    draw()
    withTimeout(Promise.resolve().then(() => request('item.read', { uid: it.id })), timeoutMs).then(
      (a) => {
        if (!detail || seq !== detailSeq) return
        detail = a && a.ok === true && a.item && a.item.id === it.id ? { ...detail, phase: 'ok', data: a.item } : { ...detail, phase: 'error', message: (a && typeof a.message === 'string' && a.message) || 'The item could not be read.' }
        // An item that was being restored and is gone leaves you on its tab, with no error.
        if (detail.restored && detail.phase === 'error') {
          detail = null
          aim = null
        }
        draw()
        if (typeof back.focus === 'function') back.focus({ preventScroll: true })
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
    const { from, prev } = detail
    if (prev) {
      openItem(prev.item, prev.trigger, prev.prev)
      detail.from = prev.from
      if (from) aimAt({ y: from, anchors: [] })
      return
    }
    const trigger = detail.trigger
    detail = null
    detailSeq += 1
    draw()
    // A bot page is drawn again underneath, so the card is found by its id.
    if (botPage && trigger?.dataset?.uid && typeof root.querySelectorAll === 'function') restoreFocus(root, { uid: trigger.dataset.uid })
    else if (trigger && typeof trigger.focus === 'function') trigger.focus()
    if (from && document.scrollingElement) document.scrollingElement.scrollTop = from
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
  /** Closes the open filter menu; true when there was one. */
  const closeMenu = () => {
    const key = filterState.menu
    if (!key) return false
    showMenu(filterState, null)
    return true
  }
  if (typeof document.addEventListener === 'function') {
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return
      const button = filterState.menus?.[filterState.menu]?.button
      if (!closeMenu()) return goBack()
      button?.focus?.()
    })
    document.addEventListener('click', (e) => !e.target?.closest?.('.filter-menu-wrap') && closeMenu())
  }
  // A click elsewhere in Orca never reaches this frame; it only takes the focus away.
  if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener('blur', closeMenu)

  function drawDetail() {
    board.hidden = done.hidden = archive.hidden = botsBox.hidden = search.hidden = filterBox.hidden = statusView.node.hidden = usageWrap.hidden = true
    views.hidden = false
    pressViews()
    notice.hidden = true
    message.hidden = true
    back.hidden = false
    back.textContent = detail.prev ? `← Back to #${detail.prev.item.number}` : `← Back to ${botPage ? botPage.bot : view === 'archive' ? 'Archive' : view === 'bots' ? 'Bots' : view === 'status' ? 'Work' : view === 'usage' ? 'Usage' : 'Board'}`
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
    detailBox.replaceChildren(note, detailView(detail.data, { item: detail.item, openExternal, onShow: (ref) => Promise.resolve().then(() => request('workspace.open', { uid: detail.item.id, ref })).then((a) => setNote(a && a.ok === true ? '' : (a && a.message) || 'The workspace could not be shown.'), () => setNote('The workspace could not be shown.')), onChat: () => Promise.resolve().then(() => request('item.chat', { uid: detail.item.id })).then((a) => setNote(a && a.ok === true ? '' : (a && a.message) || 'Orca could not open that chat.'), () => setNote('Orca could not open that chat.')), onOpenInOrca: () => Promise.resolve().then(() => request('item.open', { uid: detail.item.id })).then((a) => setNote(a && a.ok === true ? `Asked Orca to open #${detail.item.number}.` : (a && a.message) || 'Orca could not open that item.'), () => setNote('Orca could not open that item.')), onNote: setNote, findItem: (n) => [...state.data.items, ...state.data.finished].find((i) => i.number === n) || null, openItem: (it) => openItem(it, detail.trigger, detail), order, open: openFolds, onFile: (key) => Promise.resolve().then(() => request('item.attachment', { uid: detail.item.id, key })).then((a) => setNote(a && a.ok === true ? '' : (a && a.message) || 'That file could not be opened.'), () => setNote('That file could not be opened.')), onOrder: () => {
      order.newest = !order.newest
      order.flipped = true
      drawDetail()
      if (typeof root.querySelector === 'function') restoreFocus(root, { id: 'activity-order' })
    } }))
  }

  function draw() {
    paint()
    applyAim()
    keep()
  }

  function paint() {
    refresh.disabled = busy
    back.hidden = true
    detailBox.hidden = true
    if (detail && state.phase === 'ok') {
      drawDetail()
      return
    }
    detail = null
    if (botPage && state.phase === 'ok' && !(state.data.botNames ?? []).includes(botPage.bot)) botPage = null
    board.replaceChildren()
    done.replaceChildren()
    archive.replaceChildren()
    botsBox.replaceChildren()
    filterBox.replaceChildren()
    usageCards.replaceChildren()
    board.hidden = done.hidden = archive.hidden = botsBox.hidden = filterBox.hidden = statusView.node.hidden = usageWrap.hidden = true
    // Hiding the search box, even for a moment, takes its focus, so a Board redraw leaves it shown.
    if (state.phase !== 'ok' || view !== 'board' || botPage) search.hidden = true
    views.hidden = state.phase !== 'ok'
    pressViews()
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
    setFaces(data.avatars)
    // The Board draws this slice, including a hidden bot's Needs you item. The Archive lists the
    // same finished rows. Its filter drops only hidden bots and the projects only they use.
    // The Bots tab keeps `data` whole.
    const slice = forBoard(data)
    const cutoff = now() - DONE_MS
    const recent = slice.finished.filter((i) => i.closedAt >= cutoff)
    const older = slice.finished.filter((i) => !(i.closedAt >= cutoff))
    doneUntil = recent.reduce((at, i) => Math.min(at, i.closedAt + DONE_MS), Infinity)
    fresh.textContent = headline(data, view)
    showNeeds()
    const section = data.usage.length ? usageSection(data.usage, data.usageTrend, now) : null
    usageTick = section?.tick ?? null
    statusView.setUsage({ problems: usageProblems(data.usage, data.usageTrend, now(), until) })
    // Drawn even while hidden, so both tabs have their counts.
    statusView.draw()
    showStatus()
    if (view === 'status') {
      statusView.node.hidden = false
      return
    }
    if (view === 'usage') {
      usageWrap.hidden = false
      if (section) usageCards.replaceChildren(section.node)
      else if (data.usageKnown) usageCards.replaceChildren(el('p', 'info', 'Orca reports no provider limits.'))
      if (data.detailsPending) {
        notice.textContent = 'Reading usage…'
        notice.hidden = false
      }
      // Usage comes with the slower part of the board read, so old numbers are dated here.
      else if (data.detailsAt && data.fetchedAt - data.detailsAt >= 60000) {
        notice.textContent = `Usage as of ${clock(data.detailsAt)}.`
        notice.hidden = false
      }
      if (data.detailsFailed || (!data.usageKnown && !data.detailsPending)) {
        notice.textContent = data.detailsFailed ? 'Workers, projects, usage and Done could not be read.' : 'Usage could not be read.'
        notice.hidden = false
      }
      return
    }
    const warnings = []
    if (data.truncated) warnings.push(`Showing the first ${data.items.length} open items; more exist.`)
    if (data.finishedTruncated) warnings.push(`Showing the newest ${data.finished.length} finished items; older ones exist.`)
    if (data.skippedBots > 0) warnings.push(`${data.skippedBots} bot(s) were not read.`)
    if (data.detailsFailed) warnings.push('Workers, projects, usage and Done could not be read.')
    else if (!data.detailsPending) {
      if (!data.finishedKnown) warnings.push('Finished items could not be read, so Done and Archive are empty.')
      if (data.projectsKnown === false) warnings.push('Projects could not be read, so the board cannot be filtered by project.')
    }
    if (data.hidden > 0) warnings.push(`${data.hidden} open item(s) with an unrecognised status are not shown.`)
    if (data.finishedHidden > 0) warnings.push(`${data.finishedHidden} finished item(s) with an unrecognised status are not shown.`)
    if (data.countsMatch === false || data.finishedMatch === false) warnings.push('An item count does not match the command line summary.')
    if (warnings.length) {
      notice.textContent = warnings.join(' ')
      notice.hidden = false
    }
    if (botPage) {
      back.hidden = false
      back.textContent = '← Back to Bots'
      botsBox.replaceChildren(botPageView({ page: botPage, data, request, onOpen: openItem }))
      botsBox.hidden = false
      return
    }
    if (view === 'bots') {
      botsBox.replaceChildren(botsView({ data, now: data.fetchedAt, request, openExternal, onBot: openBot, saveAs, draft }))
      botsBox.hidden = false
      return
    }
    const viewData = { ...data, items: slice.items, finished: slice.finished, botNames: slice.botNames, projects: slice.projects, bots: slice.bots }
    const listed = forArchive(slice, data)
    // Items stay the Board's, so a filter still counts hidden Needs you items. The saved choice is
    // judged against the Board too: opening Archive must not forget a bot or project with nothing archived.
    const archiveData = { ...viewData, botNames: listed.botNames, projects: listed.projects }
    // The Archive has no search box, so the words typed on the Board do not narrow it.
    const picked = applicable(selection, viewData)
    const sel = view === 'archive' ? { ...picked, query: '' } : picked
    const shown = (list) => list.filter((i) => matches(i, sel))
    const clear = () => {
      clearSelection(selection)
      search.value = ''
      redraw('filter-toggle')
    }
    const showFilter = (items, noun, source, jump) => {
      const bar = filterBar({ items, data: source, sel, state: filterState, noun, jump, onChange: redraw, onClear: clear })
      if (!bar) return
      filterBox.replaceChildren(bar)
      filterBox.hidden = false
    }

    if (view === 'archive') {
      showFilter(older, 'archived items', archiveData)
      const kept = shown(older)
      const list = data.detailsPending || data.detailsFailed || data.finishedKnown === false ? unread(data, 'Finished items') : archiveView(kept, openItem, data.fetchedAt, older.length - kept.length, archiveShown)
      archive.replaceChildren(...leftNote(data, (bot) => !data.hiddenBots?.includes(bot)), list)
      archive.hidden = false
      return
    }

    // Done keeps its heading with no bots too: it holds the only way into the Archive.
    const drawDone = () => {
      const narrow = root.clientWidth > 0 && root.clientWidth < NARROW_PX
      done.replaceChildren(...leftNote(data, (bot) => !data.hiddenBots?.includes(bot)), data.detailsPending || data.detailsFailed || data.finishedKnown === false ? doneUnread(data, openArchive) : doneView({ items: shown(recent), total: recent.length, older: older.length > 0, shown: doneShown, fold: doneFold, page: narrow ? DONE_ROWS_NARROW : DONE_ROWS, now: data.fetchedAt, onOpen: openItem, onArchive: openArchive }))
      done.hidden = false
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
      search.hidden = true
      drawDone()
      return
    }

    // The Board tab's count, as a way down to that panel. board.css shows it only where the panels stack.
    const needs = slice.items.filter((i) => i.status === 'needs_you').length
    const jump = () => {
      const panel = board.querySelector?.('#lane-needs_you')
      if (!panel) return
      panel.style.scrollMarginTop = `${head.offsetHeight + 8}px`
      panel.scrollIntoView({ block: 'start' })
      panel.focus({ preventScroll: true })
    }
    showFilter([...slice.items, ...recent], 'items', viewData, needs ? { count: needs, go: jump } : null)
    board.hidden = false
    search.hidden = false
    for (const lane of LANES) {
      const all = slice.items.filter((i) => i.status === lane.id)
      const items = shown(all)
      const hidden = all.length - items.length
      // A hidden Needs you item is marked on the lane itself, never only in the filter line.
      const lost = lane.id === 'needs_you' ? hidden : 0
      const lostMark = () => (lost ? [el('span', 'count count-lost', `+${lost}`)] : [])

      const sec = el('section', 'lane')
      sec.dataset.lane = lane.id
      sec.id = `lane-${lane.id}`
      sec.setAttribute('aria-labelledby', `head-${lane.id}`)
      if (lane.id === 'needs_you') {
        sec.tabIndex = -1
        // Amber while anything waits on you, whether or not the filter shows it.
        if (all.length) sec.dataset.hot = 'true'
      }
      const h = el('h2', 'lane-head')
      h.id = `head-${lane.id}`
      const counts = el('span', 'lane-counts')
      counts.append(el('span', `count${lane.id === 'needs_you' && items.length > 0 ? ' count-alert' : ''}`, String(items.length)), ...lostMark())
      h.append(statusIcon(lane.id, 15), el('span', null, lane.label), counts)
      sec.append(h)
      if (hidden) sec.append(el('p', `lane-hidden${lost ? ' lane-lost' : ''}`, `${hidden} hidden by the filter.`))
      else if (items.length === 0) sec.append(el('p', 'lane-empty', lane.empty))
      for (const it of items) sec.append(card(it, openItem))
      board.append(sec)
    }
    drawDone()
  }

  /** Draws again after a filter toggle and puts focus back on the control that was used. */
  function redraw(id) {
    draw()
    if (typeof root.querySelector === 'function') restoreFocus(root, { id })
  }

  function drawRefresh(focus) {
    // Rebuilding the Board can briefly shorten the page, and restoring focus can scroll it again.
    // Read the position for this redraw only: the user may scroll or leave while the read is pending.
    const page = state.phase === 'ok' && view === 'board' && !detail && !board.hidden ? document.scrollingElement : null
    const top = page?.scrollTop
    paint()
    if (focus) restoreFocus(root, focus)
    if (page && !board.hidden) page.scrollTop = top
    // Last, so a saved place reached by this draw is not overwritten by the position from before it.
    applyAim()
    keep()
  }

  // ---- Your place: saved as you go, and opened again when Orca has closed the page ----
  let saved = remember ? withTimeout(Promise.resolve().then(() => request('place.read')), 2000).then((a) => a?.place ?? null, () => null) : null
  let ready = !remember // nothing is saved over your place before it has been read back
  let written = ''
  let saving = null
  let aim = null // where to scroll to once what was there has been drawn
  let aimTimer = null
  let wanted = [] // the items to open again, once the board lists them
  let wantedFolds = []
  let openAgain = [] // "Show more" texts to open again on the item page
  let visible = true
  let missed = false // something changed while the panel was hidden

  function aimAt(mark) {
    aim = mark
    clearTimeout(aimTimer)
    aimTimer = setTimeout(() => (aim = null), 10000)
    aimTimer?.unref?.()
  }
  function applyAim() {
    if (!aim || !visible) return
    if (detail && detail.phase !== 'ok') return
    if (detail) expandIn(detailBox, openAgain)
    const reached = scrollToMark(aim, detail ? detailBox : null)
    const settled = state.phase === 'ok' && !state.data.detailsPending && !wanted.length && !(readsStatus(view) && !detail && statusView.headline() === null)
    // A section that fills later leaves the page short for now; the aim lasts until it times out.
    if (!settled || !reached) return
    openAgain = []
    aim = null
  }
  /** You took over: stop moving the page. */
  function dropAim() {
    aim = null
    openAgain = []
    wanted = []
  }

  function place() {
    const items = []
    for (let d = detail; d; d = d.prev) items.push({ id: d.item.id, from: d.from ?? 0 })
    return {
      v: 2,
      view,
      items,
      bot: botPage ? { name: botPage.bot, tab: botPage.tab, filter: botPage.filter, more: botPage.more ?? 0 } : null,
      filter: { bots: [...selection.bots], projects: [...selection.projects], query: selection.query },
      done: { extra: doneShown.extra, shut: doneFold.shut },
      archive: archiveShown.rows,
      newest: order.flipped ? order.newest : null,
      folds: [...openFolds],
      more: detail ? (aim ? openAgain : expandedIn(detailBox)) : [],
      bots: { sub: draft.sub ?? 'overview', mode: draft.mode ?? 'template', shipwright: draft.shipwrightOpen === true, work: [...(draft.work ?? [])] },
      status: statusView.place(),
      scroll: aim ?? scrollMark(detail ? detailBox : null, head.offsetHeight ?? 0)
    }
  }
  function write() {
    clearTimeout(saving)
    saving = null
    // Hidden, the page has no layout and would record the top.
    if (!ready || !visible || state.phase !== 'ok') return
    const next = place()
    const text = JSON.stringify(next)
    if (text === written) return
    written = text
    Promise.resolve()
      .then(() => request('place.write', next))
      .then((a) => a?.ok === true || (written = ''), () => (written = ''))
  }
  /** Orca closes a page without a word, so every change is saved shortly after it. */
  function keep() {
    if (!remember || saving) return
    saving = setTimeout(write, 300)
    saving?.unref?.()
  }

  function restore(p) {
    if (!p) return
    view = p.view
    for (const b of p.filter.bots) selection.bots.add(b)
    for (const id of p.filter.projects) selection.projects.add(id)
    selection.query = search.value = p.filter.query
    doneShown.extra = p.done.extra
    doneFold.shut = p.done.shut
    archiveShown.rows = p.archive
    if (p.newest !== null) Object.assign(order, { newest: p.newest, flipped: true })
    draft.sub = p.bots.sub
    draft.mode = p.bots.mode
    draft.shipwrightOpen = p.bots.shipwright
    draft.work = new Set(p.bots.work)
    if (p.bot) botPage = { bot: p.bot.name, tab: p.bot.tab, filter: p.bot.filter, more: p.bot.more, cache: {} }
    statusView.setPlace(p.status)
    wanted = p.items
    aimAt(p.scroll)
    if (!wanted.length) return
    openAgain = p.more
    wantedFolds = p.folds
  }
  /** Opens the saved item once the board lists it. Finished items arrive after the open ones. */
  function reopen() {
    if (!wanted.length || state.phase !== 'ok') return
    const listed = [...state.data.items, ...(state.data.finished ?? [])]
    const find = (id) => listed.find((i) => i.id === id)
    const it = find(wanted[0].id)
    if (!it) {
      // Gone, not late: you stay on its tab.
      if (!state.data.detailsPending) dropAim()
      return
    }
    const prev = wanted.slice(1).reverse().reduce((under, w) => (find(w.id) ? { item: find(w.id), phase: 'loading', trigger: null, prev: under, from: w.from } : under), null)
    const from = wanted[0].from
    const folds = wantedFolds
    wanted = []
    openItem(it, null, prev)
    Object.assign(detail, { from, restored: true })
    for (const f of folds) openFolds.add(f)
  }

  /** The open item as Orca has it now, in place: the answer you just gave shows where you were. */
  function rereadItem() {
    if (detail?.phase !== 'ok') return
    const seq = detailSeq
    const uid = detail.item.id
    withTimeout(Promise.resolve().then(() => request('item.read', { uid })), timeoutMs).then(
      (a) => {
        if (!detail || seq !== detailSeq || !visible || typing(root)) return
        if (!(a && a.ok === true && a.item && a.item.id === uid)) return
        if (JSON.stringify(a.item) === JSON.stringify(detail.data)) return
        const mark = scrollMark(detailBox, head.offsetHeight ?? 0)
        const more = expandedIn(detailBox)
        detail.data = a.item
        drawDetail()
        expandIn(detailBox, more)
        scrollToMark(mark, detailBox)
      },
      () => {}
    )
  }
  function onShown(next) {
    visible = next
    if (!next) return
    applyAim()
    load({ silent: true })
    rereadItem()
    if (readsStatus(view) || missed) readStatusPage()
    missed = false
  }

  // `silent` is an event-driven refresh: no loading state, no flicker, and it never redraws over
  // something you are using (an open item, the Bots forms, a text field). A failure keeps what is shown.
  let again = null // what was asked for while a read was on its way: 'change' or, from a person, 'asked'
  const readAgain = () => again && load({ silent: again === 'change' })
  async function load({ silent = false } = {}) {
    if (busy) {
      again = again === 'asked' || !silent ? 'asked' : 'change'
      return
    }
    again = null
    silent = silent && state.phase === 'ok'
    busy = true
    if (!silent) {
      if (state.phase !== 'ok') state = { phase: 'loading' }
      if (botPage) botPage.cache = {} // Refresh reads the page's numbers again too
      drawRefresh()
    }
    try {
      const answer = await withTimeout(Promise.resolve().then(() => (silent ? request('board.read', { silent: true }) : request('board.read'))), timeoutMs)
      state =
        answer && answer.ok === true && Array.isArray(answer.items)
          ? { phase: 'ok', data: answer }
          : { phase: 'error', at: Date.now(), message: (answer && typeof answer.message === 'string' && answer.message) || 'The board could not be read.' }
    } catch (e) {
      if (silent) {
        busy = false
        return void readAgain()
      }
      state = {
        phase: 'error',
        at: Date.now(),
        message: e && e.timedOut ? 'Reading the board took too long. Try again.' : 'Boatyard could not reach its reader. It may need approval before it can run.'
      }
    }
    busy = false
    if (saved && state.phase === 'ok') {
      const read = saved
      saved = null
      restore(await read)
      ready = true
    }
    if (again) queueMicrotask(readAgain)
    // A bot page's Work tab follows the board like the lanes do; its other tabs stay as they are.
    if (silent && (state.phase !== 'ok' || detail || (view === 'bots' && botPage?.tab !== 'work') || typing(root))) {
      // Keep the new data for the next draw, but leave the screen alone.
      if (state.phase === 'ok') {
        fresh.textContent = (view === 'status' && statusView.headline()) || headline(state.data, view)
        showNeeds()
        reopen()
      }
      return
    }
    try {
      drawRefresh(silent ? focusMark(root) : null)
      reopen()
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
      // A hidden panel reads nothing; it catches up when it is shown.
      if (!visible) return void (missed = true)
      load({ silent: true })
      rereadItem()
      // Before the lanes are up, Status waits for them.
      if (state.phase === 'loading') return
      if (!detail && (readsStatus(view) || now() - statusReadAt >= STATUS_EVERY_MS)) readStatusPage()
      else statusStale = true
    })
  }
  // Relative reset times move on while the board is open, without a redraw that would take focus.
  every(() => visible && usageTick?.(), 15000)?.unref?.()
  if (typeof document.addEventListener === 'function') document.addEventListener('visibilitychange', () => usageTick?.())
  every(() => {
    if (!visible || detail || (typeof document !== 'undefined' && document.hidden)) return
    if (readsStatus(view)) {
      readStatusPage()
      load({ silent: true })
    } else {
      // No event says a finished item has turned a day old, so an open Board draws again here.
      if (view === 'board' && !botPage && state.phase === 'ok' && now() > doneUntil && !typing(root)) drawRefresh(focusMark(root))
      if (statusStale) readStatusPage()
      // Should a change never be announced, what is still on its way is asked for again.
      if (state.phase === 'ok' && (state.data.detailsPending || state.data.refreshing || state.data.unconfirmed?.some((x) => !x.unlisted))) load({ silent: true })
    }
  }, STATUS_EVERY_MS)?.unref?.()
  // The count on the Status tab is read once the lanes are up, so it never holds them back.
  if (remember) {
    for (const type of ['click', 'input', 'change', 'toggle', 'keyup']) root.addEventListener(type, keep, true)
    for (const type of ['wheel', 'pointerdown', 'keydown']) root.addEventListener(type, dropAim, true)
    const win = typeof window !== 'undefined' ? window : null
    win?.addEventListener?.('scroll', keep, { passive: true })
    // Clicking elsewhere in Orca takes the focus first: the last moment before the page may go.
    win?.addEventListener?.('blur', write)
    if (typeof ResizeObserver === 'function') new ResizeObserver(() => applyAim()).observe(root)
  }
  watchShown?.(onShown)
  load().finally(readStatusPage)
}
