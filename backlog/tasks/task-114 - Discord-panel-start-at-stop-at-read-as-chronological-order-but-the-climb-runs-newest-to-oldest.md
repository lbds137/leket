---
id: TASK-114
title: >-
  Discord panel: 'start at' / 'stop at' read as chronological order, but the
  climb runs newest-to-oldest
status: Done
assignee: []
created_date: '2026-12-15T14:44:42Z'
updated_date: '2026-12-17T21:45:10Z'
labels:
  - ux
dependencies: []
priority: medium
ordinal: 129000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
User feedback (12-15, a new user, and Lila twice): the panel's 'start at' / 'stop at' date fields (src/modules/discord/collector.js) are processing order (the climb starts at the newest point and walks back), but users read them as chronological (start = oldest). A user scrolled to the oldest point and asked which order the fields use, suggesting labels meaning 'furthest in the past' vs 'most recent'. Lila hit it on a real save: she typed her intended oldest date into 'start at', the climb ran back two years past it and packed ~18 GB of attachments against a ~10 GB quota. Fix shape: name the fields by meaning (e.g. 'newest date to keep' / 'oldest date to keep', or 'from (oldest)' / 'to (newest)' mapped internally), plus a one-line direction note in the panel. Related: TASK-56 (labels), TASK-74 (date pickers), TASK-79 (editing stop-at mid-climb). Consider a size/quota warning before packing.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Field labels say which end of history each date is, in words a first-time user reads correctly
- [ ] #2 The panel states the climb direction in one line
- [ ] #3 A test pins the label-to-bound mapping
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Shipped: re-landed as PR #364 after #362's rebase conflict; merged to main (0f99c50). Round-3 lows ride TASK-116's PR.
<!-- SECTION:NOTES:END -->
