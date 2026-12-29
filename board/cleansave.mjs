// Copying a workspace's uncommitted files, checking the copies, and removing the folder without
// following a junction or a symlink. Listing, copying and checking happen here. No model reads a file.
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, existsSync, lstatSync, readlinkSync, readdirSync, realpathSync, renameSync, rmdirSync, unlinkSync } from 'node:fs'
import { copyFile, mkdir, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { plain, result, withDbs } from './collectread.mjs'

/** Folders a project rebuilds with one command: the same ones the clean workspace path leaves behind.
 *  build, dist, coverage and the rest are copied, because they can be the only copy. */
const REBUILD_SEG = new Set(['node_modules', '__pycache__', '.pytest_cache'])
/** The rebuilt folder that holds this path, with a trailing slash, or '' when nothing here is rebuilt.
 *  A file that only has such a name is not a folder, and is kept. */
export function rebuildRoot(rel) {
  const raw = slashes(rel)
  const parts = raw.split('/').filter(Boolean)
  const at = parts.findIndex((p, i) => REBUILD_SEG.has(p) && (i < parts.length - 1 || raw.endsWith('/')))
  return at < 0 ? '' : `${parts.slice(0, at + 1).join('/')}/`
}
export const rebuildable = (rel) => rebuildRoot(rel) !== ''
/** More than this is not copied, and the workspace stays. */
export const MAX_FILES = 2000
export const MAX_BYTES = 500 * 1024 * 1024
/** One status listing for the card and for the check just before a folder is removed. `-z` keeps real names. */
export const STATUS_ARGS = ['status', '--porcelain=v1', '-z', '--ignored', '--untracked-files=normal', '--ignore-submodules=none']

const leaf = (p) => p.split(/[\\/]/).filter(Boolean).at(-1) ?? 'workspace'
const slashes = (p) => p.replaceAll('\\', '/')
// Without long paths, Git on Windows leaves a deep folder out of its list and still exits with 0.
export const GIT_CONFIG = ['-c', 'core.longpaths=true', '-c', 'core.fsmonitor=false', '-c', 'core.untrackedCache=false']
const gitArgs = (dir, args) => [...GIT_CONFIG, '-C', dir, ...args]
const git = (ctx, dir, args) => ctx.exec('git', gitArgs(dir, args))

export function hashFile(path) {
  const hash = createHash('sha256')
  return pipeline(createReadStream(path), hash).then(() => hash.digest('hex'))
}

/** True when this link's target is not inside the workspace. A link that cannot be read counts as yes:
 *  a removal that is not sure stays put. A dangling link points at nothing, so it is not outside. */
export function leavesWorkspace(root, linkPath) {
  let target
  try {
    target = readlinkSync(linkPath)
  } catch {
    return true
  }
  const abs = isAbsolute(target) ? target : resolve(dirname(linkPath), target)
  let real
  try {
    real = realpathSync(abs)
  } catch {
    return false
  }
  let base
  try {
    base = realpathSync(root)
  } catch {
    return true
  }
  const rel = relative(base, real)
  return rel !== '' && (rel.startsWith('..') || isAbsolute(rel))
}

/** A sentence when a link leads outside, a second Git repository is inside, or the tree cannot be walked.
 *  Null when removal may look. */
export function outsideLink(root) {
  let own
  try {
    own = lstatSync(root)
  } catch {
    return 'the workspace could not be read'
  }
  if (own.isSymbolicLink()) return 'the workspace folder is itself a link'
  if (!own.isDirectory()) return 'the workspace is not a folder'
  const stack = [root]
  while (stack.length) {
    const dir = stack.pop()
    let all
    try {
      all = readdirSync(dir, { withFileTypes: true })
    } catch {
      return 'a folder in the workspace could not be read'
    }
    for (const f of all) {
      const p = join(dir, f.name)
      // Its commits may be nowhere else, whether or not the folder around it is ignored.
      if (dir !== root && f.name.toLowerCase() === '.git') return `there is a second Git repository inside (${slashes(relative(root, dir))})`
      if (f.isSymbolicLink()) {
        if (leavesWorkspace(root, p)) return `a junction or symlink leads outside the workspace (${slashes(relative(root, p))})`
      } else if (f.isDirectory()) stack.push(p)
      else if (!f.isFile()) return `something in the workspace is not a file or a folder (${f.name})`
    }
  }
  return null
}

/** Deletes the folder. A link is removed as a link and never followed. An outside link deletes nothing. */
export function removeTree(root) {
  const why = outsideLink(root)
  if (why) return { ok: false, reason: why }
  const rm = (dir) => {
    for (const f of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, f.name)
      if (f.isSymbolicLink()) {
        unlinkSync(p)
        continue
      }
      if (f.isDirectory()) rm(p)
      else unlinkSync(p)
    }
    rmdirSync(dir)
  }
  rm(root)
  return { ok: true }
}

const okPath = (path) => {
  const p = slashes(path)
  if (!p || p.startsWith('/') || /^[a-zA-Z]:/.test(p) || p.split('/').includes('..')) return ''
  return p
}

/** `git status --porcelain=v1 -z` records, so a name Git would quote stays the real path. A rename keeps
 *  the new name, the file that is still in the folder. Anything unexpected is refused. */
export function parseStatus(text) {
  const parts = String(text).split('\0')
  if (parts.at(-1) === '') parts.pop()
  const entries = []
  for (let i = 0; i < parts.length; i += 1) {
    const rec = parts[i]
    if (rec.length < 4 || rec[2] !== ' ') return { bad: true, entries: [] }
    const xy = rec.slice(0, 2)
    const path = okPath(rec.slice(3))
    if (!path) return { bad: true, entries: [] }
    entries.push({ xy, path })
    // The old name follows as a field of its own.
    if (/[RC]/.test(xy)) i += 1
  }
  return { bad: false, entries }
}

/** Git names a new or ignored folder, not what is in it. This names each file, and each rebuilt folder
 *  as one. Null when there are too many to copy. */
function expand(root, entries) {
  const folder = (e) => (e.xy === '??' || e.xy === '!!') && e.path.endsWith('/') && !rebuildRoot(e.path)
  const out = entries.filter((e) => !folder(e))
  const seen = new Set(out.map((e) => e.path))
  const walk = (xy, rel) => {
    for (const f of readdirSync(join(root, rel), { withFileTypes: true })) {
      if (out.length > MAX_FILES * 2) return
      const path = `${rel}${f.name}${f.isDirectory() ? '/' : ''}`
      if (f.isDirectory() && !REBUILD_SEG.has(f.name)) walk(xy, path)
      else if (!seen.has(path)) (seen.add(path), out.push({ xy, path }))
    }
  }
  // Ignored first: a file in a new folder that is ignored there is listed as ignored.
  for (const e of entries.filter(folder).sort((a, b) => a.xy.localeCompare(b.xy))) walk(e.xy, e.path)
  return out.length > MAX_FILES * 2 ? null : out
}

/** One record per path: what would be copied, and what would be lost because a project rebuilds it. */
export function plan(entries) {
  if (entries.some((e) => e.xy.includes('U'))) return { unmerged: true, files: [] }
  const map = new Map()
  for (const e of entries) {
    // One line for a cache. Listing every file under node_modules would copy nothing and fill the card.
    const collapsed = e.xy === '!!' || e.xy === '??' ? rebuildRoot(e.path) : ''
    const path = collapsed || e.path
    const cur = map.get(path) ?? { path, kinds: [], save: false, lose: false, deleted: false, staged: false }
    if (collapsed) {
      cur.kinds.push('ignored')
      cur.lose = true
      map.set(path, cur)
      continue
    }
    if (e.xy === '!!') {
      cur.kinds.push('ignored')
      cur.save = true
    } else if (e.xy === '??') {
      cur.kinds.push('untracked')
      cur.save = true
    } else {
      if (e.xy[0] === 'D' || e.xy[1] === 'D') {
        cur.deleted = true
        cur.kinds.push('deleted')
      }
      if (e.xy[0] !== ' ' && e.xy[0] !== '?' && e.xy[0] !== '!' && e.xy[0] !== 'D') {
        cur.staged = true
        cur.kinds.push('staged')
        cur.save = true
      }
      if (e.xy[1] !== ' ' && e.xy[1] !== '?' && e.xy[1] !== '!' && e.xy[1] !== 'D') {
        cur.kinds.push('modified')
        cur.save = true
      }
    }
    map.set(path, cur)
  }
  return { unmerged: false, files: [...map.values()] }
}

const kindOf = (f) => [...new Set(f.kinds)].join(' and ')
function whereOf(f) {
  if (!f.known) return 'not checked'
  if (f.nowhere) return 'nowhere else'
  const place = f.places[0]
  return place === 'a commit' || place.startsWith('workspace ') ? `also in ${place}` : `also on ${place}`
}
/** A file name as it goes on the card: nothing in it may read as a link or as markup. */
const shown = (path) => path.replace(/[\p{C}`<>]/gu, ' ').replaceAll('](', '] (')
const bit = (f) => `${shown(f.path)} (${kindOf(f)}, ${whereOf(f)})`
function joinSome(rows, show, max, all) {
  const shown = all ? rows : rows.slice(0, max)
  const more = shown.length < rows.length ? `, and ${rows.length - shown.length} more` : ''
  return shown.map(show).join(', ') + more
}

/** The row's summary. `all` names every file. The short form names the first few. */
export function summary(files, { all = false } = {}) {
  const saved = files.filter((f) => f.save)
  const lost = files.filter((f) => f.lose)
  const deleted = files.filter((f) => f.deleted && !f.save)
  const parts = [`Saved: ${saved.length ? joinSome(saved, bit, 6, all) : 'nothing'}`]
  if (deleted.length) parts.push(`Still on the branch: ${joinSome(deleted, (f) => `${shown(f.path)} (deleted here)`, 4, all)}`)
  // "Looks safe" means nothing would be lost by removing without saving: each file, and each staged
  // version, is in a commit. An uncommitted copy in another workspace can go too, so it does not count.
  const committed = (f) => f.known && !f.nowhere && !f.places[0]?.startsWith('workspace ') && !f.indexOnly
  const looksSafe = saved.every(committed)
  parts.push(looksSafe ? 'Looks safe to remove.' : 'Does not look safe to remove without saving.')
  // For the card's table: how many are saved, and one that is worth naming.
  const example = saved.find((f) => f.nowhere) ?? saved.find((f) => !committed(f)) ?? saved[0]
  const name = example ? shown(example.path).split('/').filter(Boolean).at(-1) : ''
  return { text: parts.join('. '), lose: lost.length ? joinSome(lost, (f) => `${shown(f.path)} (rebuilt by the project)`, 4, all) : '', looksSafe, saved: saved.length, name, nowhere: Boolean(example?.nowhere) }
}

/** The lines a later check compares. The first three fields of a row's print are the commit, the branch and the time. */
export function finger(files) {
  return files.filter((f) => f.save || f.lose || f.deleted).map((f) => `${[...new Set(f.kinds)].join(',')}\t${f.path}\t${f.sha ?? ''}\t${f.index ?? ''}`).sort()
}

async function blobSet(ctx, dir) {
  ctx._blobs = ctx._blobs ?? new Map()
  if (ctx._blobs.has(dir)) return ctx._blobs.get(dir)
  let set = null
  try {
    const text = await git(ctx, dir, ['rev-list', '--all', '--objects'])
    set = new Set(text.split(/\s+/).filter((s) => /^[0-9a-f]{40,64}$/.test(s)))
  } catch {
    set = null
  }
  ctx._blobs.set(dir, set)
  return set
}

/** `-z` records of a listing as path -> object id. */
const oids = (text, pick) => new Map(text.split('\0').filter(Boolean).map((l) => [l.slice(l.indexOf('\t') + 1), pick(l.slice(0, l.indexOf('\t')).split(' '))]))

/** Git's object id of each file, a few hundred at a time. */
async function objectIds(ctx, dir, paths) {
  const out = []
  for (let i = 0; i < paths.length; ) {
    const some = []
    for (let size = 0; i < paths.length && size < 16000; i += 1) (some.push(paths[i]), (size += paths[i].length + 3))
    out.push(...(await git(ctx, dir, ['hash-object', '--', ...some])).split('\n').filter(Boolean).map((l) => l.trim()))
  }
  if (out.length !== paths.length) throw new Error('shape')
  return out
}

/** Hashes each file that would be copied, and where those bytes already exist. Read only. */
export async function inspect(ctx, dir, repo, entries) {
  const each = expand(dir, entries)
  if (!each) return { tooBig: true, files: [] }
  const planned = plan(each)
  if (planned.unmerged) return planned
  const copy = []
  let bytes = 0
  for (const f of planned.files) {
    if (!f.save) continue
    let st
    try {
      st = lstatSync(join(dir, f.path))
    } catch {
      f.missing = true
      continue
    }
    if (st.isSymbolicLink() || !st.isFile()) {
      f.odd = true
      continue
    }
    bytes += st.size
    copy.push(f)
  }
  if (copy.length > MAX_FILES || bytes > MAX_BYTES) return { tooBig: true, files: [] }
  const seen = await blobSet(ctx, dir)
  const base = seen && repo?.base ? await git(ctx, dir, ['ls-tree', '-r', '-z', `refs/remotes/origin/${repo.base}`]).then((s) => oids(s, (x) => x[2]), () => new Map()) : new Map()
  const index = copy.some((f) => f.staged) ? oids(await git(ctx, dir, ['ls-files', '-s', '-z']), (x) => x[1]) : new Map()
  const ids = await objectIds(ctx, dir, copy.map((f) => f.path))
  for (const [i, f] of copy.entries()) {
    f.sha = await hashFile(join(dir, f.path))
    f.git = ids[i]
    f.places = []
    f.known = Boolean(seen)
    if (base.get(f.path) === f.git) f.places.push(repo.base)
    if (seen && !f.places.length && seen.has(f.git)) f.places.push('a commit')
    if (seen && !f.places.length && repo) {
      for (const w of ctx.worktrees ?? []) {
        if (w.repoId !== repo.id || slashes(w.path).toLowerCase() === slashes(dir).toLowerCase()) continue
        const other = join(w.path, f.path)
        try {
          if (!lstatSync(other).isFile()) continue
        } catch {
          continue
        }
        const g = (await git(ctx, dir, ['hash-object', '--', other])).trim()
        if (g === f.git) {
          f.places.push(`workspace ${leaf(w.path)}`)
          break
        }
      }
    }
    f.nowhere = Boolean(seen) && f.places.length === 0
    const staged = f.staged ? index.get(f.path) : ''
    if (staged && staged !== f.git) (f.index = staged), (f.indexOnly = !seen?.has(staged))
  }
  return planned
}

const ask = (ctx, ...args) => result((a) => ctx.exec('orca', a), [...args, '--json'])

/** Why the workspace is in use right now, or '' when it is free. A failed check is a reason to stop. */
export async function busyReason(ctx, id) {
  const terminals = await ask(ctx, 'terminal', 'list', '--limit', '1000')
  if ((terminals.terminals ?? []).some((t) => t.worktreeId === id)) return 'an open terminal is using it'
  const inUse = await withDbs(ctx.dataDir, ['agent-session-domain.db', 'bot-items.sqlite', 'orchestration.db'], (sessions, items, orch) => {
    const open = new Set(items.all("select chat_id c from items where status not in ('done','canceled') and chat_id is not null").map((r) => plain(r.c)))
    const chats = sessions.all("select session_id id, json_extract(record_json,'$.location.workspaceId') w from agent_session_records")
    const working = orch.all("select worktree_id w from worker_dispatches where worktree_id is not null and state not in ('succeeded','failed','stopped','abandoned')")
    return new Set([...chats.filter((c) => open.has(plain(c.id))).map((c) => c.w), ...working.map((r) => r.w)])
  })
  return inUse.has(id) ? 'a chat or a worker is using it' : ''
}

function reserve(home, when, name) {
  const base = join(home, 'orca', 'saved-leftovers', when)
  const clean = name.replace(/[<>:"|?*]/g, '').trim() || 'workspace'
  let dest = join(base, clean)
  for (let n = 2; existsSync(dest); n += 1) dest = join(base, `${clean}-${n}`)
  return dest
}

function inside(parent, path) {
  const rel = relative(parent, path)
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

function gitRaw(dir, args) {
  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' }
  for (const k of ['ELECTRON_RUN_AS_NODE', 'GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_NAMESPACE']) delete env[k]
  return new Promise((ok, no) => execFile('git', gitArgs(dir, args), { encoding: 'buffer', env, cwd: homedir(), windowsHide: true, maxBuffer: 64 * 1024 * 1024 }, (e, out) => (e ? no(e) : ok(out))))
}

/** Copies what the card named, writes the hashes, and refuses a path that leaves the workspace. */
async function copyAll(ctx, root, dest, files) {
  const saved = join(dest, 'files')
  await mkdir(saved, { recursive: true })
  const sums = []
  for (const f of files) {
    const abs = join(root, f.path)
    const to = join(saved, f.path)
    if (!inside(root, abs) || !inside(saved, to)) return { ok: false, reason: 'a path leads outside the workspace' }
    const st = lstatSync(abs)
    if (st.isSymbolicLink() || !st.isFile()) return { ok: false, reason: 'a junction or symlink would have to be followed' }
    await mkdir(dirname(to), { recursive: true })
    await copyFile(abs, to)
    const [src, copy] = [await hashFile(abs), await hashFile(to)]
    if (src !== f.sha) return { ok: false, reason: 'it changed since the card' }
    if (src !== copy) return { ok: false, reason: `a copy of ${f.path} did not match` }
    sums.push(`${src}  files/${f.path}`)
    if (f.index) {
      const blob = await gitRaw(root, ['cat-file', 'blob', f.index])
      const indexTo = join(dest, 'index', f.path)
      if (!inside(join(dest, 'index'), indexTo)) return { ok: false, reason: 'a path leads outside the workspace' }
      await mkdir(dirname(indexTo), { recursive: true })
      await writeFile(indexTo, blob)
      const hashed = createHash('sha256').update(blob).digest('hex')
      if ((await hashFile(indexTo)) !== hashed) return { ok: false, reason: `a copy of ${f.path} did not match` }
      sums.push(`${hashed}  index/${f.path}`)
    }
  }
  sums.sort()
  await writeFile(join(dest, 'SHA256SUMS.txt'), sums.length ? `${sums.join('\n')}\n` : '')
  if (!files.length) await writeFile(join(dest, 'NOTE.txt'), 'Nothing was copied. The card named only folders a project rebuilds, or deletions that stay on the branch.\n')
  try {
    const work = await git(ctx, root, ['diff', 'HEAD'])
    const staged = await git(ctx, root, ['diff', '--cached'])
    const text = [work.trim() && `# Working tree\n${work.trim()}\n`, staged.trim() && `# Staged\n${staged.trim()}\n`].filter(Boolean).join('\n')
    if (text) await writeFile(join(dest, 'changes.patch'), text)
  } catch {
    // The copied files are the record. A missing patch does not remove the workspace.
  }
  return { ok: true, rel: `orca/saved-leftovers/${slashes(relative(join(ctx.home, 'orca', 'saved-leftovers'), dest))}` }
}

/** Is the folder, read again from the start, still exactly what the card described? */
async function unchanged(ctx, dir, row, vouched) {
  if (outsideLink(dir) || !(await vouched(ctx, dir))) return false
  const head = (await git(ctx, dir, ['rev-parse', 'HEAD'])).trim()
  const branch = await git(ctx, dir, ['symbolic-ref', '--short', 'HEAD']).then((s) => s.trim(), () => '')
  if (head !== row.print[0] || branch !== row.print[1]) return false
  const parsed = parseStatus(await git(ctx, dir, STATUS_ARGS))
  if (parsed.bad) return false
  const now = await inspect(ctx, dir, null, parsed.entries)
  if (now.unmerged || now.tooBig) return false
  return JSON.stringify(finger(now.files)) === JSON.stringify(row.print.slice(3))
}

/** Copies, checks, then removes. Any doubt leaves the workspace where it is. The branch is not deleted.
 *  `vouched` answers whether Git can speak for the folder. */
export async function saveAndRemove(ctx, row, vouched) {
  const root = row.target.path
  const main = row.target.dir
  const stop = (note) => ({ state: 'skipped', note })
  const outside = outsideLink(root)
  if (outside) return stop(outside)
  const busy = () => busyReason(ctx, row.target.id).catch(() => 'it could not be checked again')
  const first = await busy()
  if (first) return stop(first)
  const files = row.target.files ?? []
  const dest = reserve(ctx.home, day(ctx.now), leaf(root))
  if (inside(root, dest)) return stop('the save folder would be inside the workspace')
  let copied
  try {
    copied = await copyAll(ctx, root, dest, files)
  } catch {
    return stop('the copy failed, so the workspace was left in place')
  }
  if (!copied.ok) return stop(`${copied.reason}, so the workspace was left in place`)
  // Moved aside before the last look. Windows refuses the move while a program has anything open inside,
  // so that is found with the workspace still whole, and afterwards nothing can write to the old path.
  const aside = `${root}.removing`
  if (existsSync(aside)) return stop(`a folder named ${leaf(aside)} is in the way, so the workspace was left in place`)
  try {
    renameSync(root, aside)
  } catch {
    return stop('a program is using it, or it could not be moved, so the workspace was left in place')
  }
  const putBack = (note) => {
    try {
      renameSync(aside, root)
      return stop(note)
    } catch {
      return { state: 'failed', note: `${note}. It could not be moved back: the whole workspace is in the folder ${leaf(aside)} beside where it was` }
    }
  }
  const same = await unchanged(ctx, aside, row, vouched).catch(() => false)
  if (!same) return putBack('it changed since the card, so the workspace was left in place')
  const last = await busy()
  if (last) return putBack(last)
  let removed
  try {
    removed = removeTree(aside)
  } catch {
    return { state: 'failed', note: `removal stopped part way. The copies are in ${copied.rel}. What is left of the workspace is in the folder ${leaf(aside)} beside where it was` }
  }
  if (!removed.ok) return putBack(removed.reason)
  try {
    await git(ctx, main, ['worktree', 'remove', root])
  } catch {
    return { state: 'failed', note: `the files were saved and the folder was removed, but the Git record remains. The copies are in ${copied.rel}` }
  }
  if (row.target.branch) {
    try {
      await git(ctx, main, ['show-ref', '--verify', '--quiet', `refs/heads/${row.target.branch}`])
    } catch {
      return { state: 'failed', note: 'the branch is missing after the workspace was removed' }
    }
  }
  const branch = row.target.branch ? `, branch ${row.target.branch} kept` : '. No branch was deleted'
  return { state: 'done', note: `saved to ${copied.rel}${branch}` }
}

function day(ms) {
  const d = new Date(ms)
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}
