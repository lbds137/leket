---
id: TASK-132
title: 'Discord: the readable page shows profile pictures'
status: Done
assignee: []
created_date: '2026-12-23T00:02:02Z'
updated_date: '2026-12-23T02:14:24Z'
labels:
  - discord
dependencies: []
priority: medium
type: feature
ordinal: 147000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Lila 12-22: approved, after the custom emoji task. The collector records no avatar today, so it has to keep each author's avatar reference; the export tab then fetches each distinct picture once and the page shows it beside the name.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Each author's profile picture shows beside their name on the offline page, saved in the zip once per person
- [x] #2 A missing or failed picture leaves a readable page and does not stop the save; saves made before this still open
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
0.26.0: the collector keeps each author's avatar hash; the save fetches each person's picture once (80 px webp, 256 KiB cap) and the page shows it beside the name, with the person's initial where there is none or its file is missing. Account pictures only: a server's own picture for someone is not collected. Checked with the build, summary and collector test files and a sample page in both themes. Not yet run: full suite, browser smoke, a live Discord save.

Shipped in #397 (main 154740b, 2026-12-22). Full suite (1433 pass, 2 skipped) and browser smoke green in the cloud on 4ee025c; the smoke check for its picture was reddened by leaving that kind out of attachmentList. This replaces any 'not yet run' above. Not yet seen on a live Discord save: that rides Lila's TASK-123 trial.
<!-- SECTION:NOTES:END -->
