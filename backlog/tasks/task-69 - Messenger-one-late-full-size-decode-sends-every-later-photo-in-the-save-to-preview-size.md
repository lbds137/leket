---
id: TASK-69
title: >-
  Messenger: one late full-size decode sends every later photo in the save to
  preview size
status: To Do
assignee: []
created_date: '2026-11-30T16:53:00Z'
updated_date: '2026-11-30T16:54:00Z'
labels:
  - messenger
dependencies: []
ordinal: 84000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
From #275 review (finding 3). decodeStalled trips on the first decode past 60 s and never clears, so a long conversation can lose full size on all later photos after one slow decode under memory pressure. Options: trip after 2 late decodes, clear the flag when the late bitmap arrives (decodedSize's finally knows), and/or report the skipped count in the panel/export so a re-save is suggested. User-visible: Lila's call on which.
<!-- SECTION:DESCRIPTION:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Lila 11-30: recover + tell. Clear decodeStalled when the late bitmap finally arrives (decodedSize's finally), so later photos get full size again; and the panel + export say how many photos were kept at preview size because of a stalled decode, so a re-save may get them.
<!-- SECTION:NOTES:END -->
