---
id: TASK-106
title: >-
  Play Books: record ACSM <expiration> and add opt-in re-download of expired
  ACSMs
status: To Do
assignee: []
created_date: '2026-12-14T02:45:43Z'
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
