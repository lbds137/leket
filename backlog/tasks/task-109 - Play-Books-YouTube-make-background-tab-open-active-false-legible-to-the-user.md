---
id: TASK-109
title: >-
  Play Books & YouTube: make background-tab open (active: false) legible to the
  user
status: To Do
assignee: []
created_date: '2026-12-14T04:29:18Z'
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
- [ ] #1 Keep active: false in openPlayBooksPage and openYouTubePage (no behaviour regression on foreground-tab throttling protection)
- [ ] #2 Clicking Export the library (Play Books) or Save transcript and comments (YouTube) gives clear, immediate user-visible feedback explaining that Leket opened in the background/next tab and to keep the source tab in front while running
- [ ] #3 Play Books and YouTube module page headers/intro copy clearly explain why the tab opened behind the source tab
- [ ] #4 Unit and smoke coverage updated for any popup/source-tab/page changes
<!-- AC:END -->
