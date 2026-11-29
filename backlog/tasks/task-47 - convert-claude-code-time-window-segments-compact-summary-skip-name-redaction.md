---
id: TASK-47
title: >-
  convert claude-code: time-window segments, compact-summary skip, name
  redaction
status: Done
assignee: []
created_date: '2026-11-28T03:57:00Z'
updated_date: '2026-11-29T08:01:00Z'
labels: []
dependencies: []
priority: medium
ordinal: 62000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Gaps found when comparing convert claude-code with an older private filer. (1) Skip compaction-continuation prompts (isCompactSummary entries) instead of printing them as user turns. (2) A segments mode: a TSV of (output file, title, session id, from, to) that keeps only turns in each window, merges rows sharing a file into one chat in time order, and names files from the row. (3) Optional redaction list (hashed names, so the list itself leaks nothing) replaced by a fixed placeholder. (4) Optional header compatible with an existing index builder (Source, Created, Updated, Messages lines; per-turn '### Who · ISO time'). The JSON turns already match the old filer on 219 of 233 segments.
<!-- SECTION:DESCRIPTION:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Part (1) shipped in 0.18.6 (PR on branch convert-claude-code-compact): isCompactSummary records skipped; 275 on this machine carried turnOrigin "human", no other flagged human-origin record. Parts (2) segments, (3) redaction, (4) index-builder header remain.

Parts (2)-(4) shipped in 0.18.7: --segments, --redact, --index-header. Real-list check vs the private filer: 137/151 byte-identical bodies; 9 old-is-prefix (stale old files), 5 list-repr answers (12 lines), 2 renamed (colon), placeholders 10 = 10. Deliberate differences: overlapping names merge; unsafe file names made safe instead of written as-is.
<!-- SECTION:NOTES:END -->
