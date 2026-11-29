---
id: TASK-49
title: 'Messenger: walk backoff assumes a missing text component means an event row'
status: To Do
assignee: []
created_date: '2026-11-29T07:11:00Z'
labels:
  - messenger
  - data
dependencies: []
priority: medium
ordinal: 64000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
From the #220 review (round 2, low; filed because it touches data). Since 0.18.5 a row whose descendant walk finds no same-id component with ranges backs off (skips 1, 3, 7, then 8 harvests). An empty or ciphertext component counts as loading and is walked every harvest. Live shape observed: 32/32 text rows had the component and one kind-128 event row lacked it. Not observed: what a text row looks like while it is still decrypting. If Messenger mounts the component a harvest late on the same mount, the skipped harvest can be the only one that could read it, and the text saves as could-not-be-read. Promote when the e2ee re-save shows text-part entries in text_not_read (verify_resave.py listed_unread > 0), or on a live probe of a decrypting row. Fix shapes: back off only rows whose kinds lack text, or only after 2+ misses.
<!-- SECTION:DESCRIPTION:END -->
