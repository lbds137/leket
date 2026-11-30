---
id: TASK-74
title: >-
  Discord panel: date pickers instead of typed YYYY-MM-DD; a mistyped date says
  so instead of being ignored
status: Done
assignee: []
created_date: '2026-11-30T19:03:00Z'
updated_date: '2026-11-30T21:04:00Z'
labels: []
dependencies: []
priority: medium
ordinal: 89000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Lila 11-30 (friend UX; Fable advice). collector.js:697-698: a date not matching ^YYYY-MM-DD$ (e.g. 1/1/2024) reads as null = no date, so the sweep silently scrolls to the very start. Use type=date inputs (same YYYY-MM-DD value, so downstream logic is unchanged) and keep the UTC note (comparison is by UTC day, ~line 940). A field that still holds an unreadable value blocks Start with a visible message. Mirror rule: the diff goes to the archive session's inbox.
<!-- SECTION:DESCRIPTION:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
2026-11-30 fix (0.20.17, PR from worktree-agent-task-74): start-at/stop-at are type=date pickers (min 2015-01-01, max 9999-12-31), judged by validity (Chromium 1255 probe: half-typed = value '' + badInput; 6-digit year without max = valid '202455-01-01'). An unreadable field blocks Auto-scroll (reason line role=alert naming each bad field, aria-invalid, focus to the first); stop-at broken mid-climb stops the climb; Save never blocks and says no start-at was recorded. Council GPT-6.2 sol review folded in.
<!-- SECTION:NOTES:END -->
