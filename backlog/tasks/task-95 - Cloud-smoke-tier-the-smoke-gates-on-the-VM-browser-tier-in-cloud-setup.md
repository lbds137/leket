---
id: TASK-95
title: 'Cloud smoke tier: the smoke gates on the VM (browser tier in cloud setup)'
status: To Do
assignee: []
created_date: '2026-12-02T18:26:00Z'
updated_date: '2026-12-02T18:26:00Z'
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
- [ ] #1 setup.sh builds the tier on the VM: test user + tree copy, Chromium pinned to ci.yml's playwright@1.64.1 build (Chrome for Testing 156.0.8078.4, rev 1248) from Google's CF bucket + system deps, launch check green as the test user
- [ ] #2 suite.md runs both tiers and folds them into one recorded verdict (/tmp/suite.rc); a green cloud-test record stamps the exact pushed tree
- [ ] #3 test/cloud-setup.test.js pins the node floor check and both env-file renders (TASK-218 round-2 low)
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
12-02 implemented on worktree-agent-cloud-smoke-tier: setup.sh lib seam (LEKET_CLOUD_SETUP_LIB=1) + browser tier (CF bucket fetch, runuser launch check, smoke-as-user line), suite.md two-tier rewrite folding both rcs into the recorded /tmp/suite.rc, step0 report lines, test/cloud-setup.test.js (5/5 canary locally), 0.20.38. Pin verified from playwright-core@1.64.1 browsers.json: chromium rev 1248 = 156.0.8078.4. Probe pending: cloud-test run; Deck wants the VM result relayed for other browser-gate repos.
<!-- SECTION:NOTES:END -->
