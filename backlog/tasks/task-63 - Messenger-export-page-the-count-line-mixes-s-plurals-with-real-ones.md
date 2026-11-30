---
id: TASK-63
title: 'Messenger export page: the count line mixes (s) plurals with real ones'
status: Done
assignee: []
created_date: '2026-11-30T08:11:00Z'
updated_date: '2026-11-30T08:29:00Z'
labels:
  - messenger
  - ui
dependencies: []
priority: low
ordinal: 78000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
From the #255 review (low, user-visible): export.js's count line reads '3 photo(s) and 1 video(s) saved, ... 7 texts and 1 quoted message still encrypted'. Move photo(s)/video(s)/media item(s) onto proper singular/plural forms like the unread phrase.
<!-- SECTION:DESCRIPTION:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Done in 0.19.10: plural() in read.js words every Messenger count (export page count line, not-captured and unfinished-part lines, the collector's status lines, the Markdown header). Folded in the #255 read.js lows: unreadPhrase(null) returns '' and unreadParts skips null or non-object entries. Same defect outside Messenger filed as its own task.
<!-- SECTION:NOTES:END -->
