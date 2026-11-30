---
id: TASK-79
title: >-
  Discord panel: editing stop-at mid-climb can stop the climb while the date
  passes through an invalid state
status: Done
assignee: []
created_date: '2026-11-30T21:11:00Z'
updated_date: '2026-11-30T21:40:00Z'
labels: []
dependencies: []
priority: low
ordinal: 94000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
PR #281 bot review finding 1 (low, user-visible). Chromium date fields pass through invalid states while typed (a cleared segment = badInput; the first digit of a year = rangeUnderflow under min 2015-01-01). If a climb step's wait lands then, the climb stops with 'stopped: ... can't be read' though she was only correcting it. Fails safe (Auto-scroll again resumes). Fix: stop only when stop-at is still bad on the next check (or while the field is not focused), with a fake-page case.
<!-- SECTION:DESCRIPTION:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
2026-11-30: shipped in 0.20.18 (TASK-72 PR): stop-at unreadable at one step's end is forgiven; the climb stops only if it is still unreadable a step later. Tests: fixed in time climbs on (25 loads), still broken stops after exactly 4 loads.
<!-- SECTION:NOTES:END -->
