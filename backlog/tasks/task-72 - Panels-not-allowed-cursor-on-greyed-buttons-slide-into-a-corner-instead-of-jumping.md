---
id: TASK-72
title: >-
  Panels: not-allowed cursor on greyed buttons; slide into a corner instead of
  jumping
status: To Do
assignee: []
created_date: '2026-11-30T18:42:00Z'
updated_date: '2026-11-30T19:17:00Z'
labels: []
dependencies: []
priority: medium
ordinal: 87000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Lila 11-30, during the TASK-59 panel check (which looks good so far): (1) a greyed (disabled) panel button shows the 'can't click' cursor (cursor: not-allowed), backing the greyed look, not replacing it. (2) The corner snap feels jerky: place() (src/lib/panel-move.js) swaps top/bottom/left/right in one step, so the panel jumps. Animate it FLIP-style: measure the rect before, place, measure after, start from translate(dx,dy) and transition transform to none (~200 ms, ease-out); for a drag release, start from where it was dropped. Under prefers-reduced-motion it jumps as now. Covers Discord, Messenger and YouTube panels; the Discord collector.js change goes to the archive session's inbox as a diff (mirror rule). Sequence: after TASK-71 (a broken feature first).
<!-- SECTION:DESCRIPTION:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Also (Lila 11-30 screenshot): the counts line wraps to a second row as more messages load, so the panel grows and its buttons shift down under the pointer. Reserve the line's height (min-height for two lines) or keep it one line.
<!-- SECTION:NOTES:END -->
