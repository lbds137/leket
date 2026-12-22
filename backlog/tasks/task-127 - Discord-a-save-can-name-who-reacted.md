---
id: TASK-127
title: 'Discord: a save can name who reacted'
status: To Do
assignee: []
created_date: '2026-12-22T17:58:21Z'
updated_date: '2026-12-22T18:05:26Z'
labels:
  - discord
dependencies: []
priority: high
ordinal: 142000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Lila, 2026-12-22, asked by question after 0.22.0: yes, fetch the names, knowing it means extra requests to Discord as her, slower on a big export, with a possible risk of rate limiting. Promised in that question: design it with her first. The collector makes no requests of its own today; this would be the first. In a one-to-one DM the count and 'me' already say who.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 The design (how names are fetched, pace, what happens on a rate limit, on or off by default) is agreed with Lila before it is built
- [ ] #2 A save names who reacted, and says where names could not be fetched
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Lila, 2026-12-22 13:04 EST, relayed by the Chats session: reactions aren't that common so the extra calls aren't a big deal. Chats' own notes, not hers: pace the calls and stop on a rate limit or an error; she has not said whether the export waits for this. The design still goes to her before building.
<!-- SECTION:NOTES:END -->
