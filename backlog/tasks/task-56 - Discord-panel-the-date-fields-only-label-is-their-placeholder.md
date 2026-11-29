---
id: TASK-56
title: 'Discord panel: the date fields'' only label is their placeholder'
status: To Do
assignee: []
created_date: '2026-11-29T18:42:00Z'
labels:
  - accessibility
dependencies: []
priority: medium
ordinal: 71000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
From the 0.19.0 design-refresh review (council, openai/gpt-6.2-sol, 11-29): the panel's 'start at YYYY-MM-DD (optional)' and 'stop at YYYY-MM-DD (optional)' inputs (src/modules/discord/collector.js) carry their name and format only as placeholder text, which disappears once she types (WCAG 3.3.2). Fix shape: a visible <label> wrapping each input with the same words, keeping the input's handling; the smoke doesn't drive the Discord collector, so check in a real Discord tab. Mirrored file: the diff goes to the mirror session's inbox (CLAUDE.md).
<!-- SECTION:DESCRIPTION:END -->
