// "Clean chat names": Orca names a chat one bot asks another for "Asker: subject". When the setting is
// on, the asker's name is taken off the front. Orca stores that name like one you typed, so the only
// proof that Orca made it is the request itself: the chat must still read exactly "Asker: subject" of
// a request sent to that chat. Any other name is left alone, and so is every private bot's chat.
import { privateIds } from './follow.mjs'
import { botFolders } from './followstate.mjs'
import { normalizeBots } from './normalize.mjs'

export const CHAT_NAMES_KEY = 'chatNames'
const SESSION = 'orca_session_id:'
const MAIL_LIMIT = '200'
/** A request older than this is no longer looked for. */
const MAX_AGE_MS = 24 * 60 * 60 * 1000
/** Looks for a chat that no visible bot lists, such as a private bot's, before it is left alone. */
const TRIES = 5
/** The least time between two inbox reads, apart from the look the owner's Confirm asks for. */
export const LOOK_GAP_MS = 60 * 1000
/** The stored shape. An older one may hold ids that no visible bot listed, so its ids are dropped. */
const SHAPE = 2
const KEPT = 500

const oneLine = (s) => String(s).replace(/\s+/g, ' ').trim()

/** The name without the asker, or null when `title` is not the name Orca gave this request's chat.
 *  Orca cuts a long name short and ends it with "…". */
export function cleanName(title, from, subject) {
  const prefix = `${from}: `
  if (typeof title !== 'string' || !title.startsWith(prefix)) return null
  const full = oneLine(prefix + subject)
  const ours = title === full || (title.endsWith('…') && full.startsWith(title.slice(0, -1).trimEnd()))
  return (ours && title.slice(prefix.length).trim()) || null
}

/** chat id -> the requests sent to it since `since`. */
function requests(messages, since) {
  const out = new Map()
  for (const m of messages) {
    const to = typeof m?.to_handle === 'string' && m.to_handle.startsWith(SESSION) ? m.to_handle.slice(SESSION.length) : null
    if (!to || typeof m.subject !== 'string' || !(Date.parse(m.created_at) >= since)) continue
    let from
    try {
      from = JSON.parse(m.payload).botRequest.from
    } catch {
      continue
    }
    if (typeof from === 'string') out.set(to, [...(out.get(to) ?? []), { from, subject: m.subject }])
  }
  return out
}

export function createChatNames({ own, storage, home, run, now, log }) {
  const result = async (args) => {
    const page = JSON.parse(await run(args))
    if (page?.ok !== true || !page.result) throw Object.assign(new Error('cli'), { code: 'bad_output' })
    return page.result
  }

  // In memory only: ids no visible bot lists may be a private bot's chats, so they are never stored.
  const left = new Set() // no longer looked for
  const tries = new Map()
  let lookedAt = null
  const forget = () => {
    left.clear()
    tries.clear()
    lookedAt = null
  }

  async function pass(atOnce) {
    const eff = await own.read()
    // Settings that cannot be read could be hiding a private bot.
    if (own.settingsBroken?.()) return
    let saved = await storage.get(CHAT_NAMES_KEY)
    if (!eff.cleanChatNames) {
      forget()
      if (saved) await storage.set(CHAT_NAMES_KEY, null)
      return
    }
    // Only chats asked for from the moment it was first seen on.
    if (!Number.isFinite(saved?.since)) {
      forget()
      return storage.set(CHAT_NAMES_KEY, { v: SHAPE, since: now(), done: [] })
    }
    if (saved.v !== SHAPE) {
      saved = { v: SHAPE, since: saved.since, done: [] }
      await storage.set(CHAT_NAMES_KEY, saved)
    }
    if (!atOnce && lookedAt !== null && now() - lookedAt < LOOK_GAP_MS) return
    lookedAt = now()
    const done = new Set(saved.done)
    const before = done.size
    // Mail is stamped to the second.
    const since = Math.max(Math.floor(saved.since / 1000) * 1000, now() - MAX_AGE_MS)
    const asked = requests((await result(['orchestration', 'inbox', '--limit', MAIL_LIMIT, '--full', '--json'])).messages, since)
    for (const id of [...done, ...left]) asked.delete(id)
    if (!asked.size) return

    const { bots } = normalizeBots(JSON.parse(await run(['bot', 'list', '--json'])))
    const hidden = eff.privateBots.length ? privateIds(bots, await botFolders(home), eff.privateBots) : new Set()
    // A private name that matches no bot could be any of them.
    if (!hidden) return
    const names = new Set(bots.map((b) => b.name))
    for (const [id, list] of asked) {
      if (list.some((r) => names.has(r.from))) continue
      asked.delete(id)
      left.add(id)
    }

    const listed = new Set() // chats a visible bot lists
    for (const bot of bots) {
      if (!asked.size) break
      if (hidden.has(bot.id)) continue
      let chats
      try {
        chats = (await result(['bot', 'chats', '--bot', bot.name, '--all', '--json'])).chats
      } catch {
        continue
      }
      for (const chat of chats) {
        const id = String(chat?.id).replace(/^chat:/, '')
        const list = asked.get(id)
        if (!list) continue
        listed.add(id)
        asked.delete(id)
        const name = list.filter((r) => names.has(r.from)).map((r) => cleanName(chat.title, r.from, r.subject)).find(Boolean)
        try {
          if (name) await result(['chat', 'rename', '--session', id, '--name', name, '--json'])
          done.add(id)
        } catch {
          asked.set(id, list) // counted below, and tried again on a later look
        }
      }
    }
    for (const id of asked.keys()) {
      tries.set(id, (tries.get(id) ?? 0) + 1)
      if (tries.get(id) < TRIES) continue
      // Only a chat a visible bot lists is remembered in storage.
      if (listed.has(id)) done.add(id)
      else left.add(id)
    }
    for (const id of [...done, ...left]) tries.delete(id)
    if (done.size !== before) await storage.set(CHAT_NAMES_KEY, { v: SHAPE, since: saved.since, done: [...done].slice(-KEPT) })
  }

  // One look at a time; a look asked for meanwhile follows it.
  let chain = Promise.resolve()
  let waiting = false
  let confirmed = false
  function tick({ now: atOnce = false } = {}) {
    if (atOnce) confirmed = true
    if (!waiting) {
      waiting = true
      chain = chain.then(() => {
        waiting = false
        const atOnce = confirmed
        confirmed = false
        return pass(atOnce).catch((e) => log(`chatNames failed: ${e && typeof e.code === 'string' ? e.code : 'error'}`))
      })
    }
    return chain
  }

  /** After the private bots change: a stored id may now be a private bot's chat, so none is kept. */
  function forgetChats() {
    chain = chain
      .then(async () => {
        forget()
        const saved = await storage.get(CHAT_NAMES_KEY)
        if (saved?.done?.length) await storage.set(CHAT_NAMES_KEY, { ...saved, done: [] })
      })
      .catch(() => log('chatNames failed: storage'))
    return chain
  }
  return { tick, forgetChats }
}
