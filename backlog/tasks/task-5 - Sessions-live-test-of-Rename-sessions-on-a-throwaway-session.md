---
id: TASK-5
title: 'Sessions: live test of Rename sessions on a throwaway session'
status: To Do
assignee: []
created_date: '2026-11-19T21:21:00Z'
updated_date: '2026-11-30T18:32:00Z'
due_date: '2026-11-20'
labels:
  - sessions
  - at-the-deck
dependencies: []
priority: high
ordinal: 10
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Source: role file At the Deck (added 2026-11-11; due moved to 11-20 by Deck 11-17).

Reload the extension -> claude.ai/code -> Rename sessions -> rename one THROWAWAY session; it should rename in place and say so. No rename-flow code has moved since 11-08.
<!-- SECTION:DESCRIPTION:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
2026-11-30: run by Lila on a throwaway session; the first rename got 401 'Credential is invalid'. Filed as its own task (see the newest Sessions task); TASK-5 closes once rename passes live.
<!-- SECTION:NOTES:END -->
