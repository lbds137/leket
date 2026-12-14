// src/lib/panel-move.js against a small fake DOM: the Move button, its click, arrow keys,
// the stored corner per panel, a drag that settles on the nearest corner, and the
// manifest's storage permission tracking the one user of chrome.storage.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";

const SOURCE = readFileSync(new URL("../src/lib/panel-move.js", import.meta.url), "utf8");

class El {
  constructor(tag) {
    this.tagName = tag.toUpperCase();
    this.style = {};
    this.dataset = {};
    this.attrs = {};
    this.children = [];
    this.listeners = {};
    this.parent = null;
    this.connected = true;
    this.textContent = "";
    this.rect = { left: 0, top: 0, width: 200, height: 100 };
  }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return this.attrs[k] ?? null; }
  hasAttribute(k) { return k in this.attrs; }
  addEventListener(type, fn, opts = false) {
    const capture = Boolean(typeof opts === "boolean" ? opts : opts?.capture);
    (this.listeners[type] ||= []).push({ fn, capture });
  }
  fire(type, init = {}) {
    const e = { type, defaultPrevented: false, propagationStopped: false, currentTarget: this, button: 0, pointerId: 1,
      preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this.propagationStopped = true; }, ...init };
    for (const { fn } of [...(this.listeners[type] || [])]) fn(e);
    return e;
  }
  appendChild(c) { c.parent = this; this.children.push(c); return c; }
  insertBefore(c, ref) { c.parent = this; const i = this.children.indexOf(ref); this.children.splice(i < 0 ? 0 : i, 0, c); return c; }
  get firstChild() { return this.children[0] || null; }
  querySelector(sel) {
    if (sel !== "[data-leket-move]") throw new Error(`fake DOM: unexpected selector ${sel}`);
    return this.children.find((c) => "leketMove" in c.dataset) || null;
  }
  get isConnected() { return this.connected; }
  get offsetWidth() { return this.rect.width; }
  get offsetHeight() { return this.rect.height; }
  // the panel's box follows its inline left/top during a drag
  getBoundingClientRect() {
    const left = parseFloat(this.style.left), top = parseFloat(this.style.top);
    return { ...this.rect, left: Number.isNaN(left) ? this.rect.left : left, top: Number.isNaN(top) ? this.rect.top : top };
  }
  setPointerCapture() {}
  releasePointerCapture() {}
}

// loads the mover into a fresh world holding `panels` (by id) and a chrome.storage.local
// that starts as `stored`; resolves once a stored corner has been read back
async function load({ panels = {}, stored = {}, noChrome = false, gate = null, reduce = false } = {}) {
  const writes = [];
  const local = {
    // `gate`, a promise, holds the stored corner back until the test releases it
    get: async (key) => { if (gate) await gate; return key in stored ? { [key]: stored[key] } : {}; },
    set: async (obj) => { writes.push(obj); Object.assign(stored, obj); },
  };
  // the document holds the Escape and drag-end listeners a drag adds while it lasts
  const document = new El("html");
  document.createElement = (tag) => new El(tag);
  document.getElementById = (id) => panels[id] || null;
  document.removeEventListener = (type, fn, opts = false) => {
    const capture = Boolean(typeof opts === "boolean" ? opts : opts?.capture);
    document.listeners[type] = (document.listeners[type] || []).filter((l) => l.fn !== fn || l.capture !== capture);
  };
  const ctx = { document, innerWidth: 1000, innerHeight: 800, matchMedia: (q) => ({ matches: reduce && q === "(prefers-reduced-motion: reduce)" }), ...(noChrome ? {} : { chrome: { storage: { local } } }) };
  ctx.globalThis = ctx;
  vm.runInNewContext(SOURCE, ctx);
  await new Promise((r) => setImmediate(r));
  return { api: ctx.LeketPanelMove, writes, stored, document };
}

const panelWithHeading = (id = "leket-messenger-panel") => {
  const panel = new El("div");
  panel.id = id;
  const heading = new El("div");
  heading.textContent = "Leket: Ada";
  panel.appendChild(heading);
  return { panel, heading };
};
const grip = (panel) => panel.querySelector("[data-leket-move]");
const live = (panel) => panel.children.find((c) => c.tagName === "SPAN" && c.getAttribute("aria-live") === "polite") || null;
const corner = (panel) => [panel.style.top, panel.style.right, panel.style.bottom, panel.style.left].join(" ");
const docDragListeners = (doc) => ["keydown", "lostpointercapture", "pointerup", "pointercancel"]
  .reduce((n, t) => n + (doc.listeners[t] || []).length, 0);

test("the corner arithmetic: nearest by the panel's centre, next clockwise, arrows keep the other axis", async () => {
  const { api } = await load();
  assert.equal(api.nearest({ left: 10, top: 10, width: 100, height: 50 }, 1000, 800), "top-left");
  assert.equal(api.nearest({ left: 900, top: 700, width: 100, height: 50 }, 1000, 800), "bottom-right");
  // the vm's arrays are another realm's: compared as plain lists
  assert.deepEqual([...api.CORNERS].map(api.next), ["bottom-right", "bottom-left", "top-left", "top-right"]);
  assert.equal(api.toward("bottom-right", "ArrowLeft"), "bottom-left");
  assert.equal(api.toward("bottom-right", "ArrowUp"), "top-right");
  assert.equal(api.toward("top-left", "Tab"), null);
});

test("a panel already on the page gets one Move button, first, statically named, at least 24px", async () => {
  const { panel, heading } = panelWithHeading();
  await load({ panels: { "leket-messenger-panel": panel } });
  const g = grip(panel);
  assert.ok(g, "no Move button");
  assert.equal(panel.children[0], g);
  assert.equal(g.textContent, "Move");
  assert.equal(g.getAttribute("aria-label"), "Move panel");
  assert.match(g.style.cssText, /min-width:24px/);
  assert.match(g.style.cssText, /min-height:24px/);
  // a long panel scrolled down keeps Move in view (sticky works on a float in Chromium)
  assert.match(g.style.cssText, /position:sticky;top:0;z-index:1/);
  assert.equal(corner(panel), "64px 12px auto auto");
  assert.equal(heading.style.cursor, "grab", "the heading is a drag handle");
  // the keyboard focus ring is a :focus-visible rule scoped to this panel's Move button
  const rings = () => panel.children.filter((c) => c.tagName === "STYLE");
  assert.deepEqual(rings().map((s) => s.textContent),
    ["#leket-messenger-panel [data-leket-move]:focus-visible{outline:2px solid #b6beff;outline-offset:2px}"]);
  // a second launch re-runs the mover; the panel keeps its one button and one ring rule
  await load({ panels: { "leket-messenger-panel": panel } });
  assert.equal(panel.children.filter((c) => "leketMove" in c.dataset).length, 1);
  assert.equal(rings().length, 1);
});

test("a click on Move goes to the next corner clockwise and stores it for that panel", async () => {
  const { panel } = panelWithHeading();
  const { writes } = await load({ panels: { "leket-messenger-panel": panel } });
  grip(panel).fire("click");
  assert.equal(corner(panel), "auto 12px 12px auto");
  assert.equal(grip(panel).getAttribute("aria-label"), "Move panel");
  assert.equal(JSON.stringify(writes), JSON.stringify([{ "panelCorner:leket-messenger-panel": "bottom-right" }]));
});

test("a move slides from where the panel was; the first placement doesn't, nor any move under reduced motion", async () => {
  const slides = [];
  const fakeAnimate = (panel) => {
    panel.animate = (frames, opts) => {
      const a = { frames, opts, cancelled: false, cancel() { this.cancelled = true; } };
      slides.push(a);
      return a;
    };
  };
  const { panel } = panelWithHeading();
  fakeAnimate(panel);
  await load({ panels: { "leket-messenger-panel": panel }, stored: { "panelCorner:leket-messenger-panel": "bottom-left" } });
  assert.equal(slides.length, 0, "the first placement or the stored corner slid");
  grip(panel).fire("click");
  assert.equal(slides.length, 1);
  // the fake's box reads its inline top/left: bottom-left had top auto (rect 0), left
  // 12px; top-left has top 64px, left 12px, so it starts 64px lower and slides up
  assert.equal(JSON.stringify(slides[0].frames), JSON.stringify([{ transform: "translate(0px,-64px)" }, { transform: "none" }]));
  assert.equal(slides[0].opts.duration, 200);
  // a second move cancels the slide in flight before starting its own
  grip(panel).fire("click");
  assert.ok(slides[0].cancelled);
  assert.equal(slides.length, 2);

  const still = panelWithHeading("leket-panel");
  fakeAnimate(still.panel);
  const before = slides.length;
  await load({ panels: { "leket-panel": still.panel }, reduce: true });
  grip(still.panel).fire("click");
  assert.equal(corner(still.panel), "auto 12px 12px auto", "reduced motion still moves");
  assert.equal(slides.length, before, "slid under reduced motion");
});

test("arrow keys on Move pick the corner that way, without scrolling the page", async () => {
  const { panel } = panelWithHeading("leket-panel");
  const { stored } = await load({ panels: { "leket-panel": panel } });
  const e = grip(panel).fire("keydown", { key: "ArrowLeft" });
  assert.ok(e.defaultPrevented);
  assert.equal(corner(panel), "64px auto auto 12px");
  grip(panel).fire("keydown", { key: "ArrowDown" });
  assert.equal(corner(panel), "auto auto 12px 12px");
  assert.equal(stored["panelCorner:leket-panel"], "bottom-left");
  // a key that names no corner is left to the page
  assert.equal(grip(panel).fire("keydown", { key: "Tab" }).defaultPrevented, false);
});

test("the stored corner is where the panel opens; a bad stored value falls back to top right", async () => {
  const a = panelWithHeading();
  await load({ panels: { "leket-messenger-panel": a.panel }, stored: { "panelCorner:leket-messenger-panel": "bottom-left" } });
  assert.equal(corner(a.panel), "auto auto 12px 12px");
  const b = panelWithHeading();
  await load({ panels: { "leket-messenger-panel": b.panel }, stored: { "panelCorner:leket-messenger-panel": "middle" } });
  assert.equal(corner(b.panel), "64px 12px auto auto");
});

test("each panel keeps its own corner", async () => {
  const d = panelWithHeading("leket-panel");
  const m = panelWithHeading("leket-messenger-panel");
  await load({ panels: { "leket-panel": d.panel, "leket-messenger-panel": m.panel },
    stored: { "panelCorner:leket-panel": "top-left" } });
  assert.equal(corner(d.panel), "64px auto auto 12px");
  assert.equal(corner(m.panel), "64px 12px auto auto");
});

test("a press during a slide lets it run; a drag taking over picks the panel up where it is drawn", async () => {
  const slides = [];
  const { panel, heading } = panelWithHeading();
  panel.rect = { left: 788, top: 688, width: 200, height: 100 };
  panel.animate = () => { const a = { cancelled: false, cancel() { this.cancelled = true; } }; slides.push(a); return a; };
  // the fake's box gains the slide's offset while it runs, as a drawn transform would
  const box = panel.getBoundingClientRect.bind(panel);
  panel.getBoundingClientRect = () => {
    const r = box();
    return slides.some((a) => !a.cancelled) ? { ...r, left: r.left - 100, top: r.top - 50 } : r;
  };
  await load({ panels: { "leket-messenger-panel": panel } });
  grip(panel).fire("click");
  assert.equal(slides.length, 1);
  heading.fire("pointerdown", { clientX: 800, clientY: 70 });
  assert.equal(slides[0].cancelled, false, "the press snapped the panel to its corner");
  heading.fire("pointermove", { clientX: 790, clientY: 70 });
  assert.ok(slides[0].cancelled, "the drag left the slide running under it");
  // bottom-right's box (left 788, top auto: the fake's 688) drawn 100 left and 50 up, then the pointer's 10 left
  assert.equal(panel.style.left, "678px");
  assert.equal(panel.style.top, "638px");
  // #282 low: releasing the drag starts a fresh slide from the dragged position (678, 638)
  const frames = [];
  panel.animate = (f, opts) => { const a = { frames: f, opts, cancelled: false, cancel() { this.cancelled = true; } }; slides.push(a); frames.push(a); return a; };
  heading.fire("pointerup", { clientX: 790, clientY: 70 });
  assert.equal(slides.length, 2, "releasing the drag must slide to the settled corner");
  assert.equal(JSON.stringify(frames[0].frames), JSON.stringify([{ transform: "translate(-110px,-50px)" }, { transform: "none" }]));
  assert.equal(frames[0].opts.duration, 200);
});

test("drag cancel and Escape slide back to the corner, and missing panel.animate falls back to a jump (#282 lows)", async () => {
  const slides = [];
  const { panel, heading } = panelWithHeading();
  panel.rect = { left: 788, top: 64, width: 200, height: 100 };
  panel.animate = (frames, opts) => { const a = { frames, opts, cancelled: false, cancel() { this.cancelled = true; } }; slides.push(a); return a; };
  const { document } = await load({ panels: { "leket-messenger-panel": panel } });

  // pointercancel mid-drag slides back from the dragged position (88, 594) to top-right (788, 64)
  heading.fire("pointerdown", { clientX: 800, clientY: 70 });
  heading.fire("pointermove", { clientX: 100, clientY: 600 });
  heading.fire("pointercancel", { clientX: 100, clientY: 600 });
  assert.equal(corner(panel), "64px 12px auto auto");
  assert.equal(slides.length, 1, "pointercancel must slide back");
  assert.equal(JSON.stringify(slides[0].frames), JSON.stringify([{ transform: "translate(-700px,530px)" }, { transform: "none" }]));
  assert.equal(slides[0].opts.duration, 200);

  // Escape mid-drag slides back too
  heading.fire("pointerdown", { clientX: 800, clientY: 70 });
  heading.fire("pointermove", { clientX: 100, clientY: 600 });
  document.fire("keydown", { key: "Escape" });
  assert.equal(corner(panel), "64px 12px auto auto");
  assert.equal(slides.length, 2, "Escape must slide back");
  assert.equal(JSON.stringify(slides[1].frames), JSON.stringify([{ transform: "translate(-700px,530px)" }, { transform: "none" }]));

  // missing panel.animate: moves cleanly to the next corner without throwing
  const bare = panelWithHeading("leket-panel");
  assert.equal(bare.panel.animate, undefined);
  await load({ panels: { "leket-panel": bare.panel } });
  grip(bare.panel).fire("click");
  assert.equal(corner(bare.panel), "auto 12px 12px auto");
});

test("a drag by the heading settles on the nearest corner; a drag on Move is not also a click", async () => {
  const { panel, heading } = panelWithHeading();
  panel.rect = { left: 788, top: 64, width: 200, height: 100 };
  await load({ panels: { "leket-messenger-panel": panel } });
  heading.fire("pointerdown", { clientX: 800, clientY: 70 });
  heading.fire("pointermove", { clientX: 100, clientY: 600 });
  // mid-drag the panel follows the pointer, clamped to the viewport
  assert.equal(panel.style.left, "88px");
  assert.equal(panel.style.top, "594px");
  heading.fire("pointerup", { clientX: 100, clientY: 600 });
  assert.equal(corner(panel), "auto auto 12px 12px");

  const g = grip(panel);
  panel.rect = { left: 12, top: 688, width: 200, height: 100 };
  g.fire("pointerdown", { clientX: 20, clientY: 690 });
  g.fire("pointermove", { clientX: 900, clientY: 690 });
  g.fire("pointerup", { clientX: 900, clientY: 690 });
  g.fire("click");
  assert.equal(corner(panel), "auto 12px 12px auto", "the drag's own click moved it on again");
});

test("a press that barely moves is a click, and Escape mid-drag puts the panel back", async () => {
  const { panel, heading } = panelWithHeading();
  panel.rect = { left: 788, top: 64, width: 200, height: 100 };
  const { document, writes } = await load({ panels: { "leket-messenger-panel": panel } });
  heading.fire("pointerdown", { clientX: 800, clientY: 70 });
  heading.fire("pointermove", { clientX: 802, clientY: 71 });
  heading.fire("pointerup", { clientX: 802, clientY: 71 });
  assert.equal(corner(panel), "64px 12px auto auto");
  assert.equal((document.listeners.keydown || []).length, 0, "the Escape listener outlived its press");
  heading.fire("pointerdown", { clientX: 800, clientY: 70 });
  heading.fire("pointermove", { clientX: 100, clientY: 600 });
  const esc = document.fire("keydown", { key: "Escape" });
  assert.ok(esc.defaultPrevented);
  assert.equal(corner(panel), "64px 12px auto auto");
  assert.equal((document.listeners.keydown || []).length, 0);
  // the pointer's later moves and release do nothing more
  heading.fire("pointermove", { clientX: 100, clientY: 600 });
  heading.fire("pointerup", { clientX: 100, clientY: 600 });
  assert.equal(corner(panel), "64px 12px auto auto");
  assert.deepEqual(writes, []);
});

test("a drag on Move that is cancelled leaves no suppressed click behind, and a keyboard press is never suppressed", async () => {
  const { panel } = panelWithHeading();
  panel.rect = { left: 788, top: 64, width: 200, height: 100 };
  await load({ panels: { "leket-messenger-panel": panel } });
  const g = grip(panel);
  // cancelled by the browser: no click follows
  g.fire("pointerdown", { clientX: 800, clientY: 70 });
  g.fire("pointermove", { clientX: 100, clientY: 600 });
  g.fire("pointercancel", { clientX: 100, clientY: 600 });
  assert.equal(corner(panel), "64px 12px auto auto", "a cancel puts the panel back");
  // the next real click: its press comes first
  g.fire("pointerdown", { clientX: 800, clientY: 70 });
  g.fire("pointerup", { clientX: 800, clientY: 70 });
  g.fire("click", { detail: 1 });
  assert.equal(corner(panel), "auto 12px 12px auto", "the click after a cancelled drag was swallowed");
  // a drag whose trailing click hasn't come yet, then Enter on Move (detail 0); the drag
  // stays in the bottom-right quarter, so Enter is what takes it on to bottom left
  panel.rect = { left: 788, top: 688, width: 200, height: 100 };
  g.fire("pointerdown", { clientX: 800, clientY: 700 });
  g.fire("pointermove", { clientX: 790, clientY: 600 });
  g.fire("pointerup", { clientX: 790, clientY: 600 });
  g.fire("click", { detail: 0 });
  assert.equal(corner(panel), "auto auto 12px 12px", "a keyboard click was taken for the drag's");
});

test("a panel that loses its pointer capture mid-drag goes back to its corner", async () => {
  const { panel, heading } = panelWithHeading();
  panel.rect = { left: 788, top: 64, width: 200, height: 100 };
  const { writes } = await load({ panels: { "leket-messenger-panel": panel } });
  heading.fire("pointerdown", { clientX: 800, clientY: 70 });
  heading.fire("pointermove", { clientX: 100, clientY: 600 });
  heading.fire("lostpointercapture");
  assert.equal(corner(panel), "64px 12px auto auto");
  assert.deepEqual(writes, []);
});

test("a stored corner that arrives mid-drag doesn't move the panel under the pointer", async () => {
  const { panel, heading } = panelWithHeading();
  panel.rect = { left: 788, top: 64, width: 200, height: 100 };
  let release;
  const gate = new Promise((r) => { release = r; });
  await load({ panels: { "leket-messenger-panel": panel }, stored: { "panelCorner:leket-messenger-panel": "top-left" }, gate });
  heading.fire("pointerdown", { clientX: 800, clientY: 70 });
  heading.fire("pointermove", { clientX: 700, clientY: 600 });
  release();
  await new Promise((r) => setImmediate(r));
  assert.equal(panel.style.left, "688px", "the stored corner moved the panel mid-drag");
  heading.fire("pointerup", { clientX: 700, clientY: 600 });
  assert.equal(corner(panel), "auto 12px 12px auto");
});

test("a panel whose only <div> is a live region (YouTube's) has no heading handle, and no chrome.storage is no error", async () => {
  const panel = new El("div");
  panel.id = "leket-youtube-panel";
  const log = new El("div");
  log.setAttribute("role", "status");
  panel.appendChild(log);
  const { api } = await load({ noChrome: true });
  api.attach(panel);
  assert.ok(grip(panel));
  assert.equal(log.style.cursor, undefined);
  grip(panel).fire("click");
  assert.equal(corner(panel), "auto 12px 12px auto");
  // "Save again": driver.js empties the live region and attaches again; Move stays, once,
  // first, on its corner
  log.children.length = 0;
  api.attach(panel);
  assert.equal(panel.children.filter((c) => "leketMove" in c.dataset).length, 1);
  assert.equal(panel.children[0], grip(panel));
  assert.equal(corner(panel), "auto 12px 12px auto");
});

test("Messenger's not-a-conversation panel keeps its instruction text selectable and moves by Move alone (TASK-65)", async () => {
  // its shape in messenger/collector.js's !ok branch: a plain status line, then Close
  const panel = new El("div");
  panel.id = "leket-messenger-panel";
  const status = new El("div");
  status.textContent = "Open a one-to-one conversation on messenger.com or facebook.com/messages, then click Leket's button again.";
  panel.appendChild(status);
  panel.appendChild(new El("button"));
  panel.rect = { left: 788, top: 64, width: 200, height: 100 };
  await load({ panels: { "leket-messenger-panel": panel } });
  assert.ok(grip(panel), "no Move button");
  assert.equal(status.style.userSelect, undefined, "the instruction text was made unselectable");
  assert.equal(status.style.cursor, undefined);
  assert.equal((status.listeners.pointerdown || []).length, 0, "the instruction text is a drag handle");
  grip(panel).fire("click");
  assert.equal(corner(panel), "auto 12px 12px auto");
});

test("the grabbing cursor shows on the handle being dragged, and goes back to grab after", async () => {
  const { panel, heading } = panelWithHeading();
  panel.rect = { left: 788, top: 64, width: 200, height: 100 };
  const { document } = await load({ panels: { "leket-messenger-panel": panel } });
  const g = grip(panel);
  heading.fire("pointerdown", { clientX: 800, clientY: 70 });
  heading.fire("pointermove", { clientX: 100, clientY: 600 });
  assert.equal(heading.style.cursor, "grabbing");
  assert.equal(g.style.cursor, undefined, "Move showed grabbing for a drag by the heading");
  heading.fire("pointerup", { clientX: 100, clientY: 600 });
  assert.equal(heading.style.cursor, "grab");
  // a drag by Move shows grabbing on Move alone
  g.fire("pointerdown", { clientX: 20, clientY: 690 });
  g.fire("pointermove", { clientX: 900, clientY: 690 });
  assert.equal(g.style.cursor, "grabbing");
  assert.equal(heading.style.cursor, "grab", "the heading showed grabbing for a drag by Move");
  g.fire("pointerup", { clientX: 900, clientY: 690 });
  assert.equal(g.style.cursor, "grab");
  // a drag ended by Escape, or by the browser's cancel, gives the cursor back too
  heading.fire("pointerdown", { clientX: 800, clientY: 70 });
  heading.fire("pointermove", { clientX: 100, clientY: 600 });
  document.fire("keydown", { key: "Escape" });
  assert.equal(heading.style.cursor, "grab", "Escape left the heading grabbing");
  g.fire("pointerdown", { clientX: 20, clientY: 690 });
  g.fire("pointermove", { clientX: 900, clientY: 690 });
  g.fire("pointercancel", { clientX: 900, clientY: 690 });
  assert.equal(g.style.cursor, "grab", "a cancel left Move grabbing");
});

test("a panel detached mid-drag cleans up document listeners via lostpointercapture without settling (drag.on false and true)", async () => {
  // drag.on === false: panel removed between pointerdown and movement (e.g. YouTube fadeOut)
  const a = panelWithHeading("leket-youtube-panel");
  const slidesA = [];
  a.panel.animate = () => { const s = { cancelled: false, cancel() { this.cancelled = true; } }; slidesA.push(s); return s; };
  const loadA = await load({ panels: { "leket-youtube-panel": a.panel } });
  grip(a.panel).fire("pointerdown", { clientX: 800, clientY: 70 });
  assert.equal(docDragListeners(loadA.document), 4, "active drag should listen on document for keydown and pointer end events");
  a.panel.connected = false;
  loadA.document.fire("lostpointercapture");
  assert.equal(docDragListeners(loadA.document), 0, "detached lostpointercapture leaked document listeners (drag.on false)");
  const escA = loadA.document.fire("keydown", { key: "Escape" });
  assert.equal(escA.defaultPrevented, false, "leaked Escape listener swallowed Escape");
  assert.equal(slidesA.length, 0);
  assert.deepEqual(loadA.writes, []);

  // drag.on === true: panel removed mid-drag; lostpointercapture fires on document, cleans up, and skips settle()
  const b = panelWithHeading("leket-messenger-panel");
  b.panel.rect = { left: 788, top: 64, width: 200, height: 100 };
  const slidesB = [];
  b.panel.animate = () => { const s = { cancelled: false, cancel() { this.cancelled = true; } }; slidesB.push(s); return s; };
  const loadB = await load({ panels: { "leket-messenger-panel": b.panel } });
  b.heading.fire("pointerdown", { clientX: 800, clientY: 70 });
  b.heading.fire("pointermove", { clientX: 100, clientY: 600 });
  assert.equal(b.heading.style.cursor, "grabbing");
  assert.equal(b.panel.style.left, "88px");
  b.panel.connected = false;
  loadB.document.fire("lostpointercapture");
  assert.equal(docDragListeners(loadB.document), 0, "detached lostpointercapture leaked document listeners (drag.on true)");
  assert.equal(b.heading.style.cursor, "grab", "cursor was left grabbing after detach");
  assert.equal(b.panel.style.left, "88px", "settle() ran on a detached panel");
  assert.equal(slidesB.length, 0, "detached panel started a slide");
  assert.deepEqual(loadB.writes, []);
  const escB = loadB.document.fire("keydown", { key: "Escape" });
  assert.equal(escB.defaultPrevented, false, "leaked Escape listener swallowed Escape after mid-drag detach");

  // detached panel with no lostpointercapture (e.g. setPointerCapture threw): Escape cleans up without swallowing the key
  for (const moved of [false, true]) {
    const c = panelWithHeading("leket-messenger-panel");
    c.panel.rect = { left: 788, top: 64, width: 200, height: 100 };
    c.heading.setPointerCapture = () => { throw new Error("NotFoundError"); };
    const loadC = await load({ panels: { "leket-messenger-panel": c.panel } });
    c.heading.fire("pointerdown", { clientX: 800, clientY: 70 });
    if (moved) c.heading.fire("pointermove", { clientX: 100, clientY: 600 });
    c.panel.connected = false;
    const escC = loadC.document.fire("keydown", { key: "Escape" });
    assert.equal(escC.defaultPrevented, false, `detached Escape swallowed key (moved=${moved})`);
    assert.equal(escC.propagationStopped, false, `detached Escape stopped propagation (moved=${moved})`);
    assert.equal(docDragListeners(loadC.document), 0, `detached Escape leaked listeners (moved=${moved})`);
    assert.equal(c.heading.style.cursor, "grab");
  }
});

test("a thrown setPointerCapture ends cleanly via document pointerup and does not wedge drag", async () => {
  const { panel, heading } = panelWithHeading();
  panel.rect = { left: 788, top: 64, width: 200, height: 100 };
  heading.setPointerCapture = () => { throw new Error("NotFoundError"); };
  const { document, writes } = await load({ panels: { "leket-messenger-panel": panel } });

  // pointer leaves handle after throw without dragging past threshold, then releases on page
  heading.fire("pointerdown", { clientX: 800, clientY: 70 });
  assert.equal(docDragListeners(document), 4);
  // another pointer releasing does not end this drag
  document.fire("pointerup", { pointerId: 2, clientX: 100, clientY: 600 });
  assert.equal(docDragListeners(document), 4, "unrelated pointerId ended the active drag");
  document.fire("pointerup", { clientX: 100, clientY: 600 });
  assert.equal(docDragListeners(document), 0, "document pointerup did not clean up listeners");
  assert.equal(corner(panel), "64px 12px auto auto");
  assert.deepEqual(writes, []);

  // drag is not wedged: a new drag starts, moves, and settles via document pointerup
  heading.fire("pointerdown", { clientX: 800, clientY: 70 });
  heading.fire("pointermove", { clientX: 100, clientY: 600 });
  document.fire("pointerup", { clientX: 100, clientY: 600 });
  assert.equal(docDragListeners(document), 0);
  assert.equal(heading.style.cursor, "grab");
  assert.equal(corner(panel), "auto auto 12px 12px");
  assert.equal(JSON.stringify(writes), JSON.stringify([{ "panelCorner:leket-messenger-panel": "bottom-left" }]));

  // document pointercancel also ends an active drag cleanly
  panel.rect = { left: 12, top: 688, width: 200, height: 100 };
  heading.fire("pointerdown", { clientX: 20, clientY: 700 });
  heading.fire("pointermove", { clientX: 900, clientY: 70 });
  document.fire("pointercancel", { clientX: 900, clientY: 70 });
  assert.equal(docDragListeners(document), 0);
  assert.equal(heading.style.cursor, "grab");
  assert.equal(corner(panel), "auto auto 12px 12px");
});

test("modified Arrow keys on Move pass through to the browser without moving the panel", async () => {
  const { panel } = panelWithHeading("leket-panel");
  const { writes } = await load({ panels: { "leket-panel": panel } });
  const g = grip(panel);
  for (const mod of [{ altKey: true }, { ctrlKey: true }, { metaKey: true }, { shiftKey: true }]) {
    const e = g.fire("keydown", { key: "ArrowLeft", ...mod });
    assert.equal(e.defaultPrevented, false, `modified ArrowLeft was prevented (${Object.keys(mod)[0]})`);
    assert.equal(e.propagationStopped, false, `modified ArrowLeft stopped propagation (${Object.keys(mod)[0]})`);
    assert.equal(corner(panel), "64px 12px auto auto");
  }
  assert.deepEqual(writes, []);
  // unmodified ArrowLeft still moves the panel and claims the event
  const plain = g.fire("keydown", { key: "ArrowLeft" });
  assert.equal(plain.defaultPrevented, true);
  assert.equal(plain.propagationStopped, true);
  assert.equal(corner(panel), "64px auto auto 12px");
});

test("user-initiated moves announce via a visually hidden polite live <span> without role=status", async () => {
  const { panel, heading } = panelWithHeading();
  panel.rect = { left: 788, top: 64, width: 200, height: 100 };
  const { document } = await load({ panels: { "leket-messenger-panel": panel } });
  const region = live(panel);
  assert.ok(region, "no polite live <span> on panel");
  assert.equal(region.tagName, "SPAN");
  assert.equal(region.getAttribute("aria-live"), "polite");
  assert.equal(region.getAttribute("aria-atomic"), "true");
  assert.equal(region.hasAttribute("role"), false, "live <span> must not set role=status");
  assert.match(region.style.cssText, /position:absolute/);
  assert.match(region.style.cssText, /overflow:hidden/);
  assert.equal(region.textContent, "", "initial placement must stay silent");

  // stored-corner restore also stays silent
  const restored = panelWithHeading("leket-panel");
  await load({ panels: { "leket-panel": restored.panel }, stored: { "panelCorner:leket-panel": "bottom-left" } });
  assert.equal(corner(restored.panel), "auto auto 12px 12px");
  assert.equal(live(restored.panel).textContent, "", "stored-corner restore must stay silent");

  // cancelled drag (save === false) stays silent
  heading.fire("pointerdown", { clientX: 800, clientY: 70 });
  heading.fire("pointermove", { clientX: 100, clientY: 600 });
  document.fire("keydown", { key: "Escape" });
  assert.equal(region.textContent, "", "cancelled drag must not announce a move");

  // keyboard Arrow move announces
  grip(panel).fire("keydown", { key: "ArrowLeft" });
  assert.equal(region.textContent, "Panel moved to top left");

  // click move announces
  grip(panel).fire("click");
  assert.equal(region.textContent, "Panel moved to top right");

  // drag release announces
  heading.fire("pointerdown", { clientX: 800, clientY: 70 });
  heading.fire("pointermove", { clientX: 100, clientY: 600 });
  heading.fire("pointerup", { clientX: 100, clientY: 600 });
  assert.equal(region.textContent, "Panel moved to bottom left");

  // re-attaching does not add a duplicate live <span>
  await load({ panels: { "leket-messenger-panel": panel } });
  assert.equal(panel.children.filter((c) => c.tagName === "SPAN" && c.getAttribute("aria-live") === "polite").length, 1);
});

test("a drag released in the corner quarter it started in snaps back without saving or announcing", async () => {
  const { panel, heading } = panelWithHeading();
  panel.rect = { left: 788, top: 64, width: 200, height: 100 };
  const { writes } = await load({ panels: { "leket-messenger-panel": panel } });
  heading.fire("pointerdown", { clientX: 800, clientY: 70 });
  heading.fire("pointermove", { clientX: 880, clientY: 100 });
  // clamped to the viewport's right edge (1000 - 200); the centre (900, 144) still sits
  // in the top-right quarter of the 1000x800 viewport
  assert.equal(panel.style.left, "800px");
  heading.fire("pointerup", { clientX: 880, clientY: 100 });
  assert.equal(corner(panel), "64px 12px auto auto");
  assert.equal(live(panel).textContent, "", "a same-corner drop announced a move");
  assert.deepEqual(writes, [], "a same-corner drop wrote storage");
});

test("a stored corner arriving after a same-corner put-down still applies (a put-down is not a move)", async () => {
  const { panel, heading } = panelWithHeading();
  panel.rect = { left: 788, top: 64, width: 200, height: 100 };
  const slides = [];
  panel.animate = (frames, opts) => { const a = { frames, opts, cancelled: false, cancel() { this.cancelled = true; } }; slides.push(a); return a; };
  let release;
  const gate = new Promise((r) => { release = r; });
  const { writes } = await load({ panels: { "leket-messenger-panel": panel }, stored: { "panelCorner:leket-messenger-panel": "bottom-left" }, gate });
  heading.fire("pointerdown", { clientX: 800, clientY: 70 });
  heading.fire("pointermove", { clientX: 880, clientY: 100 });
  heading.fire("pointerup", { clientX: 880, clientY: 100 });
  assert.equal(corner(panel), "64px 12px auto auto", "the put-down did not restore the start corner");
  assert.equal(slides.length, 1, "the put-down did not start exactly one snap-back slide");
  const slid = slides.length; // the late settle must not add another slide
  release();
  await new Promise((r) => setImmediate(r));
  assert.equal(corner(panel), "auto auto 12px 12px", "the stored corner lost to the put-down");
  assert.deepEqual(writes, [], "either the put-down or the late settle saved a corner");
  assert.equal(slides.length, slid, "the late settle slid (a stored corner lands without animation)");
  assert.equal(live(panel).textContent, "", "the late settle announced a move");
});

// the label is asserted at attach() time (above), not here: a static name is set before
// settle() runs, so it cannot tell the two paths apart
test("a panel attach() met before insertion still gets its corner (forced settle)", async () => {
  const { panel } = panelWithHeading();
  panel.connected = false;
  await load({ panels: { "leket-messenger-panel": panel } });
  assert.equal(corner(panel), "64px 12px auto auto");
});

test("a panel detached at attach() takes its stored corner while still detached, without sliding or announcing", async () => {
  const { panel } = panelWithHeading();
  panel.connected = false;
  const slides = [];
  panel.animate = () => { const a = { cancelled: false, cancel() { this.cancelled = true; } }; slides.push(a); return a; };
  const { api, writes } = await load({ stored: { "panelCorner:leket-messenger-panel": "bottom-left" } });
  api.attach(panel);
  await new Promise((r) => setImmediate(r));
  assert.equal(corner(panel), "auto auto 12px 12px", "stored corner was dropped on a detached-at-attach panel");
  assert.equal(panel.dataset.leketCorner, "bottom-left");
  assert.equal(slides.length, 0, "stored corner on a detached panel slid");
  assert.deepEqual(writes, []);
  assert.equal(live(panel).textContent, "");
  // once inserted, a click on Move advances clockwise from the stored corner (bottom-left -> top-left)
  panel.connected = true;
  grip(panel).fire("click");
  assert.equal(corner(panel), "64px auto auto 12px");
  assert.equal(panel.dataset.leketCorner, "top-left");

  // an invalid stored value on a detached panel leaves the default corner
  const invalid = panelWithHeading("leket-panel");
  invalid.panel.connected = false;
  const { api: invalidApi } = await load({ stored: { "panelCorner:leket-panel": "middle" } });
  invalidApi.attach(invalid.panel);
  await new Promise((r) => setImmediate(r));
  assert.equal(corner(invalid.panel), "64px 12px auto auto");
});

test("a panel detached at attach() and inserted before storage resolves applies the stored corner unless the user moved it first", async () => {
  // user moves the panel after insertion, before storage resolves: user move wins
  const raced = panelWithHeading();
  raced.panel.connected = false;
  let releaseRaced;
  const gateRaced = new Promise((r) => { releaseRaced = r; });
  const { api: racedApi } = await load({
    stored: { "panelCorner:leket-messenger-panel": "bottom-left" },
    gate: gateRaced,
  });
  racedApi.attach(raced.panel);
  raced.panel.connected = true;
  grip(raced.panel).fire("click"); // top-right -> bottom-right
  assert.equal(corner(raced.panel), "auto 12px 12px auto");
  releaseRaced();
  await new Promise((r) => setImmediate(r));
  assert.equal(corner(raced.panel), "auto 12px 12px auto", "late stored corner overwrote user move after insertion");

  // no user move before storage resolves: stored corner lands cleanly without saving or announcing
  const inserted = panelWithHeading();
  inserted.panel.connected = false;
  let releaseInserted;
  const gateInserted = new Promise((r) => { releaseInserted = r; });
  const loadInserted = await load({
    stored: { "panelCorner:leket-messenger-panel": "top-left" },
    gate: gateInserted,
  });
  loadInserted.api.attach(inserted.panel);
  inserted.panel.connected = true;
  releaseInserted();
  await new Promise((r) => setImmediate(r));
  assert.equal(corner(inserted.panel), "64px auto auto 12px");
  assert.deepEqual(loadInserted.writes, []);
  assert.equal(live(inserted.panel).textContent, "");
});

test("a panel connected at attach() and removed before storage resolves skips the stored corner", async () => {
  const { panel } = panelWithHeading();
  let release;
  const gate = new Promise((r) => { release = r; });
  const { writes } = await load({
    panels: { "leket-messenger-panel": panel },
    stored: { "panelCorner:leket-messenger-panel": "bottom-left" },
    gate,
  });
  panel.connected = false;
  release();
  await new Promise((r) => setImmediate(r));
  assert.equal(corner(panel), "64px 12px auto auto", "connected-then-detached panel settled after teardown");
  assert.equal(panel.dataset.leketCorner, "top-right");
  assert.deepEqual(writes, []);
  assert.equal(live(panel).textContent, "");
});

test("a captured drag's pointerup delivered at document, then again at the handle, ends the drag once", async () => {
  // with capture up, the browser delivers pointerup at document (capture phase) first,
  // then at the capture target; the second delivery must be a no-op
  const { panel, heading } = panelWithHeading();
  panel.rect = { left: 788, top: 64, width: 200, height: 100 };
  const { document, writes } = await load({ panels: { "leket-messenger-panel": panel } });
  heading.fire("pointerdown", { clientX: 800, clientY: 70 });
  heading.fire("pointermove", { clientX: 100, clientY: 600 });
  document.fire("pointerup", { clientX: 100, clientY: 600 });
  heading.fire("pointerup", { clientX: 100, clientY: 600 });
  assert.equal(JSON.stringify(writes), JSON.stringify([{ "panelCorner:leket-messenger-panel": "bottom-left" }]),
    "the drag saved twice");
  assert.equal(corner(panel), "auto auto 12px 12px");
  assert.equal(docDragListeners(document), 0);

  // same contract on the cancel path: lostpointercapture lands at document and at the handle
  const slides = [];
  const b = panelWithHeading("leket-panel");
  b.panel.rect = { left: 788, top: 64, width: 200, height: 100 };
  b.panel.animate = (frames, opts) => { const s = { frames, opts, cancelled: false, cancel() { this.cancelled = true; } }; slides.push(s); return s; };
  const { document: docB, writes: writesB } = await load({ panels: { "leket-panel": b.panel } });
  b.heading.fire("pointerdown", { clientX: 800, clientY: 70 });
  b.heading.fire("pointermove", { clientX: 100, clientY: 600 });
  docB.fire("lostpointercapture");
  b.heading.fire("lostpointercapture");
  assert.equal(slides.length, 1, "the cancel-path settle ran more than once");
  assert.equal(corner(b.panel), "64px 12px auto auto");
  assert.deepEqual(writesB, []);
  assert.equal(docDragListeners(docB), 0);
});

test("the Move button's name is static; moves announce through the live region alone", async () => {
  const { panel } = panelWithHeading();
  await load({ panels: { "leket-messenger-panel": panel } });
  const g = grip(panel);
  // in a real browser a keyboard move happens with Move focused — the smoke presses
  // ArrowUp on a focused Move; a static name does not depend on focus either way
  g.fire("keydown", { key: "ArrowLeft" });
  assert.equal(corner(panel), "64px auto auto 12px");
  assert.equal(g.getAttribute("aria-label"), "Move panel", "the name carried the corner");
  assert.equal(live(panel).textContent, "Panel moved to top left");
  g.fire("click");
  assert.equal(g.getAttribute("aria-label"), "Move panel", "the name carried the corner");
  assert.equal(live(panel).textContent, "Panel moved to top right");
});

test("the manifest asks for storage exactly when src/ uses chrome.storage", () => {
  const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8"));
  const root = new URL("../src/", import.meta.url).pathname;
  const users = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(m?js|html)$/.test(name) && readFileSync(p, "utf8").includes("chrome.storage")) users.push(p.slice(root.length));
    }
  };
  walk(root);
  assert.deepEqual(users, ["lib/panel-move.js", "modules/playbooks/page.js"]);
  assert.ok(manifest.permissions.includes("storage"), manifest.permissions.join(", "));
});
