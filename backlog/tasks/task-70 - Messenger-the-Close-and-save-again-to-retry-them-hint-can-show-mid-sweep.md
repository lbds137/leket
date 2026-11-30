---
id: TASK-70
title: 'Messenger: the ''Close and save again to retry them'' hint can show mid-sweep'
status: Done
assignee: []
created_date: '2026-11-30T17:38:00Z'
updated_date: '2026-11-30T17:53:00Z'
labels:
  - messenger
dependencies: []
ordinal: 85000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
From #277 review (low, user-visible). The counts line updates during the sweep, so the stalled-photo retry hint can appear before the save finishes; a user may Close early (Close asks first, TASK-59) and lose what was read. Consider showing the hint only once the sweep reaches Done:. Lila's call on wording/timing.
<!-- SECTION:DESCRIPTION:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Lila 11-30: hint only at Done. Mid-sweep the counts line says just '(N at preview size)'; the 'M after a slow decode: Close and save again to retry them' part appears once the sweep finishes. Fold #277 carried lows (reject-after-deadline test, lineAfterMeta by content) into the same PR.

Shipped in 0.20.14: the counts line's retry hint shows only once the sweep has ended (renderCounts runs in the sweep's finally); mid-sweep it reads '(N at preview size)'. Test 38d samples the counts line mid-sweep (mutation-checked).
<!-- SECTION:NOTES:END -->
