// The Bots tab's two writing sections: "New bot from a template" and "Skills". Every change is two
// steps: the worker plans it (nothing is written) and this file shows exactly what will happen; only
// the Confirm button applies it. Paths never reach this file; skills are named by ids the worker made.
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
function confirmFlow({ request, input, host, note, done }) {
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
              if (r && r.ok && done) done()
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

/** A skill row: name, description, and a toggle. */
function skillRow({ name, description, label, checked, disabled, onToggle, id }) {
  const li = el('li', 'skill')
  const lab = el('label', 'skill-label')
  const box = el('input', 'skill-check')
  box.type = 'checkbox'
  box.checked = !!checked
  box.disabled = !!disabled
  if (id) box.id = id
  if (onToggle) box.addEventListener('change', () => onToggle(box.checked, box))
  const text = el('span', 'skill-text')
  text.append(el('span', 'skill-name', name))
  if (description) text.append(el('span', 'skill-desc', description))
  if (label) text.append(el('span', 'skill-src', label))
  lab.append(box, text)
  li.append(lab)
  return li
}

export function createSection({ request, skills, draft, reload }) {
  const sec = el('section', 'bots-block')
  sec.setAttribute('aria-labelledby', 'create-head')
  const h = el('h2', 'section-head', 'New bot from a template')
  h.id = 'create-head'
  sec.append(h, el('p', 'bots-intro', 'Pick a template, switch its skills on or off, and have a bot propose it. Watchbuoy creates nothing and sends nothing itself: you paste the request it writes into the chat of the bot you choose, that bot runs Orca’s create command, and Orca shows a card that does nothing until you press Create bot. Then come back here to add the skills.'))
  const t = (draft.tpl ??= { sel: '', form: {}, skills: {}, extra: {} })
  const templates = [
    ...skills.templates.filter((x) => x.source === 'mine').map((x) => ({ ...x, group: 'Your templates' })),
    ...skills.templates.filter((x) => x.source === 'example').map((x) => ({ ...x, group: 'Examples' })),
    ...skills.builtin.map((b) => ({ id: `builtin:${b.id}`, name: b.name, purpose: '', watches: '', does: '', reports: '', builtin: b.id, skills: [], group: 'Orca built-in' }))
  ]
  const current = () => templates.find((x) => x.id === t.sel) || null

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

  const formBox = el('div', 'tpl-form')
  const inputs = {}
  for (const [id, label, kind] of FIELDS) {
    const wrap = el('div', 'field')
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
    wrap.append(lab, input)
    formBox.append(wrap)
  }

  const skillBox = el('div', 'tpl-skills')
  const out = el('div', 'tpl-preview')
  const note = status()
  const confirmHost = el('div', 'confirm-host')

  const chosen = () => {
    const c = current()
    const out = []
    if (c) for (const s of c.skills) if (s.id && t.skills[s.id] !== false) out.push({ name: s.name, id: s.id })
    for (const [id, on] of Object.entries(t.extra)) if (on) out.push({ name: skills.library.find((l) => l.id === id)?.name ?? id, id })
    return out.filter((s, i, a) => a.findIndex((x) => x.name === s.name) === i)
  }
  const formBody = () => {
    const c = current()
    return { name: inputs.name.value, purpose: inputs.purpose.value, watches: inputs.watches.value, does: inputs.does.value, reports: inputs.reports.value, template: c ? c.builtin || '' : '' }
  }

  function drawSkills() {
    skillBox.replaceChildren()
    const c = current()
    skillBox.append(el('h3', 'sub-head', 'Skills'))
    const list = el('ul', 'skill-list')
    if (c && c.skills.length) {
      for (const s of c.skills) {
        list.append(
          skillRow({
            name: s.name,
            description: s.description,
            label: s.label,
            checked: !!s.id && t.skills[s.id] !== false,
            disabled: !s.id,
            onToggle: (on) => {
              t.skills[s.id] = on
              preview()
            }
          })
        )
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
    const have = new Set(c ? c.skills.map((s) => s.name) : [])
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
    const sk = chosen()
    Promise.resolve()
      .then(() => request('create.build', formBody()))
      .then(
        (r) => {
          if (me !== seq) return
          out.replaceChildren()
          out.append(el('h3', 'sub-head', 'What will be created'))
          if (!r || r.ok !== true) {
            out.append(el('p', 'form-status error', (r && r.message) || 'The form could not be checked.'))
            return
          }
          const cmd = el('textarea', 'offer-text')
          cmd.readOnly = true
          cmd.rows = 5
          cmd.value = r.command
          cmd.setAttribute('aria-label', 'The exact create command')
          out.append(el('p', 'confirm-line', `Skills added after you create it: ${sk.length ? sk.map((s) => s.name).join(', ') : 'none'}.`), cmd)
        },
        () => {}
      )
  }

  pick.addEventListener('change', () => {
    t.sel = pick.value
    t.skills = {}
    t.extra = {}
    const c = current()
    for (const [id] of FIELDS) {
      t.form[id] = c ? c[id] || '' : ''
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
    Promise.resolve()
      .then(() => request('handler.set', { id: handler.value }))
      .then((r) => (r && r.ok ? say(note, 'Saved. This choice is remembered.') : say(note, (r && r.message) || 'Could not save that choice.', true)), () => say(note, 'Could not save that choice.', true))
  })
  handlerWrap.append(hl, handler, el('p', 'field-hint', 'Any of your bots can do this. Orca’s create command only works from inside a bot’s chat.'))

  const textBox = el('div', 'offer-out')
  function getText() {
    textBox.replaceChildren()
    Promise.resolve()
      .then(() => request('handoff.build', { form: formBody(), skillNames: chosen().map((s) => s.name) }))
      .then((r) => {
        if (!r || r.ok !== true || typeof r.text !== 'string') return say(note, (r && r.message) || 'That could not be built.', true)
        say(note, '')
        const ta = el('textarea', 'offer-text')
        ta.readOnly = true
        ta.rows = 8
        ta.value = r.text
        ta.setAttribute('aria-label', 'Text to give to ' + r.handler)
        const cn = status()
        const copy = button('Copy', 'btn', () => {
          const clip = typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText
          Promise.resolve()
            .then(() => (clip ? navigator.clipboard.writeText(r.text) : Promise.reject(new Error('unavailable'))))
            .then(() => say(cn, 'Copied. Paste it into ' + r.handler + '’s chat.'), () => {
              if (typeof ta.select === 'function') ta.select()
              say(cn, 'Could not copy. The text is selected; copy it yourself.', true)
            })
        })
        textBox.append(el('p', 'confirm-line', 'Paste this into ' + r.handler + '’s chat. Orca then shows a card; nothing exists until you press Create bot.'), ta, copy, cn)
      }, () => say(note, 'That could not be built.', true))
  }
  const actions = el('div', 'actions')
  actions.append(
    button('Get the request text', 'btn btn-primary', getText),
    button('Save as my template', 'btn', () => confirmFlow({ request, input: { kind: 'template.save', form: formBody(), skillNames: chosen().map((s) => s.name) }, host: confirmHost, note, done: reload }))
  )

  // Step two: after the bot exists, copy the chosen skills into it.
  const step2 = el('div', 'tpl-step2')
  step2.append(el('h3', 'sub-head', 'After you press Create bot'))
  const target = el('select', 'field-input')
  target.id = 'tpl-target'
  target.setAttribute('aria-label', 'Bot to add the skills to')
  const writable = skills.bots.filter((b) => b.writable)
  for (const b of writable) {
    const o = el('option', '', b.name)
    o.value = b.folder
    target.append(o)
  }
  if (writable.length) target.value = writable[0].folder
  const apply = button('Add the chosen skills to this bot', 'btn', () => {
    const sk = chosen()
    if (!sk.length) return say(note, 'No skills are chosen.', true)
    confirmFlow({ request, input: { kind: 'template.apply', bot: target.value, sources: sk.map((s) => s.id) }, host: confirmHost, note, done: reload })
  })
  step2.append(target, apply, button('Refresh bots', 'btn', reload))

  sec.append(pickWrap, formBox, skillBox, out, handlerWrap, actions, textBox, step2, confirmHost, note)
  drawSkills()
  preview()
  return sec
}

export function skillsSection({ request, skills, reload }) {
  const sec = el('section', 'bots-block')
  sec.setAttribute('aria-labelledby', 'skills-head')
  const h = el('h2', 'section-head', 'Skills')
  h.id = 'skills-head'
  sec.append(h, el('p', 'bots-intro', 'The skills each bot has. Turning one off moves it aside, never deletes it, so you can turn it back on. Adding copies a skill from your library. You confirm every change first.'))
  const note = status()
  const confirmHost = el('div', 'confirm-host')
  const list = el('ul', 'checkup-list')
  for (const b of skills.bots) {
    const li = el('li', 'checkup-bot')
    const head = el('div', 'checkup-head')
    head.append(el('h3', 'checkup-name', b.name), el('span', 'count', `${b.on.length} on · ${b.off.length} off`))
    li.append(head)
    if (!b.writable) li.append(el('p', 'template-note', b.reason))
    const ul = el('ul', 'skill-list')
    for (const s of b.on) {
      ul.append(skillRow({ name: s.name, description: s.description, checked: true, disabled: !b.writable, onToggle: (_on, box) => {
        box.checked = true
        confirmFlow({ request, input: { kind: 'skill.remove', bot: b.folder, skill: s.name }, host: confirmHost, note, done: reload })
      } }))
    }
    for (const s of b.off) {
      ul.append(skillRow({ name: s.name, description: s.description, label: 'Off', checked: false, disabled: !b.writable, onToggle: (_on, box) => {
        box.checked = false
        confirmFlow({ request, input: { kind: 'skill.enable', bot: b.folder, skill: s.name }, host: confirmHost, note, done: reload })
      } }))
    }
    if (!b.on.length && !b.off.length) ul.append(el('li', 'lane-empty', 'No skills.'))
    li.append(ul)
    if (b.writable) {
      const have = new Set([...b.on, ...b.off].map((s) => s.name))
      const opts = []
      const seen = new Set()
      for (const l of skills.library) if (!have.has(l.name) && !seen.has(l.name)) (seen.add(l.name), opts.push(l))
      if (opts.length) {
        const sel = el('select', 'field-input')
        sel.setAttribute('aria-label', `Skill to add to ${b.name}`)
        const first = el('option', '', 'Add a skill…')
        first.value = ''
        sel.append(first)
        for (const l of opts.slice(0, 200)) {
          const o = el('option', '', `${l.name} (${l.label})`)
          o.value = l.id
          sel.append(o)
        }
        sel.addEventListener('change', () => {
          if (sel.value) confirmFlow({ request, input: { kind: 'skill.add', bot: b.folder, source: sel.value }, host: confirmHost, note, done: reload })
        })
        li.append(sel)
      }
    }
    list.append(li)
  }
  if (!skills.bots.length) list.append(el('li', 'lane-empty', 'No bot homes were found.'))
  sec.append(list, confirmHost, note)
  return sec
}
