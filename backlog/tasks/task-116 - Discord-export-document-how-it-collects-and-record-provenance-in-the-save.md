---
id: TASK-116
title: 'Discord export: document how it collects, and record provenance in the save'
status: In Progress
assignee: []
created_date: '2026-12-15T14:44:44Z'
updated_date: '2026-12-17T21:45:36Z'
labels:
  - docs
  - feature
dependencies: []
priority: medium
ordinal: 131000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
User feedback (12-15): a user needs to know exactly how the collector gets data (raw message content from Discord's own data vs screenshots/rendered DOM), because they may need to defend the export's reliability. Asks: (1) a short 'how it collects' note on the panel/README; (2) provenance metadata in the saved JSON/zip: Leket version, collection method per message (API/JSON vs from_dom), collection timestamp, channel/guild ids, date bounds used, and any gaps detected. Verify against the code which methods actually exist (see TASK-10 for from_dom rows) before writing the note.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 README or panel explains the collection method(s) accurately, checked against the code
- [ ] #2 The save carries a provenance block (version, method, collected-at, bounds, gaps)
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Branch task-116-provenance (bf5f295): leket_version from the bridge mark, README how-it-collects; folds #364 r3 lows 2-3. Cloud suite running.
<!-- SECTION:NOTES:END -->
