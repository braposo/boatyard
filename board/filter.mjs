// The board's bot and project filter and its search, pure. A selection is two sets and the search
// words; an empty set filters nothing. Within one set any match counts, and an item must match both
// sets and every word.
import { providerName } from './names.js'

/** The choice that stands for items Orca ties to no project. */
export const NO_PROJECT = ''

export const createSelection = () => ({ bots: new Set(), projects: new Set(), query: '' })
const words = (sel) => (sel.query ?? '').toLowerCase().split(/\s+/).filter(Boolean)
export const isActive = (sel) => sel.bots.size > 0 || sel.projects.size > 0 || words(sel).length > 0
export const clearSelection = (sel) => {
  sel.bots.clear()
  sel.projects.clear()
  sel.query = ''
}

const projectKeys = (item) => (item.projects?.length ? item.projects : [NO_PROJECT])
const byBot = (item, sel) => sel.bots.size === 0 || sel.bots.has(item.bot)
const byProject = (item, sel) => sel.projects.size === 0 || projectKeys(item).some((id) => sel.projects.has(id))

/** Title, number, bot, project and provider, as the card words them. */
function bySearch(item, sel) {
  const wanted = words(sel)
  if (!wanted.length) return true
  const said = [item.title, item.name, `#${item.number}`, item.bot, ...(item.pills ?? []), ...(item.providers ?? []).flatMap((p) => [p, providerName(p)])].join('\n').toLowerCase()
  return wanted.every((w) => said.includes(w))
}

/** The selection that applies to this board read. A bot or project that is gone is forgotten, so it
 *  cannot hide everything with no toggle to turn it off. While projects cannot be read the project
 *  choice is kept but not applied: it could only hide items by guessing. */
export function applicable(sel, data) {
  for (const b of [...sel.bots]) if (!(data.botNames ?? []).includes(b)) sel.bots.delete(b)
  if (data.projectsKnown !== true) return { bots: sel.bots, projects: new Set(), query: sel.query }
  const listed = new Set((data.projects ?? []).map((p) => p.id))
  for (const id of [...sel.projects]) if (id !== NO_PROJECT && !listed.has(id)) sel.projects.delete(id)
  return sel
}

export const matches = (item, sel) => byBot(item, sel) && byProject(item, sel) && bySearch(item, sel)

/** What the Board draws, and which finished rows the Archive may list. A hidden bot's items stay off,
 *  except a Needs you item: that is a question waiting on the owner, and the board still shows it.
 *  The bot list keeps every other bot, including one with nothing open, and a hidden bot only when
 *  one of their items is showing. The Archive filter does not use this list. It uses `forArchive`. */
export function forBoard(data) {
  const hidden = new Set(Array.isArray(data?.hiddenBots) ? data.hiddenBots : [])
  // A missing list is a broken read, same as calling filter on it. An empty list is a real empty board.
  const items = data.items.filter((i) => !hidden.has(i.bot) || i.status === 'needs_you')
  const finished = data.finished.filter((i) => !hidden.has(i.bot))
  const visible = new Set([...items, ...finished].map((i) => i.bot))
  const botNames = (data?.botNames ?? []).filter((name) => !hidden.has(name) || visible.has(name))
  const used = new Set([...items, ...finished].flatMap((i) => i.projects ?? []))
  const projects = (data?.projects ?? []).filter((p) => used.has(p.id))
  return { items, finished, botNames, bots: botNames.length, projects }
}

/** Bots and projects for the Archive filter. The Board's lists, without a hidden bot and without a
 *  project only a hidden bot uses. A public bot or project with nothing archived stays, at count 0.
 *  A Needs you item does not put its bot on this list. */
export function forArchive(board, data) {
  const hidden = new Set(Array.isArray(data?.hiddenBots) ? data.hiddenBots : [])
  const botNames = (board?.botNames ?? []).filter((name) => !hidden.has(name))
  const kept = new Set(botNames)
  const used = new Set([...(board?.items ?? []), ...(board?.finished ?? [])].filter((i) => kept.has(i.bot)).flatMap((i) => i.projects ?? []))
  const projects = (board?.projects ?? []).filter((p) => used.has(p.id))
  return { botNames, projects }
}

/** The toggles for the items of one view. Each count is what that toggle holds under the other set. */
export function choices(all_, data, sel) {
  const items = all_.filter((i) => bySearch(i, sel))
  const bots = (data.botNames ?? []).map((name) => ({ key: name, label: name, count: items.filter((i) => i.bot === name && byProject(i, sel)).length }))
  if (data.projectsKnown !== true) return { bots, projects: [] }
  const count = (id) => items.filter((i) => byBot(i, sel) && projectKeys(i).includes(id)).length
  const projects = (data.projects ?? []).map((p) => ({ key: p.id, label: p.name, count: count(p.id) }))
  const all = [...(data.items ?? []), ...(data.finished ?? [])]
  if (projects.length && (sel.projects.has(NO_PROJECT) || all.some((i) => !i.projects?.length))) projects.push({ key: NO_PROJECT, label: 'No known project', count: count(NO_PROJECT) })
  return { bots, projects }
}
