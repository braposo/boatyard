// The Workers view: every running agent across workspaces, read-only. A terminal's output is read
// only when you press Show output, and the only other action is Focus (Orca moves to that terminal).
// Nothing is sent to a terminal, and nothing is kept: the output lives in this view's memory.
const el = (tag, cls, text) => {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text !== undefined) n.textContent = text
  return n
}
const clock = (ms) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

/** "5m", "2h 5m", "3d 4h": how long ago `since` was, as of `now`. */
export function age(since, now) {
  const mins = Math.max(0, Math.floor((now - since) / 60000))
  if (mins < 1) return 'under 1m'
  if (mins < 60) return `${mins}m`
  const h = Math.floor(mins / 60)
  if (h < 24) return `${h}h ${mins % 60}m`
  return `${Math.floor(h / 24)}d ${h % 24}h`
}

function botTag(name) {
  const tag = el('span', 'bot')
  let h = 0
  for (const ch of String(name)) h = (h * 31 + ch.charCodeAt(0)) % 360
  tag.style.setProperty('--bot-hue', String(h))
  tag.title = `Bot: ${name}`
  tag.append(el('span', 'bot-dot'), el('span', 'bot-name', name))
  return tag
}

/**
 * One long-lived controller, so open output and focus survive a refresh. `request` is the plugin
 * bridge; `onRefreshed` lets the header show when the list was last read.
 */
export function createWorkersView({ request, timeoutMs = 30000 }) {
  const root = el('div', 'workers-wrap')
  let state = { phase: 'idle' } // idle | loading | ok | error
  const open = new Map() // row key -> { phase: loading | ok | error, lines?, message?, at? }
  let notes = new Map() // row key -> a short status line after Focus
  let seq = 0

  const call = (name, input) =>
    new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('timeout')), timeoutMs)
      Promise.resolve()
        .then(() => request(name, input))
        .then((v) => (clearTimeout(t), resolve(v)), (e) => (clearTimeout(t), reject(e)))
    })

  async function load() {
    const mine = (seq += 1)
    if (state.phase !== 'ok') state = { phase: 'loading' }
    draw()
    try {
      const a = await call('workers.read')
      if (mine !== seq) return
      state = a && a.ok === true && Array.isArray(a.workers) ? { phase: 'ok', data: a } : { phase: 'error', message: (a && a.message) || 'The running agents could not be read.' }
    } catch {
      if (mine !== seq) return
      state = { phase: 'error', message: 'The running agents could not be read.' }
    }
    if (state.phase === 'ok') {
      const keys = new Set(state.data.workers.map((w) => w.key))
      for (const k of [...open.keys()]) if (!keys.has(k)) open.delete(k)
      for (const k of [...notes.keys()]) if (!keys.has(k)) notes.delete(k)
    }
    draw()
  }

  async function showOutput(w) {
    open.set(w.key, { phase: 'loading' })
    draw(`out:${w.key}`)
    try {
      const a = await call('workers.output', { key: w.key })
      if (!open.has(w.key)) return
      open.set(w.key, a && a.ok === true && Array.isArray(a.lines) ? { phase: 'ok', lines: a.lines, at: Date.now() } : { phase: 'error', message: (a && a.message) || 'The output could not be read.' })
    } catch {
      if (!open.has(w.key)) return
      open.set(w.key, { phase: 'error', message: 'The output could not be read.' })
    }
    draw(`out:${w.key}`)
  }

  async function focus(w) {
    notes.set(w.key, 'Moving to the terminal…')
    draw(`focus:${w.key}`)
    try {
      const a = await call('workers.focus', { key: w.key })
      notes.set(w.key, a && a.ok === true ? '' : (a && a.message) || 'Orca could not move to that terminal.')
    } catch {
      notes.set(w.key, 'Orca could not move to that terminal.')
    }
    draw(`focus:${w.key}`)
  }

  function row(w, now) {
    const card = el('article', 'wk')
    card.setAttribute('aria-label', `${w.name}, ${w.stateLabel}${w.workspace ? `, ${w.workspace}` : ''}`)
    const head = el('div', 'wk-head')
    const dot = el('span', `state-dot state-${w.state}`)
    dot.setAttribute('aria-hidden', 'true')
    head.append(dot, el('span', 'wk-name', w.name))
    if (w.bot) head.append(botTag(w.bot))
    const meta = el('p', 'meta-line')
    const parts = [[w.agent, w.model].filter(Boolean).join(' '), w.workspace, w.stateLabel + (w.since ? ` for ${age(w.since, now)}` : '')].filter(Boolean)
    for (const p of parts) meta.append(el('span', 'wk-part', p))
    card.append(head, meta)
    if (!w.canRead && !w.canFocus) return (card.append(el('p', 'wk-note', 'Orca gave no terminal for this agent.')), card)
    const actions = el('div', 'wk-actions')
    const o = open.get(w.key)
    const show = el('button', 'btn', o ? (o.phase === 'loading' ? 'Reading…' : 'Refresh output') : 'Show output')
    show.type = 'button'
    show.dataset.act = `out:${w.key}`
    show.disabled = Boolean(o && o.phase === 'loading')
    show.setAttribute('aria-label', `${o ? 'Refresh' : 'Show'} output of ${w.name}`)
    show.addEventListener('click', () => showOutput(w))
    const foc = el('button', 'btn', 'Focus')
    foc.type = 'button'
    foc.dataset.act = `focus:${w.key}`
    foc.setAttribute('aria-label', `Focus the terminal of ${w.name}`)
    foc.addEventListener('click', () => focus(w))
    actions.append(show)
    if (o) {
      const hide = el('button', 'btn', 'Hide output')
      hide.type = 'button'
      hide.dataset.act = `hide:${w.key}`
      hide.addEventListener('click', () => {
        open.delete(w.key)
        draw(`out:${w.key}`)
      })
      actions.append(hide)
    }
    actions.append(foc)
    card.append(actions)
    const n = notes.get(w.key)
    if (n) {
      const p = el('p', 'wk-note', n)
      p.setAttribute('role', 'status')
      card.append(p)
    }
    if (o && o.phase === 'ok') {
      const box = el('div', 'wk-out')
      box.append(el('p', 'wk-out-head', `Last ${o.lines.length} ${o.lines.length === 1 ? 'line' : 'lines'} · read ${clock(o.at)} · stays on this computer`))
      const pre = el('pre', 'wk-pre', o.lines.length ? o.lines.join('\n') : '(no output)')
      pre.tabIndex = 0
      pre.setAttribute('aria-label', `Output of ${w.name}`)
      box.append(pre)
      card.append(box)
    } else if (o && o.phase === 'error') {
      card.append(el('p', 'wk-note wk-error', o.message))
    }
    return card
  }

  /** Redraws, and puts focus back on the control that had it (named by data-act). */
  function draw(refocus) {
    const had = refocus ?? (typeof document !== 'undefined' && document.activeElement && root.contains(document.activeElement) ? document.activeElement.dataset.act : null)
    root.replaceChildren()
    if (state.phase === 'loading' || state.phase === 'idle') {
      const p = el('p', 'info', 'Reading the running agents…')
      root.append(p)
      return
    }
    if (state.phase === 'error') {
      const box = el('div', 'message')
      box.append(el('p', 'error', state.message))
      const b = el('button', 'refresh', 'Try again')
      b.type = 'button'
      b.addEventListener('click', load)
      box.append(b)
      root.append(box)
      return
    }
    const d = state.data
    const intro = el('p', 'wk-intro', `${d.workers.length} running ${d.workers.length === 1 ? 'agent' : 'agents'} · read ${clock(d.fetchedAt)} · output shows only when you ask`)
    intro.setAttribute('role', 'status')
    root.append(intro)
    const warn = []
    if (d.finished > 0) warn.push(`${d.finished} finished ${d.finished === 1 ? 'agent is' : 'agents are'} not shown.`)
    if (d.truncated) warn.push('More agents or workspaces exist than are listed.')
    if (d.skipped > 0) warn.push(`${d.skipped} ${d.skipped === 1 ? 'workspace was' : 'workspaces were'} not read.`)
    if (warn.length) root.append(el('p', 'wk-note', warn.join(' ')))
    if (d.workers.length === 0) root.append(el('p', 'lane-empty', 'No agents are running.'))
    const list = el('div', 'wk-list')
    for (const w of d.workers) list.append(row(w, d.fetchedAt))
    root.append(list)
    if (had) {
      const target = [...root.querySelectorAll('button')].find((b) => b.dataset.act === had && !b.disabled)
      if (target && typeof target.focus === 'function') target.focus()
    }
  }

  return { node: root, load, hasData: () => state.phase === 'ok' }
}
