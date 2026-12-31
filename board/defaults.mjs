// Boatyard's own files under <home>/.orca/boatyard:
//   settings.json  only what the owner changed and their own rules; written after a confirm, never by an update
//   projects/      notes bots share, one folder per project; only a missing index.md is ever written here
//   live/          the shipped defaults, the picker, the house rules and Shipwright's text, rewritten
//                  whenever the plugin starts or a setting changes, so bots that read them stay current
//   asks/          one reference-only record per question a bot told Coordinator about (asknotify.mjs)
// Nothing else is written, and no account data is ever stored.
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { chmod, mkdir, readFile, readdir, rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { TYPES, effective, isRoute, parseModel, pick, projectNames, readChoices, readSettings, renderRules, resolveRoute, unbacked } from '../bundled/pick.mjs'
import { RETIRED } from '../bundled/add-skills.mjs'
import { buildCreate, skillList } from './offer.mjs'
import { resourceDirs } from './orcapath.mjs'
import { prune } from './prune.mjs'
import { writeWhole } from './write.mjs'

export const BUNDLED = fileURLToPath(new URL('../bundled', import.meta.url))
export const EXAMPLES = fileURLToPath(new URL('../templates/examples', import.meta.url))
const BOARD = fileURLToPath(new URL('.', import.meta.url))
/** The Janitor's scripts and what they import, published in this layout so the imports still resolve. */
const JANITOR_BOARD = ['collectread.mjs', 'collect.mjs', 'digest.mjs', 'janitorledger.mjs', 'janitormemory.mjs', 'janitorstore.mjs', 'itemcheck.mjs', 'itemcheckread.mjs', 'patterns.mjs', 'savecheck.mjs', 'skillloads.mjs', 'summaries.mjs', 'attachments.mjs', 'botstats.mjs', 'checkup.mjs', 'cleanapply.mjs', 'cleanchats.mjs', 'cleanfind.mjs', 'cleanread.mjs', 'cleansave.mjs', 'cleanstate.mjs', 'cleanup.mjs', 'controls.mjs', 'ledger.mjs', 'normalize.mjs', 'orcapath.mjs', 'read.mjs', 'status.mjs', 'write.mjs', 'asknotify.mjs', 'follow.mjs', 'followstate.mjs']
const JANITOR_COMMANDS = [['janitor-collect', 'collectread.mjs', '--since <start> --self "<your bot name>"', 'Collector'], ['janitor-digest', 'digest.mjs', '--since <start> --self "<your bot name>"', 'Digest (read the file, then run it again with --delete "<file>")'], ['janitor-items', 'itemcheckread.mjs', '--self "<your bot name>"', 'Item check (asks bots about out-of-date items; does nothing unless your owner turned it on)'], ['janitor-clean-find', 'cleanfind.mjs', '--self "<your bot name>"', 'Cleanup finder (removes nothing)'], ['janitor-clean-apply', 'cleanapply.mjs', '--self "<your bot name>" --item <number>', 'Cleanup apply (only for a cleanup item your owner has answered)'], ['janitor-ledger', 'janitorledger.mjs', '<command> --self "<your bot name>"', 'Pattern ledger (see Patterns and action items)'], ['janitor-memory', 'janitormemory.mjs', '<command> --self "<your bot name>"', 'Summaries and the report check (see Summaries)']]
const CHART_MAX = 2000
export const RULE_MAX = 400
const OWN_RULE_MAX = 300
const OWN_RULES_MAX = 30
const PROJECTS_INDEX = `# Projects

Notes that every bot shares, one folder per project. Bots write these. Boatyard never overwrites them.

- One line per project below: its folder name and what it is. Name the folder after the repository.
- Each folder has a short \`index.md\` of dated lines, at most 30 lines and 4 KB. Longer notes go in files beside it, each named in that index. Old lines go in \`archive.md\`.
- Never put secrets, keys or passwords here.

## Index
`
const COPIED = ['defaults.json', 'pick.mjs', 'add-skills.mjs', 'shipwright.md', 'coordinator.md', 'verifier.md', 'checkup.md', 'handoffs.md', 'security.md', 'marketing-lead.md', 'writer.md', 'growth.md']
export const PACK_LABELS = { core: 'Core, every bot', coding: 'Coding', design: 'Design', review: 'Review', research: 'Research and writing', security: 'Security', marketing: 'Marketing and growth' }
const NAME_RE = /^[A-Za-z0-9._:/-]{1,100}$/
const AGENT_NAMES = { claude: 'Claude Code', codex: 'Codex', antigravity: 'Antigravity', gemini: 'Gemini', opencode: 'OpenCode' }
export const agentName = (id) => AGENT_NAMES[id] ?? id

/** The agents that are signed out: Orca lists no models for them and says so, or its account list
 *  does. An agent that still lists models, as with an API key, is not called signed out. */
export function signedOutAgents(listed, models, usage) {
  const said = (Array.isArray(listed) ? listed : []).filter((r) => typeof r?.error === 'string' && /signed out|not signed in/i.test(r.error)).map((r) => r.agent)
  const account = Object.keys(usage ?? {}).filter((a) => usage[a].signedOut && (Array.isArray(listed) ? listed : []).some((r) => r?.agent === a))
  return [...new Set([...said, ...account])].filter((a) => typeof a === 'string' && !models?.[a])
}
const refuse = (userMessage) => Object.assign(new Error('refused'), { code: 'refused', userMessage })
const sameList = (a, b) => a.length === b.length && a.every((x, i) => x === b[i])
const BROKEN = 'Your Boatyard settings.json could not be read, so the defaults are used. Fix or remove that file; Boatyard will not overwrite it.'

/** The Janitor's creation card: a fixed model, the house rules and the core skills. */
export function janitorCard(packs, shipped) {
  const form = {
    name: 'Janitor',
    purpose: 'Aims to make my bots the best system: quality work, fast and cheap. Reviews how they are doing and suggests changes',
    watches: 'Bot items, runs, usage and the messages I type to active items',
    does: 'Before any work, reads ~/.orca/boatyard/live/janitor.md and follows it. My standing yes can cover only the morning project notes tidy and, when turned on in Boatyard, the item check in that guide. Ask before any other change',
    reports: 'One daily report and at most three action items a day'
  }
  const skills = (packs.core ?? []).filter((n) => shipped.includes(n))
  return buildCreate(form, null, { suggestion: { agent: 'claude', model: 'claude-sonnet-5-6', effort: 'medium' }, skills, packs: ['core'] })
}

/** One card of a setup: the role's own template, the house rules, its skills and where the chart is.
 *  Agent, model and effort are left for Shipwright to take from the picker at the time. A template with
 *  `cardPacks` is a finished card: it lists its own skills beside the core pack, under those pack names,
 *  and Boatyard adds no other line to it. */
export function setupCard(template, packs, shipped) {
  if (template.cardPacks) {
    const own = [...new Set([...(packs.core ?? []), ...(template.skills ?? [])])].filter((n) => shipped.includes(n))
    return buildCreate({ ...template, template: '' }, null, { skills: own, packs: ['core', ...template.cardPacks], asWritten: true })
  }
  const skills = [...new Set(['core', ...(template.packs ?? [])].flatMap((p) => packs[p] ?? []).concat(template.skills ?? []))].filter((n) => shipped.includes(n))
  const team = 'Reads ~/.orca/boatyard/live/setups.md for its place in the team'
  return buildCreate({ ...template, template: '' }, null, { skills, packs: ['core', ...(template.packs ?? [])], when: template.when, team })
}

// One write at a time for each Boatyard folder, whoever asks, so a change is read and saved in one step.
const queues = new Map()
function inTurn(key, job) {
  const next = (queues.get(key) ?? Promise.resolve()).then(job, job)
  queues.set(key, next.catch(() => {}))
  return next
}

/** Does this program run a script, as Orca's app does with ELECTRON_RUN_AS_NODE? */
function runsScripts(program) {
  return new Promise((resolve) => {
    execFile(program, ['-e', "process.stdout.write('boatyard-ok')"], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, timeout: 20_000, windowsHide: true }, (error, stdout) => resolve(!error && stdout === 'boatyard-ok'))
  })
}

/** Orca runs a plugin's worker on a runtime of its own that takes only Orca's commands, so the program
 *  for the picker may be the app itself, found beside that runtime's `resources` folder. */
export async function scriptProgram(execPath, probe = runsScripts, resources = []) {
  const found = /^(.*)[\\/]resources[\\/]/i.exec(execPath)
  const names = process.platform === 'win32' ? ['Orca.exe'] : process.platform === 'darwin' ? ['MacOS/Orca'] : ['orca-ide', 'orca']
  // The app is one folder above its resources, also when something else is running this.
  const roots = [...(found ? [found[1]] : []), ...resources.map((r) => dirname(r))]
  const beside = [...new Set(roots.flatMap((root) => names.map((n) => join(root, n))))].filter((p) => existsSync(p))
  for (const program of [...beside, execPath]) if (await probe(program)) return program
  return null
}

export function createDefaults({ home = homedir(), bundled = BUNDLED, examples = EXAMPLES, execPath = process.execPath, resources = execPath === process.execPath ? resourceDirs() : [], probe } = {}) {
  let chosen = null // the program search, made once
  const root = join(home, '.orca', 'boatyard')
  const live = join(root, 'live')
  const settingsFile = join(root, 'settings.json')

  const json = async (path) => JSON.parse(await readFile(path, 'utf8'))
  const shipped = () => json(join(bundled, 'defaults.json'))
  const settings = () => readSettings(settingsFile)
  const choices = () => readChoices(join(root, 'weekly.json'))
  const read = async () => ({ ...effective(await shipped(), settings().value), choices: choices() })
  /** Every skill Boatyard ships that a pack may name. */
  const skillNames = async () => {
    const rows = await readdir(join(bundled, 'skills'), { withFileTypes: true }).catch(() => [])
    return rows.filter((r) => r.isDirectory() && !r.name.startsWith('_')).map((r) => r.name).sort()
  }

  async function put(path, text, mode) {
    let old = null
    try {
      old = await readFile(path, 'utf8')
    } catch {}
    if (old === text) return false
    await writeWhole(path, text, { mode })
    if (mode) await chmod(path, mode).catch(() => {})
    return true
  }

  async function copyFiles(from, to) {
    await mkdir(to, { recursive: true })
    for (const e of await readdir(from, { withFileTypes: true })) {
      if (e.isDirectory()) await copyFiles(join(from, e.name), join(to, e.name))
      else if (e.isFile()) await put(join(to, e.name), await readFile(join(from, e.name), 'utf8'))
    }
  }

  /** Writes the files a card names. Their names fix their text, so one is never changed once written. */
  async function keep(files = []) {
    for (const f of files) {
      await mkdir(join(live, f.dir), { recursive: true })
      await put(join(live, f.dir, f.name), f.text)
    }
  }

  /** The skills a new bot adds for itself, with what each one reads, and the packs Shipwright offers. */
  async function writeSkills(eff) {
    const names = await skillNames()
    if (!names.length) return
    await copyFiles(join(bundled, 'skills'), join(live, 'skills'))
    // What an earlier version published and this one no longer ships is taken out again.
    const record = join(live, 'published-skills.json')
    const read = (file) => json(file).catch(() => ({}))
    const published = await prune(join(bundled, 'skills'), join(live, 'skills'), await read(join(bundled, 'retired-files.json')), await read(record))
    await put(record, JSON.stringify(published) + '\n')
    const needs = JSON.parse(await readFile(join(bundled, 'needs.json'), 'utf8'))
    await put(join(live, 'skills.json'), JSON.stringify({ names, needs }, null, 2) + '\n')
    const rows = []
    for (const [id, list] of Object.entries(eff.packs)) {
      const known = list.filter((n) => names.includes(n))
      const short = known.length ? skillList(known) : null
      if (short) await keep([short.file])
      rows.push(`- ${id} (${PACK_LABELS[id] ?? id}): ${known.join(' ') || 'nothing'}${short ? ` [short name: ${short.token}]` : ''}`)
    }
    await put(join(live, 'packs.md'), `# Skill packs\n\nWritten by Boatyard. Change them in Boatyard, Bots, Defaults.\n\n${rows.join('\n')}\n`)
  }

  /** live/setups.md: each setup's chart and the card for each of its bots. An empty chart turns one off. */
  async function writeSetups(eff) {
    const shipped = await skillNames()
    const out = ['# Setups', '', 'Written by Boatyard. Change a chart in Boatyard, Bots, Defaults: edits to this file are overwritten.']
    for (const setup of eff.setups.filter((x) => x.chart.trim() !== '')) {
      const bots = []
      for (const bot of setup.bots) {
        // The Janitor's card is its own, with the model already on it; the others come from a template.
        const template = bot.template === 'janitor' ? null : await json(join(examples, bot.template, 'template.json')).catch(() => null)
        const card = bot.template === 'janitor' ? janitorCard(eff.packs, shipped) : template && setupCard(template, eff.packs, shipped)
        if (card?.ok) {
          await keep(card.files)
          bots.push({ ...bot, name: template?.name ?? card.values.name, card })
        }
      }
      const named = (list) => list.map((b) => b.name).join(', ') || 'none'
      out.push('', `## ${setup.name}`, '', '```text', setup.chart, '```', '', `Preselected: ${named(bots.filter((b) => b.start))}. Can be added later: ${named(bots.filter((b) => !b.start))}.`)
      for (const b of bots) {
        const model = b.type ? `Picker type: \`${b.type}\`` : 'The model is on the command: run it as it is, without the picker.'
        out.push('', `### ${b.name}`, '', model, '', '```sh', b.card.command, '```')
      }
    }
    await put(join(live, 'setups.md'), out.join('\n') + '\n')
  }

  /** The commands a bot runs. Orca's own program runs the picker, so nothing else needs installing.
   *  On Windows there is no batch file: cmd.exe would read a model name such as `a&b` as a command. */
  const shLauncher = (program, script) => `#!/bin/sh\nELECTRON_RUN_AS_NODE=1 exec '${program.replaceAll("'", "'\\''")}' "$(dirname "$0")/${script}" "$@"\n`
  function commands(program, name, args, missing, script = `${name}.mjs`) {
    if (!program) return missing
    const sh = `~/.orca/boatyard/live/${name} ${args}`
    if (process.platform !== 'win32') return sh
    // PowerShell starts Orca's program itself; the pipe makes it wait. Single quotes, curly ones too, are doubled.
    const ps = program.replace(/['\u2018\u2019\u201a\u201b]/g, '$&$&')
    const underHome = program.toLowerCase().startsWith(`${home.toLowerCase()}\\`)
    const forCmd = underHome ? `%USERPROFILE%${program.slice(home.length)}` : program
    return [
      sh,
      '# PowerShell:',
      `$env:ELECTRON_RUN_AS_NODE=1; & '${ps}' "$HOME\\.orca\\boatyard\\live\\${script.replaceAll('/', '\\')}" ${args} | Write-Output; $env:ELECTRON_RUN_AS_NODE=$null`,
      '# cmd:',
      `set "ELECTRON_RUN_AS_NODE=1" && "${forCmd}" "%USERPROFILE%\\.orca\\boatyard\\live\\${script.replaceAll('/', '\\')}" ${args}`
    ].join('\n')
  }

  /** live/janitor.md with this computer's commands, and the scripts they run. */
  async function writeJanitor(program) {
    for (const dir of ['board', 'bundled']) await mkdir(join(live, 'janitor', dir), { recursive: true })
    for (const f of JANITOR_BOARD) await put(join(live, 'janitor', 'board', f), await readFile(join(BOARD, f), 'utf8'))
    await put(join(live, 'janitor', 'bundled', 'pick.mjs'), await readFile(join(bundled, 'pick.mjs'), 'utf8'))
    const blocks = []
    for (const [name, file, args, label] of JANITOR_COMMANDS) {
      const script = `janitor/board/${file}`
      if (program) await put(join(live, name), shLauncher(program, script), 0o755)
      else await rm(join(live, name), { force: true })
      blocks.push(`${label}:\n\n\`\`\`sh\n${commands(program, name, args, '# The scripts cannot run here: report that and gather nothing another way.', script)}\n\`\`\``)
    }
    const text = await readFile(join(bundled, 'janitor.md'), 'utf8')
    await put(join(live, 'janitor.md'), `${text}\n## Commands\n\nOrca must be open. Use the line for your shell.\n\n${blocks.join('\n\n')}\n`)
  }

  /** live/asks.md with this computer's commands for telling Coordinator about a question. */
  async function writeAsks(program) {
    const script = 'janitor/board/asknotify.mjs'
    if (program) await put(join(live, 'tell-coordinator'), shLauncher(program, script), 0o755)
    else await rm(join(live, 'tell-coordinator'), { force: true })
    const missing = '# This cannot run here: send nothing. The question stays on Needs you.'
    const block = (label, args) => `${label}:\n\n\`\`\`sh\n${commands(program, 'tell-coordinator', args, missing, script)}\n\`\`\``
    const text = await readFile(join(bundled, 'asks.md'), 'utf8')
    await put(join(live, 'asks.md'), `${text}\n## Commands\n\nOrca must be open. Use the line for your shell.\n\n${block('send', 'send --item <number> --self "<your bot name>"')}\n\n${block('check', 'check --item <number> --ask <ask id> --question <question id> --self "<your bot name>"')}\n`)
  }

  /** Writes live/. Safe to run again and again; only changed files are touched. */
  const publish = () => inTurn(root, write)
  // Owners who had Boatyard before it asked for a set-up mark are not asked to set Shipwright up
  // again. Once, before live/ is first written by this version, note the Shipwright bots they have.
  const kept = join(root, 'setup.json')
  async function noteEarlierShipwrights() {
    if (await readFile(kept, 'utf8').catch(() => null)) return
    const ids = []
    if (await readFile(join(live, 'shipwright.md'), 'utf8').catch(() => null)) {
      const bots = join(root, '..', 'bots')
      for (const folder of await readdir(bots).catch(() => [])) {
        try {
          const bot = JSON.parse(await readFile(join(bots, folder, 'bot.json'), 'utf8'))
          if (bot.name === 'Shipwright' && typeof bot.id === 'string') ids.push(bot.id)
        } catch {}
      }
    }
    await mkdir(root, { recursive: true })
    await writeWhole(kept, `${JSON.stringify({ earlierShipwrights: ids })}\n`, { exclusive: true })
  }
  /** Ids of the Shipwright bots that were there before this version, after any write in progress. */
  const earlierShipwrights = () =>
    inTurn(root, async () => {
      try {
        const ids = JSON.parse(await readFile(kept, 'utf8')).earlierShipwrights
        return Array.isArray(ids) ? ids : []
      } catch {
        return []
      }
    })

  async function write() {
    await noteEarlierShipwrights().catch(() => {})
    await mkdir(live, { recursive: true })
    // The shared notes live beside live/, not in it. The index is started once and then left to the bots.
    await mkdir(join(root, 'projects'), { recursive: true })
    await writeWhole(join(root, 'projects', 'index.md'), PROJECTS_INDEX, { exclusive: true }).catch((e) => {
      if (e?.code !== 'EEXIST') throw e
    })
    for (const f of COPIED) await put(join(live, f), await readFile(join(bundled, f), 'utf8'))
    const program = await (chosen ??= scriptProgram(execPath, probe, resources))
    for (const name of ['pick', 'add-skills']) {
      if (program) await put(join(live, name), shLauncher(program, `${name}.mjs`), 0o755)
      else await rm(join(live, name), { force: true })
    }
    await rm(join(live, 'pick.cmd'), { force: true })
    await writeJanitor(program)
    await writeAsks(program)
    const mine = settings()
    // With a broken settings file the rules last written stay: they still name your private bots.
    const rules = join(live, 'rules.md')
    const eff = effective(await shipped(), mine.value)
    if (!mine.broken || !(await readFile(rules, 'utf8').catch(() => null))) {
      const picker = commands(program, 'pick', '<type>', '# The picker cannot run here: apply the order by hand, as below.')
      await put(rules, renderRules(eff, picker, commands(program, 'add-skills', '<names>', '# It cannot run here: ask the owner to use Add chosen skills.')))
    }
    if (!mine.broken || !(await readFile(join(live, 'setups.md'), 'utf8').catch(() => null))) await writeSetups(eff)
    await writeSkills(eff)
    return live
  }

  /** For one order on this computer: which entries it has, and which one the picker would take now. */
  function standingOf(type, eff, models, usage, now, signedOut) {
    if (!models) return { here: null, used: null }
    const found = eff.routes[type].map((e) => resolveRoute(e, models))
    const here = found.map((c) => Boolean(c) && !usage[c.agent]?.signedOut && !unbacked(c, usage, now) && !eff.avoid.some((a) => a === c.agent || a === c.model || a === `${c.agent}:${c.family}`))
    const best = pick({ type, models, usage, eff, now })
    const used = best.ok ? found.findIndex((c, i) => here[i] && c.agent === best.agent && c.model === best.model) : -1
    // Signing in is the answer only when the picker has nothing at all, not even outside this order,
    // no agent of the order can run, and the signed-out one has an entry that Never use leaves in.
    const entries = eff.routes[type].map((e) => e.split(/[:@]/))
    const allowed = ([agent, want]) => !eff.avoid.some((a) => a === agent || a === want || a === `${agent}:${want}`)
    const agents = [...new Set(entries.map((e) => e[0]))]
    const signIn = !best.ok && agents.every((a) => !models[a] || usage[a]?.signedOut) ? agents.filter((a) => signedOut.includes(a) && entries.some((e) => e[0] === a && allowed(e))).map(agentName) : []
    // With nothing in the order usable, the picker takes another listed agent's own default: say which.
    const other = best.ok && used === -1 ? `${best.agent}:${best.model}` : null
    return { here, used: used === -1 ? null : used, ...(other ? { other } : {}), ...(signIn.length ? { signIn } : {}) }
  }

  /** What can be added to a list without typing: every shipped entry, and each model family listed here. */
  function choicesOf(d, models) {
    const out = new Set(Object.values(d.routes).flat())
    for (const [agent, list] of Object.entries(models ?? {})) {
      for (const m of list) {
        const family = parseModel(m.id).family
        if (family && family !== 'orchestrator') out.add(`${agent}:${family}`)
      }
    }
    return [...out].filter(isRoute)
  }

  /** The rules the owner changed whose shipped wording they have not seen. */
  async function newWording() {
    return effective(await shipped(), settings().value).rules.filter((r) => r.shippedNow).map((r) => ({ id: r.id, shipped: r.shippedNow, moved: r.shippedMoved }))
  }

  /** Everything the Defaults view shows: each default, its value now, and whether you changed it. */
  async function view({ models = null, usage = {}, signedOut = [], now = Date.now() } = {}) {
    const d = await shipped()
    const mine = settings()
    const eff = { ...effective(d, mine.value), choices: choices() }
    return {
      warning: mine.broken ? BROKEN : null,
      packs: Object.entries(eff.packs).map(([id, list]) => ({ id, label: PACK_LABELS[id] ?? id, list, changed: !sameList(list, d.packs[id]) })),
      skillNames: await skillNames(),
      setups: eff.setups.map((x) => ({ id: x.id, name: x.name, chart: x.chart, changed: x.changed })),
      rules: eff.rules.map((r) => ({ id: r.id, text: r.text, coding: r.coding === true, changed: r.changed, fallback: d.rules.find((x) => x.id === r.id).text, ...(r.shippedNow ? { shippedNow: r.shippedNow, shippedMoved: r.shippedMoved } : {}) })),
      ownRules: eff.ownRules,
      routes: TYPES.map((t) => ({ type: t, list: eff.routes[t], changed: !sameList(eff.routes[t], d.routes[t]), ...standingOf(t, eff, models, usage, now, signedOut) })),
      choices: choicesOf(d, models),
      waitMinutes: { value: eff.waitMinutes, changed: eff.waitMinutes !== d.waitMinutes },
      avoid: { list: eff.avoid, changed: !sameList(eff.avoid, d.avoid) },
      privateBots: eff.privateBots,
      cleanChatNames: eff.cleanChatNames,
      itemCheck: eff.itemCheck
    }
  }

  /** One change, or (value null) one default put back. Only differences from the defaults are stored.
   *  Nothing is read for the save until the confirm, so each confirm changes only its own entry. */
  async function plan({ key, id, value } = {}, botNames = []) {
    const d = await shipped()
    if (settings().broken) throw refuse(BROKEN)
    const back = value === null
    const known = key === 'pack' ? await skillNames() : []
    let what
    let text
    let apply // (settings as they are now) -> changes them in place
    const set = (next, name, v, fallback) => {
      if (v === fallback) delete next[name]
      else next[name] = v
    }
    const inside = (next, group, name, v, same) => {
      const g = { ...next[group] }
      if (same) delete g[name]
      else g[name] = v
      if (Object.keys(g).length) next[group] = g
      else delete next[group]
    }
    if (key === 'rule') {
      const rule = d.rules.find((r) => r.id === id)
      if (!rule) throw refuse('That rule does not exist.')
      what = `the rule “${rule.text.slice(0, 60)}”`
      const v = back ? rule.text : typeof value === 'string' ? value.trim() : null
      if (v === null || v.length > RULE_MAX || /[\u0000-\u001f]/.test(v)) throw refuse(`A rule is one line of at most ${RULE_MAX} characters. Leave it empty to turn it off.`)
      apply = (next) => {
        inside(next, 'rules', id, v, v === rule.text)
        inside(next, 'ruleSeen', id, rule.text, v === rule.text)
      }
      text = v || '(turned off)'
    } else if (key === 'ruleSeen') {
      const rule = d.rules.find((r) => r.id === id)
      if (!rule || typeof settings().value?.rules?.[id] !== 'string') throw refuse('You have not changed that rule.')
      what = `nothing in your wording of the rule “${rule.text.slice(0, 60)}”`
      apply = (next) => inside(next, 'ruleSeen', id, rule.text, false)
      text = 'Yours stays. Boatyard stops pointing out its current wording until that changes again.'
    } else if (key === 'ownRule') {
      // `id` is the rule as it reads now (none to add one), so a change never lands on another rule.
      const old = typeof id === 'string' ? id : null
      const v = back ? null : typeof value === 'string' ? value.trim() : ''
      if (back && old === null) throw refuse('Choose one of your rules.')
      if (v !== null && (!v || v.length > OWN_RULE_MAX || /[\u0000-\u001f\u007f\u2028\u2029]/.test(v))) throw refuse(`A rule is one line of 1 to ${OWN_RULE_MAX} characters.`)
      const change = (list) => {
        if (old !== null && !list.includes(old)) throw refuse('That rule has changed meanwhile. Open Defaults again.')
        if (v !== null && v !== old && list.includes(v)) throw refuse('You already have that rule.')
        if (old === null && list.length >= OWN_RULES_MAX) throw refuse(`Keep at most ${OWN_RULES_MAX} rules of your own.`)
        if (old === null) return [...list, v]
        return list.flatMap((r) => (r !== old ? [r] : v === null ? [] : [v]))
      }
      change(effective(d, settings().value).ownRules)
      what = old === null ? 'your own rules by adding' : v === null ? 'your own rules by removing' : 'one of your own rules to'
      apply = (next) => {
        const list = change(effective(d, next).ownRules)
        if (list.length) next.ownRules = list
        else delete next.ownRules
      }
      text = v ?? old
    } else if (key === 'chart') {
      const setup = d.setups.find((x) => x.id === id)
      if (!setup) throw refuse('That setup does not exist.')
      what = `the ${setup.name} chart`
      const v = back ? setup.chart : typeof value === 'string' ? value.replace(/\r\n?/g, '\n').replace(/^\n+|\s+$/g, '') : null
      if (v === null || v.length > CHART_MAX || /[\u0000-\u0008\u000b-\u001f\u007f]|```/.test(v)) throw refuse(`A chart is plain text of at most ${CHART_MAX} characters, without three backticks in a row. Leave it empty to turn the setup off.`)
      apply = (next) => inside(next, 'charts', id, v, v === setup.chart)
      text = v || '(turned off)'
    } else if (key === 'route') {
      if (!TYPES.includes(id)) throw refuse('That type of work does not exist.')
      what = `the model order for ${id}`
      const v = back ? d.routes[id] : Array.isArray(value) ? value.map((x) => String(x).trim()).filter(Boolean) : []
      if (!v.length || v.length > 16 || !v.every(isRoute)) throw refuse('Keep between 1 and 16 models in the list.')
      apply = (next) => inside(next, 'routes', id, v, sameList(v, d.routes[id]))
      text = v.join(', ')
    } else if (key === 'pack') {
      if (!Object.hasOwn(d.packs, id)) throw refuse('That skill pack does not exist.')
      what = `the ${id} skill pack`
      // A saved pack may still name a skill that no longer ships: it is dropped, not refused.
      const v = back ? d.packs[id] : Array.isArray(value) ? [...new Set(value.map((x) => String(x)))].filter((x) => known.includes(x) || !RETIRED.has(x)) : null
      if (!v || v.length > 30 || !v.every((x) => known.includes(x))) throw refuse('Choose skills from the list.')
      apply = (next) => inside(next, 'packs', id, v, sameList(v, d.packs[id]))
      text = v.join(', ') || '(empty)'
    } else if (key === 'waitMinutes') {
      what = 'how long to wait for a limit to reset'
      const v = back ? d.waitMinutes : Number(value)
      if (!Number.isInteger(v) || v < 0 || v > 600) throw refuse('Give whole minutes from 0 to 600.')
      apply = (next) => set(next, 'waitMinutes', v, d.waitMinutes)
      text = `${v} minutes`
    } else if (key === 'avoid') {
      what = 'the models never to use'
      const v = back ? d.avoid : Array.isArray(value) ? value.map((x) => String(x).trim()).filter(Boolean) : null
      if (!v || v.length > 40 || !v.every((x) => NAME_RE.test(x))) throw refuse('Choose models from the list.')
      apply = (next) => {
        if (sameList(v, d.avoid)) delete next.avoid
        else next.avoid = v
      }
      text = v.join(', ') || '(none)'
    } else if (key === 'privateBots') {
      // One bot at a time, so two switches never undo each other.
      if (!botNames.includes(id) || typeof value !== 'boolean') throw refuse('Choose a bot from your Orca bot list.')
      what = value ? `${id} to private` : `${id} to not private`
      apply = (next) => {
        const names = new Set(Array.isArray(next.privateBots) ? next.privateBots : [])
        if (value) names.add(id)
        else names.delete(id)
        if (names.size) next.privateBots = [...names]
        else delete next.privateBots
      }
      text = value ? 'A checkup will leave it out.' : 'A checkup will include it.'
    } else if (key === 'cleanChatNames') {
      if (!back && typeof value !== 'boolean') throw refuse('Choose on or off.')
      const on = value === true
      what = on ? 'clean chat names to on' : 'clean chat names to off'
      apply = (next) => set(next, 'cleanChatNames', on, false)
      text = on ? 'Boatyard takes the asking bot’s name off the front of new chat names by itself. Private bots’ chats and names you typed stay.' : 'Chat names stay as Orca makes them.'
    } else if (key === 'itemCheck') {
      if (!back && typeof value !== 'boolean') throw refuse('Choose on or off.')
      const on = value === true
      what = on ? 'the daily item check to on' : 'the daily item check to off'
      apply = (next) => set(next, 'itemCheck', on, false)
      text = on ? 'Janitor’s daily run asks each bot to close or update its own out-of-date items, without asking you first.' : 'Janitor asks no bot about its items.'
    } else throw refuse('That setting does not exist.')
    return {
      summary: [`${back && key !== 'ownRule' ? 'Put back' : 'Change'} ${what}:`, `  ${text}`, 'Saved on this computer only, in your Boatyard settings.'],
      exec: () =>
        inTurn(root, async () => {
          await mkdir(root, { recursive: true })
          const now = settings()
          if (now.broken) throw refuse(BROKEN)
          const next = structuredClone(now.value)
          apply(next)
          await put(settingsFile, JSON.stringify(next, null, 2) + '\n')
          await write()
          return back ? (key === 'ownRule' ? 'Removed.' : 'Put back to the default.') : 'Saved.'
        })
    }
  }

  /** One confirmed change to settings.json as it is at that moment, then the live files again. */
  const change = (fn) =>
    inTurn(root, async () => {
      await mkdir(root, { recursive: true })
      const now = settings()
      if (now.broken) throw refuse(BROKEN)
      await put(settingsFile, JSON.stringify(fn(structuredClone(now.value)), null, 2) + '\n')
      await write()
    })

  return { change, earlierShipwrights, publish, keep, view, plan, read, newWording, settingsBroken: () => settings().broken, projects: () => projectNames(settings().value), skillNames, paths: { root, live, settingsFile } }
}
