---
id: TASK-103
title: 'Play Books: cap save names by UTF-8 bytes, not UTF-16 units'
status: To Do
assignee: []
created_date: '2026-12-14T01:45:26Z'
labels:
  - playbooks
dependencies: []
priority: medium
ordinal: 118000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
From PR #350 review 3 (PASS, finding 1). saveName in src/modules/playbooks/urls.js cuts the title at 120 UTF-16 code units: a Hebrew (2 bytes/char) or CJK (3 bytes/char) title near the cap plus ' (<id>).acsm' passes the 255-byte NAME_MAX on Linux/macOS, so unless Chrome shortens it that book fails on every run; .slice(0,120) can also split a surrogate pair. Fix: cap by UTF-8 bytes (~180) on a code-point boundary ([...t]); add a urls test with a long Hebrew title and an astral character. Likely to reach Lila's Hebrew library.
<!-- SECTION:DESCRIPTION:END -->
