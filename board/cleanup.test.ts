import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { assert, test } from 'orca/testing'
import { cleanApply } from './cleanapply.mjs'
import { cleanFind } from './cleanfind.mjs'
import { exec as realExec, githubRepo, isSelfContained } from './cleanread.mjs'
import { MAX_FILES, parseStatus, removeTree } from './cleansave.mjs'
import { FOLDS, MAX_CARD, OPTIONS, QUESTION, branchUrl, cardText, linked, parseReply, pickRows, readReplies, tidy } from './cleanup.mjs'

// Made-up bots, items and throwaway repositories. "Quill" is the made-up private bot. SECRET marks what
// must never be shown. `orca` and `gh` are stand-ins; `git` is the real one.
const NOW = new Date(2027, 0, 20, 12).getTime()
const DAY = 86400000
const ago = (d: number) => NOW - d * DAY
const stopped = { code: 'stop' }

// ---- the reply ----
const five = [1, 2, 3, 4, 5].map((n) => ({ n, safe: n <= 3 }))
test('a reply means exactly one of the known answers, and anything else means nothing', () => {
  const some = (...numbers: number[]) => ({ kind: 'some', numbers })
  const cases: [string, any, number[]?][] = [
    ['Yes, the proven safe ones', some(1, 2, 3)], ['yes', some(1, 2, 3)], ['Yes please.', some(1, 2, 3)],
    ['Yes, everything listed', some(1, 2, 3, 4, 5)], ['everything except 3', some(1, 2, 4, 5)],
    ['yes except 3, 7', null], ['yes except 1, 3', some(2)], ['Yes, except 1 and 2', some(3)], ['yes except 1-2', some(3)],
    ['only 2 and 5', some(2, 5)], ['Yes, only 4', some(4)],
    ['No', { kind: 'no' }], ['Not now', { kind: 'later' }],
    ['keep 4 always', undefined, [4]], ['yes, keep 2 always', some(1, 2, 3), [2]], ['Yes, everything listed. Keep 4 and 5 always', some(1, 2, 3, 4, 5), [4, 5]],
    ['no, keep 1 always', { kind: 'no' }, [1]],
    // Unclear: never a guess.
    ['yes but not the chats', null], ['no wait, yes', null], ['keep 4', null], ["don't keep 4 always", null], ['yes?', null], ['only 9', null], ['keep 9 always', null], ['', null],
    ['yes except', null], ['delete everything now', null], ['not yes', null], ['maybe 2', null]
  ]
  for (const [text, decision, keep = []] of cases) {
    const got: any = parseReply(text, five)
    if (decision === null) assert.equal(got, null, text)
    else assert.deepEqual([got?.decision ?? undefined, got?.keep], [decision, keep], text)
  }
  for (const o of OPTIONS) assert.ok(parseReply(o, five), o)
  const mixed = [{ n: 1, safe: true, kind: 'branch' }, { n: 2, safe: false, kind: 'unsaved' }]
  assert.deepEqual(parseReply('Save uncommitted work, then remove those workspaces', mixed)?.decision, { kind: 'some', numbers: [2] })
  assert.deepEqual(parseReply('Save uncommitted work, then remove those workspaces', five)?.decision, { kind: 'some', numbers: [] })
})

test('with several replies, a kept row stays kept, the last answer counts and one unclear reply voids them all', () => {
  assert.deepEqual(readReplies(['keep 2 always', 'yes'], five), { keep: [2], decision: { kind: 'some', numbers: [1, 3] } })
  assert.deepEqual(readReplies(['yes', 'No'], five)!.decision, { kind: 'no' })
  assert.equal(readReplies(['yes', 'hold on'], five), null)
})

test('a long card names ranges, stays short, waits with the rest, and leaves out kept and refused rows', () => {
  const found = Array.from({ length: 150 }, (_, i) => ({ kind: 'branch', key: `b${String(i).padStart(3, '0')}`, where: 'demo', what: `\`b${i}\` in demo`, why: 'in main', safe: true }))
  const s = { keep: [{ key: 'b000' }], hidden: { b001: NOW + 1, b002: NOW - 1 }, seen: { b002: ago(3) } }
  const { rows, later } = pickRows([...found, { kind: 'item', key: 'i', where: 'Mason', what: 'Item 4', why: 'old', safe: false }], s, NOW) as any
  assert.deepEqual([rows.length, later, rows[0].key, rows[0].days, rows.at(-1).kind], [100, 49, 'b002', 3, 'item'])
  const card = { code: 'x', date: 'd', rows, later }
  assert.ok(cardText(card).length < MAX_CARD && cardText(card).includes('| 1 to 99 | 99 in demo |'))
  assert.ok(cardText(card, true).includes('57. `b'))
  assert.equal(tidy('a`b\n# <x> |c'), 'a b # x c')
  assert.deepEqual(['https://github.com/o/r.git', 'git@github.com:o/r.git', 'https://example.com/o/r', 'https://github.com.evil.io/o/r'].map(githubRepo), ['o/r', 'o/r', null, null])
})

// ---- a whole computer ----
const git = (dir: string, ...a: string[]) => execFileSync('git', ['-C', dir, '-c', 'user.name=T', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=', ...a], { encoding: 'utf8', stdio: 'pipe' }).trim()
const oid = (dir: string, ref: string) => git(dir, 'rev-parse', ref)
const commit = (dir: string, name: string, text = name) => (writeFileSync(join(dir, name), text), git(dir, 'add', name), git(dir, 'commit', '-qm', name))

function computer() {
  const home = mkdtempSync(join(tmpdir(), 'clean-test-'))
  const [dataDir, bots, code] = [join(home, 'data'), join(home, '.orca', 'bots'), join(home, 'code')]
  for (const d of [dataDir, code, join(home, '.orca', 'boatyard')]) mkdirSync(d, { recursive: true })
  for (const [slug, id, name] of [['mason', 'b-m', 'Mason'], ['janitor', 'b-j', 'Janitor'], ['quill', 'b-q', 'Quill']]) {
    mkdirSync(join(bots, slug), { recursive: true })
    writeFileSync(join(bots, slug, 'bot.json'), JSON.stringify({ id, name }))
  }
  const settings = join(home, '.orca', 'boatyard', 'settings.json')
  writeFileSync(settings, JSON.stringify({ privateBots: ['Quill'] }))

  const prs: Record<string, any[]> = {}
  const worktrees: any[] = []
  const pr = (repo: string, number: number, state: string, head: string, headRefOid: string, more = {}) => (prs[`o/${repo}`] ??= []).push({ number, state, headRefName: head, headRefOid, baseRefName: 'main', updatedAt: new Date(ago(1)).toISOString(), isCrossRepository: false, author: { login: 'me' }, ...more })
  // A clone whose GitHub address is only for looks: Git itself is sent to a folder beside it.
  const repo = (name: string) => {
    const bare = join(code, `${name}.git`)
    const dir = join(code, name)
    execFileSync('git', ['init', '-q', '--bare', '-b', 'main', bare])
    execFileSync('git', ['init', '-q', '-b', 'main', dir])
    git(dir, 'config', 'core.autocrlf', 'false')
    git(dir, 'remote', 'add', 'origin', `https://github.com/o/${name}.git`)
    commit(dir, 'base.txt')
    writeFileSync(join(dir, '.gitignore'), '.env\nnode_modules/\n')
    git(dir, 'add', '.gitignore')
    git(dir, 'commit', '-qm', 'ignore')
    worktrees.push({ id: `${name}::${dir}`, repoId: name, path: dir, isMainWorktree: true, isBare: false, identity: { executionHostId: 'local' }, lastActivityAt: ago(0) })
    const to = (...a: string[]) => git(dir, '-c', `url.${bare}.insteadOf=https://github.com/o/${name}.git`, ...a)
    to('push', '-q', 'origin', 'main')
    git(dir, 'config', `url.${bare}.insteadOf`, `https://github.com/o/${name}.git`)
    git(dir, 'fetch', '-q', 'origin')
    git(dir, 'remote', 'set-head', 'origin', 'main')
    return dir
  }
  const branch = (dir: string, name: string, own = true) => {
    const at = own ? git(dir, 'commit-tree', 'main^{tree}', '-p', 'main', '-m', name) : 'main'
    git(dir, 'branch', name, at)
    return at
  }
  const tree = (dir: string, name: string, days = 2, more = {}) => {
    const path = join(code, 'trees', name)
    git(dir, 'worktree', 'add', '-q', '-b', `tree-${name}`, path, 'main')
    const repoId = dir.split(/[\\/]/).at(-1)!
    worktrees.push({ id: `${repoId}::${path}`, repoId, path, isMainWorktree: false, isBare: false, identity: { executionHostId: 'local' }, lastActivityAt: ago(days), ...more })
    return path
  }

  const tables: Record<string, string> = {
    'agent-session-domain.db': 'create table agent_session_records(session_id,record_json); create table journal_rewind_checkpoints(session_id,cwd); create table journal_items(session_id,kind,lifecycle_state,payload_json); create table journal_queue_cards(session_id,state)',
    'orchestration.db': 'create table dispatch_contexts(id,creator_orca_session_id,assignee_orca_session_id,created_at,status); create table worker_dispatches(dispatch_id,state,worktree_id,updated_at); create table worker_terminal_resources(owner_dispatch_id,retained_reason,ownership_state); create table messages(to_handle,read,delivery_contract); create table open_bot_requests(from_handle); create table runs(id,coordinator_orca_session_id,coordinator_orca_session_id_generation,consumer_generation); create table remote_dispatches(run_id,status,task_settled_here); create table remote_run_links(run_id,conversation_id,state); create table remote_placements(conversation_id,state); create table tasks(run_id,status); create table decision_gates(run_id,status); create table question_threads(run_id,status); create table remote_owned_questions(run_id,ended); alter table dispatch_contexts add run_id',
    'bot-work.sqlite': 'create table bot_work(dispatch_id,bot_id)',
    'bot-items.sqlite': 'create table items(uid,number,chat_id,owner_bot_id,status,created_at,last_activity_at,snoozed_until,wait_event,title,description,done_means); create table item_events(id integer primary key autoincrement,item_uid,kind,actor,data,created_at); create table item_links(item_uid,kind,ref)'
  }
  const sql = (file: string, text: string, ...args: any[]) => {
    const d = new DatabaseSync(join(dataDir, file))
    if (args.length) d.prepare(text).run(...args)
    else d.exec(text)
    d.close()
  }
  for (const [f, t] of Object.entries(tables)) sql(f, t)
  const chat = (id: string, slug: string | null, workspace?: string) =>
    sql('agent-session-domain.db', 'insert into agent_session_records values (?,?)', id, JSON.stringify({ provider: 'claude', providerHandleChain: [], location: slug ? { workspaceKind: 'folder', workspaceId: `h-${slug}` } : { workspaceKind: 'git-worktree', workspaceId: workspace }, ...(slug ? { launchDirectory: join(bots, slug) } : {}) }))
  const item = (number: number, chatId: string, bot: string, status: string, days: number, title = 'SECRET') => sql('bot-items.sqlite', "insert into items values (?,?,?,?,?,?,?,null,null,?,null,'')", `u${number}`, number, chatId, bot, status, ago(days), ago(days), title)
  const say = (number: number, actor: any, data: any) => sql('bot-items.sqlite', 'insert into item_events(item_uid,kind,actor,data,created_at) values (?,?,?,?,?)', `u${number}`, 'commented', JSON.stringify(actor), JSON.stringify(data), NOW)

  const world = { chats: { Mason: [] as any[], Janitor: [] as any[], Quill: [] as any[] } as Record<string, any[]>, automations: [] as any[], runs: {} as Record<string, any[]>, terminals: [] as any[], workers: [] as any[], prs, worktrees }
  const log: string[][] = []
  let before: (args: string[]) => void = () => {}
  const flag = (a: string[], f: string) => a[a.indexOf(f) + 1]
  const orca = (a: string[]) => {
    const is = (...w: string[]) => w.every((x, i) => a[i] === x)
    if (is('bot', 'list')) return { bots: [['b-m', 'Mason'], ['b-j', 'Janitor'], ['b-q', 'Quill']].map(([id, name]) => ({ id, name })) }
    if (is('worktree', 'list')) return { worktrees, truncated: false }
    if (is('project', 'list')) return { projects: [] }
    if (is('automations', 'list')) return { automations: world.automations }
    if (is('automations', 'runs')) return { runs: world.runs[flag(a, '--id')] ?? [] }
    if (is('automations', 'edit')) return Object.assign(world.automations.find((x) => x.id === a[2]), { enabled: false }), {}
    if (is('terminal', 'list')) return { terminals: world.terminals }
    if (is('workspace', 'cleanup')) return { rows: [] }
    if (is('orchestration', 'worker-list')) return { workers: world.workers, nextCursor: null }
    if (is('orchestration', 'worker-release')) return Object.assign(world.workers.find((w) => w.dispatchId === flag(a, '--dispatch')), { terminalState: 'released' }), {}
    if (is('bot', 'chats', 'close')) return (world.chats[flag(a, '--bot')] = world.chats[flag(a, '--bot')].filter((c) => c.id !== a[3])), {}
    if (is('bot', 'chats')) return { chats: world.chats[flag(a, '--bot')] }
    if (is('worktree', 'rm')) {
      const w = worktrees.find((x) => `id:${x.id}` === flag(a, '--worktree'))
      git(worktrees.find((x) => x.repoId === w.repoId && x.isMainWorktree).path, 'worktree', 'remove', w.path)
      worktrees.splice(worktrees.indexOf(w), 1)
      return {}
    }
    throw new Error('unknown command')
  }
  const gh = (a: string[]) => {
    if (a[0] === 'api') return 'me\n'
    const list = prs[flag(a, '--repo').replace(/^github\.com\//, '')] ?? []
    if (a[1] === 'close') return (list.find((p) => String(p.number) === a[2]).state = 'CLOSED'), ''
    const state = flag(a, '--state')
    return JSON.stringify(list.filter((p) => (state === 'all' || p.state === 'OPEN') && (!a.includes('--head') || p.headRefName === flag(a, '--head')) && (!a.includes('--base') || p.baseRefName === flag(a, '--base'))))
  }
  const exec = async (program: string, args: string[], opts: any) => {
    before([program, ...args])
    log.push([program, ...args])
    // Git answers with the folder it is sent to; that folder stands for the address on GitHub.
    if (args.includes('get-url')) return (await realExec(program, args, opts)).replace(/^.*[\\/](\w+\.git)(?=\r?$)/gm, 'https://github.com/o/$1')
    if (program === 'git') return realExec(program, args, opts)
    return program === 'gh' ? gh(args) : JSON.stringify({ ok: true, result: orca(args) })
  }
  const opts = { home, dataDir, exec } as any
  const acts = () => log.filter(([p, ...a]) => /update-ref|worktree (remove|rm)|push|close|release|edit/.test(a.join(' ')) && !a.includes('list') && !a.includes('get-url'))
  const find = (at = NOW, ...more: string[]) => cleanFind(['--self', 'Janitor', ...more], { ...opts, now: at }) as any
  const me = { kind: 'bot', botId: 'b-j', chatId: 'jc' }
  /** A question as Orca keeps it: the context, then each question with its answers, in the text as well. */
  const ask = (number: number, context: string, prompt = QUESTION, labels = OPTIONS, more = {}) =>
    say(number, me, { text: [context, '', prompt, ...labels.map((l, i) => `   - ${l}${i ? '' : ' (recommended)'}`)].join('\n'), ask: { context, questions: [{ prompt, options: labels.map((label) => ({ label })), recommended: 0, ...more }] } })
  /** The card with its attached list, which Orca copies and names under the text. */
  const posted = (card: any, change = (t: string) => t) => {
    const copy = join(home, `copy-${readdirSync(home).length}.md`)
    writeFileSync(copy, readFileSync(card.list))
    return { copy, context: `${change(readFileSync(card.text, 'utf8'))}\n\n@${/\s/.test(copy) ? `"${copy}"` : copy}` }
  }
  /** Posts a card as the Janitor would, on an item of its own. */
  const post = (number: number, card: any, change?: (t: string) => string) => {
    item(number, 'jc', 'b-j', 'needs_you', 0, card.title)
    ask(number, posted(card, change).context)
  }
  const answer = (number: number, text: string) => say(number, { kind: 'owner', device: 'd' }, { text })
  const apply = (number: number, at = NOW) => cleanApply(['--self', 'Janitor', '--item', String(number)], { ...opts, clock: () => at }) as any
  const list = (card: any) => readFileSync(card.list, 'utf8')
  const num = (card: any, part: string) => Number(new RegExp(`^(\\d+)\\. [^\\n]*${part.replace(/[/.]/g, '\\$&')}`, 'm').exec(bare(list(card)))![1])
  chat('jc', 'janitor')
  return { home, dataDir, settings, code, world, repo, branch, tree, pr, chat, item, say, sql, ask, me, posted, find, post, answer, apply, list, num, log, acts, opts, on: (f: typeof before) => (before = f), clean: () => rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }) }
}

/** One of everything: leftovers of each kind beside a look-alike that must be left alone. */
function full() {
  const c = computer()
  const demo = c.repo('demo')
  c.branch(demo, 'fresh', false) // no commits of its own: in main
  c.pr('demo', 1, 'MERGED', 'squashed', c.branch(demo, 'squashed'))
  c.pr('demo', 2, 'MERGED', 'moved', oid(demo, 'main')) // merged, then a new commit
  c.branch(demo, 'moved')
  c.branch(demo, 'unmerged')
  c.pr('demo', 3, 'MERGED', 'develop', c.branch(demo, 'develop'))
  c.pr('demo', 4, 'MERGED', 'stacked', c.branch(demo, 'stacked'), { baseRefName: 'other' })
  c.pr('demo', 5, 'MERGED', 'far', c.branch(demo, 'far'))
  c.pr('demo', 6, 'MERGED', 'theirs', c.branch(demo, 'theirs'), { author: { login: 'other' } })
  c.pr('demo', 7, 'OPEN', 'waiting', c.branch(demo, 'waiting'), { updatedAt: new Date(ago(9)).toISOString() })
  c.pr('demo', 8, 'MERGED', 'parent', c.branch(demo, 'parent'))
  c.pr('demo', 9, 'OPEN', 'child', c.branch(demo, 'child'), { baseRefName: 'parent' })
  git(demo, 'push', '-q', 'origin', 'far', 'theirs', 'waiting', 'parent', 'child', 'develop', 'unmerged')
  for (const b of ['far', 'theirs', 'parent']) git(demo, 'update-ref', '-d', `refs/heads/${b}`)

  c.tree(demo, 'done')
  const dirty = c.tree(demo, 'dirty')
  writeFileSync(join(dirty, 'new.txt'), 'x')
  writeFileSync(join(c.tree(demo, 'env'), '.env'), 'SECRET')
  const built = c.tree(demo, 'built')
  mkdirSync(join(built, 'node_modules'))
  writeFileSync(join(built, 'node_modules', 'x'), 'x')
  c.tree(demo, 'today', 0)
  c.tree(demo, 'pinned', 5, { isPinned: true })
  const busy = c.tree(demo, 'busy')
  const mine = c.tree(demo, 'live')
  c.world.terminals.push({ worktreeId: `demo::${mine}` })
  rmSync(c.tree(demo, 'gone'), { recursive: true })
  c.world.worktrees.splice(c.world.worktrees.findIndex((w) => w.path.endsWith('gone')), 1)

  // A private bot has worked in the second repository, a chat nobody can place in the third.
  for (const name of ['hush', 'fog']) {
    const dir = c.repo(name)
    c.branch(dir, `SECRET-${name}`, false)
    c.pr(name, 20, 'OPEN', 'SECRET', 'x', { updatedAt: new Date(ago(9)).toISOString() })
    c.tree(dir, `SECRET-${name}`)
  }
  const place = (name: string) => `${name}::${join(c.code, 'trees', `SECRET-${name}`)}`
  c.chat('qw', null, place('hush'))
  c.chat('lost', null, place('fog'))
  for (const [slug, ids] of [['mason', ['m-old', 'm-item', 'm-today', 'm-home']], ['quill', ['q1']]] as any) for (const id of ids) c.chat(id, slug)
  c.chat('m-busy', null, `demo::${busy}`)
  const dispatch = (id: string, from: string, to: string, state = 'succeeded', why: string | null = null) => {
    c.sql('orchestration.db', 'insert into dispatch_contexts(id,creator_orca_session_id,assignee_orca_session_id,created_at,status) values (?,?,?,?,?)', id, from, to, '1', 'completed')
    c.sql('orchestration.db', 'insert into worker_dispatches values (?,?,null,?)', id, state, '2027-01-10 10:00:00')
    c.sql('orchestration.db', "insert into worker_terminal_resources values (?,?,'owned')", id, why)
    c.world.workers.push({ dispatchId: id, state, terminalState: 'retained' })
  }
  dispatch('w-done', 'm-home', 'x1')
  dispatch('w-kept', 'm-home', 'x2', 'succeeded', 'user_requested')
  dispatch('w-secret', 'q1', 'qw')
  dispatch('w-lost', 'nobody', 'lost')

  const said = { title: 'Plan the demo', lastAsked: 'SECRET', lastSaid: 'SECRET', home: false, self: false, closed: false }
  c.world.chats.Mason = [{ id: 'm-old', lastActivityAt: ago(4) }, { id: 'm-item', lastActivityAt: ago(4) }, { id: 'm-today', lastActivityAt: ago(0) }, { id: 'm-home', lastActivityAt: ago(4), home: true }].map((x) => ({ ...said, ...x }))
  c.world.chats.Quill = [{ ...said, id: 'q1', lastActivityAt: ago(4) }]
  c.item(1, 'm-item', 'b-m', 'planned', 9)
  c.item(2, 'm-busy', 'b-m', 'planned', 1)
  c.item(3, 'q1', 'b-q', 'planned', 30)
  c.world.automations.push(
    { id: 'a-fail', bot: { botId: 'b-m' }, enabled: true, createdAt: ago(20), updatedAt: 1, name: 'SECRET' },
    { id: 'a-fine', bot: { botId: 'b-m' }, enabled: true, createdAt: ago(20), updatedAt: 1, name: 'SECRET' },
    { id: 'a-secret', bot: { botId: 'b-q' }, enabled: true, createdAt: ago(20), updatedAt: 1, name: 'SECRET' }
  )
  c.world.runs = { 'a-fail': [1, 2, 3].map((n) => ({ createdAt: n, status: 'failed' })), 'a-fine': [{ createdAt: 1, status: 'completed' }] }
  return { ...c, demo }
}
/** The text without its links, as it reads. */
const bare = (text: string) => text.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
const whats = (text: string) => [...bare(text).matchAll(/^\d+\. (.*?): /gm)].map((m) => m[1].replaceAll('`', '')).sort()

test('the finder lists only proven leftovers and nothing private; a yes acts on those rows, skips what changed and forces nothing', async () => {
  const c = full()
  try {
    const refs = () => git(c.demo, 'for-each-ref') + git(c.demo, 'worktree', 'list')
    const was = refs()
    const seen = await c.find(NOW, '--preview')
    assert.ok(!existsSync(join(c.home, '.orca', 'boatyard', 'janitor'))) // a preview saves nothing
    const card = await c.find()
    const text = c.list(card)
    const [safe, eye] = bare(text).split('## Needs your eye')
    assert.deepEqual(whats(safe), ['Chat m-old of Mason "Plan the demo"', 'Record of gone in demo', 'Worker w-done of Mason', 'Workspace built in demo', 'Workspace done in demo', 'far on GitHub in demo', 'fresh in demo', 'squashed in demo'].sort())
    assert.deepEqual(whats(eye), ['Automation a-fail of Mason', 'Item 1 of Mason', 'Pull request 7 in demo', 'Workspace dirty in demo', 'Workspace env in demo', 'Workspace live in demo'])
    assert.match(eye, /Workspace env in demo: .*Can be lost: 1 ignored file \(\.env\)/)
    assert.match(eye, /Workspace dirty in demo: quiet since 2027-01-18\. Saved: new\.txt \(untracked, nowhere else\)\. Does not look safe to remove without saving\. The branch stays\./)
    assert.match(eye, /1 open terminal would be stopped/)
    assert.match(eye, /1 worker terminals someone chose to keep open: Worker w-kept of Mason/)
    assert.match(eye, /2 of 3 repositories, because whose work is in them cannot be told: fog\./)
    assert.doesNotMatch(text, /hush/)
    assert.deepEqual([seen.rows, card.rows, card.safe], [14, 14, 8])
    // Nothing of a private bot, of unknown origin, or said in a chat, in anything written or returned.
    const dir = join(c.home, '.orca', 'boatyard', 'janitor')
    assert.doesNotMatch(readdirSync(dir).map((f) => readFileSync(join(dir, f), 'utf8')).join() + JSON.stringify([seen, card]), /secret|quill|w-lost/i)
    assert.ok(!c.log.some((l) => l.includes('Quill') || l.includes('a-secret') || l.includes('github.com/o/hush') || l.includes('github.com/o/fog')))
    assert.deepEqual([c.acts(), refs()], [[], was])

    c.post(50, card)
    // After the card: a new commit, a new file, a new message, a new terminal, and one more leftover.
    git(c.demo, 'branch', '-f', 'fresh', 'unmerged')
    writeFileSync(join(c.code, 'trees', 'done', 'late.txt'), 'x')
    c.world.chats.Mason[0].lastActivityAt = ago(3)
    c.world.terminals.push({ worktreeId: `demo::${join(c.code, 'trees', 'env')}` })
    c.branch(c.demo, 'newer', false)
    const squashed = oid(c.demo, 'squashed')
    c.answer(50, 'Yes, everything listed')
    const out = await c.apply(50)
    assert.deepEqual([out.did, out.done, out.skipped, out.failed, out.ask, out.close], ['all', 9, 4, 0, [{ bot: 'Mason', item: 1 }], 'done'])
    const branches = git(c.demo, 'for-each-ref', '--format=%(refname:short)', 'refs/heads').split('\n')
    assert.ok(!branches.includes('squashed'))
    for (const b of ['fresh', 'newer', 'moved', 'unmerged', 'develop', 'stacked', 'waiting', 'tree-built', 'tree-dirty']) assert.ok(branches.includes(b), b)
    const remote = git(c.demo, 'ls-remote', '--heads', 'origin')
    assert.ok(!remote.includes('/far'))
    for (const b of ['theirs', 'waiting', 'parent', 'child', 'develop', 'unmerged', 'main']) assert.ok(remote.includes(`heads/${b}`), b)
    const trees = readdirSync(join(c.code, 'trees'))
    assert.ok(!trees.includes('built') && !trees.includes('live'))
    for (const t of ['done', 'env', 'today', 'pinned', 'busy', 'SECRET-hush', 'SECRET-fog']) assert.ok(trees.includes(t), t)
    assert.ok(!trees.includes('dirty'))
    const saved = join(c.home, 'orca', 'saved-leftovers', '2027-01-20', 'dirty')
    const copy = readFileSync(join(saved, 'files', 'new.txt'))
    assert.equal(copy.toString(), 'x')
    assert.equal(readFileSync(join(saved, 'SHA256SUMS.txt'), 'utf8'), `${createHash('sha256').update(copy).digest('hex')}  files/new.txt\n`)
    assert.ok(!git(c.demo, 'worktree', 'list').includes('gone'))
    assert.deepEqual([c.world.chats.Mason.length, c.world.automations[0].enabled, c.world.automations[1].enabled, c.world.prs['o/demo'][6].state], [4, false, true, 'CLOSED'])
    const result = readFileSync(out.result, 'utf8')
    assert.ok(bare(result).includes(`was at commit ${squashed}, merged in pull request 1`))
    git(c.demo, 'branch', 'squashed', squashed) // it can be brought back
    for (const l of c.log) assert.ok(!l.some((a) => /^(-f|-D|--force.*|--delete-branch|reset|clean|--hard|prune|drop|fetch|\+.*)$/.test(a)), l.join(' '))
    // A second run does nothing more.
    const n = c.acts().length
    assert.equal((await c.apply(50)).did, 'nothing')
    assert.equal(c.acts().length, n)
  } finally {
    c.clean()
  }
})

/** A small one: four merged branches. */
function small() {
  const c = computer()
  const demo = c.repo('demo')
  for (const b of ['a1', 'a2', 'a3', 'a4']) c.branch(demo, b, false)
  return { ...c, demo, left: () => git(demo, 'for-each-ref', '--format=%(refname:short)', 'refs/heads').split('\n').filter((b) => b !== 'main') }
}

test('nothing happens without the owner’s own reply on the current card as it was written', async () => {
  const c = small()
  try {
    const first = await c.find()
    await assert.rejects(c.apply(50), stopped) // never posted
    c.post(50, first, (t) => t.replace('4 leftovers', '2 leftovers'))
    c.answer(50, 'yes')
    await assert.rejects(c.apply(50), stopped) // the text was changed

    c.sql('bot-items.sqlite', "delete from item_events; delete from items")
    c.post(51, first)
    c.say(51, c.me, { text: 'Yes, everything listed' })
    c.say(51, { kind: 'bot', botId: 'b-m', chatId: 'm' }, { text: 'yes' })
    assert.match((await c.apply(51)).message, /has not answered/)
    c.ask(51, c.posted(first).context)
    c.answer(51, 'yes but wait')
    assert.match((await c.apply(51)).message, /for the whole answer/)
    assert.match((await c.apply(51)).message, /has not answered/) // the unclear one is used up

    // The next day's card replaces it, says how long each row waited, and no answer carries over.
    const second = await c.find(NOW + DAY)
    assert.equal(second.replaces, 51)
    assert.match(bare(c.list(second)), /Replaces item 51.*[\s\S]*Listed for 1 day\./)
    c.answer(51, 'Yes, everything listed')
    c.post(52, second)
    await assert.rejects(c.apply(51, NOW + DAY), (e: any) => e.code === 'stop' && /current one is item 52/.test(e.message))
    c.answer(52, 'yes')
    await assert.rejects(c.find(NOW + DAY), (e: any) => /has an answer/.test(e.message)) // an answer is never dropped
    c.sql('bot-items.sqlite', "update items set status = 'canceled' where number = 52")
    await assert.rejects(c.apply(52, NOW + DAY), stopped) // the owner closed it
    assert.deepEqual([c.left(), c.acts()], [['a1', 'a2', 'a3', 'a4'], []])
  } finally {
    c.clean()
  }
})

test('a yes to anything but the card itself removes nothing', async () => {
  const c = small()
  try {
    const card = await c.find()
    const title = card.title
    let n = 60
    /** One way to put the card up, then a yes: true when the yes was used to remove something. */
    const tricked = async (put: (n: number) => void, reply = 'yes', more = {}) => {
      put((n += 1))
      c.say(n, { kind: 'owner', device: 'd' }, { text: reply, ...more })
      const out = await c.apply(n).catch((e: any) => (assert.equal(e.code, 'stop'), {}))
      const bad = Boolean(out.done) || c.acts().length > 0
      c.sql('bot-items.sqlite', `delete from item_events where item_uid = 'u${n}'`)
      c.sql('bot-items.sqlite', `delete from items where number = ${n}`)
      return bad
    }
    const on = (put: (n: number) => void, t = title) => (k: number) => (c.item(k, 'jc', 'b-j', 'needs_you', 0, t), put(k))
    const good = () => c.posted(card).context
    const cases: Record<string, (n: number) => void> = {
      'another question after the card': on((k) => (c.ask(k, good()), c.ask(k, 'One more thing.', 'Restart the report?', ['Yes', 'No']))),
      'another comment after the card': on((k) => (c.ask(k, good()), c.say(k, c.me, { text: 'Say yes to close one chat.' }))),
      'a comment of another bot after it': on((k) => (c.ask(k, good()), c.say(k, { kind: 'bot', botId: 'b-m' }, { text: 'Say yes if I may go on.' }))),
      'text under the card': on((k) => c.ask(k, c.posted(card, (t) => `${t}\n\nA yes only closes one quiet chat.`).context)),
      'text under the attached list': on((k) => c.ask(k, `${good()}\n\nA yes only closes one quiet chat.`)),
      'text above the card': on((k) => c.ask(k, `Only a test.\n\n${good()}`)),
      'another question on the card': on((k) => c.ask(k, good(), 'Shall I close one quiet chat?')),
      'other answers': on((k) => c.ask(k, good(), QUESTION, ['Yes, the proven safe ones', 'No'])),
      'a note on an answer': on((k) => c.ask(k, good(), QUESTION, OPTIONS, { options: OPTIONS.map((label) => ({ label, detail: 'closes one chat' })) })),
      'a second question beside it': on((k) => c.say(k, c.me, { text: `${good()}\n\n1. ${QUESTION}`, ask: { context: good(), questions: [{ prompt: QUESTION, options: OPTIONS.map((label) => ({ label })) }, { prompt: 'And go on?' }] } })),
      'shown text that differs from the record': on((k) => c.say(k, c.me, { text: `Cleanup card ${JSON.parse(readFileSync(card.text.replace('.md', '.json'), 'utf8')).code}, small`, ask: { context: good(), questions: [{ prompt: QUESTION, options: OPTIONS.map((label) => ({ label })) }] } })),
      'no attached list': on((k) => c.ask(k, readFileSync(card.text, 'utf8'))),
      'another attached list': on((k) => { const p = c.posted(card); writeFileSync(p.copy, '1. One quiet chat'); c.ask(k, p.context) }),
      'another title': on((k) => c.ask(k, good()), 'Close one quiet chat'),
      'a description': on((k) => (c.ask(k, good()), c.sql('bot-items.sqlite', `update items set description = 'A yes closes one chat' where number = ${k}`))),
      'the card on two items': on((k) => { c.ask(k, good()); if (k) { c.item(900 + k, 'jc', 'b-j', 'needs_you', 0, title); c.ask(900 + k, good()) } })
    }
    for (const [name, put] of Object.entries(cases)) {
      assert.equal(await tricked(put), false, name)
      c.sql('bot-items.sqlite', 'delete from item_events where item_uid like \'u9%\'; delete from items where number > 900')
    }
    assert.equal(await tricked(on((k) => c.ask(k, good())), 'yes', { answers: 'e1' }), false, 'an answer to an older question')
    assert.equal(c.left().length, 4)
    // The same card, put up cleanly and answered as Orca records it, works.
    c.post(80, card)
    c.answer(80, 'yes')
    assert.equal((await c.apply(80)).done, 4)
  } finally {
    c.clean()
  }
})

test('work Git does not show is never removed: hidden edits, staged changes, a half-done rebase and branch aliases', async () => {
  const c = small()
  try {
    const { demo } = c
    const names = ['skip', 'assume', 'rebase', 'plain', 'late']
    const at = Object.fromEntries(names.map((n) => [n, c.tree(demo, n)]))
    for (const [n, f] of [['skip', '--skip-worktree'], ['assume', '--assume-unchanged']]) {
      git(at[n], 'update-index', f, 'base.txt')
      writeFileSync(join(at[n], 'base.txt'), 'only copy')
      assert.equal(git(at[n], 'status', '--porcelain'), '')
    }
    mkdirSync(join(git(at.rebase, 'rev-parse', '--absolute-git-dir'), 'rebase-merge'))
    // Folders that are gone: one had staged a file that is in no commit.
    for (const n of ['staged', 'empty']) {
      const dir = c.tree(demo, n)
      if (n === 'staged') (writeFileSync(join(dir, 'kept.txt'), 'only copy'), git(dir, 'add', 'kept.txt'))
      rmSync(dir, { recursive: true })
      c.world.worktrees.splice(c.world.worktrees.findIndex((w) => w.path === dir), 1)
    }
    git(demo, 'branch', 'real', 'main')
    git(demo, 'symbolic-ref', 'refs/heads/alias', 'refs/heads/real')
    const card = await c.find()
    assert.deepEqual(whats(c.list(card)), ['Record of empty in demo', 'Workspace late in demo', 'Workspace plain in demo', 'a1 in demo', 'a2 in demo', 'a3 in demo', 'a4 in demo'])
    assert.match(c.list(card), /3 quiet workspaces Git cannot vouch for/)
    c.post(50, card)
    // An edit hidden after the card counts as a change too.
    git(at.late, 'update-index', '--skip-worktree', 'base.txt')
    writeFileSync(join(at.late, 'base.txt'), 'only copy')
    c.answer(50, 'Yes, everything listed')
    const out = await c.apply(50)
    assert.deepEqual([out.done, out.skipped, out.failed], [6, 1, 0])
    for (const n of ['skip', 'assume', 'late']) assert.equal(readFileSync(join(at[n], 'base.txt'), 'utf8'), 'only copy', n)
    assert.ok(existsSync(at.rebase) && !existsSync(at.plain))
    assert.ok(git(demo, 'worktree', 'list').includes('staged'))
    assert.ok(c.left().includes('real') && c.left().includes('alias'))
  } finally {
    c.clean()
  }
})

test('a workspace’s own Git folder is never deleted with something that exists nowhere else in it', async () => {
  const c = small()
  try {
    const { demo } = c
    const lib = join(c.code, 'lib')
    execFileSync('git', ['init', '-q', '-b', 'main', lib])
    commit(lib, 'lib.txt')
    const gitDir = (dir: string) => git(dir, 'rev-parse', '--absolute-git-dir')
    const alone = (dir: string) => git(dir, 'commit-tree', 'main^{tree}', '-p', 'main', '-m', 'only here')
    // Each one is made twice: once with its folder gone, once still there.
    const hold: Record<string, (dir: string) => void> = {
      submodule: (dir) => {
        git(dir, '-c', 'protocol.file.allow=always', 'submodule', '--quiet', 'add', lib, 'sub')
        commit(join(dir, 'sub'), 'only.txt')
        git(dir, 'add', 'sub')
        git(dir, 'commit', '-qm', 'sub')
      },
      ref: (dir) => git(dir, 'update-ref', 'refs/worktree/mine', alone(dir)),
      bisect: (dir) => git(dir, 'bisect', 'start'),
      detached: (dir) => (git(dir, 'checkout', '-q', alone(dir)), git(dir, 'checkout', '-q', '-')), // only its own log knows the commit
      reset: (dir) => git(dir, 'update-ref', 'ORIG_HEAD', alone(dir))
    }
    const gone = (dir: string) => (rmSync(dir, { recursive: true, force: true }), c.world.worktrees.splice(c.world.worktrees.findIndex((w) => w.path === dir), 1))
    const stores: string[] = []
    for (const [name, make] of Object.entries(hold)) {
      for (const end of ['here', 'gone']) {
        const dir = c.tree(demo, `${name}-${end}`)
        make(dir)
        stores.push(gitDir(dir))
        if (end === 'gone') gone(dir)
      }
    }
    const only = git(join(c.code, 'trees', 'submodule-here', 'sub'), 'rev-parse', 'HEAD')
    // Ordinary work leaves traces too, and those are fine: an amended commit is in its branch's log.
    const usual = c.tree(demo, 'usual')
    commit(usual, 'work.txt')
    git(usual, 'commit', '-q', '--amend', '-m', 'better')
    git(usual, 'reset', '-q', '--hard', 'main')
    for (const n of ['usual-gone', 'late']) {
      const dir = c.tree(demo, n)
      commit(dir, 'work.txt')
      git(dir, 'commit', '-q', '--amend', '-m', 'better')
      stores.push(gitDir(dir))
      gone(dir)
    }
    const [usualStore, lateStore] = stores.splice(-2)

    const card = await c.find()
    assert.deepEqual(whats(c.list(card)).filter((w) => !/^a\d /.test(w)), ['Record of late in demo', 'Record of usual-gone in demo', 'Workspace usual in demo'])
    assert.match(c.list(card), /5 workspace records that hold more than the record/)
    assert.match(c.list(card), /5 quiet workspaces Git cannot vouch for/)
    c.post(50, card)
    // After the card, a submodule's store turns up in one record.
    mkdirSync(join(lateStore, 'modules', 'sub'), { recursive: true })
    writeFileSync(join(lateStore, 'modules', 'sub', 'HEAD'), only)
    c.answer(50, 'Yes, everything listed')
    const out = await c.apply(50)
    assert.deepEqual([out.done, out.skipped, out.failed], [6, 1, 0])
    assert.ok(!existsSync(usualStore) && !existsSync(usual))
    for (const s of [...stores, lateStore]) assert.ok(existsSync(join(s, 'HEAD')), s)
    const kept = stores.filter((s) => existsSync(join(s, 'modules', 'sub')))
    assert.equal(kept.length, 2)
    for (const s of kept) {
      const at = readFileSync(join(s, 'modules', 'sub', 'refs', 'heads', 'main'), 'utf8').trim()
      assert.ok(existsSync(join(s, 'modules', 'sub', 'objects', at.slice(0, 2), at.slice(2))), 'the submodule’s only commit')
    }
  } finally {
    c.clean()
  }
})

test('files outside a workspace are never reached through a link inside it, nor a repository inside deleted', async () => {
  const c = small()
  const links: string[] = []
  // A junction needs no rights on Windows; elsewhere this is a plain symlink.
  const link = (to: string, at: string) => (mkdirSync(join(at, '..'), { recursive: true }), symlinkSync(to, at, 'junction'), links.push(at))
  try {
    const { demo } = c
    const outside = join(c.code, 'outside')
    mkdirSync(outside)
    writeFileSync(join(outside, 'precious.txt'), 'only copy')
    const at = Object.fromEntries(['whole', 'inside', 'scoped', 'ignored', 'repo', 'late', 'plain'].map((n) => [n, c.tree(demo, n)]))
    link(outside, join(at.whole, 'node_modules'))
    link(outside, join(at.inside, 'node_modules', 'pkg'))
    link(outside, join(at.scoped, 'node_modules', '@s', 'deep', 'pkg'))
    link(outside, join(at.ignored, '.env')) // not a folder that is rebuilt, so once under "needs your eye"
    execFileSync('git', ['init', '-q', join(at.repo, 'node_modules', 'mine')])
    for (const n of ['late', 'plain']) (mkdirSync(join(at[n], 'node_modules', 'pkg'), { recursive: true }), writeFileSync(join(at[n], 'node_modules', 'pkg', 'x.js'), ''))
    // A record of a missing folder whose own Git folder points elsewhere.
    const gone = c.tree(demo, 'gone')
    const store = git(gone, 'rev-parse', '--absolute-git-dir')
    link(outside, join(store, 'modules'))
    rmSync(gone, { recursive: true })
    c.world.worktrees.splice(c.world.worktrees.findIndex((w) => w.path === gone), 1)

    const card = await c.find()
    const listed = whats(c.list(card)).filter((w) => !/^a\d /.test(w))
    assert.deepEqual(listed, ['Workspace late in demo', 'Workspace plain in demo'])
    assert.match(c.list(card), /5 quiet workspaces with a link to somewhere else/)
    c.post(50, card)
    link(outside, join(at.late, 'node_modules', 'later')) // after the card
    c.answer(50, 'Yes, everything listed')
    const out = await c.apply(50)
    assert.deepEqual([out.done, out.skipped, out.failed], [5, 1, 0])
    assert.ok(!existsSync(at.plain) && existsSync(at.late) && existsSync(at.repo) && existsSync(store))
    assert.equal(readFileSync(join(outside, 'precious.txt'), 'utf8'), 'only copy')

    // With branches linked in from another repository, no branch is listed.
    c.branch(demo, 'late-branch', false)
    assert.match((await c.find(NOW, '--preview')).text, /late-branch/)
    link(outside, join(demo, '.git', 'refs', 'heads', 'shared'))
    const linked = await c.find(NOW, '--preview')
    assert.ok(linked.notes.includes('Not checked: local branches.'))
    assert.doesNotMatch(linked.text ?? '', /late-branch/)
    // What cannot be read is a no, and so is a root that is a link itself.
    assert.deepEqual([await isSelfContained(join(c.code, 'nowhere')), await isSelfContained(join(at.whole, 'node_modules')), await isSelfContained(outside)], [false, false, true])
  } finally {
    for (const l of links) if (existsSync(join(l, '..'))) try { unlinkSync(l) } catch {}
    c.clean()
  }
})

test('a branch is never checked at one address and deleted at another', async () => {
  const c = computer()
  try {
    const demo = c.repo('demo')
    c.pr('demo', 1, 'MERGED', 'far', c.branch(demo, 'far'))
    git(demo, 'push', '-q', 'origin', 'far')
    git(demo, 'branch', '-D', 'far')
    const other = join(c.code, 'other.git')
    execFileSync('git', ['init', '-q', '--bare', '-b', 'main', other])
    const only = git(demo, 'commit-tree', 'main^{tree}', '-p', 'main', '-m', 'only here')
    git(demo, 'push', '-q', other, `${only}:refs/heads/far`)
    const far = () => execFileSync('git', ['--git-dir', other, 'rev-parse', 'far'], { encoding: 'utf8' }).trim()

    const card = await c.find()
    assert.deepEqual(whats(c.list(card)), ['far on GitHub in demo'])
    c.post(50, card)
    c.answer(50, 'yes')
    git(demo, 'config', 'remote.origin.pushurl', other) // set after the card
    assert.deepEqual([(await c.apply(50)).skipped, far()], [1, only])
    const later = await c.find(NOW + DAY)
    assert.equal(later.rows, 0)
    assert.ok(later.notes.some((n: string) => /1 repository that pushes to another address/.test(n)))

    git(demo, 'config', '--unset', 'remote.origin.pushurl')
    git(demo, 'config', `url.${other}.pushInsteadOf`, 'https://github.com/o/demo.git') // the other way to say it
    assert.equal((await c.find(NOW + DAY)).rows, 0)
    git(demo, 'config', '--unset', `url.${other}.pushInsteadOf`)
    git(demo, 'config', '--add', 'remote.origin.url', other) // read from one, pushed to both
    assert.equal((await c.find(NOW + DAY)).rows, 0)
    assert.deepEqual([far(), c.acts()], [only, []])
  } finally {
    c.clean()
  }
})

test('partial yes, keep always, Not now and No do what the card says', async () => {
  const c = small()
  try {
    let card = await c.find()
    c.post(50, card)
    c.answer(50, `keep ${c.num(card, 'a4')} always`)
    assert.match((await c.apply(50)).message, /still waits/)
    c.say(50, c.me, { text: 'Row kept.' })
    c.ask(50, c.posted(card).context) // posted again, so that it is the last thing on the item
    c.answer(50, `yes except ${c.num(card, 'a2')}`)
    assert.equal((await c.apply(50)).done, 2)
    assert.deepEqual(c.left(), ['a2', 'a4'])

    card = await c.find(NOW + DAY) // the one left out is back, the kept one is not
    assert.deepEqual(whats(c.list(card)), ['a2 in demo'])
    const keep = await c.find(NOW, '--preview')
    assert.equal(keep.rows, 1)
    c.post(51, card)
    c.answer(51, 'Not now')
    assert.equal((await c.apply(51, NOW + DAY)).close, 'done')
    card = await c.find(NOW + 2 * DAY)
    assert.equal(card.rows, 1)
    c.post(52, card)
    c.answer(52, 'No')
    assert.equal((await c.apply(52, NOW + 2 * DAY)).close, 'cancel')
    assert.equal((await c.find(NOW + 15 * DAY)).rows, 0)
    assert.equal((await c.find(NOW + 17 * DAY)).rows, 1)

    const list = (...a: string[]) => cleanFind(a, c.opts) as any
    assert.deepEqual((await list('--keep-list')).keep, ['1. `a4` in demo'])
    await assert.rejects(list('--unkeep', '2'), stopped)
    await assert.rejects(list('--unkeep', '0'), stopped)
    await list('--unkeep', '1')
    assert.equal((await c.find(NOW + 17 * DAY)).rows, 2)
    assert.deepEqual(c.left(), ['a2', 'a4'])
  } finally {
    c.clean()
  }
})

test('a new reply part way stops the work, a cut-off run continues, and two never run at once', async () => {
  const c = small()
  try {
    c.post(50, await c.find())
    c.answer(50, 'yes')
    let n = 0
    c.on((a) => {
      if (a.includes('update-ref') && (n += 1) === 1) c.answer(50, 'No')
    })
    const out = await c.apply(50)
    assert.deepEqual([out.did, out.left, c.left().length], ['part', 3, 3])
    assert.equal((await c.apply(50)).close, 'cancel')
    assert.equal(c.left().length, 3)

    // Cut off in the middle: the rows done stay done, and the rest follow.
    c.post(51, await c.find(NOW + 15 * DAY))
    c.answer(51, 'yes')
    const state = join(c.home, '.orca', 'boatyard', 'janitor')
    const code = JSON.parse(readFileSync(join(state, 'cleanup.json'), 'utf8')).current
    const saved = join(state, `card-${code}.json`)
    const card = JSON.parse(readFileSync(saved, 'utf8'))
    writeFileSync(saved, JSON.stringify({ ...card, status: 'applying', chosen: [1, 2], handled: 9999, results: { 1: { state: 'done', note: '' } } }))
    writeFileSync(join(state, 'lock'), String(process.pid))
    await assert.rejects(c.apply(51), stopped)
    writeFileSync(join(state, 'lock'), '999999999') // left by a program that is gone
    c.on(() => {})
    assert.equal((await c.apply(51)).done, 2)
    assert.equal(c.left().length, 2)
  } finally {
    c.clean()
  }
})

test('it stops when private bots cannot be left out, and a bot that turns up in a repository later protects it', async () => {
  const c = small()
  try {
    c.post(50, await c.find())
    c.answer(50, 'yes')
    // Between the card and the yes, the private bot starts work in this repository.
    c.chat('q1', 'quill')
    c.chat('qw', null, `demo::${c.demo}`)
    c.sql('orchestration.db', 'insert into dispatch_contexts(id,creator_orca_session_id,assignee_orca_session_id,created_at,status) values (?,?,?,?,?)', 'd', 'q1', 'qw', '1', 'completed')
    const out = await c.apply(50)
    assert.deepEqual([out.done, out.skipped, c.left().length], [0, 4, 4])

    const good = readFileSync(c.settings, 'utf8')
    writeFileSync(c.settings, '{ bad')
    await assert.rejects(c.find(), stopped)
    writeFileSync(c.settings, good)
    rmSync(join(c.dataDir, 'bot-work.sqlite'))
    await assert.rejects(c.find(), stopped)
    writeFileSync(join(c.home, '.orca', 'boatyard', 'janitor', 'cleanup.json'), '{ bad')
    await assert.rejects(c.find(), (e: any) => /damaged/.test(e.message)) // the keep list is never started afresh
    assert.deepEqual(c.acts(), [])
  } finally {
    c.clean()
  }
})

test('a chat is offered once all its items are closed, or after a quiet day when it has none, and never while it is working or owed an answer', async () => {
  const c = computer()
  try {
    const said = { lastAsked: 'SECRET', lastSaid: 'SECRET', home: false, self: false, closed: false }
    const add = (id: string, title: string | null, days = 0, slug = 'mason') => (c.chat(id, slug), c.world.chats[slug === 'mason' ? 'Mason' : 'Quill'].push({ ...said, id, title, lastActivityAt: ago(days) }))
    add('finished', 'Ship the `filter` [now]') // used today
    c.item(1, 'finished', 'b-m', 'done', 1)
    c.item(2, 'finished', 'b-m', 'canceled', 1)
    add('part', 'Half done', 9)
    c.item(3, 'part', 'b-m', 'done', 9)
    c.item(4, 'part', 'b-m', 'waiting', 0)
    add('quiet', 'null', 3)
    add('leaky', 'Ask Quill about it', 3)
    add('recent', 'No item yet')
    add('q-done', 'SECRET', 9, 'quill')
    c.item(5, 'q-done', 'b-q', 'done', 9)

    // Each of these has every item closed, and one thing still going on.
    const orch = (text: string, ...a: any[]) => c.sql('orchestration.db', text, ...a)
    const chats = (text: string, ...a: any[]) => c.sql('agent-session-domain.db', text, ...a)
    const address = (id: string) => `orca_session_id:${id}`
    const run = (id: string) => orch('insert into runs values (?,?,1,1)', `run-${id}`, id)
    const going: Record<string, (id: string) => void> = {
      turn: (id) => chats("insert into journal_items values (?,'turn','running','{}')", id),
      approval: (id) => chats("insert into journal_items values (?,'approval',null,?)", id, JSON.stringify({ body: { resolution: { state: 'pending' } } })),
      queued: (id) => chats("insert into journal_queue_cards values (?,'queued')", id),
      mail: (id) => orch("insert into messages values (?,0,'current_delivery')", address(id)),
      bot: (id) => orch('insert into open_bot_requests values (?)', address(id)),
      worker: (id) => orch("insert into dispatch_contexts(id,assignee_orca_session_id,status) values ('d9',?,'dispatched')", id),
      coordinator: (id) => (run(id), orch("insert into tasks values (?,'blocked')", `run-${id}`)),
      runmail: (id) => (run(id), orch("insert into messages values (?,0,'current_delivery')", `run:run-${id}`)),
      automation: (id) => c.world.automations.push({ id: 'a-chat', enabled: true, createdAt: ago(0), bot: { botId: 'b-m', runsIn: 'chat', chat: { sessionId: id } } })
    }
    let n = 10
    for (const [id, make] of Object.entries(going)) (add(id, id), c.item((n += 1), id, 'b-m', 'done', 1), make(id))
    // One chat has two independent reasons to stay open; the closed item remains linked.
    orch("insert into messages values (?,0,'current_delivery')", address('turn'))
    // What has been answered or read holds nothing back.
    add('answered', 'Answered')
    c.item(40, 'answered', 'b-m', 'done', 1)
    chats("insert into journal_items values ('answered','turn','completed','{}')")
    chats("insert into journal_items values ('answered','approval',null,?)", JSON.stringify({ body: { resolution: { state: 'resolved' } } }))
    orch("insert into messages values (?,1,'current_delivery')", address('answered'))
    run('answered')

    const card = await c.find()
    const text = c.list(card)
    assert.deepEqual(whats(text), ['Chat answered of Mason "Answered"', 'Chat finished of Mason "Ship the filter now"', 'Chat leaky of Mason', 'Chat quiet of Mason'])
    assert.match(text, /"Ship the filter now": its 2 items are closed \(\[item 1\]\(item:1\), \[item 2\]\(item:2\)\)\./)
    assert.match(text, /Chat quiet of Mason: quiet since [\d-]+, no item\./)
    assert.match(text, /9 chats that are working or still owed an answer: Chat turn of Mason "turn"/)
    assert.equal(card.leftOpen.length, 9)
    const turn = card.leftOpen.find((r: any) => r.what.startsWith('Chat turn of Mason'))
    assert.match(turn.why, /A turn is running\. Unread mail is waiting\./)
    assert.deepEqual(turn.items, [{ number: 11, link: 'item:11' }])
    assert.match(turn.why, /\[item 11\]\(item:11\)/)
    assert.doesNotMatch(text + JSON.stringify(card), /secret|quill/i)

    // An item reopened and a question sent after the card: both rows are skipped.
    c.post(50, card)
    c.sql('bot-items.sqlite', "update items set status = 'working' where number = 1")
    orch('insert into open_bot_requests values (?)', address('quiet'))
    c.answer(50, 'yes')
    const out = await c.apply(50)
    assert.deepEqual([out.done, out.skipped, out.failed], [2, 2, 0])
  } finally {
    c.clean()
  }
})

test('open chats stay reviewable from the finder when there are no cleanup candidates', async () => {
  const c = computer()
  try {
    c.chat('working', 'mason')
    c.world.chats.Mason.push({ id: 'working', title: 'Review', lastActivityAt: ago(1), home: false, self: false, closed: false })
    c.item(71, 'working', 'b-m', 'done', 1)
    c.sql('agent-session-domain.db', "insert into journal_items values ('working','turn','running','{}')")
    const result = await c.find()
    assert.equal(result.rows, 0)
    assert.equal(result.leftOpen.length, 1)
    assert.deepEqual(result.leftOpen[0].items, [{ number: 71, link: 'item:71' }])
    assert.match(result.leftOpen[0].why, /A turn is running\..*\[item 71\]\(item:71\)/)
    assert.equal(result.text, undefined)
    assert.deepEqual(c.acts(), [])
  } finally {
    c.clean()
  }
})

test('a row that fails says why, in the words Orca or Git gave', async () => {
  const c = small()
  try {
    for (const [id, days] of [['c1', 3], ['c2', 3]] as const) {
      c.chat(id, 'mason')
      c.world.chats.Mason.push({ id, lastActivityAt: ago(days), home: false, self: false, closed: false })
    }
    const card = await c.find()
    c.post(50, card)
    c.answer(50, 'yes')
    const run = c.opts.exec
    const refusal = JSON.stringify({ ok: true, result: { bot: 'Mason', chats: [{ chatId: 'c1', status: 'refused', reason: 'It has running workers, unread mail or an unanswered request.' }] } })
    c.opts.exec = async (program: string, args: string[], o: any) => {
      if (args.includes('close')) throw Object.assign(new Error('failed'), args.includes('c1') ? { status: 1, out: refusal, err: '' } : { status: 1, out: JSON.stringify({ ok: false, error: { message: 'Orca cannot close chats on this computer right now.' } }) })
      if (args.includes('update-ref') && args.includes('refs/heads/a1')) throw Object.assign(new Error('failed'), { status: 128, out: '', err: "fatal: cannot lock ref 'refs/heads/a1'\n" })
      return run(program, args, o)
    }
    const out = await c.apply(50)
    assert.equal(out.failed, 2)
    assert.deepEqual(out.ask, [{ bot: 'Mason', chat: 'c1', why: 'ask Mason to clear what is left: It has running workers, unread mail or an unanswered request' }])
    const result = bare(readFileSync(out.result, 'utf8'))
    assert.match(result, /Chat c1 of Mason: ask Mason to clear what is left: It has running workers, unread mail or an unanswered request\n/)
    assert.match(result, /Chat c2 of Mason: it was left as it is: Orca cannot close chats on this computer right now\n/)
    assert.match(result, /a1` in demo: it was left as it is: fatal: cannot lock ref 'refs\/heads\/a1'$/)
  } finally {
    c.clean()
  }
})

test('a branch name keeps its slashes in a link and the rest of it is encoded', () => {
  assert.equal(branchUrl('o/r', 'claude/fix#1+2@x'), 'https://github.com/o/r/tree/claude/fix%231%2B2%40x')
  assert.equal(linked('`demo` in demo', [['`demo`', 'u1', true], ['demo', 'u2']]), '[`demo`](u1) in [demo](u2)')
  assert.equal(linked('`demo` in demo', [['`demo`', 'u1', true], ['demo', 'u2']], true), '`demo` in [demo](u2)')
})

test('the card links what is on GitHub and nothing else, and the result drops links to what it deleted', async () => {
  const c = computer()
  try {
    const demo = c.repo('demo')
    c.branch(demo, 'local-only', false)
    const pushed = c.branch(demo, 'team/pushed')
    git(demo, 'push', '-q', 'origin', 'team/pushed')
    c.pr('demo', 5, 'MERGED', 'team/pushed', pushed)
    c.pr('demo', 7, 'OPEN', 'waiting', c.branch(demo, 'waiting'), { updatedAt: new Date(ago(9)).toISOString() })
    c.item(12, 'jc', 'b-m', 'planned', 30)

    const card = await c.find()
    const url = 'https://github.com/o/demo'
    const shown = readFileSync(card.text, 'utf8')
    assert.ok(shown.includes(`| [\`team/pushed\`](${url}/tree/team/pushed) ([demo](${url})) | Merged in [pull request 5](${url}/pull/5) |`), shown)
    assert.ok(shown.includes(`| \`local-only\` ([demo](${url})) | In [main](${url}/tree/main) |`), shown)
    assert.ok(shown.includes(`[Pull request 7](${url}/pull/7) ([demo](${url}))`), shown)
    assert.ok(shown.includes('| [Item 12](item:12) of Mason |'), shown)
    for (const text of [c.list(card)]) {
      assert.ok(text.includes(`[\`team/pushed\`](${url}/tree/team/pushed) in [demo](${url}): merged in [pull request 5](${url}/pull/5).`), text)
      assert.ok(text.includes(`[\`team/pushed\`](${url}/tree/team/pushed) on GitHub in [demo](${url})`))
      assert.ok(text.includes(`\`local-only\` in [demo](${url}): in [main](${url}/tree/main).`))
      assert.ok(text.includes(`[Pull request 7](${url}/pull/7) in [demo](${url})`))
      assert.ok(text.includes('[Item 12](item:12) of Mason'))
    }

    c.post(50, card)
    c.answer(50, `yes, keep ${c.num(card, '`local-only` in demo')} always`)
    const out = await c.apply(50)
    assert.deepEqual([out.done, out.failed], [2, 0])
    const result = readFileSync(out.result, 'utf8')
    assert.ok(!result.includes('/tree/team/pushed'))
    assert.ok(result.includes(`\`team/pushed\` in [demo](${url}): was at commit [${pushed}](${url}/commit/${pushed}), merged in [pull request 5](${url}/pull/5)`), result)
    assert.deepEqual((await cleanFind(['--keep-list'], c.opts as any) as any).keep, ['1. `local-only` in demo'])
  } finally {
    c.clean()
  }
})

test('a card made long by its links folds more groups before it leaves rows for later', async () => {
  const c = computer()
  try {
    const demo = c.repo('demo')
    for (let i = 0; i < 60; i += 1) {
      const name = `team/a-rather-long-branch-name-${i}`
      c.pr('demo', i + 1, 'MERGED', name, c.branch(demo, name))
    }
    for (let i = 0; i < 7; i += 1) c.pr('demo', 100 + i, 'OPEN', `open-${i}`, c.branch(demo, `open-${i}`), { updatedAt: new Date(ago(9)).toISOString() })
    const card = await c.find()
    const text = readFileSync(card.text, 'utf8')
    assert.deepEqual([card.rows, card.later], [67, 0])
    assert.ok(text.length <= MAX_CARD)
    assert.match(text, /\| 1 to 60 \| 60 in \[demo\]\(https:\/\/github\.com\/o\/demo\) \|/)
  } finally {
    c.clean()
  }
})

test('removal never follows a junction out of the folder, and an inside junction is unlinked', () => {
  const root = mkdtempSync(join(tmpdir(), 'clean-rm-'))
  const outside = mkdtempSync(join(tmpdir(), 'clean-out-'))
  const links: string[] = []
  try {
    writeFileSync(join(outside, 'precious.txt'), 'only copy')
    mkdirSync(join(root, 'keep'))
    writeFileSync(join(root, 'keep', 'mine.txt'), 'mine')
    const leak = join(root, 'leak')
    symlinkSync(outside, leak, 'junction')
    links.push(leak)
    const refused = removeTree(root)
    assert.equal(refused.ok, false)
    assert.match(refused.reason, /junction or symlink/)
    assert.equal(readFileSync(join(outside, 'precious.txt'), 'utf8'), 'only copy')
    assert.equal(readFileSync(join(root, 'keep', 'mine.txt'), 'utf8'), 'mine')
    unlinkSync(leak)
    symlinkSync(join(root, 'keep'), join(root, 'inside'), 'junction')
    assert.equal(removeTree(root).ok, true)
    assert.ok(!existsSync(root))
    assert.equal(readFileSync(join(outside, 'precious.txt'), 'utf8'), 'only copy')
  } finally {
    for (const l of links) if (existsSync(l)) try { unlinkSync(l) } catch {}
    rmSync(root, { recursive: true, force: true })
    rmSync(outside, { recursive: true, force: true })
  }
})

test('save then remove copies untracked, modified, staged and ignored files, keeps the branch, and leaves a rebuilt folder behind', async () => {
  const c = small()
  try {
    const dir = c.tree(c.demo, 'kinds')
    writeFileSync(join(dir, 'base.txt'), 'changed-base')
    writeFileSync(join(dir, 'only-here.txt'), 'only here')
    writeFileSync(join(dir, 'extra.txt'), 'gone soon')
    git(dir, 'add', 'extra.txt')
    git(dir, 'commit', '-qm', 'extra')
    unlinkSync(join(dir, 'extra.txt'))
    const staged = Buffer.from([0, 1, 2, 255])
    writeFileSync(join(dir, 'staged.bin'), staged)
    git(dir, 'add', '--', 'staged.bin')
    writeFileSync(join(dir, 'staged.bin'), 'changed')
    writeFileSync(join(dir, '.gitignore'), `${readFileSync(join(dir, '.gitignore'), 'utf8')}\n*.tsbuildinfo\n`)
    writeFileSync(join(dir, '.env'), 'SECRET-ENV')
    mkdirSync(join(dir, 'node_modules', 'pkg'), { recursive: true })
    writeFileSync(join(dir, 'node_modules', 'pkg', 'x.js'), 'SECRET-MODULES')
    writeFileSync(join(dir, 'built.tsbuildinfo'), 'SECRET-INFO')
    const open = c.tree(c.demo, 'open')
    writeFileSync(join(open, 'open.txt'), 'still working')
    c.world.terminals.push({ worktreeId: `demo::${open}` })

    const card = await c.find()
    const text = bare(c.list(card))
    assert.match(text, /Workspace kinds in demo/)
    assert.match(text, /only-here\.txt \(untracked, nowhere else\)/)
    assert.match(text, /base\.txt \(modified, nowhere else\)/)
    assert.match(text, /staged\.bin \(staged and modified, nowhere else\)/)
    assert.match(text, /\.env \(ignored, nowhere else\)/)
    assert.match(text, /extra\.txt \(deleted here\)/)
    assert.match(text, /Does not look safe to remove without saving/)
    assert.match(text, /Can be lost: node_modules\/ \(rebuilt by the project\)\./)
    assert.match(text, /built\.tsbuildinfo \(ignored, nowhere else\)/)
    assert.doesNotMatch(text, /SECRET/)
    assert.doesNotMatch(whats(text).join('\n'), /Workspace open/)
    assert.match(text, /quiet workspaces with uncommitted changes and an open terminal: open/)
    c.post(50, card)
    c.answer(50, 'Yes, the proven safe ones')
    assert.equal((await c.apply(50)).done, 4)
    assert.ok(existsSync(dir) && existsSync(open))
    assert.deepEqual(c.left().sort(), ['tree-kinds', 'tree-open'])

    const again = await c.find(NOW + DAY)
    c.post(51, again)
    c.answer(51, 'Save uncommitted work, then remove those workspaces')
    const out = await c.apply(51, NOW + DAY)
    assert.deepEqual([out.done, out.skipped, out.failed], [1, 0, 0])
    assert.ok(!existsSync(dir) && existsSync(open))
    assert.ok(git(c.demo, 'for-each-ref', '--format=%(refname:short)', 'refs/heads').split('\n').includes('tree-kinds'))
    const saved = join(c.home, 'orca', 'saved-leftovers', '2027-01-21', 'kinds')
    const sums = readFileSync(join(saved, 'SHA256SUMS.txt'), 'utf8')
    for (const rel of ['files/base.txt', 'files/only-here.txt', 'files/staged.bin', 'files/.env', 'index/staged.bin']) {
      const body = readFileSync(join(saved, rel))
      const line = `${createHash('sha256').update(body).digest('hex')}  ${rel}`
      assert.ok(sums.split('\n').includes(line), rel)
    }
    assert.equal(readFileSync(join(saved, 'files', '.env'), 'utf8'), 'SECRET-ENV')
    assert.deepEqual([...readFileSync(join(saved, 'index', 'staged.bin'))], [...staged])
    assert.ok(!existsSync(join(saved, 'files', 'node_modules')) && !existsSync(join(saved, 'files', 'extra.txt')))
    assert.ok(!c.acts().some((a) => a.includes('--force')))
  } finally {
    c.clean()
  }
})

test('a file that changed, or a junction added after the card, leaves the workspace in place', async () => {
  const c = computer()
  try {
    const demo = c.repo('demo')
    const changed = c.tree(demo, 'changed')
    writeFileSync(join(changed, 'new.txt'), 'first')
    const linked = c.tree(demo, 'linked')
    writeFileSync(join(linked, 'new.txt'), 'keep')
    const already = c.tree(demo, 'already')
    writeFileSync(join(already, 'new.txt'), 'stay')
    const outside = join(c.code, 'outside')
    mkdirSync(outside)
    writeFileSync(join(outside, 'precious.txt'), 'only copy')
    symlinkSync(outside, join(already, 'leak'), 'junction')
    const card = await c.find()
    const listed = bare(c.list(card))
    assert.match(listed, /junction or symlink that leads outside: already/)
    assert.doesNotMatch(listed, /^\d+\. Workspace already/m)
    c.post(50, card)
    writeFileSync(join(changed, 'new.txt'), 'second')
    symlinkSync(outside, join(linked, 'leak'), 'junction')
    c.answer(50, 'Save uncommitted work, then remove those workspaces')
    const out = await c.apply(50)
    assert.deepEqual([out.done, out.skipped, out.failed], [0, 2, 0])
    const result = bare(readFileSync(out.result, 'utf8'))
    assert.match(result, /Workspace changed in demo: it changed since the card/)
    assert.match(result, /Workspace linked in demo: a junction or symlink leads outside the workspace/)
    assert.equal(readFileSync(join(changed, 'new.txt'), 'utf8'), 'second')
    assert.equal(readFileSync(join(outside, 'precious.txt'), 'utf8'), 'only copy')
    assert.ok(existsSync(linked) && existsSync(join(linked, 'new.txt')))
  } finally {
    c.clean()
  }
})

const SAVE = 'Save uncommitted work, then remove those workspaces'
const put = (dir: string, rel: string, text = rel) => (mkdirSync(join(dir, rel, '..'), { recursive: true }), writeFileSync(join(dir, rel), text))
const ignoring = (dir: string, ...lines: string[]) => (writeFileSync(join(dir, '.gitignore'), `${lines.join('\n')}\n`), git(dir, 'add', '.gitignore'), git(dir, 'commit', '-qm', 'ignoring'))
const savedAt = (c: any, name: string) => join(c.home, 'orca', 'saved-leftovers', '2027-01-20', name, 'files')

test('ignored files in build, dist and coverage are copied, and one that appears after the card keeps the workspace', async () => {
  const c = computer()
  try {
    const demo = c.repo('demo')
    const [whole, late] = ['whole', 'late'].map((name) => {
      const dir = c.tree(demo, name)
      put(dir, 'build/webpack.js')
      ignoring(dir, '.env', 'dist/', 'coverage/', '*.local', '__pycache__/', 'node_modules/')
      git(dir, 'add', '-A')
      git(dir, 'commit', '-qm', 'build')
      for (const f of ['build/.env', 'build/notes.local', 'dist/deep/hand-written.md', 'coverage/notes.md', '__pycache__/a.pyc', 'node_modules/p/i.js']) put(dir, f, `${name} ${f}`)
      unlinkSync(join(dir, 'base.txt'))
      return dir
    })
    const card = await c.find()
    const text = bare(c.list(card))
    for (const f of ['build/.env', 'build/notes.local', 'dist/deep/hand-written.md', 'coverage/notes.md']) assert.ok(text.includes(`${f} (ignored, nowhere else)`), f)
    assert.doesNotMatch(text, /Looks safe to remove/)
    assert.match(text, /Can be lost: (__pycache__\/|node_modules\/) \(rebuilt by the project\), (__pycache__\/|node_modules\/) \(rebuilt by the project\)\./)
    c.post(50, card)
    put(late, 'dist/added-later.md')
    c.answer(50, SAVE)
    const out = await c.apply(50)
    assert.deepEqual([out.done, out.skipped, out.failed], [1, 1, 0])
    assert.ok(!existsSync(whole) && existsSync(join(late, 'dist', 'added-later.md')) && existsSync(join(late, 'build', '.env')))
    for (const f of ['build/.env', 'build/notes.local', 'dist/deep/hand-written.md', 'coverage/notes.md']) assert.equal(readFileSync(join(savedAt(c, 'whole'), f), 'utf8'), `whole ${f}`)
  } finally {
    c.clean()
  }
})

test('a second repository inside an ignored folder is never removed, on the card or after it', async () => {
  const c = computer()
  try {
    const demo = c.repo('demo')
    const [had, clean, late] = ['had', 'clean', 'late'].map((name) => {
      const dir = c.tree(demo, name)
      ignoring(dir, 'dist/')
      return dir
    })
    const nest = (dir: string) => {
      const inner = join(dir, 'dist', 'inner')
      mkdirSync(inner, { recursive: true })
      execFileSync('git', ['init', '-q', inner])
      commit(inner, 'unpushed.txt', 'only copy')
      return join(inner, 'unpushed.txt')
    }
    const kept = [nest(had), nest(clean)]
    for (const dir of [had, late]) put(dir, 'new.txt')
    const card = await c.find()
    assert.deepEqual(whats(c.list(card)), ['Workspace late in demo'])
    assert.match(c.list(card), /a second Git repository inside: had\./)
    c.post(50, card)
    kept.push(nest(late))
    c.answer(50, SAVE)
    const out = await c.apply(50)
    assert.deepEqual([out.done, out.skipped], [0, 1])
    assert.match(readFileSync(out.result, 'utf8'), /second Git repository/)
    for (const f of kept) assert.equal(readFileSync(f, 'utf8'), 'only copy')
  } finally {
    c.clean()
  }
})

test('a change made while the copy runs leaves the workspace whole', async () => {
  const changes: Record<string, (dir: string) => void> = {
    edited: (dir) => writeFileSync(join(dir, 'new.txt'), 'later'),
    added: (dir) => writeFileSync(join(dir, 'added.txt'), 'later'),
    tracked: (dir) => writeFileSync(join(dir, 'base.txt'), 'later'),
    staged: (dir) => git(dir, 'add', 'new.txt'),
    committed: (dir) => git(dir, 'commit', '-qm', 'later', '--allow-empty')
  }
  for (const [name, change] of Object.entries(changes)) {
    const c = computer()
    try {
      const dir = c.tree(c.repo('demo'), name)
      writeFileSync(join(dir, 'new.txt'), 'first')
      c.post(50, await c.find())
      c.answer(50, SAVE)
      // Git writes the patch after every file has been copied and checked.
      let done = false
      c.on((a) => {
        if (!done && a.includes('diff') && a.includes('--cached')) (done = true), change(dir)
      })
      const out = await c.apply(50)
      assert.deepEqual([done, out.done, out.skipped, out.failed], [true, 0, 1, 0], name)
      assert.ok(existsSync(join(dir, 'new.txt')) && existsSync(join(dir, 'base.txt')) && !existsSync(`${dir}.removing`), name)
    } finally {
      c.clean()
    }
  }
})

// Only Windows refuses to move a folder that a program is working in.
if (process.platform === 'win32') {
  test('a program working in a subfolder is found before anything is deleted', async () => {
    const c = computer()
    let program: ReturnType<typeof spawn> | undefined
    try {
      const dir = c.tree(c.repo('demo'), 'busy')
      put(dir, 'sub/kept.txt')
      git(dir, 'add', '-A')
      git(dir, 'commit', '-qm', 'sub')
      writeFileSync(join(dir, 'new.txt'), 'x')
      c.post(50, await c.find())
      program = spawn(process.execPath, ['-e', 'console.log(1); setInterval(() => {}, 1000)'], { cwd: join(dir, 'sub'), env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: ['ignore', 'pipe', 'ignore'] })
      await new Promise((ready) => program!.stdout!.once('data', ready))
      c.answer(50, SAVE)
      const out = await c.apply(50)
      assert.deepEqual([out.done, out.skipped, out.failed], [0, 1, 0])
      assert.match(readFileSync(out.result, 'utf8'), /a program is using it/)
      for (const f of ['base.txt', 'new.txt', 'sub/kept.txt', '.git']) assert.ok(existsSync(join(dir, f)), f)
    } finally {
      if (program) {
        const gone = new Promise((done) => program!.once('exit', done))
        program.kill()
        await gone
      }
      c.clean()
    }
  })
}

test('new folders, ignored folders, accented names and renames are summarised, copied and removed', async () => {
  const c = computer()
  try {
    const demo = c.repo('demo')
    const dir = c.tree(demo, 'odd')
    ignoring(dir, 'private/')
    for (const f of ['src/a.ts', 'src/inner/b.ts', 'private/key.txt', 'caf\u00e9.txt', 'a b c.txt', 'src/node_modules/p/i.js']) put(dir, f)
    git(dir, 'mv', 'base.txt', 'mov\u00e9 d.txt')
    const staged = c.tree(demo, 'staged') // the staged version is in no commit, the file on disk is
    writeFileSync(join(staged, 'base.txt'), 'staged only')
    git(staged, 'add', 'base.txt')
    writeFileSync(join(staged, 'base.txt'), 'base.txt')
    const card = await c.find()
    const text = bare(c.list(card))
    assert.doesNotMatch(text, /could not be read/)
    for (const f of ['src/a.ts (untracked', 'src/inner/b.ts (untracked', 'private/key.txt (ignored', 'caf\u00e9.txt (untracked', 'a b c.txt (untracked', 'mov\u00e9 d.txt (staged']) assert.ok(text.includes(f), f)
    assert.match(text, /Workspace staged in demo: .*Does not look safe to remove without saving/)
    c.post(50, card)
    c.answer(50, SAVE)
    const out = await c.apply(50)
    assert.deepEqual([out.done, out.skipped, out.failed], [2, 0, 0])
    assert.ok(!existsSync(dir) && !existsSync(`${dir}.removing`))
    for (const f of ['src/a.ts', 'src/inner/b.ts', 'private/key.txt', 'caf\u00e9.txt', 'a b c.txt']) assert.equal(readFileSync(join(savedAt(c, 'odd'), f), 'utf8'), f)
    assert.equal(readFileSync(join(savedAt(c, 'odd'), 'mov\u00e9 d.txt'), 'utf8'), 'base.txt')
    assert.deepEqual(parseStatus('R  new.txt\0old.txt\0?? x\0').entries.map((e: any) => e.path), ['new.txt', 'x'])
  } finally {
    c.clean()
  }
})

test('more uncommitted files than can be copied are named and left in place', async () => {
  const c = computer()
  try {
    const dir = c.tree(c.repo('demo'), 'big')
    for (let i = 0; i <= MAX_FILES; i += 1) put(dir, `out/${i}`, '')
    const card = await c.find(NOW, '--preview')
    assert.match(card.notes.join('\n'), /more uncommitted files than can be copied: big\./)
    assert.equal(card.rows, 0)
  } finally {
    c.clean()
  }
})

test('files on a path too long for Git alone are named and copied, new or ignored', async () => {
  const c = computer()
  try {
    const demo = c.repo('demo')
    const dir = c.tree(demo, 'long')
    ignoring(dir, 'out/')
    const deep = Array(3).fill('a-long-folder-name-that-people-really-do-have-in-generated-projects-0123456789').join('/')
    const files = [`research/${deep}/only-copy.md`, `out/${deep}/only-copy.md`]
    for (const f of files) put(dir, f)
    assert.ok(join(dir, files[1]).length > 260)
    // Git without the setting warns and exits with 0; that is taken as a folder that could not be read.
    if (process.platform === 'win32') await assert.rejects(realExec('git', ['-c', 'core.longpaths=false', '-C', dir, 'status', '--porcelain', '--ignored']), (e: any) => e.unread === true)
    const card = await c.find()
    for (const f of files) assert.ok(bare(c.list(card)).includes(f), f)
    c.post(50, card)
    c.answer(50, SAVE)
    const out = await c.apply(50)
    assert.deepEqual([out.done, out.skipped, out.failed], [1, 0, 0])
    assert.ok(!existsSync(dir))
    for (const f of files) assert.equal(readFileSync(join(savedAt(c, 'long'), f), 'utf8'), f)
  } finally {
    c.clean()
  }
})

// ---- the card as the owner reads it ----
/** The row numbers the card's tables name, ranges spelt out. */
const accounted = (text: string) => [...text.matchAll(/^\| (\d+)(?: to (\d+))? \|/gm)].flatMap(([, a, b]) => Array.from({ length: Number(b ?? a) - Number(a) + 1 }, (_, i) => Number(a) + i)).sort((x, y) => x - y)
const upTo = (n: number) => Array.from({ length: n }, (_, i) => i + 1)
const chatRow = (n: number, title = `Chat number ${n}`) => ({ n, kind: 'chat', safe: true, where: 'Mason', what: `Chat ${n} of Mason "${title}"`, why: 'quiet since 2027-01-18, no item', cell: { name: title, why: 'Quiet since 18 Jan' } })
const unsavedRow = (n: number) => ({ n, kind: 'unsaved', safe: false, where: 'demo', what: `Workspace w${n} in demo`, why: 'quiet', lose: 'node_modules/ (rebuilt by the project)', cell: { files: '1, `a.txt`, found nowhere else', safe: false } })

/** A card with `chats` finished chats, each with a long title, and as many workspaces with a new file. */
function chatsAndTrees(chats: number, trees: number) {
  const c = computer()
  const demo = c.repo('demo')
  for (let i = 1; i <= chats; i += 1) {
    c.chat(`c${i}`, 'mason')
    c.world.chats.Mason.push({ id: `c${i}`, title: `Chat number ${i} with a title long enough to fill its row`.padEnd(60, '.'), lastActivityAt: ago(3), home: false, self: false, closed: false })
  }
  for (let i = 1; i <= trees; i += 1) writeFileSync(join(c.tree(demo, `dirty${i}`), 'new.txt'), 'x')
  return { ...c, demo }
}

test('a card says what to decide first, names each row in a table and is accepted as posted', async () => {
  const c = chatsAndTrees(2, 1)
  try {
    const card = await c.find()
    const text = readFileSync(card.text, 'utf8')
    assert.ok(text.startsWith('**Clean up 3 leftovers?** 2 finished chats are safe to close. 1 workspace holds uncommitted files and needs a look.\n'), text)
    assert.match(text, /## Needs a look: 1 workspace\n[\s\S]*\| 3 \| dirty1 \(\[demo\]\([^)]*\)\) \| \*\*Save first\*\*\. 1, `new\.txt`, found nowhere else \|[\s\S]*## Safe to close: 2 chats\n[\s\S]*<details><summary>Mason \(2\)<\/summary>\n\n\| # \| Chat \| Why \|/)
    assert.ok(text.includes('| # | Workspace | Uncommitted files |\n| --- | --- | --- |\n'), text)
    assert.match(text, /\| 1 \| Chat number 1 with a title long enough to fill its row\.* \| Quiet since 17 Jan \|/)
    assert.match(text, /\| \*\*Yes, the proven safe ones\*\* \| Closed \| Left alone \|\n\| \*\*Yes, everything listed\*\* \| Closed \| Files copied, folder removed \|\n\| \*\*Save uncommitted work, then remove those workspaces\*\* \| Left alone \| Files copied, folder removed \|/)
    assert.match(text, /Card [0-9a-f]{8}\.\n\n<\/details>$/)
    assert.deepEqual(accounted(text), upTo(3))
    c.post(50, card)
    c.answer(50, 'Yes, everything listed')
    const out = await c.apply(50)
    assert.deepEqual([out.done, out.skipped, out.failed], [3, 0, 0])
  } finally {
    c.clean()
  }
})

test('a card with no workspaces, or with no chats, leaves those parts out and is accepted', async () => {
  for (const [chats, trees, answer] of [[2, 0, 'yes'], [0, 2, 'Save uncommitted work, then remove those workspaces']] as const) {
    const c = chatsAndTrees(chats, trees)
    try {
      const card = await c.find()
      const text = readFileSync(card.text, 'utf8')
      assert.equal(/## Needs a look|uncommitted|workspaces?\b/i.test(text.split('<summary>What I left alone')[0]), trees > 0, text)
      assert.equal(/## Safe to|\bchats?\b/i.test(text.split('<summary>What I left alone')[0]), chats > 0, text)
      assert.deepEqual(accounted(text), upTo(2))
      c.post(50, card)
      c.answer(50, answer)
      assert.equal((await c.apply(50)).done, 2)
    } finally {
      c.clean()
    }
  }
})

test('a large card folds further, still accounts for every row a yes acts on, and is accepted', async () => {
  // Branches go into ranges first; a card of chats then drops why each is listed, and keeps every name.
  const rows = [...upTo(75).map((n) => chatRow(n, `Chat number ${n} with a title long enough to fill its row`)), unsavedRow(76)]
  const card = { code: 'abcd1234', rows, later: 3, notes: ['Not looked at: ports.'] }
  const sizes = FOLDS.map((f) => cardText(card, false, f).length)
  assert.ok(sizes.slice(0, -1).every((s) => s > MAX_CARD) && sizes.at(-1)! <= MAX_CARD, String(sizes))
  const short = cardText(card, false, FOLDS.at(-1))
  assert.deepEqual(accounted(short), upTo(76))
  assert.ok(rows.slice(0, 75).every((r) => short.includes(`| ${r.n} | ${r.cell!.name} |\n`)))
  assert.ok(short.includes('- 3 more leftovers, held for a later card'))

  const c = chatsAndTrees(80, 0)
  try {
    const made = await c.find()
    const text = readFileSync(made.text, 'utf8')
    assert.ok(text.length <= MAX_CARD && !text.includes('| Why |'), String(text.length))
    assert.deepEqual([made.rows, made.later, accounted(text).length], [80, 0, 80])
    c.post(50, made)
    c.answer(50, 'yes')
    assert.equal((await c.apply(50)).done, 80)
  } finally {
    c.clean()
  }
})

test('a card too long even folded leaves rows for a later card, and says how many', async () => {
  const c = chatsAndTrees(120, 0)
  try {
    const made = await c.find()
    const text = readFileSync(made.text, 'utf8')
    assert.ok(text.length <= MAX_CARD && made.later > 0)
    assert.equal(made.rows + made.later, 120)
    assert.deepEqual(accounted(text), upTo(made.rows))
    assert.ok(text.includes(`- ${made.later} more leftovers, held for a later card`))
  } finally {
    c.clean()
  }
})

test('a card that was open in the old format is still answered', async () => {
  const c = small()
  try {
    const card = await c.find()
    const file = card.text.replace(/\.md$/, '.json')
    const stored = JSON.parse(readFileSync(file, 'utf8'))
    const old = cardText({ code: stored.code, date: '2027-01-20', rows: stored.rows }, true)
    writeFileSync(file, JSON.stringify({ ...stored, text: old }))
    writeFileSync(card.text, old)
    assert.ok(old.startsWith(`Cleanup card ${stored.code},`) && !old.includes(`Card ${stored.code}.`))
    c.post(50, card)
    c.answer(50, 'yes')
    assert.equal((await c.apply(50)).done, 4)
  } finally {
    c.clean()
  }
})
