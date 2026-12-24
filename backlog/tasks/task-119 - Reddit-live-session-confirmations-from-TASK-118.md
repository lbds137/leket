---
id: TASK-119
title: Reddit live-session confirmations (from TASK-118)
status: Done
assignee: []
created_date: '2026-12-18T19:48:49Z'
updated_date: '2026-12-24T05:06:10Z'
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

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
12-23, live with Lila (0.26.3): a 393-comment thread saved 388 with nothing collapsed. A 1,254-comment thread saved 572; 105 markers were left, naming 509 ids (238 in one top-level marker, the rest under 104 comments), so one branch per request can't finish a thread like that inside 20.
morechildren.json: ruled out. Asked from a signed-in, windowed Chrome on reddit.com, a GET answers 403 with reddit's 'blocked by network security' page, while the same page's thread .json answers 200. Not tried in other forms, which would be working around the block.
Instead (0.26.5): the thread .json in other sort orders. On a 975-comment thread the default page held 483; adding new made 715, old 915, top 923, controversial 940, qa 943. On a 1,654-comment thread: 496, 842, 1071, 1084, 1121, 1150. The save loads new, old and controversial when the branches need more requests than the cap allows.
Still open: Lila's save of a big thread on 0.26.5; the worker through a 60 s first load (the 1,254-comment save itself went through).

Live run of the 0.26.5 code on a public 980-comment thread: 484 comments became 960 in 17 s, 20 requests, no refusals. It first claimed 585 left; the leftover count is fixed (replayed on saved pages: 948 + 49 left of 982, 1,117 + 550 left of 1,658, sort pages only).

12-23 23:10 (from that session's handoff): the slow-load check is done in real Chromium with the worker's debugger detached. A 55 s first load plus two 25 s branch answers: the save finished at 106 s with both files, and the idle worker went away 24-34 s after it, so the test harness wasn't what kept it alive. Left before closing: Lila's re-save of the 1,254-comment thread (572 before) on 0.26.5.

12-24, Lila's live save on 0.26.6, of a different and bigger thread than the 1,254-comment one: 1,234 comments saved of the 1,621 reddit shows (76%; the 0.26.3 save of the other thread got 572 of 1,254, 46%). 130 markers left, naming 386 ids, none of them already saved. The save says 'At least 442' were left: 439 from reddit's own marker counts plus 3 depth cuts. That is more than 1,621 - 1,234 = 387, but the named ids alone make 1,620 before any replies under them, so reddit's total looks like the low figure, not the save's count (inferred). Both lines are settled: morechildren.json ruled out, worker survives the slow load. Closed.
<!-- SECTION:NOTES:END -->
