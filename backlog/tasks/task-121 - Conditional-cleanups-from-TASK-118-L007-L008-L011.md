---
id: TASK-121
title: Conditional cleanups from TASK-118 (L007/L008/L011)
status: Deferred
assignee: []
created_date: '2026-12-18T19:49:00Z'
labels: []
dependencies: []
priority: low
ordinal: 136000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Three TASK-118 lines whose work is correctly not done yet: each waits on a condition that does not exist today, and doing it now would be premature. Moved here 12-18 when the TASK-118 sweep closed (per Lila, via Deck: the deferred leftovers batch up at a later sitting).

- L007 release tests: share the scratch helper once a third test file needs it. Trigger: a third release-test file appears.
- L008 media: normalize string counts only if a caller ever sends one. Trigger: a caller that sends a string count appears.
- L011 playbooks: narrow fromBookHost once the live download hosts are confirmed. Trigger: next Leket sitting with Lila (needs a live session to confirm the hosts).
<!-- SECTION:DESCRIPTION:END -->
