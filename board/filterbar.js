// The filter above the lanes and the Archive, on one line: a Bot menu and a Project menu, a tag per
// choice that removes it, what is hidden in words, and one button that clears it.
import { NO_PROJECT, choices, found, isActive, matches } from './filter.mjs'
import { face } from './face.js'
import { icon } from './icons.js'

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
/** Shows the menu named by `state.menu`, and hides the other. No redraw, so the click that closed a
 *  menu still lands on what was under it. */
export function showMenu(state, key) {
  state.menu = key
  for (const [k, m] of Object.entries(state.menus ?? {})) {
    m.list.hidden = k !== key
    m.button.setAttribute('aria-expanded', String(k === key))
  }
}

/** `items` are everything this view can show, `sel` the applicable selection. `jump` is the sidebar's
 *  way to the Needs you panel. Null when there is nothing to choose between, filter or jump to. */
export function filterBar({ items, data, sel, state, noun, jump, query = '', onChange, onClear }) {
  const { bots, projects } = choices(items, data, sel)
  const groups = [
    ['bots', 'Bot', bots],
    ['projects', 'Project', projects]
  ].filter(([key, , list]) => list.length > 1 || sel[key].size > 0)
  const searching = query.trim() !== ''
  const active = isActive(sel) || searching
  const fits = (i) => matches(i, sel) && found(i, query)
  state.menus = {}
  if (!groups.some(([key]) => key === state.menu)) state.menu = null
  if (!groups.length && !active && !jump) return null

  const box = el('section', 'filter')
  box.setAttribute('aria-label', 'Filter')
  const line = el('div', 'filter-line')
  const tags = []
  for (const [key, title, list] of groups) {
    const wrap = el('div', 'filter-menu-wrap')
    const open = button('btn filter-menu-btn', `filter-menu-${key}`, undefined, () => showMenu(state, state.menu === key ? null : key))
    open.append(el('span', '', title), icon('chevron', 12, 'filter-chev'))
    const menu = el('div', 'filter-menu')
    menu.id = `filter-list-${key}`
    menu.setAttribute('role', 'group')
    menu.setAttribute('aria-label', `${title}s`)
    open.setAttribute('aria-controls', menu.id)
    for (const c of list) {
      const on = sel[key].has(c.key)
      // Named by what it toggles, so focus stays on it when a live update adds another.
      const id = `filter-${key}-${c.key}`
      const b = button(`filter-chip${c.count === 0 ? ' filter-chip-none' : ''}`, id, undefined, () => {
        if (on) sel[key].delete(c.key)
        else sel[key].add(c.key)
        state.menu = null
        onChange(`filter-menu-${key}`)
      })
      b.setAttribute('aria-pressed', String(on))
      if (key === 'bots') b.append(face(c.key))
      b.append(el('span', 'filter-name', c.label), el('span', 'filter-count', String(c.count)))
      if (key === 'projects' && c.key === NO_PROJECT) b.title = 'No worker yet, a worker in a folder workspace, a project removed from Orca, or a worker Orca no longer lists'
      menu.append(b)
      if (!on) continue
      const tag = button('filter-tag', `filter-tag-${key}-${c.key}`, undefined, () => {
        sel[key].delete(c.key)
        onChange(`filter-menu-${key}`)
      })
      tag.setAttribute('aria-label', `Remove filter ${c.label}`)
      if (key === 'bots') tag.append(face(c.key))
      tag.append(el('span', 'filter-name', c.label), icon('close', 12, 'filter-x'))
      tags.push(tag)
    }
    state.menus[key] = { button: open, list: menu }
    wrap.append(open, menu)
    line.append(wrap)
  }
  showMenu(state, state.menu)
  line.append(...tags)

  const status = el('p', 'filter-status')
  status.setAttribute('role', 'status')
  if (active) {
    const shown = items.filter(fits)
    status.append(el('span', '', `Showing ${shown.length} of ${items.length} ${noun}.`))
    // Every open Needs you item counts here, whichever view is on screen.
    const lost = (data.items ?? []).filter((i) => i.status === 'needs_you' && !fits(i)).length
    if (lost) status.append(el('strong', 'filter-lost', `${lost} Needs you ${lost === 1 ? 'item is' : 'items are'} hidden.`))
    line.append(status, button('btn filter-clear', 'filter-clear', !searching ? 'Clear filter' : isActive(sel) ? 'Clear all' : 'Clear search', onClear))
  }
  if (jump) {
    const b = button('btn filter-jump', 'filter-jump', `${jump.count} ${jump.count === 1 ? 'needs' : 'need'} you`, jump.go)
    line.append(b)
  }
  box.append(line)
  return box
}
