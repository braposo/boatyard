// Bot pictures for the panel, read by the worker from each bot's folder and sent small: an uploaded
// picture is a large PNG, so it is scaled down here to a data URL. A bot with no picture, or one this
// cannot read, is left out and the panel draws its coloured dot.
import { readFile, readdir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { crc32, deflateSync, inflateSync } from 'node:zlib'

export const FACE_PX = 64
const MAX_SIDE = 4096
const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])

/** An 8-bit RGB or RGBA PNG without interlacing as raw RGBA, else null. */
function decode(png) {
  if (png.length < 33 || !png.subarray(0, 8).equals(SIGNATURE)) return null
  let width = 0
  let height = 0
  let channels = 0
  const data = []
  for (let at = 8; at + 8 <= png.length; ) {
    const size = png.readUInt32BE(at)
    const type = png.toString('latin1', at + 4, at + 8)
    const body = png.subarray(at + 8, at + 8 + size)
    if (type === 'IHDR') {
      width = body.readUInt32BE(0)
      height = body.readUInt32BE(4)
      channels = body[9] === 6 ? 4 : body[9] === 2 ? 3 : 0
      if (body[8] !== 8 || !channels || body[12] !== 0 || !width || !height || width > MAX_SIDE || height > MAX_SIDE) return null
    } else if (type === 'IDAT') data.push(body)
    else if (type === 'IEND') break
    at += size + 12
  }
  if (!channels) return null
  const stride = width * channels
  const raw = inflateSync(Buffer.concat(data), { maxOutputLength: (stride + 1) * height })
  if (raw.length !== (stride + 1) * height) return null
  const px = Buffer.alloc(stride * height)
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)]
    const line = y * (stride + 1) + 1
    const out = y * stride
    for (let x = 0; x < stride; x += 1) {
      const a = x >= channels ? px[out + x - channels] : 0
      const b = y ? px[out + x - stride] : 0
      const c = x >= channels && y ? px[out + x - stride - channels] : 0
      let p = 0
      if (filter === 1) p = a
      else if (filter === 2) p = b
      else if (filter === 3) p = (a + b) >> 1
      else if (filter === 4) {
        const pa = Math.abs(b - c)
        const pb = Math.abs(a - c)
        const pc = Math.abs(a + b - 2 * c)
        p = pa <= pb && pa <= pc ? a : pb <= pc ? b : c
      }
      px[out + x] = (raw[line + x] + p) & 255
    }
  }
  return { width, height, channels, px }
}

const chunk = (type, body) => {
  const out = Buffer.alloc(body.length + 12)
  out.writeUInt32BE(body.length, 0)
  out.write(type, 4, 'latin1')
  body.copy(out, 8)
  out.writeUInt32BE(crc32(out.subarray(4, 8 + body.length)), 8 + body.length)
  return out
}

/** The PNG scaled to at most `max` pixels a side, or null when this cannot read it. */
export function shrinkPng(png, max = FACE_PX) {
  const img = decode(png)
  if (!img) return null
  const scale = Math.min(1, max / Math.max(img.width, img.height))
  const w = Math.max(1, Math.round(img.width * scale))
  const h = Math.max(1, Math.round(img.height * scale))
  const raw = Buffer.alloc((w * 4 + 1) * h)
  for (let y = 0; y < h; y += 1) {
    const y0 = Math.floor((y * img.height) / h)
    const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * img.height) / h))
    for (let x = 0; x < w; x += 1) {
      const x0 = Math.floor((x * img.width) / w)
      const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * img.width) / w))
      // Averaged by alpha, so see-through pixels do not darken the edge.
      let r = 0, g = 0, b = 0, a = 0
      for (let sy = y0; sy < y1; sy += 1) {
        for (let sx = x0; sx < x1; sx += 1) {
          const i = (sy * img.width + sx) * img.channels
          const alpha = img.channels === 4 ? img.px[i + 3] : 255
          r += img.px[i] * alpha
          g += img.px[i + 1] * alpha
          b += img.px[i + 2] * alpha
          a += alpha
        }
      }
      const o = y * (w * 4 + 1) + 1 + x * 4
      if (a) raw.set([Math.round(r / a), Math.round(g / a), Math.round(b / a), Math.round(a / ((y1 - y0) * (x1 - x0)))], o)
    }
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(w, 0)
  head.writeUInt32BE(h, 4)
  head.set([8, 6, 0, 0, 0], 8)
  return Buffer.concat([SIGNATURE, chunk('IHDR', head), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))])
}

/** `faces()` -> { bot name: data URL }. A picture is read again only after it changes. */
export function createFaces({ home = homedir() } = {}) {
  const made = new Map() // file -> { stamp, url }
  return async function faces() {
    const out = {}
    const root = join(home, '.orca', 'bots')
    const folders = await readdir(root).catch(() => [])
    for (const folder of folders) {
      try {
        const name = JSON.parse(await readFile(join(root, folder, 'bot.json'), 'utf8')).name
        if (typeof name !== 'string') continue
        const file = join(root, folder, 'avatar.png')
        const info = await stat(file)
        const stamp = `${info.mtimeMs}:${info.size}`
        let entry = made.get(file)
        if (entry?.stamp !== stamp) {
          const small = info.size <= 4_000_000 ? shrinkPng(await readFile(file)) : null
          entry = { stamp, url: small ? `data:image/png;base64,${small.toString('base64')}` : null }
          made.set(file, entry)
        }
        if (entry.url) out[name] = entry.url
      } catch {
        // no picture for this one
      }
    }
    return out
  }
}
