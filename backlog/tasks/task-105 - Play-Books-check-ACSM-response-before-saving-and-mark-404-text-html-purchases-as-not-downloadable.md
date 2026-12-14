---
id: TASK-105
title: >-
  Play Books: check ACSM response before saving and mark 404/text/html purchases
  as not downloadable
status: To Do
assignee: []
created_date: '2026-12-14T02:04:49Z'
labels:
  - playbooks
dependencies: []
priority: medium
ordinal: 120000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Observed during Lila's full Play Books run (2026-12-13): some purchases fail with Chrome 'file wasn't available on site' and a .html save name. Deck probed two (mzwtDwAAQBAJ, iZ5RAAAAQBAJ): the ACSM URL returns 404 text/html for both format=epub and format=pdf, while a working book returns 200 application/vnd.adobe.adept+xml. Likely publisher-disabled download (unverified). Fix: check the response before calling chrome.downloads.download; on 404 or text/html (for both epub and pdf) mark the book 'not downloadable' in the manifest (skip on resume, do not count toward MAX_FAILS_IN_A_ROW) and skip the download. Code notes: manifest.json host_permissions currently lacks https://books.google.com/* (needed for credentialed fetch from the extension page, which adds a host-permission prompt); saveAcsm currently breaks on interrupted downloads without trying pdf; manifest.js STATUSES/FINAL/counts/summary will need the new status.
<!-- SECTION:DESCRIPTION:END -->
