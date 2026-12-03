import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// The smoke suite's synthetic pages are template literals whose inline scripts run in the
// browser. An identifier left uninterpolated inside that script text (e.g. the builder's
// own flag) or a TDZ in the module kills the page at load, and the failure only shows on
// the VM. This canary executes the builder in Node against a DOM stub — no browser — and
// asserts the page script runs clean and builds its rows, for both stall variants.

const smokeSrc = readFileSync(join(import.meta.dirname, "smoke", "smoke.mjs"), "utf8");

const HANG_URL = "https://scontent.smoke.fbcdn.net/v/t1/hang.jpg?oh=smoke";

const buildPage = (stall) => {
  const startMark = "const messengerCollectorPage = (stall) =>";
  const start = smokeSrc.indexOf(startMark);
  assert.ok(start >= 0, "messengerCollectorPage builder not found in smoke.mjs");
  const endMark = "</body></html>`;";
  const end = smokeSrc.indexOf(endMark, start);
  assert.ok(end >= 0, "messengerCollectorPage builder end not found");
  const builderSrc = smokeSrc.slice(start, end + endMark.length);
  const makeBuilder = new Function("MESSENGER_HANG_URL", `${builderSrc}; return messengerCollectorPage;`);
  return makeBuilder(HANG_URL)(stall);
};

const runPageScript = (html) => {
  const m = html.match(/<script>\(\(\) => \{([\s\S]*)\}\)\(\)<\/script>/);
  assert.ok(m, "page inline script not found");
  const makeEl = (tag) => ({
    tag, children: [], dataset: {}, style: {},
    width: 0, height: 0, src: "",
    getContext: () => ({ fillRect: () => {} }),
    toDataURL: () => "data:image/jpeg;base64,c3R1Yg==",
    appendChild(c) { this.children.push(c); return c; },
  });
  const scroller = makeEl("div");
  const document = {
    getElementById: (id) => (id === "scroller" ? scroller : null),
    createElement: (tag) => makeEl(tag),
  };
  const URLStub = { createObjectURL: () => "blob:stub" };
  const BlobStub = class {};
  const windowStub = { addEventListener: () => {} };
  const fn = new Function("document", "URL", "Blob", "window", m[1]);
  fn(document, URLStub, BlobStub, windowStub);
  return scroller.children;
};

test("the smoke messenger page builder produces a script that runs clean and builds its rows (both stall variants)", () => {
  for (const stall of [false, true]) {
    const children = runPageScript(buildPage(stall));
    const rows = children.slice(1); // the first child is the header img
    const expect = stall ? 13 : 12;
    assert.equal(rows.length, expect, `stall=${stall}: ${rows.length} rows, want ${expect}`);
    const mc03 = rows.find((r) => r.dataset.messageId === "mc-03");
    assert.ok(mc03, `stall=${stall}: mc-03 row missing`);
    const img = mc03.children.find((c) => c.tag === "img");
    assert.ok(img && img.src.startsWith("data:image/jpeg"), `stall=${stall}: mc-03 img missing or not a data jpeg`);
    const mc13 = rows.find((r) => r.dataset.messageId === "mc-13");
    if (stall) {
      assert.ok(mc13 && mc13.children.some((c) => c.src === HANG_URL), "stall=true: mc-13 hang img missing");
    } else {
      assert.ok(!mc13, "stall=false: mc-13 must not exist");
    }
  }
});
