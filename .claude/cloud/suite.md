Run this repo's test suite once on this VM and return the complete output through git. This is a test run, so change nothing in the repo's code: the only files you add are under `@RESULTS@/` (that placeholder is replaced with the run's results directory when this spec is dispatched — if you are reading this file from inside the repo rather than a dispatched prompt, stop and ask the dispatcher for the interpolated copy).

All paths are relative to the checkout root, and every step runs from there (the base check in the placement section leaves you there).

The suite is two tiers, and a run is green only when BOTH are (12-02: Lila ruled the Deck runs no local suites or gate runs, so the smoke gates on the VM beside the unit suite; the push-gate's `cloud-test record` reads only `/tmp/suite.rc`, which step 2 computes from both):

1. `npm test` — node --test over `test/*.test.js` (32s of test time, ~35s wall on the authoring Deck, 11-27), run as root in the checkout. It runs on node 24: when the image's node is a different major, setup provisions a pinned node 24 tarball and the env file puts it first on PATH (the `node:` lines in cloud-setup.out name the image's node and what actually ran — on 11-27 the image shipped v22.23.5, and this suite's runner on it cancelled 48 tests).
2. the smoke — `node test/smoke/smoke.mjs`, run as the setup's test user (default `cloudtest`) in setup's unprivileged copy of this exact tree (the `smoke tree:` line in cloud-setup.out names the commit; it must equal `head.txt`). Chromium refuses a root sandbox and smoke.mjs passes no `--no-sandbox`, so root cannot run the smoke; the smoke needs no node_modules (it imports only node builtins and repo files). Its Chromium is the pinned Chrome for Testing build (156.0.8078.4, revision 1248 — the build ci.yml's playwright@1.64.1 smoke validates), found through PLAYWRIGHT_BROWSERS_PATH in the user env file. The smoke takes minutes (CI allows 15); the unit tier short-circuits it — run the smoke only when the unit rc is 0.

1. After Step 0, run the unit tier in one Bash call (timeout 600000 ms):

   `. /tmp/cloud-env.sh && timeout 540 npm test > /tmp/unit.out 2>&1; echo rc=$? > /tmp/unit.rc`

   The inner `timeout 540` bounds a hung suite under the Bash call's own cap, so `/tmp/unit.rc` always appears (rc 124 = the inner timeout fired). If the Bash call itself times out before that, run `pgrep -a -f '[n]ode --test|[n]pm test'` — the bracket form is required: a plain pattern would match your own wrapper shell's command line (it carries the pattern text; pgrep -f matches it and pgrep does not exclude its parent, so an unfiltered pgrep always reports "alive"). If a real suite process is alive (a `node --test` or `npm test` line), do not start another; poll `/tmp/unit.rc` at most 5 times, 2 minutes apart, then treat it as the nothing-running case. Only if nothing matched, `rm -f /tmp/unit.out /tmp/unit.rc` and rerun in the background with the rc capture INSIDE the quoted `bash -c` (an `echo rc=$?` outside it would record the rc of `&`, always 0), then poll `/tmp/unit.rc` every 2 minutes:

   `nohup bash -c '. /tmp/cloud-env.sh && timeout 540 npm test; echo rc=$? > /tmp/unit.rc' >/tmp/unit.out 2>&1 &`

1b. Only when `/tmp/unit.rc` says `rc=0`: run the `smoke as <user>:` command printed at the end of the setup output in one Bash call (timeout 600000 ms), with the output and rc captured around the printed command — the rc capture rides the same call, not inside the user env:

   `timeout 540 bash -c '<the printed smoke as <user>: command>' > /tmp/smoke.out 2>&1; echo rc=$? > /tmp/smoke.rc`

   (rc 124 = the inner timeout fired.) If the Bash call itself times out, `pgrep -a -f '[s]moke.mjs|[c]hrome-linux64'` with the same bracket rule; if a smoke process is alive, do not start another — poll `/tmp/smoke.rc` at most 5 times, 2 minutes apart. Only if nothing matched, `rm -f /tmp/smoke.out /tmp/smoke.rc` and rerun in the background, rc capture inside the quoted `bash -c`:

   `nohup bash -c 'timeout 540 bash -c "<the printed command>"; echo rc=$? > /tmp/smoke.rc' >/tmp/smoke.out 2>&1 &`

   If there is no `smoke as <user>:` line at all, the browser tier failed at setup: write `echo 'rc=1 (no smoke tier — the FAILED lines in cloud-setup.out say why)' > /tmp/smoke.rc`, run nothing more, and carry the reason in your report.

2. The combined verdict the gate reads — in ONE Bash call:

   `ur=$(cat /tmp/unit.rc 2>/dev/null || echo MISSING); sr=$(cat /tmp/smoke.rc 2>/dev/null || echo MISSING); { [ "$ur" = rc=0 ] && [ "$sr" = rc=0 ]; } && echo rc=0 > /tmp/suite.rc || echo "rc=1 (unit: $ur; smoke: $sr)" > /tmp/suite.rc; cat /tmp/suite.rc`

   `/tmp/suite.rc` is the file the push-gate's `cloud-test record` reads: rc=0 only when both tiers are green on this tree.

3. Full logs of the failing parts: with a non-zero `/tmp/unit.rc`, `/tmp/unit.out` ends with an `✖ failing tests:` section. Each failing test names its file either in a `test at <path>:<line>:<col>` line, or — when a file failed before any test registered (a top-level import throw) — as a line beginning `✖ <path>` directly. Collect the DISTINCT `<path>` values from BOTH forms (strip a trailing `:<line>:<col>`; paths are relative to the checkout root, e.g. `test/zip.test.js`). For each, run that file alone in one Bash call — `mkdir -p /tmp/probes` done once, `<basename>` means the file name with directories stripped (`zip.test.js`, not `test/zip.test.js`), one at a time:

   `timeout 600 bash -c '. /tmp/cloud-env.sh && node --test <path>' > /tmp/probes/<basename>.out 2>&1; echo "rc=$?" >> /tmp/probes/<basename>.out`

   With a red `/tmp/smoke.rc` (and a green unit tier), rerun the smoke alone the same way the printed command runs it — one Bash call, `mkdir -p /tmp/probes && chmod 777 /tmp/probes` done once — into `/tmp/probes/smoke.out 2>&1` with its rc appended, so the smoke's own failure lines are in the results. With both green, skip this step (and then `/tmp/probes` does not exist — step 4 handles that).

4. In ONE Bash call, copy the results (the probes branch is an `if`, so a green run with no probes directory still reaches host.txt):

   `mkdir -p @RESULTS@; git rev-parse HEAD > @RESULTS@/head.txt; for f in cloud-setup.out unit.out unit.rc smoke.out smoke.rc suite.rc; do if [ -f "/tmp/$f" ]; then cp "/tmp/$f" @RESULTS@/; else echo "MISSING: /tmp/$f (that step never ran)" | tee -a @RESULTS@/missing.txt; fi; done; if [ -d /tmp/probes ]; then cp -r /tmp/probes @RESULTS@/; fi; { nproc; free -g; uname -a; } > @RESULTS@/host.txt`

   `head.txt` is written in this step, before any commit: it is the tree the suite ran on; setup ran entirely in this same checkout, so there is no separate test tree — but the smoke ran in setup's COPY: its `smoke tree:` line in cloud-setup.out must name the same commit as head.txt; say so in the report if it does not.

5. `git add @RESULTS@ && git commit -m "cloud-test: suite output"`, then push the branch. The push target is the `cloud-test/*` scratch branch you were started on (never `main`). Commit identity and push authentication are the claude CLI's own on this VM — the dispatcher's prompt carries the Delivery section with the same rules (commit on the started branch, push to origin, open no PR). The pushed files are the deliverable: the driver reads them from git, not from your report.

6. In the report, give: the unit rc and node --test's summary lines (`ℹ tests N`, `ℹ pass N`, `ℹ fail N`, `ℹ cancelled N`); the smoke rc, the user it ran as, and the last 5 lines of smoke.out (its per-scenario lines say what ran); every `MISSING` (setup or step 4), `install FAILED`, `npm ci FAILED`, `oracle warmup FAILED`, `test user FAILED`, `test tree FAILED`, or `VERSION PROBLEM` line verbatim; the name of each failing test file probed in step 3. Do not analyse the failures.
