// Which chats the cleanup may offer to close: the items filed under each one, and the chats that are
// working or still owed an answer. Both are read from Orca's databases, which are opened read-only.
// The second list follows the reasons Orca's own `bot chats close` leaves a chat open, as far as its
// records show them. What it misses, Orca still refuses, and the result says why.
import { plain, withDbs } from './collectread.mjs'

/** Chat id -> how many open items it holds, and the numbers of its closed ones. */
export function chatItems(ctx) {
  return withDbs(ctx.dataDir, ['bot-items.sqlite'], (db) => {
    const out = new Map()
    for (const i of db.all('select chat_id chat, number, status from items where chat_id is not null order by number')) {
      const id = plain(i.chat)
      const of = out.get(id) ?? out.set(id, { open: 0, closed: [] }).get(id)
      if (['done', 'canceled'].includes(i.status)) of.closed.push(i.number)
      else of.open += 1
    }
    return out
  })
}

/** Why a chat is working or still owed an answer: by the owner, a bot or a worker. */
export async function busyChats(ctx) {
  const busy = new Map()
  const add = (rows, reason) => rows.forEach((r) => {
    if (!r.chat) return
    const id = plain(r.chat)
    busy.set(id, [...(busy.get(id) ?? []), reason])
  })
  await withDbs(ctx.dataDir, ['agent-session-domain.db', 'orchestration.db'], (sessions, orch) => {
    // A turn that is running, or an approval or question waiting for the owner.
    add(sessions.all("select distinct session_id chat from journal_items where kind = 'turn' and lifecycle_state = 'running'"), 'A turn is running.')
    add(sessions.all("select distinct session_id chat from journal_items where kind = 'approval' and json_extract(payload_json,'$.body.resolution.state') = 'pending'"), 'An approval is waiting for you.')
    add(sessions.all("select distinct session_id chat from journal_items where kind = 'question' and json_extract(payload_json,'$.body.resolution.state') = 'pending'"), 'A question is waiting for you.')
    // A message waiting to be sent.
    add(sessions.all("select distinct session_id chat from journal_queue_cards where state not in ('dispatched','returned','withdrawn')"), 'A message is waiting to be sent.')
    // Mail it has not read, a question or handoff another bot has not answered, or work as a worker.
    add(orch.all("select to_handle chat from messages where read = 0 and to_handle like 'orca_session_id:%'"), 'Unread mail is waiting.')
    add(orch.all("select from_handle chat from open_bot_requests where from_handle like 'orca_session_id:%'"), 'A bot request is unanswered.')
    add(orch.all("select assignee_orca_session_id chat from dispatch_contexts where status in ('pending','dispatched')"), 'Worker work is still open.')
    // A run it coordinates that still has something going on.
    add(
      orch.all(
        `select r.coordinator_orca_session_id chat from runs r where r.coordinator_orca_session_id is not null and r.coordinator_orca_session_id_generation = r.consumer_generation and (
           exists (select 1 from dispatch_contexts where run_id = r.id and status in ('pending','dispatched'))
           or exists (select 1 from remote_dispatches where run_id = r.id and status in ('pending','dispatched') and task_settled_here = 0)
           or exists (select 1 from remote_run_links l join remote_placements p on p.conversation_id = l.conversation_id where l.run_id = r.id and l.state = 'open' and p.state = 'reserved')
           or exists (select 1 from tasks where run_id = r.id and status in ('pending','ready','dispatched','blocked'))
           or exists (select 1 from decision_gates where run_id = r.id and status = 'pending')
           or exists (select 1 from question_threads where run_id = r.id and status = 'pending')
           or exists (select 1 from remote_owned_questions where run_id = r.id and ended is null)
           or exists (select 1 from messages where to_handle = 'run:' || r.id and read = 0 and delivery_contract = 'current_delivery')
           or exists (select 1 from open_bot_requests where from_handle = 'run:' || r.id))`
      ),
      'Coordinated work is still open.'
    )
  })
  // An automation that runs in the chat.
  for (const a of ctx.automations) if (a.enabled === true && a.bot?.runsIn === 'chat') add([{ chat: a.bot.chat?.sessionId }], 'An enabled automation runs in this chat.')
  return busy
}
