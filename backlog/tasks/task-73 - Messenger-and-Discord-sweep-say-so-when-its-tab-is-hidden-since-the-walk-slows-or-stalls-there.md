---
id: TASK-73
title: >-
  Messenger (and Discord) sweep: say so when its tab is hidden, since the walk
  slows or stalls there
status: Done
assignee: []
created_date: '2026-11-30T18:45:00Z'
updated_date: '2026-12-01T23:06:00Z'
labels: []
dependencies: []
priority: medium
ordinal: 88000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Lila 11-30 asked whether the Messenger sweep stops when its tab loses focus. Code-read: the walk is setTimeout-driven (collector.js sleep) with no visibility handling. Inferred (not runtime-checked): in a hidden tab Chrome throttles timers to ~1/s, then ~1/min after 5 min (intensive throttling), and Messenger's lazy loading may need rendering, so the sweep crawls or stalls with nothing on the panel saying why. A separate visible window avoids it (on Windows/Mac a fully covered window can count as hidden). Fix: on visibilitychange, the panel says 'Paused while this tab is in the background: switch back to continue' (or keeps going and says it will be slow), and the walk doesn't count hidden time against its stall/give-up timers. First measure: a sweep with the tab hidden for 2 and 6 minutes, rate vs visible. Check the Discord collector's walk the same way (it is mirrored to the archive session).
<!-- SECTION:DESCRIPTION:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
2026-12-01 (0.20.29): Measured unmodified collectors in Chromium 1255 (--headless=new, visible 30s vs hidden 0-6.5m behind another active tab). Visible baselines: Messenger 38 scrolls / 140 msgs in 30s; Discord 9 wheel turns / 65 msgs in 30s. Hidden (measured at 1m, 2m, 3m, 4m, 5m, 5.5m, 6m, 6.5m): Messenger fired 0 scroll events while hidden (Chromium defers scroll events until paint/visible) and stalled/terminated ('STALLED, not at the start: 40 messages') within <60s; Discord fired 0 wheel events while hidden (Chromium suspends requestAnimationFrame), stalled/terminated by 4m, and unleashed all 8 queued rAF wheel events in one unpaced burst on tab return. Fix: both collectors now pause on visibilitychange when hidden, display 'Paused while this tab is in the background: switch back to continue' (Discord suffix style matching rest note), never count hidden time against ROWS_WAIT_MS/wait/stall counters, cancel pending Discord nudge rAF (rolling back unsent step count/pacing), resume automatically on visible, and clean up the visibilitychange listener on Close. README updated; unit + Chromium smoke tests added; Discord collector.js diff mirrored to the mirror inbox.

2026-12-01 (review follow-up): Known limit — in-flight Messenger harvest() deadlines (CDN_READ_MS 5m, DECODE_MS 60s, link expiry) continue using wall clock if the tab is hidden mid-fetch; only the sweep loop pauses. Added unit tests for focused stop-at at start (idle >= 3), short hide during long rest (remaining wall-clock wait preserved), repeated hide/show, Save while paused, and moved-away while hidden.
<!-- SECTION:NOTES:END -->
