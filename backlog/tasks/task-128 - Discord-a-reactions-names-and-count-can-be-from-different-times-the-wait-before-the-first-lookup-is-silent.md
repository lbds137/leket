---
id: TASK-128
title: >-
  Discord: a reaction's names and count can be from different times; the wait
  before the first lookup is silent
status: Done
assignee: []
created_date: '2026-12-22T19:23:06Z'
updated_date: '2026-12-22T20:45:52Z'
labels:
  - discord
dependencies: []
priority: low
ordinal: 143000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
From the round 2 review of PR 392 (0.24.0, merged); both can be noticed by whoever reads the save or waits for it.

1. A message is read once, so a reaction's count is from when the message was collected, while the names are from the Save, which can be hours later on a long climb. The page can show a count of 1 with three names, or fewer names than the count with nothing said. Take the count from a whole answer, or say in the save that the two are from different times.
2. Save during an Auto-scroll rest waits out that rest (up to a minute) before the first lookup; the status shows 0 of N without the rest note, and the estimate leaves the wait out.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 A save whose names and count disagree says why, or they agree
- [x] #2 The wait before the first lookup is shown, announced and counted in the time estimate
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
0.24.1: a whole answer gives the count along with the names; a list longer than the count raises it. A reaction everyone took back before the Save keeps its earlier count, unnamed, and the save says why.
<!-- SECTION:NOTES:END -->
