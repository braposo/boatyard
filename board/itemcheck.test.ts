import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { assert, test } from 'orca/testing'
import { BUNDLED, RULE_MAX, createDefaults } from './defaults.mjs'
import { findings, liveWake, noteRefs, releasedAs, repoBook, samePairs, seenFor } from './itemcheck.mjs'
import { itemCheck } from './itemcheckread.mjs'

// Made-up items only. "Quill" is the made-up private bot. LEAK marks text that must never be sent.
const NOW = Date.parse('2027-01-20T12:00:00Z')

const item = (number: number, over: any = {}) => ({ uid: `u${number}`, number, status: 'waiting', title: `[Ferry] Item ${number}`, note: null, links: [], botName: 'Mason', snoozedUntil: null, ...over })
const pr = (ref: string) => ({ kind: 'pr', ref })
const wake = (ref: string) => ({ kind: 'automation', ref })
const book = repoBook([item(1, { links: [pr('o/ferry#1')] }), item(2, { title: '[Dock] x', links: [pr('o/pier#1')] })], { Dock: ['Jetty'] })
const refs = (note: string, over: any = {}) => noteRefs(note, item(9, { note, ...over }), book)

test('a note names pull requests, items and releases, and a thing that cannot be known stays unknown', () => {
  assert.deepEqual(refs('PRs #12, #13 and #14 to merge'), [12, 13, 14].map((number) => ({ kind: 'pr', repo: 'o/ferry', number })))
  assert.deepEqual(refs('https://github.com/O/Pier/pull/7 then o/ferry#8'), [{ kind: 'pr', repo: 'o/pier', number: 7 }, { kind: 'pr', repo: 'o/ferry', number: 8 }])
  assert.deepEqual(refs('after item #4 and item:5'), [{ kind: 'item', number: 4 }, { kind: 'item', number: 5 }])
  assert.deepEqual(refs('the Ferry 0.33.0 and Jetty 1.2 releases'), [{ kind: 'release', repo: 'o/ferry', version: '0.33.0' }, { kind: 'release', repo: 'o/pier', version: '1.2' }])
  assert.deepEqual(refs('release 0.34.0'), [{ kind: 'release', repo: 'o/ferry', version: '0.34.0' }])
  // A bare number with no matching link, a release with no version, a deployment and a version of
  // something that is not a release.
  assert.deepEqual(refs('see #99'), [{ kind: 'unknown' }])
  assert.deepEqual(refs('the next release'), [{ kind: 'unknown' }])
  assert.ok(refs('PR #12, then the deploy').some((r) => r.kind === 'unknown'))
  assert.deepEqual(refs('a reply about GPT 6.2 on 12.30'), [])
  assert.deepEqual(noteRefs('PR #3', item(9, { title: 'No project' }), book), [{ kind: 'unknown' }])
})

const facts = (over: any = {}) => ({
  closed: (n: number) => n === 4,
  prState: (k: string) => ({ 'o/ferry#12': 'MERGED', 'o/ferry#13': 'OPEN', 'o/ferry#14': 'CLOSED' } as any)[k],
  releases: (r: string) => ({ 'o/ferry': ['v0.33.0', '0.34.1', 'other-v9.0.0'] } as any)[r],
  automations: new Map([['live', { enabled: true, once: null }], ['spent', { enabled: true, once: { by: NOW + 1000 }, lastRunAt: 1 }]]),
  ...over
})
const seen = (over: any) => seenFor(item(9, over), book, facts(), NOW).map((s) => s.key)

test('finished means everything named is finished, and a waiting item with no wake-up left says so', () => {
  assert.deepEqual(seen({ note: 'PR #12 to merge' }), ['pr:o/ferry#12'])
  assert.deepEqual(seen({ note: 'PR #14' }), ['pr:o/ferry#14'])
  assert.deepEqual(seen({ note: 'PRs #12 and #13' }), [])
  assert.deepEqual(seen({ note: 'item #4' }), ['item:4'])
  assert.deepEqual(seen({ note: 'item #5' }), [])
  assert.deepEqual(seen({ note: 'Ferry 0.33.0 and Ferry 0.34.0 releases' }), ['release:o/ferry@0.33.0', 'release:o/ferry@0.34.0'])
  assert.deepEqual(seen({ note: 'Ferry 0.35.0 release' }), [])
  assert.deepEqual(seen({ note: 'review', links: [pr('o/ferry#12')] }), ['pr:o/ferry#12'])
  assert.deepEqual(seen({ note: 'the owner of the pier to call', links: [pr('o/ferry#12')] }), [])
  assert.deepEqual(seen({ note: 'a reply', links: [wake('gone')] }), ['wake:gone'])
  assert.deepEqual(seen({ note: 'a reply', links: [wake('spent')] }), ['wake:spent'])
  assert.deepEqual(seen({ note: 'a reply', links: [wake('gone'), wake('live')] }), [])
  assert.deepEqual(seen({ status: 'planned', links: [wake('gone')] }), [])
  assert.deepEqual(seenFor(item(9, { note: 'x', links: [wake('gone')] }), book, facts({ automations: null }), NOW), [])
  assert.equal(liveWake({ enabled: false }, NOW), false)
  assert.equal(liveWake({ enabled: true, once: { by: NOW - 7200000 } }, NOW), false)
  assert.equal(releasedAs(['other-v9.0.0', 'ferry-v1.0.0'], 'o/ferry', '1.0.0'), '1.0.0')
  assert.equal(releasedAs(['other-v9.0.0'], 'o/ferry', '1.0.0'), null)
})

test('two items are the same work only when they are linked and their titles mostly agree', () => {
  const a = item(1, { title: '[Ferry] Fix the timetable cache', links: [pr('o/ferry#5')] })
  const linked = item(2, { title: '[Ferry] Timetable cache fix', links: [pr('O/Ferry#5')] })
  const named = item(3, { title: 'Timetable cache', note: 'carried by item #1' })
  const unlinked = item(4, { title: '[Ferry] Fix the timetable cache' })
  const release = item(5, { title: '[Ferry] Release 2.0', links: [pr('o/ferry#5')] })
  assert.deepEqual(samePairs([a, linked, named, unlinked, release]).map((p) => p.map((i) => i.number)), [[1, 2], [1, 3]])
})

function computer({ on = true } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'itemcheck-test-'))
  const [dataDir, bots, boatyard] = [join(home, 'data'), join(home, '.orca', 'bots'), join(home, '.orca', 'boatyard')]
  for (const d of [dataDir, boatyard]) mkdirSync(d, { recursive: true })
  const ids = [['mason', 'b-m', 'Mason'], ['wren', 'b-w', 'Wren'], ['quill', 'b-q', 'Quill'], ['pip', 'b-p', 'Pip'], ['janitor', 'b-j', 'Janitor']]
  for (const [slug, id, name] of ids) {
    mkdirSync(join(bots, slug), { recursive: true })
    writeFileSync(join(bots, slug, 'bot.json'), JSON.stringify({ id, name }))
  }
  writeFileSync(join(boatyard, 'settings.json'), JSON.stringify({ privateBots: ['Quill'], ...(on ? { itemCheck: true } : {}) }))
  const db = (file: string, sql: string) => {
    const d = new DatabaseSync(join(dataDir, file))
    d.exec(sql)
    return d
  }
  db('orchestration.db', "create table dispatch_contexts(id,status); insert into dispatch_contexts values ('live','dispatched')").close()
  const items = db('bot-items.sqlite', 'create table items(uid,number,owner_bot_id,status,title,description,done_means,snoozed_until,wait_event,assignee_kind); create table item_events(id,item_uid,kind,data); create table item_links(item_uid,kind,ref)')
  let event = 0
  const add = (number: number, bot: string, status: string, title: string, note: string | null, links: [string, string][] = [], snoozed: number | null = null) => {
    event += 1
    items.prepare('insert into items values (?,?,?,?,?,?,?,?,?,?)').run(`u${number}`, number, bot, status, title, 'LEAK', 'LEAK', snoozed, event, null)
    items.prepare('insert into item_events values (?,?,?,?)').run(event, `u${number}`, 'status', JSON.stringify(note === null ? {} : { note }))
    for (const [kind, ref] of links) items.prepare('insert into item_links values (?,?,?)').run(`u${number}`, kind, ref)
  }
  // The cases from the request, one item each.
  add(1, 'b-m', 'waiting', '[Ferry] Ship the cache LEAK', 'PR #12 to merge', [['pr', 'o/ferry#12']])
  add(2, 'b-m', 'waiting', '[Ferry] Old build', 'Ferry 0.33.0 and Ferry 0.34.0 releases', [['pr', 'o/ferry#11']])
  add(3, 'b-m', 'waiting', '[Ferry] Night sailings', 'PR #13 to merge', [['pr', 'o/ferry#13']])
  add(4, 'b-w', 'working', '[Ferry] Fix the timetable cache', null, [['pr', 'o/ferry#20']])
  add(5, 'b-m', 'waiting', '[Ferry] Timetable cache fix', 'Wren is on it', [['pr', 'o/ferry#20']])
  add(6, 'b-m', 'needs_you', '[Ferry] Ask the owner', 'PR #12', [['pr', 'o/ferry#12']])
  add(7, 'b-m', 'waiting', '[Ferry] Later', 'PR #12', [['pr', 'o/ferry#12']], NOW + 30 * 86400000)
  add(8, 'b-q', 'waiting', '[Ferry] LEAK', 'PR #12', [['pr', 'o/ferry#12']])
  add(9, 'b-p', 'waiting', '[Ferry] Paused', 'PR #12', [['pr', 'o/ferry#12']])
  add(10, 'b-m', 'waiting', '[Ferry] A reply', 'a reply', [['automation', 'gone']])
  add(11, 'b-m', 'waiting', '[Ferry] Someone else', 'item #8', [])
  add(12, 'b-m', 'working', '[Ferry] Busy', 'PR #12', [['pr', 'o/ferry#12'], ['dispatch', 'live']])
  items.close()

  const sent: { to: string; body: string }[] = []
  const calls: string[] = []
  const states: any = { 12: 'MERGED', 13: 'OPEN', 20: 'OPEN', 11: 'MERGED' }
  let failing = false
  const ok = (result: any) => JSON.stringify({ ok: true, result })
  const exec = async (program: string, args: string[]) => {
    calls.push([program, ...args].join(' '))
    if (program === 'gh') {
      if (args[0] === 'pr') return JSON.stringify({ state: states[args[2]] })
      return JSON.stringify([{ tagName: 'v0.34.0', isDraft: false, isPrerelease: false }, { tagName: 'v0.33.0', isDraft: false, isPrerelease: false }])
    }
    const command = args.slice(0, 2).join(' ')
    if (command === 'bot list') return ok({ bots: ids.map(([slug, id, name]) => ({ id, name, slug, paused: name === 'Pip' })) })
    if (command === 'automations list') return ok({ automations: [] })
    if (command === 'orchestration send') {
      if (failing) throw new Error('down')
      sent.push({ to: args[args.indexOf('--to') + 1], body: args[args.indexOf('--body') + 1] })
      return ok({})
    }
    throw new Error(command)
  }
  const run = (now = NOW) => itemCheck(['--self', 'Janitor'], { now, home, dataDir, exec }) as Promise<any>
  const set = (sql: string) => {
    const d = new DatabaseSync(join(dataDir, 'bot-items.sqlite'))
    d.exec(sql)
    d.close()
  }
  return { home, sent, calls, states, run, set, fail: (v: boolean) => (failing = v) }
}

test('a duplicate held by two bots is asked of one of them, so both cannot close theirs', () => {
  const asked = (status: string, first: string, second: string) => {
    const title = '[Ferry] Rebuild the ramp hinge'
    const pair = [
      item(2, { botId: second, status, title }),
      item(1, { botId: first, status, title, note: 'carried by item #2' }),
    ]
    return findings(pair, book, facts(), Date.now()).map((f) => f.item.number).sort()
  }
  for (const status of ['waiting', 'planned', 'working']) assert.deepEqual(asked(status, 'mason', 'wren'), [2], status)
  assert.deepEqual(asked('planned', 'mason', 'mason'), [1, 2])
})

test('off until the owner turns it on: nothing is read and nothing is sent', async () => {
  const c = computer({ on: false })
  assert.deepEqual(await c.run(), { on: false })
  assert.deepEqual(c.calls, [])
  rmSync(c.home, { recursive: true, force: true })
})

test('it asks each bot once about its own out-of-date items and leaves the waiting ones alone', async () => {
  const c = computer()
  const first = await c.run()
  assert.equal(c.sent.length, 1)
  assert.equal(c.sent[0].to, 'bot:Mason')
  const rows = c.sent[0].body.split('\n').filter((l) => l.startsWith('- '))
  assert.deepEqual(rows.map((l) => /^- #(\d+)/.exec(l)![1]), ['1', '2', '5', '10'])
  assert.match(rows[0], /PR o\/ferry#12 is merged/)
  assert.match(rows[1], /o\/ferry 0\.33\.0 is published; o\/ferry 0\.34\.0 is published/)
  assert.match(rows[2], /same work as Wren #4/)
  assert.match(rows[3], /wake-up/)
  assert.doesNotMatch(c.sent[0].body, /LEAK|Quill/)
  assert.ok(!c.calls.some((x) => /bot item|LEAK|Quill/.test(x)))
  assert.equal(first.line, '**Item check:** Nothing was closed since the last check. Asked 1 bot about 4 items.')

  // Days later, nothing new: nobody is asked again.
  const again = await c.run(NOW + 5 * 86400000)
  assert.equal(c.sent.length, 1)
  assert.match(again.line, /Nothing new to ask about/)

  // Something new finished for one item, and two were closed.
  c.set("update items set status = 'done' where number in (1, 2)")
  c.states[13] = 'MERGED'
  const later = await c.run(NOW + 6 * 86400000)
  assert.equal(c.sent.length, 2)
  assert.deepEqual(c.sent[1].body.split('\n').filter((l) => l.startsWith('- ')), ['- #3: PR o/ferry#13 is merged.'])
  assert.match(later.line, /Closed since the last check: \[Mason #1\]\(item:1\), \[Mason #2\]\(item:2\)\./)
  assert.match((await c.run(NOW + 7 * 86400000)).line, /Nothing was closed/)
  rmSync(c.home, { recursive: true, force: true })
})

test('a request that could not be sent is tried again, and said so', async () => {
  const c = computer()
  c.fail(true)
  assert.match((await c.run()).line, /Not checked: Mason could not be asked/)
  c.fail(false)
  await c.run()
  assert.equal(c.sent.length, 1)
  rmSync(c.home, { recursive: true, force: true })
})

test('the new rule fits, reaches an owner who edited their rules, and leaves the edits as they are', async () => {
  const home = mkdtempSync(join(tmpdir(), 'itemcheck-rules-'))
  const shipped = JSON.parse(readFileSync(join(BUNDLED, 'defaults.json'), 'utf8'))
  const rule = shipped.rules.find((r: any) => r.id === 'upkeep')
  assert.ok(rule.text.length <= RULE_MAX, String(rule.text.length))
  mkdirSync(join(home, '.orca', 'boatyard'), { recursive: true })
  const mine = { rules: { nextStep: 'My own closing rule.', review: 'My own review rule.' }, ownRules: ['My own extra rule.'] }
  const settings = join(home, '.orca', 'boatyard', 'settings.json')
  writeFileSync(settings, JSON.stringify(mine))
  const d = createDefaults({ home, probe: async () => true })
  await d.publish()
  const rules = readFileSync(join(d.paths.live, 'rules.md'), 'utf8')
  for (const line of [rule.text, 'My own closing rule.', 'My own review rule.', 'My own extra rule.']) assert.ok(rules.includes(`- ${line}`), line)
  assert.deepEqual(JSON.parse(readFileSync(settings, 'utf8')), mine)

  // Item check is off until a confirmed change, and the guide carries its command.
  assert.equal((await d.view()).itemCheck, false)
  await ((await d.plan({ key: 'itemCheck', value: true })) as any).exec()
  assert.equal((await d.view()).itemCheck, true)
  assert.match(readFileSync(join(d.paths.live, 'janitor.md'), 'utf8'), /live[\\/]janitor-items/)
  rmSync(home, { recursive: true, force: true })
})
