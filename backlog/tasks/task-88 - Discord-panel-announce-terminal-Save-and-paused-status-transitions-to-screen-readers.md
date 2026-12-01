---
id: TASK-88
title: >-
  Discord panel: announce terminal, Save, and paused status transitions to
  screen readers
status: To Do
assignee: []
created_date: '2026-12-01T23:37:00Z'
labels: []
dependencies: []
priority: low
ordinal: 103000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Found during TASK-87 review (12-01, pre-existing): src/modules/discord/collector.js status div has no role=status or aria-live, so terminal Auto-scroll outcomes (reached start, reached day, STALLED, stopped), Save results, and background pause/resume transitions are not announced to screen readers (only closeAsk and leket-date-error have live regions). Avoid putting aria-live directly on the live counts line (which changes every scroll step and would spam screen readers); announce only meaningful state transitions via a dedicated polite live region or equivalent. Check Messenger statusLine for the same pattern.
<!-- SECTION:DESCRIPTION:END -->
