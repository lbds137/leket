---
id: TASK-24
title: 'CI: check backlog/ parses and task labels stay in config.yml'
status: Done
assignee: []
created_date: '2026-11-19T21:34:00Z'
updated_date: '2026-12-24T04:20:43Z'
labels:
  - release
dependencies: []
priority: medium
ordinal: 90
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Source: PR #152 review, finding 2 (low).

CI never installs deps or runs the backlog CLI, so a hand edit could add an undeclared label or a malformed task unnoticed. Fix shape: a CI step `npm ci && npm run backlog -- task list --plain`, or a node test checking each task's labels against config.yml.

Deferred; trigger: the next CI workflow touch, or a malformed task seen.
<!-- SECTION:DESCRIPTION:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
PR #153 review: `backlog task list` may list a task with an undeclared label without failing, so option 1 may only catch parse errors. Check the CLI on an undeclared label first, or take option 2 (the node test), which covers both.

12-23: done as tools/backlog-check.js, its own CI step. The CLI lists undeclared labels without a word: 'task list --plain' was clean while 67 uses of 22 labels weren't in config.yml, so the CLI step was ruled out. It isn't a test in npm test on purpose: a test that reads backlog/ would make every task-file change need a suite run. Checked: frontmatter, id against file name, duplicate ids, title, status, labels. The 22 labels are now declared; near-duplicates (tests/testing, claude-sessions/sessions) are left as they are on finished tasks.
<!-- SECTION:NOTES:END -->
