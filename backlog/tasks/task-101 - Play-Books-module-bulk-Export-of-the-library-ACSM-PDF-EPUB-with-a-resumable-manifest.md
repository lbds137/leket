---
id: TASK-101
title: >-
  Play Books module: bulk Export of the library (ACSM/PDF/EPUB) with a resumable
  manifest
status: To Do
assignee: []
created_date: '2026-12-14T00:29:18Z'
updated_date: '2026-12-14T00:57:00Z'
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
<!-- SECTION:NOTES:END -->
