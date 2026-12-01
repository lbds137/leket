---
id: TASK-84
title: >-
  claude.ai sessions Rename list: count after a failed refresh; screen-reader
  links
status: Done
assignee: []
created_date: '2026-12-01T00:53:20Z'
labels: []
dependencies: []
priority: low
ordinal: 99000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
From #287's review (user-visible lows). (1) When the re-list after a run fails, the list keeps the pre-run rows and edits, so edits that just took still count and the button says 'Rename N edited sessions' (a second click is harmless: orderRenames reports already at target). Fix: drop the edits renameAll read back even when the refresh fails, or keep the list's button asleep until a Load succeeds. (2) The 'edited — was: …' marker isn't tied to its input (aria-describedby), and #rename-list-note isn't aria-live=polite, so the hidden-edits warning isn't announced. Ride the next claude-sessions PR (TASK-76 slice 3).
<!-- SECTION:DESCRIPTION:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Shipped in 18c25f9 (0.20.24, TASK-76 slice 3): after a failed refresh the inputs and Rename edited sleep until a Load succeeds; edited inputs carry aria-describedby to their marker; #rename-list-note is aria-live=polite. Closed by Deck 2026-11-30 from the fleet WORK-UNTRACKED check.
<!-- SECTION:NOTES:END -->
