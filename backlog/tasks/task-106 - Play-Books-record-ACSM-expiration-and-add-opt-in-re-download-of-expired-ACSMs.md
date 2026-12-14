---
id: TASK-106
title: >-
  Play Books: record ACSM <expiration> and add opt-in re-download of expired
  ACSMs
status: Done
assignee: []
created_date: '2026-12-14T02:45:43Z'
updated_date: '2026-12-14T03:09:09Z'
labels:
  - playbooks
dependencies: []
priority: medium
ordinal: 121000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
ACSM fulfillment tokens expire ~1 hour after export (<expiration> in the XML). In a real run, 120 of 248 saved .acsm tokens expired before fulfillment, and Leket skipped them on rerun because chrome.storage.local['playbooks.books'] marks status:'downloaded' as final. Fix: parse <expiration> from the fetched ACSM Blob in downloadAcsm, store expiresAt on acsm-* entries and in playbooks-manifest.json, and add an opt-in UI control (e.g. 'Re-download expired ACSMs' checkbox, off by default so already-fulfilled books stay skipped on normal resumes; fall back to at + 1h for older entries lacking expiresAt).
<!-- SECTION:DESCRIPTION:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Implemented in 0.21.4: parseAcsmExpiration() extracts normalized UTC <expiration> from fetched ACSM blobs in downloadAcsm; expiresAt stored on acsm-* entries in storage and playbooks-manifest.json; isExpiredAcsm()/isDone() support opt-in redownloadExpired (falling back to at + 1h for legacy entries lacking expiresAt, never re-downloading plain/upload entries); added unchecked-by-default 'Re-download expired ACSMs' checkbox and expired-count startup status in page.html/page.js; pinned with unit and smoke tests. Folded #354 r1 lows 1-6.
<!-- SECTION:NOTES:END -->
