---
id: TASK-86
title: >-
  Sessions export: load archived known-list file directly so weekly incremental
  export is one click
status: Done
assignee: []
created_date: '2026-12-01T20:52:46Z'
updated_date: '2026-12-01T21:25:13Z'
labels:
  - claude-sessions
  - ux
dependencies: []
priority: high
ordinal: 101000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Lila's 12-01 weekly export via Leket's Export sessions page ran with both boxes empty, re-fetching all 763 sessions (~6 GB). Make incremental export effortless: add a Load file control (and Clear) for the already-archived (#known) box, show live parsed session count / full-export warning / parse error, accept both bare and session_-prefixed ids, and validate known-map values are ISO timestamps (so a wrong JSON file like done.json or titles-as-of.json is refused immediately). Format agreed with deck-platform (bin/claude-sessions-split, TASK-395): plain JSON {bare_id: iso_timestamp} (e.g. ~/Downloads/claude-sessions-known.json), while keeping backwards compatibility with window.CLAUDE_EXPORT_KNOWN = {...}; and the full legacy --incremental-js file.
<!-- SECTION:DESCRIPTION:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
12-01 16:09: 0.20.25 ready for PR on worktree-task-86-known-load: Load known file… + Clear + live summary note, strict ISO-8601 instant + calendar validation, session_ normalization, 10 MiB / read-error / edit-race guards; openai/gpt-6.2-astra cross-family review folded in; npm test (1083/1083) + npm run smoke green.

12-01 16:24: merged in PR #289 (0.20.25, 4a65bc0).
<!-- SECTION:NOTES:END -->
