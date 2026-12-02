---
id: TASK-93
title: >-
  convert claude-code --redact: redact underscore-delimited names and
  filename-derived session ids
status: Done
assignee: []
created_date: '2026-12-02T02:41:00Z'
updated_date: '2026-12-02T12:25:00Z'
labels: []
dependencies: []
priority: medium
ordinal: 108000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
From Gemini cross-family review of PR #226 (privacy/data), verified on efee353. (1) WORD (src/convert/claude-code.js:45) includes underscore while GAP (:46) matches only whitespace and hyphens, so listed names delimited by underscores (e.g. /home/first_last/.claude/... or name_project) leak verbatim in Source: paths and text across plain, --index-header, --json, and --segments. (2) For .jsonl transcripts with no sessionId, readClaudeCodeSessions (bin/leket.js:1106) sets id to the filename stem, which redactSession (src/convert/claude-code.js:244-249) leaves unredacted in 'Claude Code session <id>' and --json even though Source: redacts the same filename.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 --redact redacts single- and two-word listed names delimited by underscores in Source: paths (and consistently in text).
- [x] #2 Filename-derived id values (when sessionId was absent) are redacted in rendered headers and --json without breaking --segments session matching.
- [x] #3 Add tests in test/convert-claude-code.test.js covering underscore-delimited paths and filename-derived id redaction.
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Shipped in 0.20.35: removed '_' from WORD and added '_' to GAP in src/convert/claude-code.js so underscore-delimited single- and two-word names redact across paths and text; added redactId() for filename-derived ids (when sessionId is absent) in plan() and planSegments() while keeping raw-id matching in --segments and raw-id tie-breaking in plan() (with a seen Set in planSegments so colliding redacted ids stay distinct). Also folded #226 carried low documenting --segments/--redact/--index-header in README.md. Cross-family review: openai/gpt-6.2-sol via Council.

Review round 2 (GitHub claude[bot]): restored backwards-compatible matching for legacy underscore-hashed redact entries via FULL_WORD scan, switched redacted-id collision suffixes from truncated '[old nam' to plain '(2)'/'(3)', documented explicit sessionId preservation in --redact help, and rewrapped edited comments.
<!-- SECTION:NOTES:END -->
