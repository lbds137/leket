---
id: TASK-57
title: 'Messenger: the save''s title can be the tab''s generic ''Messenger | Facebook'''
status: Done
assignee: []
created_date: '2026-11-29T19:22:36Z'
updated_date: '2026-11-29T22:08:56Z'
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

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 A generic launch title (Messenger | Facebook, with or without an unread count) never becomes the save's title
- [x] #2 Next, the tab title is read again, only while the tab is on the panel's thread (so a group with one writer so far keeps its name)
- [x] #3 Otherwise a 1:1 takes the one other sender's name from collected rows
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Fixed in 0.19.3: threadTitle() in src/modules/messenger/collector.js; test 14b (red on 0.19.2: actual 'Messenger | Facebook'). The movedAway() guard on the re-read is defensive: every current caller (renderCounts, Save) already returns when moved, so no test can redden it; it keeps a future caller from taking another thread's tab title (#239 low).

Council review (gpt-6.2): the re-read tab title now goes before the sender guess; sender names are trimmed; nameOf no longer re-cleans a resolved title. Known limit, accepted: a conversation really named 'Facebook' or 'Messenger' is read as generic.
<!-- SECTION:NOTES:END -->
