---
id: TASK-15
title: 'Chat outputs: same-day re-run overwrites the day''s file even when worse'
status: To Do
assignee: []
created_date: '2026-11-19T21:22:00Z'
updated_date: '2026-11-30T21:32:00Z'
labels:
  - chat-outputs
dependencies: []
priority: low
ordinal: 15000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Migrated from GitHub issue #122 (hardening sweep 11-09), closed 2026-11-19 per Lila; this task is the record. Unverified (PLAUSIBLE) unless marked.

The overwrite is deliberate (page.js comment). Deferred; trigger: a bad overwrite happens -> add a refuse-if-worse guard.
<!-- SECTION:DESCRIPTION:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
2026-11-30, Lila: put a time in the name so runs don't collide, instead of a refuse-if-worse guard. Fix shape: claude-chat-outputs-YYYY-MM-DD-HHMMSSZ.json (UTC), keep conflictAction overwrite (a same-second rerun is the only collision). The only reader outside Leket (tzurot-characters tools/card-history.py:32) pins one 09-27 file by full path, so a new name breaks nothing. Sweep the class in the same PR: Etsy and YouTube day-named saves; Reddit stays (post-id names, the CLI expects them), sessions already per-run (TASK-22).
<!-- SECTION:NOTES:END -->
