---
id: TASK-64
title: >-
  Plural count wording outside Messenger: part file(s), chat(s), item(s), 1
  messages
status: To Do
assignee: []
created_date: '2026-11-30T08:29:00Z'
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
