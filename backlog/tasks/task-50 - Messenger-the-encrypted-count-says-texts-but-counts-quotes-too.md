---
id: TASK-50
title: 'Messenger: the encrypted count says texts but counts quotes too'
status: Done
assignee: []
created_date: '2026-11-29T07:11:00Z'
updated_date: '2026-11-30T08:01:00Z'
labels:
  - messenger
  - ui
dependencies: []
priority: low
ordinal: 65000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
From the #220 review (round 2, low; filed because it is user-visible). unreadNote(textNotRead.length) in the sweep, Save and fallback statuses, and unreadCountText on the export page, count every text_not_read entry, which holds both part:text and part:reply. Test 36's '3 texts were still encrypted' is 2 texts and 1 quote. Fix: say 'N texts and M quotes', or count by part; update test 36 and 36b.
<!-- SECTION:DESCRIPTION:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Done in 0.19.9 (PR after #254): read.js unreadParts/unreadPhrase count text_not_read by part; the sweep, Save, fallback statuses and the export page say e.g. '7 texts and 1 quoted message were still encrypted'. An entry without a part counts as a text. Tests 36, 36b and the read test pin the split.
<!-- SECTION:NOTES:END -->
