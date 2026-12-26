---
id: TASK-123
title: 'Discord: a save keeps reactions, stickers and polls'
status: Done
assignee: []
created_date: '2026-12-22T17:41:00Z'
updated_date: '2026-12-26T22:58:03Z'
labels:
  - discord
dependencies: []
references:
  - TASK-11
priority: high
type: feature
ordinal: 138000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Reopens the first half of TASK-11, which left stickers, polls and reactions "out of scope until asked". Lila asked and approved it on 2026-12-22 09:58, before a big chunked export.

A Discord save keeps, per message: reactions (emoji, count, whether the saver reacted), stickers (name, id, format) and polls (question, answers, votes, end). They show in the JSON, index.html and `leket convert discord`. Old saves convert byte for byte as before.

Field names were read from Discord's public client bundle on 2026-12-22, not from a live signed-in page.

Not included, each Lila's call: who reacted (the page object has no names; it would need extra requests) and downloading sticker images (unsized records force every such save into the streamed path).
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 The JSON, index.html and convert discord show reactions, stickers and polls
- [x] #2 Goldens for old saves are unchanged
- [x] #3 README says what is and isn't kept
- [x] #4 Live check: a short save of a conversation with a reaction, a sticker and a poll
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
2026-12-22: merged as aff89a9 (PR #390). Malformed shapes (non-array lists, missing emoji, bad dates, a poll that isn't an object) were fed to the collector in a scratch copy: every message and its text was kept, only the new fields degraded. AC 4 waits on Lila's short live save.

0.23.0 adds sticker pictures; the live check should include an ordinary server sticker and a GIF one if she has them, since those two addresses are read from Discord's client code and not fetched yet.

0.24.0 (names of who reacted, TASK-127) is the version Lila's big export waits for. The live check now covers, in a server or group DM: names under a reaction someone else left, a poll, a PNG sticker and a GIF one, with attachments on. If no names come back, check first that Discord's getReactions returns a Map: the collector assumes it does.

Live, 2026-12-22: a group DM save on 0.24.0 named every reaction, with matching counts, so getReactions answers as the collector expects. Still open for AC 4: a PNG and a GIF sticker, a poll, several people on one reaction, Skip names, a server. To see TASK-124's result message the trial needs a poll that has closed.

2026-12-22: the big export waits only on Lila's ordinary-chat trial. The closed-poll check is separate and undated; when it happens, compare the result's wording and values (winner, votes, total) with what Discord shows, not only that a result line appears.

2026-12-22: a real save of a group chat (290 messages) checked from its files: all 69 attachment files present, custom emoji and profile pictures saved, 12 reactor lookups and none left unnamed. It held no stickers, and polls were not checked, so both are still unseen on a real save. Its leket_version says 0.24.0 although it has the emoji (0.25.0) and profile pictures (0.26.0): probably newer files on disk run by an extension not yet reloaded (inferred).

Live, 2026-12-23: a DM save on 0.26.2 (3,890 messages) checked from its zip: all 865 files present, all 334 reactions named with matching counts, attachments_unread and embeds_unread 0, and six messages with PNG stickers, whose pictures are in the zip. 180 PNG/JPG attachments differ in size from the one Discord lists, some larger, some smaller; none is cut short, and saves back to 0.21.9 show the same (probably re-encoded by Discord, inferred). Still unseen live for AC 4: a poll and a GIF sticker.

Live, 2026-12-26: a DM save on 0.26.6 (510 messages) checked from its zip. The closed poll shows both answers with their votes, whose vote was the saver's, and "Poll closed". The result message reads "No single winner (the most any answer got: 1 vote, 2 votes in all)": the poll was a tie, one vote each. A poll with one clear winner is covered by tests only. AC 4 is met across the live saves: reactions and PNG stickers (12-23), a poll (this one). The GIF sticker moved to TASK-134.
<!-- SECTION:NOTES:END -->
