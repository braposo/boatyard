// Whether the sidebar panel can be seen. Orca keeps the page running while another panel is up, and
// says not to rely on the page's own visibility events, so this watches what it is laid out as.

export function watchShown(node, onChange, win = typeof window !== 'undefined' ? window : null) {
  if (!win) return
  let shown = true
  const set = (next) => {
    if (next === shown) return
    shown = next
    onChange(next)
  }
  if (typeof win.IntersectionObserver === 'function') new win.IntersectionObserver((entries) => set(entries[entries.length - 1].isIntersecting)).observe(node)
  win.addEventListener?.('resize', () => set(win.innerWidth > 0 && win.innerHeight > 0))
}
