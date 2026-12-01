---
id: TASK-87
title: >-
  Discord panel: MutationObserver on document.body triggers on #leket-panel
  itself and erases terminal status messages after 300ms
status: To Do
assignee: []
created_date: '2026-12-01T22:50:00Z'
updated_date: '2026-12-01T23:06:00Z'
labels: []
dependencies: []
priority: medium
ordinal: 102000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Found during TASK-73 Chromium probe (12-01): discord/collector.js observes document.body with { childList: true, subtree: true }. When Auto-scroll or Save writes status.textContent (reached the start, reached <day>, STALLED, stopped: date error, Handed to the export tab, Saved to Downloads/...), that mutation inside #leket-panel triggers the observer, which calls harvest() -> render() 300ms later and overwrites status.textContent back to the bare count line. Verified in Chromium 1255: setting status to '0 messages, oldest - — STALLED, not at the start' reverted to '0 messages, oldest -' within 600ms. Fix: ignore mutations wholly inside panel (or avoid overwriting terminal status in render()), plus a smoke/unit test. Mirrored to the archive session.
<!-- SECTION:DESCRIPTION:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
2026-12-01 (review note): pauseHidden()/resumeHidden() calling render() also shares this status-overwrite class if Auto-scroll is active alongside an earlier Save/error message.
<!-- SECTION:NOTES:END -->
