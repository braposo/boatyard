// A bot's picture, or its coloured dot when there is none. Decoration: the name is always beside it.
// The pictures come from the worker with each board read; one map serves every part of the page.
let pictures = {}

export function setFaces(next) {
  if (next && typeof next === 'object') pictures = next
}

export function face(name, size = '') {
  const url = Object.hasOwn(pictures, name) ? pictures[name] : null
  if (typeof url === 'string' && url.startsWith('data:image/png;base64,')) {
    const img = document.createElement('img')
    img.className = `face${size ? ` face-${size}` : ''}`
    img.setAttribute('src', url)
    img.setAttribute('alt', '')
    return img
  }
  const dot = document.createElement('span')
  dot.className = 'bot-dot'
  let h = 0
  for (const ch of String(name ?? '')) h = (h * 31 + ch.charCodeAt(0)) % 360
  dot.style.setProperty('--bot-hue', String(h))
  dot.setAttribute('aria-hidden', 'true')
  return dot
}
