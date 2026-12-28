// Orca checks each panel answer as strict JSON and fails the whole request on anything else, such as
// one property set to `undefined`. The test kit does not, so these call the handlers bare.
import { readFileSync } from 'node:fs'
import { assert, test } from 'orca/testing'
// The named factory: the default export is the live plugin, with your real settings and Orca.
import { createActivate } from '../worker.mjs'

/** The paths of the values Orca refuses. */
function refused(v: unknown, path = 'answer'): string[] {
  if (v === null || typeof v === 'string' || typeof v === 'boolean' || Number.isFinite(v)) return []
  if (Array.isArray(v)) return v.flatMap((x, i) => refused(x, `${path}.${i}`))
  if (typeof v === 'object' && [Object.prototype, null].includes(Object.getPrototypeOf(v))) return Object.entries(v as object).flatMap(([k, x]) => refused(x, `${path}.${k}`))
  return [`${path}: ${String(v)}`]
}

function handlers(deps: object) {
  const found: Record<string, (input?: unknown) => Promise<any>> = {}
  const nothing: any = () => new Proxy(function () {}, { get: (_, k) => (k === 'then' ? undefined : nothing()), apply: () => Promise.resolve(undefined) })
  const panes = [{ terminalId: 't1', title: 'Pane work', agent: 'claude', state: 'done', stateStartedAt: 1 }]
  const space = { id: 'r::/w', name: 'w', path: '/x/w', status: { terminalCount: 1 } }
  const host = { call: async (name: string) => (name === 'workspace.list' ? { workspaces: [space], truncated: false } : { agents: panes }) }
  const timers = { setTimer: () => 0, clearTimer() {} }
  const offline = async () => { throw Object.assign(new Error('offline'), { code: 'cli_failed' }) }
  createActivate({ run: offline, read: offline, timers, defaults: { read: async () => ({}), publish: async () => null, projects: () => ({}) }, ...deps } as any)({ panels: { handle: (n: string, f: any) => (found[n] = f), post() {} }, events: { on() {} }, commands: nothing(), log() {}, host, storage: nothing(), statusBar: nothing(), editors: nothing() } as any)
  return found
}

test('the Status answer is strict JSON with a running chat worker and one whose pane says done', async () => {
  const session = '11111111-1111-4111-8111-111111111111'
  const ok = (result: object) => JSON.stringify({ ok: true, result })
  const sup = (dispatchId: string, terminal: string) => ({ dispatchId, taskId: `t_${dispatchId}`, state: 'ready', liveness: 'live', agent: 'claude', terminal, terminalState: 'active', workspace: 'r::/w' })
  const run = async (args: string[]) => {
    const k = args.join(' ')
    if (k === 'bot list --json') return ok({ bots: [] })
    if (k === 'orchestration worker-list --json') return ok({ workers: [sup('ctx_chat', 'sw_1'), sup('ctx_pane', 't1')] })
    if (k.startsWith('orchestration worker-show ')) return ok({ dispatch: { id: args[3], assigneePaneKey: args[3] === 'ctx_chat' ? `structured-agent-session-${session}:1` : null } })
    if (k === 'agent list --json') return ok({ agents: [{ orcaSessionId: session, kind: 'chat', agent: 'claude', state: 'working', worktreeId: 'r::/w' }] })
    if (k.startsWith('worktree ps ')) return ok({ worktrees: [{ worktreeId: 'r::/w', agents: [{ orcaSessionId: session, stateStartedAt: 5 }] }] })
    throw Object.assign(new Error('unexpected'), { code: 'cli_failed' })
  }
  const answer = await handlers({ run, read: async () => { throw new Error('unused') } })['workers.read']()
  assert.equal(answer.ok, true, answer.message)
  assert.equal(answer.running.length, 2)
  assert.deepEqual(refused(answer), [])
})

test('every panel answer leaves as strict JSON, whatever it was built from', async () => {
  const board = { items: [{ since: undefined, age: NaN, at: [undefined] }], finished: [], usage: [] }
  const answer = await handlers({ read: async () => board })['board.read']()
  assert.deepEqual(refused(answer), [])
  // Every handler is registered through the one function that makes that copy.
  const source = readFileSync(new URL('../worker.mjs', import.meta.url), 'utf8')
  assert.equal(source.split('orca.panels.handle(').length - 1, 1)
})
