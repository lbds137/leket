---
id: TASK-102
title: >-
  Play Books: a purchase whose ACSM endpoint answers with a real EPUB/PDF
  (DRM-free) is discarded as a failure
status: Done
assignee: []
created_date: '2026-12-14T01:37:03Z'
updated_date: '2026-12-18T21:52:23Z'
labels:
  - playbooks
dependencies: []
priority: medium
ordinal: 117000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
saveAcsm only counts an ACSM as success. If Play Books' acs4_fulfillment_token endpoint hands a publisher-DRM-free book back as application/epub+zip or application/pdf (unverified), the run deletes that real file and counts it toward the five-failure stop. Trigger: the first real run on Lila's library (from PR #350 review round 2, finding 3) - check the manifest's failed purchases for 'no ACSM (application/epub+zip|application/pdf' errors; if any, keep such a file under its bookFormatOf extension and record it as downloaded.
<!-- SECTION:DESCRIPTION:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
PR #350 review 3 (PASS) suggests a stopgap until this is settled: check bookFormatOf(item) before discard in saveAcsm and keep such a file (recorded failed, like the untyped-upload case). Also check on the same first real run (finding 8): CONTENT_HOST is the exact host books.googleusercontent.com; if real uploads come from a sharded host, every upload ends unsure after 30 s (fails safe) - look at describeDownload's host in the manifest errors.

Update 2026-12-13 (Deck verified on mzwtDwAAQBAJ): settled the DRM-free purchase question — yes, some purchases are DRM-free plain EPUBs. Their ACSM URL returns 404 text/html for both epub and pdf (not a 200 EPUB/PDF), while the card menu Export dialog offers EPUB and PDF and downloads a plain EPUB (no adept encryption, only Adobe font obfuscation). UI click fallback fix is tracked in TASK-105. Still open here: confirm CONTENT_HOST (books.googleusercontent.com) on real uploads (and plain-EPUB purchase exports).

Deferred 12-18 per Lila's standing order (via Deck): blocked on her live v0.21.8 Play Books re-run — the run's manifest failed-purchases feed the ACSM DRM-free check. Trigger: the re-run is reported (item kept on the role file's Needs Lila list so Deck can chase it).

12-18 (Leket, from the run-1 manifest on disk - ~/Downloads/Play Books/playbooks-manifest.json, v0.21.8, exported 12-14 17:15Z, 815 books: 721 downloaded / 94 failed): the trigger check has run. Zero instances of real-content-in-the-ACSM-slot across all 94 failed records - every no-ACSM error is HTTP 404 text/html from books.google.com. Finding 8 answered too: no unsure-upload errors at all (131 uploads downloaded clean; the 5 upload failures are Export navigations), so no sharded-host evidence. saveAcsm still discards a non-ACSM body (run.js:113-116, only isAcsm counts) in 0.21.9. The recorded trigger condition (if any such errors) is measured UNMET on run 1; disposition (ship the keep-file stopgap anyway / mark obsolete / keep waiting) asked via the formal channel 12-18.

12-18 16:02 EST, Lila answered the disposition ask (via Deck relay): ship the stopgap - saveAcsm keeps a real EPUB/PDF body instead of deleting it, recorded like the untyped-upload case, with a unit test. Task moves to in-progress; PR also folds the three #367 r1 carried lows (same area).

claude-review r1 on PR #384 (2026-12-18): record-shape divergence recorded. Lila approved the stopgap as worded ('keep the file, record failed like the untyped-upload case'); the pre-fix code path never saved anything (classifyAcsmResponse returns checked before any save), so there was no file to keep — the fix as shipped saves the body AS the book (status downloaded, kind plain, source purchase/family, format epub/pdf, like an Export-fallback plain save) and only falls back to Export when the direct save itself fails. Substance of her answer (don't drop the book) is kept; the record shape is the divergence. Review findings applied: 1 smoke scenario (spP, red-first proof on the cloud VM), 2/3/4/5/7 code+test fixes (drop-comment truth for the plain caller, title/id folded into plainFmt so an unnamed request can't write a book body under .acsm, plainSave cause field threaded into both no-ACSM error sites, dead triedAcsm removed, abort/timeout/unnamed/cause unit tests), 8 = this note (+ Done at merge), 6 declined for this PR (magic-byte sniff; Export path shares the trust model) — filed as its own backlog task.

Merged: PR #384 (adcf08ad), claude-review r2 VERDICT PASS on 6950b063, 2026-12-18. R2 lows dispositioned: TASK-122 gains the host-allowlist suggestion; the err.timedOut test gap is carried low (roles/leket-carried-lows.md); the stale-PR-body finding was fixed by the pre-merge body rewrite (gh pr edit). Divergence record above stands; re-flagged to Lila at merge.
<!-- SECTION:NOTES:END -->
