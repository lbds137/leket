---
id: TASK-83
title: >-
  Discord panel: the counts line wraps as messages load, so the buttons shift
  down under the pointer
status: To Do
assignee: []
created_date: '2026-11-30T21:50:00Z'
labels: []
dependencies: []
priority: medium
ordinal: 98000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Lila 11-30 (screenshot, during the TASK-59 panel check): the counts line wraps to a second row as more messages load, so the panel grows and its buttons shift down under the pointer. Reserve the line's height (min-height for two lines) or keep it one line. Split out of TASK-72, whose PR (#282) shipped the cursor and slide but not this; #282's review caught the note being dropped.
<!-- SECTION:DESCRIPTION:END -->
