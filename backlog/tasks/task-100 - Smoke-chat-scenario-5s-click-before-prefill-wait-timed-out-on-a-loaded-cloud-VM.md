---
id: TASK-100
title: >-
  Smoke chat scenario: 5s click-before-prefill wait timed out on a loaded cloud
  VM
status: Done
assignee: []
created_date: '2026-12-04T20:23:41Z'
updated_date: '2026-12-18T18:57:40Z'
labels: []
dependencies: []
priority: medium
ordinal: 115000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
A loaded cloud VM reddened one smoke chat run at the click-before-prefill race (completed polls answering false; the rerun on the same tree was green — no regression). Diagnosis: the pass can click a STALE document — location.replace is async, and the outgoing pass-1 document still carries both the release hook (__releaseTabsGet survives its call) and a wired button, so the pre-click waits can pass there and the click lands in a document the navigation then tears down; the new document never sees the click. A deferred module (page.js) can also lose the click the other way: the document_start hook proves the document exists, not that the listener is attached. Fix: mark the outgoing document stale in the same eval that navigates, wait on not-stale + hook-present (the hook exists only once the replacement own prefill has called the wrapped tabs.get — parse done, module ran that far), keep wired() for the listener, and recheck both inside the click eval so a lost race throws a targeted error instead of reddening as a 5s status timeout. The task original widen-the-5s-wait shape was a placebo: a completed poll answering false cannot be starvation, and no timeout width fixes a click into a torn-down or unwired document.
<!-- SECTION:DESCRIPTION:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Fix shape revised from "widen the 5s wait": a completed poll answering false means the click never unhid the status in the polled document, which renderer starvation cannot produce — widening cannot fix that. Mechanism (code-read, not reproduced under load): the injected __releaseTabsGet script (Page.addScriptToEvaluateOnNewDocument) runs at document_start while page.js is a deferred module, so the pre-click wait proves the document exists, not that the click listener is attached; a click ahead of the wire drops silently and the status never appears. Fix: await wired() (the getEventListeners readiness helper the scenario already uses in its first pass) before that click. Stale-document alternative structurally excluded: the old document lacks the injected script, so the pre-click wait can only resolve on the new one. Pass 3 needs no guard: its wait resolves only after prefill completed, which implies the module ran. Review round 1 (etzah gpt-6.2-sol) flagged the cause attribution; its remaining suggestion — the two Promise.resolve hops after __releaseTabsGet may not guarantee the late prefill handler finished before the assertion reads the fields — carried as a smoke-chat low for the next PR in the area.

PR review r1 (claude[bot], verdict BLOCK) caught the stale-document half the first in-session diagnosis missed: its claimed exclusion (the old document predates the hook) held only for pass 1 — the pass-2 outgoing document is the pass-1 document, which retains the hook and its wired button. Second opinion (etzah gpt-6.2-sol) ranked the stale-marker shape first over deleting the hook at pass 1 cleanup (which would couple pass 2 to pass 1 teardown) and over navigation-event waits (loadEventFired cannot correlate the frame); it also suggested the in-click recheck. Fix applied: marker in the navigating eval, not-stale + hook-present wait, wired() kept, click rechecks both. Class sweep: 5 __releaseTabsGet sites in the file, 1 defective (the pass-2 wait); pass-1 and pass-3 waits sound. The carried early-read row now names afterClickRace AND afterLate.

closed by #341 (merged to main as 8ea7745): stale-marker + ready-wait + in-click recheck landed; etzah second opinion ranked the shape; cloud run task100-stale-f5b0de06f9 green on the exact tree and recorded. Carried forward: the early-read low (afterLate + afterClickRace) rides the next smoke-chat PR.

12-18 (TASK-118 L005): the first paragraph is superseded — its stale-document exclusion held only for pass 1 (pass 2's outgoing document IS pass 1's, hook and wired button retained); paragraph 2 and #341 carry the corrected diagnosis and fix.
<!-- SECTION:NOTES:END -->
