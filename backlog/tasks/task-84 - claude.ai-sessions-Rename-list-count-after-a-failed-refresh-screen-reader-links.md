---
id: TASK-84
title: >-
  claude.ai sessions Rename list: count after a failed refresh; screen-reader
  links
status: To Do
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
