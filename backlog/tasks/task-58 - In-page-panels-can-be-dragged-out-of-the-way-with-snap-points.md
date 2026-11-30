---
id: TASK-58
title: In-page panels can be dragged out of the way, with snap points
status: Done
assignee: []
created_date: '2026-11-29T20:32:29Z'
updated_date: '2026-11-30T09:32:00Z'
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
- [x] #1 A panel can be dragged by its header and settles on the nearest snap point
- [x] #2 Its position is remembered per site
- [x] #3 It can be moved without a pointer
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
0.20.0 (branch worktree-agent-task-58): src/lib/panel-move.js, isolated world, injected after the Discord/Messenger collectors and ahead of the YouTube driver. Snap points are the 4 corners (CORNERS in the file; side midpoints would be one entry each). Corner stored per panel id in chrome.storage.local (storage permission: no install warning per Chrome's permissions list). Header = the panel's first role-less <div>, so the mirrored Discord collector is unchanged. Review: council GPT-5.5; fixed the mid-drag stored-corner jump, a stale click suppression after a cancel, lostpointercapture; ruled out: dead Move button after an extension reload (the panel's bridge is dead then too, so the page needs a reload anyway), explicit header marker (would diff the mirror; smoke pins the heading drag).
<!-- SECTION:NOTES:END -->
