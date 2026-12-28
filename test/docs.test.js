// The README and docs/ keep up with the code: every module, button and converter is
// named, and every relative link lands on a file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { MODULES } from "../src/modules/registry.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path) => readFileSync(join(root, path), "utf8");
// user documentation: docs/design/ is history, and must not satisfy these
const pages = ["README.md", ...readdirSync(join(root, "docs")).filter((f) => f.endsWith(".md")).map((f) => `docs/${f}`)];

test("the README's table names every module as the popup titles it", () => {
  const cells = read("README.md").split("\n").filter((l) => l.startsWith("|"))
    // a cell that is one link counts by its text
    .flatMap((l) => l.split("|").map((c) => c.trim().replace(/^\[([^\]]*)\]\([^)]*\)$/, "$1")));
  assert.deepEqual(MODULES.map((m) => m.title).filter((t) => !cells.includes(t)), []);
});

test("every button label is named in the README or docs/", () => {
  const all = pages.map(read).join("\n");
  const labels = MODULES.flatMap((m) => m.commands.map((c) => c.label));
  assert.deepEqual(labels.filter((l) => !all.includes(l)), []);
});

// a save of a conversation is not only the saver's own data, and the first page says so
test("the README's Good to know says a save holds other people's names, messages and pictures", () => {
  const readme = read("README.md");
  const start = readme.indexOf("## Good to know");
  assert.ok(start >= 0, "the Good to know section");
  const section = readme.slice(start, readme.indexOf("\n## ", start + 1));
  const bullet = section.split("\n").find((l) => l.startsWith("- ") && /other people/i.test(l));
  assert.ok(bullet, "a bullet about other people's data");
  for (const word of ["names", "messages", "pictures"]) assert.ok(bullet.includes(word), `${word} in: ${bullet}`);
});

// Chrome grants every host at install, so the page explains each one, and only those. Two
// entries on one host would need a line each: the second grant wants its own reason
test("docs/install-and-update.md has one line for each host the manifest asks for", () => {
  const doc = read("docs/install-and-update.md");
  const start = doc.indexOf("## Which sites Leket can reach");
  assert.ok(start >= 0, "the section on sites");
  const section = doc.slice(start, doc.indexOf("\n## ", start + 1));
  const listed = [...section.matchAll(/^- `([^`]+)`: \S/gm)].map((m) => m[1]);
  const hosts = JSON.parse(read("manifest.json")).host_permissions.map((p) => p.replace(/^\w+:\/\//, "").split("/")[0]);
  assert.deepEqual(listed, hosts);
});

test("every `leket convert` format is in docs/command-line.md", () => {
  const cli = read("bin/leket.js");
  const start = cli.indexOf("async function convertMain");
  assert.ok(start >= 0, "convertMain not found in bin/leket.js");
  const body = cli.slice(start, cli.indexOf("\n}\n", start));
  const kinds = [...new Set([...body.matchAll(/kind [!=]== "([a-z][a-z-]*)"/g)].map((m) => m[1]))];
  assert.ok(kinds.length >= 11, `only found ${kinds.join(", ")}`);
  const doc = read("docs/command-line.md");
  assert.deepEqual(kinds.filter((k) => !doc.includes(`leket.js convert ${k} `)), []);
});

test("every relative link in the README and docs/ lands on a file", () => {
  const broken = [];
  for (const page of pages) {
    // fenced blocks and code spans show link syntax without being links
    const prose = read(page).replace(/```[\s\S]*?```/g, "").replace(/`[^`\n]*`/g, "");
    for (const [, target] of prose.matchAll(/\]\(([^)\s]+)\)/g)) {
      if (/^([a-z]+:|#)/i.test(target)) continue;
      if (!existsSync(join(root, dirname(page), target.split("#")[0]))) broken.push(`${page}: ${target}`);
    }
  }
  assert.deepEqual(broken, []);
});
