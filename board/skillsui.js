// The Bots tab's writing parts: the Create bot builder and each bot's Skills block. Every change is two
// steps: the worker plans it (nothing is written) and this file shows exactly what will happen; only
// the Confirm button applies it. Paths never reach this file; skills are named by ids the worker made.
import { LIMITS } from './offer.mjs'
const el = (tag, cls, text) => {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text !== undefined) n.textContent = text
  return n
}
const status = () => {
  const p = el('p', 'form-status')
  p.setAttribute('role', 'status')
  return p
}
const say = (p, text, error) => {
  p.textContent = text
  if (p.classList) p.classList[error ? 'add' : 'remove']('error')
}
const button = (label, cls, onClick) => {
  const b = el('button', cls || 'btn', label)
  b.type = 'button'
  if (onClick) b.addEventListener('click', onClick)
  return b
}
const FIELDS = [
  ['name', 'Name', 'input'],
  ['purpose', 'Purpose', 'text'],
  ['watches', 'What it watches (optional)', 'text'],
  ['does', 'What it does (optional)', 'text'],
  ['reports', 'Who it reports to (optional)', 'input']
]

/** Plan, show, and on Confirm apply. `done` runs after a successful apply (to reload). */
export function confirmFlow({ request, input, host, note, done }) {
  host.replaceChildren()
  say(note, 'Checking…')
  return Promise.resolve()
    .then(() => request('action.plan', input))
    .then((p) => {
      if (!p || p.ok !== true || !Array.isArray(p.summary)) return say(note, (p && p.message) || 'That could not be planned.', true)
      say(note, '')
      const box = el('div', 'confirm')
      box.setAttribute('role', 'group')
      box.setAttribute('aria-label', 'Confirm this change')
      for (const line of p.summary) box.append(el('p', 'confirm-line', line))
      const go = button('Confirm', 'btn btn-primary', () => {
        go.disabled = cancel.disabled = true
        say(note, 'Working…')
        Promise.resolve()
          .then(() => request('action.apply', { token: p.token }))
          .then(
            (r) => {
              host.replaceChildren()
              say(note, (r && r.message) || 'That did not work.', !(r && r.ok))
              if (r && r.ok && done) done((r && r.message) || '')
            },
            () => {
              host.replaceChildren()
              say(note, 'That did not work.', true)
            }
          )
      })
      const cancel = button('Cancel', 'btn', () => {
        host.replaceChildren()
        say(note, 'Nothing was changed.')
      })
      const row = el('div', 'actions')
      row.append(go, cancel)
      box.append(row)
      host.append(box)
    }, () => say(note, 'That could not be planned.', true))
}

/** Until Shipwright is set up: the steps, in order, and the text to paste. */
export function shipwrightStart(start) {
  const box = el('section', 'builder-card shipwright-start')
  box.setAttribute('aria-label', 'Get Shipwright')
  box.append(el('h3', 'sub-head', start.made ? 'Next, set up Shipwright' : 'First, get Shipwright, the bot that designs your bots'))
  const out = start.signIn ?? []
  const names = out.join(' and ')
  const are = out.length > 1 ? 'are' : 'is'
  // Red only when this is what stops the steps: Shipwright's own agent, or no agent at all.
  const blocked = out.length && (start.made || start.none)
  const need = !blocked
    ? 'You need an agent signed in to Orca, such as Claude Code or Codex.'
    : start.made
      ? `Shipwright runs on ${names}, which ${are} not signed in. Sign in to ${names} in Orca first.`
      : `${names} ${are} not signed in. In Orca, sign in to the agent you want to use first.`
  box.append(el('p', blocked ? 'form-status error' : 'field-hint', need))
  // With someone signed out, the new bot, or the chat you paste into, must be on another agent.
  const not = out.length ? ` (${names} ${are} signed out)` : ''
  const steps = start.made
    ? ['Press Copy.', 'Open Shipwright’s chat and paste the text as a message. If it has not offered you a setup before, its reply offers a software factory setup, or just Shipwright.']
    : start.hasBot
      ? ['Press Copy.', `Paste the text into ${out.length ? `the chat of a bot whose agent is signed in${not}` : 'any bot’s chat'}, then press Create bot on the card Orca shows.`, 'Shipwright offers a software factory setup, or just Shipwright, in its first reply. If you see none, send it any message.']
      : ['Press Copy.', `In Orca, press New bot in the left sidebar, name it Shipwright${out.length ? `, choose under Agent one you are signed in to${start.none ? '' : not}` : ''} and press Create.${out.length ? '' : ' The name is enough.'}`, 'Paste the text as your message to Shipwright. Its reply offers a software factory setup, or just Shipwright.']
  const list = el('ol', 'shipwright-steps')
  for (const step of steps) list.append(el('li', '', step))
  const ta = el('textarea', 'offer-text')
  ta.readOnly = true
  ta.rows = start.hasBot && !start.made ? 7 : 5
  ta.value = start.text
  ta.setAttribute('aria-label', 'Text to get Shipwright')
  const note = status()
  const copy = button('Copy', 'btn', () => {
    Promise.resolve()
      .then(() => navigator.clipboard.writeText(start.text))
      .then(() => say(note, 'Copied.'), () => {
        if (typeof ta.select === 'function') ta.select()
        say(note, 'Could not copy. The text is selected; copy it yourself.', true)
      })
  })
  box.append(list, ta, copy, note)
  if (start.made) box.append(el('p', 'field-hint', `This ${start.earlier ? 'line goes once' : 'stays until'} Shipwright has saved the file’s path in its memory.`))
  return box
}

// Built-in templates whose bots write code, so the box starts ticked for them.
const CODING_TEMPLATES = new Set(['pr-review', 'bug-investigation', 'ci-failures', 'release', 'dependency-updates', 'security-check'])

/** A skill row: name, one-line description, and a switch. */
function skillRow({ name, description, label, checked, disabled, onToggle, id }) {
  const li = el('li', 'skill')
  const lab = el('label', 'skill-label')
  const box = el('input', 'skill-check')
  box.type = 'checkbox'
  box.setAttribute('role', 'switch')
  box.checked = !!checked
  box.disabled = !!disabled
  if (id) box.id = id
  if (onToggle) box.addEventListener('change', () => onToggle(box.checked, box))
  const text = el('span', 'skill-text')
  text.append(el('span', 'skill-name', name))
  if (description) text.append(el('span', 'skill-desc', description))
  if (label) text.append(el('span', 'skill-src', label))
  lab.append(text, box)
  li.append(lab)
  return li
}

const OFF_NOTE = 'Off. Not deleted.'
const BOT_FIELDS = [
  ['name', 'Name', 'input', 'Letters, numbers, spaces, dots, dashes.'],
  ['purpose', 'Purpose', 'text', 'One job, in a sentence.'],
  ['audience', 'Who it works for', 'input', 'Who it reports to.'],
  ['never', 'What it must never do', 'text', 'Its limits, in plain words.']
]

/** One bot's Skills block, on that bot's page. Confirm and Cancel appear right here. */
export function botSkills({ request, bot, library, reload, initialNote = '' }) {
  const box = el('div', 'bot-skills')
  const note = status()
  const confirmHost = el('div', 'confirm-host')
  if (!bot) {
    box.append(el('p', 'template-note', 'Skills are read-only: Orca did not link a skills folder for this bot.'))
    return box
  }
  const head = el('h3', 'section-head', `Skills, ${bot.on.length} on${bot.off.length ? `, ${bot.off.length} off` : ''}${bot.writable ? '' : ', read-only'}`)
  box.append(head)
  if (!bot.writable) box.append(el('p', 'template-note', bot.reason))
  const ul = el('ul', 'skill-list')
  const done = (m) => reload(bot.name, m)
  for (const s of bot.on) {
    ul.append(skillRow({ name: s.name, description: s.description, checked: true, disabled: !bot.writable, onToggle: (_on, sw) => {
      sw.checked = true
      confirmFlow({ request, input: { kind: 'skill.remove', bot: bot.folder, skill: s.name }, host: confirmHost, note, done })
    } }))
  }
  for (const s of bot.off) {
    ul.append(skillRow({ name: s.name, description: OFF_NOTE, checked: false, disabled: !bot.writable, onToggle: (_on, sw) => {
      sw.checked = false
      confirmFlow({ request, input: { kind: 'skill.enable', bot: bot.folder, skill: s.name }, host: confirmHost, note, done })
    } }))
  }
  if (!bot.on.length && !bot.off.length) ul.append(el('li', 'lane-empty', 'No skills.'))
  box.append(ul)
  if (bot.writable) {
    const have = new Set([...bot.on, ...bot.off].map((s) => s.name))
    const opts = []
    const seen = new Set()
    for (const l of library) if (!have.has(l.name) && !seen.has(l.name)) (seen.add(l.name), opts.push(l))
    if (opts.length) {
      const sel = el('select', 'field-input')
      sel.setAttribute('aria-label', `Skill to add to ${bot.name}`)
      const first = el('option', '', 'Add a skill from library…')
      first.value = ''
      sel.append(first)
      for (const l of opts.slice(0, 200)) {
        const o = el('option', '', `${l.name} (${l.label})`)
        o.value = l.id
        sel.append(o)
      }
      sel.addEventListener('change', () => {
        if (sel.value) confirmFlow({ request, input: { kind: 'skill.add', bot: bot.folder, source: sel.value }, host: confirmHost, note, done })
      })
      box.append(sel)
    }
  }
  box.append(confirmHost, note)
  if (initialNote) say(note, initialNote)
  return box
}

/**
 * The Create bot builder: one two-column card set. Left: the mode switch, the form and the skills.
 * Right: Step 1 (the exact command, runs nothing) and Step 2 (after you press Create bot).
 * `draft` keeps everything typed between redraws.
 */
export function createBuilder({ request, skills, draft, reload }) {
  const wrap = el('div', 'builder')
  const t = (draft.tpl ??= { sel: '', form: {}, skills: {}, extra: {} })
  const c = (draft.custom ??= {})
  const modeNow = () => (draft.mode === 'custom' ? 'custom' : 'template')
  const templates = [
    ...skills.templates.filter((x) => x.source === 'mine').map((x) => ({ ...x, group: 'Your templates' })),
    ...skills.templates.filter((x) => x.source === 'example').map((x) => ({ ...x, group: 'Examples' })),
    ...skills.builtin.map((b) => ({ id: `builtin:${b.id}`, name: b.name, purpose: '', watches: '', does: '', reports: '', builtin: b.id, skills: skills.core ?? [], group: 'Orca built-in' }))
  ]
  // With no template the bot still gets the core pack.
  const rowsOf = (cur) => cur?.skills ?? skills.core ?? []
  const current = () => templates.find((x) => x.id === t.sel) || null

  // ---- Left column ----
  const left = el('section', 'builder-card builder-left')
  left.setAttribute('aria-label', 'Design the bot')
  const modes = el('div', 'seg seg-small')
  modes.setAttribute('role', 'group')
  modes.setAttribute('aria-label', 'How to start')
  const modeButtons = {}
  for (const [id, label] of [['template', 'From template'], ['custom', 'Start from scratch']]) {
    const b = button(label, 'seg-btn', () => setMode(id))
    modeButtons[id] = b
    modes.append(b)
  }
  left.append(modes)

  // Template mode
  const tplBox = el('div', 'builder-mode')
  const pick = el('select', 'field-input')
  pick.id = 'tpl-pick'
  pick.setAttribute('aria-label', 'Template')
  const blank = el('option', '', 'Start from blank')
  blank.value = ''
  pick.append(blank)
  for (const g of ['Your templates', 'Examples', 'Orca built-in']) {
    const rows = templates.filter((x) => x.group === g)
    if (!rows.length) continue
    const og = el('optgroup')
    og.label = g
    for (const x of rows) {
      const o = el('option', '', x.name)
      o.value = x.id
      og.append(o)
    }
    pick.append(og)
  }
  pick.value = t.sel
  const pickWrap = el('div', 'field')
  const pl = el('label', 'field-label', 'Template')
  pl.htmlFor = 'tpl-pick'
  pickWrap.append(pl, pick)
  tplBox.append(pickWrap)
  const inputs = {}
  for (const [id, label, kind] of FIELDS) {
    const wrap2 = el('div', 'field')
    const lab = el('label', 'field-label', label)
    lab.htmlFor = `tpl-${id}`
    const input = el(kind === 'text' ? 'textarea' : 'input', 'field-input')
    input.id = `tpl-${id}`
    input.name = id
    input.autocomplete = 'off'
    if (kind === 'text') input.rows = 2
    else input.type = 'text'
    input.value = t.form[id] ?? ''
    input.addEventListener('input', () => {
      t.form[id] = input.value
      preview()
    })
    inputs[id] = input
    wrap2.append(lab, input)
    tplBox.append(wrap2)
  }
  const codingLabel = el('label', 'skill-label')
  const coding = el('input', 'skill-check coding-check')
  coding.type = 'checkbox'
  coding.id = 'tpl-coding'
  coding.setAttribute('role', 'switch')
  const codes = () => t.coding ?? (current()?.coding === true || CODING_TEMPLATES.has(current()?.builtin))
  coding.checked = codes()
  coding.addEventListener('change', () => {
    t.coding = coding.checked
    preview()
  })
  codingLabel.append(el('span', 'skill-name', 'This bot writes code'), coding)
  tplBox.append(codingLabel)
  const skillBox = el('div', 'tpl-skills')
  tplBox.append(skillBox)

  // Custom mode: the four fields. Nothing is run; the worker only checks them.
  const customBox = el('form', 'builder-mode design-form')
  customBox.noValidate = true
  const cin = {}
  for (const [id, label, kind, hint] of BOT_FIELDS) {
    const w2 = el('div', 'field')
    const fid = `design-${id}`
    const lab = el('label', 'field-label', label)
    lab.htmlFor = fid
    const input = el(kind === 'text' ? 'textarea' : 'input', 'field-input')
    input.id = fid
    input.name = id
    input.maxLength = LIMITS[id]
    if (kind === 'text') input.rows = 2
    else input.type = 'text'
    input.autocomplete = 'off'
    input.setAttribute('aria-describedby', `${fid}-hint`)
    input.value = c[id] ?? ''
    input.addEventListener('input', () => {
      c[id] = input.value
      preview()
    })
    cin[id] = input
    const hintEl = el('p', 'field-hint', `${hint} Up to ${LIMITS[id]} characters.`)
    hintEl.id = `${fid}-hint`
    w2.append(lab, input, hintEl)
    customBox.append(w2)
  }
  left.append(tplBox, customBox)

  // ---- Right column ----
  const right = el('div', 'builder-right')
  const step1 = el('section', 'builder-card')
  step1.setAttribute('aria-labelledby', 'step1-head')
  const s1h = el('div', 'step-head')
  const s1t = el('h3', 'sub-head', '1. Ask a bot to create it')
  s1t.id = 'step1-head'
  s1h.append(s1t)
  const out = el('div', 'tpl-preview')
  const note = status()
  const confirmHost = el('div', 'confirm-host')
  const textBox = el('div', 'offer-out')

  const chosen = () => {
    if (modeNow() === 'custom') return []
    const cur = current()
    const res = []
    for (const s of rowsOf(cur)) if (s.id && t.skills[s.id] !== false) res.push({ name: s.name, id: s.id })
    for (const [id, on] of Object.entries(t.extra)) if (on) res.push({ name: skills.library.find((l) => l.id === id)?.name ?? id, id })
    return res.filter((s, i, a) => a.findIndex((x) => x.name === s.name) === i)
  }
  const formBody = () => {
    const cur = current()
    const names = chosen().filter((s) => String(s.id).startsWith('bundled:')).map((s) => s.name)
    return { name: inputs.name.value, purpose: inputs.purpose.value, watches: inputs.watches.value, does: inputs.does.value, reports: inputs.reports.value, template: cur ? cur.builtin || '' : '', coding: codes(), skills: names, packs: ['core', ...(cur?.packs ?? [])], when: cur?.when ?? '' }
  }
  const customBody = () => ({ name: cin.name.value, purpose: cin.purpose.value, audience: cin.audience.value, never: cin.never.value })

  function drawSkills() {
    skillBox.replaceChildren()
    const cur = current()
    skillBox.append(el('h3', 'sub-head', 'Skills'))
    const list = el('ul', 'skill-list')
    if (rowsOf(cur).length) {
      for (const s of rowsOf(cur)) {
        list.append(skillRow({ name: s.name, description: s.description, label: s.label, checked: !!s.id && t.skills[s.id] !== false, disabled: !s.id, onToggle: (on) => { t.skills[s.id] = on; preview() } }))
      }
    } else list.append(el('li', 'lane-empty', 'This template comes with no skills. Add some below, or add them later.'))
    skillBox.append(list)
    const more = el('details', 'skill-more')
    more.append(el('summary', '', `More skills from your library (${skills.library.length})`))
    const filter = el('input', 'field-input')
    filter.type = 'text'
    filter.placeholder = 'Filter by name'
    filter.setAttribute('aria-label', 'Filter skills')
    const ml = el('ul', 'skill-list skill-scroll')
    const have = new Set(rowsOf(cur).map((s) => s.name))
    const fill = () => {
      ml.replaceChildren()
      const q = filter.value.trim().toLowerCase()
      const seen = new Set()
      for (const l of skills.library) {
        if (have.has(l.name) || seen.has(l.name) || (q && !l.name.toLowerCase().includes(q))) continue
        seen.add(l.name)
        if (seen.size > 60) break
        ml.append(skillRow({ name: l.name, description: l.description, label: l.label, checked: !!t.extra[l.id], onToggle: (on) => ((t.extra[l.id] = on), preview()) }))
      }
    }
    filter.addEventListener('input', fill)
    fill()
    more.append(filter, ml)
    skillBox.append(more)
  }

  let seq = 0
  function preview() {
    const me = ++seq
    const custom = modeNow() === 'custom'
    const sk = chosen()
    // Nothing typed yet is not a mistake, so it gets a hint and no error.
    const typed = custom ? customBody() : formBody()
    if (!typed.name.trim() && !typed.purpose.trim()) {
      out.replaceChildren(el('p', 'field-hint', 'Add a name and a purpose to see the request.'))
      return
    }
    Promise.resolve()
      .then(() => (custom ? request('offer.build', customBody()) : request('create.build', formBody())))
      .then(
        (r) => {
          if (me !== seq) return
          out.replaceChildren()
          if (!r || r.ok !== true) {
            out.append(el('p', 'form-status error', (r && r.message) || 'The form could not be checked.'))
            return
          }
          const cmd = el('textarea', 'offer-text')
          cmd.readOnly = true
          cmd.rows = 5
          cmd.value = r.command
          cmd.setAttribute('aria-label', 'The exact create command')
          if (!custom) {
            const onCard = String(r.command).includes('/add-skills ')
            const own = sk.filter((x) => !onCard || !String(x.id).startsWith('bundled:')).map((x) => x.name)
            if (onCard) out.append(el('p', 'confirm-line', 'The new bot adds the skills listed on its card. Creating it approves them.'))
            if (own.length || !onCard) out.append(el('p', 'confirm-line', `Skills added after you create it: ${own.join(', ') || 'none'}.`))
          }
          out.append(cmd)
        },
        () => {}
      )
  }

  pick.addEventListener('change', () => {
    t.sel = pick.value
    t.skills = {}
    t.extra = {}
    delete t.coding
    delete t.target
    target.value = ''
    confirm2.replaceChildren()
    ready()
    coding.checked = codes()
    const cur = current()
    for (const [id] of FIELDS) {
      t.form[id] = cur ? cur[id] || '' : ''
      inputs[id].value = t.form[id]
    }
    drawSkills()
    preview()
  })

  // Who handles create requests: remembered in plugin storage; the only choice made here.
  const handlerWrap = el('div', 'field')
  const hl = el('label', 'field-label', 'Bot that handles create requests')
  hl.htmlFor = 'tpl-handler'
  const handler = el('select', 'field-input')
  handler.id = 'tpl-handler'
  if (!skills.handler.chosen) {
    const o = el('option', '', 'Choose a bot…')
    o.value = ''
    handler.append(o)
  }
  for (const b of skills.handler.choices) {
    const o = el('option', '', b.name)
    o.value = b.id
    handler.append(o)
  }
  handler.value = skills.handler.chosen || ''
  handler.addEventListener('change', () => {
    const chosenId = handler.value
    Promise.resolve()
      .then(() => request('handler.set', { id: chosenId }))
      .then((r) => {
        if (!r || !r.ok) return say(note, (r && r.message) || 'Could not save that choice.', true)
        // So the builder, if drawn again before the next read, still shows your choice.
        skills.handler.chosen = chosenId
        say(note, 'Saved. This choice is remembered.')
      }, () => say(note, 'Could not save that choice.', true))
  })
  handlerWrap.append(hl, handler, el('p', 'field-hint', 'Any of your bots can do this. Orca’s create command only works from inside a bot’s chat.'))

  const copyBlock = (text, who, lead) => {
    const ta = el('textarea', 'offer-text')
    ta.readOnly = true
    ta.rows = 8
    ta.value = text
    ta.setAttribute('aria-label', `Text to give to ${who}`)
    const cn = status()
    const copy = button('Copy', 'btn', () => {
      const clip = typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText
      Promise.resolve()
        .then(() => (clip ? navigator.clipboard.writeText(text) : Promise.reject(new Error('unavailable'))))
        .then(() => say(cn, `Copied. Paste it into ${who}’s chat.`), () => {
          if (typeof ta.select === 'function') ta.select()
          say(cn, 'Could not copy. The text is selected; copy it yourself.', true)
        })
    })
    textBox.replaceChildren(el('p', 'confirm-line', lead), ta, copy, cn)
  }
  function getText() {
    textBox.replaceChildren()
    if (modeNow() === 'custom') {
      say(note, 'Checking…')
      return Promise.resolve()
        .then(() => request('offer.build', customBody()))
        .then((a) => {
          if (!a || a.ok !== true || typeof a.message !== 'string') return say(note, (a && typeof a.message === 'string' && a.message) || 'The form could not be checked.', true)
          say(note, '')
          copyBlock(a.message, 'a bot', 'Give this to any bot in its chat. Orca then shows an offer card; nothing exists until you accept it.')
        }, () => say(note, 'The form could not be checked.', true))
    }
    return Promise.resolve()
      .then(() => request('handoff.build', { form: formBody(), skillNames: chosen().map((s) => s.name) }))
      .then((r) => {
        if (!r || r.ok !== true || typeof r.text !== 'string') return say(note, (r && r.message) || 'That could not be built.', true)
        say(note, '')
        copyBlock(r.text, r.handler, `Paste this into ${r.handler}’s chat. Orca then shows a card; nothing exists until you press Create bot.`)
      }, () => say(note, 'That could not be built.', true))
  }
  customBox.addEventListener('submit', (e) => {
    if (e && typeof e.preventDefault === 'function') e.preventDefault()
    getText()
  })
  const actions = el('div', 'actions')
  const save = button('Save as my template', 'btn', () => confirmFlow({ request, input: { kind: 'template.save', form: formBody(), skillNames: chosen().map((s) => s.name) }, host: confirmHost, note, done: () => reload() }))
  actions.append(button('Get request text', 'btn btn-primary', getText), save)
  step1.append(s1h, out, handlerWrap, actions, confirmHost, note, textBox)

  // Step two: after the bot exists, copy the chosen skills into it.
  const step2 = el('section', 'builder-card tpl-step2')
  step2.setAttribute('aria-labelledby', 'step2-head')
  const s2t = el('h3', 'sub-head', '2. Add extra skills (optional)')
  s2t.id = 'step2-head'
  step2.append(s2t, el('p', 'field-hint', 'After you press Create bot: use this for skills that are not on the card, or if the new bot says it could not add its own.'))
  const target = el('select', 'field-input')
  target.id = 'tpl-target'
  target.setAttribute('aria-label', 'Bot to add the skills to')
  const writable = skills.bots.filter((b) => b.writable)
  // No bot is chosen for you: these skills are meant for the one you just created.
  const none = el('option', '', 'Choose a bot…')
  none.value = ''
  target.append(none)
  for (const b of writable) {
    const o = el('option', '', b.name)
    o.value = b.folder
    target.append(o)
  }
  target.value = writable.some((b) => b.folder === t.target) ? t.target : ''
  const note2 = status()
  const confirm2 = el('div', 'confirm-host')
  const apply = button('Add chosen skills', 'btn', () => {
    const sk = chosen()
    if (!sk.length) return say(note2, 'No skills are chosen.', true)
    confirmFlow({ request, input: { kind: 'template.apply', bot: target.value, sources: sk.map((s) => s.id) }, host: confirm2, note: note2, done: () => reload() })
  })
  const ready = () => (apply.disabled = !target.value)
  target.addEventListener('change', () => {
    t.target = target.value
    confirm2.replaceChildren()
    say(note2, '')
    ready()
  })
  ready()
  const row2 = el('div', 'actions')
  row2.append(apply, button('Refresh bots', 'btn', () => reload()))
  step2.append(target, row2, confirm2, note2)
  right.append(step1, step2)

  function setMode(id) {
    draft.mode = id
    for (const [k, b] of Object.entries(modeButtons)) b.setAttribute('aria-pressed', String(k === id))
    tplBox.hidden = id !== 'template'
    customBox.hidden = id !== 'custom'
    save.hidden = id !== 'template'
    textBox.replaceChildren()
    preview()
  }
  wrap.append(left, right)
  drawSkills()
  setMode(modeNow())
  return wrap
}
