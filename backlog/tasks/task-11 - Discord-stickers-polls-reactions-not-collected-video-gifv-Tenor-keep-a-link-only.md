---
id: TASK-11
title: >-
  Discord: stickers, polls, reactions not collected; video/gifv/Tenor keep a
  link only
status: Done
assignee: []
created_date: '2026-11-19T21:21:00Z'
updated_date: '2026-11-30T21:40:00Z'
labels:
  - discord
dependencies: []
priority: low
ordinal: 80
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Migrated from GitHub issue #122 (hardening sweep 11-09), closed 2026-11-19 per Lila; this task is the record. Unverified (PLAUSIBLE) unless marked.

No collector code for stickers, polls or reactions (grep found none); video, gifv and Tenor embeds keep only a link. Deferred; trigger: the friend's handoff (TASK-9), so the README states it.
<!-- SECTION:DESCRIPTION:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
2026-11-30: README's Discord section now states what a save leaves out (0.20.18, TASK-72 PR). Collecting stickers, polls or reactions stays out of scope until asked.
<!-- SECTION:NOTES:END -->
