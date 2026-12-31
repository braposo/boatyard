// The Janitor's daily item check, the reading half, and its command line. Run it with Orca's own Node
// while Orca is open (see README). It calls no model. It does nothing unless the owner has turned Item
// check on. It changes no item: it sends each owning bot one request to check its own, and remembers
// what it asked in <home>/.orca/boatyard/janitor/items.json.
//
// Only items of bots that are not private are read. Git is not run, and GitHub is asked read-only, only
// about repositories those items link.
import { homedir } from 'node:os'
import { join } from 'node:path'
import { readSettings, projectNames } from '../bundled/pick.mjs'
import { exec as realExec } from './cleanread.mjs'
import { main } from './cleanfind.mjs'
import { stop } from './collect.mjs'
import { orcaDataDir, result, withDbs } from './collectread.mjs'
import { SUBJECT, findings, message, repoBook, reportLine, toAsk, waitRefs } from './itemcheck.mjs'
import { openJanitor } from './janitorstore.mjs'

const USAGE = 'Use: --self <your bot name>.'
const STATE = 'items.json'
/** More than this many GitHub questions in one run is left for the next. */
const MAX_LOOKUPS = 100

/** Open and closed items of the kept bots, with links, the note on their last status change and
 *  whether a worker is on them. */
export function readCheckItems(dataDir, kept) {
  return withDbs(dataDir, ['bot-items.sqlite', 'orchestration.db'], (db, orch) => {
    const ids = JSON.stringify([...kept.keys()])
    const mine = 'owner_bot_id in (select value from json_each(?))'
    const running = new Set(orch.all("select id from dispatch_contexts where status in ('pending','dispatched')").map((r) => r.id))
    const links = new Map()
    for (const l of db.all(`select l.item_uid uid, l.kind, l.ref from item_links l join items i on i.uid = l.item_uid where i.${mine}`, ids)) (links.get(l.uid) ?? links.set(l.uid, []).get(l.uid)).push({ kind: l.kind, ref: l.ref })
    return db
      .all(
        `select uid, number, owner_bot_id botId, status, title, description, done_means doneMeans, snoozed_until snoozedUntil, assignee_kind assignee,
         (select json_extract(e.data,'$.note') from item_events e where e.id = case when items.status = 'waiting' then items.wait_event
            else (select max(x.id) from item_events x where x.item_uid = items.uid and x.kind = 'status') end) note
         from items where ${mine}`,
        ids
      )
      .map((i) => {
        const own = links.get(i.uid) ?? []
        return { ...i, botName: kept.get(i.botId).name, links: own, workerRunning: own.some((l) => l.kind === 'dispatch' && running.has(l.ref)) }
      })
  })
}

async function gather(items, book, { exec, run }) {
  const open = items.filter((i) => ['waiting', 'working', 'planned'].includes(i.status))
  const refs = open.flatMap((i) => waitRefs(i, book))
  // Only a repository some item links is asked about, whatever a note names.
  const known = refs.filter((r) => r.repo && book.repos.has(r.repo))
  const prs = [...new Set(known.filter((r) => r.kind === 'pr').map((r) => `${r.repo}#${r.number}`))]
  const repos = [...new Set(known.filter((r) => r.kind === 'release').map((r) => r.repo))]
  const problems = new Set()
  if (prs.length + repos.length > MAX_LOOKUPS) problems.add('some pull requests or releases')
  const states = new Map()
  for (const key of prs.slice(0, MAX_LOOKUPS)) {
    const [repo, number] = key.split('#')
    try {
      states.set(key, JSON.parse(await exec('gh', ['pr', 'view', number, '--repo', `github.com/${repo}`, '--json', 'state'])).state)
    } catch {
      problems.add('some pull requests')
    }
  }
  const releases = new Map()
  for (const repo of repos.slice(0, Math.max(0, MAX_LOOKUPS - prs.length))) {
    try {
      const list = JSON.parse(await exec('gh', ['release', 'list', '--repo', `github.com/${repo}`, '--limit', '100', '--json', 'tagName,isDraft,isPrerelease']))
      releases.set(repo, list.filter((r) => !r.isDraft && !r.isPrerelease).map((r) => r.tagName))
    } catch {
      problems.add('some releases')
    }
  }
  let automations = null
  try {
    const { automations: list } = await result(run, ['automations', 'list', '--json'])
    automations = new Map(list.map((a) => [a.id, a]))
  } catch {
    problems.add('wake-ups')
  }
  const byNumber = new Map(items.map((i) => [i.number, i]))
  const closed = (n) => ['done', 'canceled'].includes(byNumber.get(n)?.status)
  return { facts: { closed, prState: (k) => states.get(k), releases: (r) => releases.get(r), automations }, problems: [...problems] }
}

export async function itemCheck(argv, { now = Date.now(), home = homedir(), dataDir = orcaDataDir(), exec = realExec } = {}) {
  if (argv[0] !== '--self' || !argv[1] || argv.length !== 2) throw stop(USAGE)
  const settings = readSettings(join(home, '.orca', 'boatyard', 'settings.json'))
  if (settings.broken || settings.value.itemCheck !== true) return { on: false }
  const run = (args) => exec('orca', args)
  const j = await openJanitor(argv[1], { now, run, home, dataDir })
  return j.alone(async () => {
    let state
    try {
      state = { asked: {}, open: {}, ...JSON.parse(j.read(STATE, '{}')) }
    } catch {
      throw stop('The record of earlier item checks could not be read. Nothing was asked.')
    }
    let items
    try {
      items = await readCheckItems(dataDir, j.kept)
    } catch {
      throw stop('Orca’s items could not be read. Nothing was asked.')
    }
    const book = repoBook(items, projectNames(settings.value))
    const { facts, problems } = await gather(items, book, { exec, run })

    // What was asked earlier and has since been closed is reported once, then forgotten.
    const closed = []
    const byUid = new Map(items.map((i) => [i.uid, i]))
    for (const [uid, was] of Object.entries(state.open)) {
      const item = byUid.get(uid)
      if (item && !['done', 'canceled'].includes(item.status)) continue
      if (item) closed.push({ bot: item.botName, number: was.number })
      delete state.open[uid]
      for (const key of Object.keys(state.asked)) if (key.startsWith(`${uid}|`)) delete state.asked[key]
    }

    // A paused or removed bot is not woken, and the Janitor's own items are its own to keep.
    const awake = new Set(j.listed.filter((b) => !b.paused && b.id !== j.selfId).map((b) => b.id))
    const askable = (i) => awake.has(i.botId) && (!i.assignee || i.assignee === 'bot')
    const asked = []
    for (const [bot, rows] of toAsk(findings(items, book, facts, now, askable), state.asked)) {
      try {
        await result(run, ['orchestration', 'send', '--to', `bot:${bot}`, '--type', 'handoff', '--chat', 'new', '--subject', SUBJECT, '--body', message(rows), '--json'])
      } catch {
        problems.push(`${bot} could not be asked`)
        continue
      }
      for (const f of rows) {
        for (const s of f.seen) state.asked[`${f.item.uid}|${s.key}`] = now
        state.open[f.item.uid] = { number: f.item.number }
      }
      asked.push({ bot, items: rows.map((f) => f.item.number) })
      // Saved after each send, so a run that is cut off never asks the same thing twice.
      await j.write(STATE, JSON.stringify(state, null, 1) + '\n')
    }
    await j.write(STATE, JSON.stringify(state, null, 1) + '\n')
    const count = asked.reduce((n, a) => n + a.items.length, 0)
    return { on: true, line: reportLine(closed, asked.length, count, problems), closed, asked, notChecked: problems }
  })
}
await main(import.meta.url, itemCheck, 'The item check failed. Nothing more was asked.')
