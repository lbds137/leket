---
id: TASK-98
title: >-
  Panel move: a stored corner is ignored if the panel is still detached when
  storage resolves
status: Done
assignee: []
created_date: '2026-12-03T19:53:05Z'
updated_date: '2026-12-06T02:26:38Z'
labels: []
dependencies: []
priority: low
ordinal: 113000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Pre-existing, from the claude[bot] merge review of PR #315 (finding 5): src/lib/panel-move.js's store.get handler requires panel.isConnected, and attach() can meet a panel before its collector inserts it (the forced-settle comment says so). A slow first storage read on such a panel loses the saved corner; the default stays. Decide: place the stored corner once the panel connects, or document the default-corner fallback where the guard is.
<!-- SECTION:DESCRIPTION:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Shipped in 0.20.54 (PR #345, merged fa7b2aa; claude[bot] PASS 41da2d5 with no actionable lows; cloud-test green task98-41da2d52bb-20261206T021923Z, tree 66f18e4177). src/lib/panel-move.js now records detachedAtAttach = !panel.isConnected in attach(panel) and forces non-animated, non-saving placement in store.get when still detached, while preserving the teardown guard for panels connected at attach() and later removed. Pinned with three unit tests in test/panel-move.test.js.
<!-- SECTION:NOTES:END -->
