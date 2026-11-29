---
id: TASK-54
title: >-
  README: say how a leket-main install moves to a release without losing its
  data
status: To Do
assignee: []
created_date: '2026-11-29T10:05:00Z'
labels:
  - docs
  - release
dependencies: []
ordinal: 69000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
From #229's review (finding 6). An unpacked extension's ID follows its folder path, so someone who installed from main.zip (a leket-main folder) and now unzips a release to a new leket folder gets a new extension, without its stored settings or history. README.md:19 says to put the new contents in place of the old folder's, but doesn't name the leket-main case. Add a sentence: copy the release's leket/ contents into the existing leket-main folder (or wherever the old install lives).
<!-- SECTION:DESCRIPTION:END -->
