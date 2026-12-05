// tools/release-plan.js: a release comes only from commits the version's own PR brought.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { check } from "../tools/release-plan.js";

const PLAN = fileURLToPath(new URL("../tools/release-plan.js", import.meta.url));
// each scratch dies with its test (t.after), so reruns don't accumulate scratch dirs
const scratch = (t) => {
  const dir = mkdtempSync(join(process.env.CLAUDE_JOB_DIR ? join(process.env.CLAUDE_JOB_DIR, "tmp") : tmpdir(), "plan-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

test("check: the bump itself, or the bump with the rest of its own PR above it, releases", () => {
  const prOf = (s) => ({ a: [7], b: [7], c: [8], d: [] })[s];
  assert.deepEqual(check({ bump: "a", head: "a", commits: [], prOf }), { ok: true });
  assert.deepEqual(check({ bump: "a", head: "b", commits: ["b"], prOf }), { ok: true });
  assert.match(check({ bump: "a", head: "c", commits: ["b", "c"], prOf }).reason, /c, above .* came in with PR #8/);
  assert.match(check({ bump: "a", head: "d", commits: ["d"], prOf }).reason, /d, above .* came in with no pull request/);
  assert.match(check({ bump: "d", head: "b", commits: ["b"], prOf }).reason, /came in with no pull request, and main's head \(b\) is past it/);
  assert.equal(check({ bump: "", head: "a", commits: [], prOf }).ok, false);
});

// the CLI on a real rebased history: a bump commit, then a review-round commit that
// leaves manifest.json alone, then (in the refusing case) one from another PR. gh is a
// stand-in on PATH that answers each commit's PR from a table
function repo(t, prs) {
  const dir = scratch(t);
  const run = (...a) => execFileSync("git", a, { cwd: dir, encoding: "utf8" }).trim();
  run("init", "-q", "-b", "main");
  run("config", "user.email", "t@example.invalid");
  run("config", "user.name", "t");
  const commit = (file, text, msg) => { writeFileSync(join(dir, file), text); run("add", file); run("commit", "-q", "-m", msg); return run("rev-parse", "HEAD"); };
  commit("manifest.json", JSON.stringify({ minimum_chrome_version: "109", version: "1.0.0" }, null, 2), "1.0.0");
  const shas = [commit("manifest.json", JSON.stringify({ minimum_chrome_version: "109", version: "1.0.1" }, null, 2), "bump")];
  shas.push(commit("x.js", "1", "review round"));
  const bin = join(dir, ".bin");
  mkdirSync(bin);
  const table = Object.fromEntries(shas.map((s, i) => [s, prs[i]]));
  if (prs.length > 2) table[commit("y.js", "2", "other pr")] = prs[2];
  writeFileSync(join(bin, "gh"), `#!/bin/sh\ncase "$2" in\n${Object.entries(table).map(([s, p]) => `  *${s}*) echo '${JSON.stringify(p)}' ;;\n`).join("")}  *) echo "gh: Not Found (HTTP 404)" >&2; exit 1 ;;\nesac\n`);
  chmodSync(join(bin, "gh"), 0o755);
  // the CLI's real 3 s retry gap hits this stub instead, so suites don't wait it out;
  // the stub logs each call's arg count and args, so the lag test pins the delay the CLI requested
  writeFileSync(join(bin, "sleep"), "#!/bin/sh\nprintf '%s\\n' \"$#\" \"$@\" >> \"${0}.args\"\n");
  chmodSync(join(bin, "sleep"), 0o755);
  const head = run("rev-parse", "HEAD");
  return { dir, head, bump: shas[0], env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, GITHUB_SHA: head, REPO: "o/r" } };
}

test("CLI: a two-commit PR rebased onto main releases from its head, naming the bump", (t) => {
  const r = repo(t, [[5], [5]]);
  const out = spawnSync(process.execPath, [PLAN], { cwd: r.dir, env: r.env, encoding: "utf8" });
  assert.equal(out.status, 0, out.stderr);
  assert.equal(out.stdout.trim(), `bump=${r.bump}`);
});

test("CLI: a commit from another PR above the bump refuses, with no rerun hint", (t) => {
  const r = repo(t, [[5], [5], [6]]);
  const out = spawnSync(process.execPath, [PLAN], { cwd: r.dir, env: r.env, encoding: "utf8" });
  assert.equal(out.status, 1);
  assert.match(out.stderr, /::error::Not releasing .* came in with PR #6/);
  assert.doesNotMatch(out.stderr, /rerun/);
});

test("CLI: a no-PR commit above the bump refuses and suggests a rerun", (t) => {
  const r = repo(t, [[5], [5], []]);
  const out = spawnSync(process.execPath, [PLAN], { cwd: r.dir, env: r.env, encoding: "utf8" });
  assert.equal(out.status, 1);
  assert.match(out.stderr, /::error::Not releasing .* came in with no pull request/);
  assert.match(out.stderr, /A rerun is worth one try/);
});

// the lag case: GitHub answers an empty PR list first (the rebase's link not in yet),
// the retry asks again and the PR is there
test("CLI: an empty PR answer retries once, then the PR arrives", (t) => {
  const r = repo(t, [[5], [5]]);
  const bin = join(r.dir, ".bin");
  // the stub logs each query's lookup ($2), so the test can pin that the retry
  // re-queried the same commit rather than any other
  writeFileSync(join(bin, "gh"), `#!/bin/sh\nprintf '%s\\n' "$2" >> "$0.args"\nc=$(cat "$0.calls" 2>/dev/null || echo 0)\necho $((c+1)) > "$0.calls"\nif [ "$c" = 0 ]; then echo '[]'; else echo '[5]'; fi\n`);
  chmodSync(join(bin, "gh"), 0o755);
  const out = spawnSync(process.execPath, [PLAN], { cwd: r.dir, env: r.env, encoding: "utf8", timeout: 30000 });
  assert.equal(out.status, 0, out.stderr);
  assert.equal(out.stdout.trim(), `bump=${r.bump}`);
  // the stub's log pins the retry gap: exactly one sleep call with the CLI's real 3 s
  // argument. an absent log means no sleep call was recorded — assert against "" so a
  // regression that drops the delay fails as this diff, not a missing-file throw
  assert.equal(existsSync(join(bin, "sleep.args")) ? readFileSync(join(bin, "sleep.args"), "utf8") : "", "1\n3\n", "one sleep call with argument 3");
  // and the stub's query log pins the retry's lookup: the first two gh calls are both
  // the bump's commits/<sha>/pulls (empty answer, then the retry on the SAME lookup),
  // then the review commit above the bump is asked separately. the expected string
  // carries the final newline, so a fourth call — even one logging an empty lookup —
  // fails the compare; an absent log asserts against "" so a dropped query fails as
  // this diff, not a missing-file throw
  const log = join(bin, "gh.args");
  const bumpLookup = `repos/o/r/commits/${r.bump}/pulls`;
  assert.equal(existsSync(log) ? readFileSync(log, "utf8") : "",
    `${bumpLookup}\n${bumpLookup}\nrepos/o/r/commits/${r.head}/pulls\n`,
    "two bump lookups (empty answer, then the retry), then the review commit's");
});
