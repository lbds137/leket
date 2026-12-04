// Pins the cloud setup's pure parts (TASK-218 round 2 low, landed with the 12-02 browser
// tier): the node-major floor check and the exact env-file renders. The test sources
// .claude/cloud/setup.sh in lib mode — LEKET_CLOUD_SETUP_LIB=1, handled by a guard that
// sits before every effectful line (the cd, the two refusals, the stop fence, downloads)
// — so what
// runs here is a few function definitions, never downloads, apt, or a user creation.
// One test executes the real script instead (#323 r1): the env-file guard refusal,
// which exits before anything effectful; CLOUD_SETUP_LOCAL_HOST and CLOUD_SETUP_STOP
// are pinned on every call there, so even a regressed guard or hostname refusal stops
// at a refusal or the stop knob instead of running the setup body on a VM.
// Sourcing through `bash -c` is also the seam's own pin: $0 is garbage in that context,
// so a guard moved below the `cd` fails right here.
import { execFileSync } from "node:child_process";
import { accessSync, constants, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync, lstatSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { hostname, tmpdir } from "node:os";
import { basename, delimiter, dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SETUP = join(dirname(fileURLToPath(import.meta.url)), "..", ".claude", "cloud", "setup.sh");

// Tools are resolved once and passed ABSOLUTELY: node looks execFileSync's file up
// through options.env.PATH, and run() hands its child a fixture PATH — so with bare
// names, which binary the child found (and whether err.status is set at all when it is
// missing) would depend on the sandboxed PATH instead of the host. The canonical
// system dirs come FIRST, ahead of the parent PATH: a CI image can front-run its own
// tool dir (this suite's VM image carries its python3 and unzip in /usr/local/bin),
// and a fixture wants the standard binary, not the image's front-running one. Empty
// and relative PATH entries are skipped on purpose: POSIX reads an empty one as the
// current directory, and a relative one would resolve tools from whatever cwd the
// suite inherits — exactly what this suite must not do.
// Unresolved names throw at import with a clear line — every test here needs bash, and
// the guard tests need uname and realpath.
function findTool(name) {
  for (const dir of ["/usr/bin", "/bin", ...(process.env.PATH ?? "").split(delimiter)]) {
    if (!dir || !isAbsolute(dir)) continue;
    const p = resolve(dir, name);
    try {
      if (!statSync(p).isFile()) continue;
      accessSync(p, constants.X_OK);
      return p;
    } catch {}
  }
  throw new Error(`cloud-setup tests: no executable ${name} on the parent PATH`);
}

const BASH = findTool("bash");
const UNAME = findTool("uname");
const REALPATH = findTool("realpath");
const DIRNAME = findTool("dirname");

// The fixture PATH: a throwaway dir whose only entries are symlinks to uname, realpath
// and dirname. Every run() child gets this and nothing else as its PATH, so a run that
// slips past both refusals cannot find curl, wget, apt-get, npm or node — the setup
// body fails closed at its node provision (exit 1) instead of touching the host. The
// absolute provisioned-node probe is defused the same way: run() points
// CLOUD_NODE_PREFIX inside the fixture, where no node exists. This containment holds
// on any host; the CLOUD_SETUP_STOP fence is the behavior under test, never the
// containment. dirname is load-bearing, not decorative: the script's step one makes a
// failed dirname fatal, so a fixture without it would red every run here at the cd.
const FIXTURE = mkdtempSync(join(tmpdir(), "leket-cloud-setup-"));
symlinkSync(UNAME, join(FIXTURE, "uname"));
symlinkSync(REALPATH, join(FIXTURE, "realpath"));
symlinkSync(DIRNAME, join(FIXTURE, "dirname"));
symlinkSync(findTool("rm"), join(FIXTURE, "rm"));   // rm joins because the body's failure paths DROP the env file with rm -f; it provisions nothing
process.on("exit", () => {
  try {
    rmSync(FIXTURE, { recursive: true, force: true });
  } catch {}
});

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
  return execFileSync(BASH, ["-c", `set -u; export LEKET_CLOUD_SETUP_LIB=1; source "$1" || exit 1; shift; ${expr}`, "bash", SETUP, ...args], { encoding: "utf8" });
}

// Executes the real setup.sh and returns { status, stdout, stderr }: the guard test's
// refusal cases and the CLOUD_SETUP_STOP fence test both run it.
const run = (envf, over = {}) => {
  // A fixture environment, not process.env: nothing inherited can run ahead of the
  // guards (BASH_ENV would be sourced by the non-interactive bash before the guard
  // line), so the child gets the fixture PATH (uname, realpath and dirname only, see
  // FIXTURE), the knobs, nothing else. CLOUD_SETUP_STOP rides every call as the second fence:
  // if the hostname refusal ever stops matching, the body stops at the knob's exit 3
  // instead of running — and if the knob itself regresses, the FIXTURE paragraph
  // above is the containment that keeps the body harmless. CLOUD_NODE_PREFIX moves
  // the absolute provisioned-node probe inside the fixture for the same reason.
  const env = {
    PATH: FIXTURE,
    CLOUD_SETUP_LOCAL_HOST: hostname(),
    CLOUD_SETUP_STOP: "1",
    CLOUD_NODE_PREFIX: join(FIXTURE, "nodeprefix"),
    ...over,
  };
  if (envf !== undefined) env.CLOUD_ENV_FILE = envf;
  try {
    // stdout AND stderr pipe back (captured, not echoed): every refusal here is an
    // expected, handled failure, and the default stdio prints the child's stderr to
    // the parent's on top of the capture; the fence test asserts stdout empty, which
    // needs the capture to exist at all.
    execFileSync(BASH, [SETUP], { encoding: "utf8", env, stdio: ["ignore", "pipe", "pipe"] });
    return { status: 0, stdout: "", stderr: "" };
  } catch (err) {
    return { status: err.status, stdout: err.stdout, stderr: err.stderr };
  }
};

test("cloud setup parses", () => {
  execFileSync(BASH, ["-n", SETUP]);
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

test("node PATH line quotes the prefix as shell data", () => {
  // the line is sourced later: the prefix must arrive %q-quoted (data), while "$PATH"
  // stays expansion. A plain prefix pins the exact current bytes; the space and
  // dollar prefixes pin the quoting that keeps a knob value from meaning anything
  // else at source time.
  assert.equal(lib('leket_node_path_line /usr/local/lib/leket-cloud-node24'), 'export PATH=/usr/local/lib/leket-cloud-node24/bin:"$PATH"\n');
  assert.equal(lib(`leket_node_path_line '/opt/we ird'`), 'export PATH=/opt/we\\ ird/bin:"$PATH"\n');
  assert.equal(lib(`leket_node_path_line '/opt/wei$rd'`), 'export PATH=/opt/wei\\$rd/bin:"$PATH"\n');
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
  assert.ok(src.includes('rm -f -- "$envf"'), "stale env file dropped on provision failure (presence pin)");
  // the rerun branch: a provisioned prefix already carrying the pinned version wins
  // over PATH, so a re-run cannot rewrite the env file without the PATH export;
  // presence pin: the branch body and its reachability are not checked
  assert.ok(src.includes('&& [ "$have" = "$nver" ]; then'), "provisioned-prefix-wins branch (presence pin)");
  // the stale-state cleanup, verbatim, at tier start AND inside user_fail — call
  // sites only; the helper's operands get behavioral coverage in the
  // leket_drop_tier_state test below
  const call = 'leket_drop_tier_state "$tbase" /tmp/leket-smoke.sh /tmp/cloud-env.sh.user';
  assert.equal(src.split(call).length - 1, 2, "stale-state cleanup called at tier start and in user_fail");
  // the .cft work dir (a ~150 MB zip left by a failed download) is swept after the
  // branch that creates it — this pin catches removal of the sweep line or a hoist
  // above the creation; moving the sweep inside the branch would still pass
  // (presence and order only, not nesting — council round 1)
  const made = src.indexOf('cft_work=$(mktemp -d "$bdir/.cft.XXXXXX")');
  const swept = src.indexOf('[ -z "${cft_work:-}" ] || rm -rf -- "$cft_work"');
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
  // the two legacy /tmp names, the exact base itself (a distinct case branch from
  // "$tbase"/*), a swept staging-glob name (the council medium's failure), and inside
  // the snapshot the tier rm -rf's — all one refusal — plus the spellings the old
  // textual case let through: .., // and /./ forms that land inside the tier tree
  // canonicalize into the same refusal. The LAST entry resolves OUTSIDE the tier and
  // is still refused — the raw case declines any spelling starting with the base's
  // prefix, over-refusal in the safe direction, pinned here as deliberate.
  for (const envf of [
    "/tmp/leket-smoke.sh",
    "/tmp/cloud-env.sh.user",
    tbase,
    `${tbase}/.env.root`,
    `${tbase}/repo/env.sh`,
    `${tbase}/../leket-cloud-smoke/.env.root`,
    `//var/lib/leket-cloud-smoke/repo/env.sh`,
    `/var/lib/./leket-cloud-smoke/.env.root`,
    `${tbase}/../elsewhere/env.sh`,
  ]) {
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
  // a relative knob spelling: canonicalizes against the run's real cwd. This pins the
  // pass only while the checkout sits outside the tier tree (the run's cwd is the repo
  // root, per the cd above): a checkout under the tier base itself would
  // canonicalize the relative spelling into a reserved refusal. The fixture
  // carries dirname, so the script's cd to the repo root runs exactly as in
  // production instead of silently landing wherever an empty substitution points.
  // Passing here is itself the cwd proof: the cd is fatal on failure and dirname
  // rides the fixture, so status 2 means the run reached the hostname case from the
  // repo root.
  const rel = run("cloud-env.sh");
  assert.equal(rel.status, 2, "a relative CLOUD_ENV_FILE passes the guard");
  assert.doesNotMatch(rel.stderr, /tier-reserved/);
  // the alias through a REAL symlinked parent: a link spelled as the base's own
  // parent canonicalizes into the reserved tree, which only the canonical case (not
  // the raw spelling) can see — the exact case a lexical-only normalizer would miss
  const alias = mkdtempSync(join(tmpdir(), "leket-cloud-alias-"));
  try {
    symlinkSync("/var/lib", join(alias, "lib"));
    const aliased = run(join(alias, "lib", "leket-cloud-smoke", "env.sh"));
    assert.equal(aliased.status, 1, "a spelling through a symlinked parent of the base refuses");
    assert.match(aliased.stderr, /tier-reserved path/);
  } finally {
    rmSync(alias, { recursive: true, force: true });
  }
  // the ENTRY view the rename would replace, against fixture paths only — no host
  // /tmp or /var/lib is touched (the predicate helper takes the reserved names as
  // arguments). A symlink planted AT a fixture reserved name points outside; the
  // /./-form spelling passes the raw view and resolves through the final symlink in
  // the canonical view — only the entry view (canonical parent + original basename)
  // sees the reserved name. The loop above pins the production wiring (the real
  // tbase/tc/tmpc reach the real guard, non-mutatingly); this test owns the mechanism.
  const fdir = mkdtempSync(join(tmpdir(), "leket-cloud-entry-"));
  try {
    const fbase = join(fdir, "tierbase");
    const ftmp = join(fdir, "tmpc");
    mkdirSync(fbase, { recursive: true });
    mkdirSync(ftmp, { recursive: true });
    writeFileSync(join(fdir, "outside-target"), "");
    symlinkSync(join(fdir, "outside-target"), join(fbase, "leket-smoke.sh"));
    const verdict = (spelling) =>
      lib('leket_envf_reserved "$1" "$2" "$3" "$4" && echo RESERVED || echo FREE', spelling, fbase, fbase, ftmp).trim();
    // the /./ spelling must reach bash un-normalized: path.join() would collapse it
    // and the assert would only re-test the raw view
    assert.equal(verdict(`${fdir}/./tierbase/leket-smoke.sh`), "RESERVED", "only the entry view sees the reserved directory entry");
    assert.equal(verdict(join(fbase, "leket-smoke.sh")), "RESERVED", "the literal reserved spelling refuses on the raw view");
    assert.equal(verdict(join(fdir, "outside-target")), "FREE", "the final symlink's target is not itself reserved");
    // a root-level spelling exercises the entry view's root-parent branch (its
    // ${1%/*} parent is empty, canonicalized to /): the answer stays FREE — every
    // reserved name carries a parent, so NO verdict can flip here (bare, /-rooted and
    // //-rooted entry spellings all match nothing reserved); this pins the branch
    // against a crash or a misparse only
    assert.equal(verdict("/leket-smoke.sh"), "FREE", "a root-level spelling answers FREE through the root-parent entry branch");
  } finally {
    rmSync(fdir, { recursive: true, force: true });
  }
});

test("the user-env node check's acceptance (leket_node_major_matches)", () => {
  // the body calls this same helper, so the decision cannot drift from the test's
  // copy of it. The pinned version itself, and another build of the same major, pass;
  // the image's node, unparseable text, empty output, and an unparseable expected
  // version all fail.
  const accepted = (have, want) => lib('leket_node_major_matches "$1" "$2" && echo yes || echo no', have, want).trim() === "yes";
  assert.equal(accepted("v24.21.0", "v24.21.0"), true, "the pinned version itself passes");
  assert.equal(accepted("v24.99.0", "v24.21.0"), true, "another CI-major build passes");
  assert.equal(accepted("v22.23.5", "v24.21.0"), false, "the image's node major fails");
  assert.equal(accepted("garbage", "v24.21.0"), false, "unparseable output fails");
  assert.equal(accepted("", "v24.21.0"), false, "empty output fails");
  assert.equal(accepted("v24.21.0", ""), false, "an unparseable expected version accepts nothing");
  assert.equal(accepted("v24.21.0", "v24"), false, "a bare-major expected version accepts nothing");
});

test("leket_install_node_prefix: replace-or-refuse rules and rollback, on a fixture tarball", () => {
  // the whole provision stanza, Deck-testable because the helper takes the tarball as
  // an argument: a fake bin/node script stands in for the pinned binary (the sha256
  // check that guards the REAL tarball runs in the body, before this helper — not
  // re-tested here). Each case pins one branch the VM run cannot show.
  const d = mkdtempSync(join(tmpdir(), "leket-cloud-install-"));
  const inst = (tgzArg, prefix, want = "v24.21.0") => {
    const out = lib('leket_install_node_prefix "$1" "$2" "$3"; echo "rc=$?"', tgzArg, prefix, want).trim();
    return { rc: Number(out.match(/rc=(\d+)$/)?.[1] ?? -1), out };
  };
  const makeTgz = (echoLine) => {
    const bin = join(d, `pkg-${echoLine.replace(/[^a-z0-9.]/gi, "-")}`, "bin");
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(bin, "node"), `#!/bin/sh\necho ${echoLine}\n`, { mode: 0o755 });
    const pkgDir = dirname(bin);
    const tgz = `${pkgDir}.tar.gz`;
    execFileSync("tar", ["-czf", tgz, "-C", d, basename(pkgDir)]);
    return tgz;
  };
  try {
    const good = makeTgz("v24.21.0");
    const fresh = join(d, "p-fresh");
    assert.equal(inst(good, fresh).rc, 0, "a fresh prefix installs");
    assert.equal(readFileSync(join(fresh, ".leket-cloud-node"), "utf8"), "v24.21.0\n", "the marker carries the pinned version");
    assert.ok(statSync(join(fresh, "bin", "node")).isFile(), "bin/node landed at the stripped path");

    const unmarked = join(d, "p-unmarked");
    mkdirSync(unmarked);
    writeFileSync(join(unmarked, "junk.txt"), "operator data");
    const unmarkedRun = inst(good, unmarked);
    assert.notEqual(unmarkedRun.rc, 0, "an unmarked directory refuses");
    assert.match(unmarkedRun.out, /refusing to replace/);
    assert.ok(existsSync(join(unmarked, "junk.txt")), "the refused directory is not deleted");

    const link = join(d, "p-link");
    symlinkSync(fresh, link); // even pointing at a MARKED directory
    const linkRun = inst(good, link);
    assert.notEqual(linkRun.rc, 0, "a symlink entry refuses whatever it points at");
    assert.match(linkRun.out, /is a symlink/);
    assert.ok(lstatSync(link).isSymbolicLink(), "the refused symlink is not replaced");

    const marked = join(d, "p-marked");
    mkdirSync(marked);
    writeFileSync(join(marked, ".leket-cloud-node"), "v24.21.0\n");
    writeFileSync(join(marked, "stale.txt"), "old install");
    assert.equal(inst(good, marked).rc, 0, "a marked directory is replaced");
    assert.ok(!existsSync(join(marked, "stale.txt")), "the old install's files are gone");
    // a target-only sentinel, absent from every fixture tarball: if a later case
    // operates through a symlink INTO this directory, only this line proves the
    // target lost nothing — a fresh install through the link would recreate the
    // version marker, but never this file
    writeFileSync(join(marked, "sentinel.txt"), "target proof");

    // the refusal must survive a trailing slash on the spelling: `[ -L "link/"` resolves
    // through and reports a directory, so the helper strips the slash before every check
    // (root sets this knob by hand; the slash is a natural typo shape)
    const link2 = join(d, "p-link2");
    symlinkSync(marked, link2); // marked, so every later check would pass
    const link2Run = inst(good, `${link2}/`);
    assert.notEqual(link2Run.rc, 0, "a symlink spelled with a trailing slash refuses too");
    assert.match(link2Run.out, /is a symlink/);

    // two trailing slashes: a single %/ strip leaves the spelling slash-terminated,
    // and -L "link//" resolves through the link exactly like "link/" — the strip must
    // take ALL of them off. The refusal must also leave the link's target untouched:
    // a spelling that slips the refusal reaches code that operates through the link.
    const link3 = join(d, "p-link3");
    symlinkSync(marked, link3); // marked, so every later check would pass
    const link3Run = inst(good, `${link3}//`);
    assert.notEqual(link3Run.rc, 0, "a symlink spelled with two trailing slashes refuses too");
    assert.match(link3Run.out, /is a symlink/);
    assert.ok(lstatSync(link3).isSymbolicLink(), "the refused symlink is not replaced");
    assert.equal(readFileSync(join(marked, "sentinel.txt"), "utf8"), "target proof", "the refusal preserves the target-only sentinel");

    const garbage = join(d, "garbage.tar.gz");
    writeFileSync(garbage, "not a tarball");
    const unpacked = join(d, "p-unpack");
    const unpackRun = inst(garbage, unpacked);
    assert.notEqual(unpackRun.rc, 0, "an unpack failure fails the install");
    assert.ok(!existsSync(unpacked), "the partial prefix this run created is removed for retryability");

    const wrong = makeTgz("v22.23.5");
    const mismatch = join(d, "p-mismatch");
    const mismatchRun = inst(wrong, mismatch);
    assert.notEqual(mismatchRun.rc, 0, "a binary reporting the wrong version fails");
    assert.match(mismatchRun.out, /does not report/);
    assert.ok(!existsSync(mismatch), "the mismatching partial prefix is removed too");

    // right stdout, wrong exit status: the acceptance needs both, or a wrapper that
    // prints the pin and fails would pass the version check here and in the body's
    // reuse probe
    const lying = makeTgz("v24.21.0; exit 3");
    const lyingDir = join(d, "p-lying");
    const lyingRun = inst(lying, lyingDir);
    assert.notEqual(lyingRun.rc, 0, "a binary that prints the pin but exits nonzero fails");
    assert.ok(!existsSync(lyingDir), "the lying binary's partial prefix is removed too");

    // A failed removal must abort the install — induced directly by stubbing rm in the
    // child, not by parent permissions: the suite runs as root on the VM, and
    // CAP_DAC_OVERRIDE writes straight through a 0o555 parent, so a chmod fixture
    // would be green here and red (install succeeds) on the cloud run.
    const rmfail = join(d, "p-rmfail");
    mkdirSync(rmfail);
    writeFileSync(join(rmfail, ".leket-cloud-node"), "v24.21.0\n");
    const rmfailRun = lib('rm() { return 1; }; leket_install_node_prefix "$1" "$2" "$3"; echo "rc=$?"', good, rmfail, "v24.21.0").trim();
    assert.match(rmfailRun, /remove the old/, "a failed removal of the old prefix aborts the install");
    assert.match(rmfailRun, /rc=1$/, "the failed removal is the install's own failure");
    assert.equal(readFileSync(join(rmfail, ".leket-cloud-node"), "utf8"), "v24.21.0\n", "the old prefix survives a failed removal");
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test("without realpath the guard degrades to the raw spelling (documented fallback)", () => {
  // a PATH carrying uname but no realpath: canonicalization dies and the refusal runs
  // on names alone — the reserved names and the exact base still refuse (raw case),
  // while a spelling the raw case cannot see passes to the hostname refusal. Pinned so
  // the degraded mode is not silently broken and a future fail-closed change is a
  // deliberate edit to this test.
  const norp = mkdtempSync(join(tmpdir(), "leket-cloud-norp-"));
  try {
    // dirname rides along: the script's step one exits when it cannot resolve its own
    // directory, and the fallback contract under test starts after that cd
    symlinkSync(UNAME, join(norp, "uname"));
    symlinkSync(DIRNAME, join(norp, "dirname"));
    const refused = run(tbase, { PATH: norp });
    assert.equal(refused.status, 1, "the exact base still refuses on the raw spelling");
    assert.match(refused.stderr, /tier-reserved path/);
    const passed = run(`//var/lib/leket-cloud-smoke/.env.root`, { PATH: norp });
    assert.equal(passed.status, 2, "a canonical-only spelling passes the degraded raw-only guard");
    assert.doesNotMatch(passed.stderr, /tier-reserved/);
  } finally {
    rmSync(norp, { recursive: true, force: true });
  }
});

test("the CLOUD_SETUP_STOP fence fires between the refusals and the body", () => {
  // behavioral, on the real script: with the hostname refusal overridden (so the run
  // would reach the body) and the knob set, setup stops at the knob — exit 3, nothing
  // on stdout (the body's first line, the "== host" banner, is stdout; the capture in
  // run() is what makes that assertion able to fail at all). The containment when the
  // knob itself regresses is the fixture PATH and the scratch node prefix (see
  // FIXTURE): the body then dies at its node provision — no curl or wget reachable —
  // with exit 1 and no effect on the host, on any host; red-proven by renaming the
  // knob's case variable away.
  const r = run(join(FIXTURE, "env.sh"), { CLOUD_SETUP_LOCAL_HOST: "cloud-fence-no-match", CLOUD_SETUP_STOP: "1" });
  assert.equal(r.status, 3, "CLOUD_SETUP_STOP stops the body at exit 3");
  assert.match(r.stderr, /CLOUD_SETUP_STOP is set/);
  assert.equal(r.stdout, "", "no body output: the fence sits before the first body line");
  // any non-empty value fires the fence — the knob reads the variable, not its truth,
  // so "0" stops the run like "1" does (documented at the knob in setup.sh)
  const zero = run(join(FIXTURE, "env.sh"), { CLOUD_SETUP_LOCAL_HOST: "cloud-fence-no-match", CLOUD_SETUP_STOP: "0" });
  assert.equal(zero.status, 3, "CLOUD_SETUP_STOP fires on any non-empty value, 0 included");
  assert.match(zero.stderr, /CLOUD_SETUP_STOP is set/);
  // textual backstop for the same fact: the knob sits after the hostname case and
  // before the body's first line
  const host = src.indexOf('case "$(uname -n)" in');
  const stop = src.indexOf('case "${CLOUD_SETUP_STOP:-}" in');
  const body = src.indexOf('echo "== host"');
  assert.ok(host !== -1, "hostname case present");
  assert.ok(stop > host, "the stop knob sits after the hostname case");
  assert.ok(body > stop, "the stop knob sits before the first body line");
});

test("the body head, behaviorally: prefix refusals and the stale-env drop", () => {
  // With the fence unset (CLOUD_SETUP_STOP "") and the hostname override keeping the
  // Deck out, the body runs its head on the fixture PATH: uname and dirname answer;
  // mktemp, curl, wget and node do not — so the reachable exits are the prefix
  // refusals (which must sit before the reuse probe) and the provision failure, each
  // proven by the stale env file it must drop; one case plants a node binary that
  // answers the pin so the reuse-accept path itself runs, pinning the trailing-slash
  // strip's spelling in the PATH-leads line.
  const b = mkdtempSync(join(tmpdir(), "leket-cloud-body-"));
  try {
    const scratch = (name) => {
      const p = join(b, name);
      writeFileSync(p, "# stale\n");
      return p;
    };
    const head = { CLOUD_SETUP_STOP: "", CLOUD_SETUP_LOCAL_HOST: "cloud-body-no-match" };
    // the drop asserts embed the child's captured stderr: a `rm -f` that could not run
    // (command not found) or failed hard prints INTO that capture while the refusal
    // line still matches, so a red drop with no stderr shown would be undebuggable
    assert.ok(existsSync(join(FIXTURE, "rm")), "the fixture carries rm before the body runs");
    const colon = run(scratch("env-colon"), { ...head, CLOUD_NODE_PREFIX: "opt/bad:colon" });
    assert.equal(colon.status, 1, `a colon-carrying prefix refuses (stderr: ${JSON.stringify(colon.stderr)})`);
    assert.match(colon.stderr, /must not contain a colon/);
    assert.ok(!existsSync(join(b, "env-colon")), `the stale env file is dropped on the prefix refusal (child stderr: ${JSON.stringify(colon.stderr)})`);

    // the same refusal with an ABSOLUTE spelling: the scratch-dir prefix below matches
    // both the colon pattern and the /*) branch, so asserting the colon line pins the
    // case order — swapping the two patterns would land this spelling on the
    // absolute-path acceptance instead. It lives under the scratch dir so that a
    // regressed run slipping past the refusals probes (or provisions) inside the
    // fixture, never at a host path
    const colonAbs = run(scratch("env-colon-abs"), { ...head, CLOUD_NODE_PREFIX: join(b, "bad:colon") });
    assert.equal(colonAbs.status, 1, `an absolute colon-carrying prefix refuses too (stderr: ${JSON.stringify(colonAbs.stderr)})`);
    assert.match(colonAbs.stderr, /must not contain a colon/);
    assert.ok(!existsSync(join(b, "env-colon-abs")), `the stale env file is dropped on the absolute colon refusal (child stderr: ${JSON.stringify(colonAbs.stderr)})`);

    const relpref = run(scratch("env-rel"), { ...head, CLOUD_NODE_PREFIX: "relative/prefix" });
    assert.equal(relpref.status, 1, `a relative prefix refuses (stderr: ${JSON.stringify(relpref.stderr)})`);
    assert.match(relpref.stderr, /must be an absolute path/);
    assert.ok(!existsSync(join(b, "env-rel")), `the stale env file is dropped on that refusal too (child stderr: ${JSON.stringify(relpref.stderr)})`);

    // a slash-only knob: `//` is absolute-shaped but must refuse on the not-/ rule —
    // the trailing-slash strip above the case turns it into `/` first. Unstripped it
    // slipped the refusal and reached the reuse probe as a root-doubled path — too
    // early for the install helper's strip, which only guards the install itself.
    const slash2 = run(scratch("env-slash2"), { ...head, CLOUD_NODE_PREFIX: "//" });
    assert.equal(slash2.status, 1, `a // prefix refuses (stderr: ${JSON.stringify(slash2.stderr)})`);
    assert.match(slash2.stderr, /must not be \//);
    assert.ok(!existsSync(join(b, "env-slash2")), `the stale env file is dropped on the // refusal (child stderr: ${JSON.stringify(slash2.stderr)})`);

    const slash3 = run(scratch("env-slash3"), { ...head, CLOUD_NODE_PREFIX: "///" });
    assert.equal(slash3.status, 1, `a /// prefix refuses too (stderr: ${JSON.stringify(slash3.stderr)})`);
    assert.match(slash3.stderr, /must not be \//);
    assert.ok(!existsSync(join(b, "env-slash3")), `the stale env file is dropped on the /// refusal (child stderr: ${JSON.stringify(slash3.stderr)})`);

    const stale = scratch("env-stale");
    const provision = run(stale, { ...head, CLOUD_NODE_PREFIX: join(b, "nodeprefix") });
    assert.equal(provision.status, 1, `the failed provision exits 1 (stderr: ${JSON.stringify(provision.stderr)})`);
    assert.match(provision.stdout, /VERSION PROBLEM/);
    assert.ok(!existsSync(stale), `no stale env file survives a failed provision (behavioral, not the presence pin; child stderr: ${JSON.stringify(provision.stderr)})`);

    // a trailing slash on an otherwise valid prefix: a planted node binary answers
    // the pin, so the reuse probe accepts and the run reaches the env-file step
    // (which exits at mktemp on this PATH). The full PATH-leads line is asserted —
    // "provisioning skipped" plus no //bin would pass even a run that stopped
    // reporting the path — and it is the same $nodeprefix spelling
    // leket_node_path_line renders into the env file. Unstripped, the probe ran
    // <np>//bin/node and the line carried //bin (red-proven standalone).
    const npdir = join(b, "np");
    mkdirSync(join(npdir, "bin"), { recursive: true });
    writeFileSync(join(npdir, "bin", "node"), "#!/bin/sh\necho v24.21.0\n", { mode: 0o755 });
    const trail = run(scratch("env-trail"), { ...head, CLOUD_NODE_PREFIX: `${npdir}/` });
    assert.equal(trail.status, 1, `the reuse-accept run still exits at the env-file step here (stderr: ${JSON.stringify(trail.stderr)})`);
    assert.ok(
      trail.stdout.split(/\r?\n/).includes(`node: PATH leads with ${npdir}/bin (v24.21.0); provisioning skipped`),
      `expected the normalized prefix in the reuse log (stdout: ${JSON.stringify(trail.stdout)})`,
    );
    assert.match(trail.stderr, /can't create a temp file beside/, `the exit is the env-file step, not an earlier failure (stderr: ${JSON.stringify(trail.stderr)})`);
  } finally {
    rmSync(b, { recursive: true, force: true });
  }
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
  // git archive also honors a repo-local info/attributes — machine-local, untracked,
  // invisible to both listings above. --git-common-dir, not .git: a worktree's common
  // dir can live elsewhere. lstat, not stat, and ENOENT specifically: a lookup that
  // failed for any other reason (a permission error) is not proof of absence, and a
  // dangling symlink is still an entry the archive code would read.
  const common = execFileSync("git", ["-C", repo, "rev-parse", "--git-common-dir"], { encoding: "utf8" }).trim();
  const attrs = join(isAbsolute(common) ? common : join(repo, common), "info", "attributes");
  assert.throws(
    () => lstatSync(attrs),
    { code: "ENOENT" },
    "no repo-local info/attributes entry (git archive would honor it)",
  );
  // the tripwire's expected failure stays off the parent's stderr (handled failure,
  // piped stderr like the guard test's run() above); the validator pins git's own
  // fatal status for a missing path in a rev (observed 128, not any throw)
  assert.throws(
    () => execFileSync("git", ["-C", repo, "cat-file", "-e", "HEAD:.gitattributes"], { stdio: ["ignore", "ignore", "pipe"] }),
    (err) => err.status === 128,
    "cat-file -e must fail with git's fatal status (128) for the missing path",
  );
  assert.equal(execFileSync("git", ["-C", repo, "ls-files", "*.gitattributes"], { encoding: "utf8" }), "");
});
