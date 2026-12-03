---
id: TASK-98
title: >-
  Panel move: a stored corner is ignored if the panel is still detached when
  storage resolves
status: To Do
assignee: []
created_date: '2026-12-03T19:53:05Z'
labels: []
dependencies: []
priority: low
ordinal: 113000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Pre-existing, from the claude[bot] merge review of PR #315 (finding 5): src/lib/panel-move.js's store.get handler requires panel.isConnected, and attach() can meet a panel before its collector inserts it (the forced-settle comment says so). A slow first storage read on such a panel loses the saved corner; the default stays. Decide: place the stored corner once the panel connects, or document the default-corner fallback where the guard is.
<!-- SECTION:DESCRIPTION:END -->
