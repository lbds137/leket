---
id: TASK-129
title: 'Discord: one unreadable embed or attachment entry stopped the whole Save'
status: Done
assignee: []
created_date: '2026-12-22T21:31:23Z'
updated_date: '2026-12-22T21:31:30Z'
labels:
  - discord
dependencies: []
priority: high
ordinal: 144000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The collector called .map on a message's embeds, an embed's fields and a message's attachments without checking them, so a list that wasn't a list, or had an empty entry, threw and no save was written. Found by an odd-shape probe on 0.24.1; never seen on a live page. The unreadable entry is now left out and counted, on the message and for the save.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 An embeds, fields or attachments value that isn't a list, or has an empty entry, no longer stops the Save; the message and its readable entries are kept
- [x] #2 What was left out is counted in the JSON and named in the Save result, the page and the transcript
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
2026-12-22: shipped in 0.24.2 with this task's PR. Attachments had the same unguarded read and are covered too. Odd-shape probe re-run: 631 cases, no throw.
<!-- SECTION:NOTES:END -->
