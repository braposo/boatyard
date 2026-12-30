// Bots, Setups: save a zip to share or as a backup, import one, and keep snapshots. The worker reads and
// writes; this file shows every file and every step, and only a Confirm button applies a change.
import { confirmFlow, copyBox } from './skillsui.js'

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
const button = (label, onClick, cls = 'btn') => {
  const b = el('button', cls, label)
  b.type = 'button'
  b.addEventListener('click', onClick)
  return b
}
const card = (title, ...parts) => {
  const s = el('section', 'builder-card')
  s.setAttribute('aria-label', title)
  s.append(el('h3', 'sub-head', title), ...parts)
  return s
}
const row = (...parts) => {
  const d = el('div', 'actions')
  d.append(...parts)
  return d
}
/** A labelled switch. Returns the list item and its box. */
function tick(label, checked, onChange) {
  const li = el('li', 'skill')
  const lab = el('label', 'skill-label')
  const box = el('input', 'skill-check')
  box.type = 'checkbox'
  box.setAttribute('role', 'switch')
  box.checked = !!checked
  if (onChange) box.addEventListener('change', onChange)
  lab.append(el('span', 'setup-name', label), box)
  li.append(lab)
  return { li, box }
}
const list = (...items) => {
  const ul = el('ul', 'skill-list')
  ul.append(...items)
  return ul
}
function pick(label, choices, value, onChange) {
  const s = el('select', 'field-input')
  s.setAttribute('aria-label', label)
  for (const [v, text] of choices) {
    const o = el('option', '', text)
    o.value = v
    s.append(o)
  }
  s.value = value
  if (onChange) s.addEventListener('change', onChange)
  return s
}
function input(label, value = '') {
  const wrap = el('label', 'field')
  const field = el('input', 'field-input')
  field.type = 'text'
  field.value = value
  wrap.append(el('span', 'field-label', label), field)
  return { wrap, field }
}

// 96 KiB of file is 128 Ki characters of base64, which fits one panel request.
const PIECE = 96 * 1024
const MAX_ZIP = 8 * 1024 * 1024
function toBase64(bytes) {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}
const fromBase64 = (data) => Uint8Array.from(atob(data), (c) => c.charCodeAt(0))

export function setupsPanel({ request, saveAs }) {
  const wrap = el('div', 'setups')
  const ask = (name, input) => Promise.resolve().then(() => request(name, input))

  /** Every file of a zip, each one's text read when it is opened. */
  function fileList(id, files) {
    const box = el('div', 'setup-files')
    box.append(el('p', 'field-hint', `${files.length} ${files.length === 1 ? 'file' : 'files'}:`))
    for (const f of files) {
      const d = el('details')
      const body = el('pre', 'offer-text setup-text', 'Reading…')
      let read = false
      d.append(el('summary', '', `${f.name} (${f.size} bytes)`), body)
      d.addEventListener('toggle', async () => {
        if (!d.open || read) return
        read = true
        let text = ''
        try {
          for (let offset = 0; ; ) {
            const r = await ask('setups.file', { id, name: f.name, offset })
            if (!r?.ok) throw new Error(r?.message)
            text += r.text
            if (r.done) break
            offset = r.next
          }
          body.textContent = text
        } catch (e) {
          read = false
          body.textContent = e.message || 'That file could not be read.'
        }
      })
      box.append(d)
    }
    return box
  }

  function copyable(title, text) {
    const ta = el('textarea', 'offer-text')
    ta.readOnly = true
    ta.rows = 4
    ta.value = text
    ta.setAttribute('aria-label', title)
    const note = status()
    const copy = button('Copy', () => (copyBox(ta) ? say(note, 'Copied.') : say(note, 'Could not copy. The text is selected; copy it yourself.', true)))
    const box = el('div', 'setup-step')
    box.append(el('p', 'field-label', title), ta, row(copy), note)
    return box
  }

  /** A skill copy that needs its own confirm. `later` ones first check that the bot is there. */
  function copyStep({ bot, folder, sources }) {
    const host = el('div', 'confirm-host')
    const note = status()
    const run = (to, ids) => confirmFlow({ request, input: { kind: 'template.apply', bot: to, sources: ids }, host, note })
    const names = sources.map((s) => s.split(':').at(-1)).join(', ')
    const go = button(`Add ${names} to ${bot}`, async () => {
      if (folder) return run(folder, sources)
      say(note, 'Checking…')
      try {
        const r = await ask('setups.skills', { bot, sources })
        if (!r?.ok) return say(note, r?.message || 'That did not work.', true)
        run(r.folder, r.sources)
      } catch {
        say(note, 'That did not work.', true)
      }
    })
    const box = el('div', 'setup-step')
    if (!folder) box.append(el('p', 'field-hint', `These wait until ${bot} is in your bot list.`))
    box.append(row(go), note, host)
    return box
  }

  function results(box, r) {
    box.replaceChildren(
      ...(r.commands ?? []).map((c) => copyable(`Create ${c.bot}: paste into a bot’s chat`, c.command)),
      ...(r.copy ?? []).map(copyStep),
      ...(r.later ?? []).map(copyStep)
    )
  }

  /** A button that plans, confirms and shows what is left to do. */
  function action(label, input, after, cls) {
    const host = el('div', 'confirm-host')
    const note = status()
    const out = el('div', 'setup-results')
    const go = button(
      label,
      () => {
        out.replaceChildren()
        confirmFlow({
          request,
          input: input(),
          host,
          note,
          done: (_, r) => {
            results(out, r ?? {})
            after?.()
          }
        })
      },
      cls
    )
    const box = el('div', 'setup-step')
    box.append(row(go), note, host, out)
    return { box, clear: () => host.replaceChildren() }
  }

  // ---- share or back up ----
  function shareCard(first) {
    let o = first
    let mode = 'shared'
    let turn = 0 // moves when the preview is thrown away, so a late answer is not shown
    let previewed = false
    let reading = false // a Preview is waiting for its zip
    let held = null // reads what is ticked and typed now
    const body = el('div', 'setup-body')
    const preview = el('div', 'setup-preview')
    const note = status()
    // Its own line, so that nothing but a good read clears it.
    const outdated = status()
    const modes = el('div', 'seg')
    modes.setAttribute('role', 'group')
    modes.setAttribute('aria-label', 'What to save')
    const modeButtons = [['shared', 'Share'], ['backup', 'Back up']].map(([id, label]) => {
      const b = button(label, () => {
        stale()
        draw(id)
      }, 'seg-btn')
      b.setAttribute('aria-pressed', String(id === mode))
      b.id = `setup-${id}`
      return [id, b]
    })
    modes.append(...modeButtons.map(([, b]) => b))

    function stale() {
      turn++
      previewed = false
      reading = false
      preview.replaceChildren()
      say(note, '')
    }

    /** `was` is what the person had ticked and typed, kept when the lists are read again. */
    function draw(next, was) {
      mode = next
      const backup = mode === 'backup'
      for (const [id, b] of modeButtons) b.setAttribute('aria-pressed', String(id === mode))
      const bots = o.bots.map((b) => {
        const before = was?.bots.get(b.folder)
        // A bot that turned private, or stopped being private, starts from its new default.
        const same = before && before.private === b.private
        const t = tick(b.private ? `${b.name} (private)` : b.name, same ? before.checked : !b.private, () => {
          for (const s of skills) s.box.checked = t.box.checked
          stale()
        })
        const changed = before && before.type !== before.saved
        const type = pick(`Type of work for ${b.name}`, o.types.map((x) => [x, `${x} work`]), changed ? before.type : b.type, stale)
        // A skill that is new to the list follows its bot's tick.
        const skills = b.skills.map((s) => ({ id: s.id, ...tick(s.shipped ? `${s.name} (by name)` : s.name, (same ? was.skills.get(s.id) : undefined) ?? t.box.checked, stale) }))
        const group = el('div', 'setup-bot')
        group.append(list(t.li), type)
        if (skills.length) group.append(list(...skills.map((s) => s.li)))
        return { folder: b.folder, name: b.name, private: b.private, saved: b.type, box: t.box, type, skills, group }
      })
      const library = o.library.map((s) => ({ id: s.id, ...tick(`${s.name} (${s.label})`, was?.skills.get(s.id) ?? false, stale) }))
      const libraryBox = el('details')
      libraryBox.open = was?.libraryOpen ?? false
      libraryBox.append(el('summary', '', `Other skills (${library.length})`), list(...library.map((s) => s.li)))
      const chart = tick('Team chart', was?.chart ?? o.chart, stale)
      const rules = tick(`Rules for every bot (${o.rules})`, was?.rules ?? o.rules > 0, stale)
      const own = tick(`Your own rules (${o.ownRules})`, was?.own ?? (backup && o.ownRules > 0), stale)
      const settings = tick('Boatyard settings', was?.settings ?? true, stale)
      const author = input('Author (optional)', was?.author)
      const version = input('Version (optional)', was?.version)
      const licence = input('Licence (optional)', was?.licence)
      for (const f of [author, version, licence]) f.field.addEventListener('input', stale)

      held = () => ({
        bots: new Map(bots.map((b) => [b.folder, { name: b.name, private: b.private, saved: b.saved, type: b.type.value, checked: b.box.checked }])),
        skills: new Map([...bots.flatMap((b) => b.skills), ...library].map((s) => [s.id, s.box.checked])),
        libraryOpen: libraryBox.open,
        // A box for something there was none of takes its default once there is.
        chart: o.chart ? chart.box.checked : undefined,
        rules: o.rules ? rules.box.checked : undefined,
        own: o.ownRules ? own.box.checked : undefined,
        settings: backup ? settings.box.checked : undefined,
        author: author.field.value,
        version: version.field.value,
        licence: licence.field.value
      })
      const choices = () => ({
        mode,
        bots: bots.filter((b) => b.box.checked).map((b) => b.folder),
        types: Object.fromEntries(bots.map((b) => [b.folder, b.type.value])),
        skills: [...bots.flatMap((b) => b.skills), ...library].filter((s) => s.box.checked).map((s) => s.id),
        chart: chart.box.checked,
        rules: rules.box.checked,
        ownRules: own.box.checked,
        settings: backup && settings.box.checked,
        author: author.field.value,
        version: version.field.value,
        licence: licence.field.value
      })
      const look = button('Preview', async () => {
        stale()
        const mine = turn
        reading = true
        say(note, 'Reading…')
        try {
          const r = await ask('setups.export', choices())
          if (mine !== turn) return
          if (!r?.ok) return say(note, r?.message || 'That could not be saved.', true)
          // The save dialog needs the click itself, so the whole zip is here before Save is offered.
          const zip = new Uint8Array(r.size)
          for (let offset = 0; ; ) {
            const part = await ask('setups.zip', { id: r.id, offset })
            if (mine !== turn) return
            if (!part?.ok) return say(note, part?.message || 'Preview the zip again.', true)
            zip.set(fromBase64(part.data), offset)
            if (part.done) break
            offset = part.next
          }
          if (mine !== turn) return
          say(note, '')
          const save = button(
            'Save zip',
            () => {
              if (!saveAs) return say(note, 'This Orca cannot save a file from the panel.', true)
              saveAs({ suggestedName: r.name, mimeType: 'application/zip', data: zip.buffer }).then(
                (s) => say(note, s?.status === 'cancelled' ? 'Not saved.' : 'Saved.'),
                () => say(note, 'The zip could not be saved.', true)
              )
            },
            'btn btn-primary'
          )
          previewed = true
          preview.replaceChildren(...r.notes.map((n) => el('p', 'field-hint', n)), fileList(r.id, r.files), row(save))
        } catch {
          if (mine === turn) say(note, 'That could not be saved.', true)
        } finally {
          if (mine === turn) reading = false
        }
      })

      body.replaceChildren(
        el('p', 'field-hint', backup ? 'For this computer. It holds your private rules and settings. No chats, memory, items, project notes or sign-ins. The Clean chat names switch is not included.' : 'For someone else. No chats, memory, items, project notes, sign-ins or settings.'),
        ...bots.map((b) => b.group),
        ...(library.length ? [libraryBox] : []),
        list(chart.li, rules.li, own.li, ...(backup ? [settings.li] : [])),
        author.wrap,
        version.wrap,
        licence.wrap,
        row(look)
      )
    }

    const shape = (x) => JSON.stringify([x.bots, x.library, x.chart, x.rules, x.ownRules, x.types])
    function update(next) {
      say(outdated, '')
      if (shape(next) === shape(o)) return
      // A zip still on its way was asked for from the old lists, so it is not shown.
      const dropped = reading
      if (dropped) {
        turn++
        reading = false
        say(note, '')
      }
      const was = held()
      o = next
      draw(mode, was)
      const gone = [...was.bots].filter(([folder, b]) => b.checked && !o.bots.some((x) => x.folder === folder)).map(([, b]) => b.name)
      const news = [...(gone.length ? [`No longer in your bot list: ${gone.join(', ')}.`] : []), ...(previewed || dropped ? [`The list changed ${dropped ? 'while the preview was being read' : 'after this preview'}. Press Preview again to include the changes.`] : [])]
      if (news.length) say(note, news.join(' '))
    }
    draw('shared')
    return { node: card('Share or back up', outdated, modes, body, note, preview), update, problem: (message) => say(outdated, message, true) }
  }

  // ---- import ----
  function importCard() {
    const file = el('input', 'field-input')
    file.type = 'file'
    file.accept = '.zip'
    file.setAttribute('aria-label', 'Zip to open')
    const note = status()
    const out = el('div', 'setup-preview')
    let turn = 0

    function show(z) {
      let go = null
      const stale = () => go?.clear()
      const bots = z.bots.map((b) => {
        if (b.exists) return { ...b, box: null, li: el('li', 'field-hint', `${b.name} is already in your bot list. It gets no second card.`) }
        return { ...b, ...tick(`${b.name} (${b.type} work)`, true, stale) }
      })
      const skills = z.skills.map((s) => {
        const owner = z.bots.find((b) => b.slug === s.bot)
        const isNew = owner && !owner.exists
        const same = owner?.exists ? z.targets.find((t) => t.name.toLowerCase() === owner.exists.toLowerCase()) : null
        const choices = [...(isNew ? [['', `New bot ${owner.name}`]] : []), ...z.targets.map((t) => [t.folder, t.name])]
        if (!s.available) return { li: el('li', 'field-hint', `${s.name}: this Boatyard does not ship it. Nothing is added.`) }
        if (!choices.length) return { li: el('li', 'field-hint', `${s.name}: there is no bot to add it to.`) }
        const target = pick(`Bot that gets ${s.name}`, choices, isNew ? '' : (same?.folder ?? z.targets[0].folder), () => {
          clash()
          stale()
        })
        const what = [s.shipped ? 'shipped, by name' : s.source, s.licence].filter(Boolean).join(', ')
        const t = tick(`${s.name} (${what})`, Boolean(isNew), stale)
        const rename = input(`New name for ${s.name}`)
        rename.field.addEventListener('input', stale)
        const why = el('p', 'field-hint')
        const clash = () => {
          const to = z.targets.find((x) => x.folder === target.value)
          const taken = s.taken ? 'Boatyard ships a skill of this name.' : to?.skills.includes(s.name) ? `${to.name} already has it.` : ''
          why.textContent = taken && (s.shipped ? `${taken} It is skipped.` : `${taken} It is skipped unless you give it a new name.`)
          why.hidden = !taken
          rename.wrap.hidden = !taken || s.shipped
        }
        clash()
        const li = el('li', 'setup-bot')
        li.append(list(t.li), target, why, rename.wrap)
        return { li, key: s.key, box: t.box, target, rename: rename.field, bot: s.bot }
      })
      const extra = [
        z.chart ? { id: 'chart', ...tick('Team chart', false, stale) } : null,
        z.rules ? { id: 'rules', ...tick(`Rules (${z.rules})`, false, stale) } : null,
        z.ownRules ? { id: 'ownRules', ...tick(`Their own rules (${z.ownRules})`, false, stale) } : null
      ].filter(Boolean)
      const ticked = (id) => Boolean(extra.find((x) => x.id === id)?.box.checked)
      const choices = () => {
        const chosen = bots.filter((b) => b.box?.checked).map((b) => b.slug)
        return {
          kind: 'setups.import',
          uploadId: z.id,
          bots: chosen,
          chart: ticked('chart'),
          rules: ticked('rules'),
          ownRules: ticked('ownRules'),
          skills: skills.filter((s) => s.box?.checked && (s.target.value || chosen.includes(s.bot))).map((s) => ({ key: s.key, to: s.target.value, rename: s.rename.value }))
        }
      }
      go = action('Import', choices, null, 'btn btn-primary')
      const about = [`A ${z.kind} zip`, z.author && `by ${z.author}`, z.version && `version ${z.version}`, z.licence && `licence ${z.licence}`].filter(Boolean).join(', ')
      out.replaceChildren(
        el('p', 'field-hint', `${about}.`),
        ...z.skipped.map((s) => el('p', 'field-hint', `Not in this zip: ${s}`)),
        fileList(z.id, z.files),
        ...(bots.length ? [el('p', 'field-label', 'Bots'), list(...bots.map((b) => b.li))] : []),
        ...(skills.length ? [el('p', 'field-label', 'Skills'), list(...skills.map((s) => s.li))] : []),
        ...(extra.length ? [list(...extra.map((x) => x.li)), el('p', 'field-hint', 'Rules and the chart are read only by the new bots of this import. Your settings are not changed.')] : []),
        go.box,
        ...(z.restorable ? [el('p', 'field-hint', 'Or put this computer’s settings and missing skills back from it.'), action('Restore from this file', () => ({ kind: 'setups.restore', uploadId: z.id })).box] : [])
      )
    }

    file.addEventListener('change', async () => {
      const chosen = file.files?.[0]
      const mine = ++turn
      out.replaceChildren()
      say(note, '')
      if (!chosen) return
      if (chosen.size > MAX_ZIP) return say(note, 'That zip is over 8 MB.', true)
      say(note, 'Reading…')
      try {
        const bytes = new Uint8Array(await chosen.arrayBuffer())
        let id = null
        for (let offset = 0; ; offset += PIECE) {
          // Orca refuses a request holding an undefined value, so the first piece has no id key.
          const r = await ask('setups.upload', { ...(id && { id }), data: toBase64(bytes.subarray(offset, offset + PIECE)), total: bytes.length })
          if (mine !== turn) return
          if (!r?.ok) return say(note, r?.message || 'That zip could not be read.', true)
          if (r.done) {
            say(note, '')
            return show(r)
          }
          id = r.id
        }
      } catch {
        if (mine === turn) say(note, 'That zip could not be read.', true)
      }
    })
    return card('Import', el('p', 'field-hint', 'Open a Boatyard zip. You see every file and choose what to add. Nothing that exists is overwritten.'), file, note, out)
  }

  // ---- snapshots ----
  function snapshotCard(o) {
    const rows = el('div', 'setup-body')
    // One node per snapshot, reused, so an open confirm or a waiting skill copy outlives a new read.
    const made = new Map()
    let shown = null
    const entry = (s) => {
      if (!made.has(s.name)) {
        const box = el('div', 'setup-step')
        box.append(el('p', 'field-label', new Date(s.at).toLocaleString()), action('Restore', () => ({ kind: 'setups.restore', snapshot: s.name })).box)
        made.set(s.name, box)
      }
      return made.get(s.name)
    }
    const update = ({ snapshots }) => {
      const names = snapshots.map((s) => s.name).join()
      if (names === shown) return
      shown = names
      rows.replaceChildren(...(snapshots.length ? snapshots.map(entry) : [el('p', 'field-hint', 'No snapshots yet.')]))
    }
    update(o)
    const take = action('Take a snapshot now', () => ({ kind: 'setups.snapshot' }), refresh)
    const node = card(
      'Snapshots',
      el('p', 'field-hint', `Boatyard takes one before every import and restore. It keeps the newest ${o.kept} and removes older ones. Private bots and the Clean chat names switch are left out.`),
      take.box,
      row(button('Refresh list', refresh)),
      rows
    )
    return { node, update }
  }

  let lists = null // the share and snapshot cards, once read
  let reads = 0
  /** Reads bots, skills and snapshots again. The import card and a preview stay as they are. */
  function refresh() {
    const mine = ++reads
    return ask('setups.options').then(
      (o) => {
        if (mine !== reads) return
        if (!o?.ok) return failed(o?.message)
        if (lists) return lists.forEach((c) => c.update(o))
        const share = shareCard(o)
        const snapshots = snapshotCard(o)
        lists = [share, snapshots]
        wrap.replaceChildren(share.node, importCard(), snapshots.node)
      },
      () => {
        if (mine === reads) failed()
      }
    )
  }
  function load() {
    wrap.replaceChildren(el('p', 'field-hint', 'Loading…'))
    refresh()
  }
  const failed = (message) => {
    if (lists) return lists[0].problem(message ? `${message} The lists may be out of date.` : 'The lists could not be read again, so they may be out of date.')
    wrap.replaceChildren(el('p', 'form-status error', message || 'Setups could not be read.'), row(button('Try again', load)))
  }
  wrap.refresh = refresh
  load()
  return wrap
}
