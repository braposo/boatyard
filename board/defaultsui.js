// Bots, Defaults: everything Boatyard ships, readable at a glance. Each entry says Default or Changed,
// one thing is edited at a time, and only your changes are stored, on this computer. Every change is
// planned first and saved only from the Confirm button.
import { confirmFlow } from './skillsui.js'

const el = (tag, cls, text) => {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text !== undefined) n.textContent = text
  return n
}

// ---- names people know ----
const RULE_NAMES = { override: 'Rules come first', small: 'Small choices', restate: 'Restate the goal', done: 'Prove it works', unslop: 'Plain writing', ask: 'Ask first', needsYou: 'Ask in Needs you', coordinatorReminder: 'Remind Coordinator', nextStep: 'Next step before closing', upkeep: 'Keep items current', itemFollowUp: 'Follow up on work', pushPreview: 'Push preview and open a PR', proof: 'Prove coding work', combine: 'Combine releases', combineYes: 'Combined release approvals', workers: 'How many workers', review: 'Review before a release', media: 'Audio, video and PDF', chats: 'Short, quiet chats', newChat: 'New chat for a forwarded request', saySent: 'Say only sent', fiveMinutes: 'Check after 5 minutes', context: "Context isn't a task", memory: 'Memory and project notes', sync: 'Memory sync', role: 'Stick to your role', confirmedWording: 'Confirmed wording', removals: 'Report removals first', homeCleanup: 'Home Chat cleanup' }
const TYPE_LABELS = { small: 'Small work', normal: 'Normal work', complex: 'Complex work', hard: 'Hard decisions', review: 'Review' }
const AGENTS = { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity', cursor: 'Cursor', grok: 'Grok' }
// family -> [maker's name for it, the agent that is that maker's own]
const FAMILIES = {
  haiku: ['Claude', 'claude'], sonnet: ['Claude', 'claude'], opus: ['Claude', 'claude'], fable: ['Claude', 'claude'],
  luna: ['GPT', 'codex'], sol: ['GPT', 'codex'], terra: ['GPT', 'codex'], astra: ['GPT', 'codex'],
  hydrogen: ['Gemini', 'antigravity'], helium: ['Gemini', 'antigravity'], neon: ['Gemini', 'antigravity'], carbon: ['Gemini', 'antigravity']
}
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1)

/** `claude:opus@medium` -> "Claude Opus, medium effort". */
export function modelName(entry) {
  const [head, effort] = String(entry).split('@')
  const at = head.indexOf(':')
  if (at === -1) return AGENTS[head] ? `Everything from ${AGENTS[head]}` : head
  const agent = head.slice(0, at)
  const want = head.slice(at + 1)
  const from = AGENTS[agent] ?? cap(agent)
  let name
  if (want === '*') name = `${from}, its own default`
  else if (FAMILIES[want]) name = `${FAMILIES[want][0]} ${cap(want)}${FAMILIES[want][1] === agent ? '' : ` (via ${from})`}`
  else name = `${want} (${from})`
  return effort ? `${name}, ${effort} effort` : name
}

export function defaultsPanel({ request, open = new Set() }) {
  const wrap = el('div', 'defaults')
  let data = null
  let editing = null // the one open editor's id
  let draft = null // its list, while a list is edited
  let saved = null // { id, text } said under the entry just saved
  let focusId = null // where the keyboard goes after a redraw
  const refs = new Map()

  const button = (label, id, onClick, { cls = 'btn', aria, disabled } = {}) => {
    const b = el('button', cls, label)
    b.type = 'button'
    if (aria) b.setAttribute('aria-label', aria)
    if (disabled) b.disabled = true
    else b.addEventListener('click', onClick)
    if (id) refs.set(id, b)
    return b
  }
  const tags = (changed) => (changed ? [el('span', 'default-tag changed', 'Changed')] : [])

  const show = (id, focus) => {
    editing = id
    focusId = focus
    saved = null
    draw()
  }
  const close = (id) => {
    draft = null
    show(null, `edit-${id}`)
  }

  /** The confirm box and status line of one entry, and `send` to plan a change into them. */
  function change(id) {
    const host = el('div', 'confirm-host')
    const note = el('p', 'form-status default-note')
    note.setAttribute('role', 'status')
    if (saved?.id === id) note.textContent = saved.text
    const send = (key, value, settingId) =>
      confirmFlow({
        request,
        // Orca refuses a request holding an undefined value, so a setting with no id sends no id key.
        input: { kind: 'setting', key, ...(settingId !== undefined && { id: settingId }), value },
        host,
        note,
        done: (text) => {
          draft = null
          editing = null
          saved = { id, text }
          focusId = `edit-${id}`
          load()
        }
      })
    return { host, note, send }
  }

  /** One entry: name, Default or Changed, its value as text, and Edit; or its editor. */
  function entry({ id, label, changed, key, settingId, view, editor, start, news }) {
    const box = el('div', 'default-item')
    const head = el('div', 'default-head')
    const side = el('div', 'default-side')
    side.append(...tags(changed))
    head.append(el('h4', 'default-name', label), side)
    box.append(head)
    const { host, note, send } = change(id)
    const row = el('div', 'default-actions')
    if (editing === id) {
      const form = el('div', 'default-editor')
      const value = editor(form)
      form.addEventListener('keydown', (e) => e.key === 'Escape' && close(id))
      box.append(form)
      row.append(button('Save', null, () => send(key, value(), settingId), { cls: 'btn btn-primary' }), button('Cancel', null, () => close(id), { cls: 'btn btn-quiet' }))
    } else {
      box.append(view())
      side.append(button('Edit', `edit-${id}`, () => {
        start?.()
        show(id, `first-${id}`)
      }, { cls: 'link-btn default-edit', aria: `Edit ${label}` }))
    }
    if (changed) row.append(button('Put back the default', null, () => send(key, null, settingId), { cls: 'btn btn-quiet', aria: `Put back the default for ${label}` }))
    if (news && editing !== id) {
      box.append(el('p', 'field-hint', news.moved ? 'Boatyard has new wording for this rule. Yours is kept.' : 'Boatyard’s wording for this rule is not the same as yours. Yours is kept.'), textValue(news.text))
      row.append(button('Keep mine', null, () => send('ruleSeen', true, settingId), { cls: 'btn btn-quiet', aria: `Keep your wording of ${label}` }))
    }
    box.append(row, host, note)
    return box
  }

  const textValue = (text, empty) => el('p', text ? 'default-value' : 'default-value none', text || empty)

  /** A list edited in place: move, remove, add. Nothing to type. */
  function listEditor(id, form, { ordered, choices, name: modelName_ = modelName, add: addLabel = 'Add a model' }) {
    const ul = el(ordered ? 'ol' : 'ul', 'model-list editing')
    draft.forEach((item, i) => {
      const li = el('li', 'model')
      li.append(el('span', 'model-name', modelName_(item)))
      const tools = el('span', 'model-tools')
      const move = (to, button_) => {
        ;[draft[i], draft[to]] = [draft[to], draft[i]]
        show(id, `${button_}-${id}-${to}`)
      }
      if (ordered) {
        tools.append(
          button('↑', `up-${id}-${i}`, () => move(i - 1, i - 1 === 0 ? 'down' : 'up'), { cls: 'btn icon', aria: `Move ${modelName_(item)} up`, disabled: i === 0 }),
          button('↓', `down-${id}-${i}`, () => move(i + 1, i + 1 === draft.length - 1 ? 'up' : 'down'), { cls: 'btn icon', aria: `Move ${modelName_(item)} down`, disabled: i === draft.length - 1 })
        )
      }
      tools.append(button('✕', `remove-${id}-${i}`, () => {
        draft.splice(i, 1)
        show(id, draft.length ? `remove-${id}-${Math.min(i, draft.length - 1)}` : `first-${id}`)
      }, { cls: 'btn icon', aria: `Remove ${modelName_(item)}` }))
      li.append(tools)
      ul.append(li)
    })
    const add = el('select', 'field-input')
    add.setAttribute('aria-label', addLabel)
    refs.set(`first-${id}`, add)
    const first = el('option', '', `${addLabel}…`)
    first.value = ''
    add.append(first)
    for (const c of choices) {
      if (draft.includes(c)) continue
      const o = el('option', '', modelName_(c))
      o.value = c
      add.append(o)
    }
    add.addEventListener('change', () => {
      if (!add.value) return
      draft.push(add.value)
      show(id, `first-${id}`)
    })
    form.append(ul, add)
    return () => [...draft]
  }

  function card(title, lead) {
    const s = el('section', 'builder-card default-card')
    s.append(el('h3', 'sub-head', title))
    if (lead) s.append(el('p', 'field-hint', lead))
    return s
  }

  function rulesCard() {
    const s = card('House rules', 'Every bot follows these.')
    for (const r of data.rules) {
      const id = `rule-${r.id}`
      const label = RULE_NAMES[r.id] ?? cap(r.id)
      s.append(entry({
        id, label: r.coding ? `${label} (bots that write code)` : label, changed: r.changed, key: 'rule', settingId: r.id,
        view: () => textValue(r.text, 'Turned off'),
        news: r.shippedNow ? { text: r.shippedNow, moved: r.shippedMoved } : null,
        editor: (form) => {
          const t = el('textarea', 'field-input')
          t.rows = 4
          t.maxLength = 400
          t.value = r.text
          t.setAttribute('aria-label', `${label}: the rule. Leave it empty to turn it off.`)
          refs.set(`first-${id}`, t)
          form.append(t, el('p', 'field-hint', 'Leave it empty to turn the rule off.'))
          return () => t.value
        }
      }))
    }
    return s
  }

  /** Rules you add yourself: kept in your settings on this computer, and written into every bot's rules. */
  function ownRulesCard() {
    const s = card('Your own rules', 'Every bot follows these too. They stay on this computer.')
    const field = (form, id, text, label) => {
      const t = el('textarea', 'field-input')
      t.rows = 4
      t.maxLength = 300
      t.value = text
      t.setAttribute('aria-label', label)
      refs.set(`first-${id}`, t)
      form.append(t)
      return () => t.value
    }
    const mine = data.ownRules ?? []
    mine.forEach((text, i) => {
      const id = `own-${i}`
      const box = el('div', 'default-item')
      const { host, note, send } = change(id)
      const row = el('div', 'default-actions')
      if (editing === id) {
        const form = el('div', 'default-editor')
        const value = field(form, id, text, `Your rule ${i + 1}`)
        form.addEventListener('keydown', (e) => e.key === 'Escape' && close(id))
        box.append(form)
        row.append(button('Save', null, () => send('ownRule', value(), text), { cls: 'btn btn-primary' }), button('Cancel', null, () => close(id), { cls: 'btn btn-quiet' }))
      } else {
        box.append(textValue(text))
        row.append(
          button('Edit', `edit-${id}`, () => show(id, `first-${id}`), { cls: 'link-btn', aria: `Edit your rule ${i + 1}` }),
          button('Remove', null, () => send('ownRule', null, text), { cls: 'btn btn-quiet', aria: `Remove your rule ${i + 1}` })
        )
      }
      box.append(row, host, note)
      s.append(box)
    })
    const id = 'own-new'
    const { host, note, send } = change(id)
    const row = el('div', 'default-actions')
    if (editing === id) {
      const form = el('div', 'default-editor')
      const value = field(form, id, '', 'New rule')
      form.addEventListener('keydown', (e) => e.key === 'Escape' && close(id))
      s.append(form)
      row.append(button('Save', null, () => send('ownRule', value()), { cls: 'btn btn-primary' }), button('Cancel', null, () => close(id), { cls: 'btn btn-quiet' }))
    } else {
      row.append(button('Add a rule', `edit-${id}`, () => show(id, `first-${id}`)))
    }
    s.append(row, host, note)
    return s
  }

  function setupsCard() {
    const s = card('Setups', 'What Shipwright offers to set up. The bots in a setup read its chart, so a change reaches them too.')
    for (const x of data.setups ?? []) {
      const id = `chart-${x.id}`
      s.append(entry({
        id, label: `${x.name} chart`, changed: x.changed, key: 'chart', settingId: x.id,
        view: () => (x.chart ? el('pre', 'default-chart', x.chart) : textValue('', 'Turned off')),
        editor: (form) => {
          const t = el('textarea', 'field-input default-chart')
          t.rows = 14
          t.maxLength = 2000
          t.value = x.chart
          t.setAttribute('aria-label', `${x.name} chart. Leave it empty to turn the setup off.`)
          refs.set(`first-${id}`, t)
          form.append(t, el('p', 'field-hint', 'Leave it empty to turn the setup off.'))
          return () => t.value
        }
      }))
    }
    return s
  }

  function packsCard() {
    const s = card('Skill packs', 'Every new bot gets the core pack, and the packs of its role. Bots you already have do not change.')
    for (const p of data.packs ?? []) {
      const id = `pack-${p.id}`
      s.append(entry({
        id, label: p.label, changed: p.changed, key: 'pack', settingId: p.id,
        view: () => textValue(p.list.join(', '), 'No skills'),
        start: () => (draft = [...p.list]),
        editor: (form) => listEditor(id, form, { ordered: false, choices: data.skillNames, name: (x) => x, add: 'Add a skill' })
      }))
    }
    return s
  }

  function modelsCard() {
    const s = card('Which model does the work', 'For each kind of work, the first one you have with room left is used.')
    for (const r of data.routes) {
      const id = `route-${r.type}`
      const details = el('details', 'work')
      details.open = open.has(r.type)
      details.addEventListener('toggle', () => (details.open ? open.add(r.type) : open.delete(r.type)))
      const summary = el('summary', 'work-summary')
      const words = el('span', 'work-words')
      words.append(el('span', 'default-name', TYPE_LABELS[r.type] ?? r.type), el('span', 'work-now', r.used === null || r.used === undefined ? (r.signIn?.length ? `Nothing available now. Sign in to ${r.signIn.join(' or ')}.` : r.other ? `${modelName(r.other)}, not in this order` : r.here ? 'Nothing available now' : '') : modelName(r.list[r.used])))
      summary.append(words, ...tags(r.changed))
      details.append(summary, entry({
        id, label: `${TYPE_LABELS[r.type] ?? r.type} order`, changed: r.changed, key: 'route', settingId: r.type,
        view: () => {
          const ol = el('ol', 'model-list')
          r.list.forEach((item, i) => {
            const absent = r.here && !r.here[i]
            const li = el('li', `model${i === r.used ? ' used' : ''}${absent ? ' absent' : ''}`)
            li.append(el('span', 'model-name', modelName(item)))
            if (i === r.used) li.append(el('span', 'model-badge', 'Used now'))
            else if (absent) li.append(el('span', 'model-note', 'Not available here'))
            ol.append(li)
          })
          return ol
        },
        start: () => (draft = [...r.list]),
        editor: (form) => listEditor(id, form, { ordered: true, choices: data.choices })
      }))
      s.append(details)
    }
    return s
  }

  function privateCard() {
    const s = card('Private bots', 'A checkup leaves these out.')
    const { host, note, send } = change('private')
    const list = el('ul', 'skill-list')
    const chosen = new Set(data.privateBots)
    for (const name of data.botNames) {
      const li = el('li', 'skill')
      const lab = el('label', 'skill-label')
      const box = el('input', 'skill-check')
      box.type = 'checkbox'
      box.setAttribute('role', 'switch')
      box.checked = chosen.has(name)
      box.addEventListener('change', () => {
        const on = box.checked
        box.checked = chosen.has(name) // it moves once the change is confirmed
        send('privateBots', on, name)
      })
      lab.append(el('span', 'skill-name', name), box)
      li.append(lab)
      list.append(li)
    }
    if (!data.botNames.length) list.append(el('li', 'lane-empty', 'No bots yet.'))
    s.append(list, host, note)
    return s
  }

  function chatNamesCard() {
    const s = card('Chat names', 'Orca starts the name of a chat one bot asks for with that bot’s name.')
    const { host, note, send } = change('chat-names')
    const lab = el('label', 'skill-label')
    const box = el('input', 'skill-check')
    box.type = 'checkbox'
    box.setAttribute('role', 'switch')
    box.checked = data.cleanChatNames === true
    box.addEventListener('change', () => {
      const on = box.checked
      box.checked = data.cleanChatNames === true // it moves once the change is confirmed
      send('cleanChatNames', on)
    })
    lab.append(el('span', 'skill-name', 'Take it off new chats'), box)
    s.append(lab, host, note)
    return s
  }

  function itemCheckCard() {
    const s = card('Item check', 'Janitor’s daily run finds items waiting for something already done, and second items for the same work.')
    const { host, note, send } = change('item-check')
    const lab = el('label', 'skill-label')
    const box = el('input', 'skill-check')
    box.type = 'checkbox'
    box.setAttribute('role', 'switch')
    box.checked = data.itemCheck === true
    box.addEventListener('change', () => {
      const on = box.checked
      box.checked = data.itemCheck === true // it moves once the change is confirmed
      send('itemCheck', on)
    })
    lab.append(el('span', 'skill-name', 'Ask bots to check their own'), box)
    s.append(lab, host, note)
    return s
  }

  function lessUsedCard() {
    const s = card('Less used')
    s.append(entry({
      id: 'wait', label: 'Longest wait for a limit to reset', changed: data.waitMinutes.changed, key: 'waitMinutes',
      view: () => textValue(`${data.waitMinutes.value} minutes`),
      editor: (form) => {
        const i = el('input', 'field-input')
        i.type = 'number'
        i.min = '0'
        i.max = '600'
        i.value = String(data.waitMinutes.value)
        i.setAttribute('aria-label', 'Minutes')
        refs.set('first-wait', i)
        form.append(i)
        // Not a number goes as words, which the worker refuses with its own message: Orca refuses NaN outright.
        return () => {
          const n = Number(i.value.trim() || 'x')
          return Number.isFinite(n) ? n : 'x'
        }
      }
    }))
    s.append(entry({
      id: 'avoid', label: 'Never use', changed: data.avoid.changed, key: 'avoid',
      view: () => textValue(data.avoid.list.map(modelName).join(', '), 'Nothing is ruled out'),
      start: () => (draft = [...data.avoid.list]),
      editor: (form) => listEditor('avoid', form, { ordered: false, choices: [...new Set(data.choices.map((c) => c.split('@')[0]))].filter((c) => !c.endsWith(':*')) })
    }))
    return s
  }

  function draw() {
    refs.clear()
    wrap.replaceChildren()
    if (data.warning) {
      const w = el('p', 'form-status error default-warning', data.warning)
      w.setAttribute('role', 'alert')
      wrap.append(w)
    }
    wrap.append(rulesCard(), ownRulesCard(), setupsCard(), packsCard(), modelsCard(), privateCard(), chatNamesCard(), itemCheckCard(), lessUsedCard())
    refs.get(focusId)?.focus?.()
    focusId = null
  }

  function load() {
    const failed = (text) => wrap.replaceChildren(el('p', 'form-status error', text || 'The defaults could not be read.'))
    return Promise.resolve()
      .then(() => request('defaults.read'))
      .then((d) => {
        if (!d || d.ok !== true || !Array.isArray(d.rules) || !Array.isArray(d.routes)) return failed(d && d.message)
        data = d
        draw()
      }, () => failed())
  }
  wrap.append(el('p', 'lane-empty', 'Reading defaults…'))
  load()
  return wrap
}
