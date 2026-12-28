// Moving work that stopped at a usage limit, for bots with "Switch model by usage" on and no others.
// Every step is written down in <home>/.orca/boatyard/recovery.json before it is taken and is never
// taken twice. A replacement starts only after Orca confirms that what stopped cannot run again.
//
// What Orca allows: a plugin can stop a worker, close an idle chat and create a one-time bot run. It
// cannot start a worker or mail a bot (both need a calling chat), or move a chat to another provider.
// So the replacement is a new chat of the same bot, which starts the worker itself.
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pick, standing, parseModel, readUsage } from '../bundled/pick.mjs'
import { GRACE_MS, MAX_AGE_MS, NAME, RISKY_RE, blocked, chatBrief, unfinished, usedUp, wakeBrief, workerBrief, workerStall } from './recover.mjs'
import { writeWhole } from './write.mjs'

const KEEP_MS = 7 * 24 * 60 * 60_000
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const SETTLED = new Set(['stopped', 'succeeded', 'failed', 'abandoned', 'completed'])
/** A limit stop may show as failed on the bot's list; the worker's own record decides that. */
const FINISHED = new Set(['succeeded', 'completed'])

const inTime = (ms) => new Date(ms).toISOString().slice(0, 16).replace('T', ' ') + ' UTC'

export function createRecovery({ own, run, followed, now = () => Date.now(), notify = () => {}, log = () => {} }) {
  const file = () => join(own.paths.root, 'recovery.json')
  let busy = null

  /** When each provider was last seen with nothing used up, kept beside the record. */
  let open = {}
  /** { key: { state, at, ... } }, or null when the file is there and cannot be used. */
  async function load() {
    let text
    try {
      text = await readFile(file(), 'utf8')
    } catch (e) {
      if (e?.code !== 'ENOENT') return null
      open = {}
      return {}
    }
    try {
      const v = JSON.parse(text)
      if (v && typeof v.done === 'object' && v.done !== null && !Array.isArray(v.done)) {
        open = typeof v.open === 'object' && v.open !== null ? v.open : {}
        return v.done
      }
    } catch {}
    return null
  }
  async function record(done, key, value) {
    done[key] = { ...done[key], ...value, at: now() }
    await save(done)
  }
  async function save(done) {
    await mkdir(own.paths.root, { recursive: true })
    const kept = Object.fromEntries(Object.entries(done).filter(([, v]) => now() - v.at < KEEP_MS))
    await writeWhole(file(), JSON.stringify({ done: kept, open }, null, 2) + '\n')
  }
  const result = async (args) => {
    const page = JSON.parse(await run(args))
    if (page?.ok !== true || !page.result) throw Object.assign(new Error('cli'), { code: 'bad_output' })
    return page.result
  }
  const tell = (title, body) => notify({ title, body })
  /** Said once for each thing, however often it is looked at. */
  async function once(done, key, title, body, state = 'told') {
    if (done[key]?.told) return
    await record(done, key, { state, told: true })
    tell(title, body)
  }

  /** A provider with room for this bot's work, or null and when the first one has it. */
  function roomFor(bot, was, lists, eff) {
    const r = pick({ type: bot.type, ...lists, eff, now: now(), exclude: [was] })
    if (!r.ok) return { choice: null, availableAt: r.availableAt }
    const s = standing({ agent: r.agent, model: r.model, ...parseModel(r.model) }, lists.usage, eff, now())
    if (r.waitUntil || !s.known || s.tight) return { choice: null, availableAt: r.waitUntil }
    return { choice: r }
  }
  const noRoom = (done, key, bot, was, until, availableAt) => {
    const first = Math.min(...[until, availableAt].filter(Number.isFinite))
    return once(done, `room:${key}`, `${bot.name} is waiting for a usage limit`, `Its work stopped at the ${was} limit and no other provider has room. The first one resets ${inTime(first)}.`)
  }

  /** A one-time run of the bot, soon. `where` is its own chat, or a new one with a model. */
  const startRun = (bot, name, prompt, where, at = now() + 60_000) =>
    result(['automations', 'create', '--bot', bot.name, '--name', `${NAME} ${name}`, '--once', '--by', new Date(at).toISOString().replace(/\.\d+Z$/, 'Z'), '--prompt', prompt, ...where, '--json'])
  const newChat = (c) => ['--runs-in', 'new', '--agent', c.agent, '--model', c.model, ...(c.effort ? ['--effort', c.effort] : [])]

  async function moveWorker(done, stall, bots, lists, eff) {
    const key = stall.dispatchId
    const before = done[key]
    if (before && before.state !== 'told') {
      // Cut off between a step and its record: what happened cannot be known, so it is not done again.
      if (before.state === 'stopping' || before.state === 'starting') await once(done, `unsure:${key}`, 'Check a stopped worker', `Boatyard could not confirm it replaced Dispatch ${key}, and will not try again.`)
      return
    }
    // Where Orca says it continues the worker, it has until that time, and the grace after it.
    const due = stall.continuesAt ?? stall.at
    if (now() - due < GRACE_MS || now() - due > MAX_AGE_MS || !stall.run) return
    // It also continues it by itself when the limit resets soon.
    if (Number.isFinite(stall.resetsAt) && stall.resetsAt - now() <= eff.waitMinutes * 60_000) return

    let bot = null
    let item = null
    for (const b of bots) {
      item = (await result(['bot', 'work', 'list', '--bot', b.name, '--json'])).items?.find((i) => i?.dispatchId === key)
      if (item) {
        bot = b
        break
      }
    }
    if (!bot || FINISHED.has(item.state)) return
    const shown = await result(['orchestration', 'worker-show', '--dispatch', key, '--json', '--full'])
    const worker = shown.worker ?? shown
    // Already stopped or finished: someone else has dealt with it.
    if (!worker.state || SETTLED.has(worker.state) || (worker.agentTerminalHandle ?? worker.terminal) !== stall.handle) return
    const was = stall.agent ?? item.agent
    if (shown.dispatch?.retryOfDispatchId || done[`task:${stall.taskId}`]) {
      return once(done, key, `${bot.name} has a worker at its limit`, `It stopped at the ${was} limit after one retry already, so Boatyard does not move it again.`)
    }
    const task = (await result(['orchestration', 'task-list', '--run', stall.run, '--brief', '--json'])).tasks?.find((t) => t?.id === stall.taskId)
    if (!task || task.status !== 'dispatched' || task.dispatch_id !== key) return
    const title = String(task.task_title ?? item.title ?? '')
    if (RISKY_RE.test(title)) {
      return once(done, key, `${bot.name} has a worker at its limit`, `"${title.slice(0, 100)}" may have stopped halfway through a merge, deploy or release, so Boatyard left it. Check it before retrying it.`)
    }
    const { choice, availableAt } = roomFor(bot, was, lists, eff)
    if (!choice) return noRoom(done, key, bot, was, stall.resetsAt, availableAt)

    // Everything above may be old news. Right before stopping: the limit is still used up, and the
    // worker's own session is there and doing nothing.
    const usage = readUsage(await result(['account', 'list', '--json']))
    if (!blocked(was, usage, eff, now())) return
    const session = (await result(['agent', 'list', '--json'])).agents?.find((a) => a?.orcaSessionId === stall.sessionId)
    if (session?.state !== 'done') return
    const fresh = await result(['orchestration', 'worker-show', '--dispatch', key, '--json', '--full'])
    const still = fresh.worker ?? fresh
    if (!still.state || SETTLED.has(still.state) || (still.agentTerminalHandle ?? still.terminal) !== stall.handle) return

    await record(done, key, { state: 'stopping', workerOf: bot.name })
    let confirmed = false
    try {
      await result(['orchestration', 'worker-stop', '--dispatch', key, '--json'])
      const after = await result(['orchestration', 'worker-show', '--dispatch', key, '--json', '--full'])
      const w = after.worker ?? after
      confirmed = w.state === 'stopped' && (w.stage === 'process_stopped' || w.liveness === 'exited')
    } catch {}
    if (!confirmed) {
      await record(done, key, { state: 'unsure' })
      return tell('Check a stopped worker', `Orca did not confirm that ${bot.name}’s worker on "${title.slice(0, 80)}" stopped, so no replacement was started.`)
    }
    await record(done, `task:${stall.taskId}`, { state: 'moved' })
    await record(done, key, { state: 'starting' })
    try {
      await startRun(bot, key, workerBrief({ run: stall.run, taskId: stall.taskId, dispatchId: key, agent: choice.agent, was, model: choice.model, effort: choice.effort }), newChat(choice))
    } catch (e) {
      log(`recovery.start failed: ${typeof e?.code === 'string' ? e.code : 'error'}`)
      await record(done, key, { state: 'failed' })
      return tell('A stopped worker needs you', `Boatyard stopped ${bot.name}’s worker on "${title.slice(0, 80)}" but could not start the replacement. Ask ${bot.name} to retry Dispatch ${key} on ${choice.agent}.`)
    }
    await record(done, key, { state: 'moved' })
    tell(`${bot.name}’s worker moves to ${choice.agent}`, `It stopped at the ${was} limit. A new chat of ${bot.name} carries it on.`)
  }

  async function moveChat(done, chat, bot, agent, limit, lists, eff) {
    const key = `chat:${chat.id}`
    if (done[key]) {
      if (done[key].state === 'closing' || done[key].state === 'starting') await once(done, `unsure:${key}`, 'Check a stopped chat', `Boatyard could not confirm it moved a chat of ${bot.name}, and will not try again.`)
      return
    }
    const read = await result(['agent', 'read', `orca_session_id:${chat.id}`, '--limit', '1', '--json'])
    if (!unfinished(read)) return
    const { choice, availableAt } = roomFor(bot, agent, lists, eff)
    // A chat Boatyard started has had its one change. So has a bot's work when a worker of it was just
    // moved: a second new chat could start that worker again.
    const movedBefore = String(chat.title ?? '').startsWith(NAME) || String(chat.lastAsked ?? '').startsWith('Boatyard ')
    const workerMoved = Object.values(done).some((v) => v.workerOf === bot.name && now() - v.at < MAX_AGE_MS)

    if (chat.home) {
      // The Home Chat moves with the bot's default, which Switch model by usage changes first.
      if (!choice) return noRoom(done, key, bot, agent, limit.until, availableAt)
      if (bot.agent === agent) return
      await record(done, key, { state: 'starting' })
      await startRun(bot, chat.id.slice(0, 8), wakeBrief(agent), ['--runs-in', 'chat'])
      await record(done, key, { state: 'moved' })
      return tell(`${bot.name}’s Home Chat moves to ${bot.agent}`, `It stopped at the ${agent} limit and carries on there.`)
    }

    // A chat that was merging or releasing keeps its own memory of how far it got, so it is not replaced.
    if (choice && !movedBefore && !workerMoved && !RISKY_RE.test(String(chat.title ?? ''))) {
      await record(done, key, { state: 'closing' })
      let closed = false
      try {
        await result(['bot', 'chats', 'close', chat.id, '--bot', bot.name, '--json'])
      } catch {}
      // Orca leaves a chat open while it has open items, workers, mail or an automation.
      const all = (await result(['bot', 'chats', '--bot', bot.name, '--all', '--json'])).chats
      closed = all?.find((c) => c?.id === chat.id)?.closed === true
      if (closed) {
        await record(done, key, { state: 'starting' })
        try {
          await startRun(bot, chat.id.slice(0, 8), chatBrief({ chat: chat.id, was: agent }), newChat(choice))
        } catch (e) {
          log(`recovery.start failed: ${typeof e?.code === 'string' ? e.code : 'error'}`)
          await record(done, key, { state: 'failed' })
          return tell('A stopped chat needs you', `Boatyard closed a chat of ${bot.name} that stopped at the ${agent} limit but could not start the new one. Reopen it, or ask ${bot.name} to carry on.`)
        }
        await record(done, key, { state: 'moved' })
        return tell(`${bot.name}’s work moves to ${choice.agent}`, `A chat stopped at the ${agent} limit. It is closed and a new chat carries it on.`)
      }
    }
    if (!choice) await noRoom(done, key, bot, agent, limit.until, availableAt)
    // It cannot be moved, so the same chat is woken when its limit resets: no second chat.
    await record(done, key, { state: 'starting' })
    await startRun(bot, chat.id.slice(0, 8), wakeBrief(agent), ['--runs-in', `chat:${chat.id}`], limit.until + 60_000)
    await record(done, key, { state: 'waiting', told: true })
    tell(`${bot.name} carries on after the reset`, `A chat stopped at the ${agent} limit and cannot be moved without risking two on one task. It is woken ${inTime(limit.until)}.`)
  }

  async function chats(done, bot, agents, lists, eff, each) {
    const rows = (await result(['bot', 'chats', '--bot', bot.name, '--json'])).chats ?? []
    for (const chat of rows) {
      if (!chat || chat.closed || chat.self || !UUID_RE.test(chat.id ?? '')) continue
      const at = agents.get(chat.id)
      // Working, or waiting on a person: not stopped.
      if (!at || at.state !== 'done') continue
      const limit = blocked(at.agent, lists.usage, eff, now())
      // Cut off by this limit: active after the provider was last seen with room, inside this window.
      if (!limit || !(chat.lastActivityAt > open[at.agent] && chat.lastActivityAt >= limit.from) || now() - chat.lastActivityAt < GRACE_MS) continue
      await each('chat', () => moveChat(done, chat, bot, at.agent, limit, lists, eff))
    }
  }

  async function check() {
    const who = await followed()
    // Nobody follows: nothing is read.
    if (!who?.bots.length) return
    const { bots, lists, eff } = who
    const done = await load()
    if (!done) return log('recovery.check failed: unreadable')
    let seen = false
    for (const [agent, u] of Object.entries(lists.usage)) {
      if (now() - u.updatedAt > 30 * 60_000 || !u.windows.length || usedUp(u, eff) || open[agent] >= u.updatedAt) continue
      open[agent] = u.updatedAt
      seen = true
    }
    if (seen) await save(done)
    const each = async (what, job) => {
      try {
        await job()
      } catch (e) {
        log(`recovery.${what} failed: ${typeof e?.code === 'string' ? e.code : 'error'}`)
      }
    }
    await each('workers', async () => {
      const rows = (await result(['orchestration', 'inbox', '--limit', '200', '--full', '--json'])).messages ?? []
      for (const stall of rows.map(workerStall).filter(Boolean)) await each('worker', () => moveWorker(done, stall, bots, lists, eff))
    })
    if (!Object.keys(lists.usage).some((a) => blocked(a, lists.usage, eff, now()))) return
    await each('chats', async () => {
      const agents = new Map((await result(['agent', 'list', '--json'])).agents?.map((a) => [a?.orcaSessionId, a]) ?? [])
      for (const bot of bots) await each('chats', () => chats(done, bot, agents, lists, eff, each))
    })
  }

  return {
    /** One check at a time. */
    tick() {
      busy ??= check()
        .catch((e) => log(`recovery.check failed: ${typeof e?.code === 'string' ? e.code : 'error'}`))
        .finally(() => {
          busy = null
        })
      return busy
    }
  }
}
