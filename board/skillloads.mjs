// The Janitor's skill counts, the pure half: which lines of a Claude log or calls of an Antigravity
// chat load a skill, and what a period adds up to. A load is a call of the Skill tool, a read of an
// installed SKILL.md with a read tool or a shell command, or a skill Claude Code put in the chat
// itself, as a slash command does. Antigravity has no Skill tool: it reads the file, also after a slash
// command. Only the skill's name, its bot folder, an id and the time are kept. A shell read that cannot
// be seen for certain is not counted, and then nothing it may have read is called unused.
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
/** Where only Antigravity keeps skills, and the ones Orca gives it. */
const ANTIGRAVITY = /(?:\/\.gemini\/config(?:\/plugins\/.+)?|\/\.gemini\/antigravity-cli(?:\/builtin|\/plugins\/.+)|\/agy-sessions\/[^/]+(?:\/builtin)?|\/resources\/native-chat-visuals)\/skills\/([^/]+)\/skill\.md$/i
const SKILL_PATH = /[^\s"'`|;&<>()=]*skills[\\/]+[A-Za-z0-9._-]+[\\/]+SKILL\.md/gi
const READS = /^\s*(?:cat|bat|head|tail|less|more|nl|type|gc|get-content|sed(?!\s+-i))\b/i
/** Anything that can put a file's text in front of the model, wherever it sits in a command. */
const CAN_READ = /(?<![\w.-])(?:cat|bat|head|tail|less|more|nl|type|gc|get-content|sed|awk|xargs|select-string|python3?|node)(?![\w.-])/i
const MOVES = /^\s*(?:(?:do|then|else)\s+|\(\s*|\{\s*)*(?:cd|pushd|chdir|sl|set-location|push-location)(?![\w-])/i
const HOME = /^(?:~|\$HOME|\$\{HOME\}|\$env:USERPROFILE|\$env:HOME)(?=\/)/i

/** Whose bot folder a path is in, or null. */
const botOfPath = (path) => /\/\.orca\/bots\/([^/]+)\//i.exec(path)?.[1].toLowerCase() ?? null

/** A path as written, made absolute enough to judge: from the working folder unless it says where.
 *  null when it cannot be told: a variable or a wildcard, or a relative path after a change of folder. */
function installed(path, cwd, moved, also = null) {
  let p = path.replace(/\\/g, '/').replace(HOME, '~')
  if (/[$*?%{}]/.test(p)) return null
  if (!/^([a-z]:|\/|~)/i.test(p)) {
    if (moved) return null
    p = `${String(cwd).replace(/\\/g, '/').replace(/\/+$/, '')}/${p}`
  }
  const parts = []
  for (const part of p.split('/')) {
    if (part === '..') parts.pop()
    else if (part !== '.' && (part || !parts.length)) parts.push(part)
  }
  const full = parts.join('/')
  const skill = (INSTALLED.exec(full) ?? also?.exec(full))?.[1]
  return skill ? { skill, bot: botOfPath(full) } : null
}

/** What a shell command loads, and what it may have loaded without it showing: a skill's name, or '*'
 *  when not even the name can be told. */
function fromShell(command, cwd, also = null) {
  const found = []
  const maybe = new Set()
  const canRead = CAN_READ.test(command)
  let moved = false
  for (const part of command.split(/[\n;|&]+/)) {
    if (MOVES.test(part)) {
      moved = true
      if (canRead && /skills/i.test(part)) maybe.add('*')
    }
    const paths = part.match(SKILL_PATH) ?? []
    const seen = new Set()
    if (READS.test(part)) {
      for (const path of paths) {
        const hit = installed(path, cwd, moved, also)
        if (hit) (found.push(hit), seen.add(path))
      }
    }
    if (!canRead) continue
    // A SKILL.md or a skills folder not written out as one plain path: a loop, a variable, a wildcard.
    if ((part.match(/SKILL\.md/gi)?.length ?? 0) > paths.length || /skills[\\/]+[^\s"']*[$*?{%]/i.test(part)) maybe.add('*')
    const rest = [...seen].reduce((text, path) => text.replaceAll(path, ' '), part)
    for (const m of rest.matchAll(/skills[\\/]+([A-Za-z0-9._-]+)/gi)) maybe.add(m[1])
  }
  return { found, maybe }
}

/** The loads on one log line: [{ id, at, cwd, skill, bot }], `bot` being the folder of the bot whose
 *  skill file was read. An entry with `maybe` instead of `skill` is a read that could not be seen. */
export function loadsIn(line) {
  if (!/skill/i.test(line)) return []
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
  const add = (id, skill, bot = null) => typeof skill === 'string' && NAME.test(skill) && out.push({ id, at, cwd, skill, bot })
  if (e.type === 'assistant' && Array.isArray(content)) {
    for (const b of content) {
      if (b?.type !== 'tool_use') continue
      if (b.name === 'Skill') add(b.id, b.input?.skill)
      else if (b.name === 'Read') {
        const hit = installed(String(b.input?.file_path ?? ''), cwd, false)
        if (hit) add(b.id, hit.skill, hit.bot)
      } else if (b.name === 'Bash' || b.name === 'PowerShell') {
        const { found, maybe } = fromShell(String(b.input?.command ?? ''), cwd)
        found.forEach((hit, i) => add(`${b.id} ${i}`, hit.skill, hit.bot))
        for (const name of maybe) out.push({ id: `${b.id} ?${name}`, at, cwd, maybe: name })
      }
    }
  }
  // A skill Claude Code loaded itself. One the Skill tool asked for is already counted above.
  if (e.type === 'user' && e.isMeta && !e.sourceToolUseID) {
    const text = typeof content === 'string' ? content : content?.[0]?.text
    const dir = /^Base directory for this skill: ([^\n]+)/.exec(typeof text === 'string' ? text : '')?.[1].trim().replace(/\\/g, '/')
    if (dir) add(e.uuid, dir.split('/').filter(Boolean).at(-1), botOfPath(`${dir}/`))
  }
  return out
}

/** One tool call of an Antigravity chat, as Orca records it, in the shape `loadsIn` answers with.
 *  `call`: { id, at, name, state, path, command, cwd }. A call that failed loaded nothing for certain. */
export function loadsOfCall({ id, at, name, state, path, command, cwd }) {
  const dir = typeof cwd === 'string' ? cwd : ''
  const out = []
  const add = (key, { skill, bot }) => NAME.test(skill) && out.push({ id: key, at, cwd: dir, skill, bot })
  if (name === 'read_file' && typeof path === 'string') {
    const hit = state !== 'failed' && installed(path, dir, false, ANTIGRAVITY)
    if (hit) add(id, hit)
  } else if ((name === 'execute' || name === 'shell') && typeof command === 'string') {
    const { found, maybe } = fromShell(command, dir, ANTIGRAVITY)
    if (state === 'failed') for (const hit of found) maybe.add(hit.skill)
    else found.forEach((hit, i) => add(`${id} ${i}`, hit))
    for (const skill of maybe) out.push({ id: `${id} ?${skill}`, at, cwd: dir, maybe: skill })
  }
  return out
}

const byCount = (a, b) => b.loads - a.loads || a.skill.localeCompare(b.skill)

/** loads: [{ owner, chat, at, skill, agent }] over the lookback, `agent` being 'antigravity' for those
 *  and unset for Claude's; `antigravity` false when its calls could not be read. installed: owner -> [{ name, since }], only
 *  skills the bot is offered. doubts: owner -> names it may have read unseen, '*' for any. unmeasured: owners that also worked with an agent whose loads are not
 *  recorded here. `nameOf` gives null for an owner not to be shown. */
export function summariseSkills({ loads, installed, doubts = new Map(), active, unmeasured, oldest, antigravity = false }, { since, until, botId }, nameOf) {
  const days = Math.min(LOOKBACK_DAYS, Math.floor((until - oldest) / DAY_MS))
  const shown = (owner) => (!botId || owner === botId) && nameOf(owner) !== null
  const inPeriod = loads.filter((l) => l.at >= since && l.at < until && shown(l.owner))
  const tally = (list) => {
    const counts = new Map()
    for (const l of list) {
      const mine = counts.get(l.owner) ?? counts.set(l.owner, new Map()).get(l.owner)
      const had = mine.get(l.skill) ?? mine.set(l.skill, { loads: 0, chats: new Set() }).get(l.skill)
      had.loads += 1
      had.chats.add(l.chat)
    }
    return [...counts].map(([owner, mine]) => {
      const skills = [...mine].map(([skill, v]) => ({ skill, loads: v.loads, chats: v.chats.size })).sort(byCount)
      return { owner, skills }
    })
  }
  const perBot = (list) =>
    tally(list)
      .map((r) => ({ bot: nameOf(r.owner), loads: r.skills.reduce((n, s) => n + s.loads, 0), top: r.skills.slice(0, MAX_TOP).map((s) => `${s.skill} ${s.loads}`) }))
      .sort((a, b) => b.loads - a.loads || a.bot.localeCompare(b.bot))
  // Often loaded is judged on a bot's loads with either agent together.
  const often = tally(inPeriod).flatMap((r) => r.skills.filter((s) => s.loads >= OFTEN).map((s) => ({ bot: nameOf(r.owner), ...s }))).sort(byCount)
  const unused = []
  const unseen = []
  if (days >= MIN_DAYS) {
    for (const [owner, skills] of installed) {
      // A bot with no counted work in that time, or with work elsewhere too, would look as if it used nothing.
      if (!shown(owner) || !active.has(owner) || unmeasured.has(owner)) continue
      const doubt = new Set([...(doubts.get(owner) ?? [])].map((n) => n.toLowerCase()))
      if (doubt.has('*')) {
        if (skills.length) unseen.push(nameOf(owner))
        continue
      }
      const used = new Set(loads.filter((l) => l.owner === owner && l.at >= until - days * DAY_MS && l.at < until).map((l) => l.skill.split(':').at(-1).toLowerCase()))
      const idle = skills.filter((s) => s.since <= until - MIN_DAYS * DAY_MS && !used.has(s.name.toLowerCase()) && !doubt.has(s.name.toLowerCase())).map((s) => s.name).sort()
      if (idle.length) unused.push({ bot: nameOf(owner), count: idle.length, skills: idle.slice(0, MAX_UNUSED) })
    }
  }
  return {
    bots: perBot(inPeriod.filter((l) => l.agent !== 'antigravity')),
    antigravity: antigravity ? perBot(inPeriod.filter((l) => l.agent === 'antigravity')) : null,
    often,
    unused: days >= MIN_DAYS ? unused.sort((a, b) => a.bot.localeCompare(b.bot)) : null,
    lookbackDays: days,
    unusedUnseen: unseen.sort(),
    unusedNotMeasured: [...unmeasured].filter((o) => shown(o) && installed.get(o)?.length).map(nameOf).sort()
  }
}

/** The lines of the collector's readable summary. */
export function skillLines(k) {
  if (!k) return ['Skill loads: not measured']
  const counted = (bots) => (bots.length ? bots.map((b) => `${b.bot} ${b.loads} (${b.top.join(', ')})`).join('; ') : 'none')
  const lines = [`Claude skill loads: ${counted(k.bots)}`, `Antigravity skill loads: ${k.antigravity ? counted(k.antigravity) : 'not measured'}`]
  if (k.often.length) lines.push(`Loaded ${OFTEN} times or more, whether each was needed is your judgement: ${k.often.map((o) => `${o.bot} ${o.skill} ${o.loads} in ${o.chats} chat${o.chats === 1 ? '' : 's'}`).join('; ')}`)
  if (k.unused === null) lines.push(`Installed and not loaded: not measured (logs reach back ${k.lookbackDays} days, ${MIN_DAYS} are needed)`)
  else {
    const listed = k.unused.map((u) => `${u.bot}: ${u.skills.join(', ')}${u.count > u.skills.length ? ` and ${u.count - u.skills.length} more` : ''}`).join('; ')
    lines.push(`Installed and not seen loaded in ${k.lookbackDays} days (shell reads can be missed, so skills in doubt are left off): ${listed || 'none to name'}`)
  }
  if (k.unusedUnseen.length) lines.push(`Unused skills not judged, a command may have read any of them unseen: ${k.unusedUnseen.join(', ')}`)
  if (k.unusedNotMeasured.length) lines.push(`Unused skills not judged, they also worked outside ${k.antigravity ? 'Claude and Antigravity' : 'Claude'}: ${k.unusedNotMeasured.join(', ')}`)
  return lines
}
