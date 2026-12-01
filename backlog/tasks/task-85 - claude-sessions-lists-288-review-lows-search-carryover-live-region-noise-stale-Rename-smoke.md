---
id: TASK-85
title: >-
  claude-sessions lists: #288 review lows (search carryover, live-region noise,
  stale-Rename smoke)
status: Done
assignee: []
created_date: '2026-12-01T01:28:14Z'
updated_date: '2026-12-01T21:25:14Z'
labels:
  - claude-sessions
  - accessibility
dependencies: []
priority: low
ordinal: 100000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
From claude-review on #288 (all low; user-visible, so filed). (1) #delete-search keeps its query across dry runs: setDryRun should clear it so each dry run starts fully drawn. (2) #delete-list-note and #rename-list-note are aria-live polite and include 'N shown', so a screen reader re-reads the whole note on most search keystrokes: debounce, or move the count into its own small live region. (3) TASK-84's sleeping Rename list has no smoke check: make the re-list fail, check inputs + Rename edited are disabled and the handler refuses; redden by dropping renameStale from syncRenameControls.
<!-- SECTION:DESCRIPTION:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
12-01 16:09: folded into 0.20.25 (worktree-task-86-known-load): #delete-search cleared in setDryRun, separate polite .sr-only live regions with 350 ms search debounce, stale-Rename smoke test red-proved and green.

12-01 16:24: merged in PR #289 (0.20.25, 4a65bc0).
<!-- SECTION:NOTES:END -->
