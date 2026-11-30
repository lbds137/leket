---
id: TASK-59
title: In-page panels show run state on their buttons; Close asks before discarding
status: Done
assignee: []
created_date: '2026-11-29T20:34:39Z'
updated_date: '2026-11-30T19:34:00Z'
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
- [x] #1 Messenger: Start is disabled during a run and Stop is disabled when idle
- [x] #2 Messenger and Discord: Save is disabled until something is collected
- [x] #3 Messenger and Discord: Close with unsaved items turns red and reads 'Close and discard N messages?' in place; a second press discards; with nothing unsaved it closes at once
- [x] #4 Messenger and Discord: a successful Save (handed over or downloaded) resets the unsaved count; a refused handoff does not
- [x] #5 Messenger and Discord: a test per panel reddens if Close discards unsaved items without the ask
- [x] #6 Live: Lila sees the disabled and asking states on a real Messenger or Discord tab
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
0.19.8 (branch task-59-panel-controls). Discord's unsaved count is nearly always above 0 before a Save: its observer harvests whatever scrolls into view, Auto-scroll or not. Disabled buttons are dimmed inline (opacity .5) because neither panel has a stylesheet for :disabled; the armed Close is #1e1f22 on #f28b82 (6.9:1). Proven by reddening: with the ask removed, collector.test.js fails on 'must ask' and messenger test 39 on the Close label.

2026-11-30 Lila's live check: panels look good so far (greyed, hover, Close asks); Tab focus ring shows on logged-in Messenger (its CSP doesn't block it). Still to report: Discord date fields + Escape/Enter on Move, YouTube drag, long-panel scroll, same corner after reload.

11-30 14:20 Lila on Discord: Tab rings show; tabbing past Move leaves the panel into Discord's message list (Discord then owns Tab; clicking the panel text restores it): expected, the panel is non-modal. Still to report: Escape/Enter on Move, YouTube drag, long-panel scroll, same corner after reload.

11-30 Lila: on Discord, Escape and Enter on a focused Move don't reach Discord (chat stayed scrolled up; Enter only moved the panel). #262 carried low settled live.

11-30 Lila's live check complete: greyed/hover/Close asks, Tab rings (Messenger + Discord), Escape/Enter on Move don't reach Discord, YouTube drag settles, same corner after reload, zoomed long panel keeps Move pinned while scrolling. Follow-ups in TASK-72.
<!-- SECTION:NOTES:END -->
