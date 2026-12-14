---
id: TASK-101
title: >-
  Play Books module: bulk Export of the library (ACSM/PDF/EPUB) with a resumable
  manifest
status: Done
assignee: []
created_date: '2026-12-14T00:29:18Z'
updated_date: '2026-12-14T02:04:52Z'
labels:
  - playbooks
  - module
dependencies: []
priority: high
ordinal: 116000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Deck brief 2026-12-13 (Lila: put the scripted export into Leket). On play.google.com/books, drive Play Books' own Export per book (purchases: ACSM for EPUB preferred else PDF; uploads: PDF/EPUB), one download per book, throttled, resumable (skip ids already done), manifest JSON with title, author, kind (purchase/upload/family), format, status. No DRM handling. UI is localized (Hebrew on Lila's account): no text selectors. Blocked on signed-in DOM capture from Deck (agent profile signed out).
<!-- SECTION:DESCRIPTION:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Round 1 review (PR #350: claude[bot] BLOCK + Gemini cross-family BLOCK; advisor second opinion on the async items). Fix plan, one push (automerge repo), plain commits:
DONE: urls.js — isAcsm positive-only (adept+xml, or xml/generic/untyped with known size <=64KB), describeDownload (mime/size/host, never query), bookFormatOf for uploads, saveName sanitises id; tests 9/9. Deck probe 12-13: real ACSM = 200 application/vnd.adobe.adept+xml ~950 B starting <?xml; bogus id 404 text/html; chrome.downloads mime unread.
TODO run.js: no fallthrough to PDF on timeout/interrupt/refusal (only non-ACSM answer falls through); failed text uses describeDownload; upload whose press may have happened without a claimed download (inject threw OR no download in 30s) ENDS the run (ended upload-unsure); untried books first, retries last, retry failures don't count to the 5-streak; drop no-export/final/pickFormat (manifest+tests); collect listing notes + listed counts per kind into the summary ('Listed N purchases'); no pause after a kind's last book.
TODO page.js: disarm watcher in try/catch around inject + before re-arm; watcher renames only when bookFormatOf(item) known; downloadUrl cancels+erases a timed-out download; discard guards null; openFilter removes listener if tabs.update throws and matches tab.url; invalid limit refused (validity.badInput / <1); saveManifest returns ok and the end line says so honestly.
TODO driver.js: precheck no visible menu/dialog before trigger (Escape once, else fail); no-PDF/EPUB path presses Escape only (no button click); escape dispatched to activeElement||body; show-all waits for growth to START (full growMs), then quiet.
TODO tests: driver test /m flag (it was a no-op); run tests for throw->stop, no-download->stop, timeout no-fallthrough, retry order/streak.
TODO smoke: decoy mat-button trap before Cancel in su3; Escape listener on body; traps via sendBeacon; spC error text + its ACSM URLs requested; page opened inactive; Hebrew upload su4 (ייצוא / ייצוא כקובץ PDF).
Then: cloud-test + record on the exact tree; red-proof E (click first mat-button) on the final tree; post both red results on PR; one push. Carried lows: CLAUDE.md hand module list; show-all-already-on test.

PR #350 round 2 (11233d2+): run.js/page.js/driver.js/tests/smoke above are DONE (round 1 pushed 45f8526, cloud green pb6). Superseded: an unsure upload no longer ENDS the run; it stops the uploads only and the run goes on to family-shared books (their downloads are tracked by id; the upload watch is disarmed on timeout). Untyped non-empty uploads stay in the downloads (failure says so). show-all-stuck note surfaced; per-kind counts pluralised; manifest title sort fixed to the en locale. Open: DRM-free purchase answer (see the follow-up task); first real run on her library.

Merged: PR #350 as f4f3d7764 (review 3 PASS). Stays In Progress until Lila's first real run (stop after 3). Follow-ups: TASK-102 (DRM-free purchase + upload host check, both on that run), TASK-103 (save-name byte cap, medium), TASK-104 (review-3 lows).

Closed after Lila's first real run (2026-12-13, stop after 3): 3 purchase ACSMs downloaded, manifest 3 saved / 0 failed, all 3 fulfilled clean in Calibre. Follow-ups live in TASK-102, TASK-103, TASK-104, and TASK-105.
<!-- SECTION:NOTES:END -->
