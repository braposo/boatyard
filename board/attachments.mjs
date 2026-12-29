// Files attached to an item comment. Orca writes each as `@<path>` (quoted when it has spaces) and
// treats it as an attachment only inside its own attachment folder; Boatyard follows the same rule.
// Comment text is untrusted, so a path stays in the worker and the panel only gets a name and a key.
// The panel loads this file through normalize.mjs, so it imports nothing from Node.

const TOKEN = /@"(?:\\"|[^"])*"|@'[^']*'|@[^\s]+/g
// Drive letter or one leading slash. A network path is never one: touching it would sign in to
// whatever server the text names.
const LOCAL = /^(?:[a-z]:[\\/]|\/(?![\\/]))/i
const ATTACHMENT = /(?:^|[\\/])agent-session-attachments[\\/][0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}[\\/][^\\/]+$/i
// Images, PDF and plain text. Anything else could run when the computer's default app gets it.
const OPENABLE = /\.(png|jpe?g|gif|webp|bmp|pdf|txt|log|md|csv)$/i

export const isAttachmentPath = (p) => typeof p === 'string' && p.length <= 8192 && !p.includes('\0') && LOCAL.test(p) && ATTACHMENT.test(p) && !/[\\/]\.upload\.part$/.test(p)
export const fileName = (p) => p.split(/[\\/]/).pop()
export const canOpenFile = (p) => isAttachmentPath(p) && !fileName(p).includes(':') && OPENABLE.test(fileName(p))

/** A comment's words without its attachment paths, and those paths, each once. */
export function splitAttachments(text) {
  const paths = []
  const words = text.replace(TOKEN, (token) => {
    const q = token[1]
    const path = q === '"' ? token.slice(2, -1).replace(/\\"/g, '"') : q === "'" ? token.slice(2, -1) : token.slice(1)
    if (!isAttachmentPath(path)) return token
    paths.push(path)
    return ''
  })
  if (!paths.length) return { words: text, paths }
  return { words: words.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim(), paths: [...new Set(paths)] }
}
