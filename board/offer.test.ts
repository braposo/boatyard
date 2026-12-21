import { assert, test } from 'orca/testing'
import { LIMITS, buildOffer } from './offer.mjs'

const form = (o: any = {}) => ({ name: 'Example Bot', purpose: 'Keeps the invented backlog tidy.', audience: 'the invented owner', never: 'Never send anything outside the team.', ...o })

test('builds the exact fixed argv from the four fields', () => {
  const out: any = buildOffer(form())
  assert.equal(out.ok, true)
  assert.deepEqual(out.argv, ['bot', 'create', '--offer', '--name', 'Example Bot', '--purpose', 'Keeps the invented backlog tidy.', '--does', 'Never: Never send anything outside the team.', '--reports', 'Reports to the invented owner'])
  assert.equal(out.command, "orca bot create --offer --name 'Example Bot' --purpose 'Keeps the invented backlog tidy.' --does 'Never: Never send anything outside the team.' --reports 'Reports to the invented owner'")
  assert.ok(out.message.endsWith(out.command))
})

test('trims values and ignores extra fields', () => {
  const out: any = buildOffer(form({ name: '  Padded  ', extra: '--json', agent: 'x' }))
  assert.equal(out.argv[4], 'Padded')
  assert.ok(!out.argv.includes('--json') && !out.argv.includes('--agent'))
})

test('refuses empty, missing and non-string input', () => {
  for (const f of ['name', 'purpose', 'audience', 'never']) {
    for (const bad of ['', '   ', undefined, null, 5, ['x']]) {
      const out: any = buildOffer(form({ [f]: bad }))
      assert.equal(out.ok, false)
      assert.equal(out.field, f)
      assert.equal(out.code, 'empty')
    }
  }
  for (const bad of [null, undefined, 'x', 5]) assert.equal((buildOffer(bad as any) as any).ok, false)
})

test('refuses oversized input and accepts exactly the limit', () => {
  for (const f of Object.keys(LIMITS)) {
    const over: any = buildOffer(form({ [f]: 'a'.repeat((LIMITS as any)[f] + 1) }))
    assert.equal(over.ok, false)
    assert.equal(over.code, 'too_long')
    assert.equal(over.field, f)
    assert.equal((buildOffer(form({ [f]: 'a'.repeat((LIMITS as any)[f]) })) as any).ok, true)
  }
})

test('refuses flag lookalikes, quotes, shell symbols and line breaks', () => {
  for (const bad of ['--json', '-x', "it's", 'say "hi"', 'a`b`', '$(x)', 'a\\b', 'a|b', 'a&b', 'a>b', 'a*b', 'line\nbreak', 'tab\there', '\u2019curly', 'nul\u0000']) {
    for (const f of ['purpose', 'audience', 'never']) assert.equal((buildOffer(form({ [f]: bad })) as any).ok, false, `${f}: ${JSON.stringify(bad)}`)
  }
  for (const bad of ['-x', '_x', 'a/b', 'a;b', 'a\nb', "a'b"]) assert.equal((buildOffer(form({ name: bad })) as any).ok, false, bad)
})
