---
id: TASK-95
title: 'Cloud smoke tier: the smoke gates on the VM (browser tier in cloud setup)'
status: Done
assignee: []
created_date: '2026-12-02T18:26:00Z'
updated_date: '2026-12-02T19:37:00Z'
labels: []
dependencies: []
priority: high
ordinal: 110000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Lila 12-02 ruled the Deck runs no local suites or gate runs (cloud lanes only); smoke-gated pushes (background, popup, offscreen, export/download, launch) had no legal lane. Deck assigned the fix to Leket 12-02 13:17: extend .claude/cloud/setup.sh with an unprivileged browser tier and probe it with a cloud run. Blocked smoke-gated pushes until cloud-green.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 setup.sh builds the tier on the VM: test user + tree copy, Chromium pinned to ci.yml's playwright@1.64.1 build (Chrome for Testing 156.0.8078.4, rev 1248) from Google's CF bucket + system deps, launch check green as the test user
- [x] #2 test/cloud-setup.test.js pins the node floor check and both env-file renders (TASK-218 round-2 low)
- [x] #3 suite.md runs both tiers and folds them into one recorded verdict (/tmp/leket-run/suite.rc); a green cloud-test record stamps the exact pushed tree
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
12-02 implemented on worktree-agent-cloud-smoke-tier: setup.sh lib seam (LEKET_CLOUD_SETUP_LIB=1) + browser tier (CF bucket fetch, runuser launch check, smoke-as-user line), suite.md two-tier rewrite folding both rcs into the recorded /tmp/suite.rc, step0 report lines, test/cloud-setup.test.js (5/5 canary locally), 0.20.38. Pin verified from playwright-core@1.64.1 browsers.json: chromium rev 1248 = 156.0.8078.4. Probe pending: cloud-test run; Deck wants the VM result relayed for other browser-gate repos.

Probe 1 GREEN (cloud-smoke-tier-dca7e16ed0-20261202T182728Z): setup_rc=0 zero FAILED, unit 1113 pass/0 fail, smoke all passed, chromium 1248 launch-checked as cloudtest. Council review (openai/gpt-6.2-sol) found real holes, fixed same-day: cp -a working-tree copy -> git archive snapshot into root-owned /var/lib/leket-cloud-smoke (no .git, no dirty carryover, re-run-safe); stale /tmp rc false-green -> run dir /tmp/leket-run wiped at start + combine step enforces smoke tree == head; smoke printed on failed tier -> launcher /tmp/leket-smoke.sh written only on full validation (its absence = tier failed); CF zip sha256-pinned (43fd3176...f79d79, hashed locally); launch check timeout+grep -F; unzip+curl in need[]; smoke budget 870s (CI parity); probes via root redirects, no 777. Re-probe of the amended tree pending.

Round-1 claude-review (VERDICT BLOCK, posted on PR #305) processed 12-02: finding 1 (medium) fixed — smoke now pinned to the exact launch-checked binary via LEKET_CHROME in the user env (smoke.mjs honors it before auto-discovery; discovery sorts chromium-* by highest revision, so a stray dir could win). Findings 2-7 (lows) fixed: stale design comments in setup.sh (header, render helper, npm ci note) + exit-code block now lists test user FAILED; step0.md's ghost 'test tree FAILED' (no longer emitted) removed; STILL MISSING re-check + host inventory carry unzip+curl; non-root skip now prints a test user FAILED line; node check runs through the staged user env before anything publishes (PATH filter can drop root-only entries); tests: launcher render pinned, tripwire hardened (in-repo proof first + nested .gitattributes via ls-files), user-env test uses the real /var/lib/leket-cloud-smoke/pw-browsers path. Correction to AC2 as written: the verdict file is /tmp/leket-run/suite.rc (the run dir), and the launcher lives at /var/lib/leket-cloud-smoke/leket-smoke.sh — not /tmp/leket-smoke.sh as the AC text says. Canary 7/7. ACs themselves tick at merge.

Merged as PR #305 (cd5c305 on main, 2026-12-02 19:26Z) with version 0.20.38. Four green VM runs (dca7e16, 7c8be0a, 737ff5d, 9bc0047 — the last stamped tree d61d3af3d4 for the push gate), two review rounds (council pre-push + two claude-review rounds on the PR). Round-2 PASS carried 6 lows → follow-up PR worktree-agent-smoke-tier-lows fixes them same-day (tripwire repo-root path, .cft work-dir cleanup, user env file moved to /var/lib/leket-cloud-smoke/env.user, swap-comment wording, PR-body test counts, this AC's path).

(#306 round review, low 6) the remove/re-add that corrected the path also renumbered the ACs: the corrected /tmp/leket-run/suite.rc criterion is AC #3, not #2 (this note's earlier 'Correction to AC2 as written' reads as AC #3). The reorder came from the backlog CLI (--remove-ac 2 --ac), not a hand edit.
<!-- SECTION:NOTES:END -->
