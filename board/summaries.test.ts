import { DatabaseSync } from 'node:sqlite'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { assert, test } from 'orca/testing'
import { createDefaults } from './defaults.mjs'
import { janitorMemory } from './janitormemory.mjs'
import { REPORT_MAX_CHARS, due, endOf, parentOf, partsOf, runPeriod, stamp, weekOf } from './summaries.mjs'

// Made-up bots and messages. "Quill" is the made-up private bot.
const DAY = 86400000
const at = (day: string, h = 7) => Date.parse(`${day}T0${h}:00`)
const none = { daily: [], weekly: [], monthly: [], quarterly: [], yearly: [] }

test('weeks run Monday to Sunday and each belongs to one month', () => {
  assert.deepEqual([weekOf('2027-01-03'), weekOf('2027-01-04'), weekOf('2026-12-31')], ['2026-W53', '2027-W01', '2026-W53'])
  assert.deepEqual([parentOf('weekly', '2026-W53'), parentOf('monthly', '2026-12'), parentOf('quarterly', '2026-Q4')], ['2026-12', '2026-Q4', '2026'])
  assert.deepEqual([partsOf('weekly', '2027-W01')[0], partsOf('weekly', '2027-W01')[6]], ['2027-01-04', '2027-01-10'])
  assert.deepEqual(partsOf('monthly', '2026-12'), ['2026-W49', '2026-W50', '2026-W51', '2026-W52', '2026-W53'])
  assert.equal(endOf('yearly', '2026'), '2027-01-03')
})

test('a summary is due once its period has ended, after the level below, and notes what is missing', () => {
  const daily = ['2026-12-28', '2026-12-30']
  assert.deepEqual(due({ ...none, daily }, '2027-01-03'), [])
  const [week] = due({ ...none, daily }, '2027-01-04') as any
  assert.deepEqual([week.period, week.from, week.missing.length], ['2026-W53', daily, 5])
  assert.deepEqual(due({ ...none, daily }, '2027-02-01').map((d: any) => d.level), ['weekly'])
  assert.deepEqual(due({ ...none, daily, weekly: ['2026-W53'] }, '2027-01-04').map((d: any) => d.period), ['2026-12'])
  assert.deepEqual(due({ ...none, monthly: ['2026-10'] }, '2027-01-04').map((d: any) => [d.level, d.period]), [['quarterly', '2026-Q4']])
  assert.deepEqual(due({ ...none, quarterly: ['2026-Q4'] }, '2027-01-04').map((d: any) => [d.level, d.period]), [['yearly', '2026']])
})

test('days a later run covered after a missed one are not missing', async () => {
  const c = computer()
  try {
    await c.save('2027-01-04', 'First day')
    await c.save('2027-01-12', 'The missed week')
    await c.go(at('2027-01-12'), 'save', '--level', 'weekly', '--period', '2027-W01', '--file', c.text('The week'))
    const text = readFileSync(join(c.dir, 'weekly', '2027-W01.md'), 'utf8')
    assert.match(text, /^2027-W01, made from 7 of 7\.\n/)
    assert.doesNotMatch(text, /Missing/)
  } finally {
    c.clean()
  }
})

test('a missed run is covered from the last saved day, messages 7 days back at most', () => {
  const now = at('2027-01-20')
  const first = runPeriod(null, now)
  assert.deepEqual([first.since, first.until, first.days, first.figuresOnly], ['2027-01-19T07:00', '2027-01-20T07:00', [], null])
  const three = runPeriod(at('2027-01-17'), now)
  assert.deepEqual([three.since, three.messagesSince, three.days.length, three.days[0].until, three.days.at(-1)!.until], ['2027-01-17T07:00', '2027-01-17T07:00', 4, '2027-01-18T00:00', '2027-01-20T07:00'])
  const twelve = runPeriod(at('2027-01-08'), now)
  assert.deepEqual([twelve.messagesSince, twelve.figuresOnly], ['2027-01-13T07:00', { since: '2027-01-08T07:00', until: '2027-01-13T07:00' }])
  const long = runPeriod(now - 90 * DAY, now)
  assert.ok(long.gapOlderThan30 && Date.parse(long.since) >= now - 30 * DAY)
})

function computer() {
  const home = mkdtempSync(join(tmpdir(), 'memory-test-'))
  const [dataDir, bots, dir] = [join(home, 'data'), join(home, '.orca', 'bots'), join(home, '.orca', 'boatyard', 'janitor')]
  for (const d of [dataDir, join(home, '.orca', 'boatyard')]) mkdirSync(d, { recursive: true })
  for (const [slug, id, name] of [['janitor', 'b-j', 'Janitor'], ['quill', 'b-q', 'Quill']]) {
    mkdirSync(join(bots, slug), { recursive: true })
    writeFileSync(join(bots, slug, 'bot.json'), JSON.stringify({ id, name }))
  }
  writeFileSync(join(home, '.orca', 'boatyard', 'settings.json'), JSON.stringify({ privateBots: ['Quill'] }))
  const db = (file: string, q: string) => {
    const d = new DatabaseSync(join(dataDir, file))
    d.exec(q)
    d.close()
  }
  db('agent-session-domain.db', 'create table agent_session_records(session_id,record_json); create table journal_items(session_id,kind,message_role,payload_json); create table journal_rewind_checkpoints(session_id,cwd)')
  db('orchestration.db', 'create table dispatch_contexts(id,creator_orca_session_id,assignee_orca_session_id,created_at)')
  db('bot-work.sqlite', 'create table bot_work(dispatch_id,bot_id)')
  db('bot-items.sqlite', 'create table items(uid,number,chat_id,owner_bot_id,status,closed_at,created_at,title); create table item_events(id integer primary key autoincrement,item_uid,kind,actor,data,created_at)')
  db('bot-items.sqlite', `insert into items values ('u1',1,null,'b-j','needs_you',null,0,'Daily report, x'); insert into item_events(item_uid,kind,actor,data,created_at) values ('u1','commented','{"kind":"owner"}','{"text":"why is the weekly total so much higher now"}',0)`)
  const run = async () => JSON.stringify({ ok: true, result: { bots: [{ id: 'b-j', name: 'Janitor' }, { id: 'b-q', name: 'Quill' }] } })
  const go = (now: number, ...argv: string[]) => janitorMemory([...argv, '--self', 'Janitor'], { now, run, home, dataDir }) as any
  const publishedStart = async (now: number) => {
    const defaults = createDefaults({ home, execPath: process.execPath, probe: async () => true })
    const live = await defaults.publish()
    const script = pathToFileURL(join(live, 'janitor', 'board', 'janitormemory.mjs')).href
    const published = await import(script)
    return published.janitorMemory(['start', '--self', 'Janitor'], { now, run, home, dataDir })
  }
  const text = (t: string) => {
    const f = join(home, 'text.md')
    writeFileSync(f, t)
    return f
  }
  const save = (day: string, body: string) => go(at(day), 'save', '--level', 'daily', '--until', stamp(at(day)), '--file', text(body))
  return { dir, go, publishedStart, text, save, clean: () => rmSync(home, { recursive: true, force: true }) }
}

test('saving: size and content checks, weekly after its week, and loading only the latest of each', async () => {
  const c = computer()
  try {
    const first = await c.publishedStart(at('2027-01-04'))
    assert.deepEqual([first.period.since, first.summaries], ['2027-01-03T07:00', []])
    for (const [body, why] of [['x '.repeat(2100), /Too long/], ['Quill was busy', /private bot/], ['api key: abc123xyz789', /secret/], ['Asked why is the weekly total so much higher', /copies/]] as const) {
      await assert.rejects(c.save('2027-01-04', body), why)
    }
    assert.ok(!existsSync(join(c.dir, 'daily')))
    await assert.rejects(c.go(at('2027-01-04'), 'check', '--file', c.text('Quill again')), /private bot/)
    await assert.rejects(c.go(at('2027-01-04'), 'check', '--file', c.text('a'.repeat(REPORT_MAX_CHARS + 1))), /Too long for an item description/)
    assert.deepEqual(await c.go(at('2027-01-04'), 'check', '--file', c.text('a'.repeat(REPORT_MAX_CHARS))), { ok: true })
    assert.deepEqual(await c.go(at('2027-01-04'), 'check', '--file', c.text('A quiet day')), { ok: true })

    await c.save('2027-01-04', 'First day, rewritten later')
    await c.save('2027-01-04', 'First day')
    await c.save('2027-01-06', 'Third day')
    assert.match(readFileSync(join(c.dir, 'daily', '2027-01-06.md'), 'utf8'), /^Period: 2027-01-04T07:00 to 2027-01-06T07:00\n\nThird day\n$/)
    const weekly = () => c.go(at('2027-01-11'), 'save', '--level', 'weekly', '--period', '2027-W01', '--file', c.text('The week'))
    await assert.rejects(c.go(at('2027-01-10'), 'save', '--level', 'weekly', '--period', '2027-W01', '--file', c.text('Early')), /not due/)
    const start = await c.publishedStart(at('2027-01-11'))
    assert.deepEqual([start.period.since, start.due[0].period], ['2027-01-06T07:00', '2027-W01'])
    assert.deepEqual((await c.go(at('2027-01-11'), 'sources', '--period', '2027-W01')).sources.map((s: any) => s.name), ['2027-01-04', '2027-01-06'])
    await weekly()
    assert.match(readFileSync(join(c.dir, 'weekly', '2027-W01.md'), 'utf8'), /made from 3 of 7\. Missing: 2027-01-07, /)
    await assert.rejects(weekly(), /not due/)
    const later = await c.go(at('2027-01-12'), 'start')
    assert.deepEqual(later.summaries.map((s: any) => [s.level, s.name]), [['daily', '2027-01-06'], ['weekly', '2027-W01']])
    await assert.rejects(c.go(at('2027-01-12'), 'save', '--level', 'daily', '--until', '2027-01-09T07:00', '--file', c.text('Old')), /--until/)
  } finally {
    c.clean()
  }
})
