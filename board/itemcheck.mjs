// The Janitor's daily item check, the pure half: what an item waits on, whether that has happened,
// which two items are the same work, and what each bot is asked. No files, no CLI. A thing that cannot
// be checked counts as not finished, so an item that may truly be waiting is left alone.
const HOUR_MS = 3600000
const CLOSED = new Set(['done', 'canceled'])
/** Items in these states are looked at. Needs you is the owner's turn and is never asked about. */
const CHECKED = new Set(['waiting', 'working', 'planned'])

const PR_LINK = /^([\w.-]+\/[\w.-]+)#(\d+)$/
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const single = (set) => (set?.size === 1 ? [...set][0] : null)
export const tagOf = (title) => /^\s*\[([^\]]{1,40})\]/.exec(title ?? '')?.[1].trim().toLowerCase() ?? null

/** Which repository a project tag or a name in a note means. Only repositories some item links a pull
 *  request of are known. `projects` is the owner's { name: [other spellings] }. */
export function repoBook(items, projects = {}) {
  const tagged = new Map()
  const repos = new Set()
  for (const it of items) {
    for (const l of it.links) {
      const m = l.kind === 'pr' && PR_LINK.exec(l.ref)
      if (!m) continue
      const repo = m[1].toLowerCase()
      repos.add(repo)
      const tag = tagOf(it.title)
      if (tag) (tagged.get(tag) ?? tagged.set(tag, new Set()).get(tag)).add(repo)
    }
  }
  const names = new Map()
  const add = (name, repo) => (names.get(name) ?? names.set(name, new Set()).get(name)).add(repo)
  for (const repo of repos) add(repo.split('/')[1], repo)
  for (const [tag, set] of tagged) if (single(set)) add(tag, single(set))
  for (const [name, others] of Object.entries(projects)) {
    const all = [name, ...others].map((n) => n.toLowerCase())
    const found = new Set(all.flatMap((n) => [...(names.get(n) ?? [])]))
    if (single(found)) for (const n of all) add(n, single(found))
  }
  return { repos, names }
}

/** The repository a number or version with no name belongs to: the item's own pull requests', else its
 *  project's. Null when there is more than one or none. */
export function repoOf(item, book) {
  const linked = new Set(item.links.filter((l) => l.kind === 'pr' && PR_LINK.test(l.ref)).map((l) => PR_LINK.exec(l.ref)[1].toLowerCase()))
  return linked.size ? single(linked) : single(book.names.get(tagOf(item.title)))
}

const LIST = String.raw`#?\d+(?:\s*(?:,|and|&|\+)\s*#?\d+)*`
const numbers = (s) => [...s.matchAll(/\d+/g)].map((m) => Number(m[0]))
/** Things a script cannot see happen. With one in a note, the item may still be waiting for it. */
const UNSEEN = /\b(deploy(s|ed|ing|ment)?|roll(ed)? ?out|usage reset|limit resets?)\b/i

/** What a note names: { kind: 'pr', repo, number } | { kind: 'item', number } |
 *  { kind: 'release', repo, version } | { kind: 'unknown' }. */
export function noteRefs(note, item, book) {
  const out = []
  const own = repoOf(item, book)
  const unknown = () => out.push({ kind: 'unknown' })
  const pr = (repo, number) => (repo ? out.push({ kind: 'pr', repo: repo.toLowerCase(), number }) : unknown())
  let text = String(note ?? '')
  const take = (re, use) => {
    text = text.replace(re, (...m) => {
      use(...m)
      return ' ; '
    })
  }
  take(/https?:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)\S*/gi, (_, repo, n) => pr(repo, Number(n)))
  take(/https?:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/releases\/tag\/v?(\d+(?:\.\d+){1,3})\b\S*/gi, (_, repo, version) => out.push({ kind: 'release', repo: repo.toLowerCase(), version }))
  take(/https?:\/\/\S+/gi, unknown)
  take(/\b([\w.-]+\/[\w.-]+)#(\d+)\b/g, (_, repo, n) => pr(repo, Number(n)))
  take(new RegExp(String.raw`\b(?:PRs?|pull requests?)\s*(${LIST})`, 'gi'), (_, list) => numbers(list).forEach((n) => pr(own, n)))
  take(new RegExp(String.raw`(?:\bitems?\s*:?\s*)(${LIST})`, 'gi'), (_, list) => numbers(list).forEach((n) => out.push({ kind: 'item', number: n })))
  // A bare #12 is a pull request only when the item links one with that number.
  take(/#(\d+)\b/g, (_, n) => {
    const hit = item.links.find((l) => l.kind === 'pr' && PR_LINK.exec(l.ref)?.[2] === n)
    if (hit) pr(PR_LINK.exec(hit.ref)[1], Number(n))
    else unknown()
  })

  const known = [...book.names.keys()].sort((a, b) => b.length - a.length).map(esc).join('|')
  const named = known ? new RegExp(String.raw`(?<![\w-])(${known})\s+(?:(?:version|release)\s+)?$`, 'i') : null
  let accepted = null // where the last accepted version ended, and its repository
  let versions = 0
  for (const m of text.matchAll(/(?<![\w.-])(v?)(\d+\.\d+(?:\.\d+)?)(?![\w-]|\.\d)/gi)) {
    const before = text.slice(0, m.index)
    const name = named?.exec(before)?.[1].toLowerCase()
    const listed = accepted && /^\s*(,|and|&|\+)\s*$/i.test(text.slice(accepted.end, m.index))
    const worded = m[1] || /\b(releases?|version|tag)\s+$/i.test(before) || /^\s+(release|to be (released|published)|(is )?(released|published|out))\b/i.test(text.slice(m.index + m[0].length))
    if (!name && !listed && !worded) continue
    const repo = name ? single(book.names.get(name)) : listed ? accepted.repo : own
    accepted = { end: m.index + m[0].length, repo }
    versions += 1
    if (repo) out.push({ kind: 'release', repo, version: m[2] })
    else unknown()
  }
  if (!versions && !out.some((r) => r.kind === 'release') && /\b(releas(e|ed|es|ing)|publish(ed|ing)?)\b/i.test(text)) unknown()
  if (out.length && UNSEEN.test(text)) unknown()
  return out
}

/** An item's named things, or for a Waiting note that speaks of a review without a number, its links. */
export function waitRefs(item, book) {
  const refs = noteRefs(item.note, item, book).filter((r) => !(r.kind === 'item' && r.number === item.number))
  if (refs.length || item.status !== 'waiting' || !/\b(review|merg(e|ed|ing)|PR|pull request|CI|checks)\b/i.test(item.note ?? '') || UNSEEN.test(item.note ?? '')) return refs
  return item.links.flatMap((l) => {
    const m = l.kind === 'pr' && PR_LINK.exec(l.ref)
    return m ? [{ kind: 'pr', repo: m[1].toLowerCase(), number: Number(m[2]) }] : []
  })
}

const parts = (v) => v.split('.').map(Number)
const compare = (a, b) => {
  for (let i = 0; i < Math.max(a.length, b.length); i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) - (b[i] ?? 0)
  return 0
}
/** The published version that is `version` or later, or null. tags: published release tags. */
export function releasedAs(tags, repo, version) {
  const name = esc(repo.split('/')[1])
  const re = new RegExp(String.raw`^(?:${name}[-@_])?v?(\d+(?:\.\d+){1,3})$`, 'i')
  const want = parts(version)
  const published = tags.flatMap((t) => re.exec(t)?.[1] ?? [])
  return published.find((v) => compare(parts(v), want) === 0) ?? published.filter((v) => compare(parts(v), want) > 0).sort((a, b) => compare(parts(a), parts(b)))[0] ?? null
}

/** A one-time wake-up that has run or is past its time will not wake anyone again. */
export function liveWake(a, now) {
  if (!a || a.enabled === false) return false
  if (!a.once) return true
  return !a.lastRunAt && !(Number.isFinite(a.once.by) && a.once.by < now - HOUR_MS)
}

/** What was seen for one item: [{ key, text }]. facts: { closed: number -> boolean, prState:
 *  'repo#n' -> 'MERGED'|'CLOSED'|'OPEN'|undefined, releases: repo -> tags|undefined,
 *  automations: id -> automation, or null when they could not be listed }. */
export function seenFor(item, book, facts, now) {
  const out = []
  const refs = waitRefs(item, book)
  const done = refs.map((r) => {
    if (r.kind === 'item') return facts.closed(r.number) ? { key: `item:${r.number}`, text: `item #${r.number} is closed` } : null
    if (r.kind === 'pr') {
      const state = facts.prState(`${r.repo}#${r.number}`)
      return state === 'MERGED' || state === 'CLOSED' ? { key: `pr:${r.repo}#${r.number}`, text: `PR ${r.repo}#${r.number} is ${state === 'MERGED' ? 'merged' : 'closed without merging'}` } : null
    }
    if (r.kind === 'release') {
      const tag = releasedAs(facts.releases(r.repo) ?? [], r.repo, r.version)
      return tag ? { key: `release:${r.repo}@${r.version}`, text: tag === r.version ? `${r.repo} ${r.version} is published` : `${r.repo} ${tag}, later than ${r.version}, is published` } : null
    }
    return null
  })
  // Everything it names has to be finished: one still open means it is still waiting.
  if (done.length && done.every(Boolean)) out.push(...new Map(done.map((d) => [d.key, d])).values())
  const wakes = item.links.filter((l) => l.kind === 'automation').map((l) => l.ref)
  if (item.status === 'waiting' && facts.automations && wakes.length && wakes.every((id) => !liveWake(facts.automations.get(id), now))) {
    out.push({ key: `wake:${[...wakes].sort().join(',')}`, text: 'its wake-up no longer exists or has already run, so nothing will wake it' })
  }
  return out
}

const COMMON = new Set('the and for with from that this into onto when then than its our your new add fix make get set use one two all not item items bot work'.split(' '))
const words = (title) => new Set((title.replace(/^\s*\[[^\]]*\]/, '').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => w.length > 2 && !COMMON.has(w)))
const names = (a, b) => new RegExp(String.raw`\bitems?\s*[:#]?\s*#?${b.number}(?!\d)`, 'i').test([a.title, a.description, a.doneMeans, a.note].join('\n'))
const shared = (a, b) => a.links.some((l) => (l.kind === 'pr' || l.kind === 'url') && b.links.some((m) => m.kind === l.kind && m.ref.toLowerCase() === l.ref.toLowerCase()))

/** Open items that are linked (one names the other, or they share a pull request or page) and whose
 *  titles are mostly the same words. */
export function samePairs(items) {
  const open = items.filter((i) => !CLOSED.has(i.status))
  const out = []
  for (let i = 0; i < open.length; i++) {
    const a = open[i]
    const wa = words(a.title)
    for (const b of open.slice(i + 1)) {
      if (tagOf(a.title) && tagOf(b.title) && tagOf(a.title) !== tagOf(b.title)) continue
      const wb = words(b.title)
      const both = [...wa].filter((w) => wb.has(w)).length
      if (both < 2 || both / Math.min(wa.size, wb.size) < 0.6) continue
      if (shared(a, b) || names(a, b) || names(b, a)) out.push([a, b])
    }
  }
  return out
}

/** Every item to ask about: [{ item, seen: [{ key, text }] }]. `askable` says whether an item's bot may
 *  be asked about it now. */
export function findings(items, book, facts, now, askable = () => true) {
  const found = new Map()
  const may = (i) => CHECKED.has(i.status) && !(i.snoozedUntil > now) && !i.workerRunning && askable(i)
  const add = (item, ...seen) => {
    if (!seen.length) return
    const had = found.get(item.uid) ?? found.set(item.uid, { item, seen: [] }).get(item.uid)
    had.seen.push(...seen)
  }
  for (const item of items.filter(may)) add(item, ...seenFor(item, book, facts, now))
  for (const pair of samePairs(items)) {
    let ask = pair.filter(may)
    // Where one is being worked on and the other is not, the other is the likely second item.
    if (ask.length === 2 && ask.filter((i) => i.status === 'working').length === 1) ask = ask.filter((i) => i.status !== 'working')
    // Two bots asked at once could each close its own and leave none, so only the newer item's bot is asked.
    if (ask.length === 2 && ask[0].botId !== ask[1].botId) ask = [ask[0].number > ask[1].number ? ask[0] : ask[1]]
    for (const item of ask) {
      const other = pair.find((i) => i !== item)
      add(item, { key: `same:${other.number}`, text: `it looks like the same work as ${other.botName} #${other.number}, and the two are linked. Handed-off work has one item, on the bot doing it: close yours only if the other one carries the work, and say where it carries on` })
    }
  }
  return [...found.values()]
}

/** The findings with something not asked about before, grouped by bot. asked: 'uid|key' -> time. */
export function toAsk(found, asked) {
  const out = new Map()
  for (const f of found) {
    if (f.seen.every((s) => asked[`${f.item.uid}|${s.key}`])) continue
    ;(out.get(f.item.botName) ?? out.set(f.item.botName, []).get(f.item.botName)).push(f)
  }
  return out
}

export const SUBJECT = 'Check your items'
export const message = (rows) =>
  [
    'Boatyard’s daily item check found items of yours that look out of date. For each one, check it and close or update your own item now. Leave it if it is truly still open. Do not reply, open an item for this or ask your owner about it.',
    '',
    ...[...rows].sort((a, b) => a.item.number - b.item.number).map((f) => `- #${f.item.number}: ${[...new Set(f.seen.map((s) => s.text))].join('; ')}.`)
  ].join('\n')

/** The one line for the daily report. closed: [{ bot, number }]. */
export function reportLine(closed, askedBots, askedItems, problems = []) {
  const n = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`
  const said = [closed.length ? `Closed since the last check: ${closed.map((c) => `[${c.bot} #${c.number}](item:${c.number})`).join(', ')}.` : 'Nothing was closed since the last check.']
  said.push(askedItems ? `Asked ${n(askedBots, 'bot')} about ${n(askedItems, 'item')}.` : 'Nothing new to ask about.')
  if (problems.length) said.push(`Not checked: ${problems.join(', ')}.`)
  return `**Item check:** ${said.join(' ')}`
}
