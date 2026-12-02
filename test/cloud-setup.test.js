// Pins the cloud setup's pure parts (TASK-218 round 2 low, landed with the 12-02 browser
// tier): the node-major floor check and the exact env-file renders. The test sources
// .claude/cloud/setup.sh in lib mode — LEKET_CLOUD_SETUP_LIB=1, handled by a guard that
// sits before every effectful line (the cd, the hostname refusal, downloads) — so what
// runs here is a few function definitions, never downloads, apt, or a user creation.
// Sourcing through `bash -c` is also the seam's own pin: $0 is garbage in that context,
// so a guard moved below the `cd` fails right here.
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SETUP = join(dirname(fileURLToPath(import.meta.url)), "..", ".claude", "cloud", "setup.sh");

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

test("user env file: browser dir, PATH filter, optional node line", () => {
  assert.equal(
    lib('leket_render_user_env "" /home/cloudtest/cloud/pw-browsers cloudtest'),
    "# written by .claude/cloud/setup.sh for cloudtest; source before running repo tools\n" +
      "export PLAYWRIGHT_BROWSERS_PATH=/home/cloudtest/cloud/pw-browsers\n" +
      '_p=; IFS=: read -ra _ds <<< "$PATH"; for _d in "${_ds[@]}"; do [ -n "$_d" ] && [ -x "$_d" ] && _p="${_p:+$_p:}$_d"; done; PATH=$_p; unset _p _d _ds\n',
  );
  assert.equal(
    lib(`leket_render_user_env 'export PATH="/usr/local/lib/leket-cloud-node24/bin:$PATH"' /home/cloudtest/cloud/pw-browsers cloudtest`)
      .split("\n")[1],
    'export PATH="/usr/local/lib/leket-cloud-node24/bin:$PATH"',
  );
});

test("no .gitattributes (the smoke snapshot's exact-tracked-files claim rides on it)", () => {
  // setup.sh snapshots HEAD with `git archive`, which honors export-ignore and
  // export-subst — either would silently break suite.md's "the snapshot carries
  // exactly HEAD's tracked files". This repo deliberately keeps no .gitattributes;
  // adding one means revisiting that claim (and this tripwire) first.
  assert.throws(
    () => execFileSync("git", ["cat-file", "-e", "HEAD:.gitattributes"], { cwd: join(SETUP, "..", "..") }),
  );
});
