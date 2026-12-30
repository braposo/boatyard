// The weekly line on the plugin's side: which providers are paused, what the owner chose, which open
// chats still run on one, and what a chat is told when the owner moves its work. The picker decides
// what a pick skips (bundled/pick.mjs). Nothing here moves or stops anything by itself.
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { choiceFor, pastLine, readUsage } from '../bundled/pick.mjs'
import { writeWhole } from './write.mjs'

const DAY = 24 * 60 * 60_000
const HOUR = 60 * 60_000
export const CHATS_SHOWN = 20

const NAMES = { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity', gemini: 'Gemini', grok: 'Grok', cursor: 'Cursor', opencode: 'OpenCode' }
const PARTS = { google: 'Gemini models', other: 'other models', fable: 'Fable' }
export const holdName = (h) => `${NAMES[h.agent] ?? h.agent}${h.group ? ` (${PARTS[h.group] ?? h.group})` : ''}`

/** Providers the owner turned off whole under Never use. A single model or family there is not one. */
export const turnedOff = (agent, avoid) => avoid.includes(agent)

/** Every provider to tell the owner about: past the line, or turned off. `choice` is null while the
 *  owner has not answered. `excluded` ones stay out whatever is chosen. */
export function holdsNow(usage, eff, now) {
  const past = pastLine(usage, eff, now).map((h) => ({ ...h, excluded: turnedOff(h.agent, eff.avoid) }))
  for (const agent of eff.avoid) {
    if (!/^[a-z][a-z0-9-]{0,39}$/.test(agent) || past.some((h) => h.agent === agent) || !(agent in usage)) continue
    const week = usage[agent].windows.find((w) => w.kind === 'weekly' && w.group === null && (w.resetsAt === null || w.resetsAt > now))
    past.push({ key: agent, agent, group: null, used: week?.used ?? null, resetsAt: week?.resetsAt ?? null, choice: null, excluded: true })
  }
  // Turned off and under the line is the owner's own doing: nothing to decide.
  return past.map((h) => ({ ...h, past: h.used !== null && h.used >= eff.weeklyPercent }))
}

/** Whether work on this provider is meant to be elsewhere now. */
export const paused = (h) => h.excluded || h.choice !== 'allow'

/**
 * The open chats and workers still on one paused provider. `agents`, `chatsByBot`, `tree` and
 * `ownerOf` are the Status page's; `workers` are the session ids of every dispatch it asked about,
 * `running` those still running. A private or paused bot's chat is left out, as everywhere else.
 */
export function chatsOn(hold, { agents, chatsByBot, tree, ownerOf, strict, hiddenBots, names, workers = new Set(), running = new Set(), botAgents = new Map() }) {
  // One family's own week says nothing about which chats run that family: Orca lists no chat's model.
  if (hold.group === 'fable') return { rows: [], omitted: 0 }
  const hidden = new Set(hiddenBots)
  const chats = new Map()
  for (const [bot, list] of chatsByBot) for (const chat of list) chats.set(chat.id, { bot, chat })
  const rows = []
  let omitted = 0
  for (const a of agents) {
    if (a.agent !== hold.agent) continue
    const mine = chats.get(a.id)
    if (mine && (mine.chat.closed || hidden.has(mine.bot))) continue
    const session = tree?.sessions.get(a.id)
    const worker = workers.has(a.id) || Boolean(session?.task || session?.parent)
    // A worker that has finished is not using anything.
    if (worker && !running.has(a.id) && a.state === 'done') continue
    let bot = mine?.bot ?? null
    if (!mine) {
      const owner = ownerOf({ sessionId: a.id, worktreeId: a.worktreeId })
      if (owner.kind === 'hidden') continue
      if (owner.kind === 'unknown' && strict) {
        omitted += 1
        continue
      }
      bot = owner.bot
    }
    const title = mine?.chat.title ?? a.title ?? 'Chat'
    rows.push({
      id: a.id,
      title: names.plainTitle(title) || title,
      bot,
      kind: a.kind === 'terminal' ? 'terminal' : worker ? 'worker' : mine?.chat.home ? 'home' : 'chat',
      state: a.state === 'working' ? 'working' : a.state === 'blocked' || a.state === 'waiting' ? 'waiting' : 'idle',
      at: a.updatedAt ?? 0
    })
  }
  // A Home Chat Orca lists no agent for is still open, on its bot's default.
  const listed = new Set(agents.map((a) => a.id))
  for (const [id, { bot, chat }] of chats) {
    if (!chat.home || chat.closed || listed.has(id) || hidden.has(bot) || botAgents.get(bot) !== hold.agent) continue
    const title = chat.title ?? 'Home'
    rows.push({ id, title: names.plainTitle(title) || title, bot, kind: 'home', state: 'idle', at: 0 })
  }
  // Home Chats first, so a long list never leaves one off.
  const order = { waiting: 0, working: 1, idle: 2 }
  const home = (r) => (r.kind === 'home' ? 0 : 1)
  rows.sort((x, y) => home(x) - home(y) || order[x.state] - order[y.state] || y.at - x.at)
  return { rows, omitted }
}

const CHECK = 'Before any merge, deploy, release, publish, send or delete, check the real system to see whether it already happened, and never repeat it.'

/** The one message that moves an open chat's work: Orca cannot change its provider, so it writes down
 *  where things stand and a new chat (or a new worker) takes over. One line: it is a command argument. */
export function moveMessage({ kind, bot, used, name, sessionId, agent, model, effort }) {
  const what = used === null ? `${name}, which your owner turned off` : `${name}, which is at ${Math.round(used)}% of its week`
  const flags = `--agent ${agent} --model ${model}${effort ? ` --effort ${effort}` : ''}`
  const head = `Your owner chose in Boatyard to move this work off ${what}. Finish only the step in hand and start nothing new.`
  const note = 'where things stand: the goal, what is done, what is left, files, branches, pull requests, running workers, and what your owner has not approved'
  if (kind === 'worker') {
    return `${head} Then send your coordinator an escalation, with the command your preamble gives, that says your owner wants this moved and gives ${note}. Ask it to stop this Dispatch and start one replacement with \`orca orchestration worker-start --retry-of <this Dispatch> ${flags}\`. Then end your turn.`
  }
  const read = `Read the rest with \`orca agent read orca_session_id:${sessionId} --limit 100\`. ${CHECK}`
  const start = bot
    ? `\`orca automations create --bot "${bot}" --name "Boatyard move ${sessionId.slice(0, 8)}" --once --by <two minutes from now, ISO> --runs-in new ${flags} --prompt "<your note>"\``
    : `\`orca agent launch ${flags} --surface chat --prompt "<your note>"\``
  return `${head} Then start the one chat that takes over, once: ${start}. In the note give ${note}, and end it with: "${read.replaceAll('"', "'")}" If you have running workers, settle them or name them so they are not started twice. Tell your owner in one line, then stop working on this.`
}

/** `own` is createDefaults(): the settings, and where weekly.json is. */
export function createWeekly({ own, run, now = () => Date.now(), notify = () => {}, log = () => {} }) {
  const file = () => join(own.paths.root, 'weekly.json')
  let queue = Promise.resolve()
  const inTurn = (job) => {
    const next = queue.then(job, job)
    queue = next.catch(() => {})
    return next
  }
  const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)

  /** { choices, told, chats }, or null when the file is there and cannot be used. */
  async function load() {
    let text
    try {
      text = await readFile(file(), 'utf8')
    } catch (e) {
      return e?.code === 'ENOENT' ? { choices: {}, told: {}, chats: {} } : null
    }
    try {
      const v = JSON.parse(text)
      if (isObject(v)) return { choices: isObject(v.choices) ? v.choices : {}, told: isObject(v.told) ? v.told : {}, chats: isObject(v.chats) ? v.chats : {} }
    } catch {}
    return null
  }
  const change = (apply) =>
    inTurn(async () => {
      const state = await load()
      if (!state) throw Object.assign(new Error('refused'), { code: 'refused', userMessage: 'Boatyard’s weekly.json could not be read, so nothing was saved. Fix or remove that file.' })
      apply(state)
      for (const map of [state.choices, state.told, state.chats]) for (const [k, v] of Object.entries(map)) if (!(v?.until > now())) delete map[k]
      await mkdir(own.paths.root, { recursive: true })
      await writeWhole(file(), JSON.stringify(state, null, 2) + '\n')
    })

  /** A choice lasts until the week it was made in resets; a week with no reset time, seven days. */
  const lasts = (resetsAt) => resetsAt ?? now() + 7 * DAY

  return {
    load,
    choose: (hold, choice) => change((s) => (s.choices[hold.key] = { choice, until: lasts(hold.resetsAt), at: now() })),
    /** What was decided about one open chat: left to finish, or asked to hand over. */
    mark: (sessionId, state, resetsAt) => change((s) => (s.chats[sessionId] = { state, until: lasts(resetsAt), at: now() })),
    /** One alert for each provider and week, when it first passes the line. */
    async tick() {
      try {
        const page = JSON.parse(await run(['account', 'list', '--json']))
        if (page?.ok !== true) return
        const eff = await own.read()
        const holds = holdsNow(readUsage(page.result), eff, now()).filter((h) => h.past)
        if (!holds.length) return
        const state = await load()
        if (!state) return
        const fresh = holds.filter((h) => {
          const told = state.told[h.key]
          return !(told?.until > now()) || (h.resetsAt !== null && h.resetsAt > told.until + HOUR)
        })
        if (!fresh.length) return
        await change((s) => {
          for (const h of fresh) s.told[h.key] = { until: lasts(h.resetsAt) }
        })
        for (const h of fresh) {
          const back = h.resetsAt === null ? 'Its reset time is not reported.' : `It resets ${new Date(h.resetsAt).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}.`
          const does = h.excluded ? 'You turned it off, so it is only used when you name it.' : choiceFor(state.choices, h.key, h.resetsAt, now()) === 'allow' ? 'You allowed it.' : 'Boatyard no longer picks it. Open Status to allow it or keep it off.'
          notify({ title: `${holdName(h)} is at ${Math.round(h.used)}% of its week`, body: `${back} ${does}` })
        }
      } catch (e) {
        log(`weekly.check failed: ${typeof e?.code === 'string' ? e.code : 'error'}`)
      }
    }
  }
}
