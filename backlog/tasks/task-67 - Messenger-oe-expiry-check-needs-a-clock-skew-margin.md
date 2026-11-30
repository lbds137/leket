---
id: TASK-67
title: 'Messenger: oe= expiry check needs a clock-skew margin'
status: Done
assignee: []
created_date: '2026-11-30T15:23:00Z'
updated_date: '2026-11-30T15:38:00Z'
labels:
  - messenger
dependencies: []
priority: low
ordinal: 82000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
From #270 claude-review: linkExpired compares the signed oe= expiry with the local clock. A fast clock skips a still-valid full-size link with no fetch and records 'link had expired' in the export as fact. Skip only links expired by a clear margin (e.g. 5 min) so a slightly fast clock still tries.
<!-- SECTION:DESCRIPTION:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Fixed in the Messenger carried-lows PR (0.20.8): linkExpired skips only links past oe= by 5 minutes (EXPIRY_MARGIN_MS); fixture row skew (expiry one minute before the read) is still read in test 38d.
<!-- SECTION:NOTES:END -->
