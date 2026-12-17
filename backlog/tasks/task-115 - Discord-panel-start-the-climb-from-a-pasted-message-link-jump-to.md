---
id: TASK-115
title: 'Discord panel: start the climb from a pasted message link (''jump to'')'
status: Done
assignee: []
created_date: '2026-12-15T14:44:43Z'
updated_date: '2026-12-17T23:41:38Z'
labels:
  - feature
dependencies: []
priority: low
ordinal: 130000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
User feedback (12-15): as an alternative to scrolling to the start point or typing a date, accept a Discord message link and start the climb from that message. Discord message links carry guild/channel/message ids; the panel could navigate to the jump URL, then climb from there. Check the collector's start logic (src/modules/discord/collector.js) for how start_at bounds work today before designing.
<!-- SECTION:DESCRIPTION:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
done: PR #366 merged a6ba01d (2026-12-17) after four review rounds — r1 in-place routing via same-origin anchor click, r2 confirm-first discard (Lila's call), r3 the async-fetch race + resetChunk, r4 PASS with six lows carried to the next discord-collector PR (roles/leket-carried-lows.md). Owed: confirm synthetic-click routing on the next live Discord session.
<!-- SECTION:NOTES:END -->
