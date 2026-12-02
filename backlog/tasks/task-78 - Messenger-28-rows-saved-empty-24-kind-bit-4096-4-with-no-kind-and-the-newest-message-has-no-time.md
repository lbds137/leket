---
id: TASK-78
title: >-
  Messenger: 28 rows saved empty (24 kind bit 4096, 4 with no kind) and the
  newest message has no time
status: To Do
assignee: []
created_date: '2026-11-30T20:39:12Z'
updated_date: '2026-12-02T00:27:00Z'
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
<!-- SECTION:NOTES:END -->
