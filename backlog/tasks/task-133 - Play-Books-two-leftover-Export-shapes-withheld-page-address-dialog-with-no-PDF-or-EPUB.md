---
id: TASK-133
title: >-
  Play Books: two leftover Export shapes (withheld page address; dialog with no
  PDF or EPUB)
status: Deferred
assignee: []
created_date: '2026-12-24T03:42:05Z'
updated_date: '2026-12-24T04:23:29Z'
labels:
  - playbooks
dependencies: []
priority: low
ordinal: 148000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
From the 12-23 live rerun (TASK-113). (1) 4 purchases with publisher-edition ids (ending QBAJ) and 5 uploads: Export opened a page whose address Chrome withholds (outside host_permissions), so what it says is unknown. (2) 3 family books with 14-character ids starting AQAAA: the Export dialog has no PDF or EPUB action. Those ids look like audiobooks (inferred, not checked). Trigger: the next Play Books sitting with the owner: read the page one of (1) opens, and check whether (2) are audiobooks.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 The page behind (1) is identified and recorded by name
- [x] #2 (2) is recorded as what it is instead of failed
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
12-23: (2) identified without a live session. On one public Play store search page, all 20 links under /store/audiobooks/ had ids starting AQAAA and none of the 20 under /store/books/ did, so the three family books are audiobooks by their ids. An audiobook has no PDF or EPUB to export; the module should record it as an audiobook, not a failure. (1) still waits for a sitting.

12-23, 0.26.6: (2) shipped: a purchase or family book with an audiobook's id and no ACSM is recorded 'audiobook', without pressing Export. Only (1) is left, for a sitting.
<!-- SECTION:NOTES:END -->
