---
id: TASK-64
title: >-
  Plural count wording outside Messenger: part file(s), chat(s), item(s), 1
  messages
status: Done
assignee: []
created_date: '2026-11-30T08:29:00Z'
updated_date: '2026-11-30T09:00:07Z'
labels:
  - wording
dependencies: []
priority: low
ordinal: 79000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Same defect as TASK-63, found while fixing it (11-30), outside the Messenger area. Sites: claude-sessions narration 'N part file(s)' (test/claude-sessions-narration.test.js pins it); chat outputs 'Done: 3 chats, 1 files ... 2 chat(s) failed'; Replika 'N item(s) not saved'; leket convert whatsapp prints '1 messages, ...' (test/convert-whatsapp.test.js:167 pins it). Etsy already has counted(n, word) in src/modules/etsy/messages.js and Messenger now has plural() in read.js: a shared helper would need src/lib plus a classic-script path for Messenger's read.js, and Etsy is mirrored in another repo (send it the diff, per CLAUDE.md).
<!-- SECTION:DESCRIPTION:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
0.19.11 (branch task-64-plurals): the whole class, not only the four named sites: src/lib/plural.js (plural, were), common.js re-exports it as word, read.js copy pinned by test/plural.test.js; verbs agree. youtube/extract.js Markdown keeps 'N likes'/'N replies' (console-script spec). Review: council GPT-5.5, no blockers.
<!-- SECTION:NOTES:END -->
