// The Janitor's cleanup, the half that acts, and its command line. It takes one item number and reads
// the owner's own reply on that item from Orca's records: what the bot says the owner answered counts
// for nothing. It acts only on rows of the card on that item, looks at each again just before, and
// skips any that changed. Nothing is forced.
import { homedir } from 'node:os'
import { NO_DAYS, commitUrl, linked, readReplies, resultText, tidy } from './cleanup.mjs'
import { main } from './cleanfind.mjs'
import { GIT_CONFIG, saveAndRemove } from './cleansave.mjs'
import { exec as realExec, findAgain, isVouchedFor, openContext } from './cleanread.mjs'
import { mentions } from './digest.mjs'
import { openState, readCardItem } from './cleanstate.mjs'
import { DAY_MS, stop } from './collect.mjs'
import { orcaDataDir } from './collectread.mjs'

/** Who owns what is read again when it is older than this. */
const FRESH_MS = 30000

// Each one refuses by itself what it should not touch: Orca keeps a busy chat and a workspace with
// changes, and Git deletes the branch only while it is still at the commit on the card.
const ACTS = {
  chat: (t) => ['orca', ['bot', 'chats', 'close', t.id, '--bot', t.bot, '--json']],
  missing: (t) => ['git', [...GIT_CONFIG, '-C', t.dir, 'worktree', 'remove', t.path]],
  branch: (t) => ['git', [...GIT_CONFIG, '-C', t.dir, 'update-ref', '--no-deref', '-d', `refs/heads/${t.name}`, t.oid]],
  remote: (t) => ['git', [...GIT_CONFIG, '-C', t.dir, 'push', 'origin', '--delete', `refs/heads/${t.name}`]],
  worker: (t) => ['orca', ['orchestration', 'worker-release', '--dispatch', t.id, '--json']],
  workspace: (t) => ['orca', ['worktree', 'rm', '--worktree', `id:${t.id}`, '--json']],
  automation: (t) => ['orca', ['automations', 'edit', t.id, '--disabled', '--json']],
  pr: (t) => ['gh', ['pr', 'close', String(t.number), '--repo', `github.com/${t.github}`]]
}
/** What brings a deleted branch back: its commit, and the pull request that merged it. */
function undo(row) {
  if (!['branch', 'remote'].includes(row.kind)) return ''
  const { oid } = row.target
  const repo = row.repoUrl?.replace('https://github.com/', '')
  const pr = row.why.startsWith('merged in pull request') ? `, ${linked(row.why, row.links?.why)}` : ''
  return `was at commit ${repo ? `[${oid}](${commitUrl(repo, oid)})` : oid}${pr}`
}

const json = (text) => {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

/** Why a command did not do it, in the program's own words, or '' when it gave none. Orca leaves some
 *  chats open and says why for each; it then exits with 1, so the answer is on the failure too. */
function reason(ctx, out, err) {
  const answer = json(out)
  const said = answer?.result?.chats?.find((c) => c.status === 'refused')?.reason ?? answer?.error?.message ?? String(err ?? '').split('\n').map((l) => l.trim()).filter(Boolean).at(-1)
  return typeof said === 'string' && !mentions(said, ctx.privateWords) ? tidy(said).replace(/[.\s]+$/, '') : ''
}

/** Orca's own refusal for one chat, when it names a reason. A general failure is not this. */
function refusedReason(out) {
  const said = json(out)?.result?.chats?.find((c) => c.status === 'refused')?.reason
  return typeof said === 'string' ? said : ''
}

async function applyRow(ctx, row) {
  let now
  try {
    now = await findAgain(ctx, row)
  } catch {
    return { state: 'skipped', note: 'it could not be checked again' }
  }
  if (!now) return { state: 'skipped', note: 'it is gone already or no longer a leftover' }
  if (now.hold) return { state: 'skipped', note: now.hold }
  if (now.safe !== row.safe || JSON.stringify(now.print) !== JSON.stringify(row.print)) return { state: 'skipped', note: 'it changed since the card' }
  if (row.kind === 'item') return { state: 'ask', note: `ask ${row.target.bot} to close it` }
  if (row.kind === 'unsaved') return saveAndRemove(ctx, now, isVouchedFor)
  const [program, args] = ACTS[row.kind](now.target)
  let worked = true
  let out = ''
  let err = ''
  try {
    out = await ctx.exec(program, args, { timeout: 180000 })
  } catch (e) {
    worked = false
    out = e?.out
    err = e?.err
  }
  const why = reason(ctx, out, err)
  if (row.kind === 'chat' && !worked && refusedReason(out)) {
    const said = reason(ctx, out, '')
    try {
      const listed = json(await ctx.exec('orca', ['bot', 'chats', '--bot', row.target.bot, '--json']))
      const id = String(row.target.id).replace(/^chat:/, '')
      const chat = (listed?.result?.chats ?? []).find((c) => String(c.id).replace(/^chat:/, '') === id)
      // Still open, including when a worker or some mail appeared after the card. Only a closed chat is done.
      if (chat && chat.closed !== true) return { state: 'ask', note: said ? `ask ${row.target.bot} to clear what is left: ${said}` : `ask ${row.target.bot} to clear what is left` }
    } catch {
      return { state: 'failed', note: 'the command failed, and the result could not be checked' }
    }
  }
  const because = why ? `: ${why}` : ''
  // What counts is how it is afterwards, not what the command said.
  try {
    if (!(await findAgain(ctx, row))) return { state: 'done', note: undo(row) }
  } catch {
    return { state: 'failed', note: worked ? 'the command ran, but the result could not be checked' : `the command failed${because}` }
  }
  return { state: 'failed', note: why ? `it was left as it is${because}` : worked ? 'it was left as it is' : 'the command refused or failed, and gave no reason' }
}

export async function cleanApply(argv, { clock = Date.now, home = homedir(), dataDir = orcaDataDir(), exec = realExec } = {}) {
  if (argv[0] !== '--self' || !argv[1] || argv[2] !== '--item' || !/^\d{1,9}$/.test(argv[3] ?? '') || argv.length !== 4) throw stop('Use: --self <your bot name> --item <number of the cleanup item>.')
  const [, self, , number] = argv
  const state = openState(home)
  return state.alone(async () => {
    const s = state.load()
    const open = () => openContext({ self, now: clock(), home, dataDir, exec })
    let ctx = await open()
    let at = clock()
    const card = s.current ? state.card(s.current) : null
    const item = card && (await readCardItem(dataDir, ctx.selfId, card))
    if (!item || !item.valid || item.number !== Number(number)) {
      throw stop(item?.valid ? `Item ${number} is not the current cleanup card, so nothing was removed. The current one is item ${item.number}.` : `Item ${number} is not a cleanup card that is waiting, or something on it is not what the finder wrote. Nothing was removed.`)
    }
    if (card.status === 'closed') return { did: 'nothing', message: 'This card was already carried out.', result: card.result ?? null, close: item.closed ? null : card.close }
    if (item.closed) throw stop(`Item ${number} is closed. Nothing was removed.`)

    if (item.replies.length) {
      const answer = item.replies.every((r) => r.mine) ? readReplies(item.replies.map((r) => r.text), card.rows) : null
      card.handled = item.replies.at(-1).id
      if (!answer) {
        card.status = 'open'
        await state.saveCard(card)
        return { did: 'nothing', message: 'The reply is not one of the answers on the card, names a number that is not there, or came after something else was written on the item. Nothing was removed and no part of it was used. Say so, post the card again and ask your owner for the whole answer.' }
      }
      const byNumber = (n) => card.rows.find((r) => r.n === n)
      for (const n of answer.keep) if (!s.keep.some((k) => k.key === byNumber(n).key)) s.keep.push({ key: byNumber(n).key, what: byNumber(n).what, since: clock() })
      card.kept = [...new Set([...(card.kept ?? []), ...answer.keep])]
      if (answer.decision?.kind === 'no') for (const r of card.rows) if (!card.results[r.n]) s.hidden[r.key] = clock() + NO_DAYS * DAY_MS
      // The keep list is saved before the answer is marked as read, so a cut never loses it.
      if (answer.decision?.kind === 'some') Object.assign(card, { status: 'applying', chosen: answer.decision.numbers })
      else if (answer.decision) Object.assign(card, { status: 'closed', close: answer.decision.kind === 'no' ? 'cancel' : 'done' })
      else if (card.status === 'applying') card.chosen = card.chosen.filter((n) => !answer.keep.includes(n))
      await state.save(s)
      await state.saveCard(card)
      if (answer.decision?.kind === 'no') return { did: 'nothing', message: `Answered No: these rows are not listed again for ${NO_DAYS} days.`, kept: answer.keep, close: 'cancel' }
      if (answer.decision?.kind === 'later') return { did: 'nothing', message: 'Answered Not now: the rows come back with the next card.', kept: answer.keep, close: 'done' }
      if (!answer.decision && card.status === 'open') return { did: 'nothing', message: 'Those rows are on the keep list. The rest of the card still waits for an answer.', kept: answer.keep }
    }
    if (card.status !== 'applying') return { did: 'nothing', message: 'Your owner has not answered this card. Nothing was removed.' }

    const chosen = card.rows.filter((r) => card.chosen.includes(r.n) && !card.kept?.includes(r.n))
    for (const row of chosen) {
      if (card.results[row.n]) continue // done before a cut
      const latest = await readCardItem(dataDir, ctx.selfId, card)
      if (!latest?.valid || latest.closed || latest.replies.length) return { did: 'part', message: latest?.replies.length ? 'Your owner replied while this ran, so it stopped. Run it again to use the new reply.' : 'The item was closed or changed while this ran, so it stopped.', left: chosen.filter((r) => !card.results[r.n]).length }
      if (clock() - at > FRESH_MS) {
        ctx = await open()
        at = clock()
      }
      card.results[row.n] = await applyRow(ctx, row)
      await state.saveCard(card)
    }
    const count = (x) => chosen.filter((r) => card.results[r.n].state === x).length
    const name = `card-${card.code}.result.md`
    await state.write(name, resultText({ code: card.code, rows: card.rows.filter((r) => card.results[r.n]), results: card.results }))
    Object.assign(card, { status: 'closed', close: 'done', result: state.file(name) })
    await state.saveCard(card)
    return { did: 'all', done: count('done'), skipped: count('skipped'), failed: count('failed'), ask: chosen.filter((r) => card.results[r.n].state === 'ask').map((r) => (r.kind === 'chat' ? { bot: r.target.bot, chat: r.target.id, why: card.results[r.n].note } : { bot: r.target.bot, item: r.target.number })), result: state.file(name), close: 'done' }
  })
}
await main(import.meta.url, cleanApply, 'The cleanup failed part way. Run it again: it continues where it stopped.')
