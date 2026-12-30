// Line icons built as SVG nodes. Every icon is decoration: the words beside it, or the control's
// label, say what it means. Each status has its own shape as well as its own colour.
const NS = 'http://www.w3.org/2000/svg'
const circle = (cx, cy, r, extra) => ['circle', { cx, cy, r, ...extra }]
const path = (d, extra) => ['path', { d, ...extra }]
const rect = (x, y, width, height, rx) => ['rect', { x, y, width, height, rx }]

const SHAPES = {
  needs: [circle(12, 12, 9), path('M12 7v6M12 16.5v.01')],
  run: [circle(12, 12, 9), path('M12 7a5 5 0 0 1 0 10z', { fill: 'currentColor' })],
  wait: [circle(12, 12, 9), path('M12 7v5l3 2')],
  plan: [circle(12, 12, 9, { 'stroke-dasharray': '3.2 3.9' })],
  done: [circle(12, 12, 9), path('M8 12.5l2.7 2.5L16 9.5')],
  cancelled: [circle(12, 12, 9), path('M8.5 15.5l7-7')],
  failed: [circle(12, 12, 9), path('M9 9l6 6M15 9l-6 6')],
  question: [circle(12, 12, 9), path('M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1 .9-1 1.7M12 16.8v.01')],
  board: [rect(3, 4, 5, 16, 1.5), rect(10, 4, 5, 10, 1.5), rect(17, 4, 4, 13, 1.5)],
  status: [path('M3 12h4l3-8 4 16 3-8h4')],
  usage: [path('M4 20h16M7 16v-5M12 16V5M17 16v-8')],
  bots: [rect(4, 8, 16, 12, 3), path('M12 8V4M9 13v2M15 13v2')],
  archive: [rect(3, 4, 18, 5, 1.5), path('M5 9v9a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9M10 13h4')],
  refresh: [path('M20 11a8 8 0 1 0-2.3 6.3M20 4v7h-7')],
  expand: [path('M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7')],
  back: [path('M19 12H5M11 6l-6 6 6 6')],
  chat: [path('M4 5h16v11H9l-5 4z')],
  chatrun: [path('M4 5h16v11H9l-5 4z', { fill: 'currentColor' })],
  chatquiet: [path('M4 5h16v11H9l-5 4z'), path('M12 8v3.5M12 13.2v.01')],
  ext: [path('M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5')],
  pr: [circle(6, 6, 2.5), circle(6, 18, 2.5), circle(18, 18, 2.5), path('M6 8.5v7M18 15.5V9a3 3 0 0 0-3-3h-3')],
  link: [path('M9 15l6-6M10 6l2-2a5 5 0 0 1 7 7l-2 2M14 18l-2 2a5 5 0 0 1-7-7l2-2')],
  reply: [path('M5 4v7a3 3 0 0 0 3 3h11M15 10l4 4-4 4')],
  you: [circle(12, 8, 4), path('M4 21c1-5 4-7 8-7s7 2 8 7')],
  sort: [path('M7 4v16M3 16l4 4 4-4M17 20V4M13 8l4-4 4 4')],
  chevron: [path('M9 6l6 6-6 6')],
  close: [path('M6 6l12 12M18 6L6 18')],
  warn: [path('M12 4l9 16H3zM12 10v4M12 17v.01')]
}

const make = (tag, attrs) => {
  const n = document.createElementNS ? document.createElementNS(NS, tag) : document.createElement(tag)
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v))
  return n
}

export function icon(name, size = 14, cls = '') {
  const svg = make('svg', { viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', focusable: 'false' })
  svg.setAttribute('class', `ic${cls ? ` ${cls}` : ''}`)
  for (const [tag, attrs] of SHAPES[name] ?? []) svg.append(make(tag, attrs))
  return svg
}

// Board lane ids, item status labels and worker states, each to one of the status shapes.
const STATUS_KIND = {
  needs_you: 'needs', 'needs you': 'needs', in_progress: 'run', 'in progress': 'run', working: 'run', running: 'run', active: 'run',
  waiting: 'wait', blocked: 'wait', planned: 'plan', done: 'done', completed: 'done', cancelled: 'cancelled', canceled: 'cancelled',
  stopped: 'cancelled', failed: 'failed', error: 'failed', 'timed-out': 'failed', 'timed out': 'failed'
}
export const statusKind = (v) => STATUS_KIND[String(v ?? '').toLowerCase()] ?? 'plan'
export const statusIcon = (v, size = 14) => icon(statusKind(v), size, `st-${statusKind(v)}`)

/** The mark on an item that holds a question for the owner. The icon alone is shown, so the tag
 *  carries the words. It sits above the card's title button to get its own tooltip, and a click on
 *  it still opens the item. */
export function questionTag(onClick) {
  const tag = document.createElement('span')
  tag.className = 'question-tag'
  tag.title = 'Question for you: Orca holds a question for you on this item'
  tag.setAttribute('role', 'img')
  tag.setAttribute('aria-label', 'Question for you')
  tag.addEventListener('click', onClick)
  tag.append(icon('question', 14))
  return tag
}
