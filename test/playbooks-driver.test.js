// src/modules/playbooks/driver.js: each function is injected into the Books tab through
// chrome.scripting.executeScript({ func }), which serializes it with toString() — so each
// must stand entirely on its own. The smoke's playbooks scenario runs them for real
// against a synthetic library page, including the fail-closed Export guard.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as driver from "../src/modules/playbooks/driver.js";

const FUNCS = ["exportUpload", "listLibrary", "pauseInTab"];

test("the driver module exports only its injected functions", () => {
  assert.deepEqual(Object.keys(driver).sort(), FUNCS);
});

test("every driver function parses alone and names none of its module's other top-level names", () => {
  const moduleSource = readFileSync(new URL("../src/modules/playbooks/driver.js", import.meta.url), "utf8");
  assert.doesNotMatch(moduleSource, /^\s*import\s/m, "driver.js imports something the injected copy can't have");
  const names = new Set();
  for (const m of moduleSource.matchAll(/^(?:export\s+)?(?:async\s+)?(?:const|let|var|class|function\*?)\s+([A-Za-z_$][\w$]*)/gm)) {
    names.add(m[1]);
  }
  // the scan must see the module's own top-level names, or the check below checks nothing
  for (const fn of FUNCS) assert.ok(names.has(fn), `the top-level scan missed ${fn}`);
  for (const fn of FUNCS) {
    const src = driver[fn].toString();
    assert.equal(typeof new Function(`return ${src}`)(), "function", `${fn} doesn't parse alone`);
    for (const name of names) {
      if (name === fn) continue;
      assert.doesNotMatch(src, new RegExp(`\\b${name}\\b`), `${fn} references ${name}`);
    }
  }
});

test("pauseInTab resolves after its wait", async () => {
  assert.equal(await driver.pauseInTab(1), true);
  assert.equal(await driver.pauseInTab("x"), true);
});
