---
id: TASK-131
title: 'Discord: the readable page shows custom emoji as pictures'
status: Done
assignee: []
created_date: '2026-12-23T00:01:59Z'
updated_date: '2026-12-23T02:14:22Z'
labels:
  - discord
dependencies: []
priority: medium
type: feature
ordinal: 146000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Lila 12-22: approved, start now. The page shows a custom emoji as :name: text (render.js, message text, reactions, poll answers). The ids are already in the save (<:name:id> in text, emoji_id on reactions and polls), so the export tab can fetch each distinct emoji once, as stickers are.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Custom emoji in message text, reactions and poll answers show as pictures on the offline page, with the name as alt text
- [x] #2 Each distinct emoji is fetched once and saved in the zip; one that fails falls back to :name: text and does not stop the save
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
12-22: built as 0.25.0 on feat/discord-emoji-pictures. Address emojis/ID.webp?size=96&animated=true answers for still and animated emoji alike (13 public ids probed; largest 238,492 bytes), so no collector change. Folds #371 r1 lows 1 and 2.

Shipped in #397 (main 154740b, 2026-12-22). Full suite (1433 pass, 2 skipped) and browser smoke green in the cloud on 4ee025c; the smoke check for its picture was reddened by leaving that kind out of attachmentList. This replaces any 'not yet run' above. Not yet seen on a live Discord save: that rides Lila's TASK-123 trial.
<!-- SECTION:NOTES:END -->
