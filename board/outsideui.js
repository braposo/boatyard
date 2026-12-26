// Bots, Outside: everything from your own setup that reaches a bot or a worker. Read only until you
// press a button; switching off and undo both go through the worker's plan and your Confirm.
import { confirmFlow } from './skillsui.js'

const el = (tag, cls, text) => {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text !== undefined) n.textContent = text
  return n
}
const button = (label, cls, name, onClick) => {
  const b = el('button', cls, label)
  b.type = 'button'
  b.setAttribute('aria-label', `${label}: ${name}`)
  b.addEventListener('click', onClick)
  return b
}
const reachText = (i) => {
  const to = [...i.reaches, ...(i.workers ? ['workers'] : [])]
  return to.length ? `Reaches ${to.join(', ')}.` : 'Reaches no one now.'
}

export function outsidePanel({ request }) {
  const wrap = el('section', 'bots-block')
  const note = el('p', 'form-status')
  note.setAttribute('role', 'status')
  const body = el('div', 'bots-block')
  let done = ''
  wrap.append(el('h2', 'section-head', 'Outside your Boatyard setup'), el('p', 'bots-intro', 'Skills, plugins, rule files, connectors and hooks from your own setup that reach your bots or workers. They might interfere; this does not show that any did. Keep what you want, or switch it off.'), note, body)

  const say = (text, error) => {
    note.textContent = text
    note.classList?.[error ? 'add' : 'remove']('error')
  }

  function load() {
    say(done || 'Checking…')
    return Promise.resolve()
      .then(() => request('outside.read'))
      .then(
        (r) => {
          if (!r || r.ok !== true || !Array.isArray(r.items)) return say((r && r.message) || 'The check did not run, so nothing is known.', true)
          say(done)
          draw(r)
        },
        () => say('The check did not run, so nothing is known.', true)
      )
  }
  const applied = (message) => {
    done = message
    load()
  }

  function row(i) {
    const li = el('li', 'template')
    li.append(el('h3', 'template-name', i.name), el('p', 'template-note', `${i.provider} · ${i.kind} · ${i.sources.join(', ')}`), el('p', 'template-purpose', i.why), el('p', 'template-note', reachText(i)))
    if (i.offIn.length) li.append(el('p', 'template-note', `Switched off for ${i.offIn.join(', ')}.`))
    if (i.stillLoaded.length) li.append(el('p', 'form-status error', `Switched off for ${i.stillLoaded.join(', ')}, but a newer chat still loaded it.`))
    if (i.manual && !i.kept) li.append(el('p', 'template-note', i.manual))
    const host = el('div')
    const status = el('p', 'form-status')
    status.setAttribute('role', 'status')
    const actions = el('div', 'actions')
    const keep = (value) => {
      Promise.resolve()
        .then(() => request('outside.keep', { id: i.id, keep: value }))
        .then(
          (r) => (r && r.ok && Array.isArray(r.items) ? draw(r) : (status.textContent = (r && r.message) || 'That did not work.')),
          () => (status.textContent = 'That did not work.')
        )
    }
    if (i.kept) actions.append(button('Stop keeping', 'btn btn-quiet', i.name, () => keep(false)))
    else {
      actions.append(button('Keep it', 'btn', i.name, () => keep(true)))
      if (i.canFix) actions.append(button(i.global ? 'Turn off everywhere' : 'Switch off for bots', 'btn', i.name, () => confirmFlow({ request, input: { kind: 'outside.off', id: i.id }, host, note: status, done: applied })))
    }
    li.append(actions, status, host)
    return li
  }

  function group(title, items, empty) {
    body.append(el('h3', 'checkup-name', `${title} (${items.length})`))
    if (!items.length) return body.append(el('p', 'lane-empty', empty))
    const list = el('ul', 'template-list')
    for (const i of items) list.append(row(i))
    body.append(list)
  }

  function draw(r) {
    body.replaceChildren()
    const open = r.items.filter((i) => !i.kept && (i.reaches.length || i.workers))
    group('To review', open, 'None found. See below for what could not be checked.')
    const kept = r.items.filter((i) => i.kept)
    if (kept.length) group('Kept', kept, '')
    const off = r.items.filter((i) => !i.kept && !i.reaches.length && !i.workers)
    if (off.length) group('Switched off', off, '')
    if (r.changes.length) {
      body.append(el('h3', 'checkup-name', 'Changes Boatyard made'))
      const list = el('ul', 'template-list')
      for (const c of r.changes) {
        const li = el('li', 'template')
        const host = el('div')
        const status = el('p', 'form-status')
        status.setAttribute('role', 'status')
        li.append(el('p', 'template-purpose', `${c.name}${c.bots.length ? ` for ${c.bots.join(', ')}` : ' everywhere'}`))
        const actions = el('div', 'actions')
        actions.append(button('Undo', 'btn', c.name, () => confirmFlow({ request, input: { kind: 'outside.undo', key: c.key }, host, note: status, done: applied })))
        li.append(actions, status, host)
        list.append(li)
      }
      body.append(list)
    }
    body.append(el('h3', 'checkup-name', 'Unknown'))
    const unknown = el('ul')
    for (const u of r.unknown) unknown.append(el('li', 'template-note', u))
    body.append(unknown)
    const again = button('Check again', 'btn', 'outside setup', () => {
      done = ''
      load()
    })
    body.append(again)
  }

  load()
  return wrap
}
