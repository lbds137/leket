---
id: TASK-108
title: >-
  Play Books: enforce wall-clock ACSM pause fallback, accept Export-button
  ACSMs, and record version/settings in manifest
status: Done
assignee: []
created_date: '2026-12-14T03:52:30Z'
updated_date: '2026-12-14T04:16:25Z'
labels:
  - playbooks
dependencies: []
priority: high
ordinal: 123000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Live v0.21.5 run (Deck 2026-12-13 22:43-22:50) showed two bugs and one observability gap: (1) ACSM pacing collapsed to ~0.95s/book (faster than 1.5s PAUSE_MS) because page.js pause() swallowed inject(pauseInTab) rejections/early returns with .catch(() => {}) without wall-clock fallback; (2) a purchase whose direct ACSM URLs 404ed returned a valid 953-byte application/vnd.adobe.adept+xml from Play Books' Export button, which armUploadWatch named .download and saveViaExport discarded as 'neither a PDF nor an EPUB'; (3) playbooks-manifest.json should record extension version and effective settings (kinds, limit, redownloadExpired, acsmPauseMs, pauseFallbacks). Fix in v0.21.6 with a real uncapped smoke probe asserting wall-clock gap between consecutive ACSMs and Stop interrupting a long pause, plus folding #356 r1 lows.
<!-- SECTION:DESCRIPTION:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Implemented in 0.21.6: (1) made pauseInTab async returning { waited, capped } and updated page.js pause() to enforce a wall-clock deadline with local setTimeout fallback whenever injection fails or returns early (tracking pauseFallbacks); (2) updated armUploadWatch to suggest .acsm when Export fallback serves an ACSM and updated saveViaExport/saveAcsm to accept Export-button ACSMs as acsm-epub/acsm-pdf with ACSM pacing; (3) added extension version and effective run settings (kinds, limit, redownloadExpired, acsmPauseMs, pauseFallbacks) to playbooks-manifest.json; (4) folded all 5 #356 r1 lows (cross-kind ACSM pacing gap, Stop-cuts-pause smoke check, softened pacing/rate wording in page.html/README, aligned validation warning quote); (5) added real uncapped wall-clock ACSM pacing probe (2 s gap) and Stop-during-60s-pause probe to test/smoke/smoke.mjs.

Round-2 review fixes (PR #357): armUploadWatch checks bookFormatOf before explicit ACSM MIME/.acsm so small octet-stream PDFs/EPUBs keep their real extension; saveViaExport accepts only explicit ACSM MIME/.acsm so small untyped error bodies still fall through to sizeKnownBook; Export-button ACSM PDF detection checks item.finalUrl/url instead of the already-renamed filename; Export-button ACSMs omit expiresAt (browser download bytes are unavailable to the extension) and fall back to at + ACSM_FALLBACK_TTL_MS (15 min); manifest records last_run_settings in snake_case (kinds, limit, redownload_expired, acsm_pause_ms, pause_fallbacks); extracted and unit-tested pauseWithFallback.

Round-3 review fixes (PR #357): shared isExplicitAcsm(item, { requireSize }) in urls.js across armUploadWatch and saveViaExport, forwarded acceptAcsm from saveViaExport so uploads never get .acsm and HTML-under-.acsm never gets .acsm; added filename-only .acsm generic-MIME unit tests; removed duplicate lastRunSettings literal in page.js and publish lastRunSettings only after run completion; documented Export-button ACSM 15-min fallback TTL + direct-URL 404 retry on expired-ACSM reruns in README.md; added real-Chrome smoke probes for Export-button ACSM (spE) and rejected pauseInTab local wall-clock fallback (pause_fallbacks >= 1).
<!-- SECTION:NOTES:END -->
