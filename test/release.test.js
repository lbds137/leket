// tools/release.js: the release zip holds what the extension loads and nothing else.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { FOLDER, ROOT, closure, manifestFiles, references, releaseFiles, version, writeZip } from "../tools/release.js";

// writeZip runs zip under TZ=UTC because a DOS stamp is local time; run this file's
// children under a non-UTC zone (POSIX form — no tzdata needed), so a dropped TZ
// override would shift the DOS stamps and fail the stamp pin below (on a UTC machine
// the regression would otherwise hide)
process.env.TZ = "JST-9";

// each scratch dies with its test (t.after), so reruns don't accumulate scratch dirs
const scratch = (t) => {
  const dir = mkdtempSync(join(process.env.CLAUDE_JOB_DIR ? join(process.env.CLAUDE_JOB_DIR, "tmp") : tmpdir(), "release-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};
const walk = (dir) => readdirSync(dir, { withFileTypes: true, recursive: true })
  .filter((e) => e.isFile()).map((e) => relative(ROOT, join(e.parentPath, e.name)).split("\\").join("/"));

test("the release holds the manifest, LICENSE and the files only a string names", () => {
  const files = releaseFiles();
  for (const f of ["manifest.json", "LICENSE", "src/background.js", "src/popup/popup.html", "icons/icon128.png",
    // named only by executeScript({ files }), the background's page table, getURL or a classic <script>
    "src/modules/discord/collector.js", "src/modules/messenger/read.js", "src/modules/reddit/offscreen.html",
    "src/modules/discord/export.html", "src/modules/claude-sessions/page.html", "src/modules/youtube/page.js"]) {
    assert.ok(files.includes(f), `${f} ships`);
  }
  for (const f of files) assert.match(f, /^(?:manifest\.json|LICENSE|src\/|icons\/)/, `${f} is extension, not repo`);
  assert.ok(!files.some((f) => f.startsWith("src/convert/")), "the CLI's converters stay out");
});

// the inverse: a file the walker can't see (a new kind of reference) would quietly drop
// out of the release. Every file under src/ and icons/ ships, is the CLI's (reachable
// from bin/leket.js), or is named here with its reason. Gap: a file both sides use
// counts as the CLI's even when the extension loads it in a form the scanner misses
// (shared modules like src/modules/youtube/extract.js), so for those this guard alone
// proves nothing — the release smoke covers only the flows it runs
const NOT_SHIPPED = {
  "icons/source/": "the SVGs the PNGs are drawn from; Chrome loads the PNGs",
};
test("every src/ and icons/ file ships, belongs to the CLI, or is excluded with a reason", () => {
  const shipped = new Set(releaseFiles());
  const cli = new Set(closure(ROOT, ["bin/leket.js"]));
  const orphans = [...walk(join(ROOT, "src")), ...walk(join(ROOT, "icons"))]
    .filter((f) => !shipped.has(f) && !cli.has(f) && !Object.keys(NOT_SHIPPED).some((p) => f.startsWith(p)));
  assert.deepEqual(orphans, [], "neither loaded by the extension nor by the CLI: a reference tools/release.js can't follow?");
});

test("references: relative and root paths resolve, URLs and comments in parens don't", () => {
  const html = `<script src="../messenger/read.js"></script><script type="module" src="export.js?x=1"></script>
<link rel="stylesheet" href="style.css"><img src="https://example.com/a.png"><a href="#top">`;
  assert.deepEqual(references("src/modules/discord/export.html", html),
    ["src/modules/messenger/read.js", "src/modules/discord/export.js", "src/modules/discord/style.css"]);
  const js = `import {\n  a,\n  b,\n} from "./a.js";\nexport { c } from '../lib/c.js';\nimport "./side.js";
const m = await import("./lazy.js");\nchrome.scripting.executeScript({ files: ["src/modules/x/y.js"] });
const page = \`src/modules/x/page.html\`; // (src/lib/not-a-load.js) in prose
fetch("https://example.com/src/x.js");`;
  assert.deepEqual(references("src/modules/x/m.js", js),
    ["src/modules/x/a.js", "src/modules/lib/c.js", "src/modules/x/side.js", "src/modules/x/lazy.js",
      "src/modules/x/y.js", "src/modules/x/page.html"]);
});

test("a relative OUT_DIR works, and two builds of one tree are byte for byte the same", (t) => {
  const dir = scratch(t);
  const run = () => execFileSync(process.execPath, [join(ROOT, "tools", "release.js"), "out"], { cwd: dir, encoding: "utf8" }).trim();
  const first = run();
  assert.equal(first, join(dir, "out", `leket-${version()}.zip`));
  const bytes = readFileSync(first);
  assert.ok(run() === first && readFileSync(first).equals(bytes), "a rebuild matches");
});

test("references: a root path with a leading slash, and image or font types", () => {
  assert.deepEqual(references("src/bg.js", `chrome.runtime.getURL("/src/modules/x/page.html"); const f = "icons/a.webp";`),
    ["src/modules/x/page.html", "icons/a.webp"]);
});

test("references: .mjs modules, data-src and stylesheets", () => {
  assert.deepEqual(references("src/a.mjs", `import { x } from "./b.mjs";`), ["src/b.mjs"]);
  assert.deepEqual(references("src/p.html", `<img data-src="lazy.png" src="real.png">`), ["src/real.png"]);
  // an HTML attribute resolves relatively and never also reads as a root path
  // (the root-literal scan is scripts-only)
  assert.deepEqual(references("src/modules/x/p.html", `<img src="icons/a.png"><script src="/src/popup.js"></script>`),
    ["src/modules/x/icons/a.png", "src/popup.js"]);
  assert.deepEqual(references("src/s.css", `@import "base.css"; .a { background: url(img/bg.png) } .b { src: url("data:x") }`),
    ["src/base.css", "src/img/bg.png"]);
});

test("closure: a missing file, a climb out, a symlink or an unknown manifest key throws, naming who asked", (t) => {
  const dir = scratch(t);
  mkdirSync(join(dir, "src"));
  writeFileSync(join(dir, "src", "a.js"), `import "./gone.js";`);
  assert.throws(() => closure(dir, ["src/a.js"]), /src\/a\.js loads src\/gone\.js, which isn't there/);
  writeFileSync(join(dir, "src", "a.js"), `import "../../outside.js";`);
  assert.throws(() => closure(dir, ["src/a.js"]), /src\/a\.js reaches outside the extension: \.\.\/outside\.js/);
  // a seed that climbs out only once normalized
  assert.throws(() => closure(dir, ["src/../../outside.js"]), /manifest\.json reaches outside the extension/);
  writeFileSync(join(dir, "real.js"), "");
  symlinkSync(join(dir, "real.js"), join(dir, "src", "link.js"));
  assert.throws(() => closure(dir, ["src/link.js"]), /src\/link\.js, a symlink/);
  symlinkSync(join(dir, "src"), join(dir, "linked"));
  writeFileSync(join(dir, "src", "plain.js"), "");
  assert.throws(() => closure(dir, ["linked/plain.js"]), /loads linked\/plain\.js, under the symlink linked/);
  assert.throws(() => manifestFiles({ manifest_version: 3, sandbox: { pages: ["s.html"] } }), /"sandbox", which tools\/release\.js doesn't read/);
  assert.throws(() => manifestFiles({ manifest_version: 3, web_accessible_resources: [{ resources: ["icons/*.png"], matches: [] }] }),
    /names a pattern \(icons\/\*\.png\)/);
  // LICENSE goes through the same check
  writeFileSync(join(dir, "manifest.json"), JSON.stringify({ manifest_version: 3, version: "1.0.0" }));
  assert.throws(() => releaseFiles(dir), /loads LICENSE, which isn't there/);
});

test("the zip holds leket/<each release file>, deflated, named for the manifest's version", (t) => {
  const dir = scratch(t);
  const zip = writeZip(dir);
  assert.equal(zip, join(dir, `leket-${version()}.zip`));
  const listing = JSON.parse(execFileSync("python3", ["-I", "-c",
    "import json,sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); print(json.dumps([[i.filename,i.compress_type,i.date_time] for i in z.infolist()]))", zip],
  { encoding: "utf8" }));
  assert.deepEqual(listing.map(([n]) => n).sort(), releaseFiles().map((f) => `${FOLDER}/${f}`));
  assert.equal(listing.find(([n]) => n === `${FOLDER}/src/background.js`)[1], 8, "deflated");
  // every entry carries the fixed STAMP as its DOS stamp: TZ=UTC pins it to midnight
  // UTC whatever the builder's zone (this file's children run under UTC+9, POSIX `JST-9`)
  for (const [name, , stamp] of listing) assert.deepEqual(stamp, [2020, 1, 1, 0, 0, 0], `${name} is stamped 2020-01-01 00:00:00 UTC`);
  assert.deepEqual(readdirSync(dir), [`leket-${version()}.zip`], "the staging folder is gone");
});

// The workflow tests below read the YAML through PyYAML. True when it is there; without
// it the test is skipped, except in CI, where it throws.
const pyYaml = (t) => {
  try { execFileSync("python3", ["-I", "-c", "import yaml"], { stdio: ["ignore", "ignore", "pipe"] }); }
  catch (err) {
    // in CI the guard must not silently vanish: GitHub's runners ship PyYAML, so a
    // missing module there means the workflow checks are quietly not running
    const detail = err.stderr?.toString().trim() || err.message || "no diagnostic output";
    // any CI value counts as CI except explicit opt-outs (false/0): a silent skip here
    // hides a broken guard, while a loud throw names the fix
    const { CI, GITHUB_ACTIONS } = process.env;
    if (GITHUB_ACTIONS === "true" || (Boolean(CI) && !/^(?:0|false)$/i.test(CI))) {
      throw new Error(`PyYAML probe failed in CI, so the workflow guards can't run: ${detail}`, { cause: err });
    }
    t.skip(`PyYAML probe failed: ${detail}`); return false;
  }
  return true;
};
// One workflow file, parsed. PyYAML reads the key `on` as the boolean true (YAML 1.1),
// which json.dumps writes as "true": `on` is put back under its own name.
const workflow = (name) => {
  const wf = JSON.parse(execFileSync("python3", ["-I", "-c",
    "import json, sys, yaml; print(json.dumps(yaml.safe_load(open(sys.argv[1]))))", join(ROOT, ".github", "workflows", name)],
  { encoding: "utf8" }));
  if (wf.true !== undefined && wf.on === undefined) { wf.on = wf.true; delete wf.true; }
  return wf;
};

// the workflows' shell has no CI check that catches a broken block (a review round of
// #229 left a stray `fi` behind an edit, and the workflow only fails live), so parse them
test("every run block in every workflow file parses as bash", (t) => {
  if (!pyYaml(t)) return;
  const files = readdirSync(join(ROOT, ".github", "workflows")).filter((f) => f.endsWith(".yml") || f.endsWith(".yaml"));
  execFileSync("python3", ["-I", "-c", [
    "import subprocess, sys, yaml",
    "checked = 0",
    "for path in sys.argv[1:]:",
    "    wf = yaml.safe_load(open(path))",
    "    blocks = [s['run'] for j in wf['jobs'].values() for s in j.get('steps', []) if s.get('run')]",
    "    for b in blocks:",
    "        p = subprocess.run(['bash', '-n'], input=b, text=True, capture_output=True)",
    "        assert p.returncode == 0, path + ': a run block fails bash -n:\\n' + p.stderr",
    "    checked += len(blocks)",
    "assert checked, 'no run blocks found in any workflow'",
  ].join("\n"), ...files.map((f) => join(ROOT, ".github", "workflows", f))], { stdio: "inherit" });
});

// The zip a person installs is built before anything from outside the repository has run
// in its job (the smoke's browser install is npm, apt and a download, with sudo at hand).
// Its sha256 leaves that job as a job output, which no later job can rewrite, and the two
// places that use the bytes check them against it: the smoke that loads the zip, and the
// publish that ships it. So the bytes tested are the bytes built, and the bytes published.
test("the release zip is built in a job of its own with nothing installed first, and the smoke and the publish check its sha256", (t) => {
  if (!pyYaml(t)) return;
  const ci = workflow("ci.yml");
  const release = workflow("release.yml");
  const steps = (job) => job.steps || [];
  const builds = (s) => typeof s.run === "string" && s.run.includes("tools/release.js");
  const action = (s) => String(s.uses || "").replace(/@[0-9a-f]{40}$/, "@<sha>");
  const at = (job, step, what) => { const i = steps(job).indexOf(step); assert.ok(i >= 0, `${what} is missing`); return i; };

  // one job builds the zip, and no other job in CI or the release does
  const builders = [["ci.yml", ci], ["release.yml", release]].flatMap(([file, wf]) =>
    Object.entries(wf.jobs).filter(([, job]) => steps(job).some(builds)).map(([name]) => `${file}:${name}`));
  assert.deepEqual(builders, ["ci.yml:package"]);
  const pkg = ci.jobs.package;
  assert.equal(pkg.needs, undefined, "the package job waits for no other job");
  const build = steps(pkg).find(builds);
  // before the build: the checkout and Node, each pinned to a commit, and no shell at all
  assert.deepEqual(steps(pkg).slice(0, at(pkg, build, "the build step")).map((s) => [action(s), s.run]),
    [["actions/checkout@<sha>", undefined], ["actions/setup-node@<sha>", undefined]]);
  // and the job's own shell installs and fetches nothing
  for (const s of steps(pkg)) {
    if (s.run) assert.doesNotMatch(s.run, /\b(?:npx|npm|pnpm|yarn|apt|apt-get|pip|pip3|curl|wget|sudo)\b/);
  }
  // the zip's sha256 is the job's output, and the reusable workflow's
  assert.match(build.run, /sha256sum/);
  assert.equal(pkg.outputs.sha256, `\${{ steps.${build.id}.outputs.sha256 }}`);
  assert.equal(ci.on.workflow_call.outputs.sha256.value, "${{ jobs.package.outputs.sha256 }}");
  const upload = steps(pkg).find((s) => action(s) === "actions/upload-artifact@<sha>");
  assert.ok(at(pkg, upload, "the upload step") > at(pkg, build, "the build step"));
  const artifact = upload.with.name;

  // the smoke loads that artifact, and only once its sha256 matches
  const smoke = ci.jobs.smoke;
  assert.deepEqual([smoke.needs].flat(), ["package"]);
  const fetched = steps(smoke).find((s) => action(s) === "actions/download-artifact@<sha>" && s.with.name === artifact);
  const checked = steps(smoke).find((s) => /sha256sum -c/.test(s.run || ""));
  const ran = steps(smoke).find((s) => /npm run smoke/.test(s.run || ""));
  assert.ok(at(smoke, fetched, "the smoke's download") < at(smoke, checked, "the smoke's sha256 check"));
  assert.ok(at(smoke, checked, "the smoke's sha256 check") < at(smoke, ran, "the smoke run"));
  assert.equal(checked.env.SHA256, "${{ needs.package.outputs.sha256 }}");
  assert.ok(checked.run.indexOf("sha256sum -c") < checked.run.indexOf("unzip "), "checked before it is unzipped");

  // the publish ships that artifact, and only once its sha256 matches; the notes name it
  const publish = release.jobs.publish;
  assert.ok([publish.needs].flat().includes("ci"));
  const got = steps(publish).find((s) => action(s) === "actions/download-artifact@<sha>" && s.with.name === artifact);
  const ships = steps(publish).find((s) => /gh release (?:create|upload)/.test(s.run || ""));
  assert.ok(at(publish, got, "the publish's download") < at(publish, ships, "the publish step"));
  assert.equal(ships.env.SHA256, "${{ needs.ci.outputs.sha256 }}");
  const check = ships.run.indexOf("sha256sum -c");
  assert.ok(check >= 0 && check < ships.run.search(/gh release (?:create|upload)/), "checked before anything is released");
  assert.match(ships.run, /sha256 of leket-%s\.zip: %s[^\n]*\n[^\n]*"\$SHA256" > "\$RUNNER_TEMP\/notes\.md"/, "the release notes carry the sha256");
});

// The part of GitHub's expression language a job's `if` here uses: ==, &&, ||, brackets,
// 'strings', a.b.c lookups, contains() and fromJSON(). As on GitHub, strings compare
// without regard to case, a missing property is "", and contains() looks for a part of a
// string or a whole item of a list.
function evalIf(src, context) {
  const tokens = src.match(/'(?:[^']|'')*'|&&|\|\||==|[(),]|[A-Za-z_][\w.-]*/g);
  assert.equal(tokens.join("").replace(/\s+/g, ""), src.replace(/\s+/g, ""), "an `if` this test can read");
  let at = 0;
  const same = (a, b) => (typeof a === "string" && typeof b === "string" ? a.toLowerCase() === b.toLowerCase() : a === b);
  const take = (want) => { assert.equal(tokens[at], want); at++; };
  const lookup = (path) => path.split(".").reduce((o, k) => (o == null ? undefined : o[k]), context) ?? "";
  const primary = () => {
    const t = tokens[at++];
    if (t === "(") { const v = or(); take(")"); return v; }
    if (t.startsWith("'")) return t.slice(1, -1).replaceAll("''", "'");
    if (tokens[at] !== "(") return lookup(t);
    at++;
    const args = [];
    while (tokens[at] !== ")") { args.push(or()); if (tokens[at] === ",") at++; }
    at++;
    if (t === "fromJSON") return JSON.parse(args[0]);
    assert.equal(t, "contains", "a function this test knows");
    return Array.isArray(args[0]) ? args[0].some((item) => same(item, args[1]))
      : String(args[0]).toLowerCase().includes(String(args[1]).toLowerCase());
  };
  const equal = () => { const left = primary(); if (tokens[at] !== "==") return left; at++; return same(left, primary()); };
  const and = () => { let v = equal(); while (tokens[at] === "&&") { at++; const r = equal(); v = v && r; } return v; };
  function or() { let v = and(); while (tokens[at] === "||") { at++; const r = and(); v = v || r; } return v; }
  const out = or();
  assert.equal(at, tokens.length, "the whole `if` was read");
  return Boolean(out);
}

// claude.yml runs an agent on what a person wrote: only the repository's owner, its
// members and its collaborators may start it, whichever event carries the mention
test("the Claude workflow starts only for the owner, members and collaborators", (t) => {
  if (!pyYaml(t)) return;
  const wf = workflow("claude.yml");
  const jobs = Object.values(wf.jobs);
  assert.equal(jobs.length, 1);
  const runs = (event_name, event) => evalIf(jobs[0].if, { github: { event_name, event } });
  // each event the workflow listens to, with the mention where that event carries it
  const events = {
    issue_comment: (who) => ({ comment: { body: "@claude look", author_association: who } }),
    pull_request_review_comment: (who) => ({ comment: { body: "@claude look", author_association: who } }),
    pull_request_review: (who) => ({ review: { body: "@claude look", author_association: who } }),
    issues: (who) => ({ issue: { title: "a title", body: "@claude look", author_association: who } }),
  };
  assert.deepEqual(Object.keys(wf.on).sort(), Object.keys(events).sort(), "every trigger has a case here");
  // every value GitHub gives author_association
  const allowed = ["OWNER", "MEMBER", "COLLABORATOR"];
  const others = ["CONTRIBUTOR", "FIRST_TIMER", "FIRST_TIME_CONTRIBUTOR", "MANNEQUIN", "NONE", ""];
  for (const [name, event] of Object.entries(events)) {
    for (const who of allowed) assert.equal(runs(name, event(who)), true, `${name} from ${who} starts it`);
    for (const who of others) assert.equal(runs(name, event(who)), false, `${name} from ${who || "nobody"} starts nothing`);
    // someone allowed, on another person's thread, without the mention: nothing
    const quiet = event("OWNER");
    for (const part of Object.values(quiet)) { part.body = "no mention"; }
    assert.equal(runs(name, quiet), false, `${name} without the mention starts nothing`);
  }
  // an issue whose title carries the mention, by its author's standing
  assert.equal(runs("issues", { issue: { title: "@claude", body: "", author_association: "MEMBER" } }), true);
  assert.equal(runs("issues", { issue: { title: "@claude", body: "", author_association: "NONE" } }), false);
  // a comment's standing is the commenter's, not the issue author's
  assert.equal(runs("issue_comment", { issue: { author_association: "OWNER" }, comment: { body: "@claude", author_association: "NONE" } }), false);
});
