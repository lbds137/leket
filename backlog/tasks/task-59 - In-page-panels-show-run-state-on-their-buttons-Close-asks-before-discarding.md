---
id: TASK-59
title: In-page panels show run state on their buttons; Close asks before discarding
status: To Do
assignee: []
created_date: '2026-11-29T20:34:39Z'
updated_date: '2026-11-29T20:38:47Z'
labels: []
dependencies: []
priority: medium
ordinal: 74000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Owner ruling (2026-11-29, 'File as described'). Today Close during a run, or before Save, discards everything collected without a word (messenger collector.js Close handler: stopRequested + panel.remove()). Scope, per panel: MESSENGER in full: Start disabled while a run is going; Stop disabled when idle, neutral style (it keeps the data); Save disabled until at least one message is collected. DISCORD: its one Auto-scroll/Stop toggle already shows the state in its label, and collecting is passive (the observer harvests whether or not auto-scroll runs), so only the Save and Close parts apply; discord/collector.js is mirrored in another repo, so its change follows the mirror rule in CLAUDE.md. YOUTUBE: out of scope (its panel is a click-through status line with no buttons). Close, on Messenger and Discord, while unsaved items exist: turns red and asks in place ('Close and discard N messages?', a second click confirms; no window.confirm). Unsaved = collected since the last successful Save (a Save resets the count). Colour never the only signal: native disabled state and wording carry it; AA contrast in both themes.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Start is disabled during a run and Stop is disabled when idle
- [ ] #2 Save is disabled until something is collected
- [ ] #3 Close with unsaved items asks in place before discarding; with nothing unsaved it closes at once
- [ ] #4 A test reddens if Close discards unsaved items without the confirm
<!-- AC:END -->
