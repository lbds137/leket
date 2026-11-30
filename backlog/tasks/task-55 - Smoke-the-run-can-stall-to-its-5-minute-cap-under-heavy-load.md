---
id: TASK-55
title: 'Smoke: the run can stall to its 5-minute cap under heavy load'
status: To Do
assignee: []
created_date: '2026-11-29T18:32:00Z'
updated_date: '2026-11-30T07:30:00Z'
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
Suspect (code reading, not runtime-confirmed): every stall lands right after open()'s 'is the synthetic page' line, i.e. in clickPopup, whose extEval('chrome.action.openPopup()') goes through evalIn with awaitPromise:true (test/smoke/smoke.mjs:672) and no timeout of its own; an openPopup promise that never settles under load eats the 5-minute cap. Fix shape: race that evaluate against a short timeout that names the step. 11-29 run 7 stalled the same way at 'discord save' (load 16-20).

11-30 02:10 (TASK-59 branch): two runs in a row hit the 5-minute cap at load average 25 on 4 cores (first stalled after 'discord save', second after 'messenger-collector save'); the third passed with every scenario under 8 s. Stall point moves, so it is load, not one scenario.

11-30 02:24: again at load 21 (stalled after 'messenger save'); the retry at 02:29 passed.
<!-- SECTION:NOTES:END -->
