// A small zip reader and writer for text files, on Node's zlib. The reader takes untrusted files: it
// refuses anything that could land outside its folder, anything that is not plain UTF-8 text and
// anything larger than the limits, and it never inflates past them. Nothing here touches the disk.
import { crc32, deflateRawSync, inflateRawSync } from 'node:zlib'

export const ZIP_LIMITS = { bytes: 8 * 1024 * 1024, entries: 500, unpacked: 5 * 1024 * 1024 }
const LOCAL = 0x04034b50
const CENTRAL = 0x02014b50
const END = 0x06054b50
const UTF8_FLAG = 0x800
// Bit 0 is encryption, 6 strong encryption, 13 a hidden central directory.
const ENCRYPTED = 0x1 | 0x40 | 0x2000
const RESERVED = /^(con|prn|aux|nul|conin\$|conout\$|clock\$|com[0-9¹²³]|lpt[0-9¹²³])$/i

export const refuse = (userMessage, code = 'refused') => Object.assign(new Error(code), { code, userMessage })

/** A relative path that means the same file on every computer, or a refusal. */
export function checkName(name) {
  const bad = (why) => refuse(`The zip has a file name Boatyard refuses (${why}): ${JSON.stringify(name).slice(0, 120)}.`, 'bad_name')
  if (typeof name !== 'string' || !name || name.length > 240) throw bad('empty or too long')
  if (name.includes('\\')) throw bad('a backslash')
  if (name.includes(':')) throw bad('a colon or drive letter')
  if (name.startsWith('/')) throw bad('an absolute path')
  if (/[\u0000-\u001f\u007f<>"|?*]/.test(name)) throw bad('a character Windows does not allow')
  for (const part of name.split('/')) {
    if (part === '') throw bad('an empty folder name')
    if (part === '.' || part === '..') throw bad('a path that climbs')
    if (/[. ]$/.test(part)) throw bad('a trailing dot or space')
    if (RESERVED.test(part.split('.')[0].trim())) throw bad('a Windows reserved name')
  }
}

/** Two names, or two folders, that differ only by case would be one file on Windows and macOS. */
function caseCheck() {
  const seen = new Map()
  const files = new Set()
  return (name) => {
    const parts = name.split('/')
    for (let i = 1; i <= parts.length; i++) {
      const path = parts.slice(0, i).join('/')
      const low = path.toLowerCase()
      if (seen.has(low) && seen.get(low) !== path) throw refuse(`Two names in the zip differ only by case: ${path}.`, 'bad_name')
      seen.set(low, path)
    }
    if (files.has(name)) throw refuse(`The zip names ${name} twice.`, 'bad_name')
    files.add(name)
  }
}

/** [{ name, text }] -> a zip. The same files give the same bytes. */
export function writeZip(files) {
  if (files.length > ZIP_LIMITS.entries) throw refuse(`That is ${files.length} files, and a zip holds at most ${ZIP_LIMITS.entries}. Tick less.`, 'too_big')
  const check = caseCheck()
  const locals = []
  const central = []
  let offset = 0
  let unpacked = 0
  for (const f of files) {
    checkName(f.name)
    check(f.name)
    const name = Buffer.from(f.name, 'utf8')
    const data = Buffer.from(f.text, 'utf8')
    unpacked += data.length
    if (unpacked > ZIP_LIMITS.unpacked) throw refuse('That is over 5 MB of text. Tick less.', 'too_big')
    const packed = deflateRawSync(data, { level: 9 })
    const crc = crc32(data)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(LOCAL, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(UTF8_FLAG, 6)
    local.writeUInt16LE(8, 8)
    local.writeUInt16LE(0x21, 12) // 1980-01-01
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(packed.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(name.length, 26)
    const entry = Buffer.alloc(46)
    entry.writeUInt32LE(CENTRAL, 0)
    entry.writeUInt16LE(20, 4)
    local.copy(entry, 6, 4, 30) // version needed up to the extra length
    entry.writeUInt32LE(offset, 42)
    locals.push(local, name, packed)
    central.push(entry, name)
    offset += 30 + name.length + packed.length
  }
  const directory = Buffer.concat(central)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(END, 0)
  end.writeUInt16LE(files.length, 8)
  end.writeUInt16LE(files.length, 10)
  end.writeUInt32LE(directory.length, 12)
  end.writeUInt32LE(offset, 16)
  const zip = Buffer.concat([...locals, directory, end])
  if (zip.length > ZIP_LIMITS.bytes) throw refuse('That zip would be over 8 MB. Tick less.', 'too_big')
  return zip
}

const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
function decode(bytes, what) {
  try {
    return utf8.decode(bytes)
  } catch {
    throw refuse(`${what} is not UTF-8 text.`, 'not_text')
  }
}

/** A zip -> [{ name, text }], or a refusal. */
export function readZip(zip) {
  const damaged = () => refuse('That file is not a zip Boatyard can read.', 'bad_zip')
  if (zip.length > ZIP_LIMITS.bytes) throw refuse('That zip is over 8 MB.', 'too_big')
  let at = -1
  for (let i = zip.length - 22; i >= 0 && i >= zip.length - 22 - 0xffff; i--) {
    if (zip.readUInt32LE(i) === END && i + 22 + zip.readUInt16LE(i + 20) === zip.length) {
      at = i
      break
    }
  }
  if (at === -1) throw damaged()
  const count = zip.readUInt16LE(at + 10)
  const size = zip.readUInt32LE(at + 12)
  let next = zip.readUInt32LE(at + 16)
  if (zip.readUInt16LE(at + 4) || zip.readUInt16LE(at + 6) || zip.readUInt16LE(at + 8) !== count) throw damaged()
  if (count > ZIP_LIMITS.entries) throw refuse(`That zip has over ${ZIP_LIMITS.entries} files.`, 'too_big')
  if (next + size !== at) throw damaged()
  const check = caseCheck()
  const out = []
  let unpacked = 0
  for (let i = 0; i < count; i++) {
    if (next + 46 > at || zip.readUInt32LE(next) !== CENTRAL) throw damaged()
    const flags = zip.readUInt16LE(next + 8)
    const method = zip.readUInt16LE(next + 10)
    const crc = zip.readUInt32LE(next + 16)
    const packed = zip.readUInt32LE(next + 20)
    const plain = zip.readUInt32LE(next + 24)
    const nameLength = zip.readUInt16LE(next + 28)
    const skip = zip.readUInt16LE(next + 30) + zip.readUInt16LE(next + 32)
    const mode = zip.readUInt32LE(next + 38) >>> 16
    const local = zip.readUInt32LE(next + 42)
    const rawName = zip.subarray(next + 46, next + 46 + nameLength)
    const name = decode(rawName, 'A file name in the zip')
    next += 46 + nameLength + skip
    if (flags & ENCRYPTED) throw refuse('The zip has an encrypted file.', 'encrypted')
    if ((mode & 0o170000) === 0o120000) throw refuse('The zip has a link (symlink) in it.', 'has_link')
    if ((mode & 0o170000) !== 0 && (mode & 0o170000) !== 0o100000) throw refuse('The zip has an entry that is not a plain file.', 'bad_file')
    checkName(name)
    check(name)
    if (/\.zip$/i.test(name)) throw refuse(`The zip holds another zip (${name}).`, 'bad_file')
    if (method !== 0 && method !== 8) throw damaged()
    unpacked += plain
    if (unpacked > ZIP_LIMITS.unpacked) throw refuse('That zip unpacks to over 5 MB.', 'too_big')
    if (local + 30 > at || zip.readUInt32LE(local) !== LOCAL) throw damaged()
    if (zip.readUInt16LE(local + 6) & ENCRYPTED || zip.readUInt16LE(local + 8) !== method) throw damaged()
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28)
    if (!zip.subarray(local + 30, local + 30 + zip.readUInt16LE(local + 26)).equals(rawName) || start + packed > at) throw damaged()
    const stored = zip.subarray(start, start + packed)
    let data
    try {
      // The size the zip states is only a claim: inflation stops one byte past it.
      data = method === 0 ? stored : inflateRawSync(stored, { maxOutputLength: plain + 1 })
    } catch {
      throw refuse(`${name} is damaged, or larger than the zip says.`, 'bad_zip')
    }
    if (data.length !== plain || crc32(data) !== crc) throw refuse(`${name} is damaged, or larger than the zip says.`, 'bad_zip')
    if (data.length >= 4 && data.readUInt32LE(0) === LOCAL) throw refuse(`The zip holds another zip (${name}).`, 'bad_file')
    const text = decode(data, name)
    if (text.includes('\u0000')) throw refuse(`${name} is not a text file.`, 'not_text')
    out.push({ name, text })
  }
  if (next !== at) throw damaged()
  return out
}
