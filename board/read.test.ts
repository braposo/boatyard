import { assert, test } from 'orca/testing'
import { readBoard } from './read.mjs'
import { BOT_NAME } from './normalize.mjs'

const env = (items, nextCursor, counts) => JSON.stringify({ ok: true, result: { botId: 'b', botName: BOT_NAME, items, counts, ...(nextCursor ? { nextCursor } : {}) } })
const it = (n) => ({ uid: `u${n}`, number: n, title: `T${n}`, status: 'planned', chat: { kind: 'chat' }, links: [] })

test('follows nextCursor until it ends and passes it only from the CLI answer', async () => {
  const seen = []
  const pages = [env([it(1)], '1:1', { planned: 3 }), env([it(2)], '2:2', { planned: 3 }), env([it(3)], undefined, { planned: 3 })]
  const out = await readBoard(async (cursor) => { seen.push(cursor); return pages[seen.length - 1] })
  assert.deepEqual(seen, [undefined, '1:1', '2:2'])
  assert.equal(out.items.length, 3)
  assert.equal(out.pageCount, 3)
  assert.equal(out.countsMatch, true)
  assert.equal(out.truncated, false)
})

test('a hostile or repeated cursor is refused', async () => {
  const code = async (fn) => { try { await fn() } catch (e) { return e.code } return null }
  assert.equal(await code(() => readBoard(async () => env([it(1)], '--evil x', { planned: 1 }))), 'bad_output')
  assert.equal(await code(() => readBoard(async () => env([it(1)], '1:1', { planned: 1 }))), 'bad_output')
})

test('stops at the page cap and says so', async () => {
  let n = 0
  const out = await readBoard(async () => { n += 1; return env([it(n)], `${n}:${n}`, { planned: 999 }) })
  assert.equal(out.truncated, true)
  assert.equal(out.items.length, 10)
  assert.equal(out.countsMatch, null)
})

test('runner failures keep their code; non-JSON becomes bad_output', async () => {
  const code = async (fn) => { try { await fn() } catch (e) { return e.code } return null }
  assert.equal(await code(() => readBoard(async () => { throw Object.assign(new Error('x'), { code: 'cli_missing' }) })), 'cli_missing')
  assert.equal(await code(() => readBoard(async () => 'not json')), 'bad_output')
})
