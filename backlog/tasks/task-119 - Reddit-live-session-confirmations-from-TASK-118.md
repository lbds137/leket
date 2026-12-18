---
id: TASK-119
title: Reddit live-session confirmations (from TASK-118)
status: Deferred
assignee: []
created_date: '2026-12-18T19:48:49Z'
labels:
  - reddit
  - needs-lila
dependencies: []
priority: medium
ordinal: 134000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Two TASK-118 lines that need a live, signed-in reddit session in real Chrome; both were out of reach of the unit/smoke tiers. Moved here 12-18 when the TASK-118 sweep closed (per Lila, via Deck: the deferred leftovers batch up at a later sitting).

- morechildren.json for the Path 2 child fetches (about 100 ids per call): probe whether it works signed in from the extension; if yes, use it for deep threads.
- Confirm in real Chrome that the MV3 worker survives a 60 s first fetch plus the 60 s branch budget; consider showing stopReason or progress if it does not.

Trigger: next Leket sitting with Lila (needs a live reddit login).
Source: TASK-118 L002 leftovers.
<!-- SECTION:DESCRIPTION:END -->
