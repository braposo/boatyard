import { assert, test } from 'orca/testing'
import { boardHidden } from './normalize.mjs'
import { NO_PROJECT, applicable, choices, createSelection, forArchive, forBoard, matches } from './filter.mjs'
import { MAX_WORKER_PAGES, readBoard } from './read.mjs'
import { effective, isSettings, renderRules } from '../bundled/pick.mjs'
import { readFile } from 'node:fs/promises'

// Synthetic only: a fake CLI keyed by the exact argv the plugin builds.
const ok = (result) => JSON.stringify({ ok: true, result })
const dispatch = (ref) => ({ kind: 'dispatch', ref, state: 'completed', agent: 'claude' })
const item = (n, refs) => ({ uid: `u${n}`, number: n, title: `T${n}`, status: 'planned', chat: { kind: 'chat' }, links: refs.map(dispatch) })
const done = (n, refs) => ({ ...item(n, refs), status: 'done', closedAt: 1000 + n })
const projects = [
  { id: 'github:org/site', displayName: 'Site', sourceRepoIds: ['r-site'] },
  { id: 'repo:api', displayName: 'Api', sourceRepoIds: ['r-api'] },
  { id: 'repo:idle', displayName: 'Idle', sourceRepoIds: ['r-idle'] }
]
const workers = {
  first: [{ dispatchId: 'ctx_site', workspace: 'r-site::/w/deleted-long-ago' }, { dispatchId: 'ctx_api', workspace: 'r-api::C:/w/api' }],
  second: [{ dispatchId: 'ctx_folder', workspace: 'folder:abc' }, { dispatchId: 'ctx_removed', workspace: 'r-gone::/w/x' }]
}
function cli(open, finished, { fail = '' } = {}) {
  const calls: string[] = []
  const run = async (args: string[]) => {
    const k = args.join(' ')
    calls.push(k)
    if (fail && k.startsWith(fail)) throw new Error('boom')
    if (k === 'bot list --json') return ok({ bots: [{ id: 'b1', name: 'Alpha' }] })
    if (k === 'account list --json') return ok({ rateLimits: {} })
    if (k === 'project list --json') return ok({ projects })
    if (k === 'orchestration worker-list --json --limit 100') return ok({ workers: workers.first, nextCursor: 'page2_abc' })
    if (k === 'orchestration worker-list --json --limit 100 --cursor page2_abc') return ok({ workers: workers.second })
    if (k.startsWith('bot item list')) return ok({ botId: 'b1', botName: 'Alpha', items: args.includes('--status') ? finished : open, counts: {} })
    throw new Error('not faked')
  }
  return { run, calls }
}

test('each item gets the projects its workers ran in, and none when Orca ties it to none', async () => {
  const open = [item(1, ['ctx_site']), item(2, ['ctx_site', 'ctx_api']), item(3, []), item(4, ['ctx_folder']), item(5, ['ctx_removed']), item(6, ['ctx_unlisted']), item(7, ['ctx_folder', 'ctx_api'])]
  const out = await readBoard(cli(open, [done(8, ['ctx_api'])]).run)
  assert.deepEqual(out.items.map((i) => i.projects), [['site'], ['site', 'api'], [], [], [], [], ['api']])
  assert.deepEqual(out.finished.map((i) => [i.projects, 'refs' in i]), [[['api'], false]])
  assert.equal(out.projectsKnown, true)
  // Only projects with an item, by name, and no path anywhere.
  assert.deepEqual(out.projects, [{ id: 'api', name: 'Api' }, { id: 'site', name: 'Site' }])
  // The pills are the filter's projects, by the same names: several show each, none shows nothing.
  assert.deepEqual([...out.items, ...out.finished].map((i) => i.pills), [['Site'], ['Site', 'Api'], [], [], [], [], ['Api'], ['Api']])
  assert.ok(!JSON.stringify(out).includes('/w/'))
})

test('a project or worker list that cannot be read leaves the project filter off, not the board', async () => {
  for (const fail of ['project list', 'orchestration worker-list']) {
    const out = await readBoard(cli([item(1, ['ctx_site'])], [done(2, ['ctx_api'])], { fail }).run)
    assert.equal(out.projectsKnown, false)
    assert.deepEqual(out.items[0].pills, [])
    assert.deepEqual(out.projects, [])
    assert.equal(out.items.length, 1)
    assert.ok(!('refs' in out.finished[0]))
  }
})

test('a worker list with endless pages stops at the limit', async () => {
  const base = cli([item(1, ['ctx_site'])], [])
  let pages = 0
  const out = await readBoard(async (args: string[]) => (args[1] === 'worker-list' ? ok({ workers: [], nextCursor: `c${(pages += 1)}` }) : base.run(args)))
  assert.equal(pages, MAX_WORKER_PAGES)
  assert.equal(out.projectsKnown, true)
})

const card = (bot, projects, status = 'planned') => ({ bot, projects, status })
const data = { botNames: ['Alpha', 'Beta'], projects: [{ id: 'p1', name: 'One' }, { id: 'p2', name: 'Two' }], projectsKnown: true, items: [card('Alpha', ['p1']), card('Alpha', []), card('Beta', ['p1', 'p2'])], finished: [] }

test('any match within a set, both sets together, and No known project for the rest', () => {
  const sel = createSelection()
  const shown = () => data.items.filter((i) => matches(i, sel)).map((i) => data.items.indexOf(i))
  assert.deepEqual(shown(), [0, 1, 2])
  sel.bots.add('Alpha')
  assert.deepEqual(shown(), [0, 1])
  sel.bots.add('Beta')
  sel.projects.add('p2')
  assert.deepEqual(shown(), [2])
  sel.projects.add(NO_PROJECT)
  assert.deepEqual(shown(), [1, 2])
  sel.bots.delete('Beta')
  assert.deepEqual(shown(), [1])
})

test('toggle counts follow the other set', () => {
  const sel = createSelection()
  sel.projects.add('p2')
  const c = choices(data.items, data, sel)
  assert.deepEqual(c.bots.map((x) => [x.label, x.count]), [['Alpha', 0], ['Beta', 1]])
  assert.deepEqual(c.projects.map((x) => [x.label, x.count]), [['One', 2], ['Two', 1], ['No known project', 1]])
})

test('private and paused bots leave the board, and a Needs you item stays', () => {
  const bots = [
    { id: 'b1', name: 'Alpha', paused: false },
    { id: 'b2', name: 'Quill', paused: false },
    { id: 'b3', name: 'Reed', paused: true, slug: 'reed' }
  ]
  // A name matches ignoring case, and by id. One that matches nothing hides nobody else.
  assert.deepEqual(boardHidden(bots, ['quill', 'b3', 'Nobody']), ['Quill', 'Reed'])
  assert.deepEqual(boardHidden(bots, []), ['Reed'])
  assert.deepEqual(boardHidden([{ id: 'b9', name: 'Nia', slug: 'pen' }], ['pen']), ['Nia'])

  const data = {
    botNames: ['Alpha', 'Quill', 'Reed', 'Nia'],
    hiddenBots: ['Quill', 'Reed'],
    bots: 4,
    projects: [{ id: 'p1', name: 'Site' }, { id: 'p2', name: 'Quiet' }],
    items: [
      { bot: 'Alpha', status: 'planned', title: 'Alpha planned', projects: ['p1'] },
      { bot: 'Quill', status: 'planned', title: 'Quill planned', projects: ['p2'] },
      { bot: 'Quill', status: 'needs_you', title: 'Quill question', projects: ['p1'] },
      { bot: 'Reed', status: 'waiting', title: 'Reed waiting', projects: ['p2'] }
    ],
    finished: [
      { bot: 'Alpha', title: 'Alpha done' },
      { bot: 'Quill', title: 'Quill done' },
      { bot: 'Reed', title: 'Reed done' }
    ]
  }
  const view = forBoard(data)
  assert.deepEqual(view.items.map((i) => i.title), ['Alpha planned', 'Quill question'])
  assert.deepEqual(view.finished.map((i) => i.title), ['Alpha done'])
  assert.deepEqual(view.botNames, ['Alpha', 'Quill', 'Nia'])
  assert.equal(view.bots, 3)
  assert.deepEqual(view.projects, [{ id: 'p1', name: 'Site' }])
  // Nothing hidden: the board is the whole read.
  const all = forBoard({ ...data, hiddenBots: [] })
  assert.equal(all.items.length, 4)
  assert.equal(all.finished.length, 3)
})

test('the Archive filter keeps public bots and projects, and drops a hidden bot and a project only they use', () => {
  const data = {
    botNames: ['Alpha', 'Beta', 'Quill', 'Nia'],
    hiddenBots: ['Quill'],
    projects: [{ id: 'p1', name: 'Site' }, { id: 'p2', name: 'Quiet' }, { id: 'p3', name: 'Wide' }],
    items: [
      { bot: 'Alpha', status: 'planned', title: 'Alpha planned', projects: ['p1'] },
      { bot: 'Beta', status: 'planned', title: 'Beta planned', projects: ['p3'] },
      { bot: 'Quill', status: 'needs_you', title: 'Quill question', projects: ['p2'] }
    ],
    finished: [
      { bot: 'Alpha', title: 'Alpha old', projects: ['p1'] },
      { bot: 'Quill', title: 'Quill old', projects: ['p2'] }
    ]
  }
  const board = forBoard(data)
  assert.deepEqual(board.items.map((i) => i.title), ['Alpha planned', 'Beta planned', 'Quill question'])
  assert.deepEqual(board.botNames, ['Alpha', 'Beta', 'Quill', 'Nia'])
  assert.deepEqual(board.projects.map((p) => p.name), ['Site', 'Quiet', 'Wide'])
  const arch = forArchive(board, data)
  assert.deepEqual(arch.botNames, ['Alpha', 'Beta', 'Nia'])
  assert.deepEqual(arch.projects.map((p) => p.name), ['Site', 'Wide'])
})

test('a selection that is gone is forgotten, and an unreadable project list is not applied', () => {
  const sel = createSelection()
  sel.bots.add('Gone')
  sel.projects.add('p1')
  sel.projects.add('old')
  const unread = applicable(sel, { ...data, projects: [], projectsKnown: false })
  assert.equal(unread.projects.size, 0)
  assert.deepEqual([...sel.projects], ['p1', 'old'])
  assert.equal(sel.bots.size, 0)
  applicable(sel, data)
  assert.deepEqual([...sel.projects], ['p1'])
})

test('one name per project: tags, old Name: prefixes and Orca names all count as the owner\u2019s', async () => {
  const titled = (n, title, refs = []) => ({ ...item(n, refs), title })
  const open = [titled(1, '[web] Tagged'), titled(2, '[SITE] Shouted'), titled(3, 'Old-site: before tags'), titled(4, 'Untagged', ['ctx_site']), titled(5, 'Overnight: upkeep'), titled(6, '[Api] Tag wins over its worker', ['ctx_site'])]
  const out = await readBoard(cli(open, []).run, { Web: ['site', 'old-site'] })
  assert.deepEqual(out.items.map((i) => [i.title, i.project, i.name]), [
    ['[Web] Tagged', 'Web', 'Tagged'],
    ['[Web] Shouted', 'Web', 'Shouted'],
    ['Web: before tags', 'Web', 'before tags'],
    ['Untagged', null, 'Untagged'],
    ['Overnight: upkeep', null, 'Overnight: upkeep'],
    ['[Api] Tag wins over its worker', 'Api', 'Tag wins over its worker']
  ])
  assert.deepEqual(out.items.map((i) => i.projects), [['web'], ['web'], ['web'], ['web'], [], ['api']])
  assert.deepEqual(out.projects, [{ id: 'api', name: 'Api' }, { id: 'web', name: 'Web' }])
  // An untitled item takes its worker's project; a tag wins over it.
  assert.deepEqual(out.items.map((i) => i.pills), [['Web'], ['Web'], ['Web'], ['Web'], [], ['Api']])
})

test('with no names set, spellings that differ only in case are still one project', async () => {
  const out = await readBoard(cli([{ ...item(1, []), title: '[acme] a' }, { ...item(2, []), title: '[Acme] b' }], []).run)
  assert.deepEqual(out.projects, [{ id: 'acme', name: 'acme' }])
  assert.deepEqual(out.items.map((i) => i.title), ['[acme] a', '[acme] b'])
})

test('the house rules list the owner\u2019s project names, and only from their settings', async () => {
  const shipped = JSON.parse(await readFile(new URL('../bundled/defaults.json', import.meta.url), 'utf8'))
  const rules = (s) => renderRules(effective(shipped, s), 'pick', null)
  assert.ok(rules({}).includes('in square brackets') && !rules({}).includes('project names, spelled'))
  assert.ok(rules({ projects: { Web: ['site'], Api: [] } }).includes('project names, spelled exactly so: Web (not site), Api.'))
  assert.equal(isSettings({ projects: ['Web'] }), false)
})

test('search matches title, number, bot, project and provider, together with the filters', () => {
  const site = { number: 12, title: '[Site] Fix the header', name: 'Fix the header', bot: 'Alpha', pills: ['Site'], providers: ['claude'], projects: ['p1'] }
  const api = { number: 34, title: 'Rotate keys', bot: 'Beta', pills: ['Api'], providers: ['codex'], projects: ['p2'] }
  const sel = createSelection()
  const found = (query) => ((sel.query = query), [site, api].filter((i) => matches(i, sel)).map((i) => i.number))
  assert.deepEqual(found('HEAD'), [12])
  assert.deepEqual(found('#34'), [34])
  assert.deepEqual(found('beta'), [34])
  assert.deepEqual(found('site'), [12])
  assert.deepEqual(found('codex'), [34])
  assert.deepEqual(found('claude header'), [12])
  assert.deepEqual(found('claude keys'), [])
  assert.deepEqual(found('  '), [12, 34])
  sel.bots.add('Beta')
  assert.deepEqual(found('header'), [])
  assert.deepEqual(found('keys'), [34])
})
