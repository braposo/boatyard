// Whether the sidebar panel can be seen. Orca keeps the page running while another panel is up. In
// Orca 1.4.323 such a page gets `visibilitychange`, which Orca says not to rely on, and it is given
// no animation frames, so both are watched. An IntersectionObserver in it is never told.

const EVERY_MS = 1000
const STUCK_MS = 2000

export function watchShown(onChange, win = typeof window !== 'undefined' ? window : null, now = Date.now) {
  if (!win?.requestAnimationFrame) return
  let shown = true
  const set = (next) => {
    if (next === shown) return
    shown = next
    onChange(next)
  }
  win.document.addEventListener('visibilitychange', () => set(win.document.visibilityState !== 'hidden'))
  let asked = 0 // when the frame still owed to us was asked for
  win.setInterval(() => {
    if (asked) return void (now() - asked >= STUCK_MS && set(false))
    asked = now()
    win.requestAnimationFrame(() => {
      asked = 0
      set(true)
    })
  }, EVERY_MS)
}
