---
id: TASK-65
title: 'Messenger''s error panel: its instruction text becomes the drag handle'
status: To Do
assignee: []
created_date: '2026-11-30T12:37:00Z'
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
- [ ] #1 The instruction text on Messenger's error panel can be selected and copied
- [ ] #2 A panel without a heading line is moved by its Move button only
- [ ] #3 A unit test pins the no-heading case on a Messenger-shaped error panel
<!-- AC:END -->
