// What the cleanup scripts remember, in <home>/.orca/boatyard/janitor/: the rows to keep always, the
// rows answered No, since when each row has been listed, and every card with its rows. One script at a
// time may change it.
import { mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DAY_MS, stop } from './collect.mjs'
import { DONE_MEANS, cardMark, isCardPost, oldCardMark } from './cleanup.mjs'
import { withDbs } from './collectread.mjs'
import { writeWhole } from './write.mjs'

const EMPTY = { keep: [], hidden: {}, seen: {}, current: null }
const CARD_FILE = /^card-[0-9a-f]{8}\.(json|md|list\.md|result\.md)$/
const KEEP_FILES_DAYS = 60

export function openState(home) {
  const dir = join(home, '.orca', 'boatyard', 'janitor')
  const file = (name) => join(dir, name)
  const read = (name, missing) => {
    let text
    try {
      text = readFileSync(file(name), 'utf8')
    } catch (e) {
      if (e?.code === 'ENOENT') return missing
      throw stop('The cleanup records could not be read. Nothing was changed.')
    }
    try {
      return JSON.parse(text)
    } catch {
      // Never start afresh: the owner's keep list would be lost.
      throw stop('The cleanup records are damaged. Nothing was changed. Your owner has to look at the files in ~/.orca/boatyard/janitor.')
    }
  }
  return {
    file,
    load() {
      const s = { ...EMPTY, ...read('cleanup.json', {}) }
      if (!Array.isArray(s.keep) || !s.keep.every((k) => typeof k?.key === 'string') || typeof s.hidden !== 'object' || typeof s.seen !== 'object') throw stop('The cleanup records are damaged. Nothing was changed. Your owner has to look at the files in ~/.orca/boatyard/janitor.')
      return s
    },
    save: (s) => writeWhole(file('cleanup.json'), JSON.stringify(s, null, 1)),
    card: (code) => read(`card-${code}.json`, null),
    saveCard: (card) => writeWhole(file(`card-${card.code}.json`), JSON.stringify(card)),
    write: (name, text) => writeWhole(file(name), text),
    /** Runs `use` while no other cleanup script does. */
    async alone(use) {
      mkdirSync(dir, { recursive: true })
      const lock = file('lock')
      const take = () => writeFileSync(lock, String(process.pid), { flag: 'wx' })
      try {
        take()
      } catch (e) {
        if (e?.code !== 'EEXIST' || alive(lock)) throw stop('Another cleanup script is running. Try again when it is done.')
        rmSync(lock, { force: true })
        take()
      }
      try {
        return await use()
      } finally {
        rmSync(lock, { force: true })
      }
    },
    /** Old card files go after 60 days; anything else in the folder stays. */
    sweep(now, current) {
      for (const f of readdirSync(dir)) if (CARD_FILE.test(f) && f.slice(5, 13) !== current && statSync(file(f)).mtimeMs < now - KEEP_FILES_DAYS * DAY_MS) rmSync(file(f), { force: true })
    }
  }
}

function alive(lock) {
  try {
    const pid = Number(readFileSync(lock, 'utf8'))
    if (!pid) return true
    process.kill(pid, 0)
    return true
  } catch (e) {
    return e?.code !== 'ESRCH'
  }
}

/** The item a card was put on, and what the owner has said since. `valid` is false when anything on the
 *  item could make a yes mean something else: a changed title, a description, or the card on two items.
 *  A reply is `mine` only when the last thing any bot wrote before it is the card itself, unchanged: a
 *  reply after another question or comment may be about that one. Null when no item has the card. */
export function readCardItem(dataDir, selfId, card) {
  return withDbs(dataDir, ['bot-items.sqlite'], (db) => {
    const items = db.all(
      `select distinct i.uid, i.number, i.status, i.title, i.description, i.done_means done from items i join item_events e on e.item_uid = i.uid
       where i.owner_bot_id = ? and e.kind = 'commented' and json_type(e.data,'$.ask') is not null and (instr(json_extract(e.data,'$.text'), ?) > 0 or instr(json_extract(e.data,'$.text'), ?) > 0) order by i.number`,
      selfId,
      cardMark(card.code),
      oldCardMark(card.code)
    )
    const item = items.at(-1)
    if (!item) return null
    let post = null
    let posted = false
    const replies = []
    for (const e of db.all("select id, actor, data from item_events where item_uid = ? and kind = 'commented' order by id", item.uid)) {
      const actor = JSON.parse(e.actor)
      const data = JSON.parse(e.data)
      if (actor.kind !== 'owner') {
        post = actor.kind === 'bot' && actor.botId === selfId && isCardPost(data, card, (path) => readFileSync(path, 'utf8')) ? e.id : null
        posted ||= post !== null
      } else if (posted && e.id > (card.handled ?? 0)) {
        replies.push({ id: e.id, text: String(data.text ?? ''), mine: post !== null && (data.answers === undefined || data.answers === `e${post}`) })
      }
    }
    return { number: item.number, closed: ['done', 'canceled'].includes(item.status), valid: posted && items.length === 1 && item.title === card.title && !item.description && (!item.done || item.done === DONE_MEANS), replies }
  })
}
