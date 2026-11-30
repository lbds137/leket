---
id: TASK-62
title: >-
  Messenger: saved photos are mostly preview-sized; full size needs the media
  viewer
status: To Do
assignee: []
created_date: '2026-11-30T04:15:00Z'
labels:
  - messenger
dependencies: []
priority: medium
ordinal: 77000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
From the TASK-61 live re-save (0.19.5, 11-29, counts only): all 55 CDN photos saved, but their longest side is 240-2400 px, median 642 px; 13 at 600 px or under, 1 at 1280 px or over. Inferred, not checked: these are the thread's in-row previews (fbcdn's signed query, e.g. stp=, picks the variant), and the media viewer opened by clicking a photo serves a larger one. TASK-2 named this unit: open the media viewer route. First a shape-only probe on her go-ahead: one photo row's src size vs the viewer's img natural size. Videos (6, 0.9-10.5 MB) are not in scope unless the probe shows they are previews too.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 A probe records one row photo's natural size against the media viewer's, on her go-ahead (shape only)
- [ ] #2 If the viewer is larger, a save keeps the full-size photo, and the preview only when the full one fails, with the reason
<!-- AC:END -->
