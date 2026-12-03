import { test } from "node:test";
import assert from "node:assert/strict";
import { MESSENGER_HANG_URL, messengerCollectorPage } from "./smoke-page.mjs";

// The smoke suite's synthetic pages are template literals whose inline scripts run in the
// browser. An identifier left uninterpolated inside that script text (e.g. the builder's
// own flag) or a TDZ in the module kills the page at load, and the failure only shows on
// the VM. This canary executes the builder in Node against a DOM stub — no browser — and
// asserts the page script runs clean and builds its rows, for both stall variants. It
// imports test/smoke-page.mjs directly: importing smoke.mjs would run the whole suite's
// side effects (it boots the extension), which is why the builders live in their own module.

const runPageScript = (html) => {
  // non-greedy: one block today, but a second block later must not make this span both
  // (the script body can't contain "</script>", so the first terminator is always the real one)
  const m = html.match(/<script>\(\(\) => \{([\s\S]*?)\}\)\(\)<\/script>/);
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
    const children = runPageScript(messengerCollectorPage(stall));
    const rows = children.slice(1); // the first child is the header img
    const expect = stall ? 13 : 12;
    assert.equal(rows.length, expect, `stall=${stall}: ${rows.length} rows, want ${expect}`);
    const mc03 = rows.find((r) => r.dataset.messageId === "mc-03");
    assert.ok(mc03, `stall=${stall}: mc-03 row missing`);
    const img = mc03.children.find((c) => c.tag === "img");
    assert.ok(img && img.src.startsWith("data:image/jpeg"), `stall=${stall}: mc-03 img missing or not a data jpeg`);
    const mc13 = rows.find((r) => r.dataset.messageId === "mc-13");
    if (stall) {
      assert.ok(mc13 && mc13.children.some((c) => c.src === MESSENGER_HANG_URL), "stall=true: mc-13 hang img missing");
    } else {
      assert.ok(!mc13, "stall=false: mc-13 must not exist");
    }
  }
});
