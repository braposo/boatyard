import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import { janitorLedger } from './janitorledger.mjs'
import { answerOf, dayOf, daysBefore, room, standing, trim } from './patterns.mjs'
import { rejection } from './savecheck.mjs'

// Made-up bots, items and messages. "Quill" is the made-up private bot.
const NOW = new Date(2027, 0, 20, 7, 0).getTime()
const DAY = 86400000
const TODAY = dayOf(NOW)
const ago = (n: number) => daysBefore(TODAY, n)
const entry = (over: object = {}) => ({ id: 'p1', bot: 'all', text: 'Steps were unclear', source: 'messages', days: [ago(1)], item: null, answer: null, ...over })
const item = (number: number, over: object = {}) => ({ number, title: `Suggestion ${number}`, createdAt: NOW, closed: false, status: 'needs_you', replies: [] as any[], ...over })

test('a pattern may be suggested on 3 days within 14, at once for an instruction or a figure', () => {
  const may = (e: object) => standing(entry(e), [], TODAY).may
  assert.equal(may({ days: [ago(2), ago(1)] }), false)
  assert.equal(may({ days: [ago(13), ago(2), ago(1)] }), true)
  assert.equal(may({ days: [ago(14), ago(2), ago(1)] }), false)
  assert.equal(may({ source: 'instruction' }), true)
  assert.equal(may({ source: 'figures' }), true)
})

test('rejected, open, not now and accepted ones are held back; one that comes back is not', () => {
  const at = (e: object, items: any[] = []) => standing(entry({ source: 'figures', ...e }), items, TODAY)
  assert.deepEqual([at({ answer: 'no', answeredOn: ago(200) }).status, at({ answer: 'no', answeredOn: ago(200) }).may], ['rejected', false])
  assert.equal(at({ item: 4 }, [item(4)]).status, 'suggested')
  assert.equal(at({ item: 4 }, [item(4, { closed: true })]).status, 'answer not read')
  assert.equal(at({ answer: 'later', answeredOn: ago(13) }).may, false)
  assert.equal(at({ answer: 'later', answeredOn: ago(14) }).may, true)
  assert.equal(at({ answer: 'yes', answeredOn: ago(1), days: [ago(5)] }).status, 'accepted')
  assert.equal(at({ answer: 'yes', answeredOn: ago(14), days: [ago(20)] }).status, 'held')
  assert.deepEqual([at({ answer: 'yes', answeredOn: ago(5), days: [ago(2)] }).status, at({ answer: 'yes', answeredOn: ago(5), days: [ago(2)] }).may], ['came back', true])
})

test('answers are read from the owner’s reply, and the limits count only action items', () => {
  const said = (...texts: string[]) => answerOf(item(1, { replies: texts.map((text) => ({ text, at: NOW })) }))?.answer ?? null
  assert.deepEqual([said('Yes'), said('No, leave it'), said('Not now'), said('Yes', 'no'), said('what would change?')], ['yes', 'no', 'later', 'no', null])
  assert.equal(answerOf(item(1, { status: 'canceled', closed: true }))?.answer, 'no')
  const reports = [item(1, { title: 'Daily report, 2027-01-20' }), item(2, { title: 'Cleanup, 20 January' })]
  assert.deepEqual(room([...reports, item(3), item(4)], TODAY), { left: 1, madeToday: 2, unanswered: 2 })
  assert.equal(room([5, 6, 7, 8, 9].map((n) => item(n, { createdAt: NOW - 3 * DAY })), TODAY).left, 0)
})

test('the ledger keeps 50, never drops an open one and drops rejected ones last', () => {
  const many = Array.from({ length: 60 }, (_, i) => entry({ id: `p${i}`, days: [ago(i)], ...(i === 59 ? { item: 4 } : {}), ...(i === 58 ? { answer: 'no', answeredOn: ago(1) } : {}) }))
  const { live, gone } = trim([...many, entry({ id: 'quiet', days: [ago(91)] })], [item(4)], TODAY)
  assert.equal(live.length, 50)
  const ids = live.map((e: any) => e.id)
  assert.ok(ids.includes('p59') && ids.includes('p58') && !ids.includes('p57') && gone.some((e: any) => e.id === 'quiet'))
})

test('a text with a private name, a secret or a copy of the owner’s words is refused', () => {
  const guard = { names: ['Quill'], messages: ['please stop asking me the same question twice', 'use the short title'] }
  const why = (t: string) => rejection(t, guard)
  assert.match(why('quill does this too')!, /private/)
  for (const s of [`token: abc123def456`, `ghp_${'a1'.repeat(12)}`, 'postgres://u:pw12345@host/db', 'a1B2'.repeat(10)]) assert.match(why(s)!, /secret/, s)
  for (const s of ['DATABASE_PASSWORD=Sup3rS3cret!', 'GITHUB_TOKEN=abc123def456', 'my-api-key: zz9plural', 'SECRET_ACCESS_KEY=onlyletters', `AIza${'b-'.repeat(17)}c`, 'q7Rk2mZp9xLc4vNt8bHd3sWf']) assert.match(why(s)!, /secret/, s)
  for (const s of ['Claude tokens: 200,000 a day', 'tokens: 436M this week', 'A secret is kept in settings', 'chat 1fea9a37-ee02-499b']) assert.equal(why(s), null, s)
  assert.match(why('They said: stop asking me the same question, again')!, /copies/)
  assert.match(why('Said to use the short title here')!, /copies/)
  assert.equal(why('Questions were repeated after an answer was given'), null)
})

function computer() {
  const home = mkdtempSync(join(tmpdir(), 'ledger-test-'))
  const [dataDir, bots] = [join(home, 'data'), join(home, '.orca', 'bots')]
  for (const d of [dataDir, join(home, '.orca', 'boatyard')]) mkdirSync(d, { recursive: true })
  for (const [slug, id, name] of [['janitor', 'b-j', 'Janitor'], ['mason', 'b-m', 'Mason'], ['quill', 'b-q', 'Quill']]) {
    mkdirSync(join(bots, slug), { recursive: true })
    writeFileSync(join(bots, slug, 'bot.json'), JSON.stringify({ id, name }))
  }
  writeFileSync(join(home, '.orca', 'boatyard', 'settings.json'), JSON.stringify({ privateBots: ['Quill'] }))
  const sql = (file: string, q: string, ...v: any[]) => {
    const d = new DatabaseSync(join(dataDir, file))
    if (v.length) d.prepare(q).run(...v)
    else d.exec(q)
    d.close()
  }
  sql('agent-session-domain.db', 'create table agent_session_records(session_id,record_json); create table journal_items(session_id,kind,message_role,payload_json); create table journal_rewind_checkpoints(session_id,cwd)')
  sql('orchestration.db', 'create table dispatch_contexts(id,creator_orca_session_id,assignee_orca_session_id,created_at)')
  sql('bot-work.sqlite', 'create table bot_work(dispatch_id,bot_id)')
  sql('bot-items.sqlite', 'create table items(uid,number,chat_id,owner_bot_id,status,closed_at,created_at,title); create table item_events(id integer primary key autoincrement,item_uid,kind,actor,data,created_at)')
  sql('agent-session-domain.db', 'insert into agent_session_records values (?,?)', 'm1', JSON.stringify({ provider: 'claude', providerHandleChain: [], location: { workspaceKind: 'folder', workspaceId: 'h-mason' }, launchDirectory: join(bots, 'mason') }))
  sql('agent-session-domain.db', 'insert into journal_items values (?,?,?,?)', 'm1', 'message', 'user', JSON.stringify({ observedAt: NOW - DAY, body: { role: 'user', typedBy: { by: 'host' }, blocks: [{ type: 'text', text: 'please stop asking me the same question twice' }] } }))
  sql('bot-items.sqlite', 'insert into items values (?,?,?,?,?,?,?,?)', 'u0', 1, 'm1', 'b-m', 'working', null, NOW - DAY, 'Work')
  const run = async () => JSON.stringify({ ok: true, result: { bots: [{ id: 'b-j', name: 'Janitor' }, { id: 'b-m', name: 'Mason' }, { id: 'b-q', name: 'Quill' }] } })
  const go = (...argv: string[]) => janitorLedger([...argv, '--self', 'Janitor'], { now: NOW, run, home, dataDir }) as any
  const text = (t: string) => {
    const f = join(home, 'text.md')
    writeFileSync(f, t)
    return f
  }
  const add = (number: number) => sql('bot-items.sqlite', 'insert into items values (?,?,?,?,?,?,?,?)', `u${number}`, number, 'jc', 'b-j', 'needs_you', null, NOW, `Suggestion ${number}`)
  const reply = (number: number, t: string) => sql('bot-items.sqlite', 'insert into item_events(item_uid,kind,actor,data,created_at) values (?,?,?,?,?)', `u${number}`, 'commented', JSON.stringify({ kind: 'owner' }), JSON.stringify({ text: t }), NOW)
  return { home, go, text, add, reply, ledger: () => readFileSync(join(home, '.orca', 'boatyard', 'janitor', 'ledger.json'), 'utf8'), clean: () => rmSync(home, { recursive: true, force: true }) }
}

test('a whole round: seen on three days, suggested once, rejected for good, and nothing unsafe stored', async () => {
  const c = computer()
  const propose = ['propose', '--id', 'p1', '--title', 'Ask once', '--ask', 'Change this?']
  try {
    const unsafe = ['please stop asking me the same question twice', 'Quill asks twice', 'password = hunter2000']
    for (const t of unsafe) await assert.rejects(c.go('seen', '--file', c.text(t), '--bot', 'Mason', '--source', 'messages'), { code: 'stop' })
    await assert.rejects(c.go('seen', '--file', c.text('Fine'), '--bot', 'Quill', '--source', 'messages'), /no bot with that name/)
    const first = await c.go('seen', '--file', c.text('Questions get repeated'), '--bot', 'mason', '--source', 'messages', '--on', ago(2))
    assert.deepEqual([first.id, first.bot, first.maySuggest], ['p1', 'Mason', false])
    await assert.rejects(c.go(...propose, '--file', c.text('Change')), /Do not suggest it/)
    await c.go('seen', '--id', 'p1', '--on', ago(1))
    assert.equal((await c.go('seen', '--id', 'p1')).maySuggest, true)
    assert.equal((await c.go('seen', '--id', 'p1')).days, 3) // the same day counts once
    for (const bad of [ago(31), daysBefore(TODAY, -1), '2027-02-30']) await assert.rejects(c.go('seen', '--id', 'p1', '--on', bad), { code: 'stop' })
    await assert.rejects(c.go(...propose, '--file', c.text('stop asking me the same question twice')), /copies/)
    assert.equal((await c.go(...propose, '--file', c.text('Ask once and note the answer'))).ok, true)
    for (const [flag, value] of [['--title', 'Quill again'], ['--ask', 'Set DB_PASSWORD=abc123def456?']]) {
      const unsafe = [...propose]
      unsafe[unsafe.indexOf(flag) + 1] = value
      await assert.rejects(c.go(...unsafe, '--file', c.text('Fine')), { code: 'stop' })
    }
    c.add(7)
    await c.go('record', '--id', 'p1', '--item', '7')
    await assert.rejects(c.go('record', '--id', 'p1', '--item', '1'), /not an open action item/)
    await assert.rejects(c.go('answer', '--id', 'p1', '--is', 'yes'), /has not answered/)
    await assert.rejects(c.go(...propose, '--file', c.text('Again')), /item 7 is open/)
    c.reply(7, 'No')
    const shown = await c.go('show')
    assert.deepEqual([shown.patterns[0].status, shown.patterns[0].maySuggest, shown.newActionItems.left], ['rejected', false, 2])
    assert.equal((await c.go('seen', '--id', 'p1')).maySuggest, false)
    assert.doesNotMatch(c.ledger(), /quill|hunter|same question/i)
  } finally {
    c.clean()
  }
})
