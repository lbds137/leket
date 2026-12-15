---
id: TASK-115
title: 'Discord panel: start the climb from a pasted message link (''jump to'')'
status: To Do
assignee: []
created_date: '2026-12-15T14:44:43Z'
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
