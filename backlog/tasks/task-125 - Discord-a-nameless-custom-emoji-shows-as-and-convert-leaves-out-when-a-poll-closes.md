---
id: TASK-125
title: >-
  Discord: a nameless custom emoji shows as ::, and convert leaves out when a
  poll closes
status: To Do
assignee: []
created_date: '2026-12-22T17:55:56Z'
labels:
  - discord
dependencies: []
priority: low
ordinal: 140000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
From PR #390's review (lows 1 and 2). A custom emoji with an id but no name prints '::' in index.html and in leket convert discord; say 'unknown emoji' there, as for one without an id. convert discord says a poll was still open or closed but not when it closes, which index.html does; add the time in the --tz zone.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 A custom emoji with no name reads in words in both
- [ ] #2 convert discord gives a poll's closing time
<!-- AC:END -->
