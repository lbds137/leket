---
id: TASK-50
title: 'Messenger: the encrypted count says texts but counts quotes too'
status: To Do
assignee: []
created_date: '2026-11-29T07:11:00Z'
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
