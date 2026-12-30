// Close all idle chats, asked of Orca bot by bot with its own `bot chats close`, and the one line that
// says what happened. Orca decides what may close; nothing here forces a chat.
import { CHAT_ID_RE } from './controls.mjs'

/** Chats per command, so one command stays well inside its time limit. */
const BATCH = 25

const chats = (n) => `${n} ${n === 1 ? 'chat' : 'chats'}`

export const closeAllSummary = (n, noBot) => `Close ${n} idle ${n === 1 ? 'chat' : 'chats'}? Their history stays and you can open them again. Orca leaves some open, such as Home Chats.${noBot ? ` ${chats(noBot)} with no bot ${noBot === 1 ? 'stays' : 'stay'} open.` : ''}`

const answer = (text) => {
  try {
    const page = JSON.parse(text)
    return page && page.ok === true && Array.isArray(page.result?.chats) ? page.result : null
  } catch {
    return null
  }
}

/** Orca's sentence as a short clause: "It is a Home Chat." reads "it is a Home Chat". */
function clause(reason) {
  const said = typeof reason === 'string' ? reason.replace(/\s+/g, ' ').trim().replace(/[.]+$/, '').slice(0, 120) : ''
  return said ? said.replace(/^(It|A|An|Someone) /, (w) => w.toLowerCase()) : 'no reason given'
}

/** `targets` are `{ id, bot }`. Each bot's chats are their own commands, so one bot's failure does not
 *  stop the others. Only answers about a chat that was asked for, under the bot asked, are counted. */
export async function closeIdle(targets, run) {
  const byBot = new Map()
  for (const t of targets) if (CHAT_ID_RE.test(t.id)) (byBot.get(t.bot) ?? byBot.set(t.bot, []).get(t.bot)).push(t.id)
  let closed = 0
  let unconfirmed = 0
  const left = new Map() // reason -> how many
  for (const [bot, ids] of byBot) {
    for (let at = 0; at < ids.length; at += BATCH) {
      const asked = new Set(ids.slice(at, at + BATCH))
      let result = null
      try {
        result = answer(await run(['bot', 'chats', 'close', ...asked, '--bot', bot, '--json']))
      } catch (e) {
        // Orca exits with 1 when it leaves any chat open; the answer is still there.
        result = answer(e?.stdout)
      }
      for (const c of result && result.bot === bot ? result.chats : []) {
        if (!asked.delete(c?.chatId)) continue
        if (c.status === 'closed' || c.status === 'already-closed') closed += 1
        else if (c.status === 'refused') left.set(clause(c.reason), (left.get(clause(c.reason)) ?? 0) + 1)
        else unconfirmed += 1
      }
      unconfirmed += asked.size
    }
  }
  return { closed, unconfirmed, left }
}

export function closeAllResult({ closed, unconfirmed, left }, { noBot = 0, skipped = 0 } = {}) {
  const kept = [...left.values()].reduce((a, b) => a + b, 0)
  const parts = [`Closed ${chats(closed)}.`]
  if (kept) parts.push(`Orca left ${kept} open: ${[...left].sort((a, b) => b[1] - a[1]).map(([why, n]) => `${why} (${n})`).join(', ')}.`)
  if (unconfirmed) parts.push(`Orca did not confirm ${chats(unconfirmed)}.`)
  if (noBot) parts.push(`${chats(noBot)} with no bot stayed open.`)
  if (skipped) parts.push(`${chats(skipped)} ${skipped === 1 ? 'was' : 'were'} not tried.`)
  return parts.join(' ')
}
