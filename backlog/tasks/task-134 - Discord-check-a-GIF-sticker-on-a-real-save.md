---
id: TASK-134
title: 'Discord: check a GIF sticker on a real save'
status: Deferred
assignee: []
created_date: '2026-12-26T22:58:03Z'
updated_date: '2026-12-26T22:58:03Z'
labels:
  - discord
dependencies: []
references:
  - TASK-123
priority: low
type: chore
ordinal: 149000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Split from TASK-123. PNG stickers are confirmed on a real save (0.26.2). A GIF sticker's picture address was read from Discord's client code and has not been fetched on a real save yet. If it is wrong, the save says "picture not saved" and still keeps the sticker's name.

Deferred; trigger: the next real save that holds a GIF sticker (format_type 4).
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 A real save with a GIF sticker has the picture in its zip and shows it in index.html
<!-- AC:END -->
