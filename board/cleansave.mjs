// Copying a workspace's uncommitted files, checking the copies, and removing the folder without
// following a junction or a symlink. Listing, copying and checking happen here. No model reads a file.
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, existsSync, lstatSync, readlinkSync, readdirSync, realpathSync, rmdirSync, unlinkSync } from 'node:fs'
import { copyFile, mkdir, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { plain, result, withDbs } from './collectread.mjs'

/** Ignored paths a project can rebuild. Losing them loses nothing that is only on this computer. */
const REBUILD = /(^|\/)(node_modules|__pycache__|\.pytest_cache|dist|coverage|\.next|\.turbo|build)(\/|$)/
export const rebuildable = (rel) => REBUILD.test(rel.replaceAll('\\', '/')) || /\.(tsbuildinfo|pyc)$/.test(rel)

const leaf = (p) => p.split(/[\\/]/).filter(Boolean).at(-1) ?? 'workspace'
const slashes = (p) => p.replaceAll('\\', '/')
const gitArgs = (dir, args) => ['-c', 'core.fsmonitor=false', '-c', 'core.untrackedCache=false', '-C', dir, ...args]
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

/** A sentence when a link leads outside, or when the tree cannot be walked. Null when removal may look. */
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

/** `git status --porcelain=v1` lines. A path this cannot read as one relative path is refused. */
export function parseStatus(text) {
  const entries = []
  for (const raw of String(text).split('\n')) {
    const line = raw.replace(/\r$/, '')
    if (line.length < 4) continue
    const xy = line.slice(0, 2)
    let path = line.slice(3)
    if (path.startsWith('"')) {
      if (!path.endsWith('"')) return { bad: true, entries: [] }
      path = path.slice(1, -1)
    }
    if ((xy[0] === 'R' || xy[0] === 'C') && path.includes(' -> ')) path = path.slice(path.indexOf(' -> ') + 4)
    path = slashes(path)
    if (!path || path.startsWith('/') || /^[a-zA-Z]:/.test(path) || path.split('/').includes('..')) return { bad: true, entries: [] }
    entries.push({ xy, path })
  }
  return { bad: false, entries }
}

/** One record per path: what would be copied, and what would be lost because a project rebuilds it. */
export function plan(entries) {
  if (entries.some((e) => e.xy.includes('U'))) return { unmerged: true, files: [] }
  const map = new Map()
  for (const e of entries) {
    const cur = map.get(e.path) ?? { path: e.path, kinds: [], save: false, lose: false, deleted: false, staged: false }
    if (e.xy === '!!') {
      cur.kinds.push('ignored')
      if (rebuildable(e.path)) cur.lose = true
      else cur.save = true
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
    map.set(e.path, cur)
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
const bit = (f) => `${f.path} (${kindOf(f)}, ${whereOf(f)})`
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
  if (deleted.length) parts.push(`Still on the branch: ${joinSome(deleted, (f) => `${f.path} (deleted here)`, 4, all)}`)
  const looksSafe = saved.every((f) => f.known && !f.nowhere)
  parts.push(looksSafe ? 'Looks safe to remove.' : 'Does not look safe to remove without saving.')
  return { text: parts.join('. '), lose: lost.length ? joinSome(lost, (f) => `${f.path} (ignored, rebuilt by the project)`, 4, all) : '', looksSafe }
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

/** Hashes each file that would be copied, and where those bytes already exist. Read only. */
export async function inspect(ctx, dir, repo, entries) {
  const planned = plan(entries)
  if (planned.unmerged) return planned
  const seen = await blobSet(ctx, dir)
  for (const f of planned.files) {
    if (!f.save) continue
    const abs = join(dir, f.path)
    let st
    try {
      st = lstatSync(abs)
    } catch {
      f.missing = true
      continue
    }
    if (st.isSymbolicLink() || !st.isFile()) {
      f.odd = true
      continue
    }
    f.sha = await hashFile(abs)
    f.git = (await git(ctx, dir, ['hash-object', '--', abs])).trim()
    f.places = []
    f.known = Boolean(seen)
    if (seen && repo?.base) {
      const at = await git(ctx, dir, ['rev-parse', '--verify', `refs/remotes/origin/${repo.base}:${f.path}`]).then((s) => s.trim(), () => '')
      if (at && at === f.git) f.places.push(repo.base)
    }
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
    if (!seen) f.nowhere = false
    if (f.staged) {
      const index = await git(ctx, dir, ['rev-parse', '--verify', `:${f.path}`]).then((s) => s.trim(), () => '')
      if (index && index !== f.git) f.index = index
    }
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
  if (!files.length) await writeFile(join(dest, 'NOTE.txt'), 'Nothing was copied. The card named only files a project rebuilds, or deletions that stay on the branch.\n')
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

/** Copies, checks, then removes. Any doubt leaves the workspace where it is. The branch is not deleted. */
export async function saveAndRemove(ctx, row) {
  const root = row.target.path
  const main = row.target.dir
  const stop = (note) => ({ state: 'skipped', note })
  const outside = outsideLink(root)
  if (outside) return stop(outside)
  const busy = await busyReason(ctx, row.target.id).catch(() => 'it could not be checked again')
  if (busy) return stop(busy)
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
  const again = outsideLink(root)
  if (again) return stop(again)
  const busyAgain = await busyReason(ctx, row.target.id).catch(() => 'it could not be checked again')
  if (busyAgain) return stop(busyAgain)
  let removed
  try {
    removed = removeTree(root)
  } catch {
    return { state: 'failed', note: `removal stopped part way. The copies are in ${copied.rel}. What is left of the workspace was kept` }
  }
  if (!removed.ok) return stop(removed.reason)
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
