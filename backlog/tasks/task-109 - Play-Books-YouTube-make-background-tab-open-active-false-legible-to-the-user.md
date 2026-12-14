---
id: TASK-109
title: >-
  Play Books & YouTube: make background-tab open (active: false) legible to the
  user
status: Done
assignee: []
created_date: '2026-12-14T04:29:18Z'
updated_date: '2026-12-14T04:43:29Z'
labels: []
dependencies: []
priority: medium
ordinal: 124000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
openPlayBooksPage and openYouTubePage in src/popup/commands.js open the Leket module page with active: false on purpose so the source tab stays in front and avoids Chrome background-tab throttling (other exporters open active: true). Nothing tells the user that the tab opened in the background on purpose, so clicking the popup action looks like a bug — especially for Play Books, where the page does not auto-start (unlike YouTube, which mounts an in-page overlay) and the popup closes silently. Make the background-open legible without changing the active: false behaviour: e.g. keep the popup open / show a clear notice or lightweight source-tab banner/notification ('Leket is running in the next tab; keep this tab in front' / switch to start for Play Books), and explain in the Play Books and YouTube module page headers why the tab opened behind the source tab and that the source tab should stay in front while running. Update unit/smoke tests as needed.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Keep active: false in openPlayBooksPage and openYouTubePage (no behaviour regression on foreground-tab throttling protection)
- [x] #2 Clicking Export the library (Play Books) or Save transcript and comments (YouTube) gives clear, immediate user-visible feedback explaining that Leket opened in the background/next tab and to keep the source tab in front while running
- [x] #3 Play Books and YouTube module page headers/intro copy clearly explain why the tab opened behind the source tab
- [x] #4 Unit and smoke coverage updated for any popup/source-tab/page changes
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Shipped in 0.21.7: set stay:true on youtube.save and playbooks.export with immediate popup feedback (role=status) while keeping active:false, skipped windows.update on YouTube initial background launch so the popup stays visible, added #bg-tab-note header explanation to both module pages, separated list position from running saved/failed counts in Play Books run.js status lines (from live run feedback), and folded all five #357 r3 Play Books review lows (pauseWithFallback default stopWait + real-sleep test, cross-kind ACSM gap subtracting listBooks time, armUploadWatch originalFilename fallback for acsm-pdf, resetting lastRunSettings at start(), and 10s pauseInTab inject margin).
<!-- SECTION:NOTES:END -->
