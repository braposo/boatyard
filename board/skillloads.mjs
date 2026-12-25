// The Janitor's skill counts, the pure half: which lines of a Claude log load a skill, and what a
// period adds up to. A load is a call of the Skill tool, a read of an installed SKILL.md with Read or a
// shell command, or a skill Claude Code put in the chat itself, as a slash command does. Only the
// skill's name, an id and the time are taken from a line.
import { DAY_MS } from './collect.mjs'

export const LOOKBACK_DAYS = 28
/** Less history or a younger skill than this says nothing about use. */
export const MIN_DAYS = 14
export const OFTEN = 5
const MAX_TOP = 8
const MAX_UNUSED = 12

const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}(:[A-Za-z0-9][A-Za-z0-9._-]{0,63})?$/
/** An installed skill: in a bot's, the user's, a project's or a plugin's skills folder. A repository's
 *  own copy of a skill's source is none of these. */
const INSTALLED = /(?:\/\.orca\/bots\/[^/]+|\/\.claude(?:\/plugins\/.+)?|\/\.agents|\/\.codex|\/\.orca\/boatyard\/live|\/claude-profiles\/[^/]+\/home(?:\/plugins\/.+)?)\/skills\/([^/]+)\/skill\.md$/i
const SKILL_PATH = /[^\s"'`|;&<>()]*skills[\\/]+[A-Za-z0-9._-]+[\\/]+SKILL\.md/gi
const READS = /^\s*(?:cat|bat|head|tail|less|more|nl|type|gc|get-content|sed(?!\s+-i))\b/i

/** A path as written, made absolute enough to judge: from the working folder unless it says where. */
function installedName(path, cwd) {
  let p = path.replace(/\\/g, '/')
  if (!/^([a-z]:|\/|~|\$)/i.test(p)) p = `${String(cwd).replace(/\\/g, '/').replace(/\/+$/, '')}/${p.replace(/^\.\//, '')}`
  return INSTALLED.exec(p.replace(/\/{2,}/g, '/'))?.[1] ?? null
}

function fromTool(name, input, cwd) {
  if (name === 'Skill') return [input?.skill]
  if (name === 'Read') return [installedName(String(input?.file_path ?? ''), cwd)]
  if (name !== 'Bash' && name !== 'PowerShell') return []
  return String(input?.command ?? '')
    .split(/[\n;|&]+/)
    .filter((part) => READS.test(part))
    .flatMap((part) => (part.match(SKILL_PATH) ?? []).map((path) => installedName(path, cwd)))
}

/** The loads on one log line: [{ id, at, cwd, skill }]. */
export function loadsIn(line) {
  if (!line.includes('"Skill"') && !/SKILL\.md/i.test(line) && !line.includes('Base directory for this skill:')) return []
  let e
  try {
    e = JSON.parse(line)
  } catch {
    return [] // the last line of a log still being written
  }
  const at = Date.parse(e?.timestamp)
  const content = e?.message?.content
  if (!Number.isFinite(at)) return []
  const cwd = typeof e.cwd === 'string' ? e.cwd : ''
  const out = []
  const add = (id, skill) => typeof skill === 'string' && NAME.test(skill) && out.push({ id, at, cwd, skill })
  if (e.type === 'assistant' && Array.isArray(content)) {
    for (const b of content) if (b?.type === 'tool_use') fromTool(b.name, b.input, cwd).forEach((skill, i) => add(`${b.id} ${i}`, skill))
  }
  // A skill Claude Code loaded itself. One the Skill tool asked for is already counted above.
  if (e.type === 'user' && e.isMeta && !e.sourceToolUseID) {
    const text = typeof content === 'string' ? content : content?.[0]?.text
    const dir = /^Base directory for this skill: ([^\n]+)/.exec(typeof text === 'string' ? text : '')
    if (dir) add(e.uuid, dir[1].trim().split(/[\\/]+/).filter(Boolean).at(-1))
  }
  return out
}

const byCount = (a, b) => b.loads - a.loads || a.skill.localeCompare(b.skill)

/** loads: [{ owner, chat, at, skill }] over the lookback. installed: owner -> [{ name, since }], only
 *  skills the bot is offered. unmeasured: owners that also worked with an agent whose loads are not
 *  recorded here. `nameOf` gives null for an owner not to be shown. */
export function summariseSkills({ loads, installed, active, unmeasured, oldest }, { since, until, botId }, nameOf) {
  const days = Math.min(LOOKBACK_DAYS, Math.floor((until - oldest) / DAY_MS))
  const shown = (owner) => (!botId || owner === botId) && nameOf(owner) !== null
  const counts = new Map()
  for (const l of loads) {
    if (l.at < since || l.at >= until || !shown(l.owner)) continue
    const mine = counts.get(l.owner) ?? counts.set(l.owner, new Map()).get(l.owner)
    const had = mine.get(l.skill) ?? mine.set(l.skill, { loads: 0, chats: new Set() }).get(l.skill)
    had.loads += 1
    had.chats.add(l.chat)
  }
  const rows = [...counts].map(([owner, mine]) => {
    const skills = [...mine].map(([skill, v]) => ({ skill, loads: v.loads, chats: v.chats.size })).sort(byCount)
    return { owner, skills }
  })
  const often = rows.flatMap((r) => r.skills.filter((s) => s.loads >= OFTEN).map((s) => ({ bot: nameOf(r.owner), ...s }))).sort(byCount)
  const unused = []
  if (days >= MIN_DAYS) {
    for (const [owner, skills] of installed) {
      // A bot with no Claude work in that time, or with work elsewhere too, would look as if it used nothing.
      if (!shown(owner) || !active.has(owner) || unmeasured.has(owner)) continue
      const used = new Set(loads.filter((l) => l.owner === owner && l.at >= until - days * DAY_MS && l.at < until).map((l) => l.skill.split(':').at(-1).toLowerCase()))
      const idle = skills.filter((s) => s.since <= until - MIN_DAYS * DAY_MS && !used.has(s.name.toLowerCase())).map((s) => s.name).sort()
      if (idle.length) unused.push({ bot: nameOf(owner), count: idle.length, skills: idle.slice(0, MAX_UNUSED) })
    }
  }
  return {
    bots: rows.map((r) => ({ bot: nameOf(r.owner), loads: r.skills.reduce((n, s) => n + s.loads, 0), top: r.skills.slice(0, MAX_TOP).map((s) => `${s.skill} ${s.loads}`) })).sort((a, b) => b.loads - a.loads || a.bot.localeCompare(b.bot)),
    often,
    unused: days >= MIN_DAYS ? unused.sort((a, b) => a.bot.localeCompare(b.bot)) : null,
    lookbackDays: days,
    unusedNotMeasured: [...unmeasured].filter((o) => shown(o) && installed.get(o)?.length).map(nameOf).sort()
  }
}

/** The lines of the collector's readable summary. */
export function skillLines(k) {
  if (!k) return ['Skill loads: not measured']
  const lines = [`Claude skill loads: ${k.bots.length ? k.bots.map((b) => `${b.bot} ${b.loads} (${b.top.join(', ')})`).join('; ') : 'none'}`]
  if (k.often.length) lines.push(`Loaded ${OFTEN} times or more, whether each was needed is your judgement: ${k.often.map((o) => `${o.bot} ${o.skill} ${o.loads} in ${o.chats} chat${o.chats === 1 ? '' : 's'}`).join('; ')}`)
  if (k.unused === null) lines.push(`Installed and not loaded: not measured (logs reach back ${k.lookbackDays} days, ${MIN_DAYS} are needed)`)
  else if (k.unused.length) lines.push(`Installed and not loaded in ${k.lookbackDays} days: ${k.unused.map((u) => `${u.bot}: ${u.skills.join(', ')}${u.count > u.skills.length ? ` and ${u.count - u.skills.length} more` : ''}`).join('; ')}`)
  if (k.unusedNotMeasured.length) lines.push(`Unused skills not judged, they also worked outside Claude: ${k.unusedNotMeasured.join(', ')}`)
  return lines
}
