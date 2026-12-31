// Where you were in the sidebar panel, as saved in the plugin's storage, so it opens there again.
// Names, ids, positions and view choices, plus the search words. No item text, and nothing typed
// into a form.
// Pure: whatever was stored or sent becomes a clean place, or null.

export const PLACE_KEY = 'place'
const VERSION = 2 // 1 could hold item text and output keys; such a place is dropped
const VIEWS = ['board', 'status', 'usage', 'bots', 'archive']
const SUBS = ['overview', 'create', 'templates', 'defaults', 'setups', 'outside']
const GROUPS = ['bot', 'project', 'provider']
const LIST = 100
const CHARS = 200

const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {})
const str = (v) => (typeof v === 'string' && v.length <= CHARS ? v : null)
const strs = (v) => (Array.isArray(v) ? v.map(str).filter((s) => s !== null).slice(0, LIST) : [])
const num = (v) => (Number.isFinite(v) && v > 0 ? Math.round(v) : 0)
const oneOf = (list, v) => (list.includes(v) ? v : list[0])
// A scroll position, and for the item page the entries that were on screen.
const at = (v) => ({
  y: num(obj(v).y),
  anchors: (Array.isArray(obj(v).anchors) ? obj(v).anchors : [])
    .slice(0, 3)
    .flatMap((a) => (str(a?.id) && Number.isFinite(a.top) ? [{ id: a.id, top: Math.round(a.top) }] : []))
})

export function cleanPlace(raw) {
  const p = obj(raw)
  if (p.v !== VERSION) return null
  const filter = obj(p.filter)
  const bot = obj(p.bot)
  const bots = obj(p.bots)
  const status = obj(p.status)
  return {
    v: VERSION,
    view: oneOf(VIEWS, p.view),
    // The open item first, then the ones Back returns to.
    items: (Array.isArray(p.items) ? p.items : []).slice(0, 5).flatMap((i) => (str(i?.id) ? [{ id: i.id, from: num(i.from) }] : [])),
    bot: str(bot.name) ? { name: bot.name, tab: oneOf(['work', 'stats', 'setup'], bot.tab), filter: str(bot.filter) ?? 'open', more: num(bot.more) } : null,
    filter: { bots: strs(filter.bots), projects: strs(filter.projects), query: str(filter.query) ?? '' },
    done: { extra: num(obj(p.done).extra), shut: obj(p.done).shut === true },
    archive: num(p.archive),
    // Only an order you flipped to is kept, so a new default still reaches everyone else.
    newest: typeof p.newest === 'boolean' ? p.newest : null,
    folds: strs(p.folds),
    more: strs(p.more),
    bots: { sub: oneOf(SUBS, bots.sub), mode: bots.mode === 'custom' ? 'custom' : 'template', shipwright: bots.shipwright === true, work: strs(bots.work) },
    status: { group: oneOf(GROUPS, status.group), finished: status.finished === true, more: strs(status.more) },
    scroll: at(p.scroll)
  }
}
