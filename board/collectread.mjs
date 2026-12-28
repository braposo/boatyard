// The Janitor's collector, the reading half, and its command line. Run it with Orca's own Node while
// Orca is open (see README). It calls no model and changes nothing: Orca's databases are opened
// read-only, and nothing is saved.
//
// Private bots come first. Their names come only from this computer's Boatyard settings, and every
// later read is limited to the chats, items and logs that are known not to be theirs. To know which
// those are, it reads ids, folders and start links of every chat, and nothing else of a private one.
import { createReadStream, existsSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { readSettings } from '../bundled/pick.mjs'
import { runSummary } from './botstats.mjs'
import { LOOKBACK_DAYS, loadsIn, loadsOfCall, summariseSkills } from './skillloads.mjs'
import { isItemRef, normalizeBots, normalizeUsage } from './normalize.mjs'
import { runCli } from './read.mjs'
import { DAY_MS, OUTSIDE, PRIVATE, UNKNOWN, addUsage, chooseLogs, parseArgs, placeChats, splitBots, stop, summarise, toJson, toText, usageRow } from './collect.mjs'

export function orcaDataDir(env = process.env, home = homedir()) {
  if (env.ORCA_USER_DATA_PATH) return env.ORCA_USER_DATA_PATH
  if (process.platform === 'win32') return join(env.APPDATA || join(home, 'AppData', 'Roaming'), 'orca')
  if (process.platform === 'darwin') return join(home, 'Library', 'Application Support', 'orca')
  return join(env.XDG_CONFIG_HOME || join(home, '.config'), 'orca')
}

const list = (dir) => {
  try {
    return readdirSync(dir, { withFileTypes: true })
  } catch {
    return []
  }
}
export const slashes = (p) => p.replaceAll('\\', '/').replace(/\/+$/, '').toLowerCase()

/** The bot folder a path is in: its slug, '' for a path outside every bot folder. */
export function slugOfPath(path, botsRoot) {
  const p = slashes(path)
  const root = slashes(botsRoot) + '/'
  return p.startsWith(root) ? p.slice(root.length).split('/')[0] : ''
}

// ---- private bots and the rest ----
/** The private names, or a stop. Stricter than the panel: no file could mean no private bots, but it
 *  could also mean the wrong folder, and that would include everyone. */
export function readPrivateNames(settingsFile) {
  const settings = existsSync(settingsFile) ? readSettings(settingsFile) : { broken: true }
  if (settings.broken) throw stop('Your Boatyard settings could not be read, so private bots could not be left out. Nothing was collected. If you have no private bots and no settings file yet, save any setting in Boatyard, Bots, Defaults.')
  return settings.value.privateBots ?? []
}

function readBotFolders(botsRoot) {
  return list(botsRoot)
    .filter((d) => d.isDirectory())
    .map((d) => {
      try {
        const { id, name } = JSON.parse(readFileSync(join(botsRoot, d.name, 'bot.json'), 'utf8'))
        if (typeof id === 'string' && typeof name === 'string') return { slug: d.name, id, name }
      } catch {}
      return { slug: d.name, id: null, name: null }
    })
}

// ---- Orca's databases ----
async function openDb(file) {
  const { DatabaseSync } = await import('node:sqlite')
  if (!existsSync(file)) throw new Error('missing')
  const db = new DatabaseSync(file, { readOnly: true, timeout: 5000 })
  return { all: (sql, ...args) => db.prepare(sql).all(...args), close: () => db.close() }
}

export async function withDbs(dir, names, use) {
  const dbs = []
  try {
    for (const n of names) dbs.push(await openDb(join(dir, n)))
    return await use(...dbs)
  } finally {
    for (const d of dbs) d.close()
  }
}

/** Who every chat belongs to. All four databases are needed: with one missing, a private bot's worker
 *  could look like nobody's. */
export function readPlaces(dir, { botsRoot, bySlug, kept, privateIds }) {
  return withDbs(dir, ['agent-session-domain.db', 'orchestration.db', 'bot-work.sqlite', 'bot-items.sqlite'], (sessions, orch, work, items) => {
    const chats = sessions
      .all(
        `select session_id id, json_extract(record_json,'$.location.workspaceId') workspace, json_extract(record_json,'$.location.workspaceKind') kind,
         json_extract(record_json,'$.launchDirectory') folder, json_extract(record_json,'$.provider') provider, json_extract(record_json,'$.updatedAt') updated,
         (select json_group_array(json_extract(h.value,'$.handle.sessionId')) from json_each(record_json,'$.providerHandleChain') h) handles
         from agent_session_records`
      )
      .map((c) => ({ ...c, slug: c.folder ? slugOfPath(c.folder, botsRoot) : null }))
    if (chats.length && !chats.some((c) => c.workspace && c.kind)) throw new Error('shape')
    const privateCwd = sessions
      .all('select distinct session_id id, cwd from journal_rewind_checkpoints where cwd is not null')
      .filter((r) => bySlug.get(slugOfPath(r.cwd, botsRoot)) === PRIVATE)
      .map((r) => r.id)
    const botOf = new Map(work.all('select dispatch_id d, bot_id b from bot_work').map((r) => [r.d, r.b]))
    const dispatches = orch
      .all('select id, creator_orca_session_id creator, assignee_orca_session_id assignee from dispatch_contexts order by created_at, rowid')
      .filter((d) => d.assignee)
      .map((d) => ({ creator: plain(d.creator), assignee: plain(d.assignee), botId: botOf.get(d.id) ?? null }))
    const itemChats = items.all('select chat_id chat, owner_bot_id botId from items where chat_id is not null').map((i) => ({ chat: plain(i.chat), botId: i.botId }))
    const places = placeChats({ chats, bySlug, kept, privateIds, dispatches, itemChats, privateCwd })
    const handles = new Map()
    for (const c of chats) if (c.provider === 'claude') for (const h of JSON.parse(c.handles)) if (h) handles.set(h, [...(handles.get(h) ?? []), c.id])
    const agents = chats.map((c) => ({ id: c.id, provider: c.provider, updated: c.updated }))
    return { places, handles, agents, assignees: new Set(dispatches.map((d) => d.assignee)), workspaces: new Set(chats.filter((c) => [PRIVATE, UNKNOWN].includes(places.get(c.id))).map((c) => c.workspace)) }
  })
}
export const plain = (id) => (typeof id === 'string' ? id.replace(/^orca_session_id:/, '') : null)

export function readItems(dir, kept) {
  return withDbs(dir, ['bot-items.sqlite', 'orchestration.db'], (db, orch) => {
    const ids = JSON.stringify([...kept.keys()])
    const mine = 'owner_bot_id in (select value from json_each(?))'
    const running = new Set(orch.all("select id from dispatch_contexts where status in ('pending','dispatched')").map((r) => r.id))
    const busy = new Set(db.all(`select l.item_uid uid, l.ref from item_links l join items i on i.uid = l.item_uid where l.kind = 'dispatch' and i.${mine}`, ids).filter((l) => running.has(l.ref)).map((l) => l.uid))
    const items = db
      .all(
        `select uid, number, owner_bot_id botId, status, created_at createdAt, last_activity_at lastActivityAt, snoozed_until snoozedUntil,
         coalesce((select created_at from item_events e where e.id = items.wait_event), last_activity_at) waitingSince from items where ${mine}`,
        ids
      )
      .map((i) => ({ ...i, workerRunning: busy.has(i.uid) }))
    const events = db.all(
      `select e.item_uid uid, i.owner_bot_id botId, e.kind, e.created_at at, json_extract(e.data,'$.from') "from",
       case e.kind when 'made' then json_extract(e.data,'$.status') else json_extract(e.data,'$.to') end "to"
       from item_events e join items i on i.uid = e.item_uid where e.kind in ('made','status') and i.${mine}`,
      ids
    )
    if (items.some((i) => !Number.isFinite(i.createdAt)) || events.some((e) => typeof e.to !== 'string')) throw new Error('shape')
    return { items, events }
  })
}

/** Start and end of each turn, only for chats that are placed. */
function readTurns(dir, places, { since, until }) {
  const allowed = [...places].filter(([, p]) => p !== PRIVATE && p !== UNKNOWN).map(([id]) => id)
  const unknown = [...places].filter(([, p]) => p === UNKNOWN).map(([id]) => id)
  return withDbs(dir, ['agent-session-domain.db'], (db) => {
    const rows = db.all(
      `select session_id chat, json_extract(payload_json,'$.body.startedAt') start, turn_completed_at end, lifecycle_state state
       from journal_items where kind = 'turn' and session_id in (select value from json_each(?))`,
      JSON.stringify(allowed)
    )
    if (rows.some((r) => !Number.isFinite(r.start) || (r.end !== null && !Number.isFinite(r.end)))) throw new Error('shape')
    const active = db.all('select session_id id, last_activity_at at from journal_chat_state where session_id in (select value from json_each(?))', JSON.stringify(unknown))
    return {
      rows: rows.filter((r) => r.start < until && (r.end === null ? r.state === 'running' : r.end > since)).map((r) => ({ chat: r.chat, owner: places.get(r.chat), start: r.start, end: r.end })),
      unplaced: active.filter((r) => r.at >= since).length
    }
  })
}

/** Finished and unfinished turns of this period and the one before, with the waits for the owner inside
 *  them. An approval or question is recorded when it is put to the owner and again when answered. */
function readResponses(dir, { places, assignees }, { since, until }) {
  const allowed = JSON.stringify([...places].filter(([, p]) => p !== PRIVATE && p !== UNKNOWN).map(([id]) => id))
  const mine = 'session_id in (select value from json_each(?))'
  return withDbs(dir, ['agent-session-domain.db'], (db) => {
    const waits = new Map()
    for (const w of db.all(`select session_id chat, json_extract(payload_json,'$.observedAt') asked, json_extract(payload_json,'$.body.resolution.resolvedAt') answered from journal_items where kind in ('approval','question') and ${mine}`, allowed)) {
      if (!Number.isFinite(w.asked)) throw new Error('shape')
      waits.set(w.chat, [...(waits.get(w.chat) ?? []), [w.asked, Number.isFinite(w.answered) ? w.answered : null]])
    }
    const rows = db.all(`select session_id chat, json_extract(payload_json,'$.body.startedAt') start, turn_completed_at end, lifecycle_state state, json_extract(payload_json,'$.body.outcome') outcome from journal_items where kind = 'turn' and turn_completed_at is not null and ${mine}`, allowed)
    const completed = rows.filter((r) => r.state === 'completed')
    if (rows.some((r) => !Number.isFinite(r.start) || !Number.isFinite(r.end)) || (completed.length && !completed.some((r) => typeof r.outcome === 'string'))) throw new Error('shape')
    return {
      oldest: rows.reduce((t, r) => Math.min(t, r.start), Infinity),
      turns: rows
        .filter((r) => r.end >= since - (until - since) && r.end < until)
        .map((r) => ({ chat: r.chat, owner: places.get(r.chat), worker: assignees.has(r.chat), start: r.start, end: r.end, finished: r.state === 'completed' && r.outcome === 'success', waits: waits.get(r.chat) ?? [] }))
    }
  })
}

function readWorkers(dir, places) {
  return withDbs(dir, ['orchestration.db'], (db) =>
    db
      .all('select d.creator_orca_session_id creator, d.assignee_orca_session_id assignee, d.created_at at, w.state from dispatch_contexts d left join worker_dispatches w on w.dispatch_id = d.id')
      .map((d) => ({ owner: places.get(plain(d.assignee)) ?? UNKNOWN, at: Date.parse(`${String(d.at).replace(' ', 'T').replace(/Z$/, '')}Z`), state: d.state }))
      .filter((d) => d.owner !== PRIVATE && d.owner !== UNKNOWN)
  )
}

// ---- Claude's logs ----
function logFiles(roots, since) {
  const files = []
  for (const root of roots) {
    for (const dir of list(root)) {
      if (!dir.isDirectory()) continue
      const walk = (path, chat) => {
        for (const f of list(path)) {
          const full = join(path, f.name)
          if (f.isDirectory()) walk(full, chat ?? f.name) // a chat's own subagents sit under its id
          else if (f.name.endsWith('.jsonl')) {
            const at = statSync(full, { throwIfNoEntry: false })?.mtimeMs ?? 0
            files.push({ path: full, dir: dir.name, chat: chat ?? f.name.slice(0, -6), at, inWindow: at >= since })
          }
        }
      }
      walk(join(root, dir.name), null)
    }
  }
  return files.sort((a, b) => a.at - b.at)
}

async function readUsage({ roots, places, handles, bySlug, botsRoot, turns }, { since, until }) {
  const files = logFiles(roots, since)
  if (!files.length) throw new Error('missing')
  const { open, unplaced } = chooseLogs({ files, handles, places, bySlug, botsRoot })
  const byKey = new Map()
  let answers = 0
  for (const f of open) {
    if (!f.inWindow) continue
    for await (const line of createInterface({ input: createReadStream(f.path, 'utf8'), crlfDelay: Infinity })) {
      const row = usageRow(line)
      if (!row) continue
      answers += 1
      // A chat can move into another folder part way through.
      if (row.at < since || row.at >= until || bySlug.get(slugOfPath(row.cwd, botsRoot)) === PRIVATE) continue
      addUsage(byKey, row, handles.get(f.chat)?.at(-1) ?? f.chat, f.owner)
    }
  }
  if (!answers && open.some((f) => f.inWindow)) throw new Error('shape')
  const logged = new Set(files.map((f) => f.chat))
  const worked = new Set(turns?.rows.map((t) => t.chat))
  const lost = new Set([...handles].filter(([h, ids]) => !logged.has(h) && ids.some((id) => worked.has(id))).flatMap(([, ids]) => ids))
  for (const [h, ids] of handles) if (logged.has(h)) for (const id of ids) lost.delete(id)
  return { rows: [...byKey.values()], unplaced: new Set(unplaced.filter((f) => f.inWindow).map((f) => f.chat)).size, withoutLog: [...lost].map((id) => places.get(id)).filter((p) => p !== PRIVATE && p !== UNKNOWN) }
}

/** The skills a bot is offered: turned-off and hidden ones are not. */
function installedSkills(botsRoot, folders, kept) {
  const out = new Map()
  for (const f of folders.filter((x) => kept.get(x.id)?.listed)) {
    const dir = join(botsRoot, f.slug, 'skills')
    const skills = []
    for (const e of list(dir)) {
      const file = join(dir, e.name, 'SKILL.md')
      const stat = !e.name.startsWith('_') && statSync(file, { throwIfNoEntry: false })
      if (!stat || /^disable-model-invocation: true\r?$/m.test(readFileSync(file, 'utf8').slice(0, 2000))) continue
      skills.push({ name: e.name, since: statSync(join(dir, e.name)).birthtimeMs || stat.mtimeMs })
    }
    out.set(f.id, skills)
  }
  return out
}

/** The file reads and shell commands of Antigravity chats, from Orca's own record of each chat, a
 *  subagent's calls included. Only the path or command, folder, state and time are selected, never
 *  what a call returned. It throws when those chats took turns and no call can be recognised: that is
 *  a record that changed shape, not a count of none. */
function readAntigravityCalls(dir, ids, from) {
  return withDbs(dir, ['agent-session-domain.db'], (db) => {
    const chats = JSON.stringify(ids)
    const mine = 'session_id in (select value from json_each(?))'
    const rows = db.all(
      `select session_id chat, item_id item, json_extract(payload_json,'$.observedAt') at, json_extract(payload_json,'$.body.name') name,
       json_extract(payload_json,'$.body.state') state, coalesce(json_extract(payload_json,'$.body.input.Path'), json_extract(payload_json,'$.body.input.file_path')) path,
       json_extract(payload_json,'$.body.input.command') command, json_extract(payload_json,'$.body.input.cwd') cwd
       from journal_items where kind = 'tool-call' and ${mine} and json_extract(payload_json,'$.observedAt') >= ?`,
      chats,
      from
    )
    const known = rows.some((r) => (r.name === 'read_file' && r.path) || (['execute', 'shell'].includes(r.name) && r.command))
    if (!known && db.all(`select 1 from journal_items where kind = 'turn' and ${mine} and turn_completed_at >= ? limit 1`, chats, from).length) throw new Error('shape')
    return rows
  })
}

/** Skill loads over the period and, for unused ones, the last four weeks. The logs are chosen before
 *  any is opened, so a private bot's is never read. */
async function readSkills({ dataDir, roots, places, handles, agents, bySlug, botsRoot, folders, kept }, { since, until }) {
  const from = Math.min(since, until - LOOKBACK_DAYS * DAY_MS)
  const files = logFiles(roots, from)
  if (!files.length) throw new Error('missing')
  const { open } = chooseLogs({ files, handles, places, bySlug, botsRoot })
  const loads = new Map()
  const doubts = new Map()
  const active = new Set()
  const take = (l, owner, chat, agent) => {
    // A chat can move into another folder part way through; a resumed log repeats its lines.
    if (l.at < from || l.at >= until || bySlug.get(slugOfPath(l.cwd, botsRoot)) === PRIVATE || loads.has(l.id)) return
    if (l.maybe) {
      ;(doubts.get(owner) ?? doubts.set(owner, new Set()).get(owner)).add(l.maybe)
      return
    }
    // A skill file in a private bot's folder, or in one that cannot be told apart, is never named.
    const folder = l.bot === null ? null : bySlug.get(l.bot)
    if (folder === undefined || folder === PRIVATE || folder === UNKNOWN) return
    loads.set(l.id, { owner, chat, at: l.at, skill: l.skill, agent })
  }
  for (const f of open.filter((x) => x.inWindow)) {
    active.add(f.owner)
    for await (const line of createInterface({ input: createReadStream(f.path, 'utf8'), crlfDelay: Infinity })) {
      for (const l of loadsIn(line)) take(l, f.owner, handles.get(f.chat)?.at(-1) ?? f.chat)
    }
  }
  const recent = agents.filter((c) => !(Date.parse(c.updated) < from || c.updated < from) && places.get(c.id) !== PRIVATE && places.get(c.id) !== UNKNOWN)
  const theirs = recent.filter((c) => c.provider === 'antigravity')
  let antigravity = true
  try {
    for (const r of await readAntigravityCalls(dataDir, theirs.map((c) => c.id), from)) {
      for (const l of loadsOfCall({ ...r, id: `${r.chat} ${r.item}` })) take(l, places.get(r.chat), r.chat, 'antigravity')
    }
    for (const c of theirs) active.add(places.get(c.id))
  } catch {
    antigravity = false // reported as not measured; Claude's counts stand
  }
  const measured = antigravity ? ['claude', 'antigravity'] : ['claude']
  const unmeasured = new Set(recent.filter((c) => !measured.includes(c.provider)).map((c) => places.get(c.id)))
  // How far the logs reach: the oldest one still there, since Claude deletes older ones.
  const oldest = logFiles(roots, 0)[0].at
  return { loads: [...loads.values()], doubts, installed: installedSkills(botsRoot, folders, kept), active, unmeasured, oldest, antigravity }
}

// ---- Orca's commands ----
export async function result(run, args) {
  const page = JSON.parse(await run(args))
  if (page?.ok !== true || !page.result) throw new Error('shape')
  return page.result
}

/** Automation runs in the period, per kept bot. Orca lists every automation at once; a private bot's
 *  is dropped by its bot id, and its runs are never asked for. */
async function readAutomations(run, kept, { since, until }) {
  const { automations } = await result(run, ['automations', 'list', '--json'])
  const out = new Map()
  for (const a of automations.filter((x) => kept.has(x?.bot?.botId) && isItemRef(x.id))) {
    const { runs } = await result(run, ['automations', 'runs', '--id', a.id, '--json'])
    const s = runSummary('', runs.filter((r) => r.createdAt >= since && r.createdAt < until))
    const had = out.get(a.bot.botId) ?? { runs: 0, failed: 0 }
    out.set(a.bot.botId, { runs: had.runs + s.runs, failed: had.failed + s.failed })
  }
  return out
}

async function countCleanable(run, hidden) {
  const { rows } = await result(run, ['workspace', 'cleanup', 'preview', '--json'])
  if (rows.some((r) => typeof r?.evaluation?.action !== 'string')) throw new Error('shape')
  return rows.filter((r) => r.evaluation.action !== 'keep' && !hidden.has(r.worktreeId)).length
}

/** Says which heavy chats are their bot's Home Chat: true, false, or null when Orca did not say. Only
 *  the chat's id and Home mark are taken from Orca's list, never a title or any text. A chat of no
 *  bot, or of a removed one, is no Home Chat. False means every name was looked up. */
async function markHomes(run, heavy, kept) {
  const listed = new Set([...kept.values()].filter((b) => b.listed).map((b) => b.name))
  const homes = new Map()
  for (const name of new Set(heavy.map((h) => h.bot).filter((n) => listed.has(n)))) {
    try {
      const { chats } = await result(run, ['bot', 'chats', '--bot', name, '--json'])
      homes.set(name, chats.find((c) => c.home === true)?.id ?? null)
    } catch {
      homes.set(name, null)
    }
  }
  for (const h of heavy) {
    const home = homes.get(h.bot)
    h.home = home === undefined ? false : home === null ? null : h.chat === home
  }
}

const memorySizes = (botsRoot, folders, kept) =>
  folders.filter((f) => kept.get(f.id)?.listed).map((f) => ({ botId: f.id, bytes: statSync(join(botsRoot, f.slug, 'MEMORY.md'), { throwIfNoEntry: false })?.size ?? 0 }))

/** The period and the bots a run may look at, private ones already apart. It stops when it cannot tell. */
export async function begin(argv, { now, run, home }) {
  const args = parseArgs(argv, now)
  const botsRoot = join(home, '.orca', 'bots')
  const privateNames = readPrivateNames(join(home, '.orca', 'boatyard', 'settings.json'))
  // Orca's own list also shows Orca is running, so opening its databases creates no files beside them.
  let listed
  try {
    listed = normalizeBots(JSON.parse(await run(['bot', 'list', '--json']))).bots
  } catch {
    throw stop('Orca did not list its bots. Open Orca, and run this with Orca’s own Node. Nothing was collected.')
  }
  const folders = readBotFolders(botsRoot)
  const { kept, privateIds, bySlug } = splitBots(folders, listed, privateNames)
  const idOf = (name) => {
    if (name === null) return null
    const named = [...kept.values()].filter((b) => b.name.toLowerCase() === name.toLowerCase())
    const id = (named.find((b) => b.listed) ?? named[0])?.id
    if (!id) throw stop('There is no bot with that name to report on.')
    return id
  }
  return { args, botsRoot, privateNames, listed, folders, kept, privateIds, bySlug, botId: idOf(args.bot), selfId: idOf(args.self) }
}

/** Reads everything for one period and returns the summary. Paths and `run` can be replaced in tests. */
export async function collect(argv, { now = Date.now(), run = runCli, home = homedir(), dataDir = orcaDataDir(), logRoots } = {}) {
  const { args, botsRoot, folders, kept, privateIds, bySlug, botId, selfId } = await begin(argv, { now, run, home })
  const missing = []
  const attempt = async (label, read) => {
    try {
      return await read()
    } catch {
      missing.push(label) // the reason could quote a file, so only the label is kept
      return null
    }
  }
  const window = { since: args.since, until: args.until, botId, selfId }
  const who = await attempt('who each chat belongs to', () => readPlaces(dataDir, { botsRoot, bySlug, kept, privateIds }))
  const found = await attempt('items', () => readItems(dataDir, kept))
  const turns = who && (await attempt('working time', () => readTurns(dataDir, who.places, window)))
  const responses = who && (await attempt('turn times', () => readResponses(dataDir, who, window)))
  const workers = who && (await attempt('workers', () => readWorkers(dataDir, who.places)))
  const roots = logRoots ?? [join(home, '.claude', 'projects'), ...list(join(dataDir, 'claude-profiles')).map((d) => join(dataDir, 'claude-profiles', d.name, 'home', 'projects'))]
  // Account folders usually link to one shared log folder: each is read once.
  const real = [...new Set(roots.filter(existsSync).map((r) => realpathSync(r)))]
  const usage = who && (await attempt('Claude tokens', () => readUsage({ roots: real, ...who, bySlug, botsRoot, turns }, window)))
  const skills = who && (await attempt('skill loads', () => readSkills({ dataDir, roots: real, ...who, bySlug, botsRoot, folders, kept }, window)))
  if (!who) missing.push('working time', 'turn times', 'workers', 'Claude tokens', 'skill loads')
  const [automations, limits, workspacesToClean] = await Promise.all([
    attempt('automation runs', () => readAutomations(run, kept, window)),
    attempt('weekly limits', async () => normalizeUsage(JSON.parse(await run(['account', 'list', '--json'])))),
    who ? attempt('workspaces to clean up', () => countCleanable(run, who.workspaces)) : null
  ])
  const memory = await attempt('memory sizes', () => memorySizes(botsRoot, folders, kept))
  const data = { items: found?.items ?? null, events: found?.events ?? null, turns, responses, workers, usage, automations, limits, workspacesToClean, memory }
  const summary = summarise({ window, now, bots: kept, data, missing })
  const nameOf = (id) => kept.get(id)?.name ?? (id === OUTSIDE && !botId ? 'Not tied to a bot' : null)
  const heavy = summary.health.heavyChats ?? []
  await markHomes(run, heavy, kept)
  if (heavy.some((h) => h.home === null)) summary.notMeasured.push('which heavy chats are Home Chats')
  summary.skills = skills ? summariseSkills(skills, window, nameOf) : null
  if (skills && !skills.antigravity) summary.notMeasured.push('Antigravity skill loads')
  return { summary, json: args.json }
}

const invoked = (() => {
  try {
    return Boolean(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
  } catch {
    return false
  }
})()
if (invoked) {
  try {
    const { summary, json } = await collect(process.argv.slice(2))
    const text = toJson(summary)
    process.stdout.write((json ? text : toText(JSON.parse(text))) + '\n')
  } catch (e) {
    process.stderr.write(`${e?.code === 'stop' ? e.message : 'The collector failed. Nothing was printed or saved.'}\n`)
    process.exitCode = 2
  }
}
