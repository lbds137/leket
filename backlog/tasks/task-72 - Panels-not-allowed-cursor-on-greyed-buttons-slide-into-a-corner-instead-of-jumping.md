---
id: TASK-72
title: >-
  Panels: not-allowed cursor on greyed buttons; slide into a corner instead of
  jumping
status: Done
assignee: []
created_date: '2026-11-30T18:42:00Z'
updated_date: '2026-11-30T21:40:00Z'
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
2026-11-30: 0.20.18. Greyed panel buttons show cursor not-allowed beside the dim (Discord Save; Messenger Start/Stop/Save). A move (click, arrow key, drag let go or called off) slides 200 ms ease-out from where the panel was drawn (Web Animations, FLIP), leaving YouTube's fade transition alone; the first placement and a stored corner land without sliding; reduced motion jumps. Rode along: TASK-79, TASK-11's README note, #281's lows (README pre-2015 and mid-climb wording; tests for a range-invalid date, the input listener, exact load count; dayOf replaces the doubled DAY test).
<!-- SECTION:NOTES:END -->
