---
id: TASK-102
title: >-
  Play Books: a purchase whose ACSM endpoint answers with a real EPUB/PDF
  (DRM-free) is discarded as a failure
status: Deferred
assignee: []
created_date: '2026-12-14T01:37:03Z'
updated_date: '2026-12-18T16:55:07Z'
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
<!-- SECTION:NOTES:END -->
