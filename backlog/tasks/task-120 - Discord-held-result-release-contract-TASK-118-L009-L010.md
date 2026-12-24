---
id: TASK-120
title: Discord held-result release contract (TASK-118 L009/L010)
status: Done
assignee: []
created_date: '2026-12-18T19:48:55Z'
updated_date: '2026-12-24T02:26:34Z'
labels:
  - discord
  - needs-lila
  - owner-decision
dependencies: []
priority: medium
ordinal: 135000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Two TASK-118 lines parked on the hold-contract decision they reopen. Moved here 12-18 when the TASK-118 sweep closed (per Lila, via Deck: the deferred leftovers batch up at a later sitting).

- L009: render()'s release check runs only when unsaved() > 0 (src/modules/discord/collector.js:686), so a held Save result may never be released. Fixing it reopens the TASK-87 hold contract — which render() results are held across later renders, and when they let go — so that contract is decided first.
- L010 (optional, would also answer L009): a "+K new since save" suffix on the held result.

Trigger: next Leket sitting with Lila — deciding the hold contract is her call.
Related: TASK-87 (Done) owns the original hold semantics.
<!-- SECTION:DESCRIPTION:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
2026-12-23, Lila (asked in the Leket session): after a Save, the result line stays and gets a note such as '+3 new since this save'. New warnings always show, also when no new message came with them (L009). Rejected: leaving it as is; going back to the live counts.

Shipped in 0.26.3 (#400, c3868d6): both L009 and L010 as Lila decided. Its review also closed a case where a bar that never opened was saved as opened.
<!-- SECTION:NOTES:END -->
