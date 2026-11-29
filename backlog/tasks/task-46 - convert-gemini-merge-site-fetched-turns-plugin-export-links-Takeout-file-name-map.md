---
id: TASK-46
title: >-
  convert gemini: merge site-fetched turns, plugin-export links, Takeout
  file-name map
status: To Do
assignee: []
created_date: '2026-11-28T03:57:00Z'
updated_date: '2026-11-29T07:01:00Z'
labels: []
dependencies: []
priority: medium
ordinal: 61000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Gaps found when comparing convert gemini with an older private converter on a real Takeout. (1) Accept per-conversation site copies (the batchexecute text gemini.google.com returns) and merge turns and whole conversations Takeout left out, marking each merged turn as read from the site. In the test export this dropped 4 whole chats and about 19 turns across 12 more. (2) Optional folder of AI Chat Exporter plug-in exports with an index: add a 'Full export:' header line per chat that has one. (3) Optional FILES.tsv (name, size, md5) so file: lines show the attachment's real name and extension, not the stored one. Minor: keep millisecond timestamps; filename collision suffixes differ.
<!-- SECTION:DESCRIPTION:END -->
