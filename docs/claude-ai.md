# Claude: sessions and chat outputs

These two pages are bulk tools for claude.ai. Some of their boxes take lists made by scripts that aren't part of Leket. You don't need such a list to export everything, to rename, archive or delete sessions from the page's own lists, or to save the chat you have open.

## Sessions

On any claude.ai/code page, click the **Leket** button, then **Export sessions**, **Rename sessions**, **Archive sessions** or **Delete sessions**. All four open Leket's Claude sessions page in a new tab, which has to stay open while it runs. Renames, archives and deletes go out through the claude.ai tab you started from, so leave that tab open too.

- **Export** fetches every active, paused and archived session and saves them to Downloads as `claude-sessions-<run>-partNN.jsonl` (about 150 MB each), then a `claude-sessions-<run>-done.json` marker. `<run>` is the UTC time of the run to the second, so two runs share file names only when they start in the same second, and then the later one's parts replace the earlier one's. Leave both boxes empty for a full export. The first box takes the list of sessions already archived, so only new or changed ones are fetched. The second box takes the resume line a failed run prints, so the next run picks up where that one stopped.
- **Rename**: **Load sessions** lists every session; edit titles in place and click **Rename edited**. The page also takes a pasted list of `[session id, new title]` pairs. Each rename is read back. In a pasted list at least one has to actually change a title: Leket does that one first to prove renaming works, and refuses a list where nothing would change.
- **Archive** hides sessions from the active list without deleting them. **Leket can't undo an archive.** Fill in a title prefix or pattern, or tick a filter for finished or not-running sessions, click **Dry run** to see the matches, then type the count into **Confirm count** and click **Archive**. A count that no longer matches archives nothing. Sessions already archived are skipped.
- **Delete** removes sessions whose title starts with the prefix you type. **It can't be undone, so export first.** **Dry run** lists and counts them; to delete, type that count into **Confirm count**. If the list has changed since the dry run, nothing is deleted. The first delete is read back before the rest run.

## Chat outputs

On a claude.ai chat page, click the **Leket** button, then **Save chat outputs**. The page that opens is filled in with that chat: click **Save chat outputs** there. To save several chats, paste a list of `[chat id, name, source]` entries instead. Every file Claude delivered in those chats is saved into one `claude-chat-outputs-<date>-<time>Z.json`, text as text and everything else as base64 (UTC, to the second, so saves on the same day land beside each other; only a same-second rerun replaces the file).
