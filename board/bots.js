// The Bots tab (Calm Ledger): a five-part switch (Overview, Create bot, Templates, Defaults, Outside). Overview has one
// card per bot with its status counts; the bot's name opens its page, with its items and skills. Create bot is one builder that shows the exact command and
// runs nothing. Templates lists examples and the community ones, whose buttons open Orca's own link.
// Kept apart from render.js on purpose.
import { checkup, CHECKUP_DAYS } from './checkup.mjs'
import { TEMPLATES, isTemplateLink } from './templates.mjs'
import { createBuilder, shipwrightStart } from './skillsui.js'
import { defaultsPanel } from './defaultsui.js'
import { setupsPanel } from './shareui.js'
import { outsidePanel } from './outsideui.js'
import { face } from './face.js'
import { statusIcon } from './icons.js'

const el = (tag, cls, text) => {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text !== undefined) n.textContent = text
  return n
}
const STATES = [
  ['needs_you', 'Needs you'],
  ['in_progress', 'In progress'],
  ['waiting', 'Waiting'],
  ['planned', 'Planned'],
  ['done', 'Done']
]
const SUBS = [
  ['overview', 'Overview'],
  ['create', 'Create bot'],
  ['templates', 'Templates'],
  ['defaults', 'Defaults'],
  ['setups', 'Setups'],
  ['outside', 'Outside']
]

function pill(text, tone) {
  return el('span', `pill-chip pill-${tone}`, text)
}

/** Five-state count overview for one bot card, with Needs you highlighted when above zero. */
function statusOverview(r) {
  const dl = el('dl', 'bot-states')
  for (const [key, label] of STATES) {
    const val = key === 'done' ? r.done : r.byStatus[key]
    const alert = key === 'needs_you' && typeof val === 'number' && val > 0
    const cls = `bot-state${alert ? ' bot-state-alert' : ''}${val === 0 ? ' bot-state-zero' : ''}${key === 'done' ? ' bot-state-done' : ''}`
    const cell = el('div', cls)
    const dt = el('dt', 'bot-state-label')
    dt.append(statusIcon(key, 12), el('span', '', label))
    cell.append(dt, el('dd', 'bot-state-value', val === null ? '–' : String(val)))
    dl.append(cell)
  }
  return dl
}

/** One bot: health and five-state counts. Its name opens its page. */
function botCard({ r, signedOut, onBot, onChat, chatError }) {
  const li = el('li', 'bot-card')
  const head = el('div', 'bot-card-head')
  const name = el('h3', 'checkup-name')
  const open = el('button', 'link-btn bot-card-name', `${r.bot} ›`)
  open.type = 'button'
  open.setAttribute('aria-label', `Open the page for ${r.bot}`)
  open.addEventListener('click', () => onBot(r.bot))
  name.append(face(r.bot, 'l'), open)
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
  const alerts = []
  if (signedOut) alerts.push(pill(`${signedOut} not signed in`, 'warn'))
  if (r.staleCount > 0) alerts.push(pill(`${r.staleCount} Waiting >${CHECKUP_DAYS}d`, 'warn'))
  if (r.failed > 0) alerts.push(pill(`${r.failed} Failed worker (${CHECKUP_DAYS}d)`, 'danger'))
  if (!alerts.length && r.needsYou === 0) alerts.push(pill(r.open === 0 ? 'Idle' : 'Nothing overdue', 'quiet'))
  if (alerts.length) {
    const line = el('div', 'bot-pills')
    line.append(...alerts)
    li.append(line)
  }
  li.append(statusOverview(r))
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
export function botsView({ data, now, request, openExternal, onBot, saveAs, draft = {} }) {
  const wrap = el('div', 'bots')
  const rows = checkup(data.items, data.botNames ?? [], now, data.finished ?? [], data.finishedKnown !== false)
  let skills = null // set once skills.read answers
  let failure = ''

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
    if (id !== 'create' && id !== 'defaults' && id !== 'setups' && id !== 'outside') {
      counts[id] = el('span', 'count', '0')
      b.append(counts[id])
    }
    b.addEventListener('click', () => setSub(id))
    buttons[id] = b
    seg.append(b)
  }
  bar.append(seg, el('p', 'bots-note', 'Boatyard asks before it changes anything. Skills are never deleted.'))
  const panels = { overview: el('div', 'panel panel-overview'), create: el('div', 'panel panel-create'), templates: el('div', 'panel panel-templates'), defaults: el('div', 'panel panel-defaults'), setups: el('div', 'panel panel-setups'), outside: el('div', 'panel panel-outside') }
  wrap.append(bar, panels.overview, panels.create, panels.templates, panels.defaults, panels.setups, panels.outside)
  const sub = () => (Object.hasOwn(panels, draft.sub) ? draft.sub : 'overview')
  function setSub(id) {
    draft.sub = id
    for (const [k, b] of Object.entries(buttons)) b.setAttribute('aria-pressed', String(k === id))
    for (const [k, p] of Object.entries(panels)) p.hidden = k !== id
    // Read only when you open it.
    if (id === 'defaults') panels.defaults.replaceChildren(defaultsPanel({ request, open: (draft.work ??= new Set()) }))
    // Kept between redraws, so a preview or an opened zip is not lost. Its lists are read again each time.
    if (id === 'setups') {
      if (draft.setupsNode) draft.setupsNode.refresh()
      else draft.setupsNode = setupsPanel({ request, saveAs })
      panels.setups.replaceChildren(draft.setupsNode)
    }
    if (id === 'outside') panels.outside.replaceChildren(outsidePanel({ request }))
  }

  function drawCounts() {
    counts.overview.textContent = String(rows.length)
    counts.templates.textContent = String(TEMPLATES.length + (skills ? skills.templates.filter((x) => x.source === 'example' || x.source === 'mine').length : 0))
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
    // A Shipwright from before the update is not asked for again: its text waits, closed, under the bots.
    const start = skills?.shipwright
    if (start && !start.earlier) sec.append(shipwrightStart(start))
    const again = () => {
      if (!start?.earlier) return
      const fold = el('details', 'shipwright-again')
      fold.open = draft.shipwrightOpen === true
      fold.addEventListener('toggle', () => (draft.shipwrightOpen = fold.open))
      fold.append(el('summary', '', 'Shipwright not set up? Show the setup text'), shipwrightStart(start))
      sec.append(fold)
    }
    if (rows.length === 0) return sec.append(el('p', 'lane-empty', 'No bots yet.')), again()
    if (failure) sec.append(el('p', 'form-status error', failure))
    const cols = el('div', 'bot-cols')
    cols.setAttribute('aria-hidden', 'true')
    cols.append(el('span', '', 'Bot'))
    for (const [, label] of STATES) cols.append(el('span', 'bot-col', label))
    cols.append(el('span', ''))
    sec.append(cols)
    const list = el('ul', 'bot-grid')
    for (const r of rows) {
      list.append(botCard({ r, signedOut: skills?.signedOut?.[r.bot], onBot, onChat: openChat, chatError: chatErrors.get(r.bot) ?? '' }))
    }
    sec.append(list)
    again()
  }

  function drawCreate() {
    const sec = panels.create
    sec.replaceChildren()
    if (!skills) return sec.append(el('div', 'builder-skel', 'Reading skills and templates…'))
    if (skills.shipwright && !skills.shipwright.earlier) sec.append(shipwrightStart(skills.shipwright))
    // With no bot, the form has nobody to send its request to.
    if (!skills.handler.choices.length) return sec.append(el('p', 'lane-empty', 'The Create bot form appears once you have a bot.'))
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
  function reload() {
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
