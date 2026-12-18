---
id: TASK-113
title: >-
  Play Books: detect free public-domain purchases instead of pressing Export
  into a verification page
status: Deferred
assignee: []
created_date: '2026-12-14T17:13:11Z'
updated_date: '2026-12-18T16:55:26Z'
labels:
  - playbooks
dependencies: []
priority: medium
ordinal: 128000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
In live v0.21.8 runs, free public-domain / no-DRM purchases return HTTP 404 from the .acsm endpoint (they carry no DRM) and then hit a Google verification page on every Export-button press, not just intermittently. Pressing Export on them costs a CAPTCHA per book and trips the verification cutoff for later Export-button books.

Investigate whether Play Books exposes a reliable signal (card DOM metadata, Export menu/dialog text, or volume metadata) to distinguish free public-domain / Google-Books-scanned purchases from paid DRM-free publisher EPUBs. Where detected, skip pressing Export and record them clearly in the manifest and summary (e.g. as public-domain / get elsewhere) instead of triggering a verification page. Also check whether the v0.21.8 verification page was caught by classifyNavigationUrl or slipped past it (withheld tab.url, non-/sorry host/path, or inline prompt).
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Determine and document how to distinguish free public-domain / no-DRM purchases from paid DRM-free publisher EPUBs without triggering a verification page
- [ ] #2 Detected public-domain books are not pushed through Export and are recorded in the manifest/summary with a clear get-elsewhere / public-domain disposition
- [ ] #3 Unit tests cover detection, skipping Export, manifest recording, and preserving Export fallback for paid DRM-free books
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Deferred 12-18 per Lila's standing order (via Deck): blocked on her live v0.21.8 Play Books re-run — the investigation needs the live 404/verification-page behavior on real purchases. Trigger: the re-run is reported (item kept on the role file's Needs Lila list so Deck can chase it).
<!-- SECTION:NOTES:END -->
