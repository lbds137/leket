---
id: TASK-66
title: 'Discord panel: a Close confirmed during a Save still downloads the JSON'
status: Done
assignee: []
created_date: '2026-11-30T13:06:00Z'
updated_date: '2026-11-30T13:10:46Z'
labels:
  - discord
dependencies: []
priority: medium
ordinal: 81000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Close and discard N messages?, pressed while Save waits on an export tab that never answers (5 s), removed the panel but Save then downloaded the JSON anyway: the discard was not honoured (fixture run: downloaded true on main). Messenger already guards this with its closed flag. Found while folding the #253 carried low.
<!-- SECTION:DESCRIPTION:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Fixed in 0.20.2 (panel-lows PR): a confirmed Close sets closed; saveNow returns after the blocked-bars wait and after handOver when closed, so no download follows a discard. A handoff the export tab already answered can't be recalled (that tab is opening). Test: collector.test.js CLOSE=midsave (BRIDGE=1 BRIDGE_ACK=0), red on main (downloaded true).
<!-- SECTION:NOTES:END -->
