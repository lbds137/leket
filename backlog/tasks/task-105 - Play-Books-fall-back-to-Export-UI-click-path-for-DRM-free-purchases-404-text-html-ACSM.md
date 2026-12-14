---
id: TASK-105
title: >-
  Play Books: fall back to Export UI click path for DRM-free purchases
  (404/text/html ACSM)
status: Done
assignee: []
created_date: '2026-12-14T02:04:49Z'
updated_date: '2026-12-14T02:22:09Z'
labels:
  - playbooks
dependencies: []
priority: medium
ordinal: 120000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Observed during Lila's full Play Books run (2026-12-13): some purchases fail with Chrome 'file wasn't available on site' and a .html save name. Deck verified on mzwtDwAAQBAJ (and probed iZ5RAAAAQBAJ): these are DRM-free purchases, NOT download-disabled. The ACSM endpoint returns 404 text/html for both format=epub and format=pdf because there is no DRM; the card menu shows Export, the dialog offers EPUB and PDF, and the EPUB button saves a plain EPUB (no adept encryption, only Adobe font obfuscation). Fix: when the ACSM request returns 404 or text/html, fall back to the UI click path (Export -> EPUB, as for uploads) and record kind 'plain' in the manifest. Settles TASK-102's DRM-free purchase question (yes, some purchases are plain EPUBs). Code notes: manifest.json host_permissions currently lacks https://books.google.com/* (needed if pre-checking with credentialed fetch, else inspect Chrome's download failure / HTML response); check what host the plain EPUB downloads from against CONTENT_HOST (books.googleusercontent.com) in page.js armUploadWatch; manifest.js KINDS/FORMATS/counts/summary will need to accept the plain-purchase recording; saveAcsm currently breaks on interrupted download without trying pdf or UI fallback.
<!-- SECTION:DESCRIPTION:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Shipped in v0.21.2 (playbooks-drm-free-fallback): (1) page.js downloadUrl fetches ACSM via books.google.com host permission before chrome.downloads; on 404 or non-ACSM on books.google.com for both epub and pdf, run.js saveAcsm falls back to the Export UI click path (saveViaExport) and records kind 'plain' in manifest.js (ENTRY_KINDS); fromBookHost in urls.js matches books.googleusercontent.com, books.google.com, play.google.com, and sharded googleusercontent hosts across url/finalUrl; (2) 404/HTML answers set noCount so they never trip the 5-failures-in-a-row signed-out stop while HTTP 500/401/network errors still do. Pinned in playbooks-run/manifest/urls unit tests and smoke spD.
<!-- SECTION:NOTES:END -->
