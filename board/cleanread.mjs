// How the cleanup scripts find a leftover, and check it again just before acting on it: the same code
// answers both. Everything here only reads. Git and GitHub are asked with read-only commands, and
// nothing is fetched.
//
// Private bots come first, as in the collector. A repository where a private bot has worked, or a chat
// that cannot be placed, is left out whole: a branch or a pull request does not say whose it is.
import { execFile } from 'node:child_process'
import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, parse } from 'node:path'
import { checkup } from './checkup.mjs'
import { DAY_MS, PRIVATE, UNKNOWN, localMidnight, openItems, stop, stuckItems } from './collect.mjs'
import { begin, plain, readItems, readPlaces, result, slashes, slugOfPath, withDbs } from './collectread.mjs'
import { mentions } from './digest.mjs'
import { branchUrl, pullUrl, repoUrl, tidy } from './cleanup.mjs'
import { busyChats, chatItems } from './cleanchats.mjs'
import { GIT_CONFIG, STATUS_ARGS, finger, inspect, outsideLink, parseStatus, summary } from './cleansave.mjs'
import { launcherPath } from './orcapath.mjs'

const PR_LIMIT = 1000
const PR_QUIET_DAYS = 3
/** Folders any project rebuilds with one command: losing them loses nothing. */
const REBUILT = /(^|\/)(node_modules|__pycache__|\.pytest_cache)\/$/
/** Branches that stay for good, whatever was merged from them. */
const LASTING = /^(main|master|trunk|dev|develop|development|staging|stage|production|prod|next|gh-pages|release([/-].*)?|hotfix)$/i
const BRANCH = /^[\w][\w./@+#-]*$/
const ID = /^[\w:.-]{1,200}$/
const SETTLED = ['succeeded', 'failed', 'stopped']

/** Runs a program without a shell. `orca` is Orca's own command line; the bot's identity goes with it. */
export function exec(program, args, { timeout = 60000 } = {}) {
  const file = program === 'orca' ? launcherPath() : program
  if (!file) return Promise.reject(new Error('missing'))
  const env = { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', GH_PROMPT_DISABLED: '1', GIT_NO_REPLACE_OBJECTS: '1' }
  for (const k of ['ELECTRON_RUN_AS_NODE', 'GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_NAMESPACE', 'GH_REPO', 'GH_HOST']) delete env[k]
  // From the home folder, so a program in a repository is never picked up in place of the real one.
  if (program === 'git') env.LC_ALL = 'C' // so the warning below reads the same everywhere
  return new Promise((done, fail) =>
    execFile(file, args, { shell: false, cwd: homedir(), windowsHide: true, timeout, maxBuffer: 32 * 1024 * 1024, encoding: 'utf8', env }, (e, out, err) => {
      // Git warns about a folder it cannot open, leaves it out and exits with 0: that list is not complete.
      const unread = program === 'git' && /could not open directory/i.test(err)
      return e || unread ? fail(Object.assign(new Error('failed'), { status: e?.code, out, err, unread })) : done(out)
    })
  )
}

const gitIn = (ctx, dir, ...args) => ctx.exec('git', [...GIT_CONFIG, '-C', dir, ...args])
const orca = (ctx, ...args) => result((a) => ctx.exec('orca', a), [...args, '--json'])
const ok = (promise) => promise.then(() => true, (e) => (e.status === 1 ? false : Promise.reject(e)))

/** owner/name of a github.com address, or null. */
export const githubRepo = (url) => /^(?:https:\/\/(?:[^@/]+@)?github\.com\/|(?:ssh:\/\/)?git@github\.com[:/])([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/i.exec(url.trim())?.[1] ?? null

/** Where origin is read from and pushed to. `github` only when both are one and the same address:
 *  otherwise a branch would be checked in one place and deleted in another. */
async function addresses(ctx, dir) {
  const ask = (...push) => gitIn(ctx, dir, 'remote', 'get-url', ...push, '--all', 'origin').then((s) => s.split(/\r?\n/).filter(Boolean), () => [])
  const [from, to] = [await ask(), await ask('--push')]
  const split = from.length > 1 || to.length > 1 || from[0] !== to[0]
  return { split, github: !split && from.length ? githubRepo(from[0]) : null, all: [...from, ...to].map(githubRepo).filter(Boolean).map((g) => g.toLowerCase()) }
}

// ---- what may be looked at ----
/** Whose chat, workspace and repository is whose. It stops when any of it cannot be read. */
export async function openContext({ self, now, home, dataDir, exec: run = exec }) {
  const base = await begin(['--self', self], { now, run: (args) => run('orca', args), home })
  const ctx = { ...base, now, home, dataDir, exec: run, midnight: localMidnight(now) }
  try {
    const { places } = await readPlaces(dataDir, base)
    const listed = await orca(ctx, 'worktree', 'list', '--limit', '1000')
    if (listed.truncated !== false || !listed.worktrees.every((w) => typeof w.id === 'string' && typeof w.path === 'string' && typeof w.repoId === 'string')) throw new Error('shape')
    const { automations } = await orca(ctx, 'automations', 'list')
    const { projects } = await orca(ctx, 'project', 'list')
    Object.assign(ctx, { places, automations }, await readOwners(ctx, places, listed.worktrees, automations, projects))
  } catch {
    throw stop('Orca’s records could not be read, so private bots could not be left out. Nothing was listed or removed.')
  }
  ctx.privateWords = [...ctx.privateNames, ...[...ctx.folders, ...ctx.listed].filter((b) => ctx.privateIds.has(b.id)).flatMap((b) => [b.name, b.slug])].filter(Boolean)
  return ctx
}

function readOwners(ctx, places, all, automations, projects) {
  const hiding = (p) => p === PRIVATE || p === UNKNOWN
  const known = (botId) => ctx.kept.has(botId)
  return withDbs(ctx.dataDir, ['agent-session-domain.db', 'orchestration.db', 'bot-work.sqlite'], async (sessions, orch, work) => {
    // Every workspace anyone has worked in, with who: private, unknown, or fine to look at.
    const byWorkspace = new Map()
    const add = (workspace, place) => workspace && byWorkspace.set(workspace, [...(byWorkspace.get(workspace) ?? []), place])
    for (const c of sessions.all("select session_id id, json_extract(record_json,'$.location.workspaceId') workspace from agent_session_records")) add(c.workspace, places.get(c.id) ?? UNKNOWN)
    const botOf = new Map(work.all('select dispatch_id d, bot_id b from bot_work').map((r) => [r.d, r.b]))
    const dispatchOwner = new Map()
    for (const d of orch.all('select d.id, d.creator_orca_session_id creator, d.assignee_orca_session_id assignee, w.worktree_id workspace from dispatch_contexts d left join worker_dispatches w on w.dispatch_id = d.id')) {
      const bot = botOf.get(d.id)
      const said = [places.get(plain(d.assignee)), places.get(plain(d.creator)), bot && (ctx.privateIds.has(bot) ? PRIVATE : known(bot) ? bot : UNKNOWN)].filter(Boolean)
      const owner = said.includes(PRIVATE) ? PRIVATE : said.find((p) => p !== UNKNOWN) ?? UNKNOWN
      dispatchOwner.set(d.id, owner)
      add(d.workspace, owner)
    }
    for (const w of all) if (w.botOwner) add(w.id, known(w.botOwner.botId) ? w.botOwner.botId : PRIVATE)
    // An automation can start in a project before any chat is recorded there.
    const repoOfProject = new Map(projects.map((p) => [p.id, p.sourceRepoIds ?? []]))
    const hiddenRepos = new Set()
    const privateRepos = new Set()
    const hide = (id, priv) => {
      if (!id) return
      hiddenRepos.add(id)
      if (priv) privateRepos.add(id)
    }
    for (const a of automations) if (a.bot && !known(a.bot.botId)) for (const r of [a.projectId, ...(repoOfProject.get(a.projectId) ?? [])]) hide(r, ctx.privateIds.has(a.bot.botId))
    for (const [workspace, who] of byWorkspace) if (workspace.includes('::') && who.some(hiding)) hide(workspace.split('::')[0], who.includes(PRIVATE))
    const roots = all.map((w) => ({ repoId: w.repoId, path: slashes(w.path) }))
    for (const r of sessions.all('select distinct session_id id, cwd from journal_rewind_checkpoints where cwd is not null')) {
      const place = places.get(r.id) ?? UNKNOWN
      if (!hiding(place)) continue
      const cwd = slashes(r.cwd)
      for (const w of roots) if (cwd === w.path || cwd.startsWith(w.path + '/') || w.path.startsWith(cwd + '/')) hide(w.repoId, place === PRIVATE)
    }
    const worktrees = all.filter((w) => w.identity?.executionHostId === 'local')
    const repos = []
    for (const w of worktrees.filter((x) => x.isMainWorktree && !x.isBare && existsSync(x.path))) {
      const origin = await addresses(ctx, w.path)
      const branch = await gitIn(ctx, w.path, 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD').catch(() => null)
      const slug = slugOfPath(w.path, ctx.botsRoot)
      repos.push({ id: w.repoId, path: w.path, name: tidy(w.path.split(/[\\/]/).filter(Boolean).at(-1)), ...origin, base: branch?.trim().replace(/^origin\//, '') || null, hidden: hiddenRepos.has(w.repoId) || slug !== '', private: privateRepos.has(w.repoId) || ctx.bySlug.get(slug.toLowerCase()) === PRIVATE })
    }
    // Two copies of one GitHub repository share its branches. A private copy hides the name of both.
    const hiddenGithub = new Set(repos.filter((r) => r.hidden).flatMap((r) => r.all))
    const privateGithub = new Set(repos.filter((r) => r.private).flatMap((r) => r.all))
    for (const r of repos) {
      if (r.all.some((g) => hiddenGithub.has(g))) r.hidden = true
      if (r.all.some((g) => privateGithub.has(g))) {
        r.hidden = true
        r.private = true
      }
    }
    const clear = repos.filter((r) => !r.hidden && !r.split)
    return { byWorkspace, dispatchOwner, worktrees, repos, clear }
  })
}

const isOpenTo = (ctx, place) => place !== undefined && place !== PRIVATE && place !== UNKNOWN
/** A workspace may be looked at when everyone who worked in it is known, and someone is, or its
 *  repository is clear as a whole. */
function workspaceIsOpen(ctx, id) {
  const who = ctx.byWorkspace.get(id) ?? []
  if (who.length) return who.every((p) => isOpenTo(ctx, p))
  return ctx.clear.some((r) => r.id === id.split('::')[0])
}

// ---- merged or not ----
const PR_FIELDS = 'number,state,headRefName,headRefOid,baseRefName,updatedAt,isCrossRepository,author'
async function pullRequests(ctx, repo, ...filter) {
  if (!repo.github) return null
  return JSON.parse(await ctx.exec('gh', ['pr', 'list', '--repo', `github.com/${repo.github}`, '--limit', String(PR_LIMIT), '--json', PR_FIELDS, ...filter]))
}
const isAncestor = (ctx, repo, oid) => ok(gitIn(ctx, repo.path, 'merge-base', '--is-ancestor', oid, `refs/remotes/origin/${repo.base}`))
const mergedPr = (prs, repo, oid) => prs?.find((p) => p.state === 'MERGED' && p.headRefOid === oid && p.baseRefName === repo.base) ?? null
const lasting = (repo, name) => name === repo.base || LASTING.test(name)

/** Branches a rebase or bisect is in the middle of. Git lists such a workspace as on no branch. */
async function busyBranches(ctx, repo) {
  const common = (await gitIn(ctx, repo.path, 'rev-parse', '--path-format=absolute', '--git-common-dir')).trim()
  const dirs = [common, ...(existsSync(join(common, 'worktrees')) ? readdirSync(join(common, 'worktrees')).map((d) => join(common, 'worktrees', d)) : [])]
  const out = new Set()
  for (const d of dirs) for (const f of ['rebase-merge/head-name', 'rebase-apply/head-name', 'BISECT_START']) if (existsSync(join(d, f))) out.add(readFileSync(join(d, f), 'utf8').trim().replace(/^refs\/heads\//, ''))
  return out
}

async function localBranches(ctx, repo) {
  // Some setups link the branches of one repository into another: they are not this one's to delete.
  const common = (await gitIn(ctx, repo.path, 'rev-parse', '--path-format=absolute', '--git-common-dir')).trim()
  const packed = lstatSync(join(common, 'packed-refs'), { throwIfNoEntry: false })
  if (!(await isSelfContained(join(common, 'refs'))) || (packed && !packed.isFile()) || (existsSync(join(common, 'logs')) && !(await isSelfContained(join(common, 'logs'))))) throw new Error('linked')
  const out = await gitIn(ctx, repo.path, 'for-each-ref', '--format=%(refname:lstrip=2)%09%(objectname)%09%(symref)%09%(worktreepath)', 'refs/heads')
  const busy = await busyBranches(ctx, repo)
  const all = out.split('\n').filter(Boolean).map((l) => l.replace(/\r$/, '').split('\t'))
  // A branch can be another name for a second one: deleting either would take or break the other.
  const aliased = new Set(all.map(([, , alias]) => alias).filter(Boolean))
  return all.map(([name, oid, alias, used]) => ({ name, oid, used: Boolean(used || alias) || aliased.has(`refs/heads/${name}`) || busy.has(name) }))
}

const isRealFolder = (path) => Boolean(lstatSync(path, { throwIfNoEntry: false })?.isDirectory())

/** Does everything under this folder belong to it? Not with a link anywhere inside, ignored folders
 *  included: on Windows, Git deletes what a junction points to. Not with a second repository inside
 *  either. No link is followed, and a folder that cannot be read counts as a no. */
export async function isSelfContained(root) {
  if (!isRealFolder(root)) return false
  const folders = [root]
  let fine = true
  let reading = 0
  await new Promise((done) => {
    const next = () => {
      while (fine && folders.length && reading < 32) {
        const folder = folders.pop()
        reading += 1
        readdir(folder, { withFileTypes: true })
          .then((all) => {
            for (const f of all) {
              // Windows names a junction, a mounted drive and any other pointer a link too.
              if (f.isSymbolicLink() || (f.name.toLowerCase() === '.git' && folder !== root)) fine = false
              else if (f.isDirectory()) folders.push(join(folder, f.name))
              else if (!f.isFile()) fine = false
            }
          })
          .catch(() => (fine = false))
          .then(() => ((reading -= 1), next()))
      }
      if (!reading) done()
    }
    next()
  })
  return fine
}

/** All a workspace's own Git folder may hold. It goes with the workspace, so anything else there could be
 *  the only copy: a submodule's commits, refs of that workspace alone, a stopped merge, rebase or bisect. */
const RECORD_FILES = /^(HEAD|index|commondir|gitdir|logs\/HEAD|COMMIT_EDITMSG|FETCH_HEAD|ORIG_HEAD|REBASE_HEAD|AUTO_MERGE)$/
const RECORD_FOLDERS = /^(logs|modules|refs(\/.*)?)$/

/** True when nothing is lost with this Git folder: only the expected files, and every commit they name
 *  is on a branch or tag, or in a branch's own log. */
async function isOnlyRecord(ctx, dir, gitDir) {
  const files = []
  const expected = (folder, under) =>
    readdirSync(folder, { withFileTypes: true }).every((f) => {
      const name = under + f.name
      if (f.isDirectory()) return RECORD_FOLDERS.test(name) && expected(join(folder, f.name), `${name}/`)
      return files.push(name), f.isFile() && RECORD_FILES.test(name)
    })
  if (!isRealFolder(gitDir) || !expected(gitDir, '') || !files.includes('index')) return false
  const text = ['logs/HEAD', 'ORIG_HEAD', 'REBASE_HEAD'].filter((f) => files.includes(f)).map((f) => readFileSync(join(gitDir, f), 'utf8'))
  // A log line starts with the commit before and the commit after; the other files are one commit.
  const named = text.flatMap((t) => t.split('\n')).flatMap((l) => /^([0-9a-f]{40,64})(?: ([0-9a-f]{40,64}))?/.exec(l)?.slice(1) ?? []).filter((o) => o && !/^0+$/.test(o))
  const safe = new Set((await gitIn(ctx, dir, 'rev-list', '--branches', '--remotes', '--tags')).split(/\s+/))
  if (named.every((o) => safe.has(o))) return true
  for (const o of (await gitIn(ctx, dir, 'log', '-g', '--format=%H', '--branches').catch(() => '')).split(/\s+/)) safe.add(o)
  return named.every((o) => safe.has(o))
}

/** Can Git vouch for what is in a workspace? Not when it was told not to look at a tracked file
 *  (skip-worktree or assume-unchanged), or with a repository inside it. */
export async function isVouchedFor(ctx, dir) {
  if (!(await isOnlyRecord(ctx, dir, (await gitIn(ctx, dir, 'rev-parse', '--absolute-git-dir')).trim()))) return false
  return !(await gitIn(ctx, dir, 'ls-files', '-v', '-s')).split('\n').some((l) => /^[a-zS] /.test(l) || /^. 160000 /.test(l))
}

/** The same for a workspace whose folder is gone, with nothing staged. */
async function isBareRecord(ctx, repo, path) {
  const root = join((await gitIn(ctx, repo.path, 'rev-parse', '--path-format=absolute', '--git-common-dir')).trim(), 'worktrees')
  const dir = readdirSync(root).map((d) => join(root, d)).find((d) => existsSync(join(d, 'gitdir')) && slashes(readFileSync(join(d, 'gitdir'), 'utf8').trim()) === `${slashes(path)}/.git`)
  return Boolean(dir) && (await isOnlyRecord(ctx, repo.path, dir)) && ok(ctx.exec('git', [...GIT_CONFIG, `--git-dir=${dir}`, 'diff-index', '--cached', '--quiet', 'HEAD']))
}

/** The card's cell for a workspace's uncommitted files. The attached list names every one. */
function filesCell({ saved, name, nowhere, looksSafe }, base) {
  if (!saved) return 'None to copy'
  if (looksSafe) return `${saved}, all also on ${base || 'main'} or in a commit`
  if (saved > 1) return `${saved}, such as \`${name}\``
  return `1, \`${name}\`, ${nowhere ? 'found nowhere else' : 'not in a commit'}`
}

const shortDay = (ms) => `${new Date(ms).getDate()} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][new Date(ms).getMonth()]}`

/** The same for why a chat is listed. */
function chatWhy(numbers, lastActivityAt) {
  if (!numbers.length) return `Quiet since ${shortDay(lastActivityAt)}`
  const links = numbers.slice(0, MAX_LINKS).map((n, i) => `[${i ? 'item' : 'Item'} ${n}](item:${n})`).join(', ')
  return `${links}${numbers.length > MAX_LINKS ? ` and ${numbers.length - MAX_LINKS} more` : ''} ${numbers.length === 1 ? 'is' : 'are'} closed`
}

const MAX_LINKS = 3
/** Why a finished chat is listed, with links to the items the owner can open to check it. */
function itemsClosed(numbers) {
  const links = numbers.slice(0, MAX_LINKS).map((n) => `[item ${n}](item:${n})`).join(', ')
  const more = numbers.length > MAX_LINKS ? ` and ${numbers.length - MAX_LINKS} more` : ''
  return `${numbers.length === 1 ? 'its item is' : `its ${numbers.length} items are`} closed (${links}${more})`
}

/** The link for a repository's name at the end of a row, when it is on GitHub. */
const repoLink = (repo) => (repo?.github ? [[repo.name, repoUrl(repo.github)]] : [])
const mergedLinks = (repo, pr) => (pr ? [[`pull request ${pr.number}`, pullUrl(repo.github, pr.number)]] : repo.github ? [[repo.base, branchUrl(repo.github, repo.base)]] : [])

// ---- one finder per kind ----
// Each takes the context and, for a second look, the row it is about. It returns the rows that are
// leftovers now. `print` holds everything the owner's yes relied on: if it differs later, the row is
// skipped. `aside` adds a named line to the "left alone" notes.
const repoOf = (ctx, row) => (row ? ctx.clear.filter((r) => r.id === row.target.repo) : ctx.clear)

/** One walk of the workspaces, shared by the clean rows and the uncommitted ones. A second look passes
 *  its row, and a link, a terminal or a chat that showed up since the card comes back as `hold`. */
function workspaceScan(ctx, row) {
  ctx._scans = ctx._scans ?? new Map()
  const key = row?.key ?? '*'
  if (!ctx._scans.has(key)) ctx._scans.set(key, scanWorkspaces(ctx, row))
  return ctx._scans.get(key)
}

async function scanWorkspaces(ctx, row) {
  const terminals = await orca(ctx, 'terminal', 'list', '--limit', '1000')
  const auto = await orca(ctx, 'workspace', 'cleanup', 'preview').then((r) => new Set(r.rows.filter((x) => x.evaluation?.action === 'delete').map((x) => x.worktreeId)), () => new Set())
  const inUse = await withDbs(ctx.dataDir, ['agent-session-domain.db', 'bot-items.sqlite', 'orchestration.db'], (sessions, items, orch) => {
    const open = new Set(items.all("select chat_id c from items where status not in ('done','canceled') and chat_id is not null").map((r) => plain(r.c)))
    const chats = sessions.all("select session_id id, json_extract(record_json,'$.location.workspaceId') w from agent_session_records")
    const working = orch.all("select worktree_id w from worker_dispatches where worktree_id is not null and state not in ('succeeded','failed','stopped','abandoned')")
    return new Set([...chats.filter((c) => open.has(c.id)).map((c) => c.w), ...working.map((r) => r.w)])
  })
  const out = []
  const now = row ? (await orca(ctx, 'worktree', 'list', '--limit', '1000')).worktrees.filter((w) => w.identity?.executionHostId === 'local') : ctx.worktrees
  for (const w of now) {
    if (w.isMainWorktree || w.isBare || !ID.test(w.repoId) || !existsSync(join(w.path, '.git')) || (row && row.target.id !== w.id)) continue
    if (!workspaceIsOpen(ctx, w.id) || !(w.lastActivityAt < ctx.midnight) || w.isPinned) continue
    // In use, a clean workspace is simply not a leftover. An uncommitted one on a second look stays, with the reason.
    const using = inUse.has(w.id)
    if (using && row?.kind !== 'unsaved') continue
    const repo = ctx.repos.find((r) => r.id === w.repoId)
    const status = await gitIn(ctx, w.path, ...STATUS_ARGS).catch((e) => {
      if (row || !e.unread) throw e
      ctx.aside('quiet workspaces with a folder that could not be read', tidy(w.path.split(/[\\/]/).filter(Boolean).at(-1)))
      return null
    })
    if (status === null) continue
    const parsed = parseStatus(status)
    const dirty = parsed.bad || parsed.entries.some((e) => e.xy !== '!!')
    const name = tidy(w.path.split(/[\\/]/).filter(Boolean).at(-1))
    if (!dirty) {
      if (using) continue
      if (!(await isVouchedFor(ctx, w.path))) {
        if (!row) ctx.aside('quiet workspaces Git cannot vouch for: a tracked file it was told not to check, a submodule, an unfinished merge, or commits on no branch', name)
        continue
      }
      const ignored = parsed.entries.map((e) => e.path)
      const other = ignored.filter((f) => !REBUILT.test(f))
      const oid = (await gitIn(ctx, w.path, 'rev-parse', 'HEAD')).trim()
      const branch = await gitIn(ctx, w.path, 'symbolic-ref', '--short', 'HEAD').then((s) => s.trim(), () => null)
      const contained = Boolean(repo?.base) && (await isAncestor(ctx, repo, oid))
      if (!branch && !contained) {
        if (!row) ctx.aside('quiet workspaces whose commits are on no branch', name)
        continue
      }
      // Pull requests are asked for only where the whole repository may be looked at.
      const pr = !contained && repo?.base && !repo.hidden ? mergedPr(await (row ? pullRequests(ctx, repo, '--state', 'all', '--head', branch) : ctx.prs(repo)).catch(() => null), repo, oid) : null
      // Any link stays unoffered. Git and Orca follow a junction on Windows, so this path never removes one.
      if (!(await isSelfContained(w.path))) {
        if (!row) ctx.aside('quiet workspaces with a link to somewhere else or a second repository inside, or a folder that could not be read', name)
        continue
      }
      const live = terminals.terminals.filter((t) => t.worktreeId === w.id).length
      const merged = contained || Boolean(pr)
      const lose = [other.length && `${other.length} ignored file${other.length === 1 ? '' : 's or folders'} (${other.slice(0, 3).map(tidy).join(', ')}${other.length > 3 ? ', …' : ''})`, live && `${live} open terminal${live === 1 ? '' : 's'} would be stopped`].filter(Boolean).join('; ')
      out.push({ kind: 'workspace', key: `workspace:${w.id}`, where: repo?.name ?? 'other', what: `Workspace ${name}${repo ? ` in ${repo.name}` : ''}`, why: `quiet since ${day(w.lastActivityAt)}, nothing uncommitted, ${pr ? `merged in pull request ${pr.number}` : merged ? 'merged' : 'not proven merged'}${auto.has(w.id) ? '; Orca’s own cleanup is about to remove it' : ''}`, links: { what: repoLink(repo), why: pr ? mergedLinks(repo, pr) : [] }, repoUrl: repo?.github && repoUrl(repo.github), lose, safe: merged && !other.length && !live, print: [oid, branch ?? '', w.lastActivityAt, live, ...ignored.sort()], target: { id: w.id, path: w.path } })
      continue
    }
    if (row?.kind === 'unsaved') {
      const openTerm = (terminals.terminals ?? []).some((t) => t.worktreeId === w.id)
      const hold = outsideLink(w.path) || (using ? 'a chat or a worker is using it' : openTerm ? 'an open terminal is using it' : '')
      if (hold) {
        out.push({ ...row, hold })
        continue
      }
    }
    // Before the file list. A link is not a file Git can hash, and the owner should see that reason.
    const blocked = row ? null : outsideLink(w.path)
    if (blocked) {
      ctx.aside(blocked.startsWith('there is a second') ? 'quiet workspaces with uncommitted changes and a second Git repository inside' : 'quiet workspaces with a junction or symlink that leads outside', name)
      continue
    }
    if (!(await isVouchedFor(ctx, w.path).catch(() => false))) {
      if (!row) ctx.aside('quiet workspaces Git cannot vouch for: a tracked file it was told not to check, a submodule, an unfinished merge, or commits on no branch', name)
      continue
    }
    const oid = (await gitIn(ctx, w.path, 'rev-parse', 'HEAD')).trim()
    const branch = await gitIn(ctx, w.path, 'symbolic-ref', '--short', 'HEAD').then((s) => s.trim(), () => null)
    const contained = Boolean(repo?.base) && (await isAncestor(ctx, repo, oid))
    if (!branch && !contained) {
      if (!row) ctx.aside('quiet workspaces whose commits are on no branch', name)
      continue
    }
    const unread = (label) => {
      if (!row) ctx.aside(label, name)
    }
    if (parsed.bad) {
      unread('quiet workspaces with uncommitted changes that could not be read')
      continue
    }
    let planned
    try {
      planned = await inspect(ctx, w.path, repo, parsed.entries)
    } catch {
      unread('quiet workspaces with uncommitted changes that could not be read')
      continue
    }
    if (planned.tooBig) {
      unread('quiet workspaces with more uncommitted files than can be copied')
      continue
    }
    if (planned.unmerged || planned.files.some((f) => f.save && (f.odd || f.missing || !f.sha))) {
      unread('quiet workspaces with uncommitted changes that could not be read')
      continue
    }
    const openTerm = (terminals.terminals ?? []).some((t) => t.worktreeId === w.id)
    const hold = using ? 'a chat or a worker is using it' : openTerm ? 'an open terminal is using it' : ''
    if (!row && hold) {
      if (openTerm) ctx.aside('quiet workspaces with uncommitted changes and an open terminal', name)
      continue
    }
    const sum = summary(planned.files)
    const full = summary(planned.files, { all: true })
    const saved = planned.files.filter((f) => f.save && f.sha).map((f) => ({ path: f.path, sha: f.sha, index: f.index || '' }))
    const since = `quiet since ${day(w.lastActivityAt)}. ${sum.text} The branch stays`
    out.push({
      kind: 'unsaved',
      key: `unsaved:${w.id}`,
      where: repo?.name ?? 'other',
      what: `Workspace ${name}${repo ? ` in ${repo.name}` : ''}`,
      why: since,
      detail: `quiet since ${day(w.lastActivityAt)}. ${full.text} The branch stays`,
      links: { what: repoLink(repo) },
      repoUrl: repo?.github && repoUrl(repo.github),
      lose: sum.lose,
      cell: { files: filesCell(sum, repo?.base), safe: sum.looksSafe },
      safe: false,
      print: [oid, branch ?? '', w.lastActivityAt, ...finger(planned.files)],
      ...(hold ? { hold } : {}),
      target: { id: w.id, path: w.path, dir: repo?.path, branch, files: saved }
    })
  }
  return out
}

const finders = {
  async chat(ctx, row) {
    const items = await chatItems(ctx)
    const busy = await busyChats(ctx)
    const names = ctx.listed.map((b) => b.name.toLowerCase())
    const out = []
    for (const b of ctx.listed.filter((x) => ctx.kept.has(x.id) && (!row || row.target.bot === x.name))) {
      if (names.filter((n) => n === b.name.toLowerCase()).length > 1) continue // the command takes a name
      const { chats } = await orca(ctx, 'bot', 'chats', '--bot', b.name)
      for (const c of chats) {
        // Orca prints chat text here. Only the id, the time and the title are kept.
        const id = plain(String(c.id).replace(/^chat:/, ''))
        if (c.closed !== false || c.home !== false || c.self !== false || !ID.test(String(c.id)) || ctx.places.get(id) !== b.id) continue
        const { open = 0, closed = [] } = items.get(id) ?? {}
        // A chat whose items are all closed is finished, however lately it was used. One that never had
        // an item has nothing to say so, and waits until it has been quiet since yesterday.
        if (open || (!closed.length && !(c.lastActivityAt < ctx.midnight))) continue
        if (busy.has(id)) {
          if (!row) {
            const title = typeof c.title === 'string' && c.title !== 'null' && !mentions(c.title, ctx.privateWords) ? tidy(c.title).slice(0, 60).trim() : ''
            const what = `Chat ${id.slice(0, 8)} of ${tidy(b.name)}${title ? ` "${title}"` : ''}`
            const reasons = [...new Set(busy.get(id))]
            ctx.aside('chats that are working or still owed an answer', what)
            ctx.leftOpen.push({ what, why: [...reasons, ...(closed.length ? [itemsClosed(closed)] : [])].join(' '), items: closed.map((number) => ({ number, link: `item:${number}` })) })
          }
          continue
        }
        // A title that names a private bot is left off; the row stays.
        const title = typeof c.title === 'string' && c.title !== 'null' && !mentions(c.title, ctx.privateWords) ? tidy(c.title).slice(0, 60).trim() : ''
        out.push({ kind: 'chat', key: `chat:${id}`, where: tidy(b.name), what: `Chat ${id.slice(0, 8)} of ${tidy(b.name)}${title ? ` "${title}"` : ''}`, why: closed.length ? itemsClosed(closed) : `quiet since ${day(c.lastActivityAt)}, no item`, safe: true, print: [c.lastActivityAt, ...closed], target: { id: String(c.id), bot: b.name }, cell: { name: title || `Chat ${id.slice(0, 8)}`, why: chatWhy(closed, c.lastActivityAt) } })
      }
    }
    return out
  },

  async missing(ctx, row) {
    const out = []
    for (const repo of repoOf(ctx, row)) {
      for (const block of (await gitIn(ctx, repo.path, 'worktree', 'list', '--porcelain')).replaceAll('\r', '').split('\n\n')) {
        const field = (k) => block.split('\n').find((l) => l === k || l.startsWith(`${k} `))?.slice(k.length + 1)
        const path = field('worktree')
        // A folder on a drive that is not there now is not gone.
        if (!path || field('prunable') === undefined || field('locked') !== undefined || existsSync(path) || !existsSync(parse(path).root)) continue
        const head = field('HEAD')
        if (!workspaceIsOpen(ctx, ctx.worktrees.find((w) => slashes(w.path) === slashes(path))?.id ?? `${repo.id}::${path}`)) continue
        const recordName = `${tidy(path.split(/[\\/]/).filter(Boolean).at(-1))} in ${repo.name}`
        if (!(await isBareRecord(ctx, repo, path).catch(() => false))) {
          ctx.aside('workspace records that hold more than the record, such as staged changes, a submodule or commits on no branch, or could not be read', recordName)
          continue
        }
        // With no branch, the record may be all that holds its commits.
        if (!field('branch') && !(repo.base && (await isAncestor(ctx, repo, head)))) {
          ctx.aside('workspace records whose commits are on no branch', recordName)
          continue
        }
        out.push({ kind: 'missing', key: `missing:${repo.id}:${slashes(path)}`, where: repo.name, what: `Record of ${tidy(path.split(/[\\/]/).at(-1))} in ${repo.name}`, why: 'its folder is gone', links: { what: repoLink(repo) }, repoUrl: repo.github && repoUrl(repo.github), safe: true, print: [head, field('branch') ?? ''], target: { repo: repo.id, dir: repo.path, path } })
      }
    }
    return out
  },

  async branch(ctx, row) {
    const out = []
    for (const repo of repoOf(ctx, row).filter((r) => r.base)) {
      const prs = await (row ? pullRequests(ctx, repo, '--state', 'all', '--head', row.target.name) : ctx.prs(repo)).catch(() => null)
      const inBase = new Set((await gitIn(ctx, repo.path, 'for-each-ref', `--merged=refs/remotes/origin/${repo.base}`, '--format=%(objectname)', 'refs/heads')).split(/\s+/).filter(Boolean))
      // Only for a new card, and only to what is on GitHub at this very commit.
      const heads = !row && repo.github ? await gitIn(ctx, repo.path, 'ls-remote', '--heads', 'origin').then((s) => new Set(s.split('\n').map((l) => l.trim())), () => new Set()) : new Set()
      for (const b of await localBranches(ctx, repo)) {
        if (b.used || lasting(repo, b.name) || !BRANCH.test(b.name) || (row && b.name !== row.target.name)) continue
        if (prs?.some((p) => p.state === 'OPEN' && p.headRefName === b.name)) continue
        const pr = mergedPr(prs, repo, b.oid)
        if (!pr && !inBase.has(b.oid)) {
          ctx.aside('local branches not proven merged', `\`${b.name}\` in ${repo.name}`)
          continue
        }
        out.push({ kind: 'branch', key: `branch:${repo.id}:${b.name}`, where: repo.name, what: `\`${b.name}\` in ${repo.name}`, why: pr ? `merged in pull request ${pr.number}` : `in ${repo.base}`, links: { what: [...(heads.has(`${b.oid}\trefs/heads/${b.name}`) ? [[`\`${b.name}\``, branchUrl(repo.github, b.name), true]] : []), ...repoLink(repo)], why: mergedLinks(repo, pr) }, repoUrl: repo.github && repoUrl(repo.github), safe: true, print: [b.oid], target: { repo: repo.id, dir: repo.path, name: b.name, oid: b.oid } })
      }
    }
    return out
  },

  async remote(ctx, row) {
    const out = []
    const seen = new Set()
    for (const repo of repoOf(ctx, row).filter((r) => r.base && r.github)) {
      if (seen.has(repo.github.toLowerCase())) continue
      seen.add(repo.github.toLowerCase())
      // Read again each time: the address may have changed since the card.
      if ((await addresses(ctx, repo.path)).github !== repo.github) continue
      const branches = await localBranches(ctx, repo) // first: when it stops, nothing else has been started
      const [me, prs, refs] = await Promise.all([
        ctx.me(),
        row ? Promise.all([pullRequests(ctx, repo, '--state', 'all', '--head', row.target.name), pullRequests(ctx, repo, '--state', 'open', '--base', row.target.name)]).then((x) => x.flat()) : ctx.prs(repo),
        gitIn(ctx, repo.path, 'ls-remote', '--heads', 'origin', ...(row ? [`refs/heads/${row.target.name}`] : []))
      ])
      const local = new Map(branches.map((b) => [b.name, b]))
      for (const line of refs.split('\n').filter(Boolean)) {
        const [oid, ref] = line.trim().split('\t')
        const name = ref.replace(/^refs\/heads\//, '')
        if (lasting(repo, name) || !BRANCH.test(name) || (row && name !== row.target.name)) continue
        if (prs.some((p) => p.state === 'OPEN' && ((p.headRefName === name && !p.isCrossRepository) || p.baseRefName === name))) continue
        const here = local.get(name)
        const pr = mergedPr(prs, repo, oid)
        // Only the owner's own pull request says the branch is theirs.
        if (!pr || pr.isCrossRepository || pr.headRefName !== name || pr.author?.login !== me || here?.used || (here && here.oid !== oid)) {
          ctx.aside('branches on GitHub not proven merged and yours', `\`${name}\` on GitHub in ${repo.name}`)
          continue
        }
        out.push({ kind: 'remote', key: `remote:${repo.github.toLowerCase()}:${name}`, where: repo.name, what: `\`${name}\` on GitHub in ${repo.name}`, why: `merged in pull request ${pr.number}`, links: { what: [[`\`${name}\``, branchUrl(repo.github, name), true], ...repoLink(repo)], why: mergedLinks(repo, pr) }, repoUrl: repoUrl(repo.github), safe: true, print: [oid], target: { repo: repo.id, dir: repo.path, name, oid } })
      }
    }
    return out
  },

  async worker(ctx, row) {
    const states = new Map()
    for (let cursor, i = 0; i < 50; i += 1) {
      const page = await orca(ctx, 'orchestration', 'worker-list', '--limit', '100', ...(cursor ? ['--cursor', cursor] : []))
      for (const w of page.workers) states.set(w.dispatchId, w)
      if (!page.nextCursor || page.nextCursor === cursor) break
      cursor = page.nextCursor
    }
    const rows = await withDbs(ctx.dataDir, ['orchestration.db'], (db) =>
      db.all("select w.dispatch_id id, w.state, w.updated_at at, t.retained_reason why, t.ownership_state own from worker_dispatches w join worker_terminal_resources t on t.owner_dispatch_id = w.dispatch_id")
    )
    const out = []
    for (const w of rows) {
      const live = states.get(w.id)
      const at = Date.parse(`${String(w.at).replace(' ', 'T').replace(/Z$/, '')}Z`)
      if (!live || !ID.test(w.id) || !isOpenTo(ctx, ctx.dispatchOwner.get(w.id)) || !SETTLED.includes(w.state) || live.state !== w.state || !['retained', 'reclaimable'].includes(live.terminalState) || !(at < ctx.midnight) || (row && row.target.id !== w.id)) continue
      const bot = ctx.kept.get(ctx.dispatchOwner.get(w.id))?.name
      if (w.own !== 'owned' || w.why === 'user_requested') {
        ctx.aside('worker terminals someone chose to keep open', `Worker ${w.id}${bot ? ` of ${tidy(bot)}` : ''}`)
        continue
      }
      out.push({ kind: 'worker', key: `worker:${w.id}`, where: tidy(bot ?? 'your own chats'), what: `Worker ${w.id}${bot ? ` of ${tidy(bot)}` : ''}`, why: `finished on ${day(at)}`, safe: true, print: [w.state, live.terminalState, w.at], target: { id: w.id } })
    }
    return out
  },

  async workspace(ctx, row) {
    return (await workspaceScan(ctx, row)).filter((r) => r.kind === 'workspace')
  },

  async unsaved(ctx, row) {
    return (await workspaceScan(ctx, row)).filter((r) => r.kind === 'unsaved')
  },

  async item(ctx, row) {
    const { items } = await readItems(ctx.dataDir, ctx.kept)
    const open = openItems(items.filter((i) => i.botId !== ctx.selfId), ctx.now)
    const stuck = stuckItems(open, checkup(open, [...ctx.kept.keys()], ctx.now, []), ctx.now)
    return stuck
      .filter((s) => ctx.kept.get(s.bot)?.listed && (!row || row.target.number === s.number))
      .map((s) => {
        const at = open.find((i) => i.number === s.number).lastActivityAt
        const bot = ctx.kept.get(s.bot).name
        return { kind: 'item', key: `item:${s.number}`, where: tidy(bot), what: `Item ${s.number} of ${tidy(bot)}`, links: { what: [[`Item ${s.number}`, `item:${s.number}`]] }, why: `${s.status.replaceAll('_', ' ')}, untouched for ${s.days} day${s.days === 1 ? '' : 's'}`, safe: false, print: [s.status, at], target: { number: s.number, bot } }
      })
  },

  async automation(ctx, row) {
    const out = []
    for (const a of row ? (await orca(ctx, 'automations', 'list')).automations : ctx.automations) {
      const bot = ctx.kept.get(a.bot?.botId)
      if (!bot || a.enabled !== true || !ID.test(a.id) || (row && row.target.id !== a.id)) continue
      const { runs } = await orca(ctx, 'automations', 'runs', '--id', a.id)
      const last = [...runs].sort((x, y) => y.createdAt - x.createdAt).slice(0, 3)
      const failing = last.length === 3 && last.every((r) => /fail|error/i.test(String(r.status)))
      const why = !bot.listed ? 'its bot no longer exists' : failing ? 'its last 3 runs failed' : !runs.length && !a.once && a.createdAt < ctx.now - 7 * DAY_MS ? 'it has never run' : null
      if (why) out.push({ kind: 'automation', key: `automation:${a.id}`, where: tidy(bot.name), what: `Automation ${a.id.slice(0, 8)} of ${tidy(bot.name)}`, why, safe: false, print: [a.updatedAt, why], target: { id: a.id } })
    }
    return out
  },

  async pr(ctx, row) {
    const out = []
    const seen = new Set()
    for (const repo of repoOf(ctx, row).filter((r) => r.github)) {
      if (seen.has(repo.github.toLowerCase())) continue
      seen.add(repo.github.toLowerCase())
      const me = await ctx.me()
      for (const p of (row ? await pullRequests(ctx, repo, '--state', 'open') : await ctx.prs(repo)).filter((x) => x.state === 'OPEN' && x.author?.login === me)) {
        if (!(Date.parse(p.updatedAt) < ctx.now - PR_QUIET_DAYS * DAY_MS) || (row && row.target.number !== p.number)) continue
        out.push({ kind: 'pr', key: `pr:${repo.github.toLowerCase()}:${p.number}`, where: repo.name, what: `Pull request ${p.number} in ${repo.name}`, links: { what: [[`Pull request ${p.number}`, pullUrl(repo.github, p.number)], ...repoLink(repo)] }, repoUrl: repoUrl(repo.github), why: `last updated on ${day(Date.parse(p.updatedAt))}`, safe: false, print: [p.updatedAt, p.headRefOid], target: { repo: repo.id, github: repo.github, number: p.number } })
      }
    }
    return out
  }
}
const LABELS = { chat: 'bot chats', missing: 'workspace records', branch: 'local branches', remote: 'branches on GitHub', worker: 'worker terminals', workspace: 'workspaces', unsaved: 'workspaces with uncommitted changes', item: 'stuck items', automation: 'automations', pr: 'pull requests' }
const NAME_CAP = 40

function namedTail(names) {
  const shown = names.slice(0, NAME_CAP)
  const extra = names.length - shown.length
  return shown.length ? `: ${shown.join(', ')}${extra ? `, and ${extra} more` : ''}` : ''
}

const pad = (n) => String(n).padStart(2, '0')
function day(ms) {
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
export { day }

function prepare(ctx) {
  const prs = new Map()
  let me
  const asides = new Map()
  const aside = (label, name) => {
    const row = asides.get(label) ?? { n: 0, names: [] }
    row.n += 1
    if (name && !row.names.includes(name) && !mentions(name, ctx.privateWords ?? [])) row.names.push(name)
    asides.set(label, row)
  }
  return Object.assign(ctx, {
    asides,
    leftOpen: [],
    _scans: new Map(),
    _blobs: new Map(),
    aside,
    prs: (repo) => prs.get(repo.id) ?? prs.set(repo.id, pullRequests(ctx, repo, '--state', 'all')).get(repo.id),
    me: () => (me ??= ctx.exec('gh', ['api', 'user', '--hostname', 'github.com', '--jq', '.login']).then((s) => s.trim() || Promise.reject(new Error('shape'))))
  })
}

/** Last net: a row that names a private bot anywhere is dropped. */
const unnamed = (ctx, rows) => rows.filter((r) => !mentions(JSON.stringify([r.what, r.why, r.detail ?? '', r.lose ?? '', r.cell ?? '', r.where, r.target, r.links ?? '', r.repoUrl ?? '']), ctx.privateWords))

/** Every leftover now, with notes on what is left alone. A kind that cannot be read is noted, never guessed. */
export async function findAll(ctx) {
  prepare(ctx)
  const notes = []
  const found = await Promise.all(
    Object.entries(finders).map(([kind, find]) =>
      find(ctx).catch(() => {
        notes.push(`Not checked: ${LABELS[kind]}.`)
        return []
      })
    )
  )
  for (const [label, row] of ctx.asides) notes.push(`${row.n} ${label}${namedTail(row.names)}.`)
  let stashes = 0
  for (const r of ctx.clear) stashes += (await gitIn(ctx, r.path, 'stash', 'list', '--format=%H').catch(() => '')).split('\n').filter(Boolean).length
  if (stashes) notes.push(`${stashes} stash${stashes === 1 ? '' : 'es'}. A stash is shared by every checkout, so none is ever offered.`)
  const gone = ctx.folders.filter((f) => ctx.kept.has(f.id) && !ctx.kept.get(f.id).listed)
  if (gone.length) notes.push(`${gone.length} folder${gone.length === 1 ? '' : 's'} of bots no longer listed${namedTail(gone.map((f) => tidy(f.name)))}. They hold a bot's memory, so they are yours to deal with.`)
  const hidden = ctx.repos.filter((r) => r.hidden)
  if (hidden.length) notes.push(`${hidden.length} of ${ctx.repos.length} repositories, because whose work is in them cannot be told${namedTail(hidden.filter((r) => !r.private).map((r) => r.name))}.`)
  const split = ctx.repos.filter((r) => !r.hidden && r.split)
  if (split.length) notes.push(`Branches and pull requests of ${split.length} repositor${split.length === 1 ? 'y' : 'ies'} that push${split.length === 1 ? 'es' : ''} to another address than they are read from${namedTail(split.map((r) => r.name))}.`)
  const baseless = ctx.clear.filter((r) => !r.base)
  if (baseless.length) notes.push(`Branches of ${baseless.length} repositor${baseless.length === 1 ? 'y' : 'ies'} with no known default branch on GitHub${namedTail(baseless.map((r) => r.name))}.`)
  notes.push('Not looked at: other terminals, proof folders, chat attachments, open ports, browser tabs, reminders and cloud deployments.')
  return { rows: unnamed(ctx, found.flat()), notes, leftOpen: ctx.leftOpen }
}

/** The row as it is now, or null when it is no longer a leftover. */
export async function findAgain(ctx, row) {
  prepare(ctx)
  return unnamed(ctx, await finders[row.kind](ctx, row)).find((r) => r.key === row.key) ?? null
}
