---
id: TASK-1
title: 'Messenger: Lila runs one real save and reports'
status: Done
assignee: []
created_date: '2026-11-19T21:20:00Z'
updated_date: '2026-11-30T21:23:00Z'
labels:
  - messenger
  - needs-lila
  - at-the-deck
dependencies: []
priority: high
ordinal: 20
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Source: role file At the Deck (added 2026-11-15) + Next.

Lila reloads the unpacked extension (Chrome asks to re-accept permissions: new Messenger and Facebook hosts), opens a 1:1 thread she picks, Leket -> Save this conversation -> Start -> Save at Done. She reports whether the zip has every message, whether photos look full size, whether videos saved or show "not captured".
<!-- SECTION:DESCRIPTION:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
2026-11-30: closed. Lila's real save of a long 1:1 thread (11-30 06:35 messenger.com and 20:32 facebook.com e2ee, 6531 messages) is the report this task asked for: same ids in both, media 61/61 in the zip, media_not_captured and text_not_read empty. Its findings are TASK-78 (28 rows saved empty, newest message without a time). Full-size photos were not separately reported; TASK-62/69 shipped that path earlier.
<!-- SECTION:NOTES:END -->
