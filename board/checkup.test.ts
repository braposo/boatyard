import { assert, test } from 'orca/testing'
import { checkup, groupItemsByStatus } from './checkup.mjs'
import { TEMPLATES, isTemplateLink } from './templates.mjs'
import { normalizeItem } from './normalize.mjs'

const DAY = 86400000
const NOW = 1800000000000
const it = (n: number, bot: string, status: string, o: any = {}) => ({ id: `u${n}`, number: n, bot, title: `Item ${n}`, status, createdAt: NOW - 1 * DAY, waitingSince: NOW - DAY, failedAt: [], workers: [], ...o })

test('counts per bot: statuses, needs you, oldest, stale waiting, recent failures', () => {
  const items = [
    it(1, 'Alpha', 'planned', { createdAt: NOW - 20 * DAY }),
    it(2, 'Alpha', 'in_progress', { failedAt: [NOW - DAY, NOW - 5 * DAY, null] }),
    it(3, 'Alpha', 'waiting', { waitingSince: NOW - 4 * DAY }),
    it(4, 'Alpha', 'waiting', { waitingSince: NOW - 2 * DAY }),
    it(5, 'Alpha', 'needs_you', { waitingSince: NOW - 9 * DAY }),
    it(6, 'Beta', 'planned', { createdAt: null })
  ]
  const rows = checkup(items, ['Alpha', 'Beta', 'Idle'], NOW)
  assert.deepEqual(rows.map((r: any) => r.bot), ['Alpha', 'Beta', 'Idle'])
  const a: any = rows[0]
  assert.deepEqual(a.byStatus, { planned: 1, in_progress: 1, waiting: 2, needs_you: 1 })
  assert.equal(a.open, 5)
  assert.equal(a.needsYou, 1)
  assert.equal(a.oldest.number, 1)
  assert.equal(a.staleCount, 2)
  assert.equal(a.failed, 1) // the 5 day old one is outside the window, the unknown time is never guessed
  assert.equal((rows[1] as any).oldest, null)
  assert.equal((rows[2] as any).open, 0)
  assert.deepEqual(a.items.map((i: any) => i.number), [1, 2, 3, 4, 5])
  assert.deepEqual(
    groupItemsByStatus(a.items).map((g: any) => [g.status, g.label, g.items.map((i: any) => i.number)]),
    [
      ['needs_you', 'Needs you', [5]],
      ['in_progress', 'In progress', [2]],
      ['waiting', 'Waiting', [3, 4]],
      ['planned', 'Planned', [1]]
    ]
  )
  assert.deepEqual(
    groupItemsByStatus([it(7, 'Alpha', 'custom', { statusLabel: 'Custom' })]).map((g: any) => [g.status, g.label, g.items.length]),
    [['custom', 'Custom', 1]]
  )
})

test('reads real times from an item and never guesses a missing one', () => {
  const raw = { uid: 'x1', number: 3, title: 't', status: 'waiting', chat: { kind: 'home' }, links: [{ kind: 'dispatch', ref: 'ctx_1', state: 'failed', agent: 'claude', settledAt: 1700000000000 }, { kind: 'dispatch', ref: 'ctx_2', state: 'failed' }, { kind: 'dispatch', ref: 'ctx_3', state: 'working' }], wait: { at: 1700000001000 }, createdAt: 1699999999000, lastActivityAt: 1700000005000 }
  const out: any = normalizeItem(raw, 'Alpha')
  assert.equal(out.createdAt, 1699999999000)
  assert.equal(out.waitingSince, 1700000001000)
  assert.deepEqual(out.failedAt, [1700000000000, null])
  const bare: any = normalizeItem({ uid: 'x2', number: 4, title: 't', status: 'planned', links: [] }, 'Alpha')
  assert.equal(bare.createdAt, null)
  assert.equal(bare.waitingSince, null)
})

test('template list is short, linked only to the allowed addresses, and copies no upstream text', () => {
  assert.ok(TEMPLATES.length >= 1 && TEMPLATES.length <= 5)
  for (const t of TEMPLATES as any[]) {
    assert.ok(isTemplateLink(t.share) && isTemplateLink(t.source), t.name)
    assert.ok(!/eggbot|make-bot-ui|gmail|slack|grok/i.test(`${t.name} ${t.purpose} ${t.note}`), t.name)
  }
  for (const bad of ['http://share.orca.dev/bots/share/38f4ad337b404064a5ea295b9880d841', 'https://share.orca.dev/bots/share/xyz', 'https://share.orca.dev.evil.example/bots/share/38f4ad337b404064a5ea295b9880d841', 'https://github.com/posaune0423/pstack-orca/tree/main/bots/x', 'javascript:alert(1)', 'https://github.com/evil/pstack-orca/tree/e3516875f9dcb4de817c81fe65b7d7c9569e344e/bots/x', 5, null]) assert.equal(isTemplateLink(bad as any), false, String(bad))
})
