import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { assert, test } from 'orca/testing'
import { DAY_MS, MAX_HEAVY, MAX_STUCK, OUTSIDE, PRIVATE, UNKNOWN, addUsage, chooseLogs, encodePath, parseArgs, placeChats, slugOfLogDir, splitBots, summarise, toJson, toText, turnTimes, union, usageRow } from './collect.mjs'
import { collect } from './collectread.mjs'

// Synthetic data only. "Quill" is the made-up private bot, and SECRET marks text that must never come out.
const NOW = Date.parse('2027-01-20T12:00:00Z')
const HOUR = 3600000
const MIN = 60000
const ago = (ms: number) => NOW - ms

test('a period: hours, days, today, local dates, and refusals', () => {
  assert.deepEqual(parseArgs([], NOW), { since: ago(DAY_MS), until: NOW, bot: null, self: null, json: false })
  assert.equal(parseArgs(['--since', '7d'], NOW).since, ago(7 * DAY_MS))
  assert.equal(parseArgs(['--since', 'today'], NOW).since, new Date(2027, 0, 20).getTime())
  assert.equal(parseArgs(['--since', '2027-01-18', '--until', '2027-01-19'], NOW).until, new Date(2027, 0, 19).getTime())
  for (const bad of [['--since', 'soon'], ['--since', '31d'], ['--since', '1h', '--until', '2027-01-18'], ['--until', '2027-02-01'], ['--what'], ['--bot']]) assert.throws(() => parseArgs(bad, NOW), { code: 'stop' })
})

test('private bots: found by any case, and anything unclear stops the run without naming the bot', () => {
  const folders = [{ slug: 'quill', id: 'b-q', name: 'Quill' }, { slug: 'mason', id: 'b-m', name: 'Mason' }, { slug: 'broken', id: null, name: null }]
  const listed = [{ id: 'b-q', name: 'Quill' }, { id: 'b-m', name: 'Mason' }]
  const { kept, privateIds, bySlug } = splitBots(folders, listed, ['quill '])
  assert.deepEqual([...kept.keys()], ['b-m'])
  assert.deepEqual([...privateIds], ['b-q'])
  assert.deepEqual([bySlug.get('quill'), bySlug.get('mason'), bySlug.get('broken')], [PRIVATE, 'b-m', UNKNOWN])
  for (const names of [['Nobody'], [''], [7], 'Quill', null]) {
    assert.throws(() => splitBots(folders, listed, names as any), (e: any) => e.code === 'stop' && !/nobody|quill/i.test(e.message))
  }
  // Listed, but its folder is not known, so its logs could not be recognised.
  assert.throws(() => splitBots([], listed, ['Quill']), { code: 'stop' })
})

const world = { bySlug: new Map([['quill', PRIVATE], ['mason', 'b-m'], ['mason-2', 'b-m2']]), privateIds: new Set(['b-q']), kept: new Map([['b-m', {}], ['b-m2', {}]]), dispatches: [] as any[], itemChats: [] as any[], privateCwd: [] as string[] }
const home = (id: string, workspace: string, slug: string | null) => ({ id, workspace, kind: 'folder', slug })
const tree = (id: string) => ({ id, workspace: 'w', kind: 'git-worktree', slug: null })

test('a chat belongs to the bot whose home it is in, or that started it; a private step anywhere wins', () => {
  const p = placeChats({
    ...world,
    chats: [home('m1', 'h1', 'mason'), home('m2', 'h1', null), home('q1', 'h2', 'quill'), home('q2', 'h2', null), home('lost', 'h3', null), home('plain', 'h4', ''), ...['w1', 'w2', 'qw1', 'qw2', 'free', 'orphan', 'orphan2', 'qwork', 'qitem', 'qcwd', 'mitem', 'goneq'].map(tree)],
    dispatches: [
      { creator: 'm1', assignee: 'w1', botId: null }, { creator: 'w1', assignee: 'w2', botId: null },
      { creator: 'q1', assignee: 'qw1', botId: null }, { creator: 'qw1', assignee: 'qw2', botId: null },
      { creator: null, assignee: 'orphan', botId: null }, { creator: 'deleted', assignee: 'orphan2', botId: 'b-m' },
      { creator: 'deleted', assignee: 'qwork', botId: 'b-q' }, { creator: 'deleted-q', assignee: 'goneq', botId: null }
    ],
    itemChats: [{ chat: 'qitem', botId: 'b-q' }, { chat: 'mitem', botId: 'b-m' }, { chat: 'deleted-q', botId: 'b-q' }],
    privateCwd: ['qcwd']
  })
  assert.deepEqual(Object.fromEntries(p), {
    m1: 'b-m', m2: 'b-m', q1: PRIVATE, q2: PRIVATE, lost: UNKNOWN, plain: OUTSIDE, w1: 'b-m', w2: 'b-m', qw1: PRIVATE, qw2: PRIVATE,
    free: OUTSIDE, orphan: UNKNOWN, orphan2: 'b-m', qwork: PRIVATE, qitem: PRIVATE, qcwd: PRIVATE, mitem: 'b-m', goneq: PRIVATE
  })
})

test('logs are chosen by name: private and unclear ones are never opened', () => {
  const root = 'C:\\Users\\x\\.orca\\bots'
  const at = (slug: string) => `C--Users-x--orca-bots-${slug}`
  assert.equal(encodePath(root), 'c--users-x--orca-bots')
  assert.equal(slugOfLogDir(at('mason-2'), root, ['mason', 'mason-2']), 'mason-2')
  assert.equal(slugOfLogDir(at('mason-proof'), root, ['mason', 'mason-2']), 'mason')
  assert.equal(slugOfLogDir(at('deleted'), root, ['mason']), null)
  assert.equal(slugOfLogDir('C--code', root, ['mason']), '')
  const files = [[at('quill'), 'a'], [at('quill-sub'), 'b'], [at('mason'), 'c'], [at('deleted'), 'd'], ['C--code', 'qw'], ['C--code', 'unrecorded'], ['C--code', 'known'], ['C--other', 'free']].map(([dir, chat]) => ({ path: chat, dir, chat }))
  const { open, unplaced } = chooseLogs({ files, handles: new Map([['qw', ['o1']], ['known', ['o2']]]), places: new Map([['o1', PRIVATE], ['o2', 'b-m2']]), bySlug: world.bySlug, botsRoot: root })
  assert.deepEqual(open.map((f: any) => [f.chat, f.owner]), [['c', 'b-m'], ['known', 'b-m2'], ['free', OUTSIDE]])
  // "unrecorded" shares a folder with a private bot's worker, so it could be one of its own.
  assert.deepEqual(unplaced.map((f: any) => f.chat), ['d', 'unrecorded'])
})

const answer = (id: string, at: number, tokens: number, extra: any = {}) =>
  JSON.stringify({ type: 'assistant', timestamp: new Date(at).toISOString(), requestId: `r-${id}`, cwd: extra.cwd ?? '/code', message: { id, content: [{ type: 'text', text: 'SECRET "usage"' }], usage: { input_tokens: 1, cache_read_input_tokens: tokens - 11, cache_creation_input_tokens: 0, output_tokens: extra.out ?? 10 } } })

test('overlapping time counts once, and one answer written on several lines counts once', () => {
  assert.equal(union([[0, 10], [5, 12], [20, 30], [21, 22]]), 22)
  assert.equal(union([]), 0)
  const by = new Map()
  for (const [line, chat] of [[answer('m', NOW, 111, { out: 1 }), 'a'], [answer('m', NOW, 120, { out: 19 }), 'a'], [answer('m', NOW, 120, { out: 19 }), 'resumed']]) addUsage(by, usageRow(line), chat, 'b-m')
  assert.deepEqual([...by.values()].map((r: any) => [r.chat, r.tokens]), [['a', 129]])
  for (const odd of ['{"type":"assistant"', '{"type":"user","x":"assistant"}', '{"type":"assistant","message":{"id":"x"}}']) assert.equal(usageRow(odd), null)
})

test('turn times: waits for the owner come out, unfinished turns stay out, and a change needs enough turns', () => {
  const window = { since: ago(10 * HOUR), until: NOW }
  const t = (endedAgo: number, sec: number, more: any = {}) => ({ chat: 'c', start: ago(endedAgo) - sec * 1000, end: ago(endedAgo), finished: true, waits: [], ...more })
  const end = ago(HOUR)
  // Ten minutes long. Two overlapping waits cover 7 of them; one began before the turn, one is another turn's.
  const waited = t(HOUR, 600, { chat: 'slow', waits: [[end - 480000, end - 120000], [end - 300000, end - 60000], [end - 900000, end - 600000], [end + 1000, end + 2000]] })
  const one = turnTimes([waited, t(HOUR, 20), t(HOUR, 40), t(HOUR, 9000, { finished: false }), t(HOUR, 9000, { waits: [[end - 5000, null]] })], window, true)
  assert.deepEqual([one.turns, one.skipped, one.typicalSeconds, one.slowestSeconds, one.slowestChat, one.trend], [3, 2, 40, 180, 'slow', null])
  // Never answered, asked 40 hours ago: only the turn it was asked in is left out, not the chat's later ones.
  const open = [[ago(40 * HOUR), null]]
  const later = [t(3 * HOUR, 30, { waits: open }), t(2 * HOUR, 40, { waits: open }), t(HOUR, 50, { waits: open })]
  assert.deepEqual([turnTimes(later, window, true).turns, turnTimes(later, window, true).skipped], [3, 0])
  const asked = turnTimes([t(40 * HOUR - 60000, 120, { waits: open }), ...later], { since: ago(48 * HOUR), until: NOW }, true)
  assert.deepEqual([asked.turns, asked.skipped, asked.typicalSeconds], [3, 1, 40])
  const many = (n: number, sec: number, endedAgo: number) => Array.from({ length: n }, () => t(endedAgo, sec))
  const trend = (now: number, was: number, n = 10, back = true) => turnTimes([...many(n, now, HOUR), ...many(10, was, 11 * HOUR), ...many(50, 9999, 21 * HOUR)], window, back)
  assert.deepEqual([trend(60, 40).trend, trend(40, 60).trend, trend(60, 55).trend], ['longer', 'shorter', 'same'])
  // A quarter of the earlier time, the same in both directions.
  assert.deepEqual([trend(80, 100).trend, trend(75, 100).trend, trend(120, 100).trend, trend(125, 100).trend], ['same', 'shorter', 'same', 'longer'])
  assert.equal(trend(12, 6).trend, 'same') // double, but only six seconds
  assert.equal(trend(60, 40, 9).trend, null)
  const short = trend(60, 40, 10, false)
  assert.deepEqual([short.trend, short.earlierTurns, short.earlierTypicalSeconds], [null, null, null])
  assert.deepEqual(turnTimes([], window, true), { turns: 0, skipped: 0 })
})

// ---- a whole made-up computer ----
function computer({ settings = { privateBots: ['Quill'] } as any } = {}) {
  const homeDir = mkdtempSync(join(tmpdir(), 'collect-'))
  const dataDir = join(homeDir, 'data')
  const botsRoot = join(homeDir, '.orca', 'bots')
  for (const [slug, id, name] of [['mason', 'b-m', 'Mason'], ['quill', 'b-q', 'Quill'], ['idle', 'b-i', 'Idler']]) {
    mkdirSync(join(botsRoot, slug), { recursive: true })
    writeFileSync(join(botsRoot, slug, 'bot.json'), JSON.stringify({ id, name }))
  }
  writeFileSync(join(botsRoot, 'mason', 'MEMORY.md'), 'x'.repeat(5000))
  mkdirSync(join(homeDir, '.orca', 'boatyard'), { recursive: true })
  if (settings !== null) writeFileSync(join(homeDir, '.orca', 'boatyard', 'settings.json'), typeof settings === 'string' ? settings : JSON.stringify(settings))
  mkdirSync(dataDir)
  const db = (file: string, sql: string, rows: [string, any[][]][]) => {
    const d = new DatabaseSync(join(dataDir, file))
    d.exec(sql)
    for (const [table, values] of rows) for (const v of values) d.prepare(`insert into ${table} values (${v.map(() => '?').join(',')})`).run(...v)
    d.close()
  }
  const record = (id: string, kind: string, workspaceId: string, launchDirectory?: string) => [id, JSON.stringify({ provider: 'claude', location: { workspaceKind: kind, workspaceId }, launchDirectory, conversationName: 'SECRET', lastTurn: { prompt: 'SECRET' }, providerHandleChain: [{ handle: { sessionId: `cl-${id}` } }] })]
  const turn = (id: string, start: number, end: number | null, state = 'completed') => [id, 'turn', state, end, JSON.stringify({ body: { startedAt: start, outcome: 'success', text: 'SECRET' } })]
  const wait = (id: string, asked: number, answered: number) => [id, 'approval', 'resolved', null, JSON.stringify({ observedAt: asked, body: { title: 'SECRET', resolution: { resolvedAt: answered } } })]
  db('agent-session-domain.db', 'create table agent_session_records(session_id,record_json); create table journal_items(session_id,kind,lifecycle_state,turn_completed_at real,payload_json); create table journal_rewind_checkpoints(session_id,cwd); create table journal_chat_state(session_id,last_activity_at)', [
    ['agent_session_records', [record('m1', 'folder', 'h1', join(botsRoot, 'mason')), record('q1', 'folder', 'h2', join(botsRoot, 'quill')), record('w1', 'git-worktree', 't1'), record('w2', 'git-worktree', 't2'), record('qw', 'git-worktree', 't3'), record('free', 'git-worktree', 't4')]],
    ['journal_items', [
      turn('m1', ago(2 * HOUR), ago(HOUR)), turn('w1', ago(100 * MIN), ago(40 * MIN)), turn('w2', ago(100 * MIN), ago(40 * MIN)),
      turn('m1', ago(25 * HOUR), ago(23.5 * HOUR)), turn('m1', ago(5 * MIN), null, 'running'), turn('m1', ago(3 * DAY_MS), ago(2 * DAY_MS)),
      turn('q1', ago(10 * HOUR), ago(3 * HOUR)), turn('qw', ago(10 * HOUR), ago(3 * HOUR)), turn('free', ago(30 * MIN), ago(20 * MIN)),
      wait('m1', ago(110 * MIN), ago(70 * MIN)), wait('q1', ago(9 * HOUR), ago(4 * HOUR))
    ]]
  ])
  const day = (ms: number) => new Date(ago(ms)).toISOString().slice(0, 19).replace('T', ' ')
  db('orchestration.db', 'create table dispatch_contexts(id,creator_orca_session_id,assignee_orca_session_id,status,created_at); create table worker_dispatches(dispatch_id,state)', [
    ['dispatch_contexts', [['d1', 'orca_session_id:m1', 'orca_session_id:w1', 'completed', day(100 * MIN)], ['d2', 'orca_session_id:m1', 'orca_session_id:w2', 'failed', day(100 * MIN)], ['dq', 'orca_session_id:q1', 'orca_session_id:qw', 'failed', day(HOUR)]]],
    ['worker_dispatches', [['d1', 'succeeded'], ['d2', 'failed'], ['dq', 'failed']]]
  ])
  db('bot-work.sqlite', 'create table bot_work(dispatch_id,bot_id)', [['bot_work', [['d1', 'b-m']]]])
  const item = (n: number, bot: string, status: string, active: number, snoozed: number | null = null) => [`i${n}`, n, bot, status === 'done' ? null : `chat${n}`, status, ago(active + HOUR), ago(active), snoozed, null, 'SECRET']
  const event = (n: number, kind: string, at: number, data: any) => [`e${n}${kind}${at}`, `i${n}`, kind, JSON.stringify({ ...data, text: 'SECRET' }), ago(at)]
  db('bot-items.sqlite', 'create table items(uid,number,owner_bot_id,chat_id,status,created_at,last_activity_at,snoozed_until,wait_event,title); create table item_events(id,item_uid,kind,data,created_at); create table item_links(item_uid,kind,ref)', [
    ['items', [item(1, 'b-m', 'done', HOUR), item(2, 'b-m', 'needs_you', 4 * DAY_MS), item(3, 'b-m', 'needs_you', 4 * DAY_MS, NOW + HOUR), item(4, 'b-m', 'working', 2 * DAY_MS), item(5, 'b-m', 'planned', 6 * DAY_MS), item(6, 'b-m', 'planned', 8 * DAY_MS), item(9, 'b-q', 'needs_you', 30 * DAY_MS)]],
    ['item_events', [
      event(1, 'made', 3 * HOUR, { status: 'planned' }), event(1, 'status', 2 * HOUR, { from: 'working', to: 'needs_you' }), event(1, 'status', 90 * MIN, { from: 'needs_you', to: 'needs_you' }),
      event(1, 'status', 80 * MIN, { from: 'needs_you', to: 'done' }), event(1, 'status', 70 * MIN, { from: 'done', to: 'working' }), event(1, 'status', HOUR, { from: 'working', to: 'done' }),
      event(2, 'status', 4 * DAY_MS, { from: 'working', to: 'needs_you' }), event(9, 'made', HOUR, { status: 'needs_you' }), event(9, 'status', HOUR, { from: 'needs_you', to: 'done' })
    ]]
  ])
  const logs = join(homeDir, '.claude', 'projects')
  const log = (dir: string, name: string, lines: string[], mtime = NOW) => {
    const file = join(logs, dir, name)
    mkdirSync(join(file, '..'), { recursive: true })
    writeFileSync(file, lines.join('\n') + '\n')
    utimesSync(file, mtime / 1000, mtime / 1000)
  }
  const masonLogs = join(botsRoot, 'mason').replace(/[^A-Za-z0-9]/g, '-')
  log(masonLogs, 'cl-m1.jsonl', [answer('a1', ago(HOUR), 25e6), answer('a1', ago(HOUR), 25e6), answer('a2', ago(2 * DAY_MS), 9e6), answer('a3', ago(HOUR), 7e6, { cwd: join(botsRoot, 'quill') })])
  log('code-t1', 'cl-w1.jsonl', [answer('b1', ago(HOUR), 4e6)])
  log('code-t1', join('cl-w1', 'subagents', 'agent-1.jsonl'), [answer('b2', ago(HOUR), 1e6)])
  log('code-t4', 'cl-free.jsonl', [answer('c1', ago(HOUR), 2e6)])
  log('code-t3', 'cl-qw.jsonl', [answer('q1', ago(HOUR), 90e6)])
  log(join(botsRoot, 'quill').replace(/[^A-Za-z0-9]/g, '-'), 'cl-q1.jsonl', [answer('q2', ago(HOUR), 90e6)])
  const asked: string[] = []
  const answers: Record<string, any> = {
    'bot list': { bots: [{ id: 'b-m', name: 'Mason' }, { id: 'b-q', name: 'Quill' }, { id: 'b-i', name: 'Idler' }] },
    'automations list': { automations: [{ id: 'auto-m', bot: { botId: 'b-m' }, prompt: 'SECRET' }, { id: 'auto-q', bot: { botId: 'b-q' }, prompt: 'SECRET' }] },
    'automations runs': { runs: [{ status: 'completed', createdAt: ago(HOUR) }, { status: 'dispatch_failed', createdAt: ago(HOUR) }, { status: 'dispatch_failed', createdAt: ago(3 * DAY_MS) }] },
    'account list': { rateLimits: { claude: { provider: 'claude', status: 'ok', session: null, weekly: { usedPercent: 95, resetsAt: NOW + DAY_MS } } } },
    'workspace cleanup': { rows: [{ worktreeId: 't1', evaluation: { action: 'remove' } }, { worktreeId: 't3', evaluation: { action: 'remove' } }, { worktreeId: 't9', evaluation: { action: 'keep' } }] }
  }
  const run = async (args: string[]) => {
    asked.push(args.join(' '))
    const a = answers[args.slice(0, 2).join(' ')]
    if (!a) throw Object.assign(new Error('cli_failed'), { code: 'cli_failed' })
    return JSON.stringify({ ok: true, result: a })
  }
  return { homeDir, dataDir, asked, answers, go: (...argv: string[]) => collect(argv, { now: NOW, run, home: homeDir, dataDir } as any), clean: () => rmSync(homeDir, { recursive: true, force: true }) }
}

test('a whole run: figures per bot, stuck items, health, and nothing of the private bot or any chat text', async () => {
  const c = computer()
  try {
    const before = readdirSync(c.dataDir)
    const { summary } = await c.go()
    const mason = summary.bots.find((b: any) => b.bot === 'Mason')
    // Own hour (120 to 60 min ago) overlapped by two workers (100 to 40): 80 min once. Plus 30 min of
    // the turn that began before the period, and 5 min still running.
    assert.equal(mason.workingMinutes, 80 + 30 + 5)
    assert.equal(mason.agentMinutes, 60 + 60 + 60 + 30 + 5)
    assert.deepEqual([mason.done, mason.opened, mason.neededYou, mason.needsYouNow], [1, 1, 1, 2]) // done twice is one item; needs you again is not a move
    assert.deepEqual([mason.workers, mason.workersFailed, mason.automationRuns, mason.automationsFailed], [2, 1, 2, 1])
    assert.equal(mason.claudeTokens, 30e6)
    // Mason's own finished turns: an hour less a 40 minute approval, and 90 minutes ending in the period.
    assert.deepEqual([mason.ownTurnTimes.turns, mason.ownTurnTimes.typicalSeconds, mason.ownTurnTimes.slowestSeconds], [2, 55 * 60, 90 * 60])
    assert.deepEqual([mason.workerTurnTimes.turns, mason.workerTurnTimes.typicalSeconds], [2, 60 * 60])
    const none = summary.bots.find((b: any) => b.bot === 'Not tied to a bot')
    assert.deepEqual([none.claudeTokens, none.workingMinutes], [2e6, 10])
    assert.equal(summary.totals.claudeTokens, 32e6)
    assert.deepEqual(summary.idle, ['Idler'])
    // The short report's table has every bot, the idle one too, by tokens, and no other row.
    assert.equal(summary.totals.automationsFailed, 1)
    const text = toText(JSON.parse(toJson(summary)))
    assert.match(text, /32M Claude tokens, .*, 1 failed automation run\n/)
    assert.ok(text.endsWith('| Bot | Done | Waiting on you | Tokens |\n| --- | --- | --- | --- |\n| Mason | 1 | 2 | 30M, 93.8% |\n| Idler | 0 | 0 | 0, 0% |'))
    assert.match(text, /claude 95% \(high\)/)
    assert.match(toText({ ...summary, health: { ...summary.health, limits: [{ provider: 'codex', weeklyPercent: 100, resetsAt: null }] } }), /Weekly limits: codex 100% \(full\)/)
    assert.deepEqual(summary.health.stuck.map((s: any) => [s.number, s.status, s.days]), [[6, 'planned', 8], [2, 'needs_you', 4], [4, 'in_progress', 2]])
    assert.deepEqual(summary.health.heavyChats.map((h: any) => [h.chat, h.bot, h.tokens]), [['m1', 'Mason', 25e6]])
    assert.deepEqual([summary.health.limits[0].weeklyPercent, summary.health.workspacesToClean, summary.health.largeMemory[0].bytes], [95, 1, 5000])
    assert.ok(summary.notMeasured.some((n: string) => n === 'tokens of 1 Claude chat with no log')) // w2
    assert.ok(summary.notMeasured.includes('quality of the work'))
    const out = toJson(summary) + toText(JSON.parse(toJson(summary)))
    assert.doesNotMatch(out, /quill|b-q|secret|cl-q|"qw"/i)
    assert.ok(!c.asked.some((a) => a.includes('auto-q')))
    assert.deepEqual(readdirSync(c.dataDir), before)
  } finally {
    c.clean()
  }
})

test('a heavy Home Chat is marked, a heavy work chat is not, and only the chat list of a bot with one is asked', async () => {
  const c = computer()
  try {
    const heavy = async () => (await c.go()).summary
    // Orca does not answer: the mark is unknown, not no.
    const unknown = await heavy()
    assert.deepEqual(unknown.health.heavyChats.map((h: any) => [h.chat, h.home]), [['m1', null]])
    assert.ok(unknown.notMeasured.includes('which heavy chats are Home Chats'))

    c.answers['bot chats'] = { chats: [{ id: 'm1', home: true, title: 'SECRET' }, { id: 'm2', home: false, title: 'SECRET' }] }
    const home = await heavy()
    assert.deepEqual(home.health.heavyChats.map((h: any) => [h.chat, h.home]), [['m1', true]])
    assert.match(toText(home), /Heavy chats: 1: Mason Home Chat m1 \(/)
    assert.doesNotMatch(toJson(home) + toText(home), /SECRET/)

    c.answers['bot chats'] = { chats: [{ id: 'm2', home: true }, { id: 'm1', home: false }] }
    const work = await heavy()
    assert.deepEqual(work.health.heavyChats.map((h: any) => [h.chat, h.home]), [['m1', false]])
    assert.match(toText(work), /Heavy chats: 1: Mason m1 \(/)
    assert.ok(!work.notMeasured.includes('which heavy chats are Home Chats'))
    // Idle has no heavy chat and Quill is private: neither is ever asked about.
    assert.deepEqual([...new Set(c.asked.filter((a) => a.startsWith('bot chats')))], ['bot chats --bot Mason --json'])
  } finally {
    c.clean()
  }
})

test('one bot and another period; a private or unknown name is refused the same way', async () => {
  const c = computer()
  try {
    const { summary } = await c.go('--bot', 'mason', '--since', '3h')
    assert.deepEqual(summary.bots.map((b: any) => [b.bot, b.workingMinutes]), [['Mason', 85]])
    assert.equal(summary.totals, undefined)
    assert.equal(summary.overview, undefined)
    const said = await Promise.all(['Quill', 'Nobody'].map((n) => c.go('--bot', n).then(() => 'ran', (e: any) => e.message)))
    assert.equal(said[0], said[1])
    assert.match(said[0], /no bot with that name/)
  } finally {
    c.clean()
  }
})

test('the asking bot’s own items are left out of the stuck list, and nothing else changes', async () => {
  const c = computer()
  try {
    const all = (await c.go()).summary
    const { summary } = await c.go('--self', 'mason')
    assert.deepEqual([summary.health.stuck, summary.health.stuckTotal], [[], 0])
    assert.deepEqual([summary.bots, summary.totals], [all.bots, all.totals])
    await assert.rejects(c.go('--self', 'Quill'), /no bot with that name/)
  } finally {
    c.clean()
  }
})

test('no usable private list, or no bot list: it stops before reading anything', async () => {
  for (const settings of [null, '{ not json', { privateBots: 'Quill' }, { privateBots: ['Gone'] }]) {
    const c = computer({ settings })
    try {
      await assert.rejects(c.go(), { code: 'stop' })
      assert.ok(c.asked.every((a) => a.startsWith('bot list')))
    } finally {
      c.clean()
    }
  }
  const c = computer()
  delete c.answers['bot list']
  await assert.rejects(c.go(), { code: 'stop' }).finally(c.clean)
})

test('a missing or odd source is not measured, never zero; without the worker records no log is read', async () => {
  const c = computer()
  try {
    delete c.answers['account list']
    rmSync(join(c.dataDir, 'orchestration.db'))
    const { summary } = await c.go()
    const mason = summary.bots.find((b: any) => b.bot === 'Mason')
    assert.deepEqual([mason.claudeTokens, mason.workingMinutes, mason.workers, mason.done], [null, null, null, null])
    assert.deepEqual([mason.ownTurnTimes, mason.workerTurnTimes], [null, null])
    assert.equal(summary.health.limits, null)
    assert.equal(summary.idle, null)
    for (const s of ['who each chat belongs to', 'Claude tokens', 'working time', 'turn times', 'weekly limits']) assert.ok(summary.notMeasured.includes(s), s)
    assert.match(toText(summary), /\| Mason \| not measured \| not measured \| not measured \| not measured \| not measured/)
  } finally {
    c.clean()
  }
})

test('the summary stays under its size limit and says it was shortened', async () => {
  const c = computer()
  try {
    const { summary } = await c.go()
    summary.idle = Array.from({ length: 900 }, (_, i) => `Bot number ${i}`)
    const text = toJson(summary)
    assert.ok(Buffer.byteLength(text) <= 16 * 1024)
    assert.equal(JSON.parse(text).shortened, true)
    assert.equal(JSON.parse(text).bots.length, 2)
  } finally {
    c.clean()
  }
})

test('skill loads are counted per bot, and a private bot’s logs add nothing', async () => {
  const c = computer()
  try {
    const use = (id: string, skill: string) => JSON.stringify({ type: 'assistant', timestamp: new Date(ago(HOUR)).toISOString(), cwd: '', message: { content: [{ type: 'tool_use', id, name: 'Skill', input: { skill, args: 'SECRET' } }] } })
    const logs = join(c.homeDir, '.claude', 'projects')
    const dir = (bot: string) => join(logs, join(c.homeDir, '.orca', 'bots', bot).replace(/[^A-Za-z0-9]/g, '-'))
    for (const [bot, file, skill] of [['mason', 'cl-m1', 'how'], ['quill', 'cl-q1', 'hidden-craft']]) {
      const path = join(dir(bot), `${file}.jsonl`)
      writeFileSync(path, readFileSync(path, 'utf8') + use(`s-${bot}`, skill) + '\n' + use(`s-${bot}`, skill) + '\n')
      utimesSync(path, NOW / 1000, NOW / 1000)
    }
    const { summary } = await c.go()
    assert.deepEqual(summary.skills.bots.map((b: any) => [b.bot, b.top]), [['Mason', ['how 1']]])
    const out = toJson(summary) + toText(JSON.parse(toJson(summary)))
    assert.match(out, /Claude skill loads: Mason 1 \(how 1\)/)
    assert.doesNotMatch(out, /hidden-craft|secret/i)
  } finally {
    c.clean()
  }
})

/** Adds Antigravity chats with their tool calls, as Orca records them, to the made-up computer. */
function antigravity(c: ReturnType<typeof computer>, chats: [string, string, object[]][]) {
  const d = new DatabaseSync(join(c.dataDir, 'agent-session-domain.db'))
  if (!d.prepare('pragma table_info(journal_items)').all().some((col: any) => col.name === 'item_id')) d.exec('alter table journal_items add column item_id')
  for (const [id, bot, calls] of chats) {
    const record = { provider: 'antigravity', updatedAt: ago(HOUR), location: { workspaceKind: 'folder', workspaceId: `h-${id}` }, launchDirectory: join(c.homeDir, '.orca', 'bots', bot), providerHandleChain: [{ handle: { nativeId: `n-${id}` } }] }
    d.prepare('insert into agent_session_records values (?, ?)').run(id, JSON.stringify(record))
    const add = d.prepare('insert into journal_items (session_id, kind, turn_completed_at, payload_json, item_id) values (?, ?, ?, ?, ?)')
    add.run(id, 'turn', ago(HOUR), JSON.stringify({ body: { startedAt: ago(2 * HOUR), outcome: 'success' } }), 't')
    calls.forEach((body, i) => add.run(id, 'tool-call', null, JSON.stringify({ observedAt: ago(HOUR), body }), `i${i}`))
  }
  d.close()
}

test('Antigravity chats add their skill loads, a private bot’s add nothing, and Claude’s counts stay', async () => {
  const c = computer()
  try {
    antigravity(c, [])
    const before = (await c.go()).summary.skills
    assert.deepEqual(before.antigravity, [])
    const read = (skill: string) => ({ name: 'read_file', state: 'completed', input: { Path: join(c.homeDir, '.agents', 'skills', skill, 'SKILL.md') }, output: 'SECRET' })
    antigravity(c, [['g1', 'mason', [read('how'), read('why'), { name: 'execute', state: 'completed', input: { command: 'echo SECRET' } }]], ['g2', 'quill', [read('hidden-craft')]]])
    const { summary } = await c.go()
    assert.deepEqual(summary.skills.antigravity.map((b: any) => [b.bot, b.loads, b.top]), [['Mason', 2, ['how 1', 'why 1']]])
    assert.deepEqual(summary.skills.bots, before.bots)
    assert.ok(summary.notMeasured.includes('Codex skill loads') && !summary.notMeasured.includes('Antigravity skill loads'))
    assert.doesNotMatch(toJson(summary) + toText(JSON.parse(toJson(summary))), /hidden-craft|secret/i)
  } finally {
    c.clean()
  }
})

test('an Antigravity record with turns but no call that can be recognised is not measured', async () => {
  const c = computer()
  try {
    antigravity(c, [['g1', 'mason', [{ name: 'renamed_reader', state: 'completed', input: {} }]]])
    const { summary } = await c.go()
    assert.equal(summary.skills.antigravity, null)
    assert.ok(summary.notMeasured.includes('Antigravity skill loads'))
    assert.match(toText(summary), /Antigravity skill loads: not measured/)
  } finally {
    c.clean()
  }
})

test('a kept bot reading a skill file in a private bot’s folder adds no name', async () => {
  const c = computer()
  try {
    const bots = join(c.homeDir, '.orca', 'bots')
    const theirs = join(bots, 'quill', 'skills', 'hidden-craft', 'SKILL.md')
    const uses = [
      ['Read', { file_path: theirs }],
      ['Bash', { command: `cat "${theirs}"` }],
      ['Bash', { command: 'cat ../quill/skills/hidden-craft/SKILL.md' }],
      ['Bash', { command: 'cd ../quill && cat skills/hidden-craft/SKILL.md' }],
      ['Bash', { command: 'cat ~/.orca/bots/mason/skills/how/SKILL.md' }]
    ].map(([name, input], i) => JSON.stringify({ type: 'assistant', timestamp: new Date(ago(HOUR)).toISOString(), cwd: join(bots, 'mason'), message: { content: [{ type: 'tool_use', id: `p${i}`, name, input }] } }))
    const path = join(c.homeDir, '.claude', 'projects', join(bots, 'mason').replace(/[^A-Za-z0-9]/g, '-'), 'cl-m1.jsonl')
    writeFileSync(path, readFileSync(path, 'utf8') + uses.join('\n') + '\n')
    utimesSync(path, NOW / 1000, NOW / 1000)
    const { summary } = await c.go()
    assert.deepEqual(summary.skills.bots.map((b: any) => [b.bot, b.top]), [['Mason', ['how 1']]])
    assert.doesNotMatch(toJson(summary) + toText(JSON.parse(toJson(summary))), /hidden-craft/)
  } finally {
    c.clean()
  }
})

test('heavy chats list all rows up to MAX_HEAVY and note any omitted rows in text output', () => {
  const bots = new Map([['b-m', { id: 'b-m', name: 'Mason', listed: true }]])
  const run = (n: number) => {
    const rows = Array.from({ length: n }, (_, i) => ({
      at: ago(HOUR),
      tokens: (21 + i) * 1e6,
      context: 180000,
      chat: `chat${String(i).padStart(4, '0')}`,
      owner: 'b-m'
    }))
    return summarise({
      window: { since: ago(DAY_MS), until: NOW, botId: null, selfId: null },
      now: NOW,
      bots,
      data: { items: [], events: [], turns: { rows: [], unplaced: 0 }, responses: null, workers: [], usage: { rows, unplaced: 0, withoutLog: [] }, automations: new Map(), limits: [], workspacesToClean: 0, memory: [] }
    })
  }
  const eleven = run(11)
  assert.equal(eleven.health.heavyTotal, 11)
  assert.equal(eleven.health.heavyChats.length, 11)
  assert.doesNotMatch(toText(eleven), /and \d+ more/)

  const over = run(MAX_HEAVY + 3)
  assert.equal(over.health.heavyTotal, MAX_HEAVY + 3)
  assert.equal(over.health.heavyChats.length, MAX_HEAVY)
  assert.match(toText(over), new RegExp(`Heavy chats: ${MAX_HEAVY + 3}: .*, and 3 more`))

  const trimmed = JSON.parse(toJson(eleven, Buffer.byteLength(JSON.stringify(eleven)) - 250))
  assert.equal(trimmed.shortened, true)
  assert.ok(trimmed.health.heavyChats.length > 0 && trimmed.health.heavyChats.length < 11)
  assert.match(toText(trimmed), new RegExp(`Heavy chats: 11: .*, and ${11 - trimmed.health.heavyChats.length} more`))
  const empty = structuredClone(eleven)
  empty.health.heavyChats = []
  assert.match(toText(empty), /Heavy chats: 11 \(not listed\)/)

  const stuck = Array.from({ length: MAX_STUCK + 2 }, (_, i) => ({
    uid: `u${i}`,
    number: i + 1,
    botId: 'b-m',
    status: 'planned',
    createdAt: ago(10 * DAY_MS),
    lastActivityAt: ago(10 * DAY_MS),
    snoozedUntil: null,
    waitingSince: null,
    workerRunning: false
  }))
  const manyStuck = summarise({
    window: { since: ago(DAY_MS), until: NOW, botId: null, selfId: null },
    now: NOW,
    bots,
    data: { items: stuck, events: [], turns: { rows: [], unplaced: 0 }, responses: null, workers: [], usage: { rows: [], unplaced: 0, withoutLog: [] }, automations: new Map(), limits: [], workspacesToClean: 0, memory: [] }
  })
  assert.equal(manyStuck.health.stuckTotal, MAX_STUCK + 2)
  assert.equal(manyStuck.health.stuck.length, MAX_STUCK)
  assert.match(toText(manyStuck), new RegExp(`Stuck items: ${MAX_STUCK + 2}: .*, and 2 more`))
})
