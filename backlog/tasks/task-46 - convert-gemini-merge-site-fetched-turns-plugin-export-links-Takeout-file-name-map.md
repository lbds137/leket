---
id: TASK-46
title: >-
  convert gemini: merge site-fetched turns, plugin-export links, Takeout
  file-name map
status: Done
assignee: []
created_date: '2026-11-28T03:57:00Z'
updated_date: '2026-11-29T09:01:00Z'
labels: []
dependencies: []
priority: medium
ordinal: 61000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Gaps found when comparing convert gemini with an older private converter on a real Takeout. (1) Accept per-conversation site copies (the batchexecute text gemini.google.com returns) and merge turns and whole conversations Takeout left out, marking each merged turn as read from the site. In the test export this dropped 4 whole chats and about 19 turns across 12 more. (2) Optional folder of AI Chat Exporter plug-in exports with an index: add a 'Full export:' header line per chat that has one. (3) Optional FILES.tsv (name, size, md5) so file: lines show the attachment's real name and extension, not the stored one. Minor: keep millisecond timestamps; filename collision suffixes differ.
<!-- SECTION:DESCRIPTION:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Shipped in 0.18.9: --site (site copies merged; turns within 5 s of a Takeout row of that chat count as covered; marked per turn under the prompt heading; Takeout rows name the file, site-only chats named last), --full-exports (id/file TSV, link from the header, missing file = error), --files (name column; real name shown beside the stored one, matched on stemKey). Real Takeout: 25 turns added (19 across 12 chats + 4 whole chats of 6), 14 full exports linked, 9 attachment lines renamed. Minors ruled out: millisecond times (every converter prints one second-precision stamp from common.js; the raw times stay in the Takeout), collision suffix (Leket names by the chat id prefix on purpose, not the original scheme).

Council review (OpenAI) round 1 applied: site turns match only Takeout prompt rows, each at most once, closest pairs first; row key includes the chat id; non-finite turn times are an error; --site passes over folders; --full-exports targets must be files; --files stems shared by two names are left as stored and counted. Real-data numbers unchanged. Carried low: a --full-exports file on another Windows drive gives an absolute, broken link (CLI runs on Linux).
<!-- SECTION:NOTES:END -->
