---
id: TASK-111
title: >-
  Play Books: Export fallback tab-navigation recovery, unmatched-host
  diagnostics, and per-kind unsure streak
status: Done
assignee: []
created_date: '2026-12-14T13:48:48Z'
updated_date: '2026-12-14T13:53:02Z'
labels:
  - playbooks
dependencies: []
priority: high
ordinal: 126000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
A single Export-button book whose Export click produces no matched download currently sets a global uiCut=unsure that skips all remaining Export-button fallbacks across every kind and skips listing uploads entirely. In addition, if clicking Export navigates the Play Books tab away from play.google.com, subsequent executeScript calls fail for the rest of that filter. Detect tab navigation away from Play Books after Export (reporting host/path without query; stopping on accounts.google.com sign-in; cutting Export on google.com/sorry verification pages; recovering the filter tab via openFilter + listLibrary on other navigations), match books.google.com download volume IDs when present to prevent late-download misattribution, report unmatched download hosts, and use a per-kind consecutive unsure streak (MAX_EXPORT_UNSURE_IN_A_ROW=3) instead of halting all remaining Export books and uploads on a single timeout.
<!-- SECTION:DESCRIPTION:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Shipped in v0.21.8: Export fallback now detects tab navigation away from Play Books (reporting host/path without query, stopping on accounts.google.com, cutting Exports on google.com/sorry, and recovering the filter tab via openFilter+listLibrary on other navigations), matches books.google.com ?id= volume IDs in armUploadWatch, reports unmatched download hosts, and uses a per-kind MAX_EXPORT_UNSURE_IN_A_ROW=3 streak. Also folded #358 r1 items (4) and (5). Unit and smoke tests added.
<!-- SECTION:NOTES:END -->
