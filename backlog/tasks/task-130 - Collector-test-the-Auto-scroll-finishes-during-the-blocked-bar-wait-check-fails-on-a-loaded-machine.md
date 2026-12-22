---
id: TASK-130
title: >-
  Collector test: the Auto-scroll-finishes-during-the-blocked-bar-wait check
  fails on a loaded machine
status: To Do
assignee: []
created_date: '2026-12-22T21:31:26Z'
labels:
  - discord
  - tests
dependencies: []
priority: low
ordinal: 145000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
test/collector.test.js (TASK-87 test, barAutoFinish) expects the status to still read 'Opening blocked/ignored messages…' when Auto-scroll reaches stop-at, but the fixture races Auto-scroll against Save's 1 s wait. Measured 2026-12-22 at load average ~53: 2 of 25 runs failed on main (dd8f50d), 1 of 25 on the TASK-129 branch. Inferred, not traced: on a busy machine the 1 s wait ends first. When it fails, the WARM check also fails, as a knock-on. Fix in the fixture: hold the wait's timer until Auto-scroll has finished.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 The scenario does not depend on machine speed: 25 of 25 runs pass under load
<!-- AC:END -->
