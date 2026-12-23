---
id: TASK-132
title: 'Discord: the readable page shows profile pictures'
status: In Progress
assignee: []
created_date: '2026-12-23T00:02:02Z'
updated_date: '2026-12-23T00:14:05Z'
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
- [ ] #1 Each author's profile picture shows beside their name on the offline page, saved in the zip once per person
- [ ] #2 A missing or failed picture leaves a readable page and does not stop the save; saves made before this still open
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
0.26.0: the collector keeps each author's avatar hash; the save fetches each person's picture once (80 px webp, 256 KiB cap) and the page shows it beside the name, with the person's initial where there is none or its file is missing. Account pictures only: a server's own picture for someone is not collected. Checked with the build, summary and collector test files and a sample page in both themes. Not yet run: full suite, browser smoke, a live Discord save.
<!-- SECTION:NOTES:END -->
