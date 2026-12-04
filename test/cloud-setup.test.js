// Pins the cloud setup's pure parts (TASK-218 round 2 low, landed with the 12-02 browser
// tier): the node-major floor check and the exact env-file renders. The test sources
// .claude/cloud/setup.sh in lib mode — LEKET_CLOUD_SETUP_LIB=1, handled by a guard that
// sits before every effectful line (the cd, the hostname refusal, downloads) — so what
// runs here is a few function definitions, never downloads, apt, or a user creation.
// One test executes the real script instead (#323 r1): the env-file guard refusal,
// which exits before anything effectful; CLOUD_SETUP_LOCAL_HOST is pinned on every
// call there, so even a regressed guard stops at the hostname refusal instead of
// running the setup body on a VM.
// Sourcing through `bash -c` is also the seam's own pin: $0 is garbage in that context,
// so a guard moved below the `cd` fails right here.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { hostname } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SETUP = join(dirname(fileURLToPath(import.meta.url)), "..", ".claude", "cloud", "setup.sh");

// setup.sh's own path assignments, grepped from the source (#306 tie): the launcher
// test derives its path arguments from these, so it cannot drift from what setup.sh
// actually writes. (Council round 1: the captures reach bash as arguments, never
// interpolated shell text — a future assignment carrying shell syntax fails an
// assertion instead of changing how the test command parses.)
const src = readFileSync(SETUP, "utf8");
const tbase = src.match(/^tbase=(\S+)$/m)?.[1];
const uenv = src.match(/^uenv=\$tbase\/(\S+)$/m)?.[1];

function lib(expr, ...args) {
  // a fresh bash per call; set -u mirrors setup.sh's own strictness; the setup path
  // rides $1 and the caller's arguments follow it (shift'ed into place after the
  // source), so they arrive as data
  return execFileSync("bash", ["-c", `set -u; export LEKET_CLOUD_SETUP_LIB=1; source "$1" || exit 1; shift; ${expr}`, "bash", SETUP, ...args], { encoding: "utf8" });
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

test("setup.sh's stale-state guards are present (presence pins; the VM run is the behavior check)", () => {
  // #306: the rerun / stale-status / failed-validation paths sit past the lib guard,
  // so this seam cannot execute them — these pins red when a guard line is edited
  // away, and say nothing about control flow. The VM run exercises the happy path and
  // real reruns (a VM's second and later runs take the rerun branch for real); the
  // failure paths run only when a failure happens, and no assertion here covers them
  // (council round 1: do not count this file, or a green VM run, as
  // failed-validation coverage).
  // a failed node provision must remove a stale root env file (suite.md step 1
  // sources it unconditionally, so a survivor from an earlier run would be sourced);
  // presence pin: moving it off that path, or leaving it only in a comment, passes
  assert.ok(src.includes('rm -f "$envf"'), "stale env file dropped on provision failure (presence pin)");
  // the rerun branch: a provisioned prefix already carrying the pinned version wins
  // over PATH, so a re-run cannot rewrite the env file without the PATH export;
  // presence pin: the branch body and its reachability are not checked
  assert.ok(src.includes('if [ "$have" = "$nver" ]; then'), "provisioned-prefix-wins branch (presence pin)");
  // the stale-state cleanup, verbatim, at tier start AND inside user_fail — call
  // sites only; the helper's operands get behavioral coverage in the
  // leket_drop_tier_state test below
  const call = 'leket_drop_tier_state "$tbase" /tmp/leket-smoke.sh /tmp/cloud-env.sh.user';
  assert.equal(src.split(call).length - 1, 2, "stale-state cleanup called at tier start and in user_fail");
  // the .cft work dir (a ~150 MB zip left by a failed download) is swept after the
  // branch that creates it — this pin catches removal of the sweep line or a hoist
  // above the creation; moving the sweep inside the branch would still pass
  // (presence and order only, not nesting — council round 1)
  const made = src.indexOf('work=$(mktemp -d "$bdir/.cft.XXXXXX")');
  const swept = src.indexOf('[ -z "${work:-}" ] || rm -rf -- "$work"');
  assert.ok(made !== -1, "cft work dir created under bdir (presence pin)");
  assert.ok(swept > made, "cft work dir swept after creation (order pin)");
});

test("leket_drop_tier_state removes signals, staging temps and legacy paths, nothing else", () => {
  // behavioral (council round 1): the real helper against a fake tier base and fake
  // legacy paths — no VM, no root, no real /tmp tier names. A symlink parked AT the
  // launcher name must be unlinked, not followed. One checked scratch dir holds the
  // whole fixture and the trap is registered immediately (#323 r1: an unchecked
  // mktemp used to leave the fixture writing root-relative paths on failure), and
  // the helper's rc is load-bearing (|| exit 12), not just inferred from the
  // postconditions.
  lib(`scratch=$(mktemp -d) || exit 10; trap 'rm -rf -- "$scratch"' EXIT; b=$scratch/tier; t=$scratch/target; legacy=$scratch/legacy-env; mkdir -- "$b" || exit 11; touch -- "$t" "$legacy" "$b/env.user" "$b/.env.abc123" "$b/.launcher.xyz789" "$b/keep.txt" "$b/env.user2" || exit 11; ln -s -- "$t" "$b/leket-smoke.sh" || exit 11; leket_drop_tier_state "$b" "$legacy" || exit 12; for f in env.user .env.abc123 .launcher.xyz789; do [ ! -e "$b/$f" ] || exit 3; done; [ -e "$b/keep.txt" ] || exit 4; [ -e "$b/env.user2" ] || exit 5; [ ! -e "$legacy" ] || exit 6; [ -e "$t" ] || exit 7; [ -L "$b/leket-smoke.sh" ] && exit 8; [ ! -e "$b/leket-smoke.sh" ] || exit 9`);
  // an empty base and a never-existing legacy path: unmatched globs pass through
  // literally and rm -f stays silent — a second, clean call must succeed
  lib(`scratch=$(mktemp -d) || exit 10; trap 'rm -rf -- "$scratch"' EXIT; leket_drop_tier_state "$scratch/empty" "$scratch/never-existed"`);
});

test("the env-file guard refuses tier-reserved paths before the hostname check", () => {
  // #323 r1 low: the guard had no coverage. Behavioral on the real script — every
  // refusal here exits at the guard, before the hostname case, so the Deck can run
  // this. CLOUD_SETUP_LOCAL_HOST is pinned to this machine on EVERY call: if the
  // guard ever regresses, these cases fall through to the hostname refusal (exit 2)
  // here instead of running the setup body on a VM.
  const run = (envf) => {
    // a minimal environment, not process.env: nothing inherited can run ahead of the
    // guards (BASH_ENV would be sourced by the non-interactive bash before the guard
    // line; a hostile PATH could answer `uname -n`), so the child gets a standard
    // PATH and the two knobs, nothing else
    const env = { PATH: "/usr/local/bin:/usr/bin:/bin", CLOUD_SETUP_LOCAL_HOST: hostname() };
    if (envf !== undefined) env.CLOUD_ENV_FILE = envf;
    try {
      execFileSync("bash", [SETUP], { encoding: "utf8", env });
      return { status: 0, stderr: "" };
    } catch (err) {
      return { status: err.status, stderr: err.stderr };
    }
  };
  // the two legacy /tmp names, the exact base itself (a distinct case branch from
  // "$tbase"/*), a swept staging-glob name (the council medium's failure), and inside
  // the snapshot the tier rm -rf's — all one refusal
  for (const envf of ["/tmp/leket-smoke.sh", "/tmp/cloud-env.sh.user", tbase, `${tbase}/.env.root`, `${tbase}/repo/env.sh`]) {
    const r = run(envf);
    assert.equal(r.status, 1, `exit 1 for the reserved path ${envf}`);
    assert.match(r.stderr, /tier-reserved path/, `refusal line for ${envf}`);
  }
  // positive controls: each passes the guard and the run proceeds exactly to the
  // hostname refusal — the guard is not a blanket exit 1. The second one is a
  // SIBLING of the base (same prefix, not inside it): it catches a `"$tbase"*`
  // regression, where the missing slash would swallow same-prefix names.
  const ok = run("/tmp/cloud-env.sh");
  assert.equal(ok.status, 2, "the default env file passes the guard; the hostname refusal follows");
  assert.match(ok.stderr, /refusing on the Deck/);
  assert.doesNotMatch(ok.stderr, /tier-reserved/);
  // with CLOUD_ENV_FILE absent entirely: the defaulting expression itself
  const okDefault = run();
  assert.equal(okDefault.status, 2, "with no CLOUD_ENV_FILE the default path passes the guard");
  assert.doesNotMatch(okDefault.stderr, /tier-reserved/);
  const sib = run(`${tbase}-sibling/env.sh`);
  assert.equal(sib.status, 2, "a sibling of the tier base passes the guard");
  assert.doesNotMatch(sib.stderr, /tier-reserved/);
});

test("launcher render: the exact command the smoke runs through", () => {
  assert.equal(
    lib('leket_render_launcher "$@"', "cloudtest", `${tbase}/repo`, `${tbase}/${uenv}`),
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
  // HEAD's full tree listing is what git archive reads; ls-files reads the index and
  // stays as the early warning for a staged-but-uncommitted .gitattributes. Positive
  // control first (council round 1): the emptiness claims below are only evidence if
  // the same listings match files that exist.
  const tree = execFileSync("git", ["-C", repo, "ls-tree", "-r", "-z", "--name-only", "HEAD"], { encoding: "utf8" }).split("\0");
  assert.ok(tree.includes("package.json"), "the ls-tree listing matches tracked files");
  assert.ok(
    execFileSync("git", ["-C", repo, "ls-files", "*.json"], { encoding: "utf8" }).split("\n").includes("package.json"),
    "the ls-files glob form matches tracked files",
  );
  assert.ok(!tree.some((p) => p === ".gitattributes" || p.endsWith("/.gitattributes")), "no .gitattributes at any depth in HEAD's tree");
  assert.throws(() => execFileSync("git", ["-C", repo, "cat-file", "-e", "HEAD:.gitattributes"]));
  assert.equal(execFileSync("git", ["-C", repo, "ls-files", "*.gitattributes"], { encoding: "utf8" }), "");
});
