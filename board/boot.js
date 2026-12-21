import { mount } from './render.js'
// `orca` is the frame global; its plugin bridge reaches this plugin's own worker.
mount(document.getElementById('root'), () => orca.plugin.request('board.read'))
