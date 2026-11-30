---
id: TASK-18
title: 'Etsy: a 200 with error JSON mid-walk reads as the end'
status: Deferred
assignee: []
created_date: '2026-11-19T21:22:00Z'
updated_date: '2026-11-30T21:28:00Z'
labels:
  - etsy
dependencies:
  - TASK-4
priority: low
ordinal: 18000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Migrated from GitHub issue #122 (hardening sweep 11-09), closed 2026-11-19 per Lila; this task is the record. Unverified (PLAUSIBLE) unless marked.

Deferred; trigger: TASK-4 (#43 item 6 long-export check), which can show Etsy's real response shape.
<!-- SECTION:DESCRIPTION:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
2026-11-30: trigger fired (TASK-4 done) but answered nothing: the 13-page walk hit no error, so Etsy's error shape is still unseen. Re-triggered: a live Etsy error mid-walk.
<!-- SECTION:NOTES:END -->
