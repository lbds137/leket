---
id: TASK-55
title: 'Smoke: the run can stall to its 5-minute cap under heavy load'
status: Done
assignee: []
created_date: '2026-11-29T18:32:00Z'
updated_date: '2026-11-30T08:05:00Z'
labels:
  - testing
dependencies: []
priority: low
ordinal: 70000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
11-29: 3 of 6 local smoke runs hit 'the run took over 5 minutes' at load average 19-26 (a long real Messenger save running in Chrome alongside); each stalled right after a scenario's synthetic page opened (messenger save, messenger-collector, discord), a different scenario each time; the immediate rerun passed every time with every scenario under 8 s. Find which wait has no per-step timeout (a step that should fail fast instead eats the global cap), so a load stall names its step. Promote if CI ever shows it.
<!-- SECTION:DESCRIPTION:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Done in #254 (merged 2026-11-30): detached sessions fail their pending calls (the cause, observed in red runs), 60 s per-call deadline, waitFor races its deadline; three self-checks, each reddened. Gate-review lows carried in the role file's Next for the next smoke PR.
<!-- SECTION:NOTES:END -->
