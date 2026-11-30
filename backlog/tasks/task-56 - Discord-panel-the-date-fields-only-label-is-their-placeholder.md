---
id: TASK-56
title: 'Discord panel: the date fields'' only label is their placeholder'
status: Done
assignee: []
created_date: '2026-11-29T18:42:00Z'
updated_date: '2026-11-30T04:21:00Z'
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

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
BUILT (0.19.6, PR pending): each date input sits inside a visible <label> 'start at (YYYY-MM-DD, optional)' / 'stop at (YYYY-MM-DD, optional)'; placeholder now just YYYY-MM-DD; inputs named start-at/stop-at (the fixture finds them by name). Test pins both labels and that the labelled start field feeds start_at; red on the old collector, green on the new. Review: council openai/gpt-6.2-sol, no blocker; its form-owner question settled by the mount (document.body, collector.js:954). Contrast: label text #fff on #1e1f22 (~16:1), field colours unchanged. Live look in a real Discord tab rides her next reload (the smoke doesn't drive this collector).

LIVE (her screenshot, 0.19.6, 11-29 23:21): both labels render above their fields in the panel's white text; the YYYY-MM-DD placeholder shows inside each field; readable. Low carried to the next Discord-panel PR: the start at label has no top gap, so it runs into the status line above.
<!-- SECTION:NOTES:END -->
