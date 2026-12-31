---
name: home-chat-cleanup
description: "Record everything open, save lasting facts and start a fresh Home Chat. Use only when the owner asks to clean up the Home Chat or to start fresh, or Janitor says in the Home Chat that the owner said yes."
---

# Home Chat cleanup

Run only in the Home Chat, and only in these two cases:

- Your owner asks to clean up the Home Chat or to start fresh.
- Janitor tells you in the Home Chat that your owner said yes, with this message:

  > The owner said yes to cleaning up this Home Chat. Put everything still open or promised on items, with the next step and who has it. Save lasting facts to memory. Tell me what you recorded, then start a fresh Home Chat.

From any other chat, say it has to be asked in the Home Chat. `orca bot chats` shows which chat you are in and which is the Home Chat.

1. **Open work.** Check `orca bot item list`, `orca bot work list` and this chat for anything open or promised, including questions not yet answered. Each goes on an item with the next step and who has it. Reuse an open item where one fits. Work you handed to another bot stays on that bot's item: keep a wake-up, not an item of your own. Anything needed from the owner is a Needs you item.
2. **Waits.** Check that everything waiting has a wake-up or a bot that will report back.
3. **Lasting facts.** Save to memory only what would help with a different task. Project decisions go in the project notes. No work state.
4. **Report.** Tell the owner what was recorded: items, who has each, memory lines, and anything that could not be recorded.
5. **Fresh chat.** Run `orca bot new-chat`. If any earlier step or this one fails, say so and stay in this chat.
