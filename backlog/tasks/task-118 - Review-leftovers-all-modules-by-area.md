---
id: TASK-118
title: 'Review leftovers: all modules, by area'
status: Done
assignee: []
created_date: '2026-12-17T20:11:00Z'
updated_date: '2026-12-18T19:49:31Z'
labels:
  - review-lows
dependencies: []
priority: low
ordinal: 133000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Small leftovers from reviews of merged PRs, gathered here so they are visible. The lines were copied from the carried-lows list on 2026-12-17 and not re-checked against the code.

How to use it: a PR that touches one of these areas can take any of its lines. Tick a line when it ships (add the PR number) or when it is declined (add the reason). Check the line against the code first; a line marked "not confirmed" needs that most. The task is done when every line is ticked.

- [x] L001 messenger docs: mark the Discord-mirror wording in docs/messenger-spec.md (:240, :264) as historical (optional). (12-18: both passages annotated in PR #372; the original text stands as the record)
- [x] L002 reddit: update the header comment of src/modules/reddit/prepare.js:9 ("is the spec, as-is"). (12-18: PR #373 — the citation named dev-docs/browser/reddit-json.js, which is not in the repo and never was (find, git ls-files, git log --all all empty); both headers state the behavior without it, the old.reddit-advice clause stays)
- [x] L002 reddit: consider /api/morechildren.json (about 100 ids per call) for the Path 2 child fetches, if it works signed in from the extension. (12-18: moved to TASK-119 — live-gated, next Leket sitting with Lila)
- [x] L002 reddit: confirm in real Chrome that the worker survives a 60 s first fetch plus the 60 s branch budget; consider showing stopReason or progress. (12-18: moved to TASK-119 — live-gated, next Leket sitting with Lila)
- [x] L002 reddit: move the repeated residual-more, sibling-coverage and long parameter lists in followMore into helpers. (12-18: PR #373 — mergeMoreIntoList/mergeIntoExisting/attachSubtree moved inside followMore binding the five shared names; makeResidualMore unifies the three residual-more sites; retryOrCap folds the four requeue-or-hitCap blocks; 54/54 unchanged, reddit smoke green)
- [x] L002 reddit: optionally leave a count-1 more marker when attachSubtree drops a subtree, so notFetched() still counts it. (12-18: declined in PR #373's area — attachSubtree only drops duplicates and cycle hits, whose comments are already in the save; a marker would count them again as missing, the double-count the merge loop's dedupe exists to prevent)
- [x] L003 claude-sessions: comment on renameAll's first-item stop (rename.js:263): why it says "Nothing else was sent." (12-18: PR #377 — the comment names the register distinction (run-behavior claim vs state claim) and cites TASK-97's three-halves form; delete.js and archive.js carry the same register, lower-case inside a different sentence shape)
- [x] L003 claude-sessions: renameAll fills failed[] on a first-item uncertain stop while deleteAll and archiveAll return it empty; align if the UI is unified. (12-18: PR #377 — aligned to deleteAll/archiveAll per Lila's in-session call: first-item stops return failed [] and the stopped line is the only record; the six TASK-97-era failed[] pins flipped with the change, 197/197 green)
- [x] L003 claude-sessions: optionally test a mid-run origin stop with an earlier timeoutNotObserved item. (12-18: PR #377 — the 4-session test pins the stop summary carrying the earlier 504 as may-have-taken, the not-sent tail, and that the last session is never probed)
- [x] L004 messenger: hasAdminCta (read.js:101) treats any array as true, including [0, 0]; use i64(v) > 0n and pin it. (12-18: PR #372 — ids decode through i64, undecodable = no CTA, strings keep the trim check; [0, 0] and [0, 5] pinned in test/messenger-read.test.js)
- [x] L004 messenger: isSenderlessAdmin (read.js:125, collector.js:150, :673) reads a sender_id that hasn't loaded yet as senderless; document it or require "0". (12-18: documented in PR #372 — the read.js comment owns the not-hydrated case and points at the collector's re-read; require-"0" declined, it would reclassify the live-seen null-id notice)
- [x] L004 messenger: test the DOM adminNotice (collector.js:1048-1051) with sender_id null. (12-18: PR #372 — e2ee-cipher-admin-noid fixture variant; test 36c pins sender_id null, admin true from the layout, first-read completion, raw_fields without senderId)
- [x] L004 messenger: optionally pin the video-harvest externalAbort catch (collector.js:1188). (12-18: declined in PR #372's area — the guard's class spans :600/:1120/:1188 and the deciding disjunct, an external abort while the page is open and unmoved, is not honestly reachable in the fixture; revisit if the guard changes)
- [x] L005 smoke chat: reword the pass-2 wired() comment (keep the call as a guard), and the "stale or unwired" message so it points at the hook; mark the first paragraph of TASK-100's notes superseded. (12-18: PR #379 — the comment credits page.js with the wiring and wired() with confirming it; the in-click message names __chatStale and the __releaseTabsGet hook; TASK-100's first notes paragraph marked superseded via --append-notes)
- [x] L006 smoke chat: the read-backs after __releaseTabsGet() can run before the page's late-prefill decision (both passes); this needs a completion signal that also fires on the skip path, so product code. (12-18: PR #379 — page.js exposes its prefill promise as window.__chatPrefill, settling on every outcome incl. the skip; both read-backs await it and pin released === true; the waits pin the signal's existence; reddened green/red/green)
- [x] L009 discord: render()'s release check runs only when unsaved() > 0 (collector.js:686), so a held Save result may never be released; this reopens the TASK-87 hold contract, so decide that first. (12-18: moved to TASK-120 — the hold-contract decision is Lila's; next Leket sitting with Lila)
- [x] L010 discord: optional "+K new since save" suffix on the held result (it would also answer L009). (12-18: moved to TASK-120)
- [x] L012 popup: tabless opens should return a message matching the bare open (commands.js:70, :81). (12-18: PR #381 — the tabless youtube/playbooks returns say the bare page has no tab and explains how to start from one; pins flipped in test/registry.test.js)
- [x] L012 popup: disable or relabel a stay button after a successful background open (popup.js:28-29), so a second click doesn't open a duplicate page. (12-18: PR #381 — disable per Lila's ask: opensPage on the two openers, the popup's stay branch keeps the button down after success; reddit's re-save keeps re-running by design; both openers smoked + reddened in #381/#382)
- [x] L012 youtube: on auto-start, also check that the window is focused, or document the trade-off (page.js:66). (12-18: PR #381 — documented: an active tab is not a background tab so its timers are not the throttled kind; a fully occluded window can still be, and the give-up budget absorbs that rather than chasing window focus on every auto-start)
- [x] L012 smoke: clean up or note the second save's downloads, and optionally cover #bg-tab-note hidden on a bare open. (12-18: PR #381 — the second save overwrites the same pair (conflictAction overwrite at page.js:129), pinned by names; #382 adds the mtime pin proving the rewrite; the optional bare-open #bg-tab-note cover declined — no scenario drives a bare module open today, and the hide sits beside the refusal at page.js:28-30; cover it if that path is ever touched)
- [x] L013 playbooks: let a navigated purchase or family Export also set requireExportId, or cut uploads after their first navigation (run.js). (12-18: upload half shipped in PR #361 — run.js cuts uploads on first nav; purchase-nav-arms-requireId half declined by #361's design, pinned at test/playbooks-run.test.js:1187,1203)
- [x] L013 playbooks: unit test for { noDownload: true, tabCrashed: true } from awaitUpload; smoke cover for a closed or crashed tab if feasible. (12-18: unit test shipped in PR #361 — test/playbooks-run.test.js:1173,1179 pins run.js:245-247; smoke half declined — needs a closed real tab mid-scenario, unit tier pins the run-side handling)
- [x] L013 playbooks: recognize Google country domains in classifyNavigationUrl and isGoogleHost (urls.js). (done in PR #361: COUNTRY_GOOGLE/APEX_COUNTRY_GOOGLE in urls.js, verified on main 12-17)
- [x] L013 playbooks: say in the mismatchedId and missingId errors that Chrome may have saved the refused file in the main Downloads folder. (12-18: shipped in PR #361 — the note is in both errors at run.js:252,260; checked against main before ticking)

Waiting on something, so not for pickup yet:
- [x] L007 release tests: share the scratch helper once a third test file needs it. (12-18: moved to TASK-121 — waits on a third release-test file needing the helper)
- [x] L008 media: normalize string counts only if a caller ever sends one. (12-18: moved to TASK-121 — waits on a caller that sends a string count)
- [x] L011 playbooks: narrow fromBookHost once the live download hosts are confirmed. (12-18: moved to TASK-121 — waits on live download-host confirmation, next Leket sitting with Lila)
<!-- SECTION:DESCRIPTION:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
12-17: ticked L013-c (Google country domains in classifyNavigationUrl/isGoogleHost) — shipped by PR #361; verified COUNTRY_GOOGLE + APEX_COUNTRY_GOOGLE live in src/modules/playbooks/urls.js on the current tree.
12-18: playbooks area swept — #361 r2 lows 2-6 fixed in PR #367 (page.js exportUpload ownership, downloads.js removeFile-before-erase in both cleanup paths + cancel comment, urls.js /sorry before accounts, start() timeout wording). L013-a/b/d ticked against the code (details on the lines). #367 r1's three lows carried (see roles/leket-carried-lows.md) to the next playbooks PR.

In Progress 12-18: playbooks (#367), discord-collector (#368) and discord-export/summary (#369) PRs shipped; remaining areas in order: messenger (L004 x4 + L001), reddit (3 lines; 2 live-gated defer to the next live session), claude-sessions (L003 x3), smoke chat (L005+L006), popup/youtube (L012 x4), playbooks L013 x3. L009/L010 defer to Lila's TASK-87 hold-contract call.

12-18: messenger area shipped as PR #372 (L004a-c + L001; L004d declined — reason on the line). Reddit area scoped for its PR: prepare.js:9 and test/reddit.test.js:5 cite dev-docs/browser/reddit-json.js, which is not in the repo and never was (find on disk, git ls-files, git log --all — all empty); reword to drop the phantom citation, keep the old.reddit-advice clause (alive at prepare.js:788/:804/:822/:832). attachSubtree's 8-param list at 4 call sites (prepare.js:265/:288/:320/:597/:723) becomes helpers (L002). The morechildren.json and 60s-survival lines stay live-gated, deferred to the next live session.

12-18: messenger closed at zero open code lows — #374 fixed #372's four lows, #375 fixed #374's two (its one wording low carried, roles/leket-carried-lows.md). Reddit shipped as #373; its review's three lows fixed in #376 (siblingCoverage, makeResidualMore ×5, retryOrCap 1-param). Claude-sessions area shipped as PR #377 (L003 ×3; L003b aligned to delete/archive per Lila's in-session call, the six TASK-97-era pins flipped with it). Remaining: smoke chat (L005+L006), popup/youtube (L012 ×4). L009/L010 parked on Lila's TASK-87 hold-contract call.

12-18: smoke chat shipped as PR #379 (L005+L006; the page exposes its prefill promise). Popup/youtube shipped as PR #381 = release 0.21.9 (L012 x4; disable-after-open per Lila's ask), its r2 #382 closes #381's four review lows, r3 #383 fixes #382's two comment lows. Remaining open lines are only: L002 morechildren + 60s (live-gated to the next live session), L009/L010 (parked on Lila's TASK-87 hold-contract call), L007/L008/L011 (waiting).

12-18: sweep closed Done — the seven waiting lines moved out with dispositions (Deck, relaying Lila: the deferred leftovers batch up at a later sitting): TASK-119 (reddit morechildren + 60s survival, live-gated), TASK-120 (L009/L010 held-result release contract, TASK-87 hold-contract call), TASK-121 (L007/L008/L011 conditional cleanups). Every line ticked; nothing left In Progress.
<!-- SECTION:NOTES:END -->
