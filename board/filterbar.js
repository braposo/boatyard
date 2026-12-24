// The filter above the lanes and the Archive: a toggle per bot and per project, what is hidden in
// words, and one button that clears it. The narrow sidebar folds the toggles behind Filter.
import { NO_PROJECT, choices, isActive, matches } from './filter.mjs'

const el = (tag, cls, text) => {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text !== undefined) n.textContent = text
  return n
}
const button = (cls, id, text, onClick) => {
  const b = el('button', cls, text)
  b.type = 'button'
  b.id = id
  b.addEventListener('click', onClick)
  return b
}
function botDot(name) {
  const d = el('span', 'bot-dot')
  let h = 0
  for (const ch of String(name)) h = (h * 31 + ch.charCodeAt(0)) % 360
  d.style.setProperty('--bot-hue', String(h))
  d.setAttribute('aria-hidden', 'true')
  return d
}

/** `items` are everything this view can show, `sel` the applicable selection. Null when there is
 *  nothing to choose between and nothing is filtered. */
export function filterBar({ items, data, sel, state, noun, onChange, onClear }) {
  const { bots, projects } = choices(items, data, sel)
  const groups = [
    ['bots', 'Bots', bots],
    ['projects', 'Projects', projects]
  ].filter(([key, , list]) => list.length > 1 || sel[key].size > 0)
  const active = isActive(sel)
  if (!groups.length && !active) return null

  const box = el('section', `filter${active ? ' filter-on' : ''}${state.open ? ' filter-open' : ''}`)
  box.setAttribute('aria-label', 'Filter')
  const top = el('div', 'filter-top')
  const picked = sel.bots.size + sel.projects.size
  const toggle = button('btn filter-toggle', 'filter-toggle', picked ? `Filter (${picked})` : 'Filter', () => {
    state.open = !state.open
    onChange('filter-toggle')
  })
  toggle.setAttribute('aria-expanded', String(Boolean(state.open)))
  top.append(toggle)
  const status = el('p', 'filter-status')
  status.setAttribute('role', 'status')
  if (active) {
    const shown = items.filter((i) => matches(i, sel))
    status.append(el('span', '', `Showing ${shown.length} of ${items.length} ${noun}.`))
    // Every open Needs you item counts here, whichever view is on screen.
    const lost = (data.items ?? []).filter((i) => i.status === 'needs_you' && !matches(i, sel)).length
    if (lost) status.append(el('strong', 'filter-lost', `${lost} Needs you ${lost === 1 ? 'item is' : 'items are'} hidden.`))
    top.append(status, button('btn filter-clear', 'filter-clear', 'Clear filter', onClear))
  }
  box.append(top)

  const body = el('div', 'filter-groups')
  for (const [key, title, list] of groups) {
    const group = el('div', 'filter-group')
    group.setAttribute('role', 'group')
    group.setAttribute('aria-label', title)
    const chips = el('div', 'filter-chips')
    for (const c of list) {
      const on = sel[key].has(c.key)
      // Named by what it toggles, so focus stays on it when a live update adds another.
      const id = `filter-${key}-${c.key}`
      const b = button(`filter-chip${c.count === 0 ? ' filter-chip-none' : ''}`, id, undefined, () => {
        if (on) sel[key].delete(c.key)
        else sel[key].add(c.key)
        onChange(id)
      })
      b.setAttribute('aria-pressed', String(on))
      if (key === 'bots') b.append(botDot(c.key))
      b.append(el('span', 'filter-name', c.label), el('span', 'filter-count', String(c.count)))
      if (key === 'projects' && c.key === NO_PROJECT) b.title = 'No worker yet, a worker in a folder workspace, a project removed from Orca, or a worker Orca no longer lists'
      chips.append(b)
    }
    group.append(el('span', 'filter-label', title), chips)
    body.append(group)
  }
  box.append(body)
  return box
}
