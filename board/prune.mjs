// Publishing copies the shipped skills into live/skills. This removes what an earlier version
// published there and this one no longer ships, so a new bot does not get it. A file goes only when
// its path and its content are ones Boatyard published: anything else stays. No link is followed.
import { createHash } from 'node:crypto'
import { lstat, readdir, readFile, rmdir, unlink } from 'node:fs/promises'
import { join } from 'node:path'

/** Git's id for a text file, with LF line ends, so a CRLF checkout gives the same one. */
export function blobId(bytes) {
  const lf = Buffer.from(bytes.toString('latin1').replaceAll('\r\n', '\n'), 'latin1')
  return createHash('sha1').update(`blob ${lf.length}\0`).update(lf).digest('hex')
}

async function tree(dir, at = '', out = {}) {
  for (const e of await readdir(join(dir, at), { withFileTypes: true })) {
    const path = at ? `${at}/${e.name}` : e.name
    if (e.isDirectory()) await tree(dir, path, out)
    else if (e.isFile()) out[path] = [blobId(await readFile(join(dir, path)))]
  }
  return out
}

const stats = (p) => lstat(p).catch(() => null)
const plain = (part) => part !== '' && part !== '.' && part !== '..' && !/[\\:]/.test(part)

/** Removes one published file under `root`, then the folders that leaves empty. False if it must be tried again. */
async function remove(root, path, ids) {
  const parts = path.split('/')
  if (!parts.every(plain)) return true
  // Every folder on the way must be a real one. A junction reads as a link here, not as a folder.
  const dirs = []
  let at = root
  for (const part of parts.slice(0, -1)) {
    at = join(at, part)
    if (!(await stats(at))?.isDirectory()) return true
    dirs.unshift(at)
  }
  const file = join(at, parts.at(-1))
  if (!(await stats(file))?.isFile()) return true
  try {
    if (!ids.includes(blobId(await readFile(file)))) return true
    await unlink(file)
  } catch {
    return false
  }
  // rmdir removes only an empty folder.
  for (const dir of dirs) await rmdir(dir).catch(() => {})
  return true
}

/** `from` is the shipped skills, `to` their published copy. `retired` and the `record` file of the last
 *  publish are { path: [ids] }. Returns what to record now. */
export async function prune(from, to, retired, record) {
  const shipped = await tree(from)
  const kept = new Set(Object.keys(shipped).map((p) => p.toLowerCase()))
  const old = {}
  for (const list of [retired, record]) {
    for (const [path, ids] of Object.entries(list)) if (Array.isArray(ids) && !kept.has(path.toLowerCase())) old[path] = [...(old[path] ?? []), ...ids]
  }
  const next = { ...shipped }
  if ((await stats(to))?.isDirectory()) {
    for (const [path, ids] of Object.entries(old)) if (!(await remove(to, path, ids))) next[path] = ids
  }
  return next
}
