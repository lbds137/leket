---
id: TASK-96
title: Archive action for claude.ai sessions, with a finished-cloud-runs preset
status: Done
assignee:
  - leket
created_date: '2026-12-02T20:31:55Z'
updated_date: '2026-12-02T21:05:49Z'
labels:
  - claude-sessions
dependencies: []
priority: medium
ordinal: 111000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Ask from Deck (peer-send 2026-12-02 15:25, on behalf of Lila 12-02: cloud-test sessions flood her Remote Control list). Add Archive beside Rename/Delete on the claude-sessions page: POST /v1/code/sessions/session_<id>/archive (anthropic-version 2023-06-01); list ids are cse_<id>, the path takes session_<same>; 200 on success; reversible (status archived in the list). Guard as Delete: prefix/regex dry run, stored criteria + exact ids, typed confirm count, re-list match at write time. One-click preset: finished cloud runs - title carries the middle-dot " cloud test" form or the old LABEL-SHA10-YYYYMMDDTHHMMSSZ form (grounded: cloud-test names runs <label>-<10 hex>-<YYYYMMDDTHHMMSSZ>, label charset [A-Za-z0-9._-], deck-platform bin/cloud-test lines 20-21/45/65), status_bucket=completed, worker_status!=running. Deck backfilled by hand today (41 archived, 43 renamed); this replaces a host-side archive that needed a spoofed User-Agent for Cloudflare - not shippable. Privacy: built and tested on z.ai against fixtures only; her live session list never enters session context. Endpoint shape evidence: Deck observed it live today (list statuses incl. archived, status field reads archived); the GET-by-id status location is NOT verified, so the first-archive proof re-lists instead of GETting.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Archive beside Rename/Delete: POST session_<id>/archive from the claude.ai tab; 200 = archived; the session still lists with status archived
- [x] #2 Dry run guard as Delete: prefix and/or regex, empty selector refused, stored criteria + exact ids + typed count, re-list match before anything sends
- [x] #3 Already-archived sessions are skipped and counted, never POSTed
- [x] #4 Preset fills the form for finished cloud runs (both title forms, completed only, not running) and lists them in one click
- [x] #5 First archive is proven by a fresh listing (status archived) before the rest run; TASK-77 outcome taxonomy; a tab that leaves claude.ai stops the run
- [x] #6 Unit tests pin guards and outcomes; smoke sessions-writes covers the launch path and was reddened once against the defect it guards
- [x] #7 Green cloud suite (unit + smoke) + cloud-test record on the exact tree before push
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Implemented on worktree-agent-task96-archive; PR #308. AC walk: #1-#5 shipped (archive.js + page.js wiring; unit 27 tests, smoke sessions-writes); #6 reddened twice, once per tier (unit-tier red: leket-17ea248b27-20261202T204430Z wrong-URL POST defect; smoke-tier red: leket-6773cac63c-20261202T204744Z preset-checkbox defect, unit clean); #7 green + recorded on exact tree 85aa407 (leket-85aa4079f0-20261202T210018Z, green-trees.tsv d5e5fa7e63). Two green attempts red-diffed the smoke honestly: the formatter said 'match matching' where the scenario expects 'whose title matches' (review-round fix), then my own review strings landed stale in the smoke's exact pins (swept 85aa407). Cross-family council review (OpenAI gpt-6.2-astra-pro) on the pre-fix tree: 5 of 6 findings folded (note wording, anchored pair form + {1,40} label, not-taken proof honesty, archiveDoneLine unreachable clause dropped + single-archive phrasing, registry blurb precision, two-hit stop tests); 6th carried (progress label counts processed not archived — house pattern spans rename+delete too, filed in carried lows). Also folds #291's uncertain-simplification low (producer sites verified: rename.js:159/206, delete.js:102, archive.js:176) and repairs #305's missed manifest bump (both files 0.20.39).
<!-- SECTION:NOTES:END -->
