---
id: TASK-100
title: >-
  Smoke chat scenario: 5s click-before-prefill wait timed out on a loaded cloud
  VM
status: To Do
assignee: []
created_date: '2026-12-04T20:23:41Z'
labels: []
dependencies: []
priority: medium
ordinal: 115000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
One observed incident (12-04): run fold-326r1c-8d572af85f-20261204T201630Z reddened at 'chat: the scenario stopped: timed out after 5s waiting for click-before-prefill status line (last answer: false)'; the rerun on the SAME tree (fold-326r1c2-8d572af85f-20261204T202049Z) was green, and the two earlier runs that day were green on identical chat code — consistent with a load flake rather than a regression (the reddening PR touched only etsy files; chat runs before the etsy scenarios and the pause global is per-page). Fix shape mirrors the #327 etsy review: widen the 5s wait or make the wait condition tolerant, so a loaded VM is less likely to spuriously redden an unrelated PR. Same class as the etsy walk-text pins hardened in PR #327.
<!-- SECTION:DESCRIPTION:END -->
