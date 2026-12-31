// Boatyard worker: read-only handlers, a pure form check (offer.build), and click-only actions: show a workspace,
// an item or a bot's chat, keep a supervised worker open, and (each only after an explicit confirm) stop a worker, close a
// finished terminal, close the idle chats, copy or move a skill inside a bot's skills folders, save a template, or change a bot's
// default agent, model or effort, or switch off something from your own setup (and undo it). For a bot you turned
// "Switch model by usage" on for, and no other, it also changes that default by itself, and moves that bot's work
// when it stops at a usage limit (stops or closes it, then creates a one-time bot run). For a provider past
// the weekly line it alerts, saves what you choose, and (after a confirm) sends an open chat one message asking
// it to hand its work over, or changes a bot's default so its Home Chat moves. The only things stored are
// the bot you chose to handle create requests, usage history, the last version whose update check ran, and what the
// outside check remembers (kept, already alerted, changes made) which bots have Switch model by usage on, and what was done
// about stopped work, your choices for a provider past the weekly line, and, with
// Clean chat names on (off until you turn it on), the ids of visible bots' chats already looked at. That setting
// also takes the asking bot's name off the front of a new chat's name by itself (board/chatnames.mjs). Nothing is logged. Reads come from an open panel or editor, a five-minute timer for usage
// limits, or Orca's own events
// (agent status, workspace created or removed), at most once every 15 seconds, to keep the status bar
// count and the "needs you" alerts current. Those read only the bot list and open items. The last board
// is kept in memory, never on disk, so the panel is answered at once while it is read again. Alerts and the Workers preview stay on this computer.
// After an update it also runs your "Boatyard update check" automation, if you made one.
import { boardHidden, nameLookup, pathKey, readTitle } from './board/normalize.mjs'
import { readBoard, readDone, readLanes, readBotStats, readItem, readLedger, readStatus, readStatusTimes, readWorkerSessions, runCli } from './board/read.mjs'
import { admit, buildChats, createOwnership, isBotPlace, linkedProjects, projectNamer, quietSince } from './board/status.mjs'
import { MAX_FINISHED, liveWorkers, mergeFinished } from './board/ledger.mjs'
import { closeIdleResult, closeIdleSummary, closeSummary, controlsFor, keepResult, pickChat, releaseResult, stopResult, stopSummary } from './board/controls.mjs'
import { GROUPS, keyOfRow } from './board/statusgroups.mjs'
import { normalizeBots, normalizeUsage } from './board/normalize.mjs'
import { createStore } from './board/skillstore.mjs'
import { createSetups } from './board/setupsstore.mjs'
import { createOutside } from './board/outsidecheck.mjs'
import { alertNotice } from './board/outside.mjs'
import { itemLink, openableFile, openLink } from './board/openlink.mjs'
import { orcaDataDir } from './board/collectread.mjs'
import { randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createBoardCache } from './board/boardcache.mjs'
import { buildOffer, buildCreate } from './board/offer.mjs'
import { agentName, createDefaults, signedOutAgents } from './board/defaults.mjs'
import { updateCheck } from './board/updatecheck.mjs'
import { createFaces } from './board/avatar.mjs'
import { TYPE_NAMES, pick, readModels, readUsage } from './bundled/pick.mjs'
import { FOLLOW_TYPES, SWITCH_GAP, roleType } from './board/follow.mjs'
import { CHATS_SHOWN, chatsOn, createWeekly, holdName, holdsNow, moveMessage, paused } from './board/weekly.mjs'
import { createFollower } from './board/followstate.mjs'
import { createChatNames } from './board/chatnames.mjs'
import { createRecovery } from './board/recoverstate.mjs'
import { BUILTIN_TEMPLATES } from './board/templates.mjs'
import { HISTORY_KEY, addSnapshot, analyzeUsage, sanitize, toStored } from './board/history.mjs'
import { OUTPUT_LINES, buildWorkers, cleanOutput, createAgentAlerts, createThrottle, diffNeedsYou, needsYouNotice, readAgents, statusBarState, MAX_WORKERS } from './board/live.mjs'
import { PLACE_KEY, cleanPlace } from './board/place.mjs'

const MESSAGES = {
  cli_missing: 'The Orca command line was not found on this computer. Restart Orca, then try again.',
  cli_failed: 'The Orca command line could not read that.',
  timeout: 'Reading the board timed out.',
  bad_output: 'The board answer was not in the expected shape.',
  wrong_item: 'The item answer was for a different item than asked, so it was discarded.',
  not_listed: 'That item is not on the board. Refresh and try again.',
  wrong_bot: 'A board answer was for a different bot than asked, so it was discarded.'
}
const MIN_GAP_MS = 2000
/** Between two reads that Orca's events start. */
export const BACKGROUND_GAP_MS = 15 * 1000
/** The least time between two usage samples taken for the history when only the lanes are being read. */
const USAGE_GAP_MS = 5 * 60 * 1000
const LIMIT_GAP_MS = 5 * 60 * 1000

const HANDLER_KEY = 'handlerBot'
const OUTSIDE_GAP_MS = 30 * 60 * 1000
const TOKEN_MS = 5 * 60 * 1000
const FAIL = { cli_missing: MESSAGES.cli_missing, timeout: 'The Orca command line timed out.' }

const KEY_RE = /^[A-Za-z0-9._-]{1,80}$/
const AGENT_RE = /^[a-z0-9][a-z0-9._-]{0,39}$/

export function createActivate({ read = readBoard, lanes = read === readBoard ? readLanes : read, closed = readDone, readOne = readItem, now = () => Date.now(), run = runCli, home, examples, agents = readAgents, timers, defaults, openUrl = openLink, outside, faces, follow = false, attachmentRoot = join(orcaDataDir(), 'agent-session-attachments') } = {}) {
  return function activate(orca) {
    // Orca fails a panel request whose answer is not strict JSON, and one property set to `undefined`
    // is enough, so every answer leaves as its JSON copy.
    const handle = (name, answer) => orca.panels.handle(name, async (...args) => JSON.parse(JSON.stringify((await answer(...args)) ?? null)))
    // Only the real plugin is given `defaults`, so only it writes the live files when it starts.
    const own = defaults ?? createDefaults({ home })
    const publish = () => own.publish().catch((e) => orca.log(`defaults.publish failed: ${e && typeof e.code === 'string' ? e.code : 'error'}`))
    // Only after the live files are written, so the check an update starts reads the new ones.
    if (defaults) void publish().then((live) => live && updateCheck(orca, run))
    if (defaults) void sayNewWording().catch(() => orca.log('rule wording notice failed'))
    // An owner who changed a rule keeps their text, so they are told once when Boatyard's own differs.
    async function sayNewWording() {
      const rules = await own.newWording()
      const told = (await orca.storage.get('ruleWordingTold')) ?? {}
      const fresh = rules.filter((r) => told[r.id] !== r.shipped)
      if (!fresh.length) return
      await orca.host.call('notifications.show', { title: 'Boatyard’s rule wording differs from yours', body: `${fresh.length === 1 ? 'One rule you changed has' : `${fresh.length} rules you changed have`} other wording in Boatyard now. Yours is kept. Compare them in Bots, Defaults.` })
      await orca.storage.set('ruleWordingTold', { ...told, ...Object.fromEntries(fresh.map((r) => [r.id, r.shipped])) })
    }
    let last = null // { at, result } of what board.read would answer, held in memory only
    const openable = new Map() // `${uid} ${ref}` -> workspace id, from the last item.read; memory only
    const askChats = new Map() // uid -> the chat a held question was asked from; memory only
    const attachments = new Map() // uid -> (key -> path) of the files its comments attach; memory only
    const chatProjects = new Map() // chat id -> its item's project, from the last board read; memory only
    const workerLinks = [] // { botId, tag, refs } of each tagged item and its workers, likewise
    const shownItems = new Map() // uid -> { bot, number } of an item that was opened here; memory only
    let known = new Set() // ids from the last board read, in memory only; item.read answers only for these
    const scope = { bot: 'All bots', where: 'This computer' }

    // The owner's project names. Without them the board still shows, with titles' own spellings.
    const projectNames = () => own.projects?.() ?? {}

    // Bots come from Orca's own list; the one you chose to handle create requests is the only thing stored.
    const listBots = async () => normalizeBots(JSON.parse(await run(['bot', 'list', '--json']))).bots
    // Bots the owner marked private. Throws when the settings cannot be read.
    const privateBots = async () => (typeof own.read === 'function' ? (await own.read()).privateBots ?? [] : [])
    async function handlerState() {
      const bots = await listBots()
      let saved = null
      try {
        const v = await orca.storage.get(HANDLER_KEY)
        if (typeof v === 'string') saved = v
      } catch {}
      const chosen = bots.find((b) => b.id === saved) ?? bots.find((b) => b.name === 'Shipwright') ?? (bots.length === 1 ? bots[0] : null)
      return { bots, chosen }
    }
    const store = createStore({ home, examples, listBots, getHandler: async () => (await handlerState()).chosen, packs: async () => (await own.read()).packs })
    const pending = new Map() // token -> { exec, at }; one use, memory only, five minutes
    const follower = createFollower({ own, home: home ?? homedir(), run, now, notify: (n) => void notify(n), log: (m) => orca.log(m) })
    const recovery = createRecovery({ own, run, followed: () => follower.followed(), now, notify: (n) => void notify(n), log: (m) => orca.log(m) })
    const chatNames = createChatNames({ own, storage: orca.storage, home: home ?? homedir(), run, now, log: (m) => orca.log(m) })
    // Switch first, so a Home Chat has already moved when the stopped work is looked at. Events come
    // often, so both are looked at no more than every four minutes.
    const weekly = createWeekly({ own, run, now, notify: (n) => void notify(n), log: (m) => orca.log(m) })
    let limitsAt = null
    const lookAtLimits = () => {
      if (limitsAt !== null && now() - limitsAt < LIMIT_GAP_MS - 60_000) return
      limitsAt = now()
      void weekly.tick().then(() => follower.tick()).then(() => recovery.tick())
    }

    // Usage history: each board read that has usage records one snapshot per provider in the plugin's
    // own storage (14 days kept) and returns the trend. A storage failure does not hide saved data.
    async function usageTrend(usage, at) {
      try {
        let raw = null
        // A read that failed is not an empty history: saving over it would drop 14 days.
        raw = await orca.storage.get(HISTORY_KEY)
        const history = addSnapshot(sanitize(raw), usage, at)
        try {
          await orca.storage.set(HISTORY_KEY, toStored(history))
        } catch {}
        return analyzeUsage(history, usage, at)
      } catch {
        return null
      }
    }

    // The board is kept in memory, so the panel is answered at once while the reading goes on behind
    // it (board/boardcache.mjs). Only the real plugin is given `faces`, so only it reads the bots' pictures.
    let avatars
    // A full read records usage for the history. Events read only the lanes, so usage is sampled apart.
    let sampledAt = null
    async function sampleUsage() {
      if (sampledAt !== null && now() - sampledAt < USAGE_GAP_MS) return
      sampledAt = now()
      try {
        const usage = normalizeUsage(JSON.parse(await run(['account', 'list', '--json'])))
        if (usage.length) await usageTrend(usage, now())
      } catch {
        // no sample this time
      }
    }
    const cache = createBoardCache({
      now,
      full: (onLanes, privateNames) => {
        sampledAt = now()
        return read(run, projectNames(), privateNames, chatProjects, workerLinks, onLanes)
      },
      light: (privateNames) => lanes(run, projectNames(), privateNames),
      closed: (bots) => closed(run, bots, projectNames()),
      ...(timers ? { later: timers.setTimer } : {}),
      dress: (board) => ({ ok: true, scope, fetchedAt: now(), ...(avatars ? { avatars } : {}), ...board }),
      finish: async (board) => {
        const result = { ok: true, scope, fetchedAt: now(), ...board }
        if (faces) result.avatars = avatars = await faces().catch(() => ({}))
        if (Array.isArray(board.usage) && board.usage.length) result.usageTrend = await usageTrend(board.usage, result.fetchedAt)
        return result
      },
      onLanes: (result) => {
        // Not awaited: an alert never waits for usage.
        if (result.detailsPending) void sampleUsage()
        return afterRead(result)
      },
      onBoard: (result) => {
        last = { at: now(), result }
        known = new Set([...result.items, ...result.finished, ...(result.unconfirmed ?? [])].map((i) => i.id))
        // The open panels re-read through board.read, which answers from here.
        orca.panels.post('board.changed', { at: now() })
      },
      failure: (e) => {
        const code = e && Object.hasOwn(MESSAGES, e.code) ? e.code : 'cli_failed'
        // Reason only: a fixed code and a system error code, never item or CLI content.
        orca.log(`board.read failed: ${code}${e && typeof e.detail === 'string' ? ` (${e.detail})` : ''}`)
        return { ok: false, scope, fetchedAt: now(), code, message: MESSAGES[code] }
      }
    })
    // Private names come from this computer's settings. A list that cannot be read hides no one as
    // private: guessing could take a question off the board. Paused still comes from the bot list. A
    // change to them, or to the project names, drops what was read under the old ones.
    async function boardSettings() {
      const privateNames = await privateBots().catch(() => [])
      cache.under(JSON.stringify([privateNames, projectNames()]))
      return privateNames
    }
    // Where the sidebar panel was, so it opens there again. A failure only means it starts fresh.
    handle('place.read', async () => {
      try {
        return { ok: true, place: cleanPlace(await orca.storage.get(PLACE_KEY)) }
      } catch {
        return { ok: false }
      }
    })
    handle('place.write', async (input) => {
      const place = cleanPlace(input)
      if (!place) return { ok: false }
      try {
        await orca.storage.set(PLACE_KEY, place)
        return { ok: true }
      } catch {
        return { ok: false }
      }
    })

    handle('board.read', async (input) => {
      const privateNames = await boardSettings()
      return cache.read({ silent: input?.silent === true, privateNames })
    })

    // ---- Live: status bar count, "needs you" alerts, event-driven refresh (all memory only) ----
    let needsYou = null // the items in Needs you at the last read; null until the first read
    let barKey = null
    const alerts = createAgentAlerts({ notify: (n) => notify(n) })
    async function notify(n) {
      if (!n) return
      try {
        await orca.host.call('notifications.show', { title: n.title, body: n.body })
      } catch {
        // Notifications are a courtesy; a refusal or a closed window is not an error to report.
      }
    }
    async function afterRead(result) {
      const { next, added } = diffNeedsYou(needsYou, result.items)
      const first = needsYou === null
      needsYou = next
      const s = statusBarState(next.size)
      const key = JSON.stringify(s)
      if (key !== barKey) {
        barKey = key
        try {
          await orca.host.call('statusBar.update', { id: 'needs-you', ...s, visible: true })
        } catch {
          barKey = null
        }
      }
      if (!first) void notify(needsYouNotice(added))
      lookOutside()
    }

    // ---- Outside your setup: looked at on start and then at most every half hour; alerts only what is new ----
    const check = outside ?? createOutside({ home, run, now })
    let looked = null
    function lookOutside() {
      // Only the real plugin is given `outside`, so only it looks by itself.
      if (!outside || (looked !== null && now() - looked < OUTSIDE_GAP_MS)) return
      looked = now()
      check.added().then(
        (list) => void notify(alertNotice(list)),
        () => orca.log('outside check failed')
      )
    }
    handle('outside.read', async () => {
      try {
        return await check.read()
      } catch (e) {
        return fail('outside.read', e)
      }
    })
    handle('outside.keep', async (input) => {
      try {
        return await check.keep(input?.id, input?.keep)
      } catch (e) {
        return fail('outside.keep', e)
      }
    })
    const refresher = createThrottle({
      now,
      gap: BACKGROUND_GAP_MS,
      ...(timers ?? {}),
      task: async () => {
        // Only the real plugin is given `follow`, so only it changes a bot by itself. Not awaited.
        if (follow) {
          lookAtLimits()
          void chatNames.tick()
        }
        await cache.background(await boardSettings())
      }
    })
    for (const name of ['workspace.created', 'workspace.removed']) orca.events.on(name, () => refresher.request())
    orca.events.on('agent.status.changed', (p) => {
      alerts.onEvent(p)
      refresher.request()
    })
    // A stopped agent sends no more events, so usage is also looked at on a timer. Boatyard's status bar
    // item keeps this worker running. Code only: it costs no model tokens.
    if (follow) {
      setInterval(() => {
        lookAtLimits()
        void chatNames.tick()
      }, LIMIT_GAP_MS)
    }
    // The first look: sets the baseline silently (no alert for what already waits) and the count.
    ;(async () => {
      try {
        const r = await agents(orca.host)
        alerts.seed([...r.agentsByWorkspace.values()].flat())
      } catch {}
      alerts.ready()
    })()
    refresher.request()
    async function ownKey() {
      const list = JSON.parse(await run(['plugin', 'list', '--json']))
      return list.result.plugins.find((p) => p && p.name === 'Boatyard' && p.status === 'running' && typeof p.pluginKey === 'string' && KEY_RE.test(p.pluginKey))?.pluginKey ?? null
    }
    // The wide board is an editor, and an editor opens a file, so Boatyard keeps one empty file for it.
    // Orca shows the file's folder as a folder workspace called "Boatyard" the first time.
    handle('view.full', async () => {
      try {
        const key = await ownKey()
        if (!key) return { ok: false, message: 'Boatyard could not find itself in Orca.' }
        const folder = join(home ?? homedir(), '.orca', 'boatyard', 'Boatyard')
        const file = join(folder, 'Board.boatyard.json')
        await mkdir(folder, { recursive: true })
        await writeFile(file, '{}\n', { flag: 'wx' }).catch((e) => {
          if (e.code !== 'EEXIST') throw e
        })
        await run(['plugin', 'open', key, '--editor', file])
        return { ok: true }
      } catch (e) {
        orca.log(`view.full failed: ${e && typeof e.code === 'string' ? e.code : 'error'}`)
        return { ok: false, message: e && e.code === 'cli_missing' ? MESSAGES.cli_missing : 'Orca could not open the full view.' }
      }
    })
    orca.commands.register('open', async () => {
      try {
        const key = await ownKey()
        if (!key) return 'Boatyard could not find itself in Orca.'
        await run(['plugin', 'open', key, '--panel', 'board'])
        return 'Opened Boatyard.'
      } catch {
        return 'Orca could not open Boatyard.'
      }
    })

    // ---- Status: running chats and workers. Terminal, dispatch, chat and workspace ids never leave the worker. ----
    let keys = new Map() // opaque row key -> what the worker knows about that row, from the last workers.read
    let holds = new Map() // key -> a provider past the weekly line or turned off, from the same read
    let pausedRows = new Map() // opaque row key -> the open chat on it, likewise
    const keyOf = new Map() // row identity -> its key, so a key stays the same while the row is listed
    let keySeq = 0
    const keyRun = randomUUID().slice(0, 8) // so a key from before a restart matches no row
    let workersLast = null
    let workersInflight = null
    let workersEpoch = 0 // bumped by an action, so a read that started before it is not reused
    let idleChats = [] // { id, bot, project, provider } of the idle chats Close all may ask about, from the last workers.read
    handle('workers.read', () => {
      if (workersInflight) return workersInflight
      if (workersLast && now() - workersLast.at < MIN_GAP_MS) return workersLast.result
      const epoch = workersEpoch
      const reading = (async () => {
        let result
        try {
          const built = await readStatusRows()
          if (epoch === workersEpoch) {
            keys = built.keys
            holds = built.holds
            pausedRows = built.pausedRows
            idleChats = built.idleChats
            for (const id of [...keyOf.keys()]) if (!built.ids.has(id)) keyOf.delete(id)
          }
          result = built.result
        } catch (e) {
          orca.log(`workers.read failed: ${e && typeof e.code === 'string' ? e.code : 'error'}`)
          result = { ok: false, fetchedAt: now(), message: (e && e.userMessage) || 'The running agents could not be read.' }
        }
        if (epoch === workersEpoch) workersLast = { at: now(), result }
        return result
      })().finally(() => {
        if (workersInflight === reading) workersInflight = null
      })
      workersInflight = reading
      return reading
    })

    async function readStatusRows() {
      const closed = (userMessage) => Object.assign(new Error('closed'), { code: 'refused', userMessage })
      // Unlike the board, this page shows nothing when it cannot tell which bots to leave out.
      const privateNames = await privateBots().catch(() => {
        throw closed('Your private bot list could not be read, so this page is not shown.')
      })
      const [r, ledger] = await Promise.all([agents(orca.host), readLedger(run)])
      if (!ledger.listed) throw closed('The bot list could not be read, so this page is not shown.')
      const { bots, skipped } = ledger.listed
      const hiddenBots = boardHidden(bots, privateNames)
      const status = await readStatus(bots, run)
      if ([...ledger.unread, ...status.unread].some((name) => hiddenBots.includes(name))) throw closed('A private or paused bot could not be checked, so this page is not shown.')
      const strict = hiddenBots.length > 0 || skipped > 0
      const names = projectNamer(projectNames(), status.projects)
      const itemProjects = linkedProjects(workerLinks, new Set(bots.filter((b) => !hiddenBots.includes(b.name)).map((b) => b.id)), names)
      const workOwner = new Map()
      const chatOwner = new Map()
      for (const x of ledger.records) if (x.bot && x.dispatchId) workOwner.set(x.dispatchId, x.bot)
      for (const [bot, chats] of status.chatsByBot) for (const c of chats) chatOwner.set(c.id, bot)
      const ownerOf = createOwnership({ bots, hiddenBots, chatOwner, workOwner, tree: status.tree })

      const built = buildWorkers({
        workspaces: r.workspaces,
        agentsByWorkspace: r.agentsByWorkspace,
        board: last && last.result && last.result.ok ? last.result : null,
        now: now(),
        makeKey: (terminalId) => terminalId
      })
      const view = workerRows(built, r.all ?? r.workspaces, ledger.records, last && last.result && last.result.ok ? last.result.items : [])
      // The workspace each dispatch ran in, kept even after that workspace is deleted.
      const ranIn = new Map()
      for (const x of ledger.records) if (x.dispatchId && x.workspaceId && (!ranIn.has(x.dispatchId) || x.bot === null)) ranIn.set(x.dispatchId, x.workspaceId)
      const asked = [...view.running, ...view.finished.filter((w, i) => w.terminalOpen || (i < MAX_FINISHED && w.outcome === 'failed'))]
      const sessions = await readWorkerSessions(asked.map((w) => w.dispatchId), run)
      const byAgent = new Map((status.agents ?? []).map((a) => [a.id, a]))

      // Hidden bots' work that no terminal id places: a terminal with the same agent and workspace could be it.
      const placed = new Set(ledger.records.filter((x) => x.terminal).map((x) => x.dispatchId))
      const unplaced = ledger.records.filter((x) => hiddenBots.includes(x.bot) && !placed.has(x.dispatchId))
      // Says whose a row is, and whether it may show at all.
      function place(row) {
        const info = sessions.get(row.dispatchId)
        const sessionId = info?.sessionId ?? null
        const worktreeId = ranIn.get(row.dispatchId) ?? row.agentWorkspaceId ?? row.workspaceId ?? null
        let owner = row.bot && hiddenBots.includes(row.bot) ? { kind: 'hidden', bot: row.bot } : ownerOf({ dispatchId: row.dispatchId, sessionId, worktreeId })
        if (owner.kind === 'unknown' && row.bot) owner = { kind: 'bot', bot: row.bot }
        // A terminal nobody dispatched is not a worker: only its workspace can tie it to a bot.
        const terminal = !row.dispatchId && Boolean(row.terminalId)
        // While a bot is hidden, a terminal whose workspace Orca does not describe could be in its folder.
        if (terminal && strict && !status.tree?.worktrees.has(worktreeId) && owner.kind !== 'hidden') return { ...admit({ kind: 'unknown', bot: null }, strict), info, sessionId, worktreeId }
        // In a bot's folder or workspace it stays unknown while a bot is hidden.
        const botPlace = strict && isBotPlace(status.tree?.worktrees.get(worktreeId))
        if (owner.kind === 'unknown' && terminal && !botPlace && !unplaced.some((x) => x.agent === row.agent && x.workspace === row.workspace)) owner = { kind: 'none', bot: null }
        return { ...admit(owner, strict), info, sessionId, worktreeId }
      }

      const fresh = new Map()
      const ids = new Set()
      const keyFor = (ident) => {
        let key = keyOf.get(ident)
        if (!key) {
          keySeq += 1
          key = `w${keyRun}.${keySeq.toString(36)}`
          keyOf.set(ident, key)
        }
        ids.add(ident)
        return key
      }
      // Ids stay in this worker: a row leaves with an opaque key and what it may offer.
      const publish = (row, finished, at) => {
        const { terminalId = null, workspaceId = null, dispatchId = null, terminalState = null, autoReleaseAt, live, nameIsFallback, agentWorkspaceId, ...shown } = row
        const { close, ...offers } = controlsFor(row, { finished })
        const session = at.sessionId ? byAgent.get(at.sessionId) : null
        const title = shown.name
        Object.assign(shown, {
          bot: at.bot,
          name: names.plainTitle(title) || title,
          ...names.versionOf(title),
          project: (dispatchId ? itemProjects.get(dispatchId) : null) ?? names.fromTitle(title) ?? names.fromWorktree(at.worktreeId),
          terminal: !dispatchId
        })
        if (!finished) {
          if (session?.state === 'blocked' || session?.state === 'waiting') shown.state = 'waiting'
          if (shown.state === 'blocked') shown.state = 'waiting'
          shown.stateLabel = shown.state === 'waiting' ? 'Waiting for you' : 'Working'
          const started = status.tree?.sessions.get(at.sessionId)?.since
          if (started) Object.assign(shown, { since: started, sinceKind: undefined })
          shown.quietSince = shown.state === 'working' ? quietSince(session, now()) : null
        } else if (at.info?.completedAt) Object.assign(shown, { since: at.info.completedAt, sinceKind: 'settled' })
        const ident = terminalId ? `t:${terminalId}` : dispatchId ? `d:${dispatchId}` : workspaceId ? `w:${workspaceId}:${row.name}:${row.since}` : null
        if (!ident) return { ...shown, ...offers, key: null }
        const key = keyFor(ident)
        // `row.name` is the name the confirm sentence uses.
        fresh.set(key, { terminalId, workspaceId, dispatchId, agentWorkspaceId: agentWorkspaceId ?? null, name: shown.name, close: close ?? null, ...offers })
        return { ...shown, ...offers, key }
      }

      let omittedRunning = 0
      let omittedFinished = 0
      const running = []
      for (const row of view.running) {
        const at = place(row)
        if (at.counted) omittedRunning += 1
        if (at.show && running.length < MAX_WORKERS) running.push(publish(row, false, at))
      }
      const finished = []
      let older = 0
      for (const row of view.finished) {
        const at = place(row)
        // Only one that still holds a terminal is worth a mention.
        if (at.counted && row.terminalOpen) omittedFinished += 1
        if (!at.show) continue
        if (finished.length < MAX_FINISHED) finished.push(publish(row, true, at))
        else older += 1
      }

      const hostWorkspaces = new Set((r.all ?? r.workspaces).map((w) => w.id))
      // Where a worker that may be a hidden bot's has a session nothing could read.
      const unreadWorkerPlaces = new Set()
      for (const row of asked) {
        if (!row.dispatchId || sessions.get(row.dispatchId)?.sessionId) continue
        const at = place(row)
        if (!at.show) unreadWorkerPlaces.add(at.worktreeId)
      }
      const live = buildChats({ agents: status.agents ?? [], chatsByBot: status.chatsByBot, tree: status.tree, ownerOf, strict, skippedBots: skipped, hiddenBots, names, itemProjects: chatProjects, workerSessions: new Set([...sessions.values()].map((s) => s.sessionId)), unreadWorkerPlaces, now: now() })
      const chats = live.running.map(({ id, worktreeId, unlisted, ...c }) => {
        const key = keyFor(`c:${id}`)
        const workspaceId = worktreeId && hostWorkspaces.has(worktreeId) ? worktreeId : null
        const canOpenChat = Boolean(c.bot) && !unlisted
        fresh.set(key, { chatId: canOpenChat ? id : null, bot: c.bot, workspaceId })
        return { ...c, key, canOpenChat, canOpenWorkspace: !canOpenChat && Boolean(workspaceId) }
      })

      // Providers past the weekly line or turned off, and the open chats still on them.
      const held = new Map()
      const onThem = new Map()
      const cards = []
      let eff = null
      let usage = {}
      try {
        eff = await own.read()
        const page = JSON.parse(await run(['account', 'list', '--json']))
        if (page?.ok === true) usage = readUsage(page.result)
      } catch {
        // no usage, so nothing is known to be past the line
      }
      const found = eff?.avoid ? holdsNow(usage, eff, now()) : []
      const marks = found.length ? (await weekly.load())?.chats ?? {} : {}
      const workerIds = new Set([...sessions.values()].map((s) => s.sessionId))
      const runningIds = new Set(view.running.map((w) => sessions.get(w.dispatchId)?.sessionId).filter(Boolean))
      const listedFor = new Set() // Orca lists no chat's model, so a provider's chats are listed once
      // Each bot's default: a Home Chat with no agent listed is on it.
      const botAgents = new Map(found.length ? await rawBots().then((rows) => rows.map((b) => [b.name, b.agent]), () => []) : [])
      for (const h of found) {
        const again = listedFor.has(h.agent)
        const on = paused(h) && !again ? chatsOn(h, { agents: status.agents ?? [], chatsByBot: status.chatsByBot, tree: status.tree, ownerOf, strict, hiddenBots, names, workers: workerIds, running: runningIds, botAgents }) : { rows: [], omitted: 0 }
        // Turned off and under the line is only worth saying while something still runs on it.
        if (!h.past && !on.rows.length) continue
        held.set(h.key, h)
        if (on.rows.length) listedFor.add(h.agent)
        const chats = on.rows.slice(0, CHATS_SHOWN).map(({ id, ...c }) => {
          const key = keyFor(`p:${id}`)
          onThem.set(key, { id, hold: h.key, kind: c.kind, bot: c.bot, title: c.title })
          const mark = marks[id]?.until > now() ? marks[id] : null
          return { key, title: c.title, bot: c.bot, kind: c.kind, state: c.state, newToo: c.kind === 'home' && botAgents.get(c.bot) === h.agent, mark: mark?.state ?? null, markedAt: mark?.at ?? null }
        })
        cards.push({ id: h.key, name: holdName(h), used: h.used === null ? null : Math.round(h.used), resetsAt: h.resetsAt, choice: h.choice, excluded: h.excluded, past: h.past, atLimit: h.used !== null && h.used >= eff.limitPercent, limit: eff.limitPercent, chats, more: on.rows.length - chats.length, omitted: on.omitted, byFamily: h.group === 'fable', anyModel: Boolean(h.group) && on.rows.length > 0, listedAbove: again && paused(h) && h.group !== 'fable' })
      }

      cards.sort((a, b) => (b.used ?? 0) - (a.used ?? 0))
      // Without the agent list a working chat would count as idle, so nothing is offered then.
      const idle = status.agents === null ? [] : live.idleChats
      const closable = idle.filter((c) => c.bot && !c.bot.startsWith('-'))

      return {
        keys: fresh,
        ids,
        holds: held,
        pausedRows: onThem,
        idleChats: closable,
        agentsKnown: status.agents !== null,
        result: {
          ok: true,
          fetchedAt: now(),
          bots: bots.map((b) => b.name).filter((n) => !hiddenBots.includes(n)),
          chats,
          // With nothing to offer, no column offers it either.
          idle: status.agents === null ? live.idle.map((t) => ({ ...t, closable: 0 })) : live.idle,
          running,
          finished,
          paused: cards,
          finishedHidden: older,
          omittedRunning,
          omittedFinished,
          omittedChats: live.omitted.running,
          omittedChatsWaiting: live.omitted.waiting,
          chatsKnown: status.agents !== null && status.unread.length === 0,
          truncated: built.truncated || r.truncated || view.running.length > MAX_WORKERS,
          skipped: r.skipped,
          ledger: { bots: ledger.botsKnown, supervised: ledger.supervisedKnown }
        }
      }
    }

    // Joins the agent panes with supervised workers (by exact terminal id only) and settled work, and
    // keeps a workspace id only when workspace.list really has that workspace.
    function workerRows(built, workspaces, records, items) {
      // Model and workspace the last board read already learned, by dispatch id. No new command.
      const cached = new Map()
      for (const it of items) for (const w of it.workers ?? []) if (w.ref) cached.set(w.ref, w)
      const byId = new Map()
      const byPath = new Map()
      for (const w of workspaces) {
        byId.set(w.id, w)
        if (typeof w.path === 'string') byPath.set(pathKey(w.path), w)
      }
      const findWs = (id) => {
        if (!id) return null
        const at = id.indexOf('::')
        return byId.get(id) ?? (at === -1 ? null : byPath.get(pathKey(id.slice(at + 2)))) ?? null
      }
      const running = built.rows.map((w) => ({ ...w, terminalId: w.key, agentWorkspaceId: w.workspaceId }))
      const done = built.done.map((w) => ({ ...w, agentWorkspaceId: w.workspaceId }))
      for (const s of liveWorkers(records)) {
        const ws = findWs(s.workspaceId)
        const info = s.dispatchId ? cached.get(s.dispatchId) : null
        const model = s.model ?? info?.model ?? null
        const extra = { dispatchId: s.dispatchId, live: true, terminalState: s.terminalState, autoReleaseAt: s.autoReleaseAt }
        const at = s.terminal ? running.findIndex((w) => w.terminalId === s.terminal) : -1
        if (at !== -1) {
          const w = running[at]
          running[at] = { ...w, ...extra, bot: w.bot ?? s.bot, model: w.model ?? model, pr: s.pr, name: s.title && w.nameIsFallback ? s.title : w.name }
          continue
        }
        // Its pane says done but Orca still counts the worker as running: it is listed as running.
        const i = s.terminal ? done.findIndex((w) => w.terminalId === s.terminal) : -1
        const pane = i === -1 ? null : done.splice(i, 1)[0]
        running.push({
          ...(pane ?? { canRead: false, canFocus: false }),
          name: s.title && (!pane || pane.nameIsFallback) ? s.title : pane ? pane.name : s.bot ? 'Bot worker' : 'Supervised worker',
          bot: pane?.bot ?? s.bot,
          agent: pane?.agent ?? s.agent,
          model: pane?.model ?? model,
          workspace: pane?.workspace ?? ws?.name ?? s.workspace ?? info?.workspace ?? null,
          workspaceId: pane?.workspaceId ?? ws?.id ?? null,
          state: s.activity ?? 'working',
          stateLabel: s.activity === 'blocked' ? 'Blocked' : s.activity === 'waiting' ? 'Waiting' : 'Working',
          since: pane ? pane.since : s.startedAt,
          sinceKind: pane ? undefined : 'started',
          pr: s.pr,
          ...extra
        })
      }
      // Rows that need a person first, as for terminal agents.
      const order = { blocked: 0, waiting: 0, working: 1 }
      running.sort((x, y) => order[x.state] - order[y.state])
      const finished = mergeFinished({ open: done, records, now: now() }).map((w) => ({ ...w, workspaceId: (w.agentWorkspaceId ? byId.get(w.agentWorkspaceId) : findWs(w.workspaceId))?.id ?? null }))
      return { running, finished }
    }
    const rowFor = (input) => (input && typeof input === 'object' && typeof input.key === 'string' ? keys.get(input.key) : null)
    const GONE = { ok: false, message: 'That agent is not listed any more. Refresh the list.' }
    // Opens one running chat from the Status page. The panel names only the row.
    handle('workers.openChat', async (input) => {
      const row = rowFor(input)
      if (!row?.chatId || !row.bot || row.bot.startsWith('-')) return { ok: false, message: 'That chat is not listed any more. Refresh the list.' }
      try {
        await command(['bot', 'chats', 'open', row.chatId, '--bot', row.bot, '--focus', '--json'], 'Orca could not open that chat.')
        return { ok: true }
      } catch (e) {
        return fail('workers.openChat', e)
      }
    })
    // Output preview: only on an explicit click, only the last lines, never stored or logged.
    handle('workers.output', async (input) => {
      const id = rowFor(input)?.terminalId
      if (!id) return GONE
      try {
        const r = await orca.host.call('terminal.read', { terminalId: id, maxLines: OUTPUT_LINES * 2 })
        return { ok: true, lines: cleanOutput(r && r.lines) }
      } catch {
        return { ok: false, message: 'Orca could not read that terminal.' }
      }
    })
    handle('workers.focus', async (input) => {
      const id = rowFor(input)?.terminalId
      if (!id) return GONE
      try {
        const r = await orca.host.call('terminal.focus', { terminalId: id })
        return r && r.focused === false ? { ok: false, message: 'Orca could not move to that terminal.' } : { ok: true }
      } catch {
        return { ok: false, message: 'Orca could not move to that terminal.' }
      }
    })
    handle('workers.openWorkspace', async (input) => {
      const id = rowFor(input)?.workspaceId
      if (!id) return { ok: false, message: 'That workspace could not be found. Refresh the list.' }
      return showWorkspace(id)
    })
    async function showWorkspace(workspaceId) {
      try {
        await orca.host.call('workspace.open', { workspaceId })
        return { ok: true }
      } catch {
        return { ok: false, message: 'Orca could not show that workspace.' }
      }
    }

    // One fixed CLI command and its JSON result. `unsure` is what to say when Orca did not answer.
    async function command(args, unsure) {
      let page
      try {
        page = JSON.parse(await run(args))
      } catch (e) {
        throw Object.assign(new Error('cli'), { code: e && e.code, userMessage: e && e.code === 'cli_missing' ? MESSAGES.cli_missing : unsure })
      }
      if (!page || page.ok !== true || !page.result || typeof page.result !== 'object') throw Object.assign(new Error('cli'), { code: 'bad_output', userMessage: unsure })
      return page.result
    }
    const forgetWorkers = () => {
      workersEpoch += 1
      workersLast = null
      workersInflight = null
    }
    const throwUnless = (r) => {
      if (!r.ok) throw Object.assign(new Error('refused'), { code: 'refused', userMessage: r.message })
      return r.message
    }

    // Stop and Close: planned here (nothing runs), run by action.apply with the one-use token.
    handle('workers.plan', (input) => {
      if (input?.action === 'closeIdle') return planCloseIdle(input.group)
      const row = rowFor(input)
      if (!row) return GONE
      const { dispatchId, terminalId, agentWorkspaceId, name } = row
      if (input.action === 'stop' && row.canStop) {
        return {
          ok: true,
          summary: stopSummary(name),
          token: addPending(async () => {
            try {
              return throwUnless(stopResult(await command(['orchestration', 'worker-stop', '--dispatch', dispatchId, '--json'], 'Orca could not confirm the stop. Check the list again.'), name))
            } finally {
              forgetWorkers()
            }
          })
        }
      }
      if (input.action === 'close' && row.canClose) {
        const release = row.close === 'release'
        const unsure = 'Orca could not confirm the terminal closed. Check the list again.'
        return {
          ok: true,
          summary: closeSummary(name, { kind: row.close, kept: row.keptOpen }),
          token: addPending(async () => {
            try {
              if (release) return throwUnless(releaseResult(await command(['orchestration', 'worker-release', '--dispatch', dispatchId, '--json'], unsure)))
              await stillFinished(agentWorkspaceId, terminalId)
              await command(['terminal', 'close', '--terminal', terminalId, '--json'], unsure)
              return 'Terminal closed.'
            } finally {
              forgetWorkers()
            }
          })
        }
      }
      return { ok: false, message: 'That is not available for this worker any more. Refresh the list.' }
    })
    // Close all: one Status column's idle chats of the last read, asked bot by bot. Orca decides which
    // stay open.
    function planCloseIdle(group) {
      if (!(GROUPS.some(([mode]) => mode === group?.mode) && typeof group.label === 'string')) return { ok: false, message: 'That group could not be read. Refresh the list.' }
      const chats = idleChats.filter((c) => keyOfRow(c, group.mode) === group.label)
      if (!chats.length) return { ok: false, message: 'No idle chat to close. Refresh the list.' }
      return { ok: true, count: chats.length, summary: closeIdleSummary(chats.length, group.label), token: addPending(() => closeIdle(chats, group)) }
    }
    // Read again at Confirm time: only a chat that is still idle, and still in that column, is asked.
    async function stillIdle(chats, group) {
      let again
      try {
        const read = await readStatusRows()
        // Without the agent list, no chat is known to be idle, so an empty list would not mean they all left.
        if (!read.agentsKnown) throw new Error('agents not read')
        again = read.idleChats
      } catch {
        throw Object.assign(new Error('refused'), { code: 'refused', userMessage: 'The chats could not be read again, so none were closed.' })
      }
      const idle = new Set(again.filter((c) => keyOfRow(c, group.mode) === group.label).map((c) => c.id))
      return chats.filter((c) => idle.has(c.id))
    }
    async function closeIdle(planned, group) {
      const chats = await stillIdle(planned, group)
      const byBot = new Map()
      for (const c of chats) byBot.set(c.bot, [...(byBot.get(c.bot) ?? []), c.id])
      let closed = 0
      let already = 0
      const reasons = []
      // No answer for a chat is not "left open": Orca may have closed it.
      let unconfirmed = 0
      try {
        for (const [bot, ids] of byBot) {
          for (let at = 0; at < ids.length; at += 100) {
            const batch = ids.slice(at, at + 100)
            let rows = []
            try {
              const r = await command(['bot', 'chats', 'close', ...batch, '--bot', bot, '--json'], 'Orca did not answer')
              if (Array.isArray(r.chats)) rows = r.chats
            } catch (e) {
              orca.log(`workers.closeIdle failed: ${e && typeof e.code === 'string' ? e.code : 'error'}`)
            }
            for (const id of batch) {
              const row = rows.find((x) => x && x.chatId === id)
              if (row?.status === 'closed') closed += 1
              else if (row?.status === 'already-closed') already += 1
              else if (row?.status === 'refused') reasons.push(typeof row.reason === 'string' ? row.reason : 'Orca gave no reason')
              else unconfirmed += 1
            }
          }
        }
      } finally {
        forgetWorkers()
      }
      return closeIdleResult({ closed, already, reasons, unconfirmed, skipped: planned.length - chats.length }).message
    }
    // A plain terminal is closed only if its agent is still there and still done at Confirm time.
    async function stillFinished(workspaceId, terminalId) {
      const refuse = (userMessage) => Object.assign(new Error('refused'), { code: 'refused', userMessage })
      let list
      try {
        list = (await orca.host.call('agents.list', { workspaceId })).agents
      } catch {
        throw refuse('Orca could not check that terminal, so it was not closed.')
      }
      const agent = Array.isArray(list) ? list.find((a) => a && a.terminalId === terminalId) : null
      if (!agent) throw refuse('That terminal is not listed any more, so nothing was closed.')
      if (agent.state !== 'done') throw refuse('That agent started working again, so it was not closed.')
    }
    // Keep open only cancels Orca's automatic release, so it needs no confirm.
    handle('workers.keepOpen', async (input) => {
      const row = rowFor(input)
      if (!row || !row.canKeepOpen) return GONE
      try {
        return keepResult(await command(['orchestration', 'worker-keep-open', '--dispatch', row.dispatchId, '--json'], 'Orca did not keep that worker open.'))
      } catch (e) {
        return fail('workers.keepOpen', e)
      } finally {
        forgetWorkers()
      }
    })

    // Opens one bot's Home chat (else its most recent one). The panel names only a bot Orca lists.
    handle('bots.chat', async (input) => {
      try {
        const name = input && typeof input === 'object' ? input.bot : null
        const bot = (await listBots()).find((b) => b.name === name)
        if (!bot || bot.name.startsWith('-')) return { ok: false, message: 'That bot is not in your Orca bot list.' }
        const chat = pickChat(JSON.parse(await run(['bot', 'chats', '--bot', bot.name, '--json'])), bot.name)
        if (!chat) return { ok: false, message: 'Orca lists no chat to open for this bot.' }
        await command(['bot', 'chats', 'open', chat, '--bot', bot.name, '--focus', '--json'], 'Orca could not open that chat.')
        return { ok: true }
      } catch (e) {
        return fail('bots.chat', e)
      }
    })

    // Opens the chat a question was asked from. The panel names only the item.
    handle('item.chat', async (input) => {
      try {
        const asked = askChats.get(input && typeof input === 'object' ? input.uid : null)
        const bot = asked ? (await listBots()).find((b) => b.id === asked.botId) : null
        if (!bot || bot.name.startsWith('-')) return { ok: false, message: 'That chat could not be found. Reopen the item and try again.' }
        await command(['bot', 'chats', 'open', asked.chat, '--bot', bot.name, '--focus', '--json'], 'Orca could not open that chat.')
        return { ok: true }
      } catch (e) {
        return fail('item.chat', e)
      }
    })

    // Opens the item itself in Orca, where it can be changed. The panel names only the item; the
    // link is built here from Orca's own bot list.
    handle('item.open', async (input) => {
      try {
        const shown = shownItems.get(input && typeof input === 'object' ? input.uid : null)
        if (!shown) return { ok: false, message: 'Reopen the item and try again.' }
        const bot = (await listBots()).find((b) => b.name === shown.bot)
        const url = bot ? itemLink(bot.id, shown.number) : null
        if (!url) return { ok: false, message: 'That item’s bot is not in your Orca bot list.' }
        await openUrl(url)
        return { ok: true }
      } catch (e) {
        return fail('item.open', e)
      }
    })

    // A worker's workspace is offered only when workspace.list has a real workspace at that exact
    // path. The id stays here; the panel only learns `canOpen`.
    async function resolveWorkspaces(uid, item, paths) {
      for (const k of [...openable.keys()]) if (k.startsWith(`${uid} `)) openable.delete(k)
      if (paths.size === 0) return
      let rows
      try {
        const out = await orca.host.call('workspace.list')
        rows = out && Array.isArray(out.workspaces) ? out.workspaces : []
      } catch {
        return
      }
      const byPath = new Map()
      for (const r of rows) if (r && typeof r.id === 'string' && typeof r.path === 'string') byPath.set(pathKey(r.path), r.id)
      for (const w of item.workers) {
        const full = paths.get(w.ref)
        const id = full && byPath.get(pathKey(full))
        if (id) {
          w.canOpen = true
          openable.set(`${uid} ${w.ref}`, id)
        }
      }
    }

    // One item's detail, read on demand and never cached or stored. Only an item the last board
    // read listed can be asked for; the id is checked again before it reaches the CLI.
    handle('item.read', async (input) => {
      const uid = input && typeof input === 'object' ? input.uid : null
      if (typeof uid !== 'string' || !known.has(uid)) return { ok: false, code: 'not_listed', message: MESSAGES.not_listed }
      try {
        const paths = new Map()
        const asked = {}
        const files = new Map()
        const item = await readOne(uid, undefined, paths, asked, files, attachmentRoot)
        attachments.set(uid, files)
        item.title = readTitle(item.title, nameLookup(projectNames(), last?.result.projects?.map((x) => x.name))).title
        await resolveWorkspaces(uid, item, paths)
        if (asked.chat) askChats.set(uid, asked)
        else askChats.delete(uid)
        item.canChat = Boolean(asked.chat)
        item.canOpenInOrca = Boolean(item.bot)
        shownItems.set(uid, { bot: item.bot, number: item.number })
        return { ok: true, item }
      } catch (e) {
        const code = e && Object.hasOwn(MESSAGES, e.code) ? e.code : 'cli_failed'
        orca.log(`item.read failed: ${code}${e && typeof e.detail === 'string' ? ` (${e.detail})` : ''}`)
        return { ok: false, code, message: MESSAGES[code] }
      }
    })

    // Opens one attached file with the computer's default app. The panel names only the item and the
    // key; the path is checked again here, where it really leads.
    handle('item.attachment', async (input) => {
      const path = attachments.get(input?.uid)?.get(input?.key)
      if (!path) return { ok: false, message: 'Reopen the item and try again.' }
      const real = await openableFile(path, attachmentRoot)
      if (!real) return { ok: false, message: 'That file is not there any more, or is not one Boatyard opens. Open the item in Orca.' }
      try {
        await openUrl(real)
        return { ok: true }
      } catch (e) {
        orca.log(`item.attachment failed: ${e && e.code}`)
        return { ok: false, message: 'This computer could not open that file.' }
      }
    })

    // ---- One bot's page: all read on demand, only for a bot Orca lists. ----
    const namedBot = async (input) => {
      const name = input && typeof input === 'object' ? input.bot : null
      const page = JSON.parse(await run(['bot', 'list', '--json']))
      const bot = normalizeBots(page).bots.find((b) => b.name === name)
      if (!bot || bot.name.startsWith('-')) throw Object.assign(new Error('unlisted'), { code: 'refused', userMessage: 'That bot is not in your Orca bot list.' })
      const agent = page.result.bots.find((b) => b && b.id === bot.id)?.agent
      return { ...bot, agent: typeof agent === 'string' && AGENT_RE.test(agent) ? agent : null }
    }
    handle('bot.stats', async (input) => {
      try {
        return { ok: true, ...(await readBotStats(await namedBot(input), run)) }
      } catch (e) {
        return fail('bot.stats', e)
      }
    })
    // Times come from each item's history, so only the items the last board read listed are asked.
    handle('bot.times', async (input) => {
      try {
        const bot = await namedBot(input)
        const board = last && last.result && last.result.ok ? last.result : null
        if (!board) return { ok: false, message: 'Refresh the board first.' }
        if (board.detailsPending) return { ok: false, message: 'Finished items are still being read. Open this again in a moment.' }
        const mine = (list) => list.filter((i) => i.bot === bot.name)
        return { ok: true, ...(await readStatusTimes([...mine(board.items), ...mine(board.finished)], run, now())) }
      } catch (e) {
        return fail('bot.times', e)
      }
    })
    const choices = async () => {
      const { models } = await lists()
      return Object.entries(models).map(([agent, rows]) => ({ agent, models: rows.map((m) => ({ id: m.id, efforts: m.efforts })) }))
    }
    // Orca reports a bot's agent but not its saved model or effort, so neither is shown as current.
    handle('bot.setup', async (input) => {
      try {
        const bot = await namedBot(input)
        return { ok: true, agent: bot.agent, agents: await choices() }
      } catch (e) {
        return fail('bot.setup', e)
      }
    })
    async function planDefault(input, { keepFollowing = false } = {}) {
      const bot = await namedBot(input)
      const refuse = (userMessage) => Object.assign(new Error('refused'), { code: 'refused', userMessage })
      const list = await choices()
      const agent = list.find((a) => a.agent === input.agent)
      if (!agent) throw refuse('Orca does not list that agent.')
      const model = typeof input.model === 'string' ? input.model : ''
      const effort = typeof input.effort === 'string' ? input.effort : ''
      const picked = agent.models.find((m) => m.id === model)
      if (model && model !== 'default' && !picked) throw refuse('Orca does not list that model for this agent.')
      if (effort && effort !== 'default' && !(picked ? [picked] : agent.models).some((m) => m.efforts.includes(effort))) throw refuse('That model does not list that effort.')
      const switched = agent.agent !== bot.agent
      if (!switched && !model && !effort) throw refuse('Choose a model, an effort or another agent first.')
      const args = ['bot', 'set', '--bot', bot.name, ...(switched ? ['--agent', agent.agent] : []), ...(model ? ['--model', model] : []), ...(effort ? ['--effort', effort] : []), '--json']
      const summary = [`Change the default for ${bot.name}.`]
      if (switched) summary.push(`Agent: ${agent.agent}${bot.agent ? ` (now ${bot.agent})` : ''}.${model ? '' : ' Orca clears the old agent’s model and effort.'}`)
      if (model) summary.push(model === 'default' ? 'Model: back to the default. This also clears saved options.' : `Model: ${model}.`)
      if (effort) summary.push(effort === 'default' ? 'Effort: back to the default.' : `Effort: ${effort}.`)
      summary.push(switched
        ? 'It applies to the Home Chat, new chats and automations. Other open chats of this bot keep their provider and model.'
        : 'It applies to future chats and automations. Open chats of this bot on this provider move to it on their next turn, also ones where you chose a model.')
      if (await follower.has(bot.id)) summary.push(keepFollowing ? 'Switch model by usage stays on for this bot.' : 'Switch model by usage is turned off for this bot.')
      const save = async () => {
        const saved = (await command(args, 'Orca did not confirm the change. Check the bot in Orca.')).bot
        if (!saved || typeof saved.agent !== 'string') return 'Saved.'
        return `Saved. Orca now has ${saved.agent}, ${saved.launch?.model ?? 'the default model'}, ${saved.launch?.options?.effort ? `${saved.launch.options.effort} effort` : 'default effort'}.`
      }
      // A change by hand turns following off, before Orca is asked, so no check can undo it.
      return {
        summary,
        exec: () => (keepFollowing ? follower.moved(bot.id, { agent: agent.agent, model, effort: effort || null }, save) : follower.off(bot.id, save))
      }
    }

    // ---- The weekly line: allow a provider, keep it off, or deal with one open chat on it. ----
    async function planWeekly(input) {
      const refuse = (userMessage) => Object.assign(new Error('refused'), { code: 'refused', userMessage })
      const done = (job) => async () => {
        try {
          return await job()
        } finally {
          forgetWorkers()
        }
      }
      if (input.kind === 'weekly.allow' || input.kind === 'weekly.off') {
        const hold = holds.get(input.hold)
        if (!hold) throw refuse('That is not listed any more. Refresh the list.')
        const name = holdName(hold)
        const until = hold.resetsAt === null ? 'for seven days' : 'until its week resets'
        if (input.kind === 'weekly.off') {
          return {
            summary: [`Keep ${name} off ${until}.`, 'The picker does not choose it. It is still used when you name it. No open chat is touched.'],
            exec: done(async () => (await weekly.choose(hold, 'off'), `${name} is kept off.`))
          }
        }
        if (hold.excluded) throw refuse(`You turned ${name} off under Never use, so allowing it here would change nothing.`)
        const limit = (await own.read()).limitPercent
        return {
          summary: [`Allow ${name} ${until}.`, `The picker can choose it again. It still stops at ${limit}% used, and nothing under Never use comes back.`],
          exec: done(async () => (await weekly.choose(hold, 'allow'), `${name} is allowed.`))
        }
      }
      const row = pausedRows.get(input.key)
      const hold = row ? holds.get(row.hold) : null
      if (!hold) throw refuse('That chat is not listed any more. Refresh the list.')
      const name = holdName(hold)
      if (input.kind === 'weekly.finish') {
        return {
          summary: [`Let “${row.title}” finish on ${name}.`, 'Nothing is sent to it. It only stops being listed as waiting for your choice.'],
          exec: done(async () => (await weekly.mark(row.id, 'finish', hold.resetsAt), 'Left to finish.'))
        }
      }
      if (input.kind !== 'weekly.move' || row.kind === 'terminal') throw refuse('That is not available for this chat.')
      const asked = async () => ['asked', 'unsure', 'moved'].includes((await weekly.load())?.chats[row.id]?.state)
      if (await asked()) throw refuse('That chat was already asked to move. Check it in Orca before doing anything more, so the work is not done twice.')
      const { models, usage } = await lists()
      const eff = await own.read()
      const to = pick({ type: (row.bot && roleType(row.bot)) || 'normal', models, usage, eff, now: now(), exclude: [hold.agent] })
      if (!to.ok || to.waitUntil) throw refuse('No other allowed provider has room right now, so there is nowhere to move it.')

      // A bot's Home Chat follows the bot's default, which Orca can change.
      const bot = row.kind === 'home' && row.bot ? await namedBot({ bot: row.bot }) : null
      if (bot && bot.agent === hold.agent) {
        const p = await planDefault({ bot: bot.name, agent: to.agent, model: to.model, effort: to.effort ?? '' }, { keepFollowing: true })
        return {
          summary: [...p.summary, `Its Home Chat on ${name} moves with that, on its next message.`],
          exec: done(async () => {
            const said = await p.exec()
            await weekly.mark(row.id, 'moved', hold.resetsAt)
            return said
          })
        }
      }
      if (hold.used !== null && hold.used >= eff.limitPercent) throw refuse(`${name} is at its limit, so this chat cannot write down where things stand. Let it finish after the reset, or start a new chat yourself.`)
      const text = moveMessage({ kind: row.kind, bot: row.bot, used: hold.used, name, sessionId: row.id, agent: to.agent, model: to.model, effort: to.effort })
      return {
        summary: [
          `Move “${row.title}” to ${to.agent}, ${to.model}.`,
          row.kind === 'worker'
            ? 'Orca cannot change the model of an open chat. Boatyard sends this worker one message: write where things stand, ask its coordinator to start a replacement there, then stop.'
            : 'Orca cannot change the model of an open chat. Boatyard sends this one a message: write where things stand, start the chat that takes over there, then stop.',
          `Writing that takes one more turn on ${name}. Boatyard stops and closes nothing.`
        ],
        exec: done(async () => {
          if (await asked()) throw refuse('That chat was already asked to move.')
          // Recorded first: a chat is never asked twice.
          await weekly.mark(row.id, 'unsure', hold.resetsAt)
          await command(['agent', 'send', `orca_session_id:${row.id}`, text, '--json'], 'Orca did not confirm the message. Check that chat before doing anything more.')
          await weekly.mark(row.id, 'asked', hold.resetsAt)
          return 'Asked. The chat hands its work over on this turn or the next; check it there.'
        })
      }
    }

    // ---- Switch model by usage: off for every bot until you turn it on for one. ----
    handle('bot.follow', async (input) => {
      try {
        const bot = await namedBot(input)
        const view = await follower.view(bot.name)
        if (!view.offered) return { ok: true, ...view }
        const before = view.on ? (await choices()).find((a) => a.agent === view.before) : null
        return { ok: true, ...view, types: FOLLOW_TYPES.map((t) => [t, TYPE_NAMES[t]]), beforeModels: before ? before.models : [] }
      } catch (e) {
        return fail('bot.follow', e)
      }
    })
    async function planFollow(input) {
      if (input.kind === 'follow.offAll') {
        return { summary: ['Turn off Switch model by usage for every bot.', 'Each bot keeps the model it has now.'], exec: async () => (await follower.off(), 'Off for every bot.') }
      }
      const bot = await namedBot(input)
      if (input.kind === 'follow.on') {
        if (!FOLLOW_TYPES.includes(input.type)) throw Object.assign(new Error('refused'), { code: 'refused', userMessage: 'Choose a type of work.' })
        const { preview, exec } = await follower.planOn(bot.name, input.type)
        return {
          summary: [
            `Switch model by usage: ${bot.name}, ${TYPE_NAMES[input.type]}.`,
            `Boatyard changes this bot’s model and effort without asking, using your list for ${TYPE_NAMES[input.type]} under Defaults. It overwrites a model you set for the same provider in Orca’s settings.`,
            `It changes provider at a limit, at the weekly line unless you allow that provider or it has an open chat there (you choose that on Usage), with a 5-hour limit nearly full, on sign-out, or when another has ${SWITCH_GAP} points more of its week left. A newer model alone changes nothing, and neither does missing usage data.`,
            'If one of its workers or task chats stops at a usage limit, Boatyard stops or closes it and starts a new chat of this bot on another provider to carry on. Never two on one task: what it cannot confirm, it leaves and tells you.',
            'A new model reaches every open chat on that provider, also ones where you chose a model. A new provider reaches only the Home Chat and new chats.',
            preview.change ? `Now: change to ${preview.agent}, ${preview.model}, because ${preview.why}.` : `Now: no change, because ${preview.note}.`,
            'To undo, turn it off and put the old provider and model back. Note the bot’s effort first, because Boatyard cannot read it.'
          ],
          exec
        }
      }
      // Off. `restore` is the model to put back with the agent the bot had before, or nothing.
      const view = await follower.view(bot.name)
      if (!view.on) throw Object.assign(new Error('refused'), { code: 'refused', userMessage: 'Switch model by usage is already off for this bot.' })
      // Orca does not report a saved effort, so the owner names it, as with the model.
      if (typeof input.restore === 'string' && input.restore) return planDefault({ bot: bot.name, agent: view.before, model: input.restore, effort: typeof input.effort === 'string' ? input.effort : '' })
      return {
        summary: [`Turn off Switch model by usage for ${bot.name}.`, 'The bot keeps its current model.'],
        exec: async () => (await follower.off(bot.id), 'Off. The bot keeps its current model.')
      }
    }

    // The suggested agent, model and effort for a new bot's card, from the same picker every bot uses.
    // Model and usage lists are read at most once a minute, so typing in the form stays quick.
    let listed = null // { at, value }
    // With `fresh`, an answer that had someone signed out is read again, so a new sign-in shows at once.
    const lists = async (fresh = false) => {
      if (listed && now() - listed.at < 60_000 && !(fresh && (await listed.value).signedOut.length)) return listed.value
      const one = async (args) => {
        try {
          const page = JSON.parse(await run(args))
          return page && page.ok === true ? page.result : null
        } catch {
          return null
        }
      }
      // Usage is reduced to percentages, reset times and status before anything is kept.
      const value = Promise.all([one(['agent', 'models', '--json']), one(['account', 'list', '--json'])]).then(([m, a]) => {
        const models = readModels(m)
        const usage = a ? readUsage(a) : {}
        return { models, usage, signedOut: signedOutAgents(m, models, usage) }
      })
      listed = { at: now(), value }
      return value
    }
    async function suggest(type) {
      try {
        const { models, usage } = await lists()
        const r = pick({ type, models, usage, eff: await own.read(), now: now() })
        return r.ok ? { agent: r.agent, model: r.model, effort: r.effort } : null
      } catch {
        return null
      }
    }
    // Only skills Boatyard ships can go on a card, since only those can the new bot add for itself.
    const extraFor = async (coding, form) => {
      const shipped = await own.skillNames()
      return {
        suggestion: await suggest(coding ? 'complex' : 'normal'),
        skills: (Array.isArray(form?.skills) ? form.skills : []).filter((n) => shipped.includes(n)),
        packs: Array.isArray(form?.packs) ? form.packs.map(String) : [],
        when: typeof form?.when === 'string' ? form.when : ''
      }
    }

    // A card may name files. They are written before the card is shown; the panel never needs them.
    async function written({ files, ...card }) {
      await own.keep(files)
      return card
    }

    // Design a bot: checks the form and returns the exact `orca bot create --offer` command. It runs
    // nothing; `bot create --offer` works only from a bot's chat, so you give the text to a bot.
    handle('offer.build', async (input) => {
      const first = buildOffer(input)
      if (!first.ok) return first
      const core = (await own.read()).packs?.core ?? []
      return written(buildOffer(input, await extraFor(false, { skills: core, packs: ['core'] })))
    })

    // Create from a template: the same pure check, returning the exact command. Runs nothing.
    handle('create.build', async (input) => {
      const ids = BUILTIN_TEMPLATES.map((t) => t.id)
      const first = buildCreate(input, ids)
      if (!first.ok) return first
      const card = await written(buildCreate(input, ids, await extraFor(input.coding === true, input)))
      return card.ok ? { ok: true, command: card.command } : card
    })

    // ---- Setups: export, import, backup and snapshots (board/setupsstore.mjs). ----
    const setups = createSetups({ home: home ?? homedir(), store, own, listBots, suggest, now })
    const setupsAsk = (name, answer) =>
      handle(name, async (input) => {
        try {
          return await answer(input ?? {})
        } catch (e) {
          return fail(name, e)
        }
      })
    setupsAsk('setups.options', () => setups.options())
    setupsAsk('setups.export', (input) => setups.exportZip(input))
    setupsAsk('setups.zip', (input) => setups.zipPart(input))
    setupsAsk('setups.file', (input) => setups.file(input))
    setupsAsk('setups.upload', (input) => setups.receive(input))
    setupsAsk('setups.skills', (input) => setups.waiting(input))

    // Skills, templates and the handler bot: one read for the whole Bots tab.
    handle('skills.read', async () => {
      try {
        const { bots, chosen } = await handlerState()
        const all = await store.readAll()
        await lists(true)
        const shipwright = await shipwrightStart(bots)
        return { ok: true, ...all, handler: { chosen: chosen ? chosen.id : null, choices: bots.map((b) => ({ id: b.id, name: b.name })) }, shipwright, signedOut: await signedOutBots() }
      } catch (e) {
        return fail('skills.read', e)
      }
    })
    // Orca's own rows, which carry each bot's agent.
    const rawBots = async () => JSON.parse(await run(['bot', 'list', '--json'])).result.bots
    // Bot name -> the agent it runs on, for bots whose agent is signed out. Orca's command line does not
    // say that a bot failed to set up, so this is what the Bots tab can tell you instead of "Idle".
    async function signedOutBots() {
      try {
        const { signedOut } = await lists()
        if (!signedOut.length) return {}
        return Object.fromEntries((await rawBots()).filter((b) => signedOut.includes(b.agent)).map((b) => [b.name, agentName(b.agent)]))
      } catch {
        return {}
      }
    }
    // Until Shipwright is set up: the one thing to paste. It counts as set up once a bot of that name
    // names shipwright.md in its own SOUL.md (a card writes it) or MEMORY.md (the pasted text asks),
    // One that was already there when this version of Boatyard first ran is not asked again, but with no
    // such mark it is returned as `earlier`: the setup may have failed, so the text stays one press away.
    // Orca makes a bot only when you accept its card, and the command for a card runs only in a bot's
    // chat, so someone with no bot makes it in Orca.
    async function shipwrightStart(bots) {
      const named = bots.filter((b) => b.name === 'Shipwright')
      for (const b of named) if (await store.notes(b.id, 'boatyard/live/shipwright.md')) return null
      const before = named.length ? await own.earlierShipwrights?.() : []
      const earlier = named.some((b) => before?.includes(b.id))
      const hasBot = bots.length > 0
      const made = named.length > 0
      const { models, signedOut } = await lists()
      // A Shipwright that exists needs its own agent. Otherwise: who is signed out, and can any run?
      const theirs = made ? (await rawBots().catch(() => [])).filter((b) => b.name === 'Shipwright').map((b) => b.agent) : []
      const signIn = (made ? signedOut.filter((a) => theirs.includes(a)) : signedOut).map(agentName)
      const none = !Object.keys(models).length
      if (made || !hasBot) return { hasBot, made, ...(earlier ? { earlier } : {}), signIn, none, text: 'Read ~/.orca/boatyard/live/shipwright.md and follow it. Read it again before every request for a bot. Save that, with the file’s path, in your MEMORY.md.' }
      const form = {
        name: 'Shipwright',
        purpose: 'Designs new bots and helps me decide whether I need one',
        does: 'Before any request, reads ~/.orca/boatyard/live/shipwright.md and follows it. In its first reply, offers to set up your bots'
      }
      const core = (await own.read()).packs?.core ?? []
      const r = buildCreate(form, null, { suggestion: await suggest('complex'), skills: core, packs: ['core'] })
      await own.keep(r.files)
      return { hasBot, made, signIn, none, text: `Please propose a new bot to me. Run exactly this command in this chat, changing nothing, then tell me to press Create bot on the card Orca shows:\n\n${r.command}` }
    }

    // ---- Defaults: what Boatyard ships, and what you changed ----
    handle('defaults.read', async () => {
      try {
        await publish()
        const { models, usage, signedOut } = await lists(true)
        return { ok: true, ...(await own.view({ models, usage, signedOut, now: now() })), botNames: (await listBots()).map((b) => b.name) }
      } catch (e) {
        return fail('defaults.read', e)
      }
    })

    handle('handoff.build', async (input) => {
      try {
        const { files, ...handed } = await store.handoff(input, await extraFor(input?.form?.coding === true, input?.form))
        await own.keep(files)
        return { ok: true, ...handed }
      } catch (e) {
        return fail('handoff.build', e)
      }
    })
    handle('handler.set', async (input) => {
      try {
        const { bots } = await handlerState()
        const id = input && typeof input === 'object' ? input.id : null
        if (!bots.some((b) => b.id === id)) return { ok: false, message: 'That bot is not in your Orca bot list.' }
        await orca.storage.set(HANDLER_KEY, id)
        return { ok: true }
      } catch (e) {
        return fail('handler.set', e)
      }
    })
    // Every write is two steps: plan (nothing is written; returns what will happen and a one-use token)
    // and apply (only with that token, from the confirm button).
    handle('action.plan', async (input) => {
      try {
        const kind = input && typeof input.kind === 'string' ? input.kind : ''
        const p = kind.startsWith('setups.')
          ? await setups.plan(input)
          : kind.startsWith('outside.')
          ? await check.plan(input)
          : kind.startsWith('follow.') ? await planFollow(input)
          : kind.startsWith('weekly.') ? await planWeekly(input)
          : kind === 'bot.default' ? await planDefault(input) : kind === 'setting' ? await own.plan(input, (await listBots()).map((b) => b.name)) : await store.plan(input)
        // Marking a bot private turns its following off.
        if (kind === 'setting' && input.key === 'privateBots') {
          const { exec } = p
          p.exec = async () => {
            const said = await exec()
            await follower.forgetPrivate()
            await chatNames.forgetChats()
            return said
          }
        }
        // A restore can put a private bot back on the list.
        if (input.kind === 'setups.restore') {
          const { exec } = p
          p.exec = async () => {
            const said = await exec()
            await chatNames.forgetChats()
            return said
          }
        }
        // Turning clean chat names on or off counts from the confirm, not from the next event.
        if (kind === 'setting' && input.key === 'cleanChatNames') {
          const { exec } = p
          p.exec = async () => {
            const said = await exec()
            await chatNames.tick({ now: true })
            return said
          }
        }
        listed = null
        return { ok: true, token: addPending(p.exec), summary: p.summary }
      } catch (e) {
        return fail('action.plan', e)
      }
    })
    function addPending(exec) {
      const t = now()
      for (const [k, v] of pending) if (t - v.at > TOKEN_MS) pending.delete(k)
      if (pending.size >= 20) pending.clear()
      const token = randomUUID()
      pending.set(token, { exec, at: t })
      return token
    }
    handle('action.apply', async (input) => {
      const token = input && typeof input === 'object' ? input.token : null
      const p = typeof token === 'string' ? pending.get(token) : null
      if (typeof token === 'string') pending.delete(token)
      if (!p || now() - p.at > TOKEN_MS) return { ok: false, message: 'That confirmation expired. Start again.' }
      try {
        const said = await p.exec()
        return said && typeof said === 'object' ? { ok: true, ...said } : { ok: true, message: said }
      } catch (e) {
        return fail('action.apply', e)
      }
    })
    function fail(where, e) {
      const known = e && typeof e.userMessage === 'string'
      // A system error code says why a copy failed; its message, which holds paths, is never logged.
      const why = e?.cause?.code
      orca.log(`${where} failed: ${e && typeof e.code === 'string' ? e.code : 'error'}${typeof why === 'string' && /^[A-Z0-9_]{1,40}$/.test(why) ? ` (${why})` : ''}`)
      return { ok: false, message: known ? e.userMessage : e && e.code && FAIL[e.code] ? FAIL[e.code] : 'That did not work.' }
    }

    // Shows a workspace the last item.read resolved, as clicking it in Orca's sidebar does.
    handle('workspace.open', async (input) => {
      const id = input && typeof input === 'object' && typeof input.uid === 'string' && typeof input.ref === 'string' ? openable.get(`${input.uid} ${input.ref}`) : null
      if (!id) return { ok: false, message: 'That workspace could not be found. Reopen the item and try again.' }
      return showWorkspace(id)
    })
  }
}

export default createActivate({ defaults: createDefaults(), outside: createOutside(), faces: createFaces(), follow: true })
