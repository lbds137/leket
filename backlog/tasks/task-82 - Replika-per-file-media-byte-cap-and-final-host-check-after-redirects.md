---
id: TASK-82
title: 'Replika: per-file media byte cap and final-host check after redirects'
status: Done
assignee: []
created_date: '2026-11-30T21:27:00Z'
updated_date: '2026-11-30T21:40:00Z'
labels: []
dependencies: []
priority: low
ordinal: 97000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Split from TASK-38 item (1), 2026-11-30. A per-file media byte cap, and a check that a fetch's final URL (after redirects) is still an allowed host. Hardening with no trigger; Lila 11-30: Replika is low priority relative to the rest, so it sits last in the queue.
<!-- SECTION:DESCRIPTION:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
2026-11-30: obsolete on filing, checked against the code: 4518c9b (replika 0.6.3) caps every picture and voice clip at MAX_MEDIA_BYTES (50 MB, own reason), and pictures fetch with redirect 'error' so the host check holds for the URL read (src/modules/replika/save.js:238-242); voice clips follow redirects by design (their host is unknown). Filed from TASK-38's stale description without that check.
<!-- SECTION:NOTES:END -->
