import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { createActivate } from '../worker.mjs'
import { botsView } from './bots.js'
import { mount } from './render.js'
import { TEMPLATES } from './templates.mjs'

class N {
  tag: string; className = ''; children: N[] = []; attrs: Record<string, string> = {}; handlers: Record<string, Function[]> = {}
  hidden = false; id = ''; title = ''; type = ''; value = ''; readOnly = false; rows = 0; maxLength = 0; name = ''; htmlFor = ''; autocomplete = ''; noValidate = false; _text = ''
  classList = { add() {}, remove() {} }
  style = { setProperty() {} }; dataset: Record<string, string> = {}; disabled = false; tabIndex = 0
  focus() {}
  constructor(tag: string) { this.tag = tag }
  get textContent(): string { return this._text + this.children.map((c) => c.textContent).join(' ') }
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

test('checkup shows each bot, its counts and an openable oldest item', () => {
  let opened: any = null
  const root = botsView({ data, now: NOW, request: async () => ({}), openExternal: async () => ({}), onOpen: (i: any) => (opened = i) }) as any as N
  const text = root.textContent
  assert.ok(text.includes('Alpha') && text.includes('Idle') && text.includes('Old one') && text.includes('9 days old'))
  assert.ok(text.includes('Waiting over 3 days'))
  btn(root, '#1 Old one').fire('click')
  assert.equal(opened.id, 'u1')
})

test('Add to Orca opens only the template links, on a click', async () => {
  const opened: string[] = []
  const root = botsView({ data, now: NOW, request: async () => ({}), openExternal: async (u: string) => (opened.push(u), { opened: true }), onOpen() {} }) as any as N
  assert.deepEqual(opened, [])
  btn(root, 'Add to Orca').fire('click')
  btn(root, 'View source on GitHub').fire('click')
  await settle()
  assert.deepEqual(opened, [(TEMPLATES[0] as any).share, (TEMPLATES[0] as any).source])
})

test('the form sends its four fields, shows the exact command and runs nothing', async () => {
  const calls: any[] = []
  const draft: any = {}
  const root = botsView({ data, now: NOW, request: async (n: string, i: any) => (calls.push([n, i]), { ok: true, message: 'EXACT TEXT' }), openExternal: async () => ({}), onOpen() {}, draft }) as any as N
  const fields = root.all((n) => n.className.includes('field-input'))
  assert.equal(fields.length, 4)
  const vals = ['Example Bot', 'Keeps things tidy.', 'the owner', 'Never email anyone.']
  fields.forEach((f, i) => { f.value = vals[i]; f.fire('input') })
  assert.deepEqual(draft, { name: vals[0], purpose: vals[1], audience: vals[2], never: vals[3] })
  root.find((n) => n.tag === 'form')!.fire('submit')
  await settle()
  assert.deepEqual(calls.filter((c) => c[0] === 'offer.build'), [['offer.build', { name: vals[0], purpose: vals[1], audience: vals[2], never: vals[3] }]])
  assert.equal(root.find((n) => n.className === 'offer-text')!.value, 'EXACT TEXT')
})

test('a refused form shows the reason and no command', async () => {
  const root = botsView({ data, now: NOW, request: async () => ({ ok: false, message: 'Name is required.' }), openExternal: async () => ({}), onOpen() {} }) as any as N
  root.find((n) => n.tag === 'form')!.fire('submit')
  await settle()
  assert.ok(root.textContent.includes('Name is required.'))
  assert.equal(root.find((n) => n.className === 'offer-text'), null)
})

test('the worker answers offer.build, starts no process and stores nothing', async () => {
  const host = mockHost({})
  const worker = await mountWorker({ default: createActivate({ read: async () => { throw new Error('unused') } }) }, { host })
  const ok: any = await worker.request('offer.build', { name: 'Example Bot', purpose: 'Keeps things tidy.', audience: 'the owner', never: 'Never email anyone.' })
  assert.equal(ok.ok, true)
  assert.equal(ok.argv[0], 'bot')
  const bad: any = await worker.request('offer.build', { name: '', purpose: 'x', audience: 'y', never: 'z' })
  assert.equal(bad.ok, false)
  assert.deepEqual(host.data().storage, {})
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('the Bots switch sits next to Board and Archive and shows the three sections', async () => {
  const answer = { ok: true, scope: {}, fetchedAt: NOW, items: data.items, finished: [], finishedKnown: true, usage: [], usageKnown: true, bots: 2, botNames: data.botNames, skippedBots: 0, hidden: 0, finishedHidden: 0, truncated: false, finishedTruncated: false, workersRead: 0, workersTotal: 0, countsMatch: true, finishedMatch: null }
  const root = new N('div')
  mount(root as any, async () => answer, { openExternal: async () => ({}) })
  await settle()
  const switches = root.all((n) => n.tag === 'button' && n.className.includes('view'))
  assert.deepEqual(switches.map((b) => b.textContent), ['Board', 'Archive', 'Bots'])
  switches[2].fire('click')
  const heads = root.all((n) => n.className === 'section-head').map((n) => n.textContent)
  assert.ok(['Checkup', 'Design a bot', 'Templates'].every((h) => heads.includes(h)), heads.join('|'))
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
    if (n === 'action.plan') return { ok: true, token: 'tok1', summary: ['Do the thing:', '  + a'] }
    if (n === 'action.apply') return { ok: true, message: 'Done.' }
    return { ok: true }
  }
}
const sel = (root: N, id: string) => root.find((n) => n.id === id)!

test('the template picker fills the form, toggles skills, and a send writes nothing until Confirm', async () => {
  const calls: any[] = []
  const root = botsView({ data, now: NOW, request: skillsRequest(calls), openExternal: async () => ({}), onOpen() {}, draft: {} }) as any as N
  await settle()
  const pick = sel(root, 'tpl-pick')
  pick.value = 'example:tpl'
  pick.fire('change')
  await settle()
  assert.equal(sel(root, 'tpl-name').value, 'Example')
  assert.equal(sel(root, 'tpl-purpose').value, 'Does an example.')
  const checks = root.all((n) => n.className === 'skill-check')
  const bundled = checks.find((c) => c.checked === true && c.disabled === false)!
  assert.ok(root.textContent.includes('Not found on this computer'))
  assert.ok(checks.some((c) => c.disabled === true), 'an unresolved skill cannot be chosen')
  assert.ok(root.textContent.includes('Skills added after you create it: bundled.'))
  bundled.checked = false
  bundled.fire('change')
  await settle()
  assert.ok(root.textContent.includes('Skills added after you create it: none.'))
  bundled.checked = true
  bundled.fire('change')
  await settle()
  btn(root, 'Send to the bot').fire('click')
  await settle()
  const plan = calls.find((c) => c[0] === 'action.plan')
  assert.equal(plan[1].kind, 'template.send')
  assert.deepEqual(plan[1].skillNames, ['bundled'])
  assert.equal(plan[1].form.template, 'release')
  assert.ok(root.textContent.includes('Do the thing:'))
  assert.equal(calls.filter((c) => c[0] === 'action.apply').length, 0, 'nothing is applied before Confirm')
  btn(root, 'Confirm').fire('click')
  await settle()
  assert.deepEqual(calls.filter((c) => c[0] === 'action.apply'), [['action.apply', { token: 'tok1' }]])
  assert.ok(root.textContent.includes('Done.'))
})

test('Cancel changes nothing, and a handler choice is saved through the worker', async () => {
  const calls: any[] = []
  const root = botsView({ data, now: NOW, request: skillsRequest(calls), openExternal: async () => ({}), onOpen() {}, draft: {} }) as any as N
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

test('Skills lists each bot, plans a turn off or on and adds only after Confirm; a read-only bot has no toggles', async () => {
  const calls: any[] = []
  const root = botsView({ data, now: NOW, request: skillsRequest(calls), openExternal: async () => ({}), onOpen() {}, draft: {} }) as any as N
  await settle()
  const text = root.textContent
  assert.ok(text.includes('alpha-skill') && text.includes('old-skill') && text.includes('1 on · 1 off') && text.includes('does not link'))
  const rows = root.all((n) => n.className === 'skill').filter((n) => n.textContent.includes('alpha-skill') || n.textContent.includes('old-skill'))
  const on = rows.find((r) => r.textContent.includes('alpha-skill'))!.find((n) => n.className === 'skill-check')!
  on.checked = false
  on.fire('change')
  await settle()
  assert.deepEqual(calls.filter((c) => c[0] === 'action.plan').pop()[1], { kind: 'skill.remove', bot: 'alpha', skill: 'alpha-skill' })
  assert.equal(on.checked, true, 'the switch only moves after a confirmed reload')
  const off = rows.find((r) => r.textContent.includes('old-skill'))!.find((n) => n.className === 'skill-check')!
  off.checked = true
  off.fire('change')
  await settle()
  assert.deepEqual(calls.filter((c) => c[0] === 'action.plan').pop()[1], { kind: 'skill.enable', bot: 'alpha', skill: 'old-skill' })
  const add = root.find((n) => n.tag === 'select' && n.attrs['aria-label'] === 'Skill to add to Alpha')!
  add.value = 'user-claude:lib-one'
  add.fire('change')
  await settle()
  assert.deepEqual(calls.filter((c) => c[0] === 'action.plan').pop()[1], { kind: 'skill.add', bot: 'alpha', source: 'user-claude:lib-one' })
  assert.equal(calls.filter((c) => c[0] === 'action.apply').length, 0)
  assert.equal(root.find((n) => n.tag === 'select' && n.attrs['aria-label'] === 'Skill to add to Nolink'), null)
})
