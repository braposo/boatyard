// Files attached to an item comment. Orca writes each as `@<path>` (quoted when it has spaces) and
// treats it as an attachment only inside its own attachment folder; Boatyard follows the same rule,
// so every check takes that folder. Orca records only pasted images apart from the words, so a typed
// line naming a file in the folder cannot be told from an attached one: only types that cannot run
// content are opened. A path stays in the worker and the panel only gets a name and a key.
// The panel loads this file through normalize.mjs, so it imports nothing from Node.

const TOKEN = /@"(?:\\"|[^"])*"|@'[^']*'|@[^\s]+/g
// Drive letter or one leading slash. A network path is never one: touching it would sign in to
// whatever server the text names.
const LOCAL = /^(?:[a-z]:[\\/]|\/(?![\\/]))/i
// One folder per attachment, holding the file.
const ENTRY = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\/[^/]+$/i
// Images and plain text. A PDF can carry scripts, a CSV can carry formulas a spreadsheet runs, and
// other types can run outright.
const OPENABLE = /\.(png|jpe?g|gif|webp|bmp|txt|log|md)$/i

// Windows paths ignore case and take either slash.
const comparable = (p) => {
  const s = p.replace(/\\/g, '/')
  return /^[a-z]:/i.test(s) ? s.toLowerCase() : s
}

/** Whether a path names a file in the attachment folder `root`. Without a root, nothing does. */
export function isAttachmentPath(p, root) {
  if (typeof p !== 'string' || typeof root !== 'string' || !root || p.length > 8192 || p.includes('\0') || !LOCAL.test(p)) return false
  const base = `${comparable(root).replace(/\/+$/, '')}/`
  const path = comparable(p)
  return path.startsWith(base) && ENTRY.test(path.slice(base.length)) && !path.endsWith('/.upload.part')
}
export const fileName = (p) => p.split(/[\\/]/).pop()
export const canOpenFile = (p, root) => isAttachmentPath(p, root) && !fileName(p).includes(':') && OPENABLE.test(fileName(p))

/** A comment's words without its attachment paths, and those paths, each once. */
export function splitAttachments(text, root) {
  const paths = []
  const words = text.replace(TOKEN, (token) => {
    const q = token[1]
    const path = q === '"' ? token.slice(2, -1).replace(/\\"/g, '"') : q === "'" ? token.slice(2, -1) : token.slice(1)
    if (!isAttachmentPath(path, root)) return token
    paths.push(path)
    return ''
  })
  if (!paths.length) return { words: text, paths }
  return { words: words.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim(), paths: [...new Set(paths)] }
}
