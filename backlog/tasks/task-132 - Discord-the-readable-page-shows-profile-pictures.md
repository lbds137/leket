---
id: TASK-132
title: 'Discord: the readable page shows profile pictures'
status: To Do
assignee: []
created_date: '2026-12-23T00:02:02Z'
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
