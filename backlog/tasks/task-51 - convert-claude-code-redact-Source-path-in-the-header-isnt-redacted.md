---
id: TASK-51
title: 'convert claude-code --redact: Source path in the header isn''t redacted'
status: Done
assignee: []
created_date: '2026-11-29T08:12:00Z'
updated_date: '2026-11-29T08:30:00Z'
labels:
  - convert
  - privacy
dependencies: []
priority: medium
ordinal: 66000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
From #224 review (finding 3): render/renderIndex print the transcript path in Source:, which can embed a folder name that is a listed name. Documented today as not redacted. Fix: redact the path's parts, or say so in --redact's usage text. Owner taste on which.
<!-- SECTION:DESCRIPTION:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Shipped in 0.18.8: --redact replaces names in the Source paths too (plain, --index-header and --json headers, and each --segments chat's sources); usage text says so. Ids stay (the transcripts' own session ids, matched by --segments rows). Taken as the recommended option: redact rather than document the gap.
<!-- SECTION:NOTES:END -->
