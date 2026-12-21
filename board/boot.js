import { mount } from './render.js'
// A custom editor must subscribe to its document before Orca counts it as started. The file
// content is ignored and never edited; the board always shows the live read.
if (typeof orca !== 'undefined' && orca.document) orca.document.onDidChange(() => {})
// `orca` is the frame global; its plugin bridge reaches this plugin's own worker.
mount(document.getElementById('root'), () => orca.plugin.request('board.read'))
