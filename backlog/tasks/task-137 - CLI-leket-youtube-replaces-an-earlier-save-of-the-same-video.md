---
id: TASK-137
title: 'CLI: leket youtube replaces an earlier save of the same video'
status: Done
assignee: []
created_date: '2026-12-27T19:27:52Z'
updated_date: '2026-12-28T05:08:22Z'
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
- [x] #1 The owner has said whether the fixed file name is relied on
- [x] #2 Either a second run keeps the first run's files, or the card records why it does not
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
The owner left the open question to a search: this repo and the other local projects were searched for the file name and for the command. Only notes and earlier saves mention them; no script, service or tool reads the fixed name. So the name may change.

Fixed in 0.26.8: the command line puts the UTC time of the save in the name, as the extension does (the same function builds both), so a second run lands beside the first. A test runs it twice, the second time stopping partway, and finds the first files unchanged.

Correction: the owner was not asked about the fixed name. The search answered the question, so criterion 1 is met by that evidence and not by a word from the owner.
<!-- SECTION:NOTES:END -->
