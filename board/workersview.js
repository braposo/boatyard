// The Workers view (Calm Ledger): a stats card, the running agents, and the finished ones. A terminal's output is read
// only when you press Show output. Focus, Open workspace and Keep open act on a click; Stop and Close ask you to confirm
// inside the row first. Nothing is sent to a terminal, and nothing is kept: the output lives in this view's memory.
import { isGithubPrUrl } from './normalize.mjs'
import { friendlyModel } from './names.js'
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

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`
const URGENT = new Set(['blocked', 'waiting'])

/**
 * One long-lived controller, so open output and focus survive a refresh. `request` is the plugin
 * bridge; `openExternal` opens a pull request link on a click; `onChange` lets the header show the
 * summary line after each read.
 */
export function createWorkersView({ request, openExternal, onChange, timeoutMs = 30000 }) {
  const root = el('div', 'workers-wrap')
  let state = { phase: 'idle' } // idle | loading | ok | error
  const open = new Map() // row key -> { phase: loading | ok | error, lines?, message?, at? }
  let notes = new Map() // row key -> a short status line after Focus or a link
  const confirms = new Map() // row key -> { action: stop | close, phase: planning | ready | applying | error, token?, summary?, message? }
  const busy = new Set() // row keys with a Keep open on its way
  let flash = null // { ok, text }: the answer to the last Stop or Close, kept above the lists
  let seq = 0

  const call = (name, input) =>
    new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('timeout')), timeoutMs)
      Promise.resolve()
        .then(() => request(name, input))
        .then((v) => (clearTimeout(t), resolve(v)), (e) => (clearTimeout(t), reject(e)))
    })

  const rowsOf = (d) => [...d.running, ...d.finished]
  const summary = () => {
    if (state.phase !== 'ok') return null
    const d = state.data
    return `Updated ${clock(d.fetchedAt)} · ${d.running.length} running · ${d.stats.finished.total + d.stats.failed.count} finished`
  }

  async function load() {
    const mine = (seq += 1)
    if (state.phase !== 'ok') state = { phase: 'loading' }
    draw()
    try {
      const a = await call('workers.read')
      if (mine !== seq) return
      state = a && a.ok === true && Array.isArray(a.running) && Array.isArray(a.finished) && a.stats ? { phase: 'ok', data: a } : { phase: 'error', message: (a && a.message) || 'The running agents could not be read.' }
    } catch {
      if (mine !== seq) return
      state = { phase: 'error', message: 'The running agents could not be read.' }
    }
    if (state.phase === 'ok') {
      const keys = new Set(rowsOf(state.data).map((w) => w.key))
      for (const k of [...open.keys()]) if (!keys.has(k)) open.delete(k)
      for (const k of [...notes.keys()]) if (!keys.has(k)) notes.delete(k)
      // A confirm box goes when its row no longer offers that action.
      for (const [k, c] of [...confirms]) if (c.phase !== 'applying' && !rowsOf(state.data).some((w) => w.key === k && (c.action === 'stop' ? w.canStop : w.canClose))) confirms.delete(k)
    }
    draw()
    if (onChange) onChange()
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

  async function openWorkspace(w) {
    notes.delete(w.key)
    let message = ''
    try {
      const a = await call('workers.openWorkspace', { key: w.key })
      if (!a || a.ok !== true) message = (a && a.message) || 'Orca could not show that workspace.'
    } catch {
      message = 'Orca could not show that workspace.'
    }
    if (message) notes.set(w.key, message)
    draw(`ws:${w.key}`)
  }

  async function keepOpen(w) {
    if (busy.has(w.key)) return
    busy.add(w.key)
    notes.set(w.key, 'Keeping it open…')
    draw()
    let message = 'Orca did not keep that worker open.'
    let ok = false
    try {
      const a = await call('workers.keepOpen', { key: w.key })
      ok = Boolean(a && a.ok === true)
      message = (a && a.message) || message
    } catch {}
    busy.delete(w.key)
    if (ok) {
      notes.delete(w.key)
      await load()
    } else {
      notes.set(w.key, message)
      draw(`keep:${w.key}`)
    }
  }

  async function plan(w, action) {
    const box = { action, phase: 'planning' }
    confirms.set(w.key, box)
    flash = null
    draw()
    let a = null
    try {
      a = await call('workers.plan', { key: w.key, action })
    } catch {}
    if (confirms.get(w.key) !== box) return
    if (a && a.ok === true && typeof a.token === 'string') Object.assign(box, { phase: 'ready', token: a.token, summary: a.summary })
    else Object.assign(box, { phase: 'error', message: (a && a.message) || 'That could not be prepared.' })
    draw(`cancel:${w.key}`)
  }

  function cancel(w) {
    const box = confirms.get(w.key)
    confirms.delete(w.key)
    draw(box ? `${box.action}:${w.key}` : null)
  }

  async function confirm(w) {
    const box = confirms.get(w.key)
    if (!box || box.phase !== 'ready') return
    box.phase = 'applying'
    draw()
    let a = null
    try {
      a = await call('action.apply', { token: box.token })
    } catch {}
    confirms.delete(w.key)
    flash = { ok: Boolean(a && a.ok === true), text: (a && a.message) || 'Orca did not answer. Check the list again.' }
    await load()
  }

  function confirmBox(w, box) {
    const wrap = el('div', 'confirm wk-confirm')
    wrap.setAttribute('role', 'group')
    wrap.setAttribute('aria-label', `${box.action === 'stop' ? 'Stop' : 'Close'} ${w.name}`)
    const text = box.phase === 'planning' ? 'Preparing…' : box.phase === 'error' ? box.message : box.summary
    const p = el('p', `confirm-line${box.phase === 'error' ? ' wk-error' : ''}`, text)
    p.setAttribute('role', 'status')
    const actions = el('div', 'actions')
    if (box.phase === 'ready' || box.phase === 'applying') {
      const yes = button(box.phase === 'applying' ? 'Working…' : 'Confirm', 'btn btn-danger', `confirm:${w.key}`, () => confirm(w), `Confirm ${box.action === 'stop' ? 'stopping' : 'closing'} ${w.name}`)
      yes.disabled = box.phase === 'applying'
      actions.append(yes)
    }
    if (box.phase !== 'applying') actions.append(button('Cancel', 'btn', `cancel:${w.key}`, () => cancel(w), `Cancel, keep ${w.name}`))
    wrap.append(p, actions)
    return wrap
  }

  function button(label, cls, act, onClick, aria) {
    const b = el('button', cls, label)
    b.type = 'button'
    if (act) b.dataset.act = act
    if (aria) b.setAttribute('aria-label', aria)
    b.addEventListener('click', onClick)
    return b
  }

  function prChip(w) {
    const key = w.key || `pr:${w.pr.url}`
    const b = button(`PR #${w.pr.number} ↗`, 'chip', `pr:${key}`, () => {
      if (!isGithubPrUrl(w.pr.url)) return
      Promise.resolve()
        .then(() => (openExternal ? openExternal(w.pr.url) : Promise.reject(new Error('unavailable'))))
        .then((r) => r && r.opened === false && (notes.set(key, 'The link was not opened.'), draw()), () => (notes.set(key, 'The link could not be opened.'), draw()))
    }, `Open pull request ${w.pr.number} on GitHub`)
    return b
  }

  function statePill(w, now) {
    if (w.terminalOpen === undefined) {
      if (!URGENT.has(w.state)) return null
      return el('span', `wk-pill wk-pill-${w.state}`, `${w.stateLabel}${w.since && w.sinceKind !== 'started' ? ` · ${age(w.since, now)}` : ''}`)
    }
    if (w.outcome === 'failed') return el('span', 'wk-pill wk-pill-failed', 'Failed')
    if (w.outcome === 'stopped') return el('span', 'wk-pill wk-pill-stopped', 'Stopped')
    return el('span', 'wk-pill wk-pill-done', w.terminalOpen ? 'Done · terminal open' : 'Done')
  }

  function timeText(w, now) {
    if (!w.since) return null
    if (w.terminalOpen === undefined) {
      if (w.sinceKind === 'started') return `Started ${age(w.since, now)} ago`
      return URGENT.has(w.state) ? null : `${w.stateLabel} ${age(w.since, now)}`
    }
    return `${w.terminalOpen || w.sinceKind === 'settled' ? 'Finished' : 'Started'} ${age(w.since, now)} ago`
  }

  function row(w, now, finished) {
    const urgent = !finished && URGENT.has(w.state)
    const card = el('article', `wk${urgent ? ' wk-urgent' : ''}`)
    const stateText = finished ? (w.outcome === 'failed' ? 'Failed' : w.outcome === 'stopped' ? 'Stopped' : 'Done') : w.stateLabel
    card.setAttribute('aria-label', `${w.name}, ${stateText}${w.workspace ? `, ${w.workspace}` : ''}`)
    const main = el('div', 'wk-main')
    const head = el('div', 'wk-head')
    const dotState = finished ? (w.outcome === 'completed' ? 'done' : w.outcome) : w.state
    const dot = el('span', `state-dot state-${dotState}`)
    dot.setAttribute('aria-hidden', 'true')
    head.append(dot, el('span', 'wk-name', w.name))
    const pill = statePill(w, now)
    if (pill) head.append(pill)
    if (w.keptOpen) head.append(el('span', 'wk-pill wk-pill-kept', 'Kept open'))
    if (w.bot) head.append(botTag(w.bot))
    const meta = el('p', 'meta-line wk-meta')
    const parts = [w.agent || w.model ? friendlyModel(w.agent, w.model) : '', w.workspace, timeText(w, now)].filter(Boolean)
    parts.forEach((p, i) => {
      if (i > 0) {
        const sep = el('span', 'wk-sep', '·')
        sep.setAttribute('aria-hidden', 'true')
        meta.append(sep)
      }
      meta.append(el('span', i === 1 && w.workspace ? 'wk-part wk-ws' : 'wk-part', p))
    })
    main.append(head, meta)
    card.append(main)

    const actions = el('div', 'wk-actions')
    if (w.pr) actions.append(prChip(w))
    const o = w.key ? open.get(w.key) : null
    const box = w.key ? confirms.get(w.key) : null
    if (w.key) {
      if (w.canOpenWorkspace) actions.append(button('Workspace', 'btn', `ws:${w.key}`, () => openWorkspace(w), `Open the workspace of ${w.name}`))
      if (w.canRead) {
        if (o) actions.append(button('Hide output', 'btn', `hide:${w.key}`, () => (open.delete(w.key), draw(`out:${w.key}`)), `Hide output of ${w.name}`))
        else actions.append(button('Output', 'btn', `out:${w.key}`, () => showOutput(w), `Show output of ${w.name}`))
      }
      if (w.canFocus) actions.append(button('Go to terminal', urgent ? 'btn btn-primary' : 'btn', `focus:${w.key}`, () => focus(w), `Go to the terminal of ${w.name}`))
      if (w.canKeepOpen) {
        const keep = button('Keep open', 'btn', `keep:${w.key}`, () => keepOpen(w), `Keep ${w.name} open`)
        keep.disabled = busy.has(w.key)
        actions.append(keep)
      }
      for (const [action, can, label] of [['stop', w.canStop, 'Stop'], ['close', w.canClose, 'Close']]) {
        if (!can) continue
        const b = button(label, 'btn btn-quiet', `${action}:${w.key}`, () => plan(w, action), `${label} ${action === 'close' ? 'the terminal of ' : ''}${w.name}`)
        b.disabled = Boolean(box)
        actions.append(b)
      }
    }
    if (finished && !w.terminalOpen) actions.append(el('span', 'wk-closed', 'Terminal closed'))
    else if (!finished && !w.canRead && !w.canFocus && !w.canStop && !w.canOpenWorkspace) actions.append(el('span', 'wk-closed', 'Orca gave no terminal for this agent.'))
    if (actions.children.length) card.append(actions)
    if (box) card.append(confirmBox(w, box))

    const n = w.key ? notes.get(w.key) : null
    if (n) {
      const p = el('p', 'wk-note', n)
      p.setAttribute('role', 'status')
      card.append(p)
    }
    if (o && o.phase === 'loading') card.append(el('p', 'wk-note', 'Reading…'))
    if (o && o.phase === 'ok') {
      const box = el('div', 'wk-out')
      const oh = el('div', 'wk-out-bar')
      oh.append(el('p', 'wk-out-head', `Last ${plural(o.lines.length, 'line', 'lines')} · read ${clock(o.at)} · stays on this computer`), button('Refresh output', 'btn btn-quiet', `out:${w.key}`, () => showOutput(w), `Refresh output of ${w.name}`))
      const pre = el('pre', 'wk-pre', o.lines.length ? o.lines.join('\n') : '(no output)')
      pre.tabIndex = 0
      pre.setAttribute('aria-label', `Output of ${w.name}`)
      box.append(oh, pre)
      card.append(box)
    } else if (o && o.phase === 'error') {
      card.append(el('p', 'wk-note wk-error', o.message), button('Refresh output', 'btn btn-quiet', `out:${w.key}`, () => showOutput(w), `Try the output of ${w.name} again`))
    }
    return card
  }

  function tile(label, value, sub, cls) {
    const t = el('div', `wk-tile${cls ? ` ${cls}` : ''}`)
    t.append(el('dt', 'wk-tile-label', label), el('dd', 'wk-tile-value', String(value)), el('dd', 'wk-tile-sub', sub))
    return t
  }

  function statsCard(st, d) {
    const card = el('section', 'wk-stats')
    card.setAttribute('aria-label', 'Worker stats')
    const tiles = el('dl', 'wk-tiles')
    // Three tiles that add up to the two lists below. "Blocked" is not the Board's "Needs you".
    const running = d.running.length
    tiles.append(
      tile('Blocked', st.attention.total, st.attention.total ? `${st.attention.blocked} blocked · ${st.attention.waiting} waiting` : 'none held up', st.attention.total > 0 ? 'wk-tile-alert' : ''),
      tile('Running', running, running ? `${st.working.count} working · ${st.working.terminals} with a terminal` : 'no agents running'),
      tile('Finished', st.finished.total + st.failed.count, `${st.finished.open} still open · ${st.failed.count} failed`)
    )
    card.append(tiles)
    const bd = el('p', 'wk-breakdown')
    const group = (label, items) => {
      if (!items.length) return
      const g = el('span', 'wk-group')
      g.append(el('span', 'wk-group-label', label))
      items.forEach((t, i) => {
        if (i > 0) {
          const sep = el('span', 'wk-sep', '·')
          sep.setAttribute('aria-hidden', 'true')
          g.append(sep)
        }
        g.append(el('span', 'wk-group-item', t))
      })
      bd.append(g)
    }
    group('Agents', st.agents.map(([n, c]) => `${n} ${c}`))
    group('Models', [...st.models.map(([n, c]) => `${friendlyModel(null, n)}: ${c}`), ...(st.models.length && st.modelsUnreported ? [`${st.modelsUnreported} not reported`] : [])])
    group('Scope', [plural(st.workspaces, 'workspace', 'workspaces'), plural(st.prs, 'PR', 'PRs')])
    if (bd.children.length) card.append(bd)
    return card
  }

  function ledger(id, title, note, count, rows, empty, cls) {
    const sec = el('section', `ledger ${cls}`)
    sec.setAttribute('aria-labelledby', id)
    const head = el('div', 'ledger-head')
    const h = el('h2', 'ledger-title', title)
    h.id = id
    head.append(h, el('span', 'count', String(count)), el('p', 'ledger-note', note))
    sec.append(head)
    if (rows.length === 0) sec.append(el('p', 'lane-empty ledger-empty', empty))
    else {
      const list = el('div', 'wk-list')
      for (const r of rows) list.append(r)
      sec.append(list)
    }
    return sec
  }

  /** Redraws, and puts focus back on the control that had it (named by data-act). */
  function draw(refocus) {
    const had = refocus ?? (typeof document !== 'undefined' && document.activeElement && root.contains(document.activeElement) ? document.activeElement.dataset.act : null)
    root.replaceChildren()
    if (state.phase === 'loading' || state.phase === 'idle') {
      root.append(el('p', 'info', 'Reading the running agents…'))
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
    root.append(statsCard(d.stats, d))
    const warn = []
    if (d.truncated) warn.push('More agents or workspaces exist than are listed.')
    if (d.skipped > 0) warn.push(`${plural(d.skipped, 'workspace was', 'workspaces were')} not read.`)
    if (d.ledger && !d.ledger.bots) warn.push('Some bot work could not be read.')
    if (d.ledger && !d.ledger.supervised) warn.push('Supervised workers could not be read.')
    if (d.finishedHidden > 0) warn.push(`${d.finishedHidden} older finished workers are not shown.`)
    if (warn.length) {
      const p = el('p', 'wk-note', warn.join(' '))
      p.setAttribute('role', 'status')
      root.append(p)
    }
    if (flash) {
      const p = el('p', `wk-note wk-flash${flash.ok ? '' : ' wk-error'}`, flash.text)
      p.setAttribute('role', 'status')
      root.append(p)
    }
    root.append(
      ledger('wk-running-head', 'Running workers', 'Output loads only on click and stays local.', d.running.length, d.running.map((w) => row(w, d.fetchedAt, false)), 'No agents are running.', 'ledger-running'),
      ledger('wk-finished-head', 'Finished workers', 'Open done terminals and recent bot work.', d.finished.length, d.finished.map((w) => row(w, d.fetchedAt, true)), 'Nothing has finished recently.', 'ledger-done')
    )
    if (had) {
      const target = [...root.querySelectorAll('button')].find((b) => b.dataset.act === had && !b.disabled)
      if (target && typeof target.focus === 'function') target.focus()
    }
  }

  return { node: root, load, summary, hasData: () => state.phase === 'ok' }
}
