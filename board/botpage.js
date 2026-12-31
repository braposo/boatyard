// One bot's page, opened from its name on the Bots tab: Work, Stats and Setup. Every number here
// was reported by Orca; one that was not says so.
import { botSkills, confirmFlow } from './skillsui.js'
import { friendlyModel, projectPills, versionPills } from './names.js'
import { face } from './face.js'
import { questionTag } from './icons.js'

const PAGE = 50
const STATUS_GROUPS = [
  ['needs_you', 'Needs you'],
  ['in_progress', 'In progress'],
  ['waiting', 'Waiting'],
  ['planned', 'Planned']
]
const TABS = [['work', 'Work'], ['stats', 'Stats'], ['setup', 'Setup']]
const el = (tag, cls, text) => {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text !== undefined) n.textContent = text
  return n
}
const button = (label, cls, onClick) => {
  const b = el('button', cls, label)
  b.type = 'button'
  b.addEventListener('click', onClick)
  return b
}
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const day = (ms) => new Date(ms).toLocaleDateString([], { day: 'numeric', month: 'short' })

export function duration(ms) {
  const m = Math.round(ms / 60000)
  if (m < 1) return 'under 1m'
  if (m < 60) return `${m}m`
  const h = Math.floor(m / 60)
  if (h < 24) return m % 60 ? `${h}h ${m % 60}m` : `${h}h`
  return h % 24 ? `${Math.floor(h / 24)}d ${h % 24}h` : `${Math.floor(h / 24)}d`
}
export const tokens = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n))
export const money = (n) => (n > 0 && n < 0.01 ? 'under $0.01' : `≈ $${n.toFixed(2)}`)
const ago = (ms, now) => (now - ms < 60000 ? 'just now' : `${duration(now - ms).split(' ')[0]} ago`)

function block(title) {
  const s = el('section', 'detail-block')
  s.append(el('h3', 'section-head', title))
  return s
}
const note = (t) => el('p', 'field-hint', t)
const empty = (t) => el('p', 'lane-empty', t)

/** Asked once per visit (and again after Refresh or a failure); redraws reuse the answer. */
function ask(page, key, request, name, input) {
  const cache = page.cache
  cache[key] ??= Promise.resolve()
    .then(() => request(name, input))
    .then((a) => (a && a.ok === true ? a : { ok: false, message: a?.message }), () => ({ ok: false }))
    .then((a) => {
      if (!a.ok) delete cache[key]
      return a
    })
  return cache[key]
}

// ---- Work ----
function openCard(item, now, onOpen) {
  const li = el('li', `card${item.status === 'needs_you' ? ' card-action' : ''}`)
  const title = el('h4', 'title')
  const b = button(item.name ?? item.title, 'title-btn', () => onOpen(item, b))
  b.dataset.uid = item.id
  b.setAttribute('aria-label', `Open item ${item.number}: ${item.title}`)
  title.append(b)
  const head = el('div', 'card-head')
  head.append(title, el('span', 'id', `#${item.number}`))
  const meta = el('p', 'meta-line')
  meta.append(...projectPills(item), ...versionPills(item))
  if (item.kind === 'action') meta.append(questionTag(() => b.click()))
  if (item.createdAt) meta.append(el('span', 'origin', `made ${ago(item.createdAt, now)}`))
  li.append(head, meta)
  return li
}

function finishedList(items, onOpen, page) {
  const box = el('div', 'bp-finished')
  const ul = el('ul', 'bp-rows')
  const more = button('', 'btn more', () => ((page.more = shown + PAGE), show()))
  let shown = 0
  const show = () => {
    for (const it of items.slice(shown, Math.max(shown + PAGE, page.more ?? 0))) {
      const li = el('li')
      const row = button(undefined, 'bp-row', () => onOpen(it, row))
      row.dataset.uid = it.id
      row.setAttribute('aria-label', `Open item ${it.number}: ${it.title}`)
      const marks = el('span', 'bp-marks')
      marks.append(...projectPills(it), ...versionPills(it))
      if (it.outcome === 'Cancelled') marks.append(el('span', 'badge', it.outcome))
      if (it.proof === false) marks.append(el('span', 'noproof', 'No proof'))
      marks.append(el('span', 'bp-date', it.closedAt ? day(it.closedAt) : 'No completion time'))
      row.append(el('span', 'id', `#${it.number}`), el('span', 'bp-row-title', it.name ?? it.title), marks)
      li.append(row)
      ul.append(li)
    }
    shown = Math.min(items.length, Math.max(shown + PAGE, page.more ?? 0))
    more.hidden = shown >= items.length
    more.textContent = `Show more (${items.length - shown} left)`
  }
  show()
  box.append(ul, more)
  return box
}

/** Open items by status; finished ones only when you pick that filter. */
function workTab({ page, open, finished, data, onOpen }) {
  const box = el('div', 'bp-stack')
  const filters = el('div', 'bp-filters')
  filters.setAttribute('role', 'group')
  filters.setAttribute('aria-label', 'Show items')
  const body = el('div', 'bp-stack')
  const choices = [
    ['open', 'Open', open.length],
    ...STATUS_GROUPS.map(([id, label]) => [id, label, open.filter((i) => i.status === id).length]),
    ['finished', 'Finished', data.finishedKnown ? finished.length : null]
  ]
  const buttons = {}
  const show = (id) => {
    page.filter = id
    for (const [k, b] of Object.entries(buttons)) b.setAttribute('aria-pressed', String(k === id))
    if (id === 'finished') {
      body.replaceChildren(!data.finishedKnown ? empty(data.detailsPending ? 'Reading finished items…' : 'Finished items could not be read.') : finished.length ? finishedList(finished, onOpen, page) : empty('Nothing finished yet.'))
      return
    }
    const groups = STATUS_GROUPS.filter(([status]) => id === 'open' || id === status)
      .map(([status, label]) => ({ label, items: open.filter((i) => i.status === status) }))
      .filter((g) => g.items.length)
    if (!groups.length) return void body.replaceChildren(empty(id === 'open' ? 'No open items.' : 'No items with this status.'))
    const lanes = el('div', `bp-lanes${id === 'open' ? '' : ' bp-lanes-one'}`)
    for (const g of groups) {
      const sec = el('section', 'bp-group')
      const ul = el('ul', 'bp-cards')
      for (const item of g.items) ul.append(openCard(item, data.fetchedAt, onOpen))
      sec.append(el('h3', 'group-head', `${g.label} ${g.items.length}`), ul)
      lanes.append(sec)
    }
    body.replaceChildren(lanes)
  }
  for (const [id, label, n] of choices) {
    const b = button(undefined, 'bp-filter', () => show(id))
    b.append(el('span', '', label))
    if (n !== null) b.append(el('span', 'count', String(n)))
    buttons[id] = b
    filters.append(b)
  }
  show(page.filter)
  box.append(filters, body)
  return box
}

// ---- Stats ----
function tile(label, value, sub) {
  const t = el('div', 'wk-tile')
  const v = el('p', 'wk-tile-value', value)
  const s = el('p', 'wk-tile-sub', sub)
  t.append(el('span', 'wk-tile-label', label), v, s)
  return { node: t, set: (a, b) => ((v.textContent = a), (s.textContent = b)) }
}

function timesInto(host, a) {
  if (!a.ok) return host.replaceChildren(empty(a.message || 'Item histories could not be read.'))
  if (!a.read && a.asked) return host.replaceChildren(empty('Item histories could not be read.'))
  if (!a.rows.length) return host.replaceChildren(empty('No item has been In progress, Waiting or Needs you yet.'))
  const max = Math.max(...a.rows.map((r) => r.median))
  const table = el('table', 'bp-table')
  for (const r of a.rows) {
    const tr = el('tr')
    const th = el('th', '', STATUS_GROUPS.find(([id]) => id === r.status)[1])
    th.setAttribute('scope', 'row')
    th.append(el('span', 'bp-sub', plural(r.items, 'item')))
    const bar = el('td', 'bp-bar')
    const track = el('div', 'meter-track')
    track.setAttribute('aria-hidden', 'true')
    const fill = el('div', 'meter-fill')
    fill.style.setProperty('--pct', String(max ? Math.round((r.median / max) * 100) : 0))
    track.append(fill)
    bar.append(track)
    tr.append(th, bar, el('td', 'bp-num', duration(r.median)))
    table.append(tr)
  }
  const lines = [`Median per item${a.since ? `, items made since ${day(a.since)}` : ''}. It is how long items sat there, not time the bot was working. Open items count up to now.`]
  if (a.asked < a.total) lines.push(`Covers ${a.asked} of ${a.total} items: all open ones first, then the latest finished.`)
  if (a.read < a.asked) lines.push(`${plural(a.asked - a.read, 'item history', 'item histories')} could not be read and ${a.asked - a.read === 1 ? 'is' : 'are'} left out.`)
  host.replaceChildren(table, note(lines.join(' ')))
}

function automationsInto(host, a) {
  if (!a.ok || !a.automations) return host.replaceChildren(empty(a.message || 'Automations could not be read.'))
  if (!a.automations.length) return host.replaceChildren(empty('No automations run for this bot.'))
  host.replaceChildren()
  for (const x of a.automations) {
    const box = el('div', 'bp-box')
    const dl = el('dl', 'bp-facts')
    const fact = (k, v, sub) => {
      const d = el('div')
      d.append(el('dt', '', k), el('dd', '', v))
      if (sub) d.append(el('dd', 'bp-sub', sub))
      dl.append(d)
    }
    const part = (n) => (n < x.runs ? `${n} of ${x.runs} runs` : '')
    fact('Runs', String(x.runs))
    fact('Finished', String(x.finished))
    fact('Failed', String(x.failed))
    if (x.skipped) fact('Skipped', String(x.skipped))
    if (x.runs) {
      fact('Tokens', x.tokens === null ? 'Not recorded' : tokens(x.tokens), x.tokens === null ? '' : part(x.tokenRuns))
      fact('Estimated cost', x.cost === null ? 'Not recorded' : money(x.cost), x.cost === null ? '' : part(x.costRuns))
    }
    box.append(el('h4', 'bp-box-title', x.name), dl)
    if (x.since) box.append(note(`Runs since ${day(x.since)}.`))
    host.append(box)
  }
  host.append(note('Automation runs only. Cost is Orca’s estimate at API prices. It is not a bill.'))
}

function statsTab({ page, open, finished, data, request }) {
  const box = el('div', 'bp-stack')
  const done = finished.filter((i) => i.outcome === 'Done')
  const cancelled = finished.length - done.length
  const spans = done.filter((i) => i.createdAt && i.closedAt >= i.createdAt).map((i) => i.closedAt - i.createdAt).sort((a, b) => a - b)
  const mid = Math.floor(spans.length / 2)
  const median = !spans.length ? null : spans.length % 2 ? spans[mid] : (spans[mid - 1] + spans[mid]) / 2
  const needs = open.filter((i) => i.status === 'needs_you').length
  const known = data.finishedKnown
  const chats = tile('Chats', 'Reading…', '')
  const tiles = el('div', 'wk-stats')
  const row = el('div', 'wk-tiles bp-tiles')
  row.append(
    tile('Open', String(open.length), needs ? `${needs} ${needs === 1 ? 'needs' : 'need'} you` : 'none need you').node,
    tile('Items done', known ? String(done.length) : 'Not read', known && cancelled ? `${cancelled} more cancelled` : '').node,
    tile('Time to close', !known ? 'Not read' : median === null ? 'No data' : duration(median), !known ? '' : median === null ? 'needs a done item' : `median of ${spans.length}, calendar time`).node,
    chats.node
  )
  const lines = ['Requests that never became an item are not counted.']
  if (data.finishedTruncated || data.truncated) lines.push('There are more items than Boatyard reads, so these counts are partial.')
  tiles.append(row, note(lines.join(' ')))
  const times = block('Time in each status')
  const timesHost = el('div', 'bp-host')
  timesHost.append(empty('Reading item histories…'))
  times.append(timesHost)
  const autos = block('Automations')
  const autosHost = el('div', 'bp-host')
  autosHost.append(empty('Reading automation runs…'))
  autos.append(autosHost)
  const two = el('div', 'bp-two')
  two.append(times, autos)
  box.append(tiles, two)
  ask(page, 'times', request, 'bot.times', { bot: page.bot }).then((a) => timesInto(timesHost, a))
  ask(page, 'stats', request, 'bot.stats', { bot: page.bot }).then((a) => {
    if (!a.ok || !a.chats) chats.set('Not read', '')
    else chats.set(String(a.chats.count), a.chats.lastAt ? `last active ${ago(a.chats.lastAt, Date.now())}` : '')
    automationsInto(autosHost, a)
  })
  return box
}

// ---- Setup ----
function select(label, options, value) {
  const wrap = el('label', 'field')
  const s = el('select', 'field-input')
  const fill = (rows, chosen) => {
    s.replaceChildren(...rows.map(([v, t]) => {
      const o = el('option', '', t)
      o.value = v
      return o
    }))
    s.value = chosen
  }
  fill(options, value)
  wrap.append(el('span', 'field-label', label), s)
  return { node: wrap, input: s, fill }
}

function modelInto(host, a, { page, request, reload }) {
  if (!a.ok || !Array.isArray(a.agents)) return host.replaceChildren(empty(a.message || 'The model choices could not be read.'))
  const box = el('div', 'bp-box')
  box.append(el('p', 'bp-box-title', a.agent ? `Agent: ${a.agent}` : 'Agent not reported'), note('Orca does not tell plugins the saved model or effort, so they are not shown here.'))
  const status = el('p', 'form-status')
  status.setAttribute('role', 'status')
  status.textContent = page.saved ?? ''
  host.replaceChildren(box, status)
  if (!a.agents.length) return box.append(note('Orca lists no models to choose from.'))
  const confirmHost = el('div', 'confirm-host')
  const form = el('div', 'bp-form')
  form.hidden = true
  const current = a.agents.some((x) => x.agent === a.agent) ? a.agent : a.agents[0].agent
  const agent = select('Agent', a.agents.map((x) => [x.agent, x.agent]), current)
  const rows = () => a.agents.find((x) => x.agent === agent.input.value)?.models ?? []
  const models = () => [['', 'Leave as it is'], ['default', 'Default model'], ...rows().map((m) => [m.id, friendlyModel(agent.input.value, m.id)])]
  const model = select('Model', models(), '')
  const efforts = () => {
    const picked = rows().find((m) => m.id === model.input.value)
    const list = [...new Set((picked ? [picked] : rows()).flatMap((m) => m.efforts))]
    return [['', 'Leave as it is'], ['default', 'Default effort'], ...list.map((e) => [e, e])]
  }
  const effort = select('Effort', efforts(), '')
  const reset = () => confirmHost.replaceChildren()
  agent.input.addEventListener('change', () => (reset(), model.fill(models(), ''), effort.fill(efforts(), '')))
  model.input.addEventListener('change', () => (reset(), effort.fill(efforts(), '')))
  effort.input.addEventListener('change', reset)
  const review = button('Review change', 'btn btn-primary', () =>
    confirmFlow({ request, input: { kind: 'bot.default', bot: page.bot, agent: agent.input.value, model: model.input.value, effort: effort.input.value }, host: confirmHost, note: status, done: (message) => {
      page.saved = message
      delete page.cache.setup
      delete page.cache.follow
      load(host, { page, request })
      reload?.()
    } })
  )
  form.append(agent.node, model.node, effort.node, review, confirmHost)
  const change = button('Change', 'btn', () => {
    form.hidden = !form.hidden
    change.setAttribute('aria-expanded', String(!form.hidden))
  })
  change.setAttribute('aria-expanded', 'false')
  box.append(change, form)
}
// ---- Switch model by usage ----
const when = (ms) => new Date(ms).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

function followInto(host, a, ctx) {
  const { page, request, changed } = ctx
  if (!a.ok) return host.replaceChildren(empty(a.message || 'Could not read whether Switch model by usage is on.'))
  // A private bot is offered nothing and told nothing.
  if (!a.offered) return host.replaceChildren(...(a.message ? [note(a.message)] : []))
  const box = el('div', 'bp-box')
  const status = el('p', 'form-status')
  status.setAttribute('role', 'status')
  status.textContent = page.followed ?? ''
  const confirmHost = el('div', 'confirm-host')
  const confirm = (input) =>
    confirmFlow({ request, input: { bot: page.bot, ...input }, host: confirmHost, note: status, done: (message) => {
      page.followed = message
      changed()
    } })
  const type = select('Type of work', a.types, a.type)
  type.input.addEventListener('change', () => confirmHost.replaceChildren())
  if (!a.on) {
    box.append(el('p', 'bp-box-title', 'Off'), note('When on, Boatyard changes this bot’s model, and sometimes its provider, without asking.'))
    box.append(type.node, button('Turn on', 'btn', () => confirm({ kind: 'follow.on', type: type.input.value })))
  } else {
    const line = a.since && !a.held ? `On: ${friendlyModel(a.agent, a.model)} since ${when(a.since)}, because ${a.reason}.` : 'On. Nothing has changed yet.'
    box.append(el('p', 'bp-box-title', a.held ? `On: staying on ${a.held.agent}` : line))
    if (a.held) box.append(note(`Its provider was changed outside Boatyard on ${when(a.held.at)}. Boatyard keeps that until ${a.held.agent} is nearly full or signed out.`))
    if (a.note) box.append(note(`Last check${a.checkedAt ? `, ${when(a.checkedAt)}` : ''}: ${a.note}.`))
    if (a.changes.length) {
      const list = el('ul', 'bp-changes')
      for (const c of a.changes) list.append(el('li', 'field-hint', `${when(c.at)}: ${c.agent}, ${friendlyModel(c.agent, c.model)}, because ${c.why}.`))
      box.append(el('p', 'field-label', 'Recent changes'), list)
    }
    box.append(note('A later change overwrites a model you set for the same provider in Orca’s settings.'))
    box.append(type.node, button('Change type of work', 'btn', () => confirm({ kind: 'follow.on', type: type.input.value })))
    const restore = select('When turned off', [['', 'Keep the current model'], ['default', `Put back ${a.before}, default model`], ...a.beforeModels.map((m) => [m.id, `Put back ${a.before}, ${friendlyModel(a.before, m.id)}`])], '')
    const efforts = () => {
      const picked = a.beforeModels.find((m) => m.id === restore.input.value)
      const list = [...new Set((picked ? [picked] : a.beforeModels).flatMap((m) => m.efforts))]
      return [['', 'Leave effort as it is'], ['default', 'Default effort'], ...list.map((e) => [e, `${e} effort`])]
    }
    const effort = select('Effort to put back', efforts(), '')
    effort.node.hidden = true
    restore.input.addEventListener('change', () => {
      confirmHost.replaceChildren()
      effort.fill(efforts(), '')
      effort.node.hidden = !restore.input.value
    })
    effort.input.addEventListener('change', () => confirmHost.replaceChildren())
    box.append(restore.node, effort.node, note('Boatyard cannot read the old effort. If the bot had one, choose it here.'), button('Turn off', 'btn', () => confirm({ kind: 'follow.off', restore: restore.input.value, effort: restore.input.value ? effort.input.value : '' })))
  }
  if (a.others) box.append(button('Turn off for every bot', 'btn btn-quiet', () => confirm({ kind: 'follow.offAll' })))
  box.append(confirmHost)
  host.replaceChildren(box, status)
}

const load = (host, ctx) => ask(ctx.page, 'setup', ctx.request, 'bot.setup', { bot: ctx.page.bot }).then((a) => modelInto(host, a, ctx))

function setupTab({ page, request }) {
  const box = el('div', 'bp-two bp-setup')
  const skills = el('div', 'bp-skills')
  skills.append(empty('Reading skills…'))
  const follow = block('Switch model by usage')
  const followHost = el('div', 'bp-host')
  followHost.append(empty('Reading…'))
  follow.append(followHost)
  const model = block('Default model')
  const modelHost = el('div', 'bp-host')
  modelHost.append(empty('Reading model choices…'))
  model.append(modelHost)
  const right = el('div', 'bp-stack')
  right.append(follow, model)
  box.append(skills, right)
  const followed = () =>
    ask(page, 'follow', request, 'bot.follow', { bot: page.bot }).then((a) => followInto(followHost, a, { page, request, changed: () => {
      // The default model may have changed with it.
      delete page.cache.follow
      delete page.cache.setup
      followed()
      load(modelHost, { page, request, reload: followed })
    } }))
  let said = ''
  const read = () =>
    ask(page, 'skills', request, 'skills.read', {}).then((r) => {
      if (!r.ok || !Array.isArray(r.bots) || !Array.isArray(r.library)) return skills.replaceChildren(empty(r.message || 'Skills could not be read.'))
      skills.replaceChildren(botSkills({ request, bot: r.bots.find((b) => b.name === page.bot) ?? null, library: r.library, initialNote: said, reload: (_bot, message) => {
        said = message
        delete page.cache.skills
        read()
      } }))
    })
  read()
  followed()
  load(modelHost, { page, request, reload: followed })
  return box
}

/** Said while an item has left the open list and is on no finished one: it may have finished, been
 *  cancelled or moved, so neither list is claimed to have it. `shows` picks the bots counted. */
export function leftNote(data, shows) {
  const left = (data.unconfirmed ?? []).filter((x) => shows(x.bot))
  const say = (items, after) => {
    const n = items.length
    return n ? [el('p', 'info', `${n} ${n === 1 ? 'item' : 'items'} left the open list${after(n === 1)}`)] : []
  }
  return [
    ...say(left.filter((x) => !x.unlisted), () => '. Done has not been read again yet.'),
    ...say(left.filter((x) => x.unlisted && !x.partial), (one) => ` and ${one ? 'is' : 'are'} not in Done. ${one ? 'It' : 'They'} may have been moved or hidden.`),
    ...say(left.filter((x) => x.partial), (one) => ` and ${one ? 'was' : 'were'} not found in the part of Done that was read.`)
  ]
}

export function botPageView({ page, data, request, onOpen }) {
  const open = data.items.filter((i) => i.bot === page.bot).sort((a, b) => (a.createdAt ?? Infinity) - (b.createdAt ?? Infinity) || a.number - b.number)
  const finished = data.finished.filter((i) => i.bot === page.bot)
  const sec = el('article', 'bp')

  const head = el('header', 'bp-id')
  const row = el('div', 'bp-id-row')
  const name = el('h2', 'bp-name')
  name.append(face(page.bot, 'l'), el('span', '', page.bot))
  const said = el('p', 'form-status error')
  said.setAttribute('role', 'status')
  const chat = button('Open chat', 'btn btn-quiet', () => {
    chat.disabled = true
    said.textContent = ''
    Promise.resolve()
      .then(() => request('bots.chat', { bot: page.bot }))
      .then((a) => (said.textContent = a && a.ok === true ? '' : a?.message || 'Orca could not open that chat.'), () => (said.textContent = 'Orca could not open that chat.'))
      .then(() => (chat.disabled = false))
  })
  row.append(name, chat)
  const pills = el('div', 'bot-pills')
  const needs = open.filter((i) => i.status === 'needs_you').length
  if (needs) pills.append(el('span', 'pill-chip pill-alert', `${needs} Needs you`))
  const done = finished.filter((i) => i.outcome === 'Done').length
  pills.append(el('span', 'bot-counts', data.finishedKnown ? `${open.length} open · ${done} done` : `${open.length} open`))
  head.append(row, pills, said, ...leftNote(data, (bot) => bot === page.bot))

  const seg = el('div', 'seg bp-seg')
  seg.setAttribute('role', 'group')
  seg.setAttribute('aria-label', 'Bot page sections')
  const body = el('div', 'bp-body')
  const buttons = {}
  const views = {
    work: () => workTab({ page, open, finished, data, onOpen }),
    stats: () => statsTab({ page, open, finished, data, request }),
    setup: () => setupTab({ page, request })
  }
  const show = (id) => {
    page.tab = id
    for (const [k, b] of Object.entries(buttons)) b.setAttribute('aria-pressed', String(k === id))
    body.replaceChildren(views[id]())
  }
  for (const [id, label] of TABS) {
    const b = button(undefined, 'seg-btn', () => show(id))
    b.append(el('span', 'seg-label', label))
    if (id === 'work') b.append(el('span', 'count', String(open.length)))
    buttons[id] = b
    seg.append(b)
  }
  sec.append(head, seg, body)
  show(page.tab)
  return sec
}
