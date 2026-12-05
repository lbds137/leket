---
id: TASK-78
title: >-
  Messenger: 28 rows saved empty (24 kind bit 4096, 4 with no kind) and the
  newest message has no time
status: Done
assignee: []
created_date: '2026-11-30T20:39:12Z'
updated_date: '2026-12-05T23:14:04Z'
labels: []
dependencies: []
priority: medium
ordinal: 93000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
From Lila's 11-30 save of a long 1:1 thread (6531 messages; structural check only, no content read): every row has an id, no duplicates, and the 11-30 06:35 and 20:32 saves (messenger.com and facebook.com e2ee) hold the same 6531 ids; media 61/61 in the zip; media_not_captured and text_not_read both empty. But 24 rows carry only kind 'other:4096' (no text, link or media), 4 rows (2014-02..05) have no kind at all and nothing else, and the last row (index 6530, kind text) has time null. Those 28 rows say a message existed and lose what it was (sticker, GIF, voice clip, call or similar: unidentified). Next: find what bit 4096 is (KIND_BITS in src/modules/messenger/read.js) on a live thread and capture or at least label it; same for the kindless rows; find why the newest message's time reads null. Ground truth for 'nothing missed' would be Facebook's Download Your Information export of the thread.
<!-- SECTION:DESCRIPTION:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
2026-11-30 (Lila's queue review): runs right after TASK-72; order 72 > 78 > 76 > 75 > 73 > Replika hardening.

2026-11-30 (0.20.19, branch worktree-agent-t78): structural check of Lila's newest save: 38 rows have no text, media or link: 24 kind other:4096 (2013-09..2016-01), 10 kind other:8+link whose link was not captured, 4 with no kind (2014). The no-time row is the newest one (index 6530, text, incoming); its id is 45 characters long where every other id is 35, so it may be stored in a different format (inferred, not checked). Shipped: such rows keep raw_fields (the names, never the values, of the store fields that held a value) and the .md shows '[an item Leket can't show yet (kind N)]' or '[link, not captured]'. Still open: Lila re-saves the thread, and raw_fields on those rows names where kind 4096, the link and the newest time live; then capture or label them. Review lows carried: a test re-reading one row in both orders (partial->whole, whole->partial); md cases for a row with only a reply quote or an unread marker.

2026-12-01 (CLAIM-STALE cleanup): set back to To Do; blocked on Lila reloading Leket and re-saving the Messenger thread so raw_fields names where kind 4096, the uncaptured links, and the newest message's time live (see Needs Lila).

2026-12-05 (0.20.51): inspected raw_fields from Lila's 12-05 17:37 re-save (6531 msgs, 153 raw_fields rows, structural keys only): (1) 24/24 other:4096 rows carry stickerId as their sole extra field -> mapped bit 4096 -> sticker (deduped with 16384), rendering [sticker]; (2) 22/22 other:128 rows carry hotEmojiSize + 1-char So emoji text -> mapped bit 128 -> emoji; (3) the 1 null-time row (sorted last at idx 6530, not the newest message) is Messenger's timeless senderless admin notice (senderId 0, sender null, adminMsgCtaId/Title/Type, isVisibilityPlaceholder) -> added admin boolean + isSenderlessAdmin helper, rendering **Messenger** instead of **0**, omitting raw_fields on timeless senderless admin notices with known kinds, completing once text is read, and excluding from group count; (4) the 4 kinds=[] rows (2014) carry only the 25 base store fields (nothing extra in memoizedProps.message; stay [an item Leket can't show yet], live DOM check deferred under TASK-3); (5) the 10 textless other:8+link rows with link=null share the same store shapes as captured 1032 rows (no a[href^=http] in DOM; stay [link, not captured]). Also folded TASK-78 carried low (raw_fields union in both partial->whole and whole->partial orders) and #314 r2 messenger-collector lows (externalAbort marker + move-back-mid-read test, first-move-only MOVED_TEXT announce, pushState idle comment). Council review (openai/gpt-6.2-sol) folded.

2026-12-05: closed — PR #342 merged as 5286ed9 (0.20.51). Four #342 r1 claude[bot] lows carried in roles/leket-carried-lows.md for the next Messenger PR.
<!-- SECTION:NOTES:END -->
