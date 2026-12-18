---
id: TASK-122
title: Magic-byte sniff before trusting a MIME-labelled book body
status: Deferred
assignee: []
created_date: '2026-12-18T21:33:46Z'
updated_date: '2026-12-18T22:59:22Z'
labels:
  - playbooks
dependencies: []
priority: low
ordinal: 137000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
claude-review r1 finding 6 on PR #384 (declined there, filed here): bookFormatOf trusts Content-Type alone, and downloadAcsm's plain save (TASK-102) writes a 200 application/epub+zip or application/pdf body into Play Books/ with no magic-byte check (%PDF- / PK\x03\x04) and no host check beyond the fetch's own redirect chain. The Export path (armUploadWatch) has the same trust model, so this is hardening for both, not a TASK-102 regression. A cheap sniff of the first bytes before saving — or before recording the save — would catch a mislabelled body landing under a book's name. Do it for BOTH paths together or neither: folding it into the ACSM slot only creates an asymmetry where the same Google body is trusted on one path and sniffed on the other.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 A 200 body mislabelled as epub/pdf (e.g. text/html bytes) is not saved into Play Books/ by either path
- [ ] #2 A real EPUB (PK) and PDF (%PDF-) body still saves through both paths
- [ ] #3 The check is unit-tested and, if it changes a download flow, smoke-proven red-first
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
claude-review r2 on PR #384 (merged): when the sniff lands, add the final-host allowlist (books.google.com / googleusercontent) beside the magic-byte check, so the direct ACSM-slot plain save and the Export-path plain save share one trust gate instead of two.

Deferred 12-18 per Lila. Trigger: the next PR that changes a Play Books download path (TASK-113's PR is the likely one); land it there for both paths together.
<!-- SECTION:NOTES:END -->
