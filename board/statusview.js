// The Status page: the chats and workers running now (grouped by bot, project or provider) and
// the finished workers. It also draws the Usage page's Weekly limits, from the same read. A terminal's output is read only when you press
// Output. A running row, Open chat, Go to terminal, Workspace and Keep open act on a click; Stop and
// Close ask you to confirm inside the row first. Nothing is sent to a terminal, and nothing is kept: the output
// lives in this view's memory.
import { GROUPS, NO_BOT, NO_PROJECT, NO_PROVIDER, keyOfRow } from './statusgroups.mjs'
import { isGithubPrUrl } from './normalize.mjs'
import { friendlyModel, providerName } from './names.js'
import { face } from './face.js'
import { icon, statusIcon } from './icons.js'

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
  if (h < 24) return mins % 60 ? `${h}h ${mins % 60}m` : `${h}h`
  return h % 24 ? `${Math.floor(h / 24)}d ${h % 24}h` : `${Math.floor(h / 24)}d`
}

/** Names a row's card or line, so focus can be moved to it. */
const rowAct = (w) => `row:${w.key ?? w.name}`
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`
const FAILED_MS = 24 * 60 * 60 * 1000
export { GROUPS }

/** Providers used up or on course to be, from the same numbers the usage cards show. */
export function usageProblems(usage, trend, now, until) {
  const out = []
  for (const u of usage ?? []) {
    const t = Array.isArray(trend) ? trend.find((x) => x && x.provider === u.provider) : null
    for (const [key, label] of [['session', 'Session'], ['weekly', 'Week']]) {
      const w = u[key]
      if (!w) continue
      const name = providerName(u.provider)
      if (Math.round(w.usedPercent) >= 100) out.push({ key: `u:${u.provider}:${key}`, tone: 'bad', title: name, text: `${label} used up${w.resetsAt ? `, back ${until(w.resetsAt, now)}` : ''}` })
      else if (t?.[key]?.verdict === 'runs-out' && t[key].runsOutAt > now) out.push({ key: `u:${u.provider}:${key}`, tone: 'warn', title: name, text: `${label} runs out ${until(t[key].runsOutAt, now)}, before reset` })
    }
  }
  return out
}

/** The columns for one grouping: each running chat and worker once. A group with something running
 *  or an idle chat gets a column; its idle chats are counted in it, with how many Close all may ask about. */
export function groupRows({ chats, running, idle, mode }) {
  const groups = new Map()
  const at = (label) => {
    let g = groups.get(label)
    if (!g) groups.set(label, (g = { label, rows: [], idle: 0, closable: 0 }))
    return g
  }
  for (const c of chats) at(keyOfRow(c, mode)).rows.push({ ...c, kind: 'chat' })
  for (const w of running) at(keyOfRow(w, mode)).rows.push({ ...w, kind: 'worker' })
  for (const t of idle ?? []) {
    const g = at(keyOfRow({ bot: t.bot, project: t.project, agent: t.provider }, mode))
    g.idle += t.count
    g.closable += t.closable ?? 0
  }
  const last = (g) => (g.label === NO_BOT || g.label === NO_PROJECT || g.label === NO_PROVIDER ? 1 : 0)
  return [...groups.values()].filter((g) => g.rows.length || g.idle).sort((a, b) => last(a) - last(b) || b.rows.length - a.rows.length || a.label.localeCompare(b.label))
}

/**
 * One long-lived controller, so open output, the grouping and focus survive a refresh. `request` is
 * the plugin bridge; `openExternal` opens a pull request link on a click; `onChange` lets the header
 * and the tab show what was read.
 */
export function createStatusView({ request, openExternal, onChange, timeoutMs = 30000, now = Date.now }) {
  const root = el('div', 'status')
  const limits = el('div', 'st-limits') // placed on the Usage page
  let state = { phase: 'idle' } // idle | loading | ok | error
  let extras = { problems: [] } // the providers' problems
  let group = 'bot'
  let finishedOpen = false
  let outputs = new Set() // row keys whose output to read again after a restore
  const more = new Set() // row keys whose More panel is open
  const open = new Map() // row key -> { phase: loading | ok | error, lines?, message?, at? }
  let notes = new Map() // row key -> a short status line after an action
  const confirms = new Map() // row key -> { action: stop | close, phase: planning | ready | applying | error, token?, summary?, message? }
  const busy = new Set() // row keys with a Keep open on its way
  let ask = null // { id, phase: planning | ready | applying | error, token?, summary?, message? }: one paused-provider choice
  let flash = null // { ok, text }: the answer to the last Stop or Close
  let limitsFlash = null // the same for the last weekly limits choice
  let all = null // the Close all confirm: { phase: planning | ready | applying | error, group, token?, summary?, message? }; `group` is one column's { mode, label }
  let seq = 0

  const call = (name, input) =>
    new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('timeout')), timeoutMs)
      Promise.resolve()
        .then(() => request(name, input))
        .then((v) => (clearTimeout(t), resolve(v)), (e) => (clearTimeout(t), reject(e)))
    })

  const rowsOf = (d) => [...d.chats, ...d.running, ...d.finished]
  const changed = () => onChange && onChange()

  /** The rows that need a person, worst first within the order: waiting, failed, quiet. */
  function problems() {
    const list = []
    if (state.phase === 'ok') {
      const d = state.data
      const t = now()
      const live = [...d.chats.map((c) => ({ ...c, kind: 'chat', name: c.title })), ...d.running.map((w) => ({ ...w, kind: 'worker' }))]
      for (const r of live) {
        const who = r.kind === 'chat' ? 'Chat' : 'Worker'
        if (r.state === 'waiting') list.push({ key: r.key, tone: 'warn', title: r.name, text: `${who} waiting for you${r.since ? `, ${age(r.since, t)}` : ''}`, row: r })
      }
      for (const w of d.finished) {
        if (w.outcome === 'failed' && w.sinceKind === 'settled' && w.since && t - w.since < FAILED_MS) list.push({ key: w.key, tone: 'bad', title: w.name, text: `Worker failed ${age(w.since, t)} ago`, row: { ...w, kind: 'finished' } })
      }
      for (const r of live) {
        const who = r.kind === 'chat' ? 'Chat' : 'Worker'
        if (r.state !== 'waiting' && r.quietSince) list.push({ key: r.key, tone: 'warn', hollow: true, title: r.name, text: `${who} with no activity for ${age(r.quietSince, t)}`, row: r })
      }
    }
    return list
  }

  /** The Usage page's count: providers used up or running out, and weekly limits still to decide. */
  const usageCount = () => extras.problems.length + ((state.phase === 'ok' && state.data.paused) || []).filter((p) => p.past && !p.choice).length

  const headline = () => {
    if (state.phase !== 'ok') return null
    const d = state.data
    return `Updated ${clock(d.fetchedAt)}, ${d.chats.length + d.running.length} running, ${problems().length} need attention`
  }

  async function load() {
    const mine = (seq += 1)
    if (state.phase !== 'ok') state = { phase: 'loading' }
    draw()
    let next
    try {
      const a = await call('workers.read')
      next = a && a.ok === true && Array.isArray(a.running) && Array.isArray(a.finished) && Array.isArray(a.chats) ? { phase: 'ok', data: a } : { phase: 'error', message: (a && a.message) || 'The running agents could not be read.' }
    } catch {
      next = { phase: 'error', message: 'The running agents could not be read.' }
    }
    if (mine !== seq) return
    state = next
    if (state.phase === 'ok') {
      const rows = rowsOf(state.data)
      const again = rows.filter((w) => outputs.has(w.key))
      outputs = new Set()
      queueMicrotask(() => again.forEach((w) => void showOutput(w)))
      const keys = new Set(rows.map((w) => w.key))
      for (const k of [...open.keys()]) if (!keys.has(k)) open.delete(k)
      for (const k of [...notes.keys()]) if (!keys.has(k)) notes.delete(k)
      for (const k of [...more]) if (!keys.has(k)) more.delete(k)
      // A confirm box goes when its row no longer offers that action.
      for (const [k, c] of [...confirms]) if (c.phase !== 'applying' && !rows.some((w) => w.key === k && (c.action === 'stop' ? w.canStop : w.canClose))) confirms.delete(k)
    }
    draw()
    changed()
  }

  /** An action with no result to show but a refusal. `progress` is said while it runs. */
  async function act(row, name, refusal, act, progress) {
    if (progress) notes.set(row.key, progress)
    else notes.delete(row.key)
    draw(act)
    let message = ''
    try {
      const a = await call(name, { key: row.key })
      if (!a || a.ok !== true) message = (a && a.message) || refusal
    } catch {
      message = refusal
    }
    if (message) notes.set(row.key, message)
    else notes.delete(row.key)
    draw(act)
  }
  const focus = (w) => act(w, 'workers.focus', 'Orca could not move to that terminal.', `focus:${w.key}`, 'Moving to the terminal…')
  const openWorkspace = (w) => act(w, 'workers.openWorkspace', 'Orca could not show that workspace.', `ws:${w.key}`)
  const openChat = (c) => act(c, 'workers.openChat', 'Orca could not open that chat.', `chat:${c.key}`)

  async function showOutput(w) {
    open.set(w.key, { phase: 'loading' })
    draw(`out:${w.key}`)
    try {
      const a = await call('workers.output', { key: w.key })
      if (!open.has(w.key)) return
      open.set(w.key, a && a.ok === true && Array.isArray(a.lines) ? { phase: 'ok', lines: a.lines, at: now() } : { phase: 'error', message: (a && a.message) || 'The output could not be read.' })
    } catch {
      if (!open.has(w.key)) return
      open.set(w.key, { phase: 'error', message: 'The output could not be read.' })
    }
    draw(`out:${w.key}`)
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

  /** The control that opens a column's Close all confirm. */
  const closeAct = (of) => `close-group:${of.label}`

  async function planAll(of) {
    const box = { phase: 'planning', group: of }
    all = box
    flash = null
    draw()
    let a = null
    try {
      a = await call('workers.plan', { action: 'closeIdle', group: of })
    } catch {}
    if (all !== box) return
    if (a && a.ok === true && typeof a.token === 'string') Object.assign(box, { phase: 'ready', token: a.token, summary: a.summary })
    else Object.assign(box, { phase: 'error', message: (a && a.message) || 'That could not be prepared.' })
    draw('cancel-all')
  }

  async function confirmAll() {
    const box = all
    if (!box || box.phase !== 'ready') return
    box.phase = 'applying'
    draw()
    let a = null
    try {
      // Closing many chats takes longer than one read, so there is no time limit here.
      a = await request('action.apply', { token: box.token })
    } catch {}
    all = null
    flash = { ok: Boolean(a && a.ok === true), text: (a && a.message) || 'Orca did not answer. Check the list again.' }
    await load()
  }

  function confirmAllBox() {
    const wrap = el('div', 'confirm st-confirm')
    wrap.setAttribute('role', 'group')
    wrap.setAttribute('aria-label', `Close idle chats in ${all.group.label}`)
    const p = el('p', `confirm-line${all.phase === 'error' ? ' st-error' : ''}`, all.phase === 'planning' ? 'Preparing…' : all.phase === 'error' ? all.message : all.summary)
    p.setAttribute('role', 'status')
    const actions = el('div', 'st-buttons')
    if (all.phase === 'ready' || all.phase === 'applying') {
      const yes = button(all.phase === 'applying' ? 'Working…' : 'Close chats', 'btn btn-danger', 'confirm-all', confirmAll, 'Confirm closing the idle chats')
      yes.disabled = all.phase === 'applying'
      actions.append(yes)
    }
    const cancelAll = () => {
      const back = closeAct(all.group)
      all = null
      draw(back)
    }
    if (all.phase !== 'applying') actions.append(button('Cancel', 'btn', 'cancel-all', cancelAll, 'Cancel, keep the idle chats'))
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

  const note = (text, cls = '') => {
    const p = el('p', `st-note${cls}`, text)
    p.setAttribute('role', 'status')
    return p
  }

  function confirmBox(w, box) {
    const wrap = el('div', 'confirm st-confirm')
    wrap.setAttribute('role', 'group')
    wrap.setAttribute('aria-label', `${box.action === 'stop' ? 'Stop' : 'Close'} ${w.name}`)
    const text = box.phase === 'planning' ? 'Preparing…' : box.phase === 'error' ? box.message : box.summary
    const p = el('p', `confirm-line${box.phase === 'error' ? ' st-error' : ''}`, text)
    p.setAttribute('role', 'status')
    const actions = el('div', 'st-buttons')
    if (box.phase === 'ready' || box.phase === 'applying') {
      const word = box.action === 'stop' ? 'Stop worker' : 'Close terminal'
      const yes = button(box.phase === 'applying' ? 'Working…' : word, 'btn btn-danger', `confirm:${w.key}`, () => confirm(w), `Confirm ${box.action === 'stop' ? 'stopping' : 'closing'} ${w.name}`)
      yes.disabled = box.phase === 'applying'
      actions.append(yes)
    }
    if (box.phase !== 'applying') actions.append(button(box.action === 'stop' ? 'Keep running' : 'Cancel', 'btn', `cancel:${w.key}`, () => cancel(w), `Cancel, keep ${w.name}`))
    wrap.append(p, actions)
    return wrap
  }

  function prChip(w, cls = 'chip') {
    const key = w.key || `pr:${w.pr.url}`
    return button(`PR #${w.pr.number} ↗`, cls, `pr:${key}`, () => {
      if (!isGithubPrUrl(w.pr.url)) return
      Promise.resolve()
        .then(() => (openExternal ? openExternal(w.pr.url) : Promise.reject(new Error('unavailable'))))
        .then((r) => r && r.opened === false && (notes.set(key, 'The link was not opened.'), draw()), () => (notes.set(key, 'The link could not be opened.'), draw()))
    }, `Open pull request ${w.pr.number} on GitHub`)
  }

  /** Stop or Close, held while its confirm box is up. */
  function danger(w, action) {
    const label = action === 'stop' ? 'Stop' : 'Close'
    const b = button(label, 'btn', `${action}:${w.key}`, () => plan(w, action), `${label} ${action === 'close' ? 'the terminal of ' : ''}${w.name}`)
    b.disabled = Boolean(confirms.get(w.key))
    return b
  }

  const keepButton = (w) => {
    const b = button('Keep open', 'btn', `keep:${w.key}`, () => keepOpen(w), `Keep ${w.name} open`)
    b.disabled = busy.has(w.key)
    return b
  }

  /** Output and Go to terminal, which every row keeps under More. */
  function paneButtons(w) {
    const out = []
    if (w.canRead) {
      if (open.has(w.key)) out.push(button('Hide output', 'btn', `hide:${w.key}`, () => (open.delete(w.key), draw(`out:${w.key}`)), `Hide output of ${w.name}`))
      else out.push(button('Output', 'btn', `out:${w.key}`, () => showOutput(w), `Show output of ${w.name}`))
    }
    if (w.canFocus) out.push(button('Go to terminal', 'btn', `focus:${w.key}`, () => focus(w), `Go to the terminal of ${w.name}`))
    return out
  }

  /** Everything a finished row can do besides its own button. */
  function extraButtons(w) {
    if (!w.key) return []
    const out = paneButtons(w)
    // Workspace sits between Output and Go to terminal.
    if (w.canOpenWorkspace) out.splice(w.canRead ? 1 : 0, 0, button('Workspace', 'btn', `ws:${w.key}`, () => openWorkspace(w), `Open the workspace of ${w.name}`))
    if (w.canKeepOpen) out.push(keepButton(w))
    if (w.pr) out.push(prChip(w))
    return out
  }

  const moreButton = (w) => {
    const on = more.has(w.key)
    const b = button(on ? 'Less' : 'More', 'btn', `more:${w.key}`, () => (on ? more.delete(w.key) : more.add(w.key), draw(`more:${w.key}`)), `${on ? 'Less' : 'More'} for ${w.name}`)
    b.setAttribute('aria-expanded', String(on))
    return b
  }

  /** The output, the note and the confirm box of one row, under it. */
  function under(card, w) {
    const box = w.key ? confirms.get(w.key) : null
    if (box) card.append(confirmBox(w, box))
    const n = w.key ? notes.get(w.key) : null
    if (n) card.append(note(n))
    const o = w.key ? open.get(w.key) : null
    if (o && o.phase === 'loading') card.append(el('p', 'st-note', 'Reading…'))
    if (o && o.phase === 'ok') {
      const out = el('div', 'st-out')
      const bar = el('div', 'st-out-bar')
      bar.append(el('p', 'st-note', `Last ${plural(o.lines.length, 'line', 'lines')}, read ${clock(o.at)}. Stays on this computer.`), button('Refresh output', 'btn', `out:${w.key}`, () => showOutput(w), `Refresh output of ${w.name}`))
      const pre = el('pre', 'st-pre', o.lines.length ? o.lines.join('\n') : '(no output)')
      pre.tabIndex = 0
      pre.setAttribute('aria-label', `Output of ${w.name}`)
      out.append(bar, pre)
      card.append(out)
    } else if (o && o.phase === 'error') {
      card.append(note(o.message, ' st-error'), button('Refresh output', 'btn', `out:${w.key}`, () => showOutput(w), `Try the output of ${w.name} again`))
    }
  }

  // Each tone is its own shape; the words beside it say the same. A chat's mark is a speech bubble and
  // a worker's a circle, so a chat and a worker in the same state still read apart: solid is working,
  // an outline is waiting, and an outline with a mark is no activity.
  const TONE_ICON = { run: 'working', warn: 'waiting', bad: 'failed', ok: 'done', off: 'stopped' }
  const dot = (tone, hollow, chat = false) => {
    if (!chat) return statusIcon(hollow ? 'needs_you' : TONE_ICON[tone], 14)
    if (tone === 'run' && !hollow) return icon('chatrun', 14, 'st-chat')
    return hollow ? icon('chatquiet', 14, 'st-needs') : icon('chat', 14, 'st-wait')
  }

  /** What the column does not already say, one pill each: "Worker", "Ferry", "Claude Sonnet 5.6". */
  function facts(row) {
    const out = [row.kind === 'chat' ? 'Chat' : row.terminal ? 'Terminal' : 'Worker']
    if (group !== 'bot') out.push(row.bot ?? NO_BOT)
    if (group !== 'project') out.push(row.project ?? NO_PROJECT)
    if (row.model) {
      const name = friendlyModel(row.agent, row.model)
      // The column already names the provider.
      const own = `${providerName(row.agent)} `
      out.push(group === 'provider' && name.startsWith(own) ? name.slice(own.length) : name)
    } else if (group !== 'provider' && row.agent) out.push(providerName(row.agent))
    return out
  }

  function stateLine(row, t) {
    if (row.state === 'waiting') return { text: `Waiting for you${row.since ? ` ${age(row.since, t)}` : ''}`, warn: true }
    if (row.quietSince) return { text: `No activity for ${age(row.quietSince, t)}`, warn: true }
    if (!row.since) return { text: 'Working' }
    return { text: row.sinceKind === 'started' ? `Started ${age(row.since, t)} ago` : `Working ${age(row.since, t)}` }
  }

  /** A running chat or worker. Its title is a button stretched over the row, which goes to the
   *  workspace (a bot's chat opens instead); the other buttons sit above it. */
  function card(row, t) {
    const w = row.kind === 'chat' ? { ...row, name: row.title } : row
    const c = el('article', `st-card${w.state === 'waiting' ? ' st-urgent' : ''}`)
    const line = stateLine(w, t)
    c.setAttribute('aria-label', `${w.name}, ${line.text}`)
    c.tabIndex = -1
    c.dataset.act = rowAct(w)
    const main = el('div', 'st-main')
    const text = el('div', 'st-text')
    const name = el('p', 'st-name')
    const chat = w.kind === 'chat' && w.canOpenChat
    let title
    if (chat) title = button(w.name, 'st-title st-go', `go:${w.key}`, () => openChat(w), `Open the chat ${w.name}`)
    else if (w.key && w.canOpenWorkspace) title = button(w.name, 'st-title st-go', `ws:${w.key}`, () => openWorkspace(w), `Open the workspace of ${w.name}`)
    else title = el('span', 'st-title', w.name)
    // The mark names the row's kind and activity. Its title is the hover label and, with no other name,
    // the screen reader name, so the text is not read twice. A click on the mark opens the row, as the title does.
    const activity = w.state === 'waiting' ? 'waiting for you' : w.quietSince ? 'no activity' : 'working'
    const kind = w.kind === 'chat' ? 'Chat' : 'Worker'
    const mark = el('span', 'st-mark')
    mark.setAttribute('role', 'img')
    mark.title = `${kind}, ${activity}`
    mark.addEventListener('click', () => title.click?.())
    mark.append(dot(w.state === 'waiting' || w.quietSince ? 'warn' : 'run', Boolean(w.quietSince && w.state !== 'waiting'), w.kind === 'chat'))
    name.append(mark, title)
    const pills = el('p', 'st-facts st-pills')
    pills.append(...facts(w).map((f) => el('span', 'st-pill', f)))
    text.append(name, pills, el('p', `st-state${line.warn ? ' st-warn' : ''}`, line.text))
    const side = el('div', 'st-side')
    const hidden = w.kind !== 'chat' && w.key ? paneButtons(w) : []
    if (chat) side.append(button('Open chat', 'btn', `chat:${w.key}`, () => openChat(w), `Open the chat ${w.name}`))
    else if (w.kind !== 'chat' && w.key) {
      if (w.canStop) side.append(danger(w, 'stop'))
      if (w.canKeepOpen) side.append(keepButton(w))
      if (w.pr) side.append(prChip(w, 'btn'))
      if (hidden.length) side.append(moreButton(w))
    }
    main.append(text, side)
    c.append(main)
    if (hidden.length && more.has(w.key)) {
      const panel = el('div', 'st-buttons st-more')
      panel.append(...hidden)
      c.append(panel)
    }
    under(c, w)
    return c
  }

  function finishedRow(w, t) {
    const c = el('article', 'st-row')
    const outcome = w.outcome === 'failed' ? 'failed' : w.outcome === 'stopped' ? 'stopped' : 'finished'
    const when = w.since ? `${w.sinceKind === 'started' ? 'started' : outcome} ${age(w.since, t)} ago` : outcome
    const bits = [w.bot ?? NO_BOT, w.agent || w.model ? friendlyModel(w.agent, w.model) : null, when, w.terminalOpen ? 'terminal still open' : 'terminal closed', w.keptOpen ? 'kept open' : null]
    c.setAttribute('aria-label', `${w.name}, ${outcome}`)
    c.tabIndex = -1
    c.dataset.act = rowAct(w)
    const text = el('div', 'st-text')
    const name = el('p', 'st-name')
    name.append(dot(w.outcome === 'failed' ? 'bad' : w.outcome === 'stopped' ? 'off' : 'ok'), el('span', 'st-title', w.name))
    text.append(name, el('p', 'st-facts', bits.filter(Boolean).join(', ')))
    const side = el('div', 'st-side')
    const extras = extraButtons(w)
    if (w.key && w.canClose) side.append(danger(w, 'close', 'btn'))
    else if (w.canOpenWorkspace) side.append(extras.splice(extras.findIndex((b) => b.dataset.act === `ws:${w.key}`), 1)[0])
    if (extras.length) side.append(moreButton(w))
    c.append(text, side)
    if (w.key && more.has(w.key)) {
      const panel = el('div', 'st-buttons st-more')
      panel.append(...extras)
      c.append(panel)
    }
    under(c, w)
    return c
  }

  function runningSection(d, t) {
    const sec = el('section', 'st-running')
    sec.setAttribute('aria-labelledby', 'st-running-head')
    const head = el('div', 'st-bar')
    const h = el('h2', 'st-head', 'Running now')
    h.id = 'st-running-head'
    const count = el('p', 'st-count', `${plural(d.chats.length, 'chat', 'chats')}, ${plural(d.running.length, 'worker', 'workers')}`)
    const by = el('div', 'st-group')
    by.setAttribute('role', 'group')
    by.setAttribute('aria-label', 'Group by')
    const label = el('span', 'st-group-label', 'Group by')
    label.setAttribute('aria-hidden', 'true')
    const seg = el('div', 'seg')
    for (const [id, text] of GROUPS) {
      const b = button(text, 'seg-btn', `group:${id}`, () => {
        // A column's confirm does not carry over to other columns.
        if (all && all.phase !== 'applying') all = null
        group = id
        draw(`group:${id}`)
      })
      b.setAttribute('aria-pressed', String(group === id))
      seg.append(b)
    }
    by.append(label, seg)
    head.append(h, count, by)
    sec.append(head)
    const columns = groupRows({ chats: d.chats, running: d.running, idle: d.idle, mode: group })
    // A column's confirm sits in that column. Should the column be gone, it moves up here.
    const inColumn = all && all.group.mode === group && columns.some((g) => g.label === all.group.label)
    if (all && !inColumn) sec.append(confirmAllBox())

    const warn = []
    if (d.chatsKnown === false) warn.push('Some chats could not be read.')
    if (d.truncated) warn.push('More agents or workspaces exist than are listed.')
    if (d.skipped > 0) warn.push(`${plural(d.skipped, 'workspace was', 'workspaces were')} not read.`)
    if (d.ledger && !d.ledger.bots) warn.push('Some bot work could not be read.')
    if (d.ledger && !d.ledger.supervised) warn.push('Supervised workers could not be read.')
    if (warn.length) sec.append(note(warn.join(' ')))
    if (flash) sec.append(note(flash.text, flash.ok ? '' : ' st-error'))

    const grid = el('div', 'st-columns')
    for (const g of columns) {
      const col = el('section', 'st-column')
      col.setAttribute('aria-label', g.label)
      const ch = el('h3', 'st-column-head')
      if (group === 'bot' && g.label !== NO_BOT) {
        ch.append(face(g.label))
      }
      ch.append(el('span', 'st-column-name', g.label), el('span', 'count', String(g.rows.length)))
      col.append(ch)
      for (const r of g.rows) col.append(card(r, t))
      if (g.idle) {
        const line = el('div', 'st-idle')
        line.append(el('span', '', plural(g.idle, 'idle chat', 'idle chats')))
        if (g.closable) {
          const of = { mode: group, label: g.label }
          const some = g.closable < g.idle
          const b = button(some ? `Close all ${g.closable}` : 'Close all', 'btn st-close-group', closeAct(of), () => planAll(of), `Close all ${plural(g.closable, 'idle chat', 'idle chats')} in ${g.label}`)
          b.disabled = Boolean(all)
          line.append(b)
        }
        col.append(line)
      }
      if (inColumn && all.group.label === g.label) col.append(confirmAllBox())
      grid.append(col)
    }
    if (!d.chats.length && !d.running.length) sec.append(el('p', 'lane-empty', 'Nothing is running.'))
    if (columns.length) sec.append(grid)
    if (d.omittedRunning > 0) sec.append(el('p', 'st-quiet', d.omittedRunning === 1 ? '1 running worker with no known bot is not shown.' : `${d.omittedRunning} running workers with no known bot are not shown.`))
    if (d.omittedChats > 0) {
      const n = d.omittedChats
      const w = d.omittedChatsWaiting
      const waiting = !w ? '' : n === 1 ? ' It is waiting for you in Orca.' : ` ${w} ${w === 1 ? 'is' : 'are'} waiting for you in Orca.`
      sec.append(el('p', 'st-quiet', `${n === 1 ? '1 running chat with no known bot is' : `${n} running chats with no known bot are`} not shown.${waiting}`))
    }
    return sec
  }

  function finishedSection(d, t) {
    const sec = el('section', 'st-finished')
    const toggle = button('', 'st-toggle', 'finished', () => {
      finishedOpen = !finishedOpen
      draw('finished')
    })
    toggle.setAttribute('aria-expanded', String(finishedOpen))
    const chev = el('span', 'st-chev', finishedOpen ? '▾' : '▸')
    chev.setAttribute('aria-hidden', 'true')
    toggle.append(chev, el('span', null, 'Finished workers'), el('span', 'count', String(d.finished.length)))
    sec.append(toggle)
    if (finishedOpen) {
      if (!d.finished.length) sec.append(el('p', 'lane-empty st-foot', 'Nothing has finished recently.'))
      for (const w of d.finished) sec.append(finishedRow(w, t))
      if (d.finishedHidden > 0) sec.append(el('p', 'st-foot', `${d.finishedHidden} older finished workers are not shown.`))
    }
    // Said whether or not the list is open or has anything in it.
    if (d.omittedFinished > 0) sec.append(el('p', 'st-foot', d.omittedFinished === 1 ? '1 worker with no known bot is not shown.' : `${d.omittedFinished} workers with no known bot are not shown.`))
    return sec
  }

  // ---- Providers past the weekly line or turned off, and the open chats still on them ----
  async function choose(id, input) {
    const box = { id, phase: 'planning' }
    ask = box
    limitsFlash = null
    draw()
    let a = null
    try {
      a = await call('action.plan', input)
    } catch {}
    if (ask !== box) return
    if (a && a.ok === true && typeof a.token === 'string') Object.assign(box, { phase: 'ready', token: a.token, summary: a.summary })
    else Object.assign(box, { phase: 'error', message: (a && a.message) || 'That could not be prepared.' })
    draw('ask:no')
  }

  async function apply() {
    const box = ask
    if (!box || box.phase !== 'ready') return
    box.phase = 'applying'
    draw()
    let a = null
    try {
      a = await call('action.apply', { token: box.token })
    } catch {}
    ask = null
    limitsFlash = { ok: Boolean(a && a.ok === true), text: (a && a.message) || 'Orca did not answer. Check the list again.' }
    await load()
  }

  function askBox() {
    const wrap = el('div', 'confirm st-confirm')
    wrap.setAttribute('role', 'group')
    wrap.setAttribute('aria-label', 'Confirm')
    const lines = ask.phase === 'planning' ? ['Preparing…'] : ask.phase === 'error' ? [ask.message] : ask.summary
    for (const text of [].concat(lines)) wrap.append(el('p', `confirm-line${ask.phase === 'error' ? ' st-error' : ''}`, text))
    const actions = el('div', 'st-buttons')
    if (ask.phase === 'ready' || ask.phase === 'applying') {
      const yes = button(ask.phase === 'applying' ? 'Working…' : 'Confirm', 'btn btn-primary', 'ask:yes', apply)
      yes.disabled = ask.phase === 'applying'
      actions.append(yes)
    }
    if (ask.phase !== 'applying') actions.append(button('Cancel', 'btn', 'ask:no', () => ((ask = null), draw())))
    wrap.append(actions)
    return wrap
  }

  const askButton = (id, label, input, aria) => {
    const b = button(label, 'btn', `ask:${id}`, () => choose(id, input), aria)
    b.disabled = Boolean(ask)
    return b
  }

  const KINDS = { home: 'Home Chat', chat: 'Chat', worker: 'Worker', terminal: 'Terminal' }
  const NOW = { working: 'working', waiting: 'waiting for you', idle: 'idle' }
  const MARKS = { finish: 'Left to finish.', asked: 'Asked to hand over', moved: 'Moved with its bot’s default.', unsure: 'Orca did not confirm the message. Check this chat.' }

  function pausedChat(p, c) {
    const row = el('li', 'st-paused-chat')
    const text = el('div', 'st-text')
    text.append(el('p', 'st-title', c.title), el('p', 'st-facts', [KINDS[c.kind], c.bot, NOW[c.state]].filter(Boolean).join(', ')))
    if (c.mark) text.append(el('p', 'st-state', c.mark === 'asked' && c.markedAt ? `${MARKS.asked} at ${clock(c.markedAt)}.` : MARKS[c.mark] ?? ''))
    if (c.newToo && c.mark !== 'moved') text.append(el('p', 'st-state', 'Its bot’s new chats start here too until you move it.'))
    const side = el('div', 'st-side')
    if (!c.mark || c.mark === 'finish') {
      // A chat at the limit cannot take a turn, except a Home Chat that moves with its bot's default.
      if (c.kind === 'terminal') text.append(el('p', 'st-state', 'Move it from its terminal.'))
      else if (!p.atLimit || c.kind === 'home') side.append(askButton(`move:${c.key}`, 'Move', { kind: 'weekly.move', key: c.key }, `Move ${c.title}`))
      if (!c.mark) side.append(askButton(`finish:${c.key}`, 'Let it finish', { kind: 'weekly.finish', key: c.key }, `Let ${c.title} finish`))
    }
    row.append(text, side)
    if (ask && (ask.id === `move:${c.key}` || ask.id === `finish:${c.key}`)) row.append(askBox())
    return row
  }

  function pausedCard(p, t) {
    const c = el('article', `st-card${p.past && !p.choice ? ' st-urgent' : ''}`)
    c.setAttribute('aria-label', p.name)
    const title = el('p', 'st-name')
    title.append(dot(p.choice === 'allow' ? 'ok' : 'warn'), el('span', 'st-title', p.used === null ? `${p.name} is turned off` : `${p.name} is at ${p.used}% of its week`))
    const back = p.resetsAt ? `Resets in ${age(t, p.resetsAt)}, ${new Date(p.resetsAt).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}.` : 'Its reset time is not reported.'
    const until = p.resetsAt ? 'until it resets' : 'for seven days'
    const says = p.excluded
      ? 'You turned it off under Never use: it is only used when you name it.'
      : p.choice === 'allow'
        ? `You allowed it ${until}. It still stops at ${p.limit}% used.`
        : p.choice === 'off'
          ? `You keep it off ${until}. It is still used when you name it.`
          : 'Boatyard does not pick it by default. It is still used when you name it.'
    c.append(title, el('p', 'st-facts', back), el('p', 'st-state', says))
    if (p.id.includes(':')) c.append(el('p', 'st-quiet', 'The history above follows the provider’s main week, not each separate week.'))
    const actions = el('div', 'st-buttons')
    if (p.past && !p.excluded && p.choice !== 'allow') actions.append(askButton(`allow:${p.id}`, p.resetsAt ? 'Allow until reset' : 'Allow for 7 days', { kind: 'weekly.allow', hold: p.id }, `Allow ${p.name}`))
    if (p.past && p.choice !== 'off') actions.append(askButton(`off:${p.id}`, 'Keep off', { kind: 'weekly.off', hold: p.id }, `Keep ${p.name} off`))
    if (actions.children.length) c.append(actions)
    if (ask && (ask.id === `allow:${p.id}` || ask.id === `off:${p.id}`)) c.append(askBox())
    if (p.chats.length) {
      c.append(el('p', 'st-facts', 'Still open on it. Nothing moves or stops unless you choose it.'))
      if (p.anyModel) c.append(el('p', 'st-quiet', 'Orca does not say which model a chat runs, so every open chat of this provider is listed.'))
      const list = el('ul', 'st-paused-chats')
      list.append(...p.chats.map((x) => pausedChat(p, x)))
      c.append(list)
    }
    if (p.listedAbove) c.append(el('p', 'st-quiet', 'Open chats of this provider are listed under its other week.'))
    if (p.byFamily) c.append(el('p', 'st-quiet', 'Orca does not say which model a chat runs, so chats on this one are not listed.'))
    if (p.more > 0) c.append(el('p', 'st-quiet', `${plural(p.more, 'more open chat is', 'more open chats are')} not shown.`))
    if (p.omitted > 0) c.append(el('p', 'st-quiet', `${plural(p.omitted, 'chat', 'chats')} with no known bot not shown.`))
    return c
  }

  function pausedSection(d, t) {
    const sec = el('section', 'st-paused')
    sec.setAttribute('aria-label', 'Weekly limits')
    sec.append(el('h2', 'st-head', 'Weekly limits'), ...d.paused.map((p) => pausedCard(p, t)))
    return sec
  }

  /** Redraws, and puts focus back on the control that had it (named by data-act). */
  function draw(refocus) {
    const at = typeof document !== 'undefined' ? document.activeElement : null
    const had = refocus ?? (at && (root.contains(at) || limits.contains?.(at)) ? at.dataset.act : null)
    root.replaceChildren()
    limits.replaceChildren()
    drawLimits()
    drawRows()
    if (had) {
      const target = [root, limits].flatMap((n) => [...(n.querySelectorAll?.('[data-act]') ?? [])]).find((b) => b.dataset.act === had && !b.disabled)
      if (target && typeof target.focus === 'function') target.focus()
    }
  }

  function drawLimits() {
    if (state.phase === 'loading') limits.append(el('p', 'info', 'Reading weekly limits…'))
    if (state.phase === 'error') limits.append(note('Weekly limits could not be read.', ' st-error'), button('Try again', 'refresh', 'retry-limits', load))
    if (limitsFlash) limits.append(note(limitsFlash.text, limitsFlash.ok ? '' : ' st-error'))
    if (state.phase === 'ok' && state.data.paused?.length) limits.append(pausedSection(state.data, now()))
  }

  function drawRows() {
    if (state.phase === 'loading' || state.phase === 'idle') {
      root.append(el('p', 'info', 'Reading the running agents…'))
      return
    }
    if (state.phase === 'error') {
      const box = el('div', 'message')
      box.append(el('p', 'error', state.message), button('Try again', 'refresh', 'retry', load))
      root.append(box)
      return
    }
    const d = state.data
    const t = now()
    root.append(runningSection(d, t), finishedSection(d, t))
  }

  return {
    node: root,
    limitsNode: limits,
    load,
    /** The grouping and what is open, to come back to. Output itself is read again, never stored. */
    place: () => ({ group, finished: finishedOpen, more: [...more], output: [...open.keys(), ...outputs] }),
    setPlace(p) {
      group = p.group
      finishedOpen = p.finished
      for (const k of p.more) more.add(k)
      outputs = new Set(p.output)
    },
    draw,
    headline,
    /** How many things need a person, or null before the first read. */
    attention: () => (state.phase === 'ok' ? problems().length : null),
    usageAttention: usageCount,
    /** The providers' problems. */
    setUsage(next) {
      extras = next
    }
  }
}
