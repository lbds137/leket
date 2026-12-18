---
id: TASK-87
title: >-
  Discord panel: MutationObserver on document.body triggers on #leket-panel
  itself and erases terminal status messages after 300ms
status: Done
assignee: []
created_date: '2026-12-01T22:50:00Z'
updated_date: '2026-12-18T19:49:36Z'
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

2026-12-01 (0.20.30): Fixed in src/modules/discord/collector.js: MutationObserver now ignores mutations wholly inside #leket-panel (panelOnlyMutation / inPanel), document.body.appendChild(panel) runs before observer.observe, and render() preserves terminal Auto-scroll suffixes (statusHold kind suffix) and Save progress/results (statusHold kind replace) across later render() calls including external DOM mutations and pauseHidden/resumeHidden while Auto-scroll runs alongside an earlier Save message. Folded #293 carried lows (documented abandoned-wait decision after wheel fires, tightened editingStopAt/stopAtBadSteps comments for at-start idle >= 3, noted Messenger immediate paused status during in-flight harvest, added Discord tests for hide-after-rAF, Auto-scroll-started-hidden, and short-rest statusOnResume). Verified via npm test (1096/1096) and npm run smoke (Chromium 1255).

2026-12-01 (mirror): Appended src/modules/discord/collector.js diff vs e196790 verbatim to the mirror inbox; filed TASK-88 for pre-existing status screen-reader live region.

2026-12-18: TASK-118's L009/L010 (held-result release check, collector.js:686) moved to TASK-120 — fixing it reopens this task's hold contract, so the decision rides the next Leket sitting with Lila.
<!-- SECTION:NOTES:END -->
