---
id: TASK-124
title: 'Discord: a poll''s result message shows Discord''s raw field names'
status: To Do
assignee: []
created_date: '2026-12-22T17:55:36Z'
labels:
  - discord
dependencies: []
priority: low
ordinal: 139000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
When a poll closes, Discord posts a message (type 46) whose embed carries fields named poll_question_text, victor_answer_votes and the like. The saved page and JSON show those names as they are. Seen in Discord's public client code on 2026-12-22 while doing TASK-123; not seen in a live save. Show them in words, or leave the embed to the poll itself.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 A poll-result message reads in words in index.html and in leket convert discord
<!-- AC:END -->
