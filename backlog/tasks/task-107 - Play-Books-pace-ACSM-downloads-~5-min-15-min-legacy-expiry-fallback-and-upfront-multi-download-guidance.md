---
id: TASK-107
title: >-
  Play Books: pace ACSM downloads (~5/min), 15-min legacy expiry fallback, and
  upfront multi-download guidance
status: Done
assignee: []
created_date: '2026-12-14T03:19:37Z'
updated_date: '2026-12-14T03:32:45Z'
labels:
  - playbooks
dependencies: []
priority: high
ordinal: 122000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Measured on Lila's v0.21.2 rerun (Deck 2026-12-13): Google Play Books ACSM fulfillment tokens expire 15 min after download (mtime 21:56:58 -> <expiration> 22:11:58), not ~1h. Leket downloads ~16/min while serial Calibre+DeACSM fulfillment runs at ~5.2/min, expiring ~2/3 of tokens before import. Also, DRM-free Export fallback succeeded on book #1 and then stalled as unsure on book #2 (44 subsequent plain books skipped) because Chrome's 'download multiple files' prompt wasn't allowed upfront. Fix in v0.21.5: (1) add a pace setting for ACSM downloads (default ~12s / ~5/min between ACSM books; plain EPUB/PDF exports and uploads stay at normal PAUSE_MS unpaced); (2) change ACSM_FALLBACK_TTL_MS from 1h to 15m so v0.21.2 entries lacking expiresAt are detected as expired after 15 min; (3) explain Chrome's 'download multiple files' prompt prominently upfront (pre-run callout/check on page.html + clear wording) so the user allows it before Export-button fallbacks run. Fold #355 r1 lows (4 items in roles/leket-carried-lows.md).
<!-- SECTION:DESCRIPTION:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Implemented in 0.21.5: added ACSM pacing setting (DEFAULT_ACSM_PAUSE_MS = 12s, configurable 0-300s via #acsm-pace on page.html; plain EPUB/PDF exports, uploads, and failures stay on PAUSE_MS; Stop interrupts an active pause and limit/stop skip trailing pauses); lowered ACSM_FALLBACK_TTL_MS from 1h to 15m to match measured Play Books token expiry; added prominent upfront #multi-download-callout on page.html and README guidance for Chrome Site settings -> Automatic downloads -> Allow; folded all 4 #355 r1 lows (noExportInARow tracks Export-button attempts via triedExport and rewords note to Export-button books; documented and pinned failed expired-ACSM re-download overwriting prior record; added expired-ACSM-to-plain fallback test; added compact +0200 timezone test in parseAcsmExpiration); pinned with unit and smoke checks.
<!-- SECTION:NOTES:END -->
