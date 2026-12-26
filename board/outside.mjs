// The outside-influence check, the pure half: what counts as outside, how facts about one thing add up to
// one row, which rows are new, and the exact change that would switch one off. No files, no CLI.
// It says what might interfere, never that it did.
import { join } from 'node:path'

export const PROVIDERS = { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity' }
export const KINDS = { skill: 'Skill', plugin: 'Plugin', rules: 'Rule file', connector: 'Connector', hook: 'Hook' }

/** Skills that come with Claude Code. A name that is in no folder and not here is listed, not assumed. */
export const CLAUDE_BUILTINS = new Set(
  'batch claude-api claude-approvals claude-in-chrome code-review dataviz debug doctor eval-builder fewer-permission-prompts init keybindings-help loop plugin-authoring run schedule security-review simplify update-config'.split(' ')
)
/** What Orca itself gives every agent, and needs in order to work. */
export const isOrcaPart = (name) => name === 'orchestration' || name.startsWith('orca-')

const WHY = {
  skill: 'It is listed in the chat, so a bot might load it on top of, or instead of, Boatyard’s skills and rules.',
  plugin: 'It adds skills and tools that Boatyard did not choose, which might change how a bot works.',
  rules: 'These are instructions read at the start of a chat. They might contradict the house rules or a bot’s own.',
  connector: 'It gives a bot tools that reach an account or a program, which a bot might use.',
  hook: 'It runs a command during a turn, and might change or block what an agent does.'
}
export const why = (f) => (f.shipped ? `It has the same name as a skill Boatyard ships, so a bot might load the wrong one. ${WHY[f.kind]}` : WHY[f.kind])

export const itemId = (f) => `${f.provider}:${f.kind}:${f.name}`

/** Facts -> rows. A fact: { provider, kind, name, source, bot, chatAt?, ref?, managed? }. `bot` null means
 *  it sits on this computer for every session of that provider, so bots of that agent and workers get it.
 *  `off(bot, row)` says a bot's own folder already switches it off. */
export function rows(facts, bots, { off = () => false, changes = [] } = {}) {
  const byId = new Map()
  const rowOf = (id, f) => {
    let row = byId.get(id)
    if (!row) byId.set(id, (row = { id, provider: f.provider, kind: f.kind, name: f.name, why: f.why ?? why(f), sources: [], machine: false, seen: new Map(), ref: {}, managed: false, workers: false }))
    return row
  }
  const merge = (row, sources, ref = {}) => {
    for (const s of sources) if (s && !row.sources.includes(s)) row.sources.push(s)
    for (const [k, v] of Object.entries(ref)) row.ref[k] = [...new Set([...(row.ref[k] ?? []), ...[v].flat()])]
  }
  for (const f of facts) {
    const row = rowOf(itemId(f), f)
    merge(row, [f.source], f.ref)
    if (f.managed) row.managed = true
    if (f.shipped) row.why = why(f)
    // A connector or account skill is tied to the sign-in, so workers get it too.
    if (f.bot === null || f.account) row.workers = true
    if (f.bot === null) row.machine = true
    else row.seen.set(f.bot, Math.max(row.seen.get(f.bot) ?? 0, f.chatAt ?? 0))
  }
  // Some things are known only from chats, and a switch that works takes them out of every chat. The
  // change remembers what it switched off, so the row and who still gets it stay. A move turns a thing
  // off for everyone, so it leaves no row.
  for (const c of changes) {
    if (!c.item || c.ops.some((o) => o.op === 'move')) continue
    const row = rowOf(c.id, { ...c.item, name: c.name })
    merge(row, c.item.sources, c.item.ref)
    if (c.item.workers) row.workers = true
  }
  return [...byId.values()]
    .map(({ machine, seen, ...row }) => {
      const names = new Set(seen.keys())
      if (machine) for (const b of bots) if (b.provider === row.provider) names.add(b.name)
      // A bot it was switched off for stays on the row, also when its newer chats no longer show it.
      for (const c of changes) if (c.id === row.id) for (const name of c.bots) if (bots.some((b) => b.name === name && off(b, row))) names.add(name)
      const offIn = []
      const reaches = []
      const stillLoaded = []
      for (const name of [...names].sort((a, b) => a.localeCompare(b))) {
        const bot = bots.find((b) => b.name === name)
        if (!bot || !off(bot, row)) {
          reaches.push(name)
          continue
        }
        const changed = changes.filter((c) => c.id === row.id && c.bots.includes(name)).at(-1)
        // Switched off, yet a chat started after that still loaded it: the switch did not work.
        if (changed && (seen.get(name) ?? 0) > changed.at) (stillLoaded.push(name), reaches.push(name))
        else offIn.push(name)
      }
      return { ...row, reaches, offIn, stillLoaded }
    })
    .sort((a, b) => a.provider.localeCompare(b.provider) || a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name))
}

/** The rows never alerted about and not kept, that still reach someone. */
export const fresh = (list, { alerted = [], kept = {} }) => list.filter((r) => !alerted.includes(r.id) && !Object.hasOwn(kept, r.id) && (r.reaches.length || r.workers))

export const alertNotice = (added) =>
  added.length
    ? {
        title: `${added.length} outside ${added.length === 1 ? 'item' : 'items'} might affect your bots`,
        body: `${added.slice(0, 3).map((r) => r.name).join(', ')}${added.length > 3 ? ` and ${added.length - 3} more` : ''}. Open Boatyard, Bots, Outside.`
      }
    : null

// ---- the change that switches one off ----
const manual = (text) => ({ manual: text })
const tomlKey = (s) => (/^[A-Za-z0-9_-]+$/.test(s) ? s : JSON.stringify(s))
const slash = (p) => p.replaceAll('\\', '/')

/** Where one bot's own folder can switch a row off: the operations, or why it cannot. `bot`: { name,
 *  dir, codexTrusted }. */
export function botOps(row, bot) {
  const claude = join(bot.dir, '.claude', 'settings.local.json')
  if (row.provider === 'claude') {
    if (row.kind === 'skill') return { ops: [{ op: 'json-set', file: claude, path: ['skillOverrides', row.name], value: 'off' }] }
    if (row.kind === 'plugin') return row.ref.plugin ? { ops: row.ref.plugin.map((id) => ({ op: 'json-set', file: claude, path: ['enabledPlugins', id], value: false })) } : manual('It is not in your plugin folders, so it may be gone already. A new chat will show. If it stays, turn it off with /plugin in Claude Code.')
    if (row.kind === 'rules') return { ops: row.ref.path.map((p) => ({ op: 'json-add', file: claude, path: ['claudeMdExcludes'], value: slash(p) })) }
    if (row.kind === 'connector') return { ops: [{ op: 'json-add', file: claude, path: ['deniedMcpServers'], value: { serverName: row.name } }] }
  }
  if (row.provider === 'codex' && (row.kind === 'plugin' || row.kind === 'connector')) {
    const ids = row.kind === 'plugin' ? row.ref.plugin : [row.name]
    if (!ids) return manual('Boatyard did not find the plugin’s full name, so turn it off in Codex.')
    if (!bot.codexTrusted) return manual(`Codex ignores settings in ${bot.name}’s folder until you trust that folder in Codex.`)
    const file = join(bot.dir, '.codex', 'config.toml')
    const table = row.kind === 'plugin' ? 'plugins' : 'mcp_servers'
    return { ops: ids.map((id) => ({ op: 'toml-block', file, table: `${table}.${tomlKey(id)}`, line: 'enabled = false' })) }
  }
  if (row.provider === 'antigravity' && (row.kind === 'skill' || row.kind === 'plugin') && row.ref.folder) {
    const file = join(bot.dir, '.agents', `${row.kind}s.json`)
    return { ops: row.ref.folder.map((n) => ({ op: 'json-add', file, path: ['exclude'], value: n })) }
  }
  return null
}

/** What would be done about one row: { ops, bots, lines } or { manual }. `bots`: the ones it reaches. */
export function planFix(row, bots) {
  if (row.managed) return manual('Your organisation’s policy sets this. It cannot be switched off here.')
  if (row.kind === 'hook') return manual(`Boatyard does not edit hooks. To remove it, delete it from ${row.sources.join(' and ')}.`)
  const targets = bots.filter((b) => row.reaches.includes(b.name))
  const per = targets.map((b) => [b, botOps(row, b)])
  if (per.some(([, p]) => p)) {
    const can = per.filter(([, p]) => p?.ops)
    if (!can.length) return per.find(([, p]) => p?.manual)[1]
    const ops = can.flatMap(([, p]) => p.ops)
    const lines = [`Switch off ${row.name} for ${can.map(([b]) => b.name).join(', ')}.`]
    for (const o of ops) lines.push(describe(o))
    for (const [b, p] of per) if (p?.manual) lines.push(`Not ${b.name}: ${p.manual}`)
    lines.push('Only the bot’s own folder changes. Your own sessions and workers keep it. New chats pick the change up; open chats do not. You can undo it here.')
    if (row.kind === 'rules') lines.push('The bot no longer reads anything in that file. Copy any rule it still needs into the house rules first.')
    if (row.provider === 'antigravity') lines.push('Antigravity’s own guide does not promise this switch works. Check again after the next chat.')
    return { ops, bots: can.map(([b]) => b.name), lines, global: false }
  }
  // No per-bot switch: Codex rules and personal skill folders, Antigravity rules.
  const movable = (row.provider === 'codex' && (row.kind === 'skill' || row.kind === 'rules')) || (row.provider === 'antigravity' && row.kind === 'rules')
  if (movable && row.ref.move) {
    const ops = row.ref.move.map((from) => ({ op: 'move', from, to: `${from}.boatyard-off` }))
    // A skill folder is still found under any name inside the skills folder, so it moves beside it.
    if (row.kind === 'skill') for (const o of ops) o.to = o.from.replace(/([\\/])skills([\\/])([^\\/]+)$/, '$1skills-off$2$3')
    return {
      ops,
      bots: [],
      global: true,
      lines: [
        `${PROVIDERS[row.provider]} has no per-bot switch for this. Turning it off also takes it away from your own ${PROVIDERS[row.provider]} sessions and from workers.`,
        ...ops.map(describe),
        ...(row.ref.move.some((p) => /[\\/]\.agents[\\/]/.test(p)) ? ['Other tools that use this folder in ~/.agents/skills, directly or through a link, lose it too.'] : []),
        'Nothing is deleted. You can undo it here.'
      ]
    }
  }
  if (!targets.length) return manual('It reaches no bot now. Workers are checked, not cleaned.')
  return manual(`Boatyard has no tested switch for this. Change it in ${PROVIDERS[row.provider]} or where it comes from.`)
}

export function describe(o) {
  if (o.op === 'json-set') return `In ${o.file}: set ${o.path.join(' › ')} to ${JSON.stringify(o.value)}.`
  if (o.op === 'json-add') return `In ${o.file}: add ${JSON.stringify(o.value)} to ${o.path.join(' › ')}.`
  if (o.op === 'toml-block') return `In ${o.file}: add [${o.table}] with ${o.line}.`
  return `Move ${o.from} to ${o.to}.`
}
