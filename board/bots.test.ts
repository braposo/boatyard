import { strict } from './teststand.ts'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createActivate } from '../worker.mjs'
import { botPageView } from './botpage.js'
import { botsView } from './bots.js'
import { createDefaults } from './defaults.mjs'
import { defaultsPanel } from './defaultsui.js'
import { mount } from './render.js'
import { TEMPLATES } from './templates.mjs'

class N {
  tag: string; className = ''; children: N[] = []; attrs: Record<string, string> = {}; handlers: Record<string, Function[]> = {}
  hidden = false; id = ''; title = ''; type = ''; value = ''; readOnly = false; rows = 0; maxLength = 0; name = ''; htmlFor = ''; autocomplete = ''; noValidate = false; _text = ''
  classList = { add() {}, remove() {} }
  style = { setProperty() {} }; dataset: Record<string, string> = {}; disabled = false; tabIndex = 0
  focus() {}
  constructor(tag: string) { this.tag = tag }
  get textContent(): string { return this._text + this.children.map((c) => c.textContent).filter(Boolean).join(' ') }
  set textContent(v: string) { this._text = v; this.children = [] }
  get lastChild() { return this.children[this.children.length - 1] }
  append(...n: N[]) { this.children.push(...n) }
  replaceChildren(...n: N[]) { this.children = n; this._text = '' }
  setAttribute(k: string, v: string) { this.attrs[k] = v }
  addEventListener(t: string, f: Function) { (this.handlers[t] ??= []).push(f) }
  fire(t: string) { for (const f of this.handlers[t] ?? []) f({ preventDefault() {} }) }
  find(p: (n: N) => boolean): N | null { if (p(this)) return this; for (const c of this.children) { const r = c.find(p); if (r) return r } return null }
  all(p: (n: N) => boolean): N[] { return [...(p(this) ? [this] : []), ...this.children.flatMap((c) => c.all(p))] }
}
;(globalThis as any).document = { createElement: (t: string) => new N(t) }
const settle = () => new Promise((r) => setTimeout(r, 30))
const NOW = 1800000000000
const DAY = 86400000
const data = { botNames: ['Alpha', 'Idle'], items: [{ id: 'u1', number: 1, bot: 'Alpha', title: 'Old one', status: 'waiting', createdAt: NOW - 9 * DAY, waitingSince: NOW - 5 * DAY, failedAt: [], workers: [] }] }
const btn = (root: N, label: string) => root.find((n) => n.tag === 'button' && n.textContent === label)!

test('overview: one card per bot with the bot dot, alert pills, five-state counts and no items listed', () => {
  let page = ''
  const richData = {
    botNames: ['Alpha', 'Idle'],
    items: [
      { id: 'u1', number: 1, bot: 'Alpha', title: 'Old one', status: 'waiting', statusLabel: 'Waiting', createdAt: NOW - 9 * DAY, waitingSince: NOW - 5 * DAY, failedAt: [], workers: [] },
      { id: 'u2', number: 2, bot: 'Alpha', title: 'Question item', status: 'needs_you', statusLabel: 'Needs you', kind: 'action', createdAt: NOW - 2 * DAY, waitingSince: NOW - 2 * DAY, failedAt: [], workers: [] },
      { id: 'u3', number: 3, bot: 'Alpha', title: 'Active task', status: 'in_progress', statusLabel: 'In progress', createdAt: NOW - 1 * DAY, waitingSince: NOW - 1 * DAY, failedAt: [], workers: [] },
      { id: 'u4', number: 4, bot: 'Alpha', title: 'No date planned', status: 'planned', statusLabel: 'Planned', createdAt: null, waitingSince: null, failedAt: [], workers: [] },
      { id: 'u5', number: 5, bot: 'Alpha', title: 'Later waiting', status: 'waiting', statusLabel: 'Waiting', createdAt: NOW - 1 * DAY, waitingSince: NOW - 1 * DAY, failedAt: [], workers: [] }
    ],
    finished: [
      { id: 'f1', number: 10, bot: 'Alpha', title: 'Shipped A', outcome: 'Done', closedAt: NOW - DAY },
      { id: 'f2', number: 11, bot: 'Alpha', title: 'Shipped B', outcome: 'Done', closedAt: NOW - 2 * DAY },
      { id: 'f3', number: 12, bot: 'Alpha', title: 'Dropped C', outcome: 'Cancelled', closedAt: NOW - DAY },
      { id: 'f4', number: 13, bot: 'Idle', title: 'Finished idle', outcome: 'Done', closedAt: NOW - DAY }
    ],
    finishedKnown: true
  }
  const root = botsView({ data: richData, now: NOW, request: strict(async () => ({})), openExternal: async () => ({}), onOpen() {}, onBot: (b: string) => (page = b) }) as any as N
  const text = root.textContent
  assert.ok(text.includes('Alpha') && text.includes('Idle'))
  assert.ok(text.includes('1 Waiting >3d'), 'non-zero stale alert is a pill')
  assert.ok(!text.includes('Waiting over 3 days'), 'no grid of zero boxes any more')
  assert.ok(!text.includes('Old one') && !text.includes('Question item') && !text.includes('Shipped A') && !text.includes('Oldest'), 'no items are listed on the card')
  assert.equal(root.all((n) => n.className === 'bot-card').length, 2)
  assert.equal(root.all((n) => n.className === 'bot-dot').length, 2)
  assert.equal(root.all((n) => n.className.includes('pill-quiet') && n.textContent === 'Idle').length, 1)
  const alphaCard = root.all((n) => n.className === 'bot-card')[0]
  assert.equal(alphaCard.all((n) => n.className.includes('pill-alert')).length, 0, 'Needs you is not repeated as an alert pill')
  assert.equal(alphaCard.all((n) => n.className === 'bot-counts').length, 0, 'no duplicate inline counts')
  const alphaStates = alphaCard.all((n) => n.className.split(' ').includes('bot-state'))
  assert.deepEqual(alphaStates.map((s) => s.textContent), ['Needs you 1', 'In progress 1', 'Waiting 2', 'Planned 1', 'Done 2'])
  assert.ok(alphaStates[0].className.includes('bot-state-alert'), 'Needs you tile carries the alert highlight')
  const idleStates = root.all((n) => n.className === 'bot-card')[1].all((n) => n.className.split(' ').includes('bot-state'))
  assert.deepEqual(idleStates.map((s) => s.textContent), ['Needs you 0', 'In progress 0', 'Waiting 0', 'Planned 0', 'Done 1'])
  assert.equal(root.all((n) => n.className.startsWith('bot-skills')).length, 0, 'skill switches live on the bot page, not the card')
  root.find((n) => n.tag === 'button' && n.attrs['aria-label'] === 'Open the page for Alpha')!.fire('click')
  assert.equal(page, 'Alpha')

  const unknownRoot = botsView({ data: { botNames: ['Alpha'], items: [], finished: [], finishedKnown: false }, now: NOW, request: strict(async () => ({})), openExternal: async () => ({}), onOpen() {} }) as any as N
  const unknownStates = unknownRoot.all((n) => n.className.split(' ').includes('bot-state'))
  assert.equal(unknownStates[4].textContent, 'Done –')
})

test('Add to Orca opens only the template links, on a click', async () => {
  const opened: string[] = []
  const root = botsView({ data, now: NOW, request: strict(async () => ({})), openExternal: async (u: string) => (opened.push(u), { opened: true }), onOpen() {} }) as any as N
  assert.deepEqual(opened, [])
  btn(root, 'Add to Orca').fire('click')
  btn(root, 'View source on GitHub').fire('click')
  await settle()
  assert.deepEqual(opened, [(TEMPLATES[0] as any).share, (TEMPLATES[0] as any).source])
})

test('custom design: four fields, the exact command in the preview, request text on a click, nothing run', async () => {
  const calls: any[] = []
  const draft: any = {}
  const root = botsView({ data, now: NOW, request: strict(skillsRequest2(calls)), openExternal: async () => ({}), onOpen() {}, draft }) as any as N
  await settle()
  btn(root, 'Start from scratch').fire('click')
  const vals = ['Example Bot', 'Keeps things tidy.', 'the owner', 'Never email anyone.']
  ;['name', 'purpose', 'audience', 'never'].forEach((id, i) => { const f = sel(root, `design-${id}`); f.value = vals[i]; f.fire('input') })
  assert.deepEqual(draft.custom, { name: vals[0], purpose: vals[1], audience: vals[2], never: vals[3] })
  await settle()
  assert.deepEqual(calls.filter((c) => c[0] === 'offer.build').pop(), ['offer.build', { name: vals[0], purpose: vals[1], audience: vals[2], never: vals[3] }])
  assert.ok(root.find((n) => n.tag === 'textarea' && n.value === 'orca bot create --offer --name Example')!, 'the command is previewed')
  assert.equal(root.find((n) => n.className === 'offer-text' && n.value === 'EXACT TEXT'), null, 'the request text waits for the click')
  btn(root, 'Get request text').fire('click')
  await settle()
  assert.ok(root.find((n) => n.className === 'offer-text' && n.value === 'EXACT TEXT'))
  assert.equal(calls.filter((c) => c[0] === 'action.apply').length, 0)
})

test('a refused custom form shows the reason and no request text', async () => {
  const root = botsView({ data, now: NOW, request: strict(async (n: string) => (n === 'skills.read' ? skillsAnswer : { ok: false, message: 'Name is required.' })), openExternal: async () => ({}), onOpen() {}, draft: {} }) as any as N
  await settle()
  btn(root, 'Start from scratch').fire('click')
  btn(root, 'Get request text').fire('click')
  await settle()
  assert.ok(root.textContent.includes('Name is required.'))
  assert.equal(root.find((n) => n.className === 'offer-text'), null)
})

test('the worker answers offer.build, starts no process and stores nothing', async () => {
  const home = mkdtempSync(join(tmpdir(), 'bt-offer-'))
  try {
    const host = mockHost({})
    const defaults = createDefaults({ home, probe: async () => false })
    // These defaults publish, which starts the update check. It must never reach the real Orca.
    const run = async (): Promise<string> => { throw Object.assign(new Error('offline'), { code: 'cli_missing' }) }
    const worker = await mountWorker({ default: createActivate({ home, defaults, run, read: async () => { throw new Error('unused') } }) }, { host })
    const ok: any = await worker.request('offer.build', { name: 'Example Bot', purpose: 'Keeps things tidy.', audience: 'the owner', never: 'Never email anyone.' })
    assert.equal(ok.ok, true)
    assert.equal(ok.argv[0], 'bot')
    const bad: any = await worker.request('offer.build', { name: '', purpose: 'x', audience: 'y', never: 'z' })
    assert.equal(bad.ok, false)
    assert.deepEqual(host.data().storage, {})
    assert.deepEqual(worker.refusals, [])
    await worker.deactivate()
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('the Bots tab shows the three-part switch, keeps Usage on its own page, and switches panels', async () => {
  const usage = [{ provider: 'claude', session: { usedPercent: 10, resetsAt: null }, weekly: null }]
  const answer = { ok: true, scope: {}, fetchedAt: NOW, items: data.items, finished: [], finishedKnown: true, usage, usageKnown: true, bots: 2, botNames: data.botNames, skippedBots: 0, hidden: 0, finishedHidden: 0, truncated: false, finishedTruncated: false, workersRead: 0, workersTotal: 0, countsMatch: true, finishedMatch: null }
  const root = new N('div')
  mount(root as any, strict(async (n: string) => (n === 'skills.read' ? skillsAnswer : answer)), { openExternal: async () => ({}) })
  await settle()
  const switches = root.all((n) => n.tag === 'button' && n.className.includes('view'))
  assert.deepEqual(switches.map((b) => b.textContent), ['Board', 'Status', 'Usage', 'Bots', 'Archive'])
  assert.equal(root.all((n) => n.className === 'usage').length, 0, 'no Usage on the Board')
  switches[1].fire('click')
  await settle()
  assert.equal(root.all((n) => n.className === 'usage').length, 0, 'no Usage on Status')
  switches[2].fire('click')
  await settle()
  assert.equal(root.all((n) => n.className === 'usage').length, 1, 'Usage has its own page')
  switches[3].fire('click')
  await settle()
  assert.equal(root.all((n) => n.className === 'usage').length, 0, 'no duplicate Usage strip on Bots')
  const seg = root.all((n) => n.tag === 'button' && n.className === 'seg-btn' && !n.textContent.includes('From') && !n.textContent.includes('scratch'))
  assert.deepEqual(seg.map((b) => b.textContent.replace(/\s+\d+$/, '').trim()), ['Overview', 'Create bot', 'Templates', 'Defaults', 'Setups', 'Outside'])
  assert.ok(seg[0].textContent.includes('2') && seg[2].textContent.includes('2'), 'counts: 2 bots, 1 community + 1 example template')
  assert.ok(root.textContent.includes('Boatyard asks before it changes anything. Skills are never deleted.'))
  const panels = root.all((n) => n.className.startsWith('panel '))
  const shown = () => panels.filter((p) => !p.hidden).map((p) => p.className.replace('panel panel-', ''))
  assert.deepEqual(shown(), ['overview'])
  seg[1].fire('click')
  assert.deepEqual(shown(), ['create'])
  seg[2].fire('click')
  assert.deepEqual(shown(), ['templates'])
  assert.ok(root.textContent.includes('Community templates') && root.textContent.includes('Examples and yours'))
})

const skillsAnswer = {
  ok: true,
  handler: { chosen: 'id-a', choices: [{ id: 'id-a', name: 'Alpha' }, { id: 'id-b', name: 'Beta' }] },
  builtin: [{ id: 'release', name: 'Release' }],
  library: [{ id: 'user-claude:lib-one', name: 'lib-one', description: 'Library skill.', label: 'Your Claude skills' }],
  templates: [{ id: 'example:tpl', source: 'example', name: 'Example', purpose: 'Does an example.', watches: '', does: '', reports: '', builtin: 'release', skills: [{ name: 'bundled', id: 'template:example:tpl:bundled', description: 'Bundled one.', label: 'Bundled with this template' }, { name: 'gone', id: null, description: '', label: 'Not found on this computer' }] }],
  bots: [{ folder: 'alpha', name: 'Alpha', writable: true, reason: '', on: [{ name: 'alpha-skill', description: 'x' }], off: [{ name: 'old-skill', description: 'y' }] }, { folder: 'nolink', name: 'Nolink', writable: false, reason: 'Orca does not link this bot’s skills folder.', on: [], off: [] }]
}
function skillsRequest(calls: any[]) {
  return async (n: string, i: any) => {
    calls.push([n, i])
    if (n === 'skills.read') return skillsAnswer
    if (n === 'create.build') return { ok: true, command: 'orca bot create --offer --name X' }
    if (n === 'handoff.build') return { ok: true, handler: 'Alpha', text: 'REQUEST TEXT' }
    if (n === 'action.plan') return { ok: true, token: 'tok1', summary: ['Do the thing:', '  + a'] }
    if (n === 'action.apply') return { ok: true, message: 'Done.' }
    return { ok: true }
  }
}
const sel = (root: N, id: string) => root.find((n) => n.id === id)!
function skillsRequest2(calls: any[]) {
  return async (n: string, i: any) => {
    calls.push([n, i])
    if (n === 'skills.read') return skillsAnswer
    if (n === 'offer.build') return { ok: true, command: 'orca bot create --offer --name Example', message: 'EXACT TEXT' }
    return { ok: true }
  }
}

test('the template picker fills the form and toggles skills, and the request text is built without writing', async () => {
  const calls: any[] = []
  const root = botsView({ data, now: NOW, request: strict(skillsRequest(calls)), openExternal: async () => ({}), onOpen() {}, draft: {} }) as any as N
  await settle()
  const builder = root.find((n) => n.className === 'builder')!
  const pick = sel(root, 'tpl-pick')
  pick.value = 'example:tpl'
  pick.fire('change')
  await settle()
  assert.equal(sel(root, 'tpl-name').value, 'Example')
  assert.equal(sel(root, 'tpl-purpose').value, 'Does an example.')
  const checks = builder.all((n) => n.className === 'skill-check')
  const bundled = checks.find((c) => c.checked === true && c.disabled === false)!
  assert.ok(builder.textContent.includes('Not found on this computer'))
  assert.ok(checks.some((c) => c.disabled === true), 'an unresolved skill cannot be chosen')
  assert.ok(root.textContent.includes('1. Ask a bot to create it') && root.textContent.includes('2. Add extra skills (optional)'))
  assert.ok(root.textContent.includes('Skills added after you create it: bundled.'))
  bundled.checked = false
  bundled.fire('change')
  await settle()
  assert.ok(root.textContent.includes('Skills added after you create it: none.'))
  bundled.checked = true
  bundled.fire('change')
  await settle()
  btn(root, 'Get request text').fire('click')
  await settle()
  const built = calls.find((c) => c[0] === 'handoff.build')
  assert.deepEqual(built[1].skillNames, ['bundled'])
  assert.equal(built[1].form.template, 'release')
  assert.ok(root.textContent.includes('Paste this into Alpha’s chat'))
  assert.equal(calls.filter((c) => c[0] === 'action.plan' || c[0] === 'action.apply').length, 0)
})

test('Cancel changes nothing, and a handler choice is saved through the worker', async () => {
  const calls: any[] = []
  const root = botsView({ data, now: NOW, request: strict(skillsRequest(calls)), openExternal: async () => ({}), onOpen() {}, draft: {} }) as any as N
  await settle()
  btn(root, 'Save as my template').fire('click')
  await settle()
  btn(root, 'Cancel').fire('click')
  assert.equal(calls.filter((c) => c[0] === 'action.apply').length, 0)
  assert.ok(root.textContent.includes('Nothing was changed.'))
  const h = sel(root, 'tpl-handler')
  h.value = 'id-b'
  h.fire('change')
  await settle()
  assert.deepEqual(calls.filter((c) => c[0] === 'handler.set'), [['handler.set', { id: 'id-b' }]])
})

test('skills sit on the bot page; Confirm and Cancel appear there; a read-only bot has no toggles', async () => {
  const calls: any[] = []
  const open = async (bot: string) => {
    const page = botPageView({ page: { bot, tab: 'setup', filter: 'open', cache: {} }, data: { items: [], finished: [], finishedKnown: true, fetchedAt: NOW }, request: strict(skillsRequest(calls)), onOpen() {} }) as any as N
    await settle()
    return page
  }
  const alpha = await open('Alpha')
  const text = alpha.textContent
  assert.ok(text.includes('alpha-skill') && text.includes('old-skill') && text.includes('Skills, 1 on, 1 off') && text.includes('Off. Not deleted.'))
  assert.ok((await open('Idle')).textContent.includes('did not link a skills folder'), 'a bot with no skills folder says so')
  assert.ok(text.includes('Add a skill from library…'))
  const rows = alpha.all((n) => n.className === 'skill')
  const on = rows.find((r) => r.textContent.includes('alpha-skill'))!.find((n) => n.className === 'skill-check')!
  assert.equal(on.attrs.role, 'switch')
  on.checked = false
  on.fire('change')
  await settle()
  assert.deepEqual(calls.filter((c) => c[0] === 'action.plan').pop()[1], { kind: 'skill.remove', bot: 'alpha', skill: 'alpha-skill' })
  assert.equal(on.checked, true, 'the switch only moves after a confirmed reload')
  assert.equal(alpha.all((n) => n.tag === 'button' && n.textContent === 'Confirm').length, 1)
  const off = rows.find((r) => r.textContent.includes('old-skill'))!.find((n) => n.className === 'skill-check')!
  off.checked = true
  off.fire('change')
  await settle()
  assert.deepEqual(calls.filter((c) => c[0] === 'action.plan').pop()[1], { kind: 'skill.enable', bot: 'alpha', skill: 'old-skill' })
  const add = alpha.find((n) => n.tag === 'select' && n.attrs['aria-label'] === 'Skill to add to Alpha')!
  add.value = 'user-claude:lib-one'
  add.fire('change')
  await settle()
  assert.deepEqual(calls.filter((c) => c[0] === 'action.plan').pop()[1], { kind: 'skill.add', bot: 'alpha', source: 'user-claude:lib-one' })
  assert.equal(calls.filter((c) => c[0] === 'action.apply').length, 0)
  // Confirm applies, and the result note shows on the page after the reload.
  alpha.all((n) => n.tag === 'button' && n.textContent === 'Confirm')[0].fire('click')
  await settle()
  assert.equal(calls.filter((c) => c[0] === 'action.apply').length, 1)
})

test('Step 2 starts with no bot chosen: Add chosen skills stays off until one is picked, and a new template clears it', async () => {
  const calls: any[] = []
  const draft: any = {}
  const root = botsView({ data, now: NOW, request: strict(skillsRequest(calls)), openExternal: async () => ({}), onOpen() {}, draft }) as any as N
  await settle()
  const target = () => sel(root, 'tpl-target')
  assert.equal(target().value, '')
  assert.equal(target().children[0].textContent, 'Choose a bot…')
  assert.equal(btn(root, 'Add chosen skills').disabled, true)
  const pick = sel(root, 'tpl-pick')
  pick.value = 'example:tpl'
  pick.fire('change')
  target().value = 'alpha'
  target().fire('change')
  assert.equal(btn(root, 'Add chosen skills').disabled, false)
  btn(root, 'Refresh bots').fire('click')
  await settle()
  assert.equal(target().value, 'alpha', 'a pick survives a redraw')
  btn(root, 'Add chosen skills').fire('click')
  await settle()
  assert.equal(calls.filter((c) => c[0] === 'action.plan').pop()[1].bot, 'alpha')
  const again = sel(root, 'tpl-pick')
  again.value = ''
  again.fire('change')
  assert.equal(target().value, '')
  assert.equal(btn(root, 'Add chosen skills').disabled, true)
})

test('a chosen create-request bot is still shown after the builder is drawn again', async () => {
  const calls: any[] = []
  const fresh = JSON.parse(JSON.stringify(skillsAnswer))
  const root = botsView({ data, now: NOW, request: strict(async (n: string, i: any) => (n === 'skills.read' ? fresh : skillsRequest(calls)(n, i))), openExternal: async () => ({}), onOpen() {}, draft: {} }) as any as N
  await settle()
  const h = sel(root, 'tpl-handler')
  h.value = 'id-b'
  h.fire('change')
  await settle()
  root.find((n) => n.tag === 'button' && n.attrs['aria-label'] === 'Use in Create bot: Example')!.fire('click')
  assert.equal(sel(root, 'tpl-handler').value, 'id-b')
})

test('a template that writes code starts with the box ticked, and a saved copy keeps that', async () => {
  const calls: any[] = []
  const answer = JSON.parse(JSON.stringify(skillsAnswer))
  answer.templates[0].builtin = ''
  answer.templates[0].coding = true
  const root = botsView({ data, now: NOW, request: strict(async (n: string, i: any) => (n === 'skills.read' ? answer : skillsRequest(calls)(n, i))), openExternal: async () => ({}), onOpen() {}, draft: {} }) as any as N
  await settle()
  const pick = sel(root, 'tpl-pick')
  pick.value = 'example:tpl'
  pick.fire('change')
  assert.equal((sel(root, 'tpl-coding') as any).checked, true)
  btn(root, 'Save as my template').fire('click')
  await settle()
  assert.equal(calls.filter((c) => c[0] === 'action.plan').pop()[1].form.coding, true)
})

// Controls whose setting has no id. Each must reach a confirm through a stand-in that is as strict as Orca.
async function defaultsScreen() {
  const home = mkdtempSync(join(tmpdir(), 'bt-'))
  const defaults = createDefaults({ home, probe: async () => false })
  const run = async (args: string[]) => {
    if (args[0] === 'bot') return JSON.stringify({ ok: true, result: { bots: [] } })
    if (args[0] === 'agent') return JSON.stringify({ ok: true, result: [] })
    if (args[0] === 'account') return JSON.stringify({ ok: true, result: {} })
    throw new Error('unused')
  }
  const worker = await mountWorker({ default: createActivate({ home, defaults, run, read: async () => { throw new Error('unused') } }) }, { host: mockHost({}) })
  const root = defaultsPanel({ request: strict((n: string, i?: any) => worker.request(n, i)) }) as any as N
  const until = async (found: () => unknown) => {
    for (let i = 0; i < 1000 && !found(); i++) await new Promise((r) => setTimeout(r, 10))
    assert.ok(found(), root.textContent)
  }
  await until(() => btn(root, 'Add a rule'))
  const press = (label: string) => root.find((n) => n.tag === 'button' && (n.attrs['aria-label'] === label || n.textContent === label))!.fire('click')
  const confirmed = async () => {
    await until(() => btn(root, 'Confirm'))
    press('Confirm')
  }
  const saved = async (key: string) => {
    let value: unknown
    await until(() => {
      try { value = JSON.parse(readFileSync(defaults.paths.settingsFile, 'utf8'))[key] } catch {}
      return value !== undefined
    })
    return value
  }
  const done = async () => {
    await worker.deactivate()
    rmSync(home, { recursive: true, force: true })
  }
  return { root, press, confirmed, saved, until, done }
}

test('the Chat names switch can be turned on', async () => {
  const t = await defaultsScreen()
  const box = t.root.find((n) => n.tag === 'input' && n.attrs.role === 'switch')!
  ;(box as any).checked = true
  box.fire('change')
  await t.confirmed()
  assert.equal(await t.saved('cleanChatNames'), true)
  await t.done()
})

test('Never use can be saved', async () => {
  const t = await defaultsScreen()
  t.press('Edit Never use')
  const add = t.root.find((n) => n.tag === 'select' && n.attrs['aria-label'] === 'Add a model')!
  add.value = add.all((n) => n.tag === 'option' && n.value !== '')[0].value
  const picked = add.value
  add.fire('change')
  t.press('Save')
  await t.confirmed()
  assert.deepEqual(await t.saved('avoid'), [picked])
  await t.done()
})

test('Longest wait can be saved, and an empty box is refused in words', async () => {
  const t = await defaultsScreen()
  const field = () => t.root.find((n) => n.tag === 'input' && n.attrs['aria-label'] === 'Minutes')!
  t.press('Edit Longest wait for a limit to reset')
  field().value = ''
  t.press('Save')
  await t.until(() => t.root.textContent.includes('Give whole minutes from 0 to 600.'))
  field().value = '12'
  t.press('Save')
  await t.confirmed()
  assert.equal(await t.saved('waitMinutes'), 12)
  await t.done()
})

test('Add a rule can be saved', async () => {
  const t = await defaultsScreen()
  t.press('Add a rule')
  t.root.find((n) => n.tag === 'textarea' && n.attrs['aria-label'] === 'New rule')!.value = 'Invented rule.'
  t.press('Save')
  await t.confirmed()
  assert.deepEqual(await t.saved('ownRules'), ['Invented rule.'])
  await t.done()
})

test('the Defaults screen shows both new house rules for every bot', async () => {
  const home = mkdtempSync(join(tmpdir(), 'bt-'))
  const defaults = createDefaults({ home, probe: async () => false })
  const host = mockHost({})
  const run = async (args: string[]) => {
    if (args[0] === 'bot') return JSON.stringify({ ok: true, result: { bots: [] } })
    if (args[0] === 'agent') return JSON.stringify({ ok: true, result: [] })
    if (args[0] === 'account') return JSON.stringify({ ok: true, result: {} })
    throw new Error('unused')
  }
  const worker = await mountWorker({ default: createActivate({ home, defaults, run, read: async () => { throw new Error('unused') } }) }, { host })
  const waiters = new Map<string, { promise: Promise<void>; resolve: () => void }>()
  const arm = (name: string) => {
    let resolve!: () => void
    const promise = new Promise<void>((r) => (resolve = r))
    waiters.set(name, { promise, resolve })
    return promise
  }
  let waitRead = arm('defaults.read')
  const root = defaultsPanel({
    request: strict(async (n: string, i: any) => {
      const out = await worker.request(n, i)
      const w = waiters.get(n)
      if (w) {
        arm(n)
        setTimeout(w.resolve, 0)
      }
      return out
    })
  }) as any as N
  await waitRead
  const heads = root.all((n) => n.className === 'default-name').map((n) => n.textContent)
  assert.ok(heads.includes('Ask in Needs you'), `got heads: ${heads.join(', ')}`)
  assert.ok(heads.includes('Next step before closing'), `got heads: ${heads.join(', ')}`)
  assert.ok(heads.includes('Push preview and open a PR'), `got heads: ${heads.join(', ')}`)
  assert.ok(heads.includes("Context isn't a task"), `got heads: ${heads.join(', ')} (${root.textContent})`)
  assert.ok(heads.includes('Stick to your role'), `got heads: ${heads.join(', ')}`)
  assert.ok(heads.includes('Confirmed wording'), `got heads: ${heads.join(', ')}`)
  assert.ok(heads.includes('Report removals first'), `got heads: ${heads.join(', ')}`)
  const vals = root.all((n) => n.className === 'default-value').map((n) => n.textContent)
  const needsYouRule = 'Anything needed from the owner, however small, goes on a Needs you item with a clear action and answer to pick (e.g. Done): question, blocker, approval (merge, deploy, release, update, spend, send outside, add access), manual step. Comments/chat don’t alert. Set Needs you again each step. Reuse a fitting item (reopen closed: --status in-progress) or add one. Never close one with its question open.'
  const nextStepRule = 'Before closing an item whose result is not in use yet, such as recorded, drafted or built but not live, put the next step on a Needs you item, or write on the item that nothing more is planned.'
  const pushPreviewRule = "When you update a preview, push the branch and open or update a pull request. Never merge without the owner's yes. Keep private material out."
  assert.ok(vals.includes(needsYouRule))
  assert.ok(vals.includes(nextStepRule))
  assert.ok(vals.includes(pushPreviewRule))
  assert.ok(vals.includes("Context isn't a task. Do what was asked. If you're not sure something is part of it, leave it out and say so."))
  assert.ok(vals.includes('Stick to your role. If part of a request belongs to another role, do your part and pass the rest back.'))
  assert.ok(vals.includes('Confirmed wording travels with the work. When the owner confirms or corrects how a bot understood a request, pass that wording to the bot doing the work, even if it has already started.'))
  assert.ok(vals.includes('Report removals first. Start a result by saying anything removed or changed beyond what was asked.'))
  const chatsRule = 'Keep your Home Chat for questions, routing and status. Give each new piece of work its own short chat with one deliverable (send it to yourself with --chat new). Hand it a short summary of what it needs instead of carrying on in a long chat. Fixes to the same deliverable stay with it. Stay quiet when there is nothing to report.'
  assert.ok(vals.includes(chatsRule))
  root.find((n) => n.tag === 'button' && n.attrs['aria-label'] === 'Edit Short, quiet chats')!.fire('click')
  const field = root.find((n) => n.tag === 'textarea' && n.attrs['aria-label']?.startsWith('Short, quiet chats:'))!
  assert.equal((field as any).maxLength, 400)
  assert.equal(field.value, chatsRule)
  let waitPlan = arm('action.plan')
  btn(root, 'Save').fire('click')
  await waitPlan
  waitRead = arm('defaults.read')
  btn(root, 'Confirm').fire('click')
  await waitRead
  root.find((n) => n.tag === 'button' && n.attrs['aria-label'] === 'Edit Short, quiet chats')!.fire('click')
  const field2 = root.find((n) => n.tag === 'textarea' && n.attrs['aria-label']?.startsWith('Short, quiet chats:'))!
  field2.value = `${chatsRule} Extra.`
  waitPlan = arm('action.plan')
  btn(root, 'Save').fire('click')
  await waitPlan
  waitRead = arm('defaults.read')
  btn(root, 'Confirm').fire('click')
  await waitRead
  assert.ok(root.all((n) => n.className === 'default-value').some((n) => n.textContent === `${chatsRule} Extra.`))
  waitPlan = arm('action.plan')
  root.find((n) => n.tag === 'button' && n.attrs['aria-label'] === 'Put back the default for Short, quiet chats')!.fire('click')
  await waitPlan
  waitRead = arm('defaults.read')
  btn(root, 'Confirm').fire('click')
  await waitRead
  assert.ok(root.all((n) => n.className === 'default-value').some((n) => n.textContent === chatsRule))
  await worker.deactivate()
  rmSync(home, { recursive: true, force: true })
})

test('Setups reads its lists again when shown again and on a redraw, and keeps the preview and ticks', async () => {
  const bot = (name: string, skills: string[]) => ({ folder: name.toLowerCase(), name, private: false, type: 'normal', skills: skills.map((s) => ({ id: `bot:${name.toLowerCase()}:${s}`, name: s, shipped: false })) })
  let bots = [bot('Alpha', [])]
  let snapshots: any[] = []
  const exports: any[] = []
  const request = async (name: string, input: any) => {
    if (name === 'setups.options') return { ok: true, bots, library: [], chart: false, rules: 0, ownRules: 0, types: ['normal'], snapshots, kept: 20 }
    if (name === 'setups.export') return exports.push(input), { ok: true, id: 'z', name: 'z.zip', size: 1, notes: ['A preview note.'], files: [] }
    if (name === 'setups.zip') return { ok: true, data: 'AA==', done: true }
    return {}
  }
  const draft: any = {}
  const view = () => botsView({ data, now: NOW, request: strict(request), openExternal: async () => ({}), onOpen() {}, draft }) as any as N
  const show = async (root: N, label: string) => {
    root.find((n) => n.tag === 'button' && n.textContent.startsWith(label))!.fire('click')
    await settle()
  }
  const row = (root: N, label: string) => root.find((n) => n.tag === 'label' && n.textContent === label)
  const box = (root: N, label: string) => row(root, label)!.find((n) => n.tag === 'input') as any
  let root = view()
  await show(root, 'Setups')
  assert.ok(row(root, 'Alpha') && root.textContent.includes('No snapshots yet.'))
  btn(root, 'Preview').fire('click')
  await settle()
  box(root, 'Alpha').checked = false

  bots = [bot('Alpha', []), bot('Growth', ['growth-test'])]
  snapshots = [{ name: 's1', at: NOW }]
  await show(root, 'Overview')
  await show(root, 'Setups')
  assert.ok(row(root, 'Growth') && box(root, 'growth-test').checked, 'the new bot and its skill can be ticked')
  assert.ok(!root.textContent.includes('No snapshots yet.') && btn(root, 'Restore'))
  assert.equal(box(root, 'Alpha').checked, false)
  assert.ok(root.textContent.includes('A preview note.'), 'the preview stays')
  assert.ok(root.textContent.includes('Press Preview again'))

  // A board refresh builds the view again around the same page.
  bots = [bot('Growth', ['growth-test', 'later'])]
  root = view()
  await settle()
  assert.ok(row(root, 'later') && !row(root, 'Alpha'))
  btn(root, 'Preview').fire('click')
  await settle()
  assert.deepEqual(exports.at(-1).skills, ['bot:growth:growth-test', 'bot:growth:later'])
})

// The Setups page over a stand-in worker whose bot list, failures and export timing each test sets.
async function setupsPage() {
  const bot = (name: string, skills: string[], more: any = {}) => ({ folder: name.toLowerCase(), name, private: false, type: 'normal', skills: skills.map((s) => ({ id: `bot:${name.toLowerCase()}:${s}`, name: s, shipped: false })), ...more })
  const worker: any = { bots: [bot('Alpha', ['one', 'two'])], fail: false, hold: null, exports: [], size: 1, zip: () => ({ ok: true, data: 'AA==', done: true }), upload: () => ({}) }
  const request = async (name: string, input: any) => {
    if (name === 'setups.options') return worker.fail ? { ok: false, message: 'Could not list bots.' } : { ok: true, bots: worker.bots, library: [], chart: false, rules: 0, ownRules: 0, types: ['normal'], snapshots: [], kept: 20 }
    if (name === 'setups.export') {
      worker.exports.push(input)
      const id = `z${worker.exports.length}`
      await worker.hold
      return { ok: true, id, name: 'z.zip', size: worker.size, notes: ['A preview note.'], files: [] }
    }
    if (name === 'setups.zip') return worker.zip(input)
    return name === 'setups.upload' ? worker.upload(input) : {}
  }
  const draft: any = {}
  const root = botsView({ data, now: NOW, request: strict(request), openExternal: async () => ({}), onOpen() {}, draft }) as any as N
  root.find((n) => n.tag === 'button' && n.textContent.startsWith('Setups'))!.fire('click')
  await settle()
  const box = (label: string) => root.find((n) => n.tag === 'label' && n.textContent === label)!.find((n) => n.tag === 'input') as any
  const reread = async () => {
    draft.setupsNode.refresh()
    await settle()
  }
  const press = async (label: string) => {
    btn(root, label).fire('click')
    await settle()
  }
  return { bot, worker, root, box, reread, press }
}

test('Setups ticks the skills of a bot that stops being private, and keeps your ticks otherwise', async () => {
  const { bot, worker, box, reread } = await setupsPage()
  box('two').checked = false
  worker.bots = [bot('Alpha', ['one', 'two', 'three'])]
  await reread()
  assert.deepEqual(['one', 'two', 'three'].map((s) => box(s).checked), [true, false, true])
  worker.bots = [bot('Alpha', ['one', 'two', 'three'], { private: true })]
  await reread()
  assert.deepEqual(['one', 'two', 'three'].map((s) => box(s).checked), [false, false, false])
  worker.bots = [bot('Alpha', ['one', 'two', 'three'])]
  await reread()
  assert.ok(box('Alpha').checked)
  assert.deepEqual(['one', 'two', 'three'].map((s) => box(s).checked), [true, true, true])
})

test('Setups keeps saying its list is out of date until a read succeeds', async () => {
  const { worker, root, reread, press } = await setupsPage()
  const warned = () => root.textContent.includes('may be out of date')
  worker.fail = true
  await reread()
  assert.ok(warned())
  await press('Back up')
  assert.ok(warned(), 'after switching to Back up')
  await press('Preview')
  assert.ok(warned() && btn(root, 'Save zip'), 'beside the preview of the old list')
  worker.fail = false
  await reread()
  assert.ok(!warned(), 'gone after a good read of the same list')
})

test('Setups drops a zip that was still being read when the list changed', async () => {
  const { bot, worker, root, reread, press } = await setupsPage()
  let answer = () => {}
  worker.hold = new Promise<void>((r) => (answer = r))
  await press('Preview')
  worker.bots = [bot('Alpha', ['one', 'two', 'three'])]
  await reread()
  answer()
  await settle()
  assert.ok(!btn(root, 'Save zip') && !root.textContent.includes('A preview note.'), 'the old zip is not shown')
  assert.ok(root.textContent.includes('Press Preview again'))
  worker.hold = null
  await press('Preview')
  assert.ok(btn(root, 'Save zip'))
})

/** Answers the first request only when `answer` is called, and the later ones through `after`. */
function holdFirst(after: (input: any) => any) {
  const seen: any[] = []
  let answer = (_: any) => {}
  const first = new Promise<any>((r) => (answer = r))
  return { seen, answer: (v: any) => answer(v), ask: (input: any) => (seen.push(input), seen.length === 1 ? first : after(input)) }
}
const STALE = { ok: false, message: 'Preview the zip again.' }

test('a second Preview is not overwritten by the first one’s late zip answer', async () => {
  const { worker, root, press } = await setupsPage()
  const zip = holdFirst(() => ({ ok: true, data: 'AA==', done: true }))
  worker.zip = zip.ask
  await press('Preview')
  await press('Preview')
  zip.answer(STALE)
  await settle()
  assert.ok(btn(root, 'Save zip') && !root.textContent.includes(STALE.message))
})

test('a zip dropped between its parts asks for no more of it and leaves the new preview alone', async () => {
  const { bot, worker, root, reread, press } = await setupsPage()
  worker.size = 2
  // As the worker does: only the newest export has a zip.
  const part = ({ id, offset }: any) => (id === `z${worker.exports.length}` ? { ok: true, data: 'AA==', next: 1, done: offset === 1 } : STALE)
  const zip = holdFirst(part)
  worker.zip = zip.ask
  await press('Preview')
  worker.bots = [bot('Alpha', ['one', 'two', 'three'])]
  await reread()
  await press('Preview')
  zip.answer({ ok: true, data: 'AA==', next: 1, done: false })
  await settle()
  assert.ok(btn(root, 'Save zip') && !root.textContent.includes(STALE.message))
  assert.deepEqual(zip.seen.filter((x: any) => x.id === 'z1').map((x: any) => x.offset), [0])
})

test('a list change keeps its note when the zip then answers not ok', async () => {
  const { bot, worker, root, reread, press } = await setupsPage()
  const zip = holdFirst(() => STALE)
  worker.zip = zip.ask
  await press('Preview')
  worker.bots = [bot('Alpha', ['one', 'two', 'three'])]
  await reread()
  zip.answer(STALE)
  await settle()
  assert.ok(root.textContent.includes('Press Preview again') && !root.textContent.includes(STALE.message))
})

test('a failed read of an earlier file does not overwrite the answer for a later one', async () => {
  const { worker, root } = await setupsPage()
  let fail = (_: Error) => {}
  const first = new Promise<any>((_, reject) => (fail = reject))
  let calls = 0
  worker.upload = () => (++calls === 1 ? first : { ok: false, message: 'About the second file.' })
  const input = root.find((n) => n.type === 'file') as any
  const choose = async () => {
    input.files = [{ size: 1, arrayBuffer: async () => new Uint8Array(1).buffer }]
    input.fire('change')
    await settle()
  }
  await choose()
  await choose()
  fail(new Error('late'))
  await settle()
  assert.ok(root.textContent.includes('About the second file.') && !root.textContent.includes('That zip could not be read.'))
})
