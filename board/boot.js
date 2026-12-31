import { mount } from './render.js'
import { watchShown } from './shown.js'
// A custom editor must subscribe to its document before Orca counts it as started. The file
// content is ignored and never edited; the board always shows the live read.
if (typeof orca !== 'undefined' && orca.document) orca.document.onDidChange(() => {})
// Geist Mono stands in for Orca's default mono stack, which starts with an Apple font; a mono font
// you chose yourself is left alone.
const mono = getComputedStyle(document.documentElement).getPropertyValue('--orca-font-mono').trim()
if (!mono || mono.startsWith('"SF Mono"')) document.documentElement.style.setProperty('--by-mono', '"Geist Mono", ui-monospace, monospace')
// `orca` is the frame global; its plugin bridge reaches this plugin's own worker. A pull request
// link opens only on a click, through the host's own consent flow. `board.changed` is the worker
// saying Orca's events moved something; the board then re-reads once.
mount(document.getElementById('root'), (name, input) => orca.plugin.request(name, input), {
  // Only the sidebar panel has no document: the editor is already the full view.
  fullView: !orca.document,
  // The sidebar opens where you left it. The wide board starts on the Board, as before.
  remember: !orca.document,
  watchShown: orca.document ? undefined : watchShown,
  openExternal: (url) => orca.shell.openExternal(url),
  subscribe: (event, handler) => orca.plugin.on(event, handler),
  // Orca's save dialog, for a Setups zip. It needs the click that asked for it.
  saveAs: orca.files ? (options) => orca.files.saveAs(options) : undefined
})
