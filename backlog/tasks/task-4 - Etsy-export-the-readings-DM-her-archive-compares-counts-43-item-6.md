---
id: TASK-4
title: 'Etsy: export the readings DM; her archive compares counts (#43 item 6)'
status: Done
assignee: []
created_date: '2026-11-19T21:21:00Z'
updated_date: '2026-11-30T18:43:00Z'
labels:
  - etsy
  - needs-lila
  - at-the-deck
dependencies: []
priority: high
ordinal: 30
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Source: role file At the Deck (added 2026-11-09, per Lila 11-09).

Lila exports her longest Etsy thread (the readings DM) with Leket's Etsy page and keeps the file; her archive session compares its message count against its own archived copy (no page counting by hand). Settles leket #43 item 6: the offset could skip messages if Etsy nests ids.
<!-- SECTION:DESCRIPTION:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
2026-11-30: Lila exported it (0.20.15): conversation 1113055482, 13 pages, 200 messages, message_order 1-200 contiguous, no duplicate ids, 2022-06-17 to 2026-03-14, no error/truncated/empty. Archived ~/Archive/etsy/2026-11-30/. Sent to the archive session for the count comparison; closes on its answer.

2026-11-30 the archive session's compare: 200 ids in both copies, compared as sets; 0 missing either way, all 200 overlap (so the id forms match). leket #43 item 6 settled: Etsy's offset paging didn't skip messages on the longest thread.
<!-- SECTION:NOTES:END -->
