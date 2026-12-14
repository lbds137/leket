---
id: TASK-112
title: 'Play Books: add per-book timeout so a stuck book fails and the run moves on'
status: To Do
assignee: []
created_date: '2026-12-14T17:13:10Z'
labels:
  - playbooks
dependencies: []
priority: high
ordinal: 127000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
In live v0.21.8 runs, an export sometimes sticks indefinitely on a single book and never moves on to the next, with no error shown.

Audit the per-book path across src/modules/playbooks/run.js, page.js, and downloads.js (including UPLOAD_FINISH_MS at 30 min, unguarded chrome.downloads/chrome.storage/chrome.tabs awaits, and background-tab timer throttling) and add an outer per-book wall-clock timeout so a stalled book is marked failed with the phase/reason, in-flight downloads and watchers are cancelled/disarmed, the tab is recovered if needed, and the run advances to the next book.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 A per-book wall-clock timeout bounds each book attempt and records the stuck book failed with a clear phase/timeout error before advancing to the next book
- [ ] #2 Timed-out attempts cancel/disarm any in-flight download, upload watcher, and navigation watcher so a late download cannot be attributed to a later book
- [ ] #3 Unit tests cover a stuck book timing out, cleaning up, and continuing to the next book (plus smoke coverage for page/download wiring changes)
<!-- AC:END -->
