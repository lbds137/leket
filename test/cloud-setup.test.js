// Pins the cloud setup's pure parts (TASK-218 round 2 low, landed with the 12-02 browser
// tier): the node-major floor check and the exact env-file renders. The test sources
// .claude/cloud/setup.sh in lib mode — LEKET_CLOUD_SETUP_LIB=1, handled by a guard that
// sits before every effectful line (the cd, the hostname refusal, downloads) — so what
// runs here is a few function definitions, never downloads, apt, or a user creation.
// Sourcing through `bash -c` is also the seam's own pin: $0 is garbage in that context,
// so a guard moved below the `cd` fails right here.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SETUP = join(dirname(fileURLToPath(import.meta.url)), "..", ".claude", "cloud", "setup.sh");

// setup.sh's own path assignments, grepped from the source (#306 tie): the launcher
// and user-env tests derive their path literals from these, so they cannot drift
// from what setup.sh actually writes.
const src = readFileSync(SETUP, "utf8");
const tbase = src.match(/^tbase=(\S+)$/m)?.[1];
const uenv = src.match(/^uenv=\$tbase\/(\S+)$/m)?.[1];

function lib(expr) {
  // a fresh bash per call; set -u mirrors setup.sh's own strictness; the path rides $1,
  // never an interpolation into the sourced text
  return execFileSync("bash", ["-c", `set -u; export LEKET_CLOUD_SETUP_LIB=1; source "$1" || exit 1; ${expr}`, "bash", SETUP], { encoding: "utf8" });
}

test("cloud setup parses", () => {
  execFileSync("bash", ["-n", SETUP]);
});

test("node version parser (the floor check's input)", () => {
  assert.equal(lib('leket_node_major v24.21.0').trim(), "24");
  assert.equal(lib('leket_node_major v22.23.5').trim(), "22"); // the image that broke the suite
  assert.equal(lib('leket_node_major v10.4.1').trim(), "10");
  // no minor: the check rejects it, as it always has (a bare "v24" never matched)
  assert.equal(lib('leket_node_major v24').trim(), "");
  assert.equal(lib('leket_node_major garbage').trim(), "");
  assert.equal(lib('leket_node_major ""').trim(), "");
});

test("root env file: provisioned node renders the PATH export", () => {
  assert.equal(
    lib(`leket_render_root_env 'export PATH="/usr/local/lib/leket-cloud-node24/bin:$PATH"'`),
    "# written by .claude/cloud/setup.sh; source before running repo tools\n" +
      'export PATH="/usr/local/lib/leket-cloud-node24/bin:$PATH"\n',
  );
});

test("root env file: no provision renders the comment-only file", () => {
  // the file still exists so step 1's `. /tmp/cloud-env.sh &&` stays uniform
  assert.equal(
    lib('leket_render_root_env ""'),
    "# written by .claude/cloud/setup.sh; source before running repo tools\n",
  );
});

test("user env file: browser dir, pinned chrome, PATH filter, optional node line", () => {
  assert.equal(
    lib('leket_render_user_env "" /var/lib/leket-cloud-smoke/pw-browsers cloudtest /var/lib/leket-cloud-smoke/pw-browsers/chromium-1248/chrome-linux64/chrome'),
    "# written by .claude/cloud/setup.sh for cloudtest; source before running repo tools\n" +
      "export PLAYWRIGHT_BROWSERS_PATH=/var/lib/leket-cloud-smoke/pw-browsers\n" +
      "export LEKET_CHROME=/var/lib/leket-cloud-smoke/pw-browsers/chromium-1248/chrome-linux64/chrome\n" +
      '_p=; IFS=: read -ra _ds <<< "$PATH"; for _d in "${_ds[@]}"; do [ -n "$_d" ] && [ -x "$_d" ] && _p="${_p:+$_p:}$_d"; done; PATH=$_p; unset _p _d _ds\n',
  );
  assert.equal(
    lib(`leket_render_user_env 'export PATH="/usr/local/lib/leket-cloud-node24/bin:$PATH"' /var/lib/leket-cloud-smoke/pw-browsers cloudtest /var/lib/leket-cloud-smoke/pw-browsers/chromium-1248/chrome-linux64/chrome`)
      .split("\n")[1],
    'export PATH="/usr/local/lib/leket-cloud-node24/bin:$PATH"',
  );
});

test("the user env path the launcher test names is the one setup.sh assigns", () => {
  // #306 tie: the launcher render test used to pass the env.user path by hand; these
  // asserts pin the grepped assignments to that literal, so a setup.sh-side move
  // reds here and in the launcher test below instead of drifting apart silently.
  assert.equal(tbase, "/var/lib/leket-cloud-smoke");
  assert.equal(uenv, "env.user");
  assert.equal(`${tbase}/${uenv}`, "/var/lib/leket-cloud-smoke/env.user");
});

test("setup.sh's stale-state guards are present (line pins; the VM run is the behavior check)", () => {
  // #306: the rerun / stale-status / failed-validation paths sit past the lib guard,
  // so this seam cannot execute them — these pins red when a guard line is edited
  // away, and say nothing about control flow. The behavioral check is the VM run
  // itself: every cloud-test run executes setup for real, and its cloud-setup.out
  // lands in the run's results.
  // a failed node provision must remove a stale root env file (suite.md step 1
  // sources it unconditionally, so a survivor from an earlier run would be sourced)
  assert.ok(src.includes('rm -f "$envf"'), "stale env file dropped on provision failure");
  // the rerun branch: a provisioned prefix already carrying the pinned version wins
  // over PATH, so a re-run cannot rewrite the env file without the PATH export and
  // silently revert later steps to the image's node
  assert.ok(src.includes('if [ "$have" = "$nver" ]; then'), "provisioned-prefix-wins branch");
  // the stale-state rm, verbatim, at tier start AND inside user_fail: the previous
  // run's launcher and user env, the legacy /tmp addresses (migration), and the
  // staging temps a crash mid-setup could leave in the /var/lib $tbase
  const drop = 'rm -f "$launcher" /tmp/leket-smoke.sh "$uenv" /tmp/cloud-env.sh.user "$tbase"/.env.* "$tbase"/.launcher.*';
  assert.equal(src.split(drop).length - 1, 2, "stale-state rm at tier start and in user_fail");
  // the .cft work dir (a ~150 MB zip left by a failed download) is swept after the
  // branch that creates it, not inside it
  const made = src.indexOf('work=$(mktemp -d "$bdir/.cft.XXXXXX")');
  const swept = src.indexOf('[ -z "${work:-}" ] || rm -rf -- "$work"');
  assert.ok(made !== -1, "cft work dir created under bdir");
  assert.ok(swept > made, "cft work dir swept after creation");
});

test("launcher render: the exact command the smoke runs through", () => {
  assert.equal(
    lib(`leket_render_launcher cloudtest ${tbase}/repo ${tbase}/${uenv}`),
    "# written by .claude/cloud/setup.sh; the run's smoke step goes through this launcher\n" +
      "runuser -u cloudtest -- bash -c cd\\ /var/lib/leket-cloud-smoke/repo\\ \\&\\&\\ .\\ /var/lib/leket-cloud-smoke/env.user\\ \\&\\&\\ node\\ test/smoke/smoke.mjs\n",
  );
});

test("no .gitattributes anywhere tracked (the smoke snapshot's exact-tracked-files claim rides on it)", () => {
  // setup.sh snapshots HEAD with `git archive`, which honors export-ignore and
  // export-subst — either would silently break suite.md's "the snapshot carries
  // exactly HEAD's tracked files" (a nested .gitattributes counts too). This repo
  // deliberately keeps none; adding one means revisiting that claim (and this
  // tripwire) first. The root comes from rev-parse --show-toplevel — join(SETUP, "..")
  // stops at .claude, and a pathspec given to git -C .claude would match inside
  // .claude only. The rev-parse HEAD first: outside a git repo the throws-assertions
  // below would pass without checking anything.
  const repo = execFileSync("git", ["-C", join(SETUP, "..", ".."), "rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
  execFileSync("git", ["-C", repo, "rev-parse", "HEAD"]);
  // positive control (#306 low): the emptiness claims below are only evidence if this
  // exact invocation shape — git -C <root>, glob pathspec — matches files that exist
  assert.ok(
    execFileSync("git", ["-C", repo, "ls-files", "*.json"], { encoding: "utf8" }).split("\n").includes("package.json"),
    "the ls-files glob form matches tracked files",
  );
  assert.throws(() => execFileSync("git", ["-C", repo, "cat-file", "-e", "HEAD:.gitattributes"]));
  assert.equal(execFileSync("git", ["-C", repo, "ls-files", "*.gitattributes"], { encoding: "utf8" }), "");
});
