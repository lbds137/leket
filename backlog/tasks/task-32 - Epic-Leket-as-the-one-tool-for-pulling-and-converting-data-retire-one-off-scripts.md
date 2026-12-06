---
id: TASK-32
title: >-
  Epic: Leket as the one tool for pulling and converting data (retire one-off
  scripts)
status: Done
assignee: []
created_date: '2026-11-25T19:44:00Z'
updated_date: '2026-12-06T00:04:54Z'
labels:
  - epic
dependencies: []
priority: high
ordinal: 31000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Lila 11-25: "I basically just want us to stop having a million one-off scripts everywhere, and anything that makes sense to go into that tool, I think we should try to add to it"; "a Swiss Army knife in terms of being able to pull stuff from various places I care about and do any data massaging that we care about"; "if we have like conversion tools, that can also be added to Leket, because the exports are only as useful as the data we get out of them". She was clear it shouldn't become a kitchen sink: each candidate goes in only on purpose.

Step 1 (this epic's first unit): an inventory and a design doc (docs/) that decide IN or OUT for each candidate, with a reason. The IN/OUT list is Lila's call: it goes to her with a recommendation BEFORE anything is built.

Candidate kinds (the exact list is kept privately, outside this public repo):
- Scrapers that duplicate Leket's sites: Reddit, claude.ai sessions and YouTube console scripts, a Discord console mirror, and one other chat site's console export.
- Converters from chat exports to Markdown: Discord DMs and channels, Gemini, ChatGPT, Claude and similar.
- Probably OUT (a tentative recommendation for the inventory to confirm, not a ruling): Google Takeout and Discord data-package unpackers.

Constraints:
- Leket is public (MIT). Only generic code moves in. Names, paths and real data stay private, where a thin wrapper may call `leket`.
- Retiring a script means the `leket <site|convert>` path ships first, and then the script's owner deletes its own copy.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Inventory and design doc in docs/ (docs/tools-inventory.md), with IN or OUT and a reason per candidate
- [x] #2 Lila has ruled on the IN/OUT list (AskUserQuestion, with a recommendation)
- [x] #3 After #2's ruling (not before), each IN item has its own task; each retired script's owning session is told once its leket path ships
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Replika is IN via TASK-33 (owner's direct ask, 2026-11-25); the inventory doesn't need to rule on it.

Lila ruled 2026-11-26: 'Wider: historical too' (recommended set plus rows K and L); children TASK-32.1-32.12 filed; deferred: O (claude.ai export converter, trigger: Lila wants that archive readable) and D's site module (trigger: console script breaks or she wants it in the toolbar).

Owners of G, I and J told 2026-11-26 to retire them (Deck's TASK-395 carries it; its proof is the 11-29 claude.ai export run through Leket's Export page).

2026-11-30: row R (the archive session's Discord console mirror) ruled IN by Lila: retire into Leket's existing Discord zip; the archive session redacts on ingest and trashes the raw zip. Leket's path already ships, so the archive session was told the same day (SendMessage); the redaction code stays in the archive repo. When the archive session confirms the retirement, the collector.js mirroring rule (CLAUDE.md, role Charter) ends.

2026-11-30: closed; all three acceptance criteria met. Remaining open child TASK-32.16 (low) stands alone. Deferrals moved to their own tasks: row O -> TASK-80, row D's site module -> TASK-81. Row R's retirement (archive session confirming) still ends the collector.js mirroring rule; that rule's text in CLAUDE.md/Charter is the reminder.

2026-12-05: row R closed — the archive session confirmed it now ingests Leket's Discord zip directly and retired its Discord console mirror. Removed the collector.js mirroring rule from CLAUDE.md, docs/tools-inventory.md, docs/leket-design.md, docs/etsy-script-spec.md, and the role Charter (Etsy mirroring remains).
<!-- SECTION:NOTES:END -->
