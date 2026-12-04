#!/usr/bin/env bash
# Cloud VM setup for leket (TASK-44 cloud half), run once by .claude/cloud/step0.md.
# Drafted by the Leket session 11-27 from machloket-client's landed setup (TASK-383 S3
# per-repo adoption, from deck-platform's r1-r8); this repo's session owns this file
# after adoption. Reviewed pre-push by gemini-4-argon-high, round 1 (11-27).
#
# 12-02 browser tier (Lila 12-02: the Deck runs no local suites or gate runs — the smoke
# gates on the VM now, beside the unit suite). The smoke needs no playwright API (it
# spawns Chromium itself over CDP) and no node_modules, so the tier adds no npm installs:
# a git-archive snapshot of this exact tree is materialized into the root-owned
# /var/lib/leket-cloud-smoke and handed to a test user (CLOUD_TEST_USER, default
# cloudtest); the system libraries come from the locked playwright release's own dep
# installer; and the Chromium binary is pinned to the build ci.yml validates —
# playwright@1.64.1's revision 1248, Chrome for Testing 156.0.8078.4 — fetched from
# Google's CF bucket because the VM proxy blocks Playwright's CDN (machloket-client DP
# TASK-406), unpacked into a root-owned browser dir (chromium-<rev>/chrome-linux64; the
# user execs it but cannot rewrite it), and launch-checked as that user (Chromium
# refuses a root sandbox; smoke.mjs passes no
# --no-sandbox). The unit suite still runs as root; only the smoke tier is unprivileged.
# The zip and
# build tests shell out to python3, the guarded-fetch test to openssl (slim images carry
# libssl but not the CLI), suite.md's timeout check needs pgrep and host.txt needs free
# (both from procps, not Essential on minimal images), and six test files load a pinned
# CommonMark oracle (test/md-oracle.js) that npm-installs into a cache outside the tree on
# first use. All of that is checked and installed best effort here, so the timed suite
# never installs anything itself. Every python call in the tests is a stdlib `-I -c`
# one-liner or a repo CHECK script.
#
# Node is the one non-best-effort piece: the cloud base image ships whatever node major
# it ships (v22.23.5 on 11-27) and this suite does not survive it (the first VM run's
# runner cancelled 48 tests with 'Promise resolution is still pending'), so when the
# image's node is not the CI major (24), setup provisions a pinned node 24 tarball —
# v24.21.0 linux-x64, its sha256 pinned in this script so a nodejs.org-side change
# fails closed — into /usr/local/lib/leket-cloud-node24 and puts it first on PATH via
# the env file. The tarball is linux-x64: a VM of another architecture fails closed
# with an explicit unsupported-arch line. If the provision fails, setup stops before
# the env file: exit 1, no
# suite run, no verdict off a node the repo is not green on.
#
# Exit 0 = the env file was written (everything after it is best effort and reported);
# 1 = refused (CLOUD_ENV_FILE names a tier-reserved path) or setup could not reach the
# env-file step (cwd, temp file or write failure, or the node 24 provision failed);
# 2 = refused (the local host's hostname); 3 = stopped by CLOUD_SETUP_STOP (the test
# fence, right after the hostname case). Every failure inside exit 0 prints a line the
# report must carry: MISSING / STILL MISSING, install FAILED,
# npm ci FAILED, oracle warmup FAILED, test user FAILED.
set -u

# --- test seam (TASK-218 round 2 low): the pure helpers, defined before anything runs ---
# test/cloud-setup.test.js sources this file with LEKET_CLOUD_SETUP_LIB=1 and calls these;
# the guard below must therefore sit BEFORE every effectful line (the cd, the two
# refusals, the CLOUD_SETUP_STOP fence, downloads), which is also why sourcing works
# with a garbage $0. When the file
# is executed with the variable set (nothing does), `return` is unavailable at the top
# level and the exit takes over.
leket_node_major() {   # print the major of a `node --version` string; nothing unless vNN.NN[…]
  case $1 in
    v[0-9]*.[0-9]*)
      local v=${1#v}
      printf '%s\n' "${v%%.*}" ;;
  esac
}
leket_node_major_matches() {   # $1 = reported version, $2 = expected version; exit 0 = same major
  # The user-env node check's acceptance decision, in the seam so the test calls the
  # same code the body calls. Both sides go through the parser, and an unparseable
  # EXPECTED version accepts nothing.
  local want
  want=$(leket_node_major "$2")
  [ -n "$want" ] && [ "$(leket_node_major "$1")" = "$want" ]
}
leket_render_root_env() {   # $1 = nodepathline ("" when the system node is the CI major)
  printf '%s\n' "# written by .claude/cloud/setup.sh; source before running repo tools"
  # Setup provisioned node (the image's node is not the CI major); this line is why every
  # step that sources the file runs the provisioned node, not the system one. Nothing to
  # export otherwise: the file exists so step 1's `. /tmp/cloud-env.sh &&` stays uniform
  # with the fleet's suites. The browser-side exports live in the test user's own file.
  [ -z "$1" ] || printf '%s\n' "$1"
}
leket_render_user_env() {   # $1 = nodepathline, $2 = browser dir, $3 = test user, $4 = pinned chrome binary
  printf '%s\n' "# written by .claude/cloud/setup.sh for $3; source before running repo tools"
  [ -z "$1" ] || printf '%s\n' "$1"
  printf 'export PLAYWRIGHT_BROWSERS_PATH=%q\n' "$2"
  # smoke.mjs honors LEKET_CHROME before any auto-discovery, so this names the exact
  # binary the launch check validated — a stray higher-revision chromium-* dir sharing
  # the browser dir could otherwise win discovery (it sorts by highest revision first).
  [ -z "$4" ] || printf 'export LEKET_CHROME=%q\n' "$4"
  # runuser keeps root's PATH; an entry this user can't search (under /root) turns a
  # missing command's ENOENT into EACCES (machloket-client r4). Keep only the entries
  # it can search.
  printf '%s\n' '_p=; IFS=: read -ra _ds <<< "$PATH"; for _d in "${_ds[@]}"; do [ -n "$_d" ] && [ -x "$_d" ] && _p="${_p:+$_p:}$_d"; done; PATH=$_p; unset _p _d _ds'
}
leket_node_path_line() {   # $1 = provisioned prefix; print the env file's PATH export, prefix %q-quoted
  # The line is shell SOURCE once the env file is sourced: the prefix must be quoted as
  # data (%q), never interpolated into the text — a knob value with $ or spaces or a
  # quote would otherwise mean something else at source time. "$PATH" stays expansion.
  printf 'export PATH=%q/bin:"$PATH"\n' "$1"
}
leket_render_launcher() {   # $1 = test user, $2 = snapshot repo dir, $3 = user env file
  printf '%s\n' "# written by .claude/cloud/setup.sh; the run's smoke step goes through this launcher"
  printf 'runuser -u %q -- bash -c %q\n' "$1" "cd $(printf %q "$2") && . $(printf %q "$3") && node test/smoke/smoke.mjs"
}
leket_drop_tier_state() {   # $1 = tier base dir; $2+ = legacy /tmp addresses to migrate away
  # Drops the previous run's success signals (launcher, user env), any staging temps a
  # crashed or failing run could have left, and the given legacy addresses. Returns
  # rm's rc: an unremovable operand (a directory parked at one of the names, say)
  # makes it nonzero, so call sites can say so instead of assuming the sweep happened.
  local b=$1; shift
  rm -f -- "$@" "$b/leket-smoke.sh" "$b/env.user" "$b"/.env.* "$b"/.launcher.*
}
leket_envf_reserved() {   # $1 = spelling; $2 = tier base; $3 = base canonicalized; $4 = /tmp canonicalized; exit 0 = reserved
  # The env-file guard's whole predicate, seam-extracted so tests can run it against
  # fixture paths without touching real /tmp or /var/lib. Three views of the spelling:
  # RAW — the old name-based refusal: a symlink parked AT a reserved name resolves
  # through in the canonical views, and the env-file rename would replace that symlink
  # entry for the tier's stale-state sweep to remove; the raw view also refuses
  # ..-forms that merely start with the base's prefix even when they resolve outside —
  # over-refusal in the safe direction, and the knob's default spelling never trips
  # it. CANONICAL — realpath -m of the whole spelling (a symlinked parent resolves for
  # real, a not-yet-existing path resolves lexically): catches ../.., // and /./
  # spellings landing inside the tree, the symlinked-parent alias, and containment
  # against the base and /tmp resolved the same way. ENTRY — the canonicalized parent
  # with the original final component, the directory entry the rename would replace: a
  # final symlink pointing OUT of the tree resolves through in the canonical view and
  # misses it, while the rename still lands inside the tier; the snapshot tree is
  # user-writable after the chown, so this gap needs no root attacker. The parent
  # split is parameter expansion, not basename(1), so the guard needs no tool beyond
  # realpath. Without realpath the canonical and entry views degrade to the raw
  # spelling (the weaker textual guard): a point-in-time check against accidental
  # collisions under stable path resolution, not a security boundary — the rest of
  # the script expects a GNU userland anyway.
  case "$1" in
    /tmp/cloud-env.sh.user | /tmp/leket-smoke.sh | "$2" | "$2"/*) return 0 ;;
  esac
  local envc envd entryc
  envc=$(realpath -m -- "$1" 2>/dev/null) || envc=$1
  case $1 in
    */*)
      # /name: ${1%/*} is empty and realpath -m "" would fail, leaving entryc a bare
      # relative name — canonicalize the parent, which is the root itself, instead.
      if [ -n "${1%/*}" ]; then envd=$(realpath -m -- "${1%/*}" 2>/dev/null) || envd=
      else envd=$(realpath -m -- / 2>/dev/null) || envd=/; fi ;;
    *) envd=$(realpath -m -- . 2>/dev/null) || envd= ;;
  esac
  entryc=${envd:+${envd%/}/}${1##*/}   # %/ first: a root-parented envd (/) must not join as //name
  case $envc in
    /tmp/cloud-env.sh.user | /tmp/leket-smoke.sh | "$4/cloud-env.sh.user" | "$4/leket-smoke.sh" | "$2" | "$2"/* | "$3" | "$3"/*) return 0 ;;
  esac
  case $entryc in
    /tmp/cloud-env.sh.user | /tmp/leket-smoke.sh | "$4/cloud-env.sh.user" | "$4/leket-smoke.sh" | "$2" | "$2"/* | "$3" | "$3"/*) return 0 ;;
  esac
  return 1
}
leket_install_node_prefix() {   # $1 = pinned tarball; $2 = prefix; $3 = expected version; exit 0 = prefix usable
  # The install step that runs after the download's sha256 check, seam-extracted so
  # the failure branches are Deck-testable with a small fixture tarball. Replace-or-
  # create rules: a symlink is never an owned entry whatever it points at (the marker
  # check below follows links); a caller-supplied file, dangling link, or unmarked
  # directory is refused, never deleted; only a real directory carrying the marker is
  # replaced. Symlinked PARENTS are the operator's business and are followed. On any
  # failure after mkdir, a prefix this invocation created is removed (the prefix
  # itself, not any parents the mkdir -p made) so the next run can retry instead of
  # refusing a markerless partial. The spelling is stripped of ALL its trailing
  # slashes before every check: `[ -L "link/"` resolves through the link and reports
  # a directory, so the refusal would silently miss the symlink it exists to catch —
  # and one %/ strip is not enough, since a double-slash spelling stays
  # slash-terminated after it and resolves through all the same. The strip keeps
  # every later branch (remove, mkdir, marker) on the same entry the caller meant.
  local tgz=$1 want=$3 created_prefix= nout= prefix=$2
  while [ "$prefix" != / ] && [ "${prefix%/}" != "$prefix" ]; do prefix=${prefix%/}; done
  if [ -L "$prefix" ]; then
    echo "node install FAILED: $prefix is a symlink; refusing to replace it"
    return 1
  fi
  if [ -e "$prefix" ] && { [ ! -d "$prefix" ] || [ ! -f "$prefix/.leket-cloud-node" ]; }; then
    echo "node install FAILED: $prefix exists and is not a leket-provisioned node (no .leket-cloud-node marker); refusing to replace it"
    return 1
  fi
  if [ -e "$prefix" ]; then   # symlinks (dangling included) already returned above
    rm -rf -- "$prefix" || { echo "node install FAILED: remove the old $prefix"; return 1; }
  fi
  if ! mkdir -p -- "$prefix"; then
    echo "node install FAILED: create $prefix"
    return 1
  fi
  created_prefix=1
  if ! tar -xzf "$tgz" -C "$prefix" --strip-components=1; then
    echo "node install FAILED: unpack into $prefix"
  elif ! nout=$("$prefix/bin/node" --version 2>/dev/null) || [ "$nout" != "$want" ]; then
    echo "node install FAILED: $prefix/bin/node does not report $want (binary or library mismatch)"
  elif ! echo "$want" > "$prefix/.leket-cloud-node"; then
    echo "node install FAILED: write the version marker into $prefix"
  else
    return 0
  fi
  if [ -n "$created_prefix" ] && [ -d "$prefix" ]; then
    if rm -rf -- "$prefix"; then
      echo "node: removed the partial $prefix this run created; the next run re-provisions"
    else
      echo "node install FAILED: remove the partial prefix $prefix by hand before the next run"
    fi
  fi
  return 1
}
if [ -n "${LEKET_CLOUD_SETUP_LIB:-}" ]; then return 0 2>/dev/null || exit 0; fi

script_dir=$(dirname -- "$0") || { echo "cloud setup: can't read the script's directory from $0" >&2; exit 1; }
CDPATH= cd -- "$script_dir/../.." || { echo "cloud setup: can't reach the repo root from $0" >&2; exit 1; }
envf=${CLOUD_ENV_FILE:-/tmp/cloud-env.sh}
# CLOUD_ENV_FILE names the ROOT env file only. The test user's env file is not derived
# from it: the browser tier below always writes $tbase/env.user (uenv), whatever this
# says (#306 low: the knob used to move both; it no longer does). It also must not name
# any path under the tier base: that whole tree is the tier's workspace — swept
# staging temps (.env.* / .launcher.*), the two success signals, and the rebuilt
# snapshot ($tbase/repo is rm -rf'd) — so a root env file parked under it dies in
# this same run or fouls the tier's inputs (council round 1; #323 r1: the case
# matches the whole base — the four old literals let
# /var/lib/leket-cloud-smoke/.env.root through, and tier start swept it). The two /tmp
# names stay literal: they are the tier's pre-/var/lib legacy addresses.
# leket_envf_reserved (the seam helper above) enforces the rule raw-, canonical- and
# entry-wise; its comment carries the per-view rationale. tbase lives here, not beside
# the tier, so the path is spelled exactly once and the guard cannot drift from the
# tier's base (#323 r1; the tie test in test/cloud-setup.test.js greps this line).
tbase=/var/lib/leket-cloud-smoke
tc=$(realpath -m -- "$tbase" 2>/dev/null) || tc=$tbase
tmpc=$(realpath -m -- /tmp 2>/dev/null) || tmpc=/tmp
if leket_envf_reserved "$envf" "$tbase" "$tc" "$tmpc"; then
  echo "cloud setup: CLOUD_ENV_FILE names a tier-reserved path ($envf); refusing" >&2
  exit 1
fi
local_host=${CLOUD_SETUP_LOCAL_HOST:-steamdeck}   # set it to this machine's name to run the body elsewhere
case "$(uname -n)" in "$local_host") echo "cloud setup: refusing on the Deck ($(uname -n))" >&2; exit 2 ;; esac
# Second fence for the guard test's positive controls: with CLOUD_SETUP_STOP set, stop
# right here — after both refusals, before the first effectful body line. Any
# non-empty value fires it (the case reads the variable, not its truth — "0"
# included); unset or empty falls through. A test run
# that reaches the body on this machine (the hostname refusal overridden or regressed)
# exits 3 instead of running the downloads, installs or the env-file write.
case "${CLOUD_SETUP_STOP:-}" in
  "") ;;
  *) echo "cloud setup: CLOUD_SETUP_STOP is set; stopping after the guard and hostname checks" >&2; exit 3 ;;
esac

echo "== host"
uname -n; nproc
. /etc/os-release 2>/dev/null && echo "${PRETTY_NAME:-unknown os}"
echo "node: $(command -v node >/dev/null && node --version 2>&1 || echo MISSING)"
echo "npm: $(command -v npm >/dev/null && npm --version 2>&1 || echo MISSING)"
for t in git python3 openssl pgrep free unzip curl; do
  printf '%s: %s\n' "$t" "$(command -v "$t" || echo MISSING)"
done
nv=$(command -v node >/dev/null && node --version 2>/dev/null) || nv=
nvok=   # the suite is green on the CI major (24) and proven broken on the image's 22
maj=$(leket_node_major "${nv:-}")
if [ "$maj" = 24 ]; then nvok=1; fi
nodepathline=   # non-empty when the provisioned prefix leads PATH; exported into the env file
nodeprefix=${CLOUD_NODE_PREFIX:-/usr/local/lib/leket-cloud-node24}
# Trailing slashes come off first, with the same strip loop the install helper runs:
# a slash-only knob (`//`) must hit the not-/ refusal below, not slip the /*) branch —
# there the reuse probe would attempt the system node through a root-doubled path
# (whether that succeeds is the host's business), and an accepted probe would carry a
# //bin-style spelling into the env file's PATH line; the helper's own strip runs too
# late to protect the probe — behind it stood only the marker check.
while [ "$nodeprefix" != / ] && [ "${nodeprefix%/}" != "$nodeprefix" ]; do nodeprefix=${nodeprefix%/}; done
# A prefix must survive two checks to be usable. Absolute: a relative entry would be
# cwd-dependent — fine where setup runs, broken once the launcher cd's into the
# snapshot before sourcing the user env. Colon-free: a colon in a PATH value is an
# entry separator, and no quoting can put one inside a single entry (%q only fixes
# how the line parses, not how the value splits). Both checks answer spelling, not
# trust: the knob is operator input on a root VM, and the reuse probe below EXECUTES
# $nodeprefix/bin/node — the prefix and everything under it are as trusted as whoever
# can set the knob (root). The install helper's replace-or-refuse rules govern
# replacement, never that trust.
case $nodeprefix in
  /) echo "cloud setup: CLOUD_NODE_PREFIX must not be /; refusing" >&2; rm -f -- "$envf"; exit 1 ;;
  *:*) echo "cloud setup: CLOUD_NODE_PREFIX must not contain a colon (the PATH separator); got: $nodeprefix; refusing" >&2; rm -f -- "$envf"; exit 1 ;;
  /*) ;;
  *) echo "cloud setup: CLOUD_NODE_PREFIX must be an absolute path; got: $nodeprefix; refusing" >&2; rm -f -- "$envf"; exit 1 ;;
esac
nver=v24.21.0   # ci.yml's major (24); the minor the authoring Deck runs — pinned, not a knob (the sha below is pinned to it)
# The provisioned prefix, when it already carries $nver, wins over whatever PATH says:
# a setup re-run on a VM that sourced the env file sees the provisioned node as the
# "system" node (nvok=1) and would otherwise rewrite the env file WITHOUT the PATH
# export, silently reverting every later step to the image's node.
# The reuse candidate must exit 0 AND report the pin: output alone would accept a
# binary (or wrapper) that prints the right version and fails — the suite would then
# run on whatever "node" that actually is.
if have=$("$nodeprefix/bin/node" --version 2>/dev/null) && [ "$have" = "$nver" ]; then
  export PATH="$nodeprefix/bin:$PATH"
  nodepathline=$(leket_node_path_line "$nodeprefix")
  echo "node: PATH leads with $nodeprefix/bin ($nver); provisioning skipped"
elif [ "$nvok" != 1 ]; then
  # The base image ships whatever node it ships (v22.23.5 on 11-27) and the suite does
  # not survive it: on run task44-adopt-c1b1398fb3-20261127T200427Z the timeout tests
  # hung node 22's runner, which cancelled 48 tests with 'Promise resolution is still
  # pending' and exited 1 with fail 0. So setup provisions the exact node this repo is
  # green on — the same pinned tarball every run, its sha256 pinned in this script —
  # and nothing after this point trusts the system node.
  dlc=
  if command -v curl >/dev/null; then dlc="curl -fsSL --retry 2 -o"
  elif command -v wget >/dev/null; then dlc="wget -q -O"
  fi
  dlp=$(mktemp -d) || dlp=
  ok=1
  if [ -z "$dlc" ]; then echo "node install FAILED: no curl or wget on PATH"; ok=
  elif [ -z "$dlp" ]; then echo "node install FAILED: no temp dir"; ok=
  elif [ "$(uname -m)" != x86_64 ]; then echo "node install FAILED: unsupported arch $(uname -m) (the pinned tarball is linux-x64)"; ok=
  fi
  tgz=node-$nver-linux-x64.tar.gz
  # The tarball's sha256 is pinned here (from nodejs.org's SHASUMS256, 11-27), so "the
  # same pinned tarball every run" is literal: a nodejs.org-side change fails closed.
  # timeout 180 bounds the fetch like npm ci's timeout 300 below — a stalled dist
  # server must not eat the step-0 Bash call's cap before the FAILED line lands in
  # cloud-setup.out.
  sha=6e1db87ef58b8819e5d5402eff1536491b18edd8eb7bee5ef7897876e88dc5ff
  if [ "$ok" = 1 ]; then
    if ! timeout 180 $dlc "$dlp/$tgz" "https://nodejs.org/dist/$nver/$tgz"; then
      echo "node install FAILED: download of $nver"; ok=
    elif ! printf '%s  %s\n' "$sha" "$tgz" | (cd "$dlp" && sha256sum -c -); then
      echo "node install FAILED: sha256 of $tgz (want $sha)"; ok=
    fi
  fi
  if [ "$ok" = 1 ]; then
    # Replace only a prefix setup itself provisioned (marker file): CLOUD_NODE_PREFIX
    # is a documented knob, and rm -rf on an entry it does not own is not acceptable.
    # The exact rules, the install, and the failure rollback live in
    # leket_install_node_prefix (seam-tested with a fixture tarball); it prints its
    # own install FAILED lines.
    if ! leket_install_node_prefix "$dlp/$tgz" "$nodeprefix" "$nver"; then ok=; fi
  fi
  [ -z "$dlp" ] || rm -rf "$dlp"
  if [ "$ok" = 1 ]; then
    export PATH="$nodeprefix/bin:$PATH"
    nodepathline=$(leket_node_path_line "$nodeprefix")
    echo "node: system was ${nv:-absent}; installed $nver at $nodeprefix (node now reports $(node --version))"
  else
    echo "node: VERSION PROBLEM (system ${nv:-absent}; provisioning $nver failed): stop and report"
    rm -f -- "$envf"   # no env file, no suite run — a stale one from an earlier run must not survive
    exit 1
  fi
fi

echo "== installs (best effort)"
need=()
command -v python3 >/dev/null || need+=(python3)
command -v openssl >/dev/null || need+=(openssl)
if ! command -v pgrep >/dev/null || ! command -v free >/dev/null; then need+=(procps); fi   # both tools are needed: the timeout check (pgrep) and host.txt (free)
command -v unzip >/dev/null || need+=(unzip)   # the Chrome for Testing zip (browser tier)
command -v curl >/dev/null || need+=(curl)     # the same fetch (the node path can also use wget; this one cannot)
if [ ${#need[@]} -gt 0 ]; then
  sudo=; [ "$(id -u)" = 0 ] || sudo=sudo
  if command -v apt-get >/dev/null; then
    # apt's own error is kept and its last lines printed on failure (deck-platform r2's
    # update failed with no reason in the log). The update gets one retry.
    alog=$(mktemp) || alog=/dev/null
    apt_tail() { tail -n 3 "$alog" | cut -c1-200 | sed 's/^/  apt: /'; }
    wait_s=${CLOUD_APT_RETRY_SLEEP:-15}   # set 0 to skip the retry wait
    for try in 1 2; do
      if timeout 120 $sudo apt-get update -qq >"$alog" 2>&1; then break; else rc=$?; fi
      if [ "$try" = 1 ]; then echo "apt-get update failed (status $rc), retrying in $wait_s s:"; apt_tail; sleep "$wait_s"
      else echo "apt-get update failed again (status $rc):"; apt_tail; fi
    done
    for p in "${need[@]}"; do
      if timeout 180 $sudo apt-get install -y -qq "$p" >"$alog" 2>&1; then echo "installed $p"
      else rc=$?; echo "install FAILED: $p (status $rc)"; apt_tail; fi
    done
    [ "$alog" = /dev/null ] || rm -f "$alog"
  else
    echo "no apt-get; still missing: ${need[*]}"
  fi
fi
# The checks above ran before the installs, so a MISSING line can be resolved a few lines
# later; this re-check states the outcome, and step 2 of step0.md treats "STILL MISSING"
# as the line that must not be ignored.
for t in python3 openssl pgrep free unzip curl; do
  command -v "$t" >/dev/null || echo "$t: STILL MISSING after installs"
done

tmp=$(mktemp -- "$envf.XXXXXX") || { echo "cloud setup: can't create a temp file beside $envf" >&2; exit 1; }
leket_render_root_env "$nodepathline" > "$tmp" && mv -fT -- "$tmp" "$envf" || { rm -f -- "$tmp"; echo "cloud setup: can't write $envf" >&2; exit 1; }
echo "user $(id -un) (uid $(id -u))"
echo "== env file $envf"; cat < "$envf"

# npm ci in place: the VM checkout is root-owned and the suite runs as root (the smoke's
# unprivileged tree below is cut with git archive, not npm ci, so no copy is needed).
# The repo keeps no runtime deps and no test imports node_modules, so a FAILED
# line still leaves exit 0 — the suite would pass, and the FAILED line in the report is
# what marks the run. timeout 300: a registry hang must not eat the Bash call's cap
# before the FAILED tail lands in cloud-setup.out.
echo "== npm ci"
ciout=$(mktemp) || ciout=
if [ -z "$ciout" ]; then
  # no predictable-path fallback: root opening a known /tmp name would follow a
  # planted symlink; the FAILED line is the honest mark instead
  echo "npm ci FAILED: mktemp produced no log file; the step is skipped"
else
  if timeout 300 npm ci --no-audit --no-fund >"$ciout" 2>&1; then
    echo "npm ci ok ($(grep -m1 '^added' "$ciout" 2>/dev/null || echo '?'))"
    rm -f "$ciout"
  else
    rc=$?; echo "npm ci FAILED (status $rc); tail:"; tail -n 5 "$ciout" 2>/dev/null | cut -c1-200 | sed 's/^/  npm: /'; echo "  npm: full log kept at $ciout"
  fi
fi

# Warm the CommonMark oracle cache once: six test files load it at top level, and on a
# cold cache each would npm-install mid-suite. Best effort — a FAILED line is reported
# and the suite's md-oracle tests carry the real error.
echo "== oracle warmup"
if timeout 300 node -e "import('./test/md-oracle.js').then(m => m.loadCommonmark()).then(() => console.log('oracle ok'))"; then
  echo "oracle warmup ok"
else
  echo "oracle warmup FAILED (status $?); the suite's md-oracle tests carry the real error"
fi

# ---- browser tier (best effort: every failure prints a FAILED line and setup still
# exits 0 — the unit suite runs as root regardless; the run's smoke step is what fails).
# The tier publishes its launcher ($tbase/leket-smoke.sh) ONLY when the browser is fully
# validated; a missing launcher is the run's signal that the tier failed (suite.md).
if [ "$(id -u)" != 0 ]; then echo "test user FAILED: setup is not root (uid $(id -u)); the browser tier did not run (the run's smoke step will fail)"; exit 0; fi
echo "== test user (browser tier)"
launcher=$tbase/leket-smoke.sh
uenv=$tbase/env.user
# A stale success signal must never survive into this run: the first thing the tier
# does is drop the previous run's launcher and user env, and user_fail removes them
# again on every failed validation — including the refusals below. The same call also
# sweeps the root-owned staging temps (.env.* / .launcher.*) that a chmod or mv
# failure — or a crash mid-setup — could leave in $tbase, which /var/lib survives
# across re-runs (#306 low); and it removes the tier's pre-/var/lib /tmp names for
# migration: /tmp/leket-smoke.sh was the launcher's old address, /tmp/cloud-env.sh.user
# the user env's — a VM upgraded across the move still carries one. A failed sweep
# prints its own line at both call sites (#323 r1: tier start used to ignore the
# helper's rc; the sweep stays best effort — a survivor is reported, not
# impossible): the launcher is the run's success signal, so one that survived
# cleanup would have the smoke step run a STALE tree (council round 1).
tuser=${CLOUD_TEST_USER:-cloudtest}
user_fail() { echo "test user FAILED: $1; the run's smoke step will fail (the unit suite still runs as root)"; leket_drop_tier_state "$tbase" /tmp/leket-smoke.sh /tmp/cloud-env.sh.user || echo "test user FAILED: stale-state cleanup failed; the smoke step may see a stale launcher"; exit 0; }
leket_drop_tier_state "$tbase" /tmp/leket-smoke.sh /tmp/cloud-env.sh.user || echo "test user FAILED: stale-state cleanup failed at tier start; the smoke step may see a stale launcher"
if [ "$tuser" = root ] || [ "$(id -u "$tuser" 2>/dev/null)" = 0 ]; then
  user_fail "smoke user $tuser is root (by name or by UID); refusing (the tier exists to keep root out of the browser)"
fi
id "$tuser" >/dev/null 2>&1 || useradd -m "$tuser" >/dev/null 2>&1 || user_fail "useradd $tuser"
# Root provisions into its OWN parent and hands the finished snapshot over — root never
# copies, unpacks, or writes inside a path the user controls, and a prior run's
# user-owned tree is never trusted input (machloket-client provisions under the user's
# home; this deviates from that deliberately). /var/lib is not wiped by the re-runs, so
# the browser install below persists across runs while the snapshot is rebuilt fresh.
trepo=$tbase/repo
# Snapshot of the exact commit, not a working-tree copy: git archive carries the tracked
# files of HEAD only — no .git (a copied worktree's .git is a pointer into the SOURCE
# checkout), no dirty or untracked carryover, nothing machine-local, and a re-run cannot
# leave a file that the commit deleted behind. This repo keeps no .gitattributes, so
# git archive's export-ignore/export-subst rewriting cannot apply (a tripwire test in
# test/cloud-setup.test.js holds that line), and the archive command itself pins the
# config: GIT_ATTR_NOSYSTEM and an empty core.attributesFile keep the VM user's and the
# system's attribute files out of the rewrite — attributes the tripwire can only ever
# check on the machine that runs it. The unit tier's head.txt names this same
# commit, and suite.md fails the run when they differ.
srch=$(git rev-parse HEAD) || user_fail "read the source checkout's HEAD"
rm -rf -- "$trepo" || user_fail "clear $trepo"
mkdir -p "$trepo" || user_fail "create $trepo"
( set -o pipefail; GIT_ATTR_NOSYSTEM=1 git -c core.attributesFile=/dev/null archive --format=tar "$srch" | tar -xf - -C "$trepo" ) || user_fail "materialize $srch into $trepo"
echo "smoke tree: $srch"
# Chromium's system libraries: the same playwright release ci.yml pins names the apt set
# (the npm registry is reachable from the VM; only Playwright's browser CDN is not — the
# fetch below). npx, not a checkout copy: this repo keeps no playwright dependency.
depout=$(mktemp) || user_fail "temp file for the install-deps log"
if timeout 420 npx -y playwright@1.64.1 install-deps chromium >"$depout" 2>&1; then
  echo "playwright system deps ok"
  rm -f "$depout"
else
  rc=$?; echo "install FAILED: chromium system deps (npx playwright install-deps, status $rc); tail:"
  tail -n 5 "$depout" 2>/dev/null | cut -c1-200 | sed 's/^/  pw: /'; echo "  pw: full log kept at $depout"
fi
# The pinned Chromium (see the header comment for the pin's provenance), from the Chrome
# for Testing bucket, as root (the test user gets no route through the proxy — probe-406,
# block D), its sha256 pinned here like the node tarball's above so a bucket-side change
# fails closed, unpacked beside the destination and swapped in with rm+mv: a bad unpack
# never leaves a half-filled revision dir behind, and an interruption between the rm and
# the mv leaves the revision dir simply absent — the next run re-downloads it. A ci.yml
# playwright bump
# moves the three pins below deliberately, with the header and this comment updated in
# that PR. The browser dir stays ROOT-owned (world-readable/executable): the user execs
# the binary but can never rewrite it — an immutable test input.
cft_rev=1248
cft_ver=156.0.8078.4
cft_sha=43fd31766c7533a02dda2ded5ad50c2f861cd5400be7509c0abad71129f79d79
cft_fail() { echo "install FAILED: chromium: $1"; }
bdir=$tbase/pw-browsers
cft_ok=1
case $(uname -m) in
  x86_64) mkdir -p "$bdir" || { cft_fail "cannot create $bdir"; cft_ok=; } ;;
  *) cft_fail "this VM is $(uname -m); the Chrome for Testing route here fetches linux64 only"; cft_ok= ;;
esac
dest="$bdir/chromium-$cft_rev"
exe=chrome-linux64/chrome
# Initialized before both branches so the unconditional sweep below can never act on a
# value inherited from the caller's environment — a cache-hit run never assigns it.
cft_work=
# The reuse branch re-checks the pin, not just the marker: the recorded SHA256 must
# equal today's pin, so a pin bump re-downloads instead of silently testing a build
# the old pin validated.
if [ -n "$cft_ok" ] && [ -e "$dest/INSTALLATION_COMPLETE" ] && [ -x "$dest/$exe" ] \
   && [ "$(cat "$dest/SHA256" 2>/dev/null)" = "$cft_sha" ]; then
  echo "chromium $cft_rev ($cft_ver) already in $dest (SHA256 matches the pin)"
else
  ok=$cft_ok
  url="https://storage.googleapis.com/chrome-for-testing-public/$cft_ver/linux64/chrome-linux64.zip"
  cft_work=$(mktemp -d "$bdir/.cft.XXXXXX") 2>/dev/null || { cft_fail "temp dir in $bdir"; ok=; }
  if [ -n "$ok" ] && ! curl -fsSL --proto =https --proto-redir =https --retry 3 --max-time 600 -o "$cft_work/b.zip" "$url" 2>"$cft_work/err"; then
    cft_fail "revision $cft_rev ($cft_ver): download of $url failed: $(tail -c 300 "$cft_work/err" 2>/dev/null)"
    ok=
  fi
  if [ -n "$ok" ] && ! (cd "$cft_work" && printf '%s  %s\n' "$cft_sha" b.zip | sha256sum -c -); then
    cft_fail "revision $cft_rev ($cft_ver): sha256 of the downloaded zip (want $cft_sha)"
    ok=
  fi
  if [ -n "$ok" ] && { mkdir "$cft_work/x" && unzip -q "$cft_work/b.zip" -d "$cft_work/x" && [ -x "$cft_work/x/$exe" ] \
       && printf '%s\n' "$cft_sha" > "$cft_work/x/SHA256" && touch "$cft_work/x/INSTALLATION_COMPLETE" \
       && rm -rf -- "$dest" && mv -T "$cft_work/x" "$dest"; } then
    rm -rf -- "$cft_work"; echo "chromium $cft_rev ($cft_ver) installed from Chrome for Testing into $dest"
  elif [ -n "$ok" ]; then
    rm -rf -- "$cft_work"; cft_fail "unpacking chrome-linux64.zip into $dest (expected $exe inside)"; ok=
  fi
  [ -n "$ok" ] || cft_ok=
fi
# A failed download or sha check cleared ok before the unpack branches, so the work
# dir (with the ~150 MB zip) would otherwise survive every such failure — and /var/lib
# survives re-runs. Clean it unconditionally.
[ -z "${cft_work:-}" ] || rm -rf -- "$cft_work"
# Hand the snapshot to the test user (the only chown, and only over root-created files;
# the browser dir above stays root-owned).
[ -z "$cft_ok" ] || chown -R "$tuser:" "$trepo" || { cft_fail "chown $trepo"; cft_ok=; }
# Launch check, as the test user, with the flag family smoke.mjs itself passes (minus the
# extension ones): a browser that cannot start here fails at setup time, before a
# several-minute smoke run dies at its own spawn. Two checks, kept apart: `--version`
# alone must carry the pinned browserVersion literally (grep -F: dots are not
# wildcards), and then the headless launch must actually produce a page — the DOM
# dump is captured from stdout alone (stderr passes to the run log for diagnostics),
# so the grep is what makes "a page" literal. A binary
# that prints the right version but cannot start still fails the tier.
if [ -n "$cft_ok" ]; then
  vout=; lout=
  if vout=$(timeout 20 runuser -u "$tuser" -- "$dest/$exe" --version 2>&1) \
     && printf '%s' "$vout" | grep -qF "$cft_ver" \
     && lout=$(timeout --kill-after=10 60 runuser -u "$tuser" -- bash -c '"$1" --headless=new --no-first-run --disable-sync --no-default-browser-check --dump-dom about:blank' _ "$dest/$exe") \
     && printf '%s' "$lout" | grep -q "<html"; then
    echo "chromium ok as $tuser: $(printf '%s' "$vout" | head -n1)"
  else
    cft_fail "launch as $tuser: version=[${vout:-<none>}] launch stdout=[$(printf '%s' "$lout" | tail -c 300)] (stdout only — the browser's stderr is in this run log)"
    cft_ok=
  fi
fi
# The launcher and the user env file exist only when everything above passed, so their
# presence is the run's tier-success signal; a failed tier removes a prior run's copies
# (at tier start and in user_fail). Both live in the root-owned $tbase, never in the
# world-writable /tmp — a planted symlink at a /tmp name would redirect root's
# redirection — and both are staged beside their destinations and renamed into place:
# rename does not follow symlinks and is atomic, so the suite only ever sees complete,
# setup-written files. Publication is per file, not as a pair: the env file is renamed
# in first, so the LAUNCHER is the last thing published — the readiness marker
# suite.md watches.
if [ -n "$cft_ok" ]; then
  tmpu=$(mktemp "$tbase/.env.XXXXXX") && chmod 644 "$tmpu" || user_fail "temp file for the user env"
  leket_render_user_env "$nodepathline" "$bdir" "$tuser" "$dest/$exe" > "$tmpu" \
    || { rm -f "$tmpu"; user_fail "render $uenv"; }
  # The smoke user must find and run node through THIS env before anything publishes:
  # the PATH filter can drop entries the user cannot search (root-only PATH entries),
  # and a missing node would otherwise surface only as a bare "node: command not
  # found" deep inside the smoke run.
  nout=
  if ! nout=$(runuser -u "$tuser" -- bash -c '. "$1" >/dev/null 2>&1 || exit 9; node --version' _ "$tmpu" 2>&1) || [ -z "$nout" ]; then
    rm -f "$tmpu"; user_fail "node not runnable as $tuser through the user env: ${nout:-<none>}"
  fi
  # The PATH filter can drop the provisioned dir (an entry this user cannot search),
  # silently leaving the image's node — the major the suite does not survive. The
  # acceptance decision lives in the seam (leket_node_major_matches) and is called
  # there by the test too.
  if leket_node_major_matches "$nout" "$nver"; then
    echo "node ok as $tuser: $nout"
  else
    rm -f "$tmpu"; user_fail "node as $tuser reports ${nout:-<none>}; expected Node $(leket_node_major "$nver").x through the user env"
  fi
  mv -fT -- "$tmpu" "$uenv" || user_fail "write $uenv"
  tmpl=$(mktemp "$tbase/.launcher.XXXXXX") || user_fail "staging file for the launcher"
  leket_render_launcher "$tuser" "$trepo" "$uenv" > "$tmpl" && chmod 755 "$tmpl" \
    && mv -fT -- "$tmpl" "$launcher" || { rm -f "$tmpl"; user_fail "write $launcher"; }
  echo "smoke as $tuser: bash $launcher"
else
  rm -f "$launcher" "$uenv"
fi
echo "== browser tier done"
exit 0
