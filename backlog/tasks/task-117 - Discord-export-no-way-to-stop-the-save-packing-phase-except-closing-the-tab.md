---
id: TASK-117
title: 'Discord export: no way to stop the save/packing phase except closing the tab'
status: Done
assignee: []
created_date: '2026-12-15T14:44:44Z'
updated_date: '2026-12-17T21:45:35Z'
labels:
  - ux
dependencies: []
priority: medium
ordinal: 132000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Lila's own run (12-14 night): once the save/export was packing attachments, nothing on the page stopped it; closing the tab was the only way. The climb has a Stop (autoBtn, collector.js ~1004); this is about the later save/pack/download phase. Not yet re-checked in a live tab which phase she was in. Fix shape: a Stop/Cancel during packing that ends cleanly (partial zip or nothing, said plainly). Related: TASK-59 (run state on buttons, Close asks first), TASK-66 (Close during Save still downloads).
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 A visible Stop works during the save/packing phase and says what was kept
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Shipped: PR #363 (Stop button, review rounds 1-3), merged to main (rebase of cfd6956).
<!-- SECTION:NOTES:END -->
