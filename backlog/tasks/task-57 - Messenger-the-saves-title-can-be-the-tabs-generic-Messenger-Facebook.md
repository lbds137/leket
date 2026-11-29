---
id: TASK-57
title: 'Messenger: the save''s title can be the tab''s generic ''Messenger | Facebook'''
status: To Do
assignee: []
created_date: '2026-11-29T19:22:36Z'
labels:
  - messenger
dependencies: []
priority: medium
ordinal: 72000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
11-29 e2ee re-save (0.19.0): the JSON title, the zip name and the .md file names say Messenger_Facebook; the earlier save of the same thread took the contact's name. The collector reads document.title once when the panel opens (src/modules/messenger/collector.js:83, launchTitle) and Facebook sometimes shows its generic title there (the page's state, not a code change). Fix shape: when the launch title is the generic one, take the thread header's name, or re-read document.title at Save; cover the generic title in a unit test. The gap: cleanTitle (collector.js:65-70) cuts only " | Messenger", so the exact string "Messenger | Facebook" goes in the test.
<!-- SECTION:DESCRIPTION:END -->
