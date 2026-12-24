// tools/backlog-check.js, on made-up task files only: the real backlog/ is checked by its
// own CI step, so a change to task files alone never needs a suite run.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { check, readFields } from "../tools/backlog-check.js";

const CHECK = fileURLToPath(new URL("../tools/backlog-check.js", import.meta.url));
const config = 'project_name: "x"\nstatuses: ["To Do", "In Progress", "Done"]\nlabels: [discord, chat-outputs]\n';
const task = ({ id = "TASK-1", title = "A task", status = "To Do", labels = "labels:\n  - discord" } = {}) =>
  `---\nid: ${id}\ntitle: ${title}\nstatus: ${status}\nassignee: []\n${labels}\ndependencies: []\n---\n\n## Description\n\nlabels: not a field here\n`;
const one = (text, name = "task-1 - A-task.md") => check({ config, files: [{ name, text }] });

test("readFields: inline lists, block lists, quotes, and a colon inside a value", () => {
  assert.deepEqual(readFields("id: TASK-1\ntitle: 'Reddit: a save'\nlabels:\n  - a\n  - 'b'\ndeps: []\nof: [\"To Do\", c]"),
    { id: "TASK-1", title: "Reddit: a save", labels: ["a", "b"], deps: [], of: ["To Do", "c"] });
});

test("sound tasks pass: block labels, inline labels, none, a subtask id, CRLF", () => {
  assert.deepEqual(one(task()), []);
  assert.deepEqual(one(task({ labels: "labels: [discord, chat-outputs]" })), []);
  assert.deepEqual(one(task({ labels: "labels: []" })), []);
  assert.deepEqual(one(task({ id: "TASK-32.1" }), "task-32.1 - A-task.md"), []);
  assert.deepEqual(one(task().replaceAll("\n", "\r\n")), []);
});

test("each problem is named with its file", () => {
  const f = "task-1 - A-task.md: ";
  assert.deepEqual(one(task({ labels: "labels:\n  - discord\n  - dicsord" })), [`${f}label "dicsord" isn't in config.yml`]);
  assert.deepEqual(one(task({ labels: "labels: [discord, tests]" })), [`${f}label "tests" isn't in config.yml`]);
  assert.deepEqual(one(task({ labels: "labels: discord" })), [`${f}no labels list (write labels: [] for none)`]);
  assert.deepEqual(one(task({ status: "Doing" })), [`${f}status "Doing" isn't in config.yml`]);
  assert.deepEqual(one(task({ title: "" })), [`${f}no title`]);
  assert.deepEqual(one(task({ id: "TASK-2" })), [`${f}its id is TASK-2, which its file name doesn't start with`]);
  assert.deepEqual(one(task({ id: "" })), [`${f}no id`]);
  assert.deepEqual(one(task().replace("\n---\n", "\n")), [`${f}no frontmatter between two --- lines`]);
  assert.deepEqual(one(`<<<<<<< HEAD\n${task()}`), [`${f}no frontmatter between two --- lines`]);
});

test("two files with one id are a problem", () => {
  const files = ["task-1 - A.md", "task-1 - B.md"].map((name) => ({ name, text: task() }));
  assert.deepEqual(check({ config, files }), ["task-1 - B.md: TASK-1 is also the id of task-1 - A.md"]);
});

test("a config with no statuses or labels is a problem, not a pass", () => {
  assert.deepEqual(check({ config: "labels: [a]", files: [] }), ["config.yml: no statuses list"]);
  assert.deepEqual(check({ config: 'statuses: ["Done"]\nlabels:', files: [] }), ["config.yml: no labels list"]);
});

test("the command: 0 on a sound backlog, 1 on a problem or on no task files", (t) => {
  const dir = mkdtempSync(join(process.env.CLAUDE_JOB_DIR ? join(process.env.CLAUDE_JOB_DIR, "tmp") : tmpdir(), "backlog-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const run = () => spawnSync(process.execPath, [CHECK, dir], { encoding: "utf8" });
  mkdirSync(join(dir, "tasks"));
  writeFileSync(join(dir, "config.yml"), config);
  assert.match(run().stderr, /no task files in/);
  assert.equal(run().status, 1);
  writeFileSync(join(dir, "tasks", "task-1 - A-task.md"), task());
  assert.deepEqual([run().status, run().stdout], [0, "backlog-check: 1 task file, all fine\n"]);
  writeFileSync(join(dir, "tasks", "task-2 - B.md"), task({ id: "TASK-2", status: "Doing" }));
  const bad = run();
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /^task-2 - B\.md: status "Doing" isn't in config\.yml\nbacklog-check: 1 problem\./);
});
