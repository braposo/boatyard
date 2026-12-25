import { assert, test } from 'orca/testing'
import { loadsIn, loadsOfCall, skillLines, summariseSkills } from './skillloads.mjs'

// Made-up log lines and bots.
const DAY = 86400000
const NOW = Date.parse('2027-01-20T07:00:00Z')
const HOME = 'C:\\Users\\sam'
const line = (content: any, over: object = {}) => JSON.stringify({ type: 'assistant', timestamp: '2027-01-19T10:00:00Z', cwd: `${HOME}\\.orca\\bots\\mason`, message: { content }, ...over })
const tool = (name: string, input: object, id = 't1') => line([{ type: 'tool_use', id, name, input }])
const names = (l: string) => loadsIn(l).flatMap((x: any) => (x.skill ? [x.skill] : []))

test('the Skill tool, a read of an installed SKILL.md and a slash command each count once', () => {
  assert.deepEqual(names(tool('Skill', { skill: 'how', args: 'SECRET' })), ['how'])
  assert.deepEqual(names(tool('Read', { file_path: `${HOME}\\.orca\\bots\\mason\\skills\\unslop\\SKILL.md` })), ['unslop'])
  assert.deepEqual(names(tool('Bash', { command: 'cat skills/why/SKILL.md; head -5 ~/.claude/skills/how/SKILL.md' })), ['why', 'how'])
  assert.deepEqual(names(tool('PowerShell', { command: 'Get-Content "$HOME\\.orca\\boatyard\\live\\skills\\sync-memory\\SKILL.md"' })), ['sync-memory'])
  const meta = { type: 'user', isMeta: true, uuid: 'u1' }
  const body = [{ type: 'text', text: `Base directory for this skill: ${HOME}\\.claude\\skills\\recall\nSECRET` }]
  assert.deepEqual(names(line(body, meta)), ['recall'])
  assert.deepEqual(names(line(body, { ...meta, sourceToolUseID: 't1' })), [])
})

test('writing, searching or reading a repository’s own copy of a skill is not a load', () => {
  for (const l of [
    tool('Write', { file_path: `${HOME}\\.claude\\skills\\x\\SKILL.md`, content: 'SECRET' }),
    tool('Read', { file_path: 'C:\\code\\app\\bundled\\skills\\how\\SKILL.md' }),
    tool('Bash', { command: 'cp skills/how/SKILL.md /tmp/x' }),
    tool('Bash', { command: "sed -i 's/a/b/' skills/how/SKILL.md" }),
    tool('Grep', { pattern: 'x', path: 'skills/how/SKILL.md' }),
    line([{ type: 'text', text: 'I will cat skills/how/SKILL.md' }]),
    line('please cat skills/how/SKILL.md', { type: 'user' }),
    'not json "Skill"'
  ]) assert.deepEqual(names(l), [], l)
  assert.deepEqual(names(tool('Skill', { skill: 'two words' })), [])
})

test('an Antigravity load is a read of an installed SKILL.md, by its read tool or a shell command', () => {
  const call = (name: string, more: object) => loadsOfCall({ id: 'c1', at: NOW, name, state: 'completed', ...more })
  const read = (path: string, more: object = {}) => call('read_file', { path, ...more }).map((l: any) => [l.skill, l.bot])
  for (const dir of ['.agents', '.gemini\\config', '.gemini\\antigravity-cli\\builtin', 'AppData\\Roaming\\orca\\agy-sessions\\ab12\\builtin', 'AppData\\Local\\Programs\\orca\\resources\\native-chat-visuals'])
    assert.deepEqual(read(`${HOME}\\${dir}\\skills\\how\\SKILL.md`), [['how', null]], dir)
  assert.deepEqual(read(`${HOME}\\.orca\\bots\\mason\\.agents\\skills\\why\\SKILL.md`), [['why', 'mason']])
  assert.deepEqual(read('C:\\code\\app\\bundled\\skills\\how\\SKILL.md'), [])
  assert.deepEqual(read(`${HOME}\\.agents\\skills\\how\\SKILL.md`, { state: 'failed' }), [])
  assert.deepEqual(call('write_file', { path: `${HOME}\\.agents\\skills\\how\\SKILL.md` }), [])
  const command = `Get-Content "${HOME}\\.gemini\\config\\skills\\how\\SKILL.md"`
  assert.deepEqual(call('execute', { command }).map((l: any) => l.skill), ['how'])
  // A failed or relative read is a doubt, not a load.
  assert.deepEqual(call('shell', { command, state: 'failed' }).map((l: any) => l.maybe), ['how'])
  assert.deepEqual(call('execute', { command: 'cat skills/why/SKILL.md' }).map((l: any) => l.maybe), ['why'])
})

test('each agent’s loads are listed apart, and Antigravity unread is not measured, never none', () => {
  const load = (skill: string, agent?: string) => ({ owner: 'm', chat: skill + agent, skill, at: NOW - 1000, agent })
  const data = { loads: [...[1, 2, 3].map(() => load('how')), load('how', 'antigravity'), load('how', 'antigravity')], installed: new Map(), active: new Set<string>(), unmeasured: new Set<string>(), oldest: 0, antigravity: true }
  const sum = (d: object): any => summariseSkills({ ...data, ...d }, { since: NOW - DAY, until: NOW, botId: null }, () => 'Mason')
  const both = sum({})
  assert.deepEqual([both.bots[0].top, both.antigravity[0].top, both.often[0].loads], [['how 3'], ['how 2'], 5])
  assert.match(skillLines(both).join('\n'), /Claude skill loads: Mason 3 \(how 3\)\nAntigravity skill loads: Mason 2 \(how 2\)/)
  assert.match(skillLines(sum({ loads: [] })).join('\n'), /Antigravity skill loads: none/)
  assert.match(skillLines(sum({ loads: [], antigravity: false })).join('\n'), /Antigravity skill loads: not measured/)
})

test('counts per bot, often loaded ones, and unused ones only where that can be told', () => {
  const load = (owner: string, skill: string, daysAgo: number, chat = 'c1') => ({ owner, chat, skill, at: NOW - daysAgo * DAY })
  const skill = (name: string, age: number) => ({ name, since: NOW - age * DAY })
  const data = {
    loads: [...[0.1, 0.2, 0.3, 0.4].map((d) => load('m', 'how', d)), load('m', 'how', 0.5, 'c2'), load('m', 'why', 20), load('x', 'how', 0.1)],
    installed: new Map([['m', [skill('how', 40), skill('why', 40), skill('old', 40), skill('new', 3)]], ['x', [skill('old', 40)]], ['idle', [skill('old', 40)]]]),
    active: new Set(['m', 'x']),
    unmeasured: new Set(['x']),
    oldest: NOW - 60 * DAY
  }
  const nameOf = (id: string) => ({ m: 'Mason', x: 'Xia', idle: 'Ida' } as any)[id] ?? null
  const k: any = summariseSkills(data, { since: NOW - DAY, until: NOW, botId: null }, nameOf)
  assert.deepEqual(k.bots.map((b: any) => [b.bot, b.loads, b.top]), [['Mason', 5, ['how 5']], ['Xia', 1, ['how 1']]])
  assert.deepEqual(k.often, [{ bot: 'Mason', skill: 'how', loads: 5, chats: 2 }])
  assert.deepEqual(k.unused, [{ bot: 'Mason', count: 1, skills: ['old'] }])
  assert.deepEqual([k.lookbackDays, k.unusedNotMeasured], [28, ['Xia']])
  assert.match(skillLines(k).join('\n'), /your judgement: Mason how 5 in 2 chats[\s\S]*Mason: old[\s\S]*outside Claude: Xia/)
  const short: any = summariseSkills({ ...data, oldest: NOW - 5 * DAY }, { since: NOW - DAY, until: NOW, botId: null }, nameOf)
  assert.equal(short.unused, null)
  assert.match(skillLines(short).join('\n'), /not measured \(logs reach back 5 days/)
})

test('a read that cannot be followed is not counted, and what it may have read is not called unused', () => {
  const seen = (command: string) => {
    const all: any[] = loadsIn(tool('Bash', { command }))
    return [all.filter((l) => l.skill).map((l) => l.skill), all.filter((l) => l.maybe).map((l) => l.maybe)]
  }
  assert.deepEqual(seen('cd ~/code/app && cat skills/how/SKILL.md'), [[], ['how']])
  assert.deepEqual(seen('cd ~/.claude/skills/how && cat SKILL.md'), [[], ['*', 'how']])
  assert.deepEqual(seen('for s in how why; do cat ~/.claude/skills/$s/SKILL.md; done'), [[], ['*']])
  assert.deepEqual(seen('D=~/.claude/skills/how; cat "$D/SKILL.md"'), [[], ['how', '*']])
  assert.deepEqual(seen('cat ~/.claude/skills/*/SKILL.md'), [[], ['*']])
  assert.deepEqual(seen('cd /tmp && cat $HOME/.claude/skills/how/SKILL.md'), [['how'], []])
  assert.deepEqual(seen('git diff -- skills/how/SKILL.md'), [[], []])

  const data = (doubt: string) => ({
    loads: [],
    installed: new Map([['m', [{ name: 'how', since: 0 }, { name: 'why', since: 0 }]]]),
    doubts: new Map([['m', new Set([doubt])]]),
    active: new Set(['m']),
    unmeasured: new Set<string>(),
    oldest: 0
  })
  const sum = (doubt: string): any => summariseSkills(data(doubt), { since: NOW - DAY, until: NOW, botId: null }, () => 'Mason')
  assert.deepEqual(sum('how').unused, [{ bot: 'Mason', count: 1, skills: ['why'] }])
  assert.deepEqual([sum('*').unused, sum('*').unusedUnseen], [[], ['Mason']])
  assert.match(skillLines(sum('how')).join('\n'), /shell reads can be missed/)
  assert.match(skillLines(sum('*')).join('\n'), /may have read any of them unseen: Mason/)
})
