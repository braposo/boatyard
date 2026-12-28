// The board's bot and project filter, pure. A selection is two sets; an empty set filters nothing.
// Within one set any match counts, and an item must match both sets.

/** The choice that stands for items Orca ties to no project. */
export const NO_PROJECT = ''

export const createSelection = () => ({ bots: new Set(), projects: new Set() })
export const isActive = (sel) => sel.bots.size > 0 || sel.projects.size > 0
export const clearSelection = (sel) => {
  sel.bots.clear()
  sel.projects.clear()
}

const projectKeys = (item) => (item.projects?.length ? item.projects : [NO_PROJECT])
const byBot = (item, sel) => sel.bots.size === 0 || sel.bots.has(item.bot)
const byProject = (item, sel) => sel.projects.size === 0 || projectKeys(item).some((id) => sel.projects.has(id))

/** The selection that applies to this board read. A bot or project that is gone is forgotten, so it
 *  cannot hide everything with no toggle to turn it off. While projects cannot be read the project
 *  choice is kept but not applied: it could only hide items by guessing. */
export function applicable(sel, data) {
  for (const b of [...sel.bots]) if (!(data.botNames ?? []).includes(b)) sel.bots.delete(b)
  if (data.projectsKnown !== true) return { bots: sel.bots, projects: new Set() }
  const listed = new Set((data.projects ?? []).map((p) => p.id))
  for (const id of [...sel.projects]) if (id !== NO_PROJECT && !listed.has(id)) sel.projects.delete(id)
  return sel
}

export const matches = (item, sel) => byBot(item, sel) && byProject(item, sel)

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

/** Bots and projects for the Archive filter. `rows` are the finished rows that view can show.
 *  A Needs you item is not one of them, so it cannot put a hidden bot, or a project only they use, here. */
export function forArchive(rows, data) {
  const list = Array.isArray(rows) ? rows : []
  const present = new Set(list.map((i) => i.bot))
  const botNames = (data?.botNames ?? []).filter((name) => present.has(name))
  const used = new Set(list.flatMap((i) => i.projects ?? []))
  const projects = (data?.projects ?? []).filter((p) => used.has(p.id))
  return { botNames, projects }
}

/** The toggles for the items of one view. Each count is what that toggle holds under the other set. */
export function choices(items, data, sel) {
  const bots = (data.botNames ?? []).map((name) => ({ key: name, label: name, count: items.filter((i) => i.bot === name && byProject(i, sel)).length }))
  if (data.projectsKnown !== true) return { bots, projects: [] }
  const count = (id) => items.filter((i) => byBot(i, sel) && projectKeys(i).includes(id)).length
  const projects = (data.projects ?? []).map((p) => ({ key: p.id, label: p.name, count: count(p.id) }))
  const all = [...(data.items ?? []), ...(data.finished ?? [])]
  if (projects.length && (sel.projects.has(NO_PROJECT) || all.some((i) => !i.projects?.length))) projects.push({ key: NO_PROJECT, label: 'No known project', count: count(NO_PROJECT) })
  return { bots, projects }
}
