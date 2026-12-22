---
id: TASK-126
title: 'Discord: a save downloads its stickers'' pictures'
status: Done
assignee: []
created_date: '2026-12-22T17:58:20Z'
updated_date: '2026-12-22T18:05:36Z'
labels:
  - discord
dependencies: []
priority: high
ordinal: 141000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Lila, 2026-12-22, asked by question after 0.22.0: yes, add the pictures, before her big chunked export, which waits for it. Until now a save kept a sticker's name, id and format only (TASK-123). Stickers come without a file size, and a record without a size sends the save down the streamed path (src/lib/build.js); settle that rather than letting one sticker decide it. Formats: 1 PNG, 2 APNG, 3 Lottie (JSON, not a picture), 4 GIF.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 A sticker's picture is in the zip and shows in index.html, once per sticker however often it was sent
- [x] #2 A sticker that can't be fetched or shown as a picture keeps its name, and the save says so
- [x] #3 A save with stickers doesn't take the streamed path only because their size is unknown
- [x] #4 leket convert discord and older saves work as before
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Built for 0.23.0. Stickers are records in the one file list, first, one per id; PNG/APNG/GIF from media.discordapp.net, Lottie JSON from cdn.discordapp.com, the hosts Discord's own client uses. Each has an enforced 2 MiB cap, counted as its size. Probed live: APNG and Lottie. PNG and GIF hosts are read from the client bundle, not fetched.
<!-- SECTION:NOTES:END -->
