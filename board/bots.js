// The Bots tab (Calm Ledger): a four-part switch (Overview, Create bot, Templates, Defaults). Overview merges each
// bot's checkup and skills into one card. Create bot is one builder that shows the exact command and
// runs nothing. Templates lists examples and the community ones, whose buttons open Orca's own link.
// Kept apart from render.js on purpose.
import { checkup, CHECKUP_DAYS, groupItemsByStatus } from './checkup.mjs'
import { TEMPLATES, isTemplateLink } from './templates.mjs'
import { botSkills, createBuilder, shipwrightStart } from './skillsui.js'
import { defaultsPanel } from './defaultsui.js'

const DAY_MS = 86400000
const el = (tag, cls, text) => {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text !== undefined) n.textContent = text
  return n
}
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`
const shortAge = (ms, now) => {
  const d = Math.floor((now - ms) / DAY_MS)
  return d < 1 ? '<1d' : `${d}d`
}
const SUBS = [
  ['overview', 'Overview'],
  ['create', 'Create bot'],
  ['templates', 'Templates'],
  ['defaults', 'Defaults']
]

function botDot(name) {
  const dot = el('span', 'bot-dot')
  let h = 0
  for (const ch of String(name)) h = (h * 31 + ch.charCodeAt(0)) % 360
  dot.style.setProperty('--bot-hue', String(h))
  dot.setAttribute('aria-hidden', 'true')
  return dot
}

function pill(text, tone) {
  return el('span', `pill-chip pill-${tone}`, text)
}

/** Every open item for one bot, grouped by status. */
function botItemGroups({ items, now, onOpen, idPrefix }) {
  const box = el('div', 'bot-items')
  for (const g of groupItemsByStatus(items)) {
    const sec = el('section', 'bot-item-group')
    sec.dataset.status = g.status
    const headId = `${idPrefix}-${g.status}`
    sec.setAttribute('aria-labelledby', headId)
    const head = el('h4', 'bot-item-group-head')
    head.id = headId
    head.append(el('span', 'bot-item-group-label', g.label), el('span', `count${g.status === 'needs_you' ? ' count-alert' : ''}`, String(g.items.length)))
    const ul = el('ul', 'bot-item-list')
    for (const item of g.items) {
      const li = el('li', 'bot-item')
      const b = el('button', 'bot-item-btn')
      b.type = 'button'
      b.title = item.title
      b.setAttribute('aria-label', `Open item ${item.number}: ${item.title}`)
      b.append(el('span', 'bot-item-num', `#${item.number}`), el('span', 'bot-item-title', item.title))
      if (item.kind === 'action') {
        const badge = el('span', 'badge badge-action', 'Question')
        badge.title = 'Orca holds a question for you on this item'
        b.append(badge)
      }
      if (item.createdAt !== null) b.append(el('span', 'bot-item-age', shortAge(item.createdAt, now)))
      b.addEventListener('click', () => onOpen(item, b))
      li.append(b)
      ul.append(li)
    }
    sec.append(head, ul)
    box.append(sec)
  }
  return box
}

/** One bot: health on top, open items grouped by status, skills below, all in the same card. */
function botCard({ r, now, onOpen, onChat, chatError, skillsNode, idPrefix }) {
  const li = el('li', 'bot-card')
  const head = el('div', 'bot-card-head')
  const name = el('h3', 'checkup-name')
  name.append(botDot(r.bot), el('span', 'bot-card-name', r.bot))
  const chatNote = el('p', `form-status chat-status${chatError ? ' error' : ''}`, chatError)
  chatNote.setAttribute('role', 'status')
  const chat = el('button', 'btn btn-quiet', 'Open chat')
  chat.type = 'button'
  chat.setAttribute('aria-label', `Open chat with ${r.bot}`)
  chat.addEventListener('click', () => onChat(r.bot, chat))
  const side = el('div', 'bot-card-side')
  side.append(el('span', 'count', `${r.open} open`), chat)
  head.append(name, side)
  li.append(head, chatNote)
  const line = el('div', 'bot-pills')
  const alerts = []
  if (r.needsYou > 0) alerts.push(pill(`${r.needsYou} Needs you`, 'alert'))
  if (r.staleCount > 0) alerts.push(pill(`${r.staleCount} Waiting >${CHECKUP_DAYS}d`, 'warn'))
  if (r.failed > 0) alerts.push(pill(`${r.failed} Failed worker (${CHECKUP_DAYS}d)`, 'danger'))
  if (alerts.length) line.append(...alerts)
  else line.append(pill(r.open === 0 ? 'Idle' : 'Nothing overdue', 'quiet'))
  line.append(el('span', 'bot-counts', r.open === 0 ? 'No open items.' : `${r.byStatus.planned} planned · ${r.byStatus.in_progress} in progress · ${r.byStatus.waiting} waiting`))
  li.append(line)
  if (r.items.length > 0) li.append(botItemGroups({ items: r.items, now, onOpen, idPrefix }))
  li.append(skillsNode)
  return li
}

function templatesPanel({ openExternal, skills, onUse }) {
  const wrap = el('div', 'templates')
  const group = (id, title, intro) => {
    const sec = el('section', 'bots-block')
    sec.setAttribute('aria-labelledby', id)
    const h = el('h2', 'section-head', title)
    h.id = id
    sec.append(h)
    if (intro) sec.append(el('p', 'bots-intro', intro))
    return sec
  }
  const local = (skills ? skills.templates : []).filter((x) => x.source === 'example' || x.source === 'mine')
  const ex = group('examples-head', 'Examples and yours', 'Starting points that live on this computer. Use one to fill the Create bot form.')
  if (!skills) ex.append(el('p', 'lane-empty', 'Reading templates…'))
  else if (!local.length) ex.append(el('p', 'lane-empty', 'No local templates yet.'))
  else {
    const list = el('ul', 'template-list')
    for (const t of local) {
      const li = el('li', 'template')
      li.append(el('h3', 'template-name', t.name), el('p', 'template-purpose', t.purpose), el('p', 'template-note', t.source === 'mine' ? 'Saved by you.' : 'Bundled example.'))
      const actions = el('div', 'actions')
      const b = el('button', 'btn', 'Use in Create bot')
      b.type = 'button'
      b.setAttribute('aria-label', `Use in Create bot: ${t.name}`)
      b.addEventListener('click', () => onUse(t))
      actions.append(b)
      li.append(actions)
      list.append(li)
    }
    ex.append(list)
  }
  const com = group('community-head', 'Community templates', 'Bot templates from pstack-orca (MIT, Lauren Tan and Asuma Yamada). Add to Orca opens Orca’s own add link in your browser, where you confirm. Read the template upstream first.')
  const list = el('ul', 'template-list')
  for (const t of TEMPLATES) {
    const li = el('li', 'template')
    li.append(el('h3', 'template-name', t.name), el('p', 'template-purpose', t.purpose), el('p', 'template-note', t.note))
    const note = el('p', 'form-status')
    note.setAttribute('role', 'status')
    const open = (url, label, cls) => {
      const b = el('button', cls, label)
      b.type = 'button'
      b.setAttribute('aria-label', `${label}: ${t.name}`)
      b.addEventListener('click', () => {
        if (!isTemplateLink(url)) return void (note.textContent = 'That link is not allowed.')
        Promise.resolve()
          .then(() => (openExternal ? openExternal(url) : Promise.reject(new Error('unavailable'))))
          .then((r) => (note.textContent = r && r.opened === false ? 'The link was not opened.' : ''), () => (note.textContent = 'The link could not be opened.'))
      })
      return b
    }
    const actions = el('div', 'actions')
    actions.append(open(t.share, 'Add to Orca', 'btn btn-primary'), open(t.source, 'View source on GitHub', 'btn'))
    li.append(actions, note)
    list.append(li)
  }
  com.append(list)
  wrap.append(ex, com)
  return wrap
}

/** `draft` holds the form text and the chosen part between redraws (Refresh, switching views); memory only. */
export function botsView({ data, now, request, openExternal, onOpen, draft = {} }) {
  const wrap = el('div', 'bots')
  const rows = checkup(data.items, data.botNames ?? [], now)
  let skills = null // set once skills.read answers
  let failure = ''
  let lastNote = null // { bot, text } shown inside that bot's card after a confirmed change

  // ---- Switch ----
  const bar = el('div', 'bots-bar')
  const seg = el('div', 'seg')
  seg.setAttribute('role', 'group')
  seg.setAttribute('aria-label', 'Bots sections')
  const buttons = {}
  const counts = {}
  for (const [id, label] of SUBS) {
    const b = el('button', 'seg-btn')
    b.type = 'button'
    b.append(el('span', 'seg-label', label))
    if (id !== 'create' && id !== 'defaults') {
      counts[id] = el('span', 'count', '0')
      b.append(counts[id])
    }
    b.addEventListener('click', () => setSub(id))
    buttons[id] = b
    seg.append(b)
  }
  bar.append(seg, el('p', 'bots-note', 'Boatyard asks before it changes anything. Skills are never deleted.'))
  const panels = { overview: el('div', 'panel panel-overview'), create: el('div', 'panel panel-create'), templates: el('div', 'panel panel-templates'), defaults: el('div', 'panel panel-defaults') }
  wrap.append(bar, panels.overview, panels.create, panels.templates, panels.defaults)
  const sub = () => (Object.hasOwn(panels, draft.sub) ? draft.sub : 'overview')
  function setSub(id) {
    draft.sub = id
    for (const [k, b] of Object.entries(buttons)) b.setAttribute('aria-pressed', String(k === id))
    for (const [k, p] of Object.entries(panels)) p.hidden = k !== id
    // Read only when you open it.
    if (id === 'defaults') panels.defaults.replaceChildren(defaultsPanel({ request }))
  }

  function drawCounts() {
    counts.overview.textContent = String(rows.length)
    counts.templates.textContent = String(TEMPLATES.length + (skills ? skills.templates.filter((x) => x.source === 'example' || x.source === 'mine').length : 0))
  }

  function skeleton() {
    const box = el('div', 'bot-skills bot-skills-skel')
    box.append(el('p', 'lane-empty', failure ? 'Skills could not be read.' : 'Reading skills…'))
    return box
  }

  // Errors are kept by bot, so a redraw (skills arriving) does not lose them.
  const chatErrors = new Map()
  function openChat(bot, button) {
    button.disabled = true
    chatErrors.delete(bot)
    const failed = (text) => chatErrors.set(bot, text || 'Orca could not open that chat.')
    return Promise.resolve()
      .then(() => request('bots.chat', { bot }))
      .then((a) => (a && a.ok === true ? undefined : failed(a && a.message)), () => failed())
      .then(() => {
        button.disabled = false
        if (chatErrors.has(bot)) drawOverview()
      })
  }

  function drawOverview() {
    const sec = panels.overview
    sec.replaceChildren()
    if (skills?.shipwright) sec.append(shipwrightStart(skills.shipwright))
    if (rows.length === 0) return sec.append(el('p', 'lane-empty', 'No bots to check.'))
    if (failure) sec.append(el('p', 'form-status error', failure))
    const list = el('ul', 'bot-grid')
    let idx = 0
    for (const r of rows) {
      let node
      if (!skills) node = skeleton()
      else {
        const mine = skills.bots.find((b) => b.name === r.bot) || null
        node = botSkills({ request, bot: mine, library: skills.library, reload, openSet: (draft.skillsOpen ??= new Set()), initialNote: lastNote && lastNote.bot === r.bot ? lastNote.text : '' })
      }
      list.append(botCard({ r, now, onOpen, onChat: openChat, chatError: chatErrors.get(r.bot) ?? '', skillsNode: node, idPrefix: `bot-${idx}` }))
      idx += 1
    }
    sec.append(list)
  }

  function drawCreate() {
    const sec = panels.create
    sec.replaceChildren()
    if (!skills) return sec.append(el('div', 'builder-skel', 'Reading skills and templates…'))
    if (skills.shipwright) sec.append(shipwrightStart(skills.shipwright))
    sec.append(createBuilder({ request, skills, draft, reload: () => reload() }))
  }

  function useTemplate(t) {
    draft.tpl = { sel: t.id, form: { name: t.name, purpose: t.purpose || '', watches: t.watches || '', does: t.does || '', reports: t.reports || '' }, skills: {}, extra: {} }
    draft.mode = 'template'
    setSub('create')
    drawCreate()
  }
  function drawTemplates() {
    panels.templates.replaceChildren(templatesPanel({ openExternal, skills, onUse: useTemplate }))
  }

  function drawAll() {
    drawCounts()
    drawOverview()
    drawCreate()
    drawTemplates()
  }

  // Skills and templates are read from disk and Orca on demand, once per draw of this tab (and after each confirmed change).
  // The cards stay in place while it reads, so nothing below them jumps when it answers.
  function reload(bot, text) {
    lastNote = bot && text ? { bot, text } : null
    return Promise.resolve()
      .then(() => request('skills.read'))
      .then(
        (r) => {
          if (!r || r.ok !== true || !Array.isArray(r.bots) || !Array.isArray(r.library) || !Array.isArray(r.templates) || !Array.isArray(r.builtin) || !r.handler || !Array.isArray(r.handler.choices)) {
            failure = (r && r.message) || 'Skills and templates could not be read.'
            skills = null
          } else {
            skills = r
            failure = ''
          }
          drawAll()
        },
        () => {
          failure = 'Skills and templates could not be read.'
          skills = null
          drawAll()
        }
      )
  }

  setSub(sub())
  drawAll()
  reload()
  return wrap
}
