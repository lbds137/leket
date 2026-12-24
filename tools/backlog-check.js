#!/usr/bin/env node
// Checks the task files in backlog/tasks/ against backlog/config.yml: the backlog CLI lists
// a task whose label or status nobody declared, and says nothing. Each file needs its
// frontmatter, an id that matches its name and no other file's, a title, a declared status
// and declared labels.
//
// CI runs this as its own step and no test reads the real backlog/, on purpose: a change to
// task files alone can't turn the suite red, so it needs this check and not a suite run.
//
//   node tools/backlog-check.js [backlog dir]    prints each problem and exits 1, or the count
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const unquote = (s) => s.trim().replace(/^(["'])(.*)\1$/, "$2");
const inlineList = (s) => s.trim().slice(1, -1).split(",").map(unquote).filter(Boolean);

// The YAML the backlog CLI writes, not YAML at large: top-level `key: value`, `key: [a, b]`,
// and a `key:` followed by `  - item` lines. Any other value stays as its text.
export function readFields(yaml) {
  const fields = {};
  let key = null;
  for (const line of yaml.split(/\r?\n/)) {
    const top = line.match(/^([a-z_]+):(.*)$/);
    const item = line.match(/^\s+-\s+(.*)$/);
    if (top) {
      key = top[1];
      const value = top[2].trim();
      fields[key] = /^\[.*\]$/.test(value) ? inlineList(value) : unquote(value);
    } else if (item && key) {
      if (!Array.isArray(fields[key])) fields[key] = [];
      fields[key].push(unquote(item[1]));
    }
  }
  return fields;
}

// files: [{ name, text }]. Returns one line per problem.
export function check({ config, files }) {
  const declared = readFields(config);
  for (const key of ["statuses", "labels"]) {
    if (!Array.isArray(declared[key]) || !declared[key].length) return [`config.yml: no ${key} list`];
  }
  const problems = [];
  const seen = new Map();
  for (const { name, text } of files) {
    const say = (what) => problems.push(`${name}: ${what}`);
    const front = text.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
    if (!front) { say("no frontmatter between two --- lines"); continue; }
    const task = readFields(front[1]);

    const named = name.match(/^(task-[\d.]+) - .+\.md$/)?.[1];
    if (!task.id) say("no id");
    else if (task.id.toLowerCase() !== named) say(`its id is ${task.id}, which its file name doesn't start with`);
    if (task.id && seen.has(task.id)) say(`${task.id} is also the id of ${seen.get(task.id)}`);
    else seen.set(task.id, name);

    if (!task.title) say("no title");
    if (!declared.statuses.includes(task.status)) say(`status "${task.status ?? ""}" isn't in config.yml`);
    if (!Array.isArray(task.labels)) say("no labels list (write labels: [] for none)");
    else for (const l of task.labels) if (!declared.labels.includes(l)) say(`label "${l}" isn't in config.yml`);
  }
  return problems;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = process.argv[2] ?? fileURLToPath(new URL("../backlog", import.meta.url));
  const tasks = join(dir, "tasks");
  const names = existsSync(tasks) ? readdirSync(tasks).filter((n) => n.endsWith(".md")).sort() : [];
  if (!names.length) { console.error(`backlog-check: no task files in ${tasks}`); process.exit(1); }
  const files = names.map((name) => ({ name, text: readFileSync(join(tasks, name), "utf8") }));
  const problems = check({ config: readFileSync(join(dir, "config.yml"), "utf8"), files });
  for (const p of problems) console.error(p);
  if (problems.length) {
    console.error(`backlog-check: ${problems.length} problem${problems.length === 1 ? "" : "s"}. Fix the task file, or add a new label to backlog/config.yml.`);
    process.exit(1);
  }
  console.log(`backlog-check: ${files.length} task file${files.length === 1 ? "" : "s"}, all fine`);
}
