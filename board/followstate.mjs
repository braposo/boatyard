// Which bots have "Switch model by usage" on, and the changes made for them: <home>/.orca/boatyard/follow.json.
// The only file that makes Boatyard change a bot without a click, so anything unreadable, here or in
// settings.json, changes no bot.
import { readFile, readdir, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { readModels, readUsage } from '../bundled/pick.mjs'
import { decide, privateIds, roleType } from './follow.mjs'
import { normalizeBots } from './normalize.mjs'
import { writeWhole } from './write.mjs'

const CHECK_GAP_MS = 4 * 60 * 1000
const CHANGES_KEPT = 5
const AGENT_RE = /^[a-z0-9][a-z0-9._-]{0,39}$/

const refuse = (userMessage) => Object.assign(new Error('refused'), { code: 'refused', userMessage })
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)

export const UNREADABLE = {
  settings: 'Your Boatyard settings.json could not be read, so no bot is changed. Fix or remove that file.',
  state: 'Boatyard’s follow.json could not be read, so no bot is changed. Fix or remove that file.',
  private: 'A private bot in your Boatyard settings does not match any bot, so no bot is changed.'
}

/** `own` is createDefaults(): the settings and where the files are. */
export function createFollower({ own, home, run, now = () => Date.now(), notify = () => {}, log = () => {} }) {
  const file = () => join(own.paths.root, 'follow.json')
  let queue = Promise.resolve()
  let checked = null
  /** One job at a time, so a check and a click never change the same bot at once. */
  const inTurn = (job) => {
    const next = queue.then(job, job)
    queue = next.catch(() => {})
    return next
  }

  /** { bots: { id: entry } }, or null when the file is there and cannot be used. */
  async function load() {
    let text
    try {
      text = await readFile(file(), 'utf8')
    } catch (e) {
      return e?.code === 'ENOENT' ? { bots: {} } : null
    }
    try {
      const value = JSON.parse(text)
      if (isObject(value?.bots) && Object.values(value.bots).every((e) => isObject(e) && typeof e.type === 'string' && typeof e.agent === 'string' && Array.isArray(e.changes))) return value
    } catch {}
    return null
  }
  async function save(state) {
    await mkdir(own.paths.root, { recursive: true })
    await writeWhole(file(), JSON.stringify(state, null, 2) + '\n')
  }

  const result = async (args) => {
    const page = JSON.parse(await run(args))
    if (page?.ok !== true || !page.result) throw Object.assign(new Error('cli'), { code: 'bad_output' })
    return page.result
  }
  async function listBots() {
    const page = JSON.parse(await run(['bot', 'list', '--json']))
    return normalizeBots(page).bots.map((b) => {
      const agent = page.result.bots.find((x) => x?.id === b.id)?.agent
      return { ...b, agent: typeof agent === 'string' && AGENT_RE.test(agent) ? agent : null }
    })
  }
  /** Each bot folder's name, id and bot name, for a private bot named by its folder. */
  async function folders() {
    const root = join(home, '.orca', 'bots')
    const rows = await readdir(root, { withFileTypes: true }).catch(() => [])
    return Promise.all(
      rows.filter((r) => r.isDirectory()).map(async (r) => {
        try {
          const bot = JSON.parse(await readFile(join(root, r.name, 'bot.json'), 'utf8'))
          return { slug: r.name, id: bot.id, name: bot.name }
        } catch {
          return { slug: r.name, id: null, name: null }
        }
      })
    )
  }
  /** Settings now, and who is private. Throws what to say when no bot may be changed. */
  async function rules(listed) {
    if (own.settingsBroken()) throw refuse(UNREADABLE.settings)
    const eff = await own.read()
    const hidden = eff.privateBots.length ? privateIds(listed, await folders(), eff.privateBots) : new Set()
    if (!hidden) throw refuse(UNREADABLE.private)
    return { eff, hidden }
  }
  async function pickerLists() {
    const [models, accounts] = await Promise.all([result(['agent', 'models', '--json']), result(['account', 'list', '--json']).catch(() => null)])
    return { models: readModels(models), usage: accounts ? readUsage(accounts) : {} }
  }
  /** Open chats are read only when a pause makes the answer depend on them. Unread counts as open. */
  async function decideFor(entry, bot, lists, eff) {
    const input = { type: entry.type, agent: bot.agent, model: entry.model ?? null, switchedAt: entry.switchedAt ?? null, held: Boolean(entry.held), ...lists, eff, now: now() }
    const d = decide(input)
    if (!d.waits) return d
    try {
      const chats = (await result(['bot', 'chats', '--bot', bot.name, '--json'])).chats.filter((c) => !c.closed)
      return decide({ ...input, open: { home: chats.some((c) => c.home), any: chats.length > 0 } })
    } catch {
      return d
    }
  }

  /** Forget every bot that is private now, or can no longer be offered the switch. */
  function forget(state, hidden, listed) {
    let dropped = false
    for (const id of Object.keys(state.bots)) {
      const bot = listed.find((b) => b.id === id)
      if (hidden.has(id) || (bot && roleType(bot.name) === null)) {
        delete state.bots[id]
        dropped = true
      }
    }
    return dropped
  }

  /** One bot: keep a person's own change of provider, and change its default if the decision says so. */
  async function follow(id, lists) {
    // Read again for each bot, just before writing: the one before it may have taken a while.
    const listed = await listBots()
    const { eff, hidden } = await rules(listed)
    const state = await load()
    if (!state) throw refuse(UNREADABLE.state)
    if (forget(state, hidden, listed)) await save(state)
    const entry = state.bots[id]
    const bot = listed.find((b) => b.id === id)
    if (!entry || !bot || bot.name.startsWith('-') || !bot.agent) return null
    // A change Boatyard began and never heard back about.
    if (entry.pending && bot.agent === entry.pending.agent && entry.pending.agent !== entry.agent) applied(entry, entry.pending)
    delete entry.pending
    entry.name = bot.name
    entry.checkedAt = now()
    // Up to 0.21.4 an outside change stopped following for good, and the bot then ran into its limit.
    if (entry.stopped) {
      entry.held = { at: entry.stopped.at, agent: entry.stopped.agent }
      Object.assign(entry, { agent: entry.stopped.agent, model: null, effort: null })
      delete entry.stopped
    }
    if (bot.agent !== entry.agent) {
      entry.held = { at: now(), agent: bot.agent }
      Object.assign(entry, { agent: bot.agent, model: null, effort: null })
      notify({ title: `${bot.name} stays on ${bot.agent}`, body: 'It was changed outside Boatyard. Switch model by usage keeps that until the provider is nearly full.' })
    }
    const d = await decideFor(entry, bot, lists, eff)
    if (!d.change) {
      entry.note = d.note
      await save(state)
      return `Nothing changed: ${d.note}.`
    }
    const switched = d.agent !== bot.agent
    const change = { at: now(), agent: d.agent, model: d.model, effort: d.effort, why: d.why }
    // Saved first: a change is never made that could not be recorded.
    entry.pending = change
    await save(state)
    try {
      // With none to name, clear only an effort Boatyard set itself: the owner's saved one stays.
      // A change of agent already clears it.
      const effort = d.effort ?? (!switched && entry.effort ? 'default' : null)
      const saved = (await result(['bot', 'set', '--bot', bot.name, ...(switched ? ['--agent', d.agent] : []), '--model', d.model, ...(effort ? ['--effort', effort] : []), '--json'])).bot
      if (saved && saved.agent !== d.agent) throw new Error('other agent')
    } catch (e) {
      log(`follow.set failed: ${typeof e?.code === 'string' ? e.code : 'error'}`)
      entry.note = 'Orca did not confirm the last change'
      await save(state)
      return 'Orca did not confirm the change. Check the bot in Orca.'
    }
    delete entry.pending
    applied(entry, change)
    await save(state)
    if (switched) notify({ title: `${bot.name} now uses ${d.agent}`, body: `Switch model by usage: ${d.why}.` })
    return `Changed to ${d.agent}, ${d.model}, because ${d.why}.`
  }
  function applied(entry, change) {
    if (change.agent !== entry.agent) entry.switchedAt = change.at
    Object.assign(entry, { agent: change.agent, model: change.model, effort: change.effort, since: change.at, reason: change.why })
    delete entry.note
    delete entry.held
    entry.changes = [change, ...entry.changes].slice(0, CHANGES_KEPT)
  }

  async function checkAll() {
    const state = await load()
    const ids = Object.entries(state?.bots ?? {}).map(([id]) => id)
    // Nobody follows: no command is run.
    if (!ids.length || own.settingsBroken()) return
    const lists = await pickerLists()
    for (const id of ids) await follow(id, lists)
  }

  return {
    /** Called on start and on Orca's events; looks at most every half hour. */
    tick() {
      if (checked !== null && now() - checked < CHECK_GAP_MS) return Promise.resolve()
      checked = now()
      return inTurn(checkAll).catch((e) => log(`follow.check failed: ${typeof e?.code === 'string' ? e.code : 'error'}`))
    },

    /** What one bot's page shows. A private bot gets nothing but `offered: false`. */
    view: (name) =>
      inTurn(async () => {
        const listed = await listBots()
        const bot = listed.find((b) => b.name === name)
        if (!bot) throw refuse('That bot is not in your Orca bot list.')
        let hidden
        try {
          ;({ hidden } = await rules(listed))
        } catch (e) {
          if (e.code !== 'refused') throw e
          return { offered: false, message: e.userMessage }
        }
        if (hidden.has(bot.id)) return { offered: false }
        const type = roleType(bot.name)
        if (type === null) return { offered: false, message: 'The Janitor keeps the model on its card.' }
        const state = await load()
        if (!state) return { offered: false, message: UNREADABLE.state }
        const entry = state.bots[bot.id]
        const others = Object.keys(state.bots).filter((id) => id !== bot.id).length
        if (!entry) return { offered: true, on: false, type, agent: bot.agent, others }
        const { pending, ...shown } = entry
        return { offered: true, on: true, ...shown, others }
      }),

    /** The plan for turning it on, or changing its type: what the confirm box says, and how to do it. */
    async planOn(name, type) {
      const listed = await listBots()
      const bot = listed.find((b) => b.name === name)
      const { eff, hidden } = await rules(listed)
      if (!bot || bot.name.startsWith('-') || hidden.has(bot.id) || roleType(bot.name) === null) throw refuse('Switch model by usage is not available for this bot.')
      if (!bot.agent) throw refuse('Orca does not report this bot’s provider, so Switch model by usage cannot be turned on.')
      const state = await load()
      if (!state) throw refuse(UNREADABLE.state)
      const old = state.bots[bot.id]
      // Changed elsewhere, even if no check has seen it yet: this confirm starts over from what it is now.
      const fresh = !old || old.stopped || old.held || (old.agent !== bot.agent && old.pending?.agent !== bot.agent)
      const start = () => (fresh ? { name: bot.name, type, before: bot.agent, agent: bot.agent, model: null, changes: [] } : { ...old, type, model: old.type === type ? old.model : null })
      const d = await decideFor(start(), bot, await pickerLists(), eff)
      return {
        preview: d,
        exec: () =>
          inTurn(async () => {
            const nowList = await listBots()
            const again = await rules(nowList)
            const current = nowList.find((b) => b.id === bot.id)
            if (again.hidden.has(bot.id) || current?.agent !== bot.agent) throw refuse('That bot changed meanwhile. Open it again.')
            const next = await load()
            if (!next) throw refuse(UNREADABLE.state)
            next.bots[bot.id] = start()
            await save(next)
            const said = await follow(bot.id, await pickerLists())
            return `Switch model by usage is on. ${said ?? ''}`.trim()
          })
      }
    },

    /** Turns it off for these bots (every bot with no `id`), then runs `then` before any next check. */
    off: (id, then) =>
      inTurn(async () => {
        const state = await load()
        if (state) {
          const ids = id === undefined ? Object.keys(state.bots) : Object.hasOwn(state.bots, id) ? [id] : []
          for (const x of ids) delete state.bots[x]
          if (ids.length) await save(state)
        } else if (!then) throw refuse(UNREADABLE.state)
        return then?.()
      }),

    /** The owner moved a bot's default from Status: `then` saves it, and the bot keeps following from there. */
    moved: (id, to, then) =>
      inTurn(async () => {
        const said = await then()
        const state = await load()
        const entry = state?.bots[id]
        if (entry) {
          delete entry.pending
          applied(entry, { at: now(), ...to, why: 'you moved it on Status' })
          await save(state)
        }
        return said
      }),

    /** The bots that follow now and may be acted for, with the rules to do it by. Null when none may. */
    followed: () =>
      inTurn(async () => {
        const state = await load()
        if (!state || !Object.keys(state.bots).length || own.settingsBroken()) return null
        const listed = await listBots()
        const { eff, hidden } = await rules(listed)
        const bots = listed
          .filter((b) => state.bots[b.id] && !hidden.has(b.id) && roleType(b.name) !== null && !b.name.startsWith('-'))
          .map((b) => ({ id: b.id, name: b.name, agent: b.agent, type: state.bots[b.id].type }))
        return { eff, bots, lists: await pickerLists() }
      }),

    /** Whether this bot follows now, for the summary of a change made by hand. */
    async has(id) {
      return Boolean((await load())?.bots[id])
    },

    /** After a bot is marked private. */
    forgetPrivate: () =>
      inTurn(async () => {
        const state = await load()
        if (!state || !Object.keys(state.bots).length) return
        const listed = await listBots()
        const { hidden } = await rules(listed)
        if (forget(state, hidden, listed)) await save(state)
      }).catch((e) => log(`follow.forget failed: ${typeof e?.code === 'string' ? e.code : 'error'}`))
  }
}
