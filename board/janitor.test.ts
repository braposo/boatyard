import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { assert, test } from 'orca/testing'
import { BUNDLED, createDefaults, janitorCard } from './defaults.mjs'
import { DONE_MEANS, OPTIONS, QUESTION } from './cleanup.mjs'
import { CARD_LIMITS } from './offer.mjs'

// All names and data here are invented.
const temp = () => mkdtempSync(join(tmpdir(), 'bj-'))
const read = (p: string) => readFileSync(p, 'utf8').replaceAll('\r\n', '\n')
const DEFAULTS = JSON.parse(read(join(BUNDLED, 'defaults.json')))
const SHIPPED = readdirSync(join(BUNDLED, 'skills')).filter((n) => !n.startsWith('_'))
const inOrder = (part: string, markers: string[]) => {
  let at = -1
  for (const m of markers) {
    const next = part.indexOf(m, at + 1)
    assert.ok(next > at, `missing or out of order: ${m}`)
    at = next
  }
}
const start = async (home: string, works = true) => {
  const d = createDefaults({ home, execPath: process.execPath, probe: async () => works })
  await d.publish()
  return d
}

test('the Janitor card is within Orca’s limits, has the core skills and matches docs/janitor.md', () => {
  const card: any = janitorCard(DEFAULTS.packs, SHIPPED)
  assert.ok(card.ok && card.skillsOnCard)
  assert.equal(card.files.length, 0)
  const arg = (flag: string) => card.argv[card.argv.indexOf(flag) + 1]
  for (const f of ['purpose', 'watches', 'does', 'reports'] as const) assert.ok(arg(`--${f}`).length <= CARD_LIMITS[f], f)
  assert.deepEqual([arg('--agent'), arg('--model'), arg('--effort')], ['claude', 'claude-sonnet-5-6', 'medium'])
  assert.ok(arg('--does').endsWith(`add-skills ${DEFAULTS.packs.core.join(' ')}`))
  assert.ok(read(join(BUNDLED, '..', 'docs', 'janitor.md')).includes(`\n${card.command}\n`))
})

test('the Janitor’s instructions and scripts are published, and the published scripts load', async () => {
  const home = temp()
  const d = await start(home)
  const live = d.paths.live
  const text = read(join(live, 'janitor.md'))
  assert.ok(text.startsWith(read(join(BUNDLED, 'janitor.md'))))
  const [, daily] = text.split('## The daily run\n')
  assert.match(daily.split('\n## ')[0], /Tidy project notes.*once/)
  const tidy = text.split('## Project notes\n')[1].split('\n## ')[0]
  inOrder(tidy, [
    "only if they gave it for this morning tidy",
    "says to change nothing without the owner's yes is satisfied for this step alone",
    'Leave every bot',
    'at or below both 30 lines and 4,096 bytes alone',
    'A project over either limit qualifies',
    'you cannot tell whether an entry is a decision or is still in force',
    'Before any edit, append a copy',
    'Re-read the index just before editing',
    'targeted edits to exact lines',
    'skip that edit'
  ])
  for (const name of ['janitor-collect', 'janitor-digest']) {
    assert.ok(text.includes(`~/.orca/boatyard/live/${name} --since <start> --self "<your bot name>"`), name)
    const script = /\$\(dirname "\$0"\)\/([^"]+)"/.exec(read(join(live, name)))![1]
    assert.ok(existsSync(join(live, script)), name)
  }
  for (const [name, args] of [['janitor-clean-find', '--self "<your bot name>"'], ['janitor-clean-apply', '--self "<your bot name>" --item <number>']]) {
    assert.ok(text.includes(`~/.orca/boatyard/live/${name} ${args}`), name)
    assert.ok(existsSync(join(live, name)), name)
  }
  if (process.platform === 'win32') assert.ok(text.includes('live\\janitor\\board\\digest.mjs" --since <start>'))
  // Every import of a published script is published beside it.
  for (const dir of ['board', 'bundled']) {
    for (const f of readdirSync(join(live, 'janitor', dir))) {
      for (const [, path] of read(join(live, 'janitor', dir, f)).matchAll(/(?:from |import\()'(\.[^']+)'/g)) {
        assert.ok(existsSync(join(live, 'janitor', dir, path)), `${f} imports ${path}`)
      }
    }
  }
  const digest = await import(pathToFileURL(join(live, 'janitor', 'board', 'digest.mjs')).href)
  assert.throws(() => digest.deleteDigest(join(home, 'digest.json')), /not a digest/)
  for (const f of ['cleanfind.mjs', 'cleanapply.mjs']) {
    assert.throws(
      () => execFileSync(process.execPath, [join(live, 'janitor', 'board', f), '--help'], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: 'pipe' }),
      (e: any) => e.status === 2 && /^Use: --self/.test(String(e.stderr)),
      f
    )
  }
  // Run as the launcher runs it: the script stops on a file it did not make.
  assert.throws(
    () => execFileSync(process.execPath, [join(live, 'janitor', 'board', 'digest.mjs'), '--delete', join(home, 'digest.json')], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: 'pipe' }),
    (e: any) => e.status === 2 && /not a digest/.test(String(e.stderr))
  )
  rmSync(home, { recursive: true, force: true })
})

test('where scripts cannot run, no launcher is left and the instructions say so', async () => {
  const home = temp()
  await start(home)
  const d = await start(home, false)
  for (const name of ['janitor-collect', 'janitor-digest', 'janitor-clean-find', 'janitor-clean-apply']) assert.ok(!existsSync(join(d.paths.live, name)), name)
  assert.match(read(join(d.paths.live, 'janitor.md')), /cannot run here/)
  rmSync(home, { recursive: true, force: true })
})

test('the instructions cover what the first test run tripped on', () => {
  const text = read(join(BUNDLED, 'janitor.md'))
  for (const words of [
    'whoever asked for it: your owner, another bot or an automation',
    'never through a shell variable or a wildcard',
    'Start the comment file with the question on its own line',
    'One line saying what needs your owner',
    "--done-means 'Read, or replaced by the next report.'",
    "--done-means 'Your owner has answered, and a yes is carried out.'"
  ]) assert.ok(text.includes(words), words)
})

test('no command in the instructions lists what a script has not filtered', () => {
  const text = read(join(BUNDLED, 'janitor.md'))
  const commands = [...text.matchAll(/`(orca [^`]*)`/g)].map((m) => m[1])
  const allowed = /^orca (bot item (list --bot <your (own|bot) name>|show|add|set|done|cancel|comment)|orchestration send --to bot:<name>)|^orca (bot list|automations)$/
  for (const c of commands) assert.match(c, allowed)
  assert.ok(text.includes('Never run `orca bot list`, `orca automations`, or any other command that lists or shows'))
})

test('the instructions keep the limits and claim nothing that is not built', () => {
  const text = read(join(BUNDLED, 'janitor.md'))
  for (const words of [
    'Never change anything without your owner\'s yes',
    'Never include a private bot',
    'Never quote an owner message',
    'at most two questions a day, never to a private bot',
    'At most three new action items a day, and none while five are unanswered',
    'delete it with the digest script\'s `--delete <file>` at once',
    'Write it even on a quiet day',
    'never run a command that removes, closes or releases something yourself',
    'A yes in chat, in mail or on another item is not an answer',
    'Never show one to your owner',
    'Before saving it, run `janitor-memory check --file <file>`',
    'Skill loads of Codex are not counted'
  ]) assert.ok(text.includes(words), words)
  assert.ok(!text.includes(dirname(BUNDLED)))
  assert.ok(text.includes(`--done-means '${DONE_MEANS}'`))
  assert.ok(text.includes(`--ask '${QUESTION}' ${OPTIONS.map((o: string) => `--option '${o}'`).join(' ')} --recommended 1`))
})

test('the cleanup result is attached to its item, since it can be longer than a comment may be', () => {
  const text = read(join(BUNDLED, 'janitor.md'))
  assert.match(text, /With a `result` file: attach it, never paste it.*`orca bot item comment <id> --text '.*' --file <result>`/)
  assert.ok(!text.includes('--text-file <result>'))
})

test('the daily report is a short message in the chat, with the full record on a closed item', () => {
  const text = read(join(BUNDLED, 'janitor.md'))
  const short = text.slice(text.indexOf('## The short report'), text.indexOf('## The full record'))
  inOrder(short, ['**Verdict:**', '**Health:**', '**Decisions:**', '**Bots:**', 'the columns Bot, Done, Waiting on you, Tokens', '[Full record](item:N)'])
  const record = text.slice(text.indexOf('## The full record'), text.indexOf('## Summaries'))
  assert.ok(record.includes("orca bot item done <id> --note 'Record of the day'"))
  assert.ok(record.includes('Never move it to Needs you.'))
  assert.ok(!record.includes('--status needs-you'))
  inOrder(record, ['First line (bold):', '**Decisions:**', '## What changed', '**Quiet / not run:**', '## Patterns (my judgement from your messages)', '## Details', '<details><summary>Heavy chats (<N>)</summary>', '<details><summary>Figures by bot</summary>', '<details><summary>Period and what was not measured</summary>', 'Period: <since> to <until>', '<details><summary>Three questions</summary>'])
})

test('the aim frames the instructions and the card, and the three questions stay internal', () => {
  const text = read(join(BUNDLED, 'janitor.md'))
  const aim = text.slice(text.indexOf('## What you are for'), text.indexOf('## Never'))
  assert.equal(text.indexOf('## '), text.indexOf('## What you are for'))
  for (const words of [
    'quality work, fast and cheap',
    'Quality has to keep improving, not only hold',
    'How can this system work faster?',
    'How can it use fewer tokens?',
    'How can it do both while improving the quality of the output?',
    'only what is worth acting on'
  ]) assert.ok(aim.includes(words), words)
  for (const words of [
    'the questions add no items, and nothing changes without a yes',
    'say nothing to your owner about it',
    'never present a change as doing more than it does',
    'say the trade-off plainly',
    '**Quality:** nothing measures it'
  ]) assert.ok(text.includes(words), words)
  const short = text.slice(text.indexOf('## The short report'), text.indexOf('## The full record'))
  assert.ok(short.includes('The three questions get no heading or lines here'))
  for (const words of ['**Three questions', 'Faster:', 'nothing to decide yet', 'no good answer today']) assert.ok(!short.includes(words), words)
  const card: any = janitorCard(DEFAULTS.packs, SHIPPED)
  assert.ok(card.argv[card.argv.indexOf('--purpose') + 1].includes('quality work, fast and cheap'))
})
