---
id: TASK-83
title: >-
  Discord panel: the counts line wraps as messages load, so the buttons shift
  down under the pointer
status: Done
assignee: []
created_date: '2026-11-30T21:50:00Z'
updated_date: '2026-12-01T00:01:00Z'
labels: []
dependencies: []
priority: medium
ordinal: 98000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Lila 11-30 (screenshot, during the TASK-59 panel check): the counts line wraps to a second row as more messages load, so the panel grows and its buttons shift down under the pointer. Reserve the line's height (min-height for two lines) or keep it one line. Split out of TASK-72, whose PR (#282) shipped the cursor and slide but not this; #282's review caught the note being dropped.
<!-- SECTION:DESCRIPTION:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
2026-11-30 (0.20.20): the counts line keeps min-height 4.5em (three lines at the panel's 1.5 line height), sized for a long count plus the rest note that comes and goes during Auto-scroll; a longer line (an error, bars that won't open) still grows the panel. Unit test pins the style; the layout itself is not checked in a real browser (Lila's next live save is the check).
<!-- SECTION:NOTES:END -->
