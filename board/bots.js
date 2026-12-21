// The Bots tab: Checkup (read-only, from data already read), Design a bot (a form that shows the
// exact command, runs nothing) and Templates (a short list; Add to Orca opens Orca's own link on a
// click, where you still confirm). Kept apart from render.js on purpose.
import { checkup, CHECKUP_DAYS } from './checkup.mjs'
import { LIMITS } from './offer.mjs'
import { TEMPLATES, isTemplateLink } from './templates.mjs'
import { createSection, skillsSection } from './skillsui.js'

const DAY_MS = 86400000
const el = (tag, cls, text) => {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text !== undefined) n.textContent = text
  return n
}
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`
const age = (ms, now) => {
  const d = Math.floor((now - ms) / DAY_MS)
  return d < 1 ? 'less than a day' : plural(d, 'day', 'days')
}

function section(id, title, intro) {
  const s = el('section', 'bots-block')
  s.setAttribute('aria-labelledby', id)
  const h = el('h2', 'section-head', title)
  h.id = id
  s.append(h)
  if (intro) s.append(el('p', 'bots-intro', intro))
  return s
}

function stat(label, value, tone) {
  const d = el('div', `stat${tone ? ` stat-${tone}` : ''}`)
  d.append(el('dd', 'stat-value', String(value)), el('dt', 'stat-label', label))
  return d
}

/** Per-bot health, read-only. */
function checkupSection({ data, now, onOpen }) {
  const sec = section('checkup-head', 'Checkup', `Health of each bot from its open items. "Waiting" means Waiting or Needs you with no activity for more than ${CHECKUP_DAYS} days; failed workers are those that failed in the last ${CHECKUP_DAYS} days.`)
  const rows = checkup(data.items, data.botNames ?? [], now)
  if (rows.length === 0) {
    sec.append(el('p', 'lane-empty', 'No bots to check.'))
    return sec
  }
  const list = el('ul', 'checkup-list')
  for (const r of rows) {
    const li = el('li', 'checkup-bot')
    const head = el('div', 'checkup-head')
    head.append(el('h3', 'checkup-name', r.bot), el('span', 'count', plural(r.open, 'open item', 'open items')))
    li.append(head)
    const grid = el('dl', 'stats')
    grid.append(
      stat('Planned', r.byStatus.planned),
      stat('In progress', r.byStatus.in_progress),
      stat('Waiting', r.byStatus.waiting),
      stat('Needs you', r.needsYou, r.needsYou > 0 ? 'alert' : ''),
      stat(`Waiting over ${CHECKUP_DAYS} days`, r.staleCount, r.staleCount > 0 ? 'warn' : ''),
      stat('Failed workers', r.failed, r.failed > 0 ? 'warn' : '')
    )
    li.append(grid)
    const line = el('p', 'checkup-oldest')
    if (r.oldest) {
      line.append(el('span', 'checkup-label', 'Oldest open item '))
      const b = el('button', 'btn-link', `#${r.oldest.number} ${r.oldest.title}`)
      b.type = 'button'
      b.title = r.oldest.title
      b.setAttribute('aria-label', `Open item ${r.oldest.number}: ${r.oldest.title}`)
      b.addEventListener('click', () => onOpen(r.oldest, b))
      line.append(b, el('span', 'checkup-age', ` · ${age(r.oldest.createdAt, now)} old`))
    } else {
      line.append(el('span', 'checkup-label', r.open === 0 ? 'No open items.' : 'No creation time reported for its open items.'))
    }
    li.append(line)
    list.append(li)
  }
  sec.append(list)
  return sec
}

const FIELDS = [
  { id: 'name', label: 'Name', kind: 'input', hint: 'Letters, numbers, spaces, dots, dashes.' },
  { id: 'purpose', label: 'Purpose', kind: 'text', hint: 'One job, in a sentence.' },
  { id: 'audience', label: 'Who it works for', kind: 'input', hint: 'Who it reports to.' },
  { id: 'never', label: 'What it must never do', kind: 'text', hint: 'Its limits, in plain words.' }
]

/** The form. "Review" asks the worker to check it and build the exact command; nothing is run. */
function designSection({ request, draft }) {
  const sec = section('design-head', 'Design a bot', 'Describe a bot, review the exact command, then give it to any bot in its chat. Orca shows an offer card and creates nothing until you accept. Watchbuoy itself never creates a bot: `orca bot create --offer` only works from inside a bot’s chat.')
  const form = el('form', 'design-form')
  form.noValidate = true
  const inputs = {}
  for (const f of FIELDS) {
    const wrap = el('div', 'field')
    const id = `design-${f.id}`
    const label = el('label', 'field-label', f.label)
    label.htmlFor = id
    const input = el(f.kind === 'text' ? 'textarea' : 'input', 'field-input')
    input.id = id
    input.name = f.id
    input.maxLength = LIMITS[f.id]
    if (f.kind === 'text') input.rows = 2
    else input.type = 'text'
    input.setAttribute('aria-describedby', `${id}-hint`)
    input.autocomplete = 'off'
    input.value = draft[f.id] ?? ''
    input.addEventListener('input', () => (draft[f.id] = input.value))
    inputs[f.id] = input
    wrap.append(label, input, el('p', 'field-hint', `${f.hint} Up to ${LIMITS[f.id]} characters.`))
    wrap.lastChild.id = `${id}-hint`
    form.append(wrap)
  }
  const status = el('p', 'form-status')
  status.setAttribute('role', 'status')
  const review = el('button', 'btn', 'Review the offer')
  review.type = 'submit'
  const out = el('div', 'offer-out')
  out.hidden = true
  form.append(review, status)

  const showResult = (a) => {
    out.replaceChildren()
    if (!a || a.ok !== true || typeof a.message !== 'string') {
      out.hidden = true
      status.textContent = (a && typeof a.message === 'string' && a.message) || 'The form could not be checked.'
      status.classList.add('error')
      return
    }
    status.textContent = ''
    status.classList.remove('error')
    const cmd = el('textarea', 'offer-text')
    cmd.readOnly = true
    cmd.rows = 6
    cmd.value = a.message
    cmd.setAttribute('aria-label', 'Text to give to a bot')
    const note = el('p', 'form-status')
    note.setAttribute('role', 'status')
    const copy = el('button', 'btn', 'Copy')
    copy.type = 'button'
    copy.addEventListener('click', () => {
      const clip = typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText
      Promise.resolve()
        .then(() => (clip ? navigator.clipboard.writeText(a.message) : Promise.reject(new Error('unavailable'))))
        .then(() => (note.textContent = 'Copied. Paste it into a bot’s chat.'), () => {
          if (typeof cmd.select === 'function') cmd.select()
          note.textContent = 'Could not copy. The text is selected; copy it yourself.'
        })
    })
    out.append(el('h3', 'section-head', 'Give this to a bot'), cmd, copy, note)
    out.hidden = false
  }
  form.addEventListener('submit', (e) => {
    if (e && typeof e.preventDefault === 'function') e.preventDefault()
    status.classList.remove('error')
    status.textContent = 'Checking…'
    const body = {}
    for (const f of FIELDS) body[f.id] = inputs[f.id].value
    Promise.resolve()
      .then(() => request('offer.build', body))
      .then(showResult, () => showResult({ ok: false, message: 'The form could not be checked.' }))
  })
  sec.append(form, out)
  return sec
}

/** Templates: our own one-liners; the buttons open Orca's own link and the upstream source. */
function templatesSection({ openExternal }) {
  const sec = section('templates-head', 'Templates', 'Bot templates from pstack-orca (MIT, Lauren Tan and Asuma Yamada). Add to Orca opens Orca’s own add link in your browser, where you confirm. Read the template upstream first.')
  const list = el('ul', 'template-list')
  for (const t of TEMPLATES) {
    const li = el('li', 'template')
    li.append(el('h3', 'template-name', t.name), el('p', 'template-purpose', t.purpose), el('p', 'template-note', t.note))
    const note = el('p', 'form-status')
    note.setAttribute('role', 'status')
    const open = (url, label) => {
      const b = el('button', 'btn', label)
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
    actions.append(open(t.share, 'Add to Orca'), open(t.source, 'View source on GitHub'))
    li.append(actions, note)
    list.append(li)
  }
  sec.append(list)
  return sec
}

/** `draft` holds the form text between redraws (Refresh, switching views); memory only. */
export function botsView({ data, now, request, openExternal, onOpen, draft = {} }) {
  const wrap = el('div', 'bots')
  // Skills and templates are read from disk and Orca on demand, once per draw of this tab (and after each confirmed change).
  const dyn = el('div', 'bots-dyn')
  const load = () => {
    dyn.replaceChildren(el('p', 'lane-empty', 'Reading skills and templates…'))
    return Promise.resolve()
      .then(() => request('skills.read'))
      .then(
        (skills) => {
          if (!skills || skills.ok !== true || !Array.isArray(skills.bots) || !Array.isArray(skills.library) || !Array.isArray(skills.templates) || !Array.isArray(skills.builtin) || !skills.handler || !Array.isArray(skills.handler.choices)) return dyn.replaceChildren(el('p', 'form-status error', (skills && skills.message) || 'Skills and templates could not be read.'))
          dyn.replaceChildren(createSection({ request, skills, draft, reload: load }), skillsSection({ request, skills, reload: load }))
        },
        () => dyn.replaceChildren(el('p', 'form-status error', 'Skills and templates could not be read.'))
      )
  }
  load()
  wrap.append(checkupSection({ data, now, onOpen }), dyn, designSection({ request, draft }), templatesSection({ openExternal }))
  return wrap
}
