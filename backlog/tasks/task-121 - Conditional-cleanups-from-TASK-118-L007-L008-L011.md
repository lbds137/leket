---
id: TASK-121
title: Conditional cleanups from TASK-118 (L007/L008/L011)
status: Deferred
assignee: []
created_date: '2026-12-18T19:49:00Z'
updated_date: '2026-12-24T04:20:42Z'
labels: []
dependencies: []
priority: low
ordinal: 136000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Three TASK-118 lines whose work is correctly not done yet: each waits on a condition that does not exist today, and doing it now would be premature. Moved here 12-18 when the TASK-118 sweep closed (per Lila, via Deck: the deferred leftovers batch up at a later sitting).

- L007 release tests: share the scratch helper once a third test file needs it. Trigger: a third release-test file appears.
- L008 media: normalize string counts only if a caller ever sends one. Trigger: a caller that sends a string count appears.
- L011 playbooks: narrow fromBookHost once the live download hosts are confirmed. Trigger: next Leket sitting with Lila (needs a live session to confirm the hosts).
<!-- SECTION:DESCRIPTION:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
12-18 (Leket, parked-session trigger check): L007 verified still waiting — exactly two release-test files (test/release.test.js:17, test/release-plan.test.js:13) share the scratch(t) helper; cloud-setup.test.js:518 has its own scratch(name) that plants stale fixture files in an existing dir (a different job), so the third-file trigger is not met. L008's trigger is NOT checkable as recorded: the original target (module + function) was lost when the 12-17 sweep reworded the lows into one-liners; searched the bundling commit 78c7367, memory-repo history incl. the pre-sweep roles/leket.md, session-log (L008, 10 hits, all summaries) and the mined corpus — only the terse form survives. Recover the original from the Deck sweep transcript (12-17, Projects-deck, via session-log) or the originating PR review at the next sitting; until re-grounded, treat L008's trigger as unknown, not met. L011 unchanged: next sitting with Lila.

12-18 (Leket, run-1 manifest on disk): hosts named anywhere in the live errors are books.google.com only - the acsmUrl host on every no-ACSM error, plus the books.google.com/books/download/ pages on the 10 Export navs. No googleusercontent host appears in the manifest and successful downloads record no host field, so the content-download and redirect host set (the BOOK_HOSTS googleusercontent entries, urls.js:160-172) remains unconfirmed by run 1. L011 stays live-gated, but run 1 does confirm books.google.com belongs in the match set.

12-23 (from that session's handoff): L011: only books.google.com was seen in the ACSM answers of the live rerun.
<!-- SECTION:NOTES:END -->
