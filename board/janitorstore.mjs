// What the Janitor's memory scripts share: who is private, the Janitor's own items, the owner's
// recent messages (only to refuse a copy of them), and one-at-a-time writing of its files in
// <home>/.orca/boatyard/janitor/.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DAY_MS, stop } from './collect.mjs'
import { begin, withDbs } from './collectread.mjs'
import { typedSince } from './digest.mjs'
import { QUOTE_DAYS } from './savecheck.mjs'
import { writeWhole } from './write.mjs'

/** `--name value` pairs and one command word. */
export function flags(argv, commands, known, usage) {
  const out = {}
  const [command, ...rest] = argv
  if (!commands.includes(command)) throw stop(usage)
  for (let i = 0; i < rest.length; i += 2) {
    const name = rest[i]?.slice(2)
    if (!rest[i]?.startsWith('--') || !known.includes(name) || rest[i + 1] === undefined) throw stop(usage)
    out[name] = rest[i + 1]
  }
  if (!out.self) throw stop(usage)
  return { command, ...out }
}

export async function openJanitor(self, { now, run, home, dataDir }) {
  const ctx = await begin(['--self', self], { now, run, home })
  const names = [...ctx.privateNames, ...[...ctx.folders, ...ctx.listed].filter((b) => ctx.privateIds.has(b.id)).flatMap((b) => [b.name, b.slug])].filter(Boolean)
  const dir = join(home, '.orca', 'boatyard', 'janitor')
  return {
    ...ctx,
    names,
    dir,
    file: (name) => join(dir, name),
    /** What a text is checked against before it is kept. */
    async guard() {
      try {
        const mine = await ownItems(dataDir, ctx.selfId)
        const typed = await typedSince(ctx, dataDir, now - QUOTE_DAYS * DAY_MS, now)
        return { names, messages: [...typed, ...mine.flatMap((i) => i.replies.map((r) => r.text))] }
      } catch {
        throw stop('Orca’s records could not be read, so the text could not be checked. Nothing was saved.')
      }
    },
    items: () => ownItems(dataDir, ctx.selfId),
    read(name, missing) {
      try {
        return readFileSync(join(dir, name), 'utf8')
      } catch (e) {
        if (e?.code === 'ENOENT') return missing
        throw stop('The Janitor’s files could not be read. Nothing was changed.')
      }
    },
    write: (name, text) => writeWhole(join(dir, name), text),
    alone: (use) => alone(dir, use)
  }
}

/** The Janitor's own items, with what the owner said on each. */
export function ownItems(dataDir, selfId) {
  return withDbs(dataDir, ['bot-items.sqlite'], (db) => {
    const items = db.all('select uid, number, title, status, created_at createdAt from items where owner_bot_id = ? order by number', selfId)
    return items.map(({ uid, ...i }) => ({
      ...i,
      closed: ['done', 'canceled'].includes(i.status),
      replies: db
        .all("select actor, data, created_at at from item_events where item_uid = ? and kind = 'commented' order by id", uid)
        .filter((e) => JSON.parse(e.actor).kind === 'owner')
        .map((e) => ({ at: e.at, text: String(JSON.parse(e.data).text ?? '') }))
    }))
  })
}

async function alone(dir, use) {
  mkdirSync(dir, { recursive: true })
  const lock = join(dir, 'memory.lock')
  const take = () => writeFileSync(lock, String(process.pid), { flag: 'wx' })
  try {
    take()
  } catch (e) {
    if (e?.code !== 'EEXIST' || running(lock)) throw stop('Another Janitor script is writing. Try again when it is done.')
    rmSync(lock, { force: true })
    take()
  }
  try {
    return await use()
  } finally {
    rmSync(lock, { force: true })
  }
}

function running(lock) {
  try {
    const pid = Number(readFileSync(lock, 'utf8'))
    if (!pid) return true
    process.kill(pid, 0)
    return true
  } catch (e) {
    return e?.code !== 'ESRCH'
  }
}
