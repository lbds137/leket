---
id: TASK-48
title: >-
  Messenger: a 1:1 save says group_warning when one row carries a third sender
  id
status: Done
assignee: []
created_date: '2026-11-29T06:45:00Z'
updated_date: '2026-11-30T08:29:00Z'
labels:
  - messenger
  - bug
dependencies: []
priority: low
ordinal: 63000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Seen 11-29 on an old e2ee-migrated 1:1 save (6,531 messages): 3 distinct sender_ids, one of them on a single row with no sender name; the other two carry ~3,260 rows each. isGroup() counts >2 non-null ids, so the save (and the status line) carries the group warning on a one-to-one thread. Likely a system/event row (kind other:128 or similar) with a page-side sender id. Fix shape to decide from a probe of that row's kinds: ignore ids that appear only on non-text event rows, or require a contact name. User-visible (a wrong warning), no data loss. Found during the e2ee ciphertext fix (0.18.4).
<!-- SECTION:DESCRIPTION:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Duplicate of TASK-60. Already shipped in 0.19.4 (#246, filed there as TASK-60): admin notices (no time, no sender name, or the {cta, message} layout) no longer count toward isGroup. Checked 11-30 against the two 6,531-message saves made after it: the third id is '0' on the single e2ee cutover notice row, and both saves carry group_warning: false.
<!-- SECTION:NOTES:END -->
