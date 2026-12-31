// Tells Coordinator, once, about each new question a bot puts on Needs you, and lets Coordinator see
// that the question is still open before it acts. A bot runs it with Orca's own Node (see
// live/asks.md). The message holds references only: the item, the ask and the question.
//
// Each question is claimed in <home>/.orca/boatyard/asks/ before it is sent. A claim that was never
// confirmed stays claimed: the message may have arrived, so it is not sent again. The question is
// still on Needs you either way. It changes no item.
import { createHash } from 'node:crypto'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { homedir, hostname } from 'node:os'
import { join } from 'node:path'
import { readSettings } from '../bundled/pick.mjs'
import { main } from './cleanfind.mjs'
import { exec as realExec } from './cleanread.mjs'
import { stop } from './collect.mjs'
import { privateIds } from './follow.mjs'
import { botFolders } from './followstate.mjs'
import { writeWhole } from './write.mjs'

const USAGE = 'Use: send --item <number> --self "<your bot name>", or check --item <number> --ask <id> --question <id> --self "<your bot name>".'
const BOT_ID_RE = /^[A-Za-z0-9_-]{1,128}$/
const REF_RE = /^[A-Za-z0-9_.:-]{1,80}$/
/** The bot that is told, by its name in Orca. */
const COORDINATOR = 'coordinator'

const hash = (text) => createHash('sha256').update(text).digest('hex')

function options(argv) {
  const [command, ...rest] = argv
  const wanted = { send: ['item', 'self'], check: ['item', 'ask', 'question', 'self'] }[command]
  const out = { command }
  for (let i = 0; i < rest.length; i += 2) out[rest[i].replace(/^--/, '')] = rest[i + 1]
  if (!wanted || rest.length !== wanted.length * 2 || !wanted.every((k) => out[k])) throw stop(USAGE)
  if (!/^[1-9]\d{0,8}$/.test(out.item)) throw stop(USAGE)
  return out
}

/** Each distinct question of an open ask, by an id that is the same every time it is read. */
export function questionsOf(question) {
  const held = Array.isArray(question.decisions) ? question.decisions : []
  const texts = (held.length ? held.map((d) => d?.question) : [question.gist ?? question.text]).filter((t) => typeof t === 'string' && t.trim() !== '')
  return [...new Set(texts.map((t) => hash(t.trim()).slice(0, 12)))]
}

/** The item's open question, or null: an answered, closed or malformed one is not open. */
function openAsk(item) {
  const q = item?.status === 'needs_you' ? item.question : null
  return q && typeof q === 'object' && REF_RE.test(q.eventId ?? '') && q.asked?.actor?.kind === 'bot' ? q : null
}

export async function askNotify(argv, { home = homedir(), host = hostname(), exec = realExec, now = Date.now } = {}) {
  const input = options(argv)
  const root = join(home, '.orca', 'boatyard')
  const orca = async (args) => {
    const page = JSON.parse(await exec('orca', [...args, '--json']))
    if (page?.ok !== true) throw new Error('refused')
    return page.result
  }
  const settings = readSettings(join(root, 'settings.json'))
  if (settings.broken) throw stop('Your settings.json could not be read, so private bots are not known. Nothing was sent.')

  // Only bots of this computer: a paired computer's bot has no folder here.
  const folders = await botFolders(home)
  const local = new Set(folders.map((f) => f.id))
  const listed = (await orca(['bot', 'list'])).bots.filter((b) => BOT_ID_RE.test(b?.id ?? '') && typeof b.name === 'string' && local.has(b.id))
  const names = Array.isArray(settings.value.privateBots) ? settings.value.privateBots : []
  const hidden = names.length ? privateIds(listed, folders, names) : new Set()
  if (!hidden) throw stop('A private bot in your Boatyard settings does not match any bot. Nothing was sent.')
  const named = (name) => listed.filter((b) => b.name.toLowerCase() === name.toLowerCase())
  const [me, ...namesakes] = named(input.self)
  if (!me || namesakes.length) throw stop('No single bot on this computer has your name. Nothing was sent.')
  const skip = (reason) => (input.command === 'send' ? { sent: 0, skipped: reason } : { open: false, reason })

  const coordinators = named(COORDINATOR).filter((b) => b.paused !== true && !hidden.has(b.id))
  if (coordinators.length !== 1) return skip('there is no Coordinator to tell')
  const coordinator = coordinators[0]
  if (input.command === 'check' && me.id !== coordinator.id) return skip('only Coordinator acts on these messages')

  const read = async () => (await orca(['bot', 'item', 'show', input.item])).item
  const item = await read()
  const ask = openAsk(item)
  if (!ask) return skip('the item has no open question')
  const asker = ask.asked.actor.botId
  if (!local.has(asker)) return skip('the question is not from a bot on this computer')
  if ([asker, item.owner?.botId, item.assignee?.botId].some((id) => hidden.has(id))) return skip('the item or its bot is private')
  if (asker === coordinator.id) return skip('Coordinator asked it')
  if (!REF_RE.test(item.uid ?? '')) return skip('the item has no usable reference')

  if (input.command === 'check') {
    if (ask.eventId !== input.ask || !questionsOf(ask).includes(input.question)) return skip('the question was replaced or answered')
    return { open: true, item: item.number, askedBy: listed.find((b) => b.id === asker)?.name ?? null }
  }

  if (asker !== me.id) return skip('another bot asked it')
  const questions = questionsOf(ask)
  if (!questions.length) return skip('the question could not be told apart')

  const dir = join(root, 'asks')
  await mkdir(dir, { recursive: true })
  const out = { sent: 0, alreadySent: 0, unconfirmed: 0 }
  for (const question of questions) {
    const file = join(dir, `${hash(JSON.stringify([host, ask.eventId, item.uid, question]))}.json`)
    const record = (state) => JSON.stringify({ item: item.uid, ask: ask.eventId, question, state, at: now() }) + '\n'
    try {
      await writeFile(file, record('sending'), { flag: 'wx' })
    } catch (e) {
      if (e?.code !== 'EEXIST') throw e
      const was = await readFile(file, 'utf8').then((t) => JSON.parse(t).state, () => null)
      out[was === 'sent' ? 'alreadySent' : 'unconfirmed'] += 1
      continue
    }
    // Read again right before sending: an answered or replaced question is not sent.
    let still
    try {
      still = openAsk(await read())
    } catch (e) {
      await rm(file, { force: true })
      throw e
    }
    if (still?.eventId !== ask.eventId || !questionsOf(still).includes(question)) {
      await rm(file, { force: true })
      return { ...out, skipped: 'the question was replaced or answered' }
    }
    const body = `A question on Needs you: item ${item.number} (${item.uid}), ask ${ask.eventId}, question ${question}. Before you act on it, follow ~/.orca/boatyard/live/asks.md.`
    try {
      await orca(['orchestration', 'send', '--to', `bot:${coordinator.id}`, '--type', 'question', '--chat', 'new', '--subject', `Question on item ${item.number}`, '--body', body])
    } catch (e) {
      // Only a command line that never started is known to have sent nothing.
      if (e?.status === 'ENOENT' || e?.message === 'missing') {
        await rm(file, { force: true })
        throw stop('The Orca command line could not be started. Nothing was sent.')
      }
      out.unconfirmed += 1
      continue
    }
    await writeWhole(file, record('sent'))
    out.sent += 1
  }
  return out
}

await main(import.meta.url, askNotify, 'Coordinator could not be told. Do not send it by hand: the question stays on Needs you.')
