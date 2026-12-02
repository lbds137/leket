---
id: TASK-89
title: >-
  Messenger: remounted CDN photo on an incomplete row can be saved twice when
  full-size outcome changes
status: Done
assignee: []
created_date: '2026-12-02T02:41:00Z'
updated_date: '2026-12-02T04:30:00Z'
labels:
  - messenger
dependencies: []
priority: medium
ordinal: 104000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
From Gemini cross-family review of PR #251 (and #277 transient decode-stall recovery), verified on efee353. In src/modules/messenger/collector.js:992-1025 (with sourceKey at :277-284), when a media row stays incomplete across a virtualization remount (unread encrypted caption/quote, second photo still loading, or missing sender/time), Messenger remounts CDN img elements with a rotated signed query (?oh=...). sourceKey keeps the full query so entry.capturedKeys misses, and entry.capturedSigs only deduplicates identical bytes. When Visit 1 and Visit 2 get different variants (preview then full-size, or full-size then preview after transient error or decodeStalled), both copies are pushed into entry.msg.media and capturedFiles, duplicating the photo in the zip, Markdown, and counts.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Track captured CDN photos per entry by normalized hostname + pathname (matching samePath) so a remounted CDN photo with a new signed query is never saved twice (skip once captured, or replace an earlier preview entry and adjust preview/stalled/byte counts if upgrading).
- [x] #2 Add collector unit tests in test/messenger-collector.test.js covering an incomplete row remounting with a rotated oh= query whose full-size outcome changes between visits (preview->full and full->preview).
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Shipped in 0.20.33: sourceKey normalizes fbcdn.net URLs to https://<host><path> (matching samePath); covered by test 42 (preview->full and full->preview remounts).
<!-- SECTION:NOTES:END -->
