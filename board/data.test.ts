import { assert, test } from 'orca/testing'
import { ITEMS, LANES } from './data.js'

test('six fixture ids, each in exactly one valid lane', () => {
  assert.equal(ITEMS.length, 6)
  assert.equal(new Set(ITEMS.map((i) => i.id)).size, 6)
  const lanes = new Set(LANES.map((l) => l.id))
  for (const i of ITEMS) assert.ok(lanes.has(i.lane))
  for (const l of LANES) assert.ok(ITEMS.some((i) => i.lane === l.id))
})

test('has duplicate titles and one long exact title', () => {
  const titles = ITEMS.map((i) => i.title)
  assert.ok(new Set(titles).size < titles.length)
  assert.ok(titles.some((t) => t.length > 120))
})

test('both kinds present and every figure is demo or unknown', () => {
  assert.ok(ITEMS.some((i) => i.kind === 'action') && ITEMS.some((i) => i.kind === 'review'))
  for (const i of ITEMS) for (const t of [i.quota, i.tokens, i.cost]) assert.ok(/demo|unknown/.test(t))
  for (const i of ITEMS) for (const w of i.workers) assert.ok(w.model.includes('demo'))
})
