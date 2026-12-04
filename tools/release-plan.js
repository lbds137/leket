#!/usr/bin/env node
// Which commit a release may come from. A version is released from main's head only when
// every commit from the one that set the version up to the head came in with that
// commit's pull request: the automerge rebases a PR's commits onto main one by one, so a
// PR whose review round came after its bump lands with the bump below its head. A commit
// from another PR (or a push with no PR) above the bump would ship code the version's PR
// never had, so it refuses. With no PR behind the bump, only the bump itself releases.
//
//   node tools/release-plan.js    (in the checkout, with GITHUB_SHA and REPO set and gh
//                                  signed in) prints bump=<sha> for $GITHUB_OUTPUT,
//                                  or says why not and exits 1
import { execFileSync, spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

// commits: those after the bump up to the head, any order; prOf(sha): its PR numbers
export function check({ bump, head, commits, prOf }) {
  if (!bump) return { ok: false, reason: "no commit in this history sets manifest.json's version" };
  if (bump === head) return { ok: true };
  const prs = prOf(bump);
  if (!prs.length) return { ok: false, reason: `the commit that set the version (${bump}) came in with no pull request, and main's head (${head}) is past it` };
  for (const c of commits) {
    const theirs = prOf(c);
    if (!theirs.some((n) => prs.includes(n))) {
      return { ok: false, reason: `${c}, above the commit that set the version (${bump}, PR #${prs.join(", #")}), came in ${theirs.length ? `with PR #${theirs.join(", #")}` : "with no pull request"}` };
    }
  }
  return { ok: true };
}

const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const head = process.env.GITHUB_SHA || git("rev-parse", "HEAD");
  const repo = process.env.REPO;
  if (!repo) { console.error("release-plan: set REPO (owner/name)"); process.exit(1); }
  // the last commit whose diff touches the version line (minimum_chrome_version's line has
  // no `"version"`, so it doesn't count)
  const bump = git("log", "-1", "--format=%H", "-G\"version\"", head, "--", "manifest.json");
  const commits = bump && bump !== head ? git("rev-list", `${bump}..${head}`).split("\n").filter(Boolean) : [];
  // tests inject RELEASE_PLAN_RETRY_SECS=0 so the real 3 s gap never slows a suite
  const retrySecs = process.env.RELEASE_PLAN_RETRY_SECS || "3";
  const prOf = (sha) => {
    // GitHub can link a rebased commit to its PR late: retry an empty answer once
    // before taking it as really PR-less
    for (let tries = 0; ; tries++) {
      const out = spawnSync("gh", ["api", `repos/${repo}/commits/${sha}/pulls`, "--jq", "[.[].number]"], { encoding: "utf8" });
      if (out.status !== 0) {
        console.error(`::error::Could not read which PR ${sha} came in with: ${(out.stderr || out.error?.message || "").trim()}`);
        process.exit(1);
      }
      const prs = JSON.parse(out.stdout);
      if (prs.length || tries) return prs;
      spawnSync("sleep", [retrySecs]);
    }
  };
  const got = check({ bump, head, commits, prOf });
  if (!got.ok) {
    const rerun = /no pull request/.test(got.reason) ? " A rerun is worth one try: GitHub can link a rebased commit to its PR late." : "";
    console.error(`::error::Not releasing ${head}: ${got.reason}.${rerun} Otherwise bump the version to release main's head.`);
    process.exit(1);
  }
  console.log(`bump=${bump}`);
}
