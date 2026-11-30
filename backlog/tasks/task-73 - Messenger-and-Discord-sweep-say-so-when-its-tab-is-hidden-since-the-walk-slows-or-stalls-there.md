---
id: TASK-73
title: >-
  Messenger (and Discord) sweep: say so when its tab is hidden, since the walk
  slows or stalls there
status: To Do
assignee: []
created_date: '2026-11-30T18:45:00Z'
labels: []
dependencies: []
priority: medium
ordinal: 88000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Lila 11-30 asked whether the Messenger sweep stops when its tab loses focus. Code-read: the walk is setTimeout-driven (collector.js sleep) with no visibility handling. Inferred (not runtime-checked): in a hidden tab Chrome throttles timers to ~1/s, then ~1/min after 5 min (intensive throttling), and Messenger's lazy loading may need rendering, so the sweep crawls or stalls with nothing on the panel saying why. A separate visible window avoids it (on Windows/Mac a fully covered window can count as hidden). Fix: on visibilitychange, the panel says 'Paused while this tab is in the background: switch back to continue' (or keeps going and says it will be slow), and the walk doesn't count hidden time against its stall/give-up timers. First measure: a sweep with the tab hidden for 2 and 6 minutes, rate vs visible. Check the Discord collector's walk the same way (it is mirrored to the archive session).
<!-- SECTION:DESCRIPTION:END -->
