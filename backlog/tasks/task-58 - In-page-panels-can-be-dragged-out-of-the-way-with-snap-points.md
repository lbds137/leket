---
id: TASK-58
title: In-page panels can be dragged out of the way, with snap points
status: To Do
assignee: []
created_date: '2026-11-29T20:32:29Z'
labels: []
dependencies: []
priority: low
ordinal: 73000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Owner idea (2026-11-29): the in-page control panels (Discord, Messenger, YouTube; top-right, 64px down since 0.19.0) can sit over content she needs. Make a panel draggable by its header, settling on a few snap points (corners, maybe side midpoints), and keep the position per site across visits. Keyboard path too (a move control or arrow keys), so it is not pointer-only; targets stay at least 24px.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 A panel can be dragged by its header and settles on the nearest snap point
- [ ] #2 Its position is remembered per site
- [ ] #3 It can be moved without a pointer
<!-- AC:END -->
