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

test("pauseInTab resolves with { waited, capped } after its wait", async () => {
  assert.deepEqual(await driver.pauseInTab(1), { waited: true, capped: false });
  assert.deepEqual(await driver.pauseInTab("x"), { waited: true, capped: false });
  const prev = globalThis.document;
  globalThis.document = { querySelector: () => ({ content: "5" }) };
  try {
    assert.deepEqual(await driver.pauseInTab(12000), { waited: true, capped: true });
  } finally {
    if (prev === undefined) delete globalThis.document;
    else globalThis.document = prev;
  }
});

// minimal document stand-in for listLibrary's "show all" toggle branches
function withFakeLibrary(initialCards, onToggle, fn) {
  let list = initialCards.slice();
  let clicks = 0;
  const makeMarker = ([id, title, author]) => {
    const card = {
      querySelector: (sel) => (sel === "a.title" ? { textContent: title } : sel === "div.author" ? { textContent: author } : null),
    };
    return { id: `title-${id}`, closest: (sel) => (sel === "div.card" ? card : null) };
  };
  const toggle = {
    click: () => {
      clicks += 1;
      list = onToggle(clicks, list);
    },
  };
  const prev = globalThis.document;
  globalThis.document = {
    querySelector: (sel) => (sel === "div.page-controls button.pagination-toggle-button" ? toggle : null),
    querySelectorAll: (sel) => (sel === 'div.card [id^="title-"]' ? list.map(makeMarker) : []),
  };
  return Promise.resolve()
    .then(() => fn(() => clicks))
    .finally(() => {
      if (prev === undefined) delete globalThis.document;
      else globalThis.document = prev;
    });
}

test("listLibrary detects when show-all was already on and clicks it back", async () => {
  const all = [["b1", "One", "A"], ["b2", "Two", "B"], ["b3", "Three", "C"], ["b4", "Four", "D"]];
  await withFakeLibrary(
    all,
    (click) => (click === 1 ? all.slice(0, 2) : all),
    async (clicks) => {
      const r = await driver.listLibrary({ stepMs: 1, waitMs: 50, growMs: 40, backMs: 40, pageSize: 2 });
      assert.equal(r.note, "show-all-was-on");
      assert.equal(clicks(), 2);
      assert.deepEqual(r.books.map((b) => b.id), ["b1", "b2", "b3", "b4"]);
    },
  );
});

test("listLibrary reports show-all-stuck when the second click doesn't restore the full list", async () => {
  const all = [["b1", "One", "A"], ["b2", "Two", "B"], ["b3", "Three", "C"], ["b4", "Four", "D"]];
  await withFakeLibrary(
    all,
    () => all.slice(0, 2),
    async (clicks) => {
      const r = await driver.listLibrary({ stepMs: 1, waitMs: 50, growMs: 40, backMs: 30, pageSize: 2 });
      assert.equal(r.note, "show-all-stuck");
      assert.equal(clicks(), 2);
      assert.deepEqual(r.books.map((b) => b.id), ["b1", "b2"]);
    },
  );
});

test("listLibrary returns no note when show-all grows the list, and show-all-no-growth when it doesn't", async () => {
  const page = [["b1", "One", "A"], ["b2", "Two", "B"]];
  const grown = [...page, ["b3", "Three", "C"]];
  await withFakeLibrary(page, () => grown, async (clicks) => {
    const r = await driver.listLibrary({ stepMs: 1, waitMs: 50, growMs: 40, backMs: 30, pageSize: 2 });
    assert.equal(r.note, "");
    assert.equal(clicks(), 1);
    assert.deepEqual(r.books.map((b) => b.id), ["b1", "b2", "b3"]);
  });
  await withFakeLibrary(page, () => page, async (clicks) => {
    const r = await driver.listLibrary({ stepMs: 1, waitMs: 50, growMs: 30, backMs: 30, pageSize: 2 });
    assert.equal(r.note, "show-all-no-growth");
    assert.equal(clicks(), 1);
    assert.deepEqual(r.books.map((b) => b.id), ["b1", "b2"]);
  });
});

test("exportUpload flags unknownLang only when a non-empty page language isn't known, and notOffered only for a filled menu in a known one", async () => {
  for (const { lang, labels, wantUnknown, wantNotOffered = false } of [
    { lang: "fr", labels: ["Lire", "Exporter"], wantUnknown: true },
    { lang: "", labels: ["Lire", "Exporter"], wantUnknown: false },
    { lang: "en-US", labels: ["Read", "Add to shelves"], wantUnknown: false, wantNotOffered: true },
    { lang: "he", labels: ["קריאה"], wantUnknown: false, wantNotOffered: true },
    { lang: "en", labels: [], wantUnknown: false },
  ]) {
    const prevDoc = globalThis.document;
    const prevKey = globalThis.KeyboardEvent;
    let menuOpen = false;
    const menu = {
      getClientRects: () => [{}],
      querySelectorAll: (sel) => (sel === '[role="menuitem"]' ? labels.map((textContent) => ({ textContent })) : []),
    };
    const trigger = {
      scrollIntoView: () => {},
      click: () => { menuOpen = true; },
    };
    const card = {
      querySelector: (sel) => (sel === "button.overflow" ? trigger : null),
    };
    globalThis.KeyboardEvent = class KeyboardEvent { constructor(type, init) { this.type = type; Object.assign(this, init); } };
    globalThis.document = {
      documentElement: { lang },
      body: { dispatchEvent: () => { menuOpen = false; } },
      getElementById: (id) => (id === "title-b1" ? { closest: (sel) => (sel === "div.card" ? card : null) } : null),
      querySelectorAll: (sel) => (menuOpen && sel.includes('[role="menu"]') ? [menu] : []),
    };
    try {
      const r = await driver.exportUpload("b1", { stepMs: 1, menuMs: 50 });
      assert.equal(r.ok, false);
      assert.equal(r.noExportLabel, true);
      assert.equal(Boolean(r.unknownLang), wantUnknown, `lang=${lang}`);
      assert.equal(Boolean(r.notOffered), wantNotOffered, `lang=${lang}, ${labels.length} items`);
      if (wantNotOffered) for (const l of labels) assert.ok(r.reason.includes(`"${l}"`), "the record names every item the menu had");
      if (lang) assert.equal(r.lang, lang);
    } finally {
      if (prevDoc === undefined) delete globalThis.document;
      else globalThis.document = prevDoc;
      if (prevKey === undefined) delete globalThis.KeyboardEvent;
      else globalThis.KeyboardEvent = prevKey;
    }
  }
});
