---
id: TASK-100
title: >-
  Smoke chat scenario: 5s click-before-prefill wait timed out on a loaded cloud
  VM
status: To Do
assignee: []
created_date: '2026-12-04T20:23:41Z'
updated_date: '2026-12-05T01:56:24Z'
labels: []
dependencies: []
priority: medium
ordinal: 115000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
One observed incident (12-04): run fold-326r1c-8d572af85f-20261204T201630Z reddened at 'chat: the scenario stopped: timed out after 5s waiting for click-before-prefill status line (last answer: false)'; the rerun on the SAME tree (fold-326r1c2-8d572af85f-20261204T202049Z) was green, and the two earlier runs that day were green on identical chat code — consistent with a load flake rather than a regression (the reddening PR touched only etsy files; chat runs before the etsy scenarios and the pause global is per-page). Fix shape mirrors the #327 etsy review: widen the 5s wait or make the wait condition tolerant, so a loaded VM is less likely to spuriously redden an unrelated PR. Same class as the etsy walk-text pins hardened in PR #327.
<!-- SECTION:DESCRIPTION:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Fix shape revised from "widen the 5s wait": a completed poll answering false means the click never unhid the status in the polled document, which renderer starvation cannot produce — widening cannot fix that. Mechanism (code-read, not reproduced under load): the injected __releaseTabsGet script (Page.addScriptToEvaluateOnNewDocument) runs at document_start while page.js is a deferred module, so the pre-click wait proves the document exists, not that the click listener is attached; a click ahead of the wire drops silently and the status never appears. Fix: await wired() (the getEventListeners readiness helper the scenario already uses in its first pass) before that click. Stale-document alternative structurally excluded: the old document lacks the injected script, so the pre-click wait can only resolve on the new one. Pass 3 needs no guard: its wait resolves only after prefill completed, which implies the module ran. Review round 1 (etzah gpt-6.2-sol) flagged the cause attribution; its remaining suggestion — the two Promise.resolve hops after __releaseTabsGet may not guarantee the late prefill handler finished before the assertion reads the fields — carried as a smoke-chat low for the next PR in the area.
<!-- SECTION:NOTES:END -->
