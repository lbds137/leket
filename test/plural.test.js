// src/lib/plural.js (TASK-64): the one count-and-noun helper, the converters' `word` name
// for it, and Messenger's page-script copy in read.js, which can't import it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { plural, were } from "../src/lib/plural.js";
import { word, were as convertWere } from "../src/convert/common.js";

const CASES = [
  [[0, "message"], "0 messages"],
  [[1, "message"], "1 message"],
  [[2, "message"], "2 messages"],
  [["1", "reply", "replies"], "1 reply"],
  [["3", "reply", "replies"], "3 replies"],
  [[1, "stretch", "stretches"], "1 stretch"],
  [["?", "point"], "? points"],
  [["<b>1</b>", "group"], "<b>1</b> groups"],
];

test("plural names the count with its noun in the right number; a string count reads as its number", () => {
  for (const [args, want] of CASES) assert.equal(plural(...args), want, JSON.stringify(args));
  assert.equal(were(1), "was");
  assert.equal(were("1"), "was");
  assert.equal(were(0), "were");
  assert.equal(were(2), "were");
});

test("the converters' word and were are this plural and were", () => {
  assert.equal(word, plural);
  assert.equal(convertWere, were);
});

test("Messenger's read.js copy gives the same answers (a page script can't import)", () => {
  const src = readFileSync(new URL("../src/modules/messenger/read.js", import.meta.url), "utf8");
  const mod = { exports: {} };
  vm.runInNewContext(src, { module: mod });
  for (const [args, want] of CASES) assert.equal(mod.exports.plural(...args), want, JSON.stringify(args));
});

test("the YouTube driver's inline copy gives the same answers (executeScript serializes it, so it can't import)", () => {
  const src = readFileSync(new URL("../src/modules/youtube/driver.js", import.meta.url), "utf8");
  const line = src.match(/^  const plural = (.+);$/m);
  assert.ok(line, "driver.js no longer carries a `  const plural = …;` line");
  const plural = vm.runInNewContext(`(${line[1]})`);
  for (const [args, want] of CASES) assert.equal(plural(...args), want, JSON.stringify(args));
});
