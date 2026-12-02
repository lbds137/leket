---
id: TASK-90
title: >-
  Messenger: readPhoto continues after Close or move; retry hint shows during
  Save or moved
status: To Do
assignee: []
created_date: '2026-12-02T02:41:00Z'
labels:
  - messenger
dependencies: []
priority: medium
ordinal: 105000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
From Gemini cross-family review of PRs #251, #267, #277, #278, verified on efee353. (1) readPhoto (src/modules/messenger/collector.js:523-569, called from :998-999) runs up to three sequential awaits (readMediaSource(fullSrc), decodedSize(full.blob), fallback preview() -> readMediaSource(src)) without checking closed || movedAway() between steps, leaking network/decode work and delaying checkMoved() and Save's inFlightHarvest wait after Close or thread navigation. (2) renderCounts (:216, user-visible) gates the retry hint only on totalStalledPhotos && !sweeping, showing 'Close and save again to retry them' while saving or after moving to another thread. (3) runSweep's finally (:1345) still calls syncButtons() after a confirmed Close.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 readPhoto checks closed || movedAway() after readMediaSource(fullSrc), after decodedSize(full.blob), and at the start of preview(), returning null so harvestImpl exits cleanly without extra fetches or decodes.
- [ ] #2 Gate the counts-line retry hint on totalStalledPhotos && !sweeping && !saving && !moved (refreshing counts when saving ends or moved trips), and guard runSweep's finally with if (!closed) renderCounts().
- [ ] #3 Add collector unit tests in test/messenger-collector.test.js for Close/move mid-readPhoto and retry-hint suppression while saving or moved.
<!-- AC:END -->
