---
id: TASK-97
title: >-
  claude-sessions: count 408/504 unchanged-read-back as uncertain (recount from
  wording)
status: To Do
assignee: []
created_date: '2026-12-03T05:50:39Z'
labels: []
dependencies: []
priority: medium
ordinal: 112000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The 0.20.41 lows PR resolved #291 finding 1 by WORDING only: a 408/504 write whose read-back shows the old state still classifies as confirmedNotTaken (uncertain: 0), with a late-commit caveat in the message text. A cross-family review (OpenAI gpt-6.2-astra-pro, fresh context) argued the classification itself overclaims: the stop line says it did not take, but a late commit is still possible, and ends nothing deleted — and the structured result still asserts confirmation. #291's own reviewer had judged wording sufficient (rename retry is idempotent, a delete retry hits the not-present pre-check harmlessly; impact small). Fold both halves here: count the 408/504-unchanged-read-back case as uncertain in del()/rename() constructions AND both first-item handlers (stop policy unchanged — still stops on the first item), reword the first-item stop lines to the observation + unknown + not-sent form, and update Done-line inputs and tests. Deliberately NOT folded into 0.20.41: it changes counts across all three flows reporting, outside that PR zero-behavior-change contract.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 408/504 + unchanged read-back counts in uncertain in renameAll and deleteAll later items and both first-item results; 500/502 unchanged keeps confirmedNotTaken
- [ ] #2 first-item stop lines use the observation + unknown + not-sent form and keep stopping the run
- [ ] #3 Done lines and tests updated; existing 500/502 pins byte-identical
<!-- AC:END -->
