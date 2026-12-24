// What the cleanup scripts remember, in <home>/.orca/boatyard/janitor/: the rows to keep always, the
// rows answered No, since when each row has been listed, and every card with its rows. One script at a
// time may change it.
import { mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DAY_MS, stop } from './collect.mjs'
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

const same = (a, b) => a.replaceAll('\r\n', '\n').trimEnd() === b.replaceAll('\r\n', '\n').trimEnd()

/** The item a card was put on: one of this bot's own, where this bot posted exactly the text the script
 *  wrote, with the question. Then what the owner has said since. Null when there is none. */
export function readCardItem(dataDir, selfId, card) {
  return withDbs(dataDir, ['bot-items.sqlite'], (db) => {
    const rows = db.all(
      `select i.number, i.status, e.id, json_extract(e.data,'$.text') text from item_events e join items i on i.uid = e.item_uid
       where i.owner_bot_id = ? and e.kind = 'commented' and json_extract(e.actor,'$.kind') = 'bot' and json_extract(e.actor,'$.botId') = ?
       and json_type(e.data,'$.ask') is not null and instr(json_extract(e.data,'$.text'), ?) > 0 order by e.id`,
      selfId,
      selfId,
      `Cleanup card ${card.code},`
    )
    // Orca adds the question under the text, after an empty line.
    const hit = rows.find((r) => typeof r.text === 'string' && same(r.text.replaceAll('\r\n', '\n').slice(0, card.text.length), card.text) && /^(\s*\n\n|\s*$)/.test(r.text.replaceAll('\r\n', '\n').slice(card.text.length)))
    if (!hit) return null
    const replies = db.all(
      `select e.id, json_extract(e.data,'$.text') text from item_events e join items i on i.uid = e.item_uid
       where i.number = ? and e.kind = 'commented' and json_extract(e.actor,'$.kind') = 'owner' and e.id > ? order by e.id`,
      hit.number,
      Math.max(hit.id, card.handled ?? 0)
    )
    return { number: hit.number, closed: ['done', 'canceled'].includes(hit.status), replies: replies.map((r) => ({ id: r.id, text: String(r.text ?? '') })) }
  })
}

