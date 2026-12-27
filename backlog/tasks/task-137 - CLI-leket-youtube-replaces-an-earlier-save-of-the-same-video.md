---
id: TASK-137
title: 'CLI: leket youtube replaces an earlier save of the same video'
status: To Do
assignee: []
created_date: '2026-12-27T19:27:52Z'
labels:
  - cli
  - data
  - bug
dependencies: []
references:
  - bin/leket.js
  - docs/command-line.md
priority: low
type: bug
ordinal: 152000
workflow_history:
  - at: '2026-12-27T19:27:53Z'
    status: To Do
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Found while fixing review finding F2. The extension's YouTube save now puts the UTC time of the save in the file name, so a second save of a video lands beside the first. The command line still writes `<title>-<video id>-transcript-comments.json` and `.md`, and a second run replaces the first (docs/command-line.md says so).

The later run can be the poorer one: comments deleted since, a run that stopped partway. The earlier file may then be the only copy of what is gone.

Open question for the owner: whether scripts rely on the fixed name, as they do for the Reddit save (TASK-15 kept Reddit's post-id names for that reason). If they do, the fixed name stays and this card is ruled out with that reason.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 The owner has said whether the fixed file name is relied on
- [ ] #2 Either a second run keeps the first run's files, or the card records why it does not
<!-- AC:END -->
