---
id: TASK-74
title: >-
  Discord panel: date pickers instead of typed YYYY-MM-DD; a mistyped date says
  so instead of being ignored
status: To Do
assignee: []
created_date: '2026-11-30T19:03:00Z'
labels: []
dependencies: []
priority: medium
ordinal: 89000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Lila 11-30 (friend UX; Fable advice). collector.js:697-698: a date not matching ^YYYY-MM-DD$ (e.g. 1/1/2024) reads as null = no date, so the sweep silently scrolls to the very start. Use type=date inputs (same YYYY-MM-DD value, so downstream logic is unchanged) and keep the UTC note (comparison is by UTC day, ~line 940). A field that still holds an unreadable value blocks Start with a visible message. Mirror rule: the diff goes to the archive session's inbox.
<!-- SECTION:DESCRIPTION:END -->
