---
id: TASK-65
title: 'Messenger''s error panel: its instruction text becomes the drag handle'
status: Done
assignee: []
created_date: '2026-11-30T12:37:00Z'
updated_date: '2026-11-30T12:46:08Z'
labels:
  - panels
dependencies: []
ordinal: 80000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
From #260's claude-review (low, user-visible). src/lib/panel-move.js picks the panel's first role-less <div> as its drag header. Messenger's not-a-conversation panel (src/modules/messenger/collector.js, the ok=false branch) has no 'Leket:' heading, so its status text ('Open a one-to-one conversation…') gets cursor:grab, user-select:none and touch-action:none: it can't be selected or copied, and dragging it moves the panel.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 The instruction text on Messenger's error panel can be selected and copied
- [x] #2 A panel without a heading line is moved by its Move button only
- [x] #3 A unit test pins the no-heading case on a Messenger-shaped error panel
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
0.20.1: panel-move.js takes a <div> as the drag header only when its text starts with 'Leket:' (both collectors' headings are template literals starting so: discord/collector.js:588, messenger/collector.js:98). Folded #260 low: grabbing cursor on the dragged handle. The #260 'test: re-inject keeps one Move' low was already covered (panel-move.test.js, first Move test). Review: council GPT-5.5, no bugs; marker attribute ruled out (would diff the mirrored collector).
<!-- SECTION:NOTES:END -->
