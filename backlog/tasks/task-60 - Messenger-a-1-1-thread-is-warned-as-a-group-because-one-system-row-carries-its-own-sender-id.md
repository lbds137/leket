---
id: TASK-60
title: >-
  Messenger: a 1:1 thread is warned as a group because one system row carries
  its own sender id
status: Done
assignee: []
created_date: '2026-11-29T21:49:59Z'
updated_date: '2026-11-29T22:37:30Z'
labels:
  - messenger
dependencies: []
priority: low
ordinal: 75000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Re-save 2026-11-29 (counts only): 3 distinct sender_ids (3272, 3258, 1). The single row is the newest one, time null, sender name null, kinds [text], 116 chars: by shape the encryption admin notice (not read to confirm). isGroup (collector.js:113) counts any non-null sender_id, so the panel and group_warning say 'group' for a 1:1. Fix shape: leave rows with no time and no sender name (admin notices) out of the count, with a fixture row; confirm the notice's props live (shape only) first.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 A 1:1 thread with an admin notice row is not warned as a group
- [x] #2 A test reddens if a sender id on a timeless, nameless row counts toward the group check
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Two marks, either one leaves a row out of isGroup() and out of the 1:1 name fallback: no time and no sender name (the live shape), or a same-id layout with exactly { cta, message } (isAdminNoticeHost; seen only when the text is walked, so e2ee rows). Fixture row 18 in e2ee-cipher has the live shape; -admin-timed and -admin-hostless keep one mark each, and test 36c reddens on removing either (checked by mutation). Shipped 0.19.4.
<!-- SECTION:NOTES:END -->
