Run this repo's test suite once on this VM and return the complete output through git. This is a test run, so change nothing in the repo's code: the only files you add are under `@RESULTS@/` (that placeholder is replaced with the run's results directory when this spec is dispatched — if you are reading this file from inside the repo rather than a dispatched prompt, stop and ask the dispatcher for the interpolated copy).

All paths are relative to the checkout root, and every step runs from there (the base check in the placement section leaves you there). Every file this run produces lives under `/tmp/leket-run/` (the run directory, created in step 1); a re-run or a reused VM must never read a previous run's files, and step 1 wipes the directory first.

The suite is two tiers, and a run is green only when BOTH are, on the same commit (12-02: Lila ruled the Deck runs no local suites or gate runs, so the smoke gates on the VM beside the unit suite; the push-gate's `cloud-test record` reads only `/tmp/leket-run/suite.rc`, which step 2 computes from both and from the commit identity):

1. `npm test` — node --test over `test/*.test.js` (32s of test time, ~35s wall on the authoring Deck, 11-27), run as root in the checkout. It runs on node 24: when the image's node is a different major, setup provisions a pinned node 24 tarball and the env file puts it first on PATH (the `node:` lines in cloud-setup.out name the image's node and what actually ran — on 11-27 the image shipped v22.23.5, and this suite's runner on it cancelled 48 tests).
2. the smoke — `bash /var/lib/leket-cloud-smoke/leket-smoke.sh`, the launcher setup wrote (it wraps `runuser` as the setup's test user, default `cloudtest`, running `node test/smoke/smoke.mjs` in setup's unprivileged snapshot of this exact tree). Chromium refuses a root sandbox and smoke.mjs passes no `--no-sandbox`, so root cannot run the smoke; the smoke needs no node_modules (it imports only node builtins and repo files), and the snapshot carries exactly HEAD's tracked files (setup's `smoke tree:` line names the commit; this repo keeps no .gitattributes, so git archive's export-time rewriting cannot apply). Its Chromium is the pinned, sha256-checked Chrome for Testing build (156.0.8078.4, revision 1248 — the build ci.yml's playwright@1.64.1 smoke validates), found through PLAYWRIGHT_BROWSERS_PATH in the user env file. The smoke takes minutes (CI allows the smoke 15; this spec bounds it just under); the unit tier short-circuits it — run the smoke only when the unit rc is 0.

1. After Step 0, in ONE Bash call (timeout 600000 ms): wipe the run directory, capture the commit, run the unit tier:

   `rm -rf /tmp/leket-run && mkdir -p /tmp/leket-run && git rev-parse HEAD > /tmp/leket-run/head.txt && . /tmp/cloud-env.sh && timeout 540 npm test > /tmp/leket-run/unit.out 2>&1; echo rc=$? > /tmp/leket-run/unit.rc`

   The inner `timeout 540` bounds a hung suite under the Bash call's own cap, so `/tmp/leket-run/unit.rc` always appears (rc 124 = the inner timeout fired). If the Bash call itself times out before that, run `pgrep -a -f '[n]ode --test|[n]pm test'` — the bracket form is required: a plain pattern would match your own wrapper shell's command line (it carries the pattern text; pgrep -f matches it and pgrep does not exclude its parent, so an unfiltered pgrep always reports "alive"). If a real suite process is alive (a `node --test` or `npm test` line), do not start another; poll `/tmp/leket-run/unit.rc` at most 5 times, 2 minutes apart, then treat it as the nothing-running case. Only if nothing matched, remove the run directory's `unit.out` and `unit.rc` and rerun in the background with the rc capture INSIDE the quoted `bash -c` (an `echo rc=$?` outside it would record the rc of `&`, always 0), then poll `/tmp/leket-run/unit.rc` every 2 minutes:

   `nohup bash -c 'git rev-parse HEAD > /tmp/leket-run/head.txt; . /tmp/cloud-env.sh && timeout 540 npm test; echo rc=$? > /tmp/leket-run/unit.rc' >/tmp/leket-run/unit.out 2>&1 &`

   (the retry re-pins `head.txt` first, so the verdict's commit identity always names the checkout the unit tier actually ran in.)

1b. Only when `/tmp/leket-run/unit.rc` says `rc=0` AND `/var/lib/leket-cloud-smoke/leket-smoke.sh` exists: run the smoke through the launcher in one Bash call (timeout 960000 ms; the inner `timeout --kill-after=15 870` bounds the smoke at 14m30s, just under CI's 15-minute allowance):

   `timeout --kill-after=15 870 bash /var/lib/leket-cloud-smoke/leket-smoke.sh > /tmp/leket-run/smoke.out 2>&1; echo rc=$? > /tmp/leket-run/smoke.rc`

   (rc 124 = the inner timeout fired.) The redirect is yours (root's), so the smoke user never needs write access to the run directory. If the Bash call itself times out, `pgrep -a -f '[s]moke.mjs|[c]hrome-linux64'` with the same bracket rule; if a smoke process is alive, do not start another — poll `/tmp/leket-run/smoke.rc` at most 5 times, 2 minutes apart. Only if nothing matched, remove the run directory's `smoke.out` and `smoke.rc` and rerun in the background, rc capture inside the quoted `bash -c`:

   `nohup bash -c 'timeout --kill-after=15 870 bash /var/lib/leket-cloud-smoke/leket-smoke.sh; echo rc=$? > /tmp/leket-run/smoke.rc' >/tmp/leket-run/smoke.out 2>&1 &`

   If `/var/lib/leket-cloud-smoke/leket-smoke.sh` does NOT exist, the browser tier failed at setup: write `echo 'rc=1 (no smoke tier — the FAILED lines in /tmp/cloud-setup.out say why)' > /tmp/leket-run/smoke.rc`, run no smoke, and CONTINUE at step 2 so the verdict records the failure. Never run the smoke as root or with a hand-written command instead of the launcher.

2. The combined verdict the gate reads — in ONE Bash call, from the checkout root:

   `ur=$(cat /tmp/leket-run/unit.rc 2>/dev/null || echo MISSING); sr=$(cat /tmp/leket-run/smoke.rc 2>/dev/null || echo MISSING); hd=$(cat /tmp/leket-run/head.txt 2>/dev/null || echo MISSING); st=$(sed -n 's/^smoke tree: //p' /tmp/cloud-setup.out | head -n1); { [ "$ur" = rc=0 ] && [ "$sr" = rc=0 ] && [ -n "$st" ] && [ "$st" = "$hd" ]; } && echo rc=0 > /tmp/leket-run/suite.rc || echo "rc=1 (unit: $ur; smoke: $sr; smoke tree: ${st:-MISSING}; head: $hd)" > /tmp/leket-run/suite.rc; cat /tmp/leket-run/suite.rc`

   `/tmp/leket-run/suite.rc` is the file the push-gate's `cloud-test record` reads: rc=0 only when both tiers are green AND setup's snapshot commit (`smoke tree:`) equals the commit the unit tier ran on (`head.txt`). A mismatch fails the run — it is not a report line.

3. Full logs of the failing parts: with a non-zero `/tmp/leket-run/unit.rc`, `/tmp/leket-run/unit.out` ends with an `✖ failing tests:` section. Each failing test names its file either in a `test at <path>:<line>:<col>` line, or — when a file failed before any test registered (a top-level import throw) — as a line beginning `✖ <path>` directly. Collect the DISTINCT `<path>` values from BOTH forms (strip a trailing `:<line>:<col>`; paths are relative to the checkout root, e.g. `test/zip.test.js`). For each, run that file alone in one Bash call — `mkdir -p /tmp/leket-run/probes` done once, `<basename>` means the file name with directories stripped (`zip.test.js`, not `test/zip.test.js`), one at a time:

   `timeout 600 bash -c '. /tmp/cloud-env.sh && node --test <path>' > /tmp/leket-run/probes/<basename>.out 2>&1; echo "rc=$?" >> /tmp/leket-run/probes/<basename>.out`

   With a red `/tmp/leket-run/smoke.rc` (and a green unit tier), rerun the smoke through the launcher the same way — one Bash call, `mkdir -p /tmp/leket-run/probes` done once here — into `/tmp/leket-run/probes/smoke.out 2>&1` with its rc appended, so the smoke's own failure lines are in the results. With both green, skip this step (and then the probes directory does not exist — step 4 handles that).

4. In ONE Bash call, copy the results (the probes branch is an `if`, so a green run with no probes directory still reaches host.txt):

   `mkdir -p @RESULTS@; for f in cloud-setup.out head.txt unit.out unit.rc smoke.out smoke.rc suite.rc; do if [ -f "/tmp/leket-run/$f" ]; then cp "/tmp/leket-run/$f" @RESULTS@/; elif [ "$f" = cloud-setup.out ] && [ -f "/tmp/$f" ]; then cp "/tmp/$f" @RESULTS@/; else echo "MISSING: $f (that step never ran)" | tee -a @RESULTS@/missing.txt; fi; done; if [ -d /tmp/leket-run/probes ]; then cp -r /tmp/leket-run/probes @RESULTS@/; fi; { nproc; free -g; uname -a; } > @RESULTS@/host.txt`

   `head.txt` was written in step 1, before anything ran: it is the commit the unit tier ran on. `cloud-setup.out` sits at `/tmp/cloud-setup.out` (setup's own path) and is the ONLY file with a `/tmp` fallback — a verdict, tier log, or rc file from a previous run must never be delivered as this run's, so everything else comes from the run directory or is MISSING. The unit tier ran in this checkout at head.txt; the smoke ran in setup's snapshot of the same commit — step 2 already failed the run if the two commits differ.

5. `git add @RESULTS@ && git commit -m "cloud-test: suite output"`, then push the branch. The push target is the `cloud-test/*` scratch branch you were started on (never `main`). Commit identity and push authentication are the claude CLI's own on this VM — the dispatcher's prompt carries the Delivery section with the same rules (commit on the started branch, push to origin, open no PR). The pushed files are the deliverable: the driver reads them from git, not from your report.

6. In the report, give: the unit rc and node --test's summary lines (`ℹ tests N`, `ℹ pass N`, `ℹ fail N`, `ℹ cancelled N`); the smoke rc and the last 5 lines of smoke.out (its per-scenario lines say what ran); the `smoke tree:` commit and whether it matched head.txt; every `MISSING` (setup or step 4), `install FAILED`, `npm ci FAILED`, `oracle warmup FAILED`, `test user FAILED`, or `VERSION PROBLEM` line verbatim; the name of each failing test file probed in step 3. Do not analyse the failures.
