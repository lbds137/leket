---
id: TASK-62
title: >-
  Messenger: saved photos are mostly preview-sized; full size needs the media
  viewer
status: Done
assignee: []
created_date: '2026-11-30T04:15:00Z'
updated_date: '2026-11-30T06:46:00Z'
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
- [x] #1 A probe records one row photo's natural size against the media viewer's, on her go-ahead (shape only)
- [x] #2 If the viewer is larger, a save keeps the full-size photo, and the preview only when the full one fails, with the reason
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
AC1 probe 11-29 (shape only, her thread): row photos are fbcdn with size-capped stp (p600x1066, s480x480, p480x480). The media viewer (no role=dialog) showed the same photo at natural 1440x1675 with stp absent, vs the row's 480x558. Build: read the viewer's full src; stripping stp from the row's signed URL is untested.

2nd probe 11-29 (her yes; shape only): the row photo's fiber carries props.attachment (13 levels up from the img) with playableUrl = exactly the viewer's src (stp absent, natural 2048x1542 vs row 480x361); previewUrl/previewUrlLarge are the capped s480x480 row copy. Capped and uncapped copies share the path but differ in oh (signature), so stripping stp is dead; no fetch run. Viewer opens without a route change, outside role=main, no role=dialog. Attachment keys include playableUrlMimeType, playableUrlFallback, playableUrlExpirationTimestampMs, originalFileHash; attachmentType prints 0,2 for the photo and 0,7 (hasXma) for link previews, which sit in a[href] and the collector already skips. Only one real photo was on screen (the opened one): playableUrl on an unopened photo is unverified until the re-save's counts.

Correction (2nd probe): the p600x1066 image counted in AC1 is a link preview (hasXma, inside a[href]; the collector skips it), not a photo row. Build 0.19.7: readPhoto reads playableUrl when it is a CDN address on the preview's host and path, else the preview with full_size false and full_size_missing; size from createImageBitmap; preview kept when the full copy is narrower or shorter. AC2 stays open until her re-save shows the counts.

AC2 live 11-30 (0.19.7, her thread re-saved, I clicked Save on her ask): 6531 messages, 55 photos, 6 videos; JSON shows all 55 photos full_size true, 0 fallbacks, media_not_captured 0. Sizes up to 2048 px long edge (was 480/600 previews); some old photos are small at full size (e.g. 240x150, 540x960), which is the viewer's own copy. Zip 55.6 MB vs 43.9 MB before. Unopened photos carry playableUrl too.
<!-- SECTION:NOTES:END -->
