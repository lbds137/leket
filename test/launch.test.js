// src/background.js on a stubbed chrome. The worker is a module worker, so a plain ESM
// import runs it; the stub records what it registers and what it does. These tests pin
// the launch path's reply contract: the popup shows the worker's error text, so a wrong
// reply is a wrong message on screen.
import { test } from "node:test";
import assert from "node:assert/strict";

import { existsSync } from "node:fs";

const calls = { badges: [], scripts: [], tabsCreated: [], tabsGets: 0 };
// a path the worker hands Chrome must name a real file in the extension
const shipped = (path) => existsSync(new URL(`../${path}`, import.meta.url));
let onMessageListener = null;
let TAB_URL = "https://discord.com/channels/@me/1234567890";

globalThis.chrome = {
  runtime: {
    id: "test-extension-id",
    onMessage: {
      addListener: (fn) => { onMessageListener = fn; },
    },
    getURL: (p) => `chrome-extension://test-extension-id/${p}`,
  },
  action: {
    setBadgeText: async (o) => calls.badges.push(["text", o]),
    setTitle: async (o) => calls.badges.push(["title", o]),
  },
  tabs: {
    get: async (id) => { calls.tabsGets += 1; return { id, url: TAB_URL }; },
    create: async (o) => { calls.tabsCreated.push(o); return { id: 99 }; },
  },
  scripting: {
    executeScript: async (o) => calls.scripts.push(o),
  },
};

await import("../src/background.js");
const listener = onMessageListener;

// runs the worker's listener; a message it declines resolves undefined
const handled = (msg, sender) =>
  new Promise((resolve) => {
    const keepOpen = listener(msg, sender, resolve);
    if (!keepOpen) resolve(undefined);
  });

const reset = () => {
  calls.badges.length = 0;
  calls.scripts.length = 0;
  calls.tabsCreated.length = 0;
  calls.tabsGets = 0;
  TAB_URL = "https://discord.com/channels/@me/1234567890";
};

test("a launch on a conversation tab injects bridge then collector and answers ok", async () => {
  reset();
  const reply = await handled(
    { type: "leket:launch", command: "save", tabId: 5 },
    { id: "test-extension-id" }, // an extension page: no sender.tab
  );
  assert.deepEqual(reply, { ok: true });
  assert.equal(calls.scripts.length, 3, "bridge, collector and panel mover all injected");
  assert.deepEqual(calls.scripts[0], { target: { tabId: 5 }, files: ["src/modules/discord/bridge.js"] },
    "the bridge, in the isolated world");
  assert.deepEqual(calls.scripts[1], { target: { tabId: 5 }, files: ["src/modules/discord/collector.js"], world: "MAIN" });
  assert.deepEqual(calls.scripts[2], { target: { tabId: 5 }, files: ["src/lib/panel-move.js"] },
    "the panel mover, after the collector built its panel, in the isolated world");
  for (const s of calls.scripts) assert.ok(shipped(s.files[0]), `${s.files[0]} is not in the extension`);
  // the toolbar flag lands whatever the popup did: cleared on success (flag() calls
  // setBadgeText then setTitle, so the pair comes in that order)
  assert.deepEqual(calls.badges.slice(-2), [
    ["text", { tabId: 5, text: "" }],
    ["title", { tabId: 5, title: "Leket: save this conversation" }],
  ]);
});

test("a launch on a tab that navigated away says so, in the reply and on the badge", async () => {
  reset();
  TAB_URL = "https://example.com/somewhere-else";
  const reply = await handled(
    { type: "leket:launch", command: "save", tabId: 6 },
    { id: "test-extension-id" },
  );
  assert.ok(reply && reply.ok === false, `expected a structured refusal, got ${JSON.stringify(reply)}`);
  assert.match(reply.error, /no longer a Discord conversation/);
  assert.deepEqual(calls.badges[0], ["text", { tabId: 6, text: "?" }]);
});

test("a content script cannot launch: sender.tab disqualifies the sender", async () => {
  reset();
  const reply = await handled(
    { type: "leket:launch", command: "save", tabId: 7 },
    { id: "test-extension-id", tab: { id: 7 } }, // the shape a content-script relay carries
  );
  assert.equal(reply, undefined, "the listener must not handle this message");
  assert.equal(calls.scripts.length, 0, "nothing was injected");
});

test("a command the worker does not have is refused, not run as save", async () => {
  reset();
  const reply = await handled(
    { type: "leket:launch", command: "rename", tabId: 8 },
    { id: "test-extension-id" },
  );
  assert.ok(reply && reply.ok === false, `expected a structured refusal, got ${JSON.stringify(reply)}`);
  assert.match(reply.error, /rename/);
  assert.equal(calls.scripts.length, 0, "the unknown command must not inject anything");
  assert.equal(calls.tabsGets, 0, "the unknown command must not even read the tab");
});

test("the collector's Save handoff still opens the export tab beside it", async () => {
  reset();
  const reply = await handled(
    { type: "leket:ready", key: "k" },
    { tab: { id: 3, index: 2, windowId: 1 } },
  );
  assert.deepEqual(reply, { ok: true });
  assert.equal(calls.tabsCreated.length, 1);
  const { url, index, windowId } = calls.tabsCreated[0];
  // right of the Discord tab, in its window
  assert.deepEqual([index, windowId], [3, 1]);
  const u = new URL(url);
  assert.equal(`${u.protocol}//${u.host}`, "chrome-extension://test-extension-id");
  assert.equal(u.pathname, "/src/modules/discord/export.html");
  assert.ok(shipped(u.pathname.slice(1)), "export.html is in the extension");
  // the export tab finds the save by the Discord tab's id and the handoff key
  assert.deepEqual(Object.fromEntries(u.searchParams), { tab: "3", key: "k" });
});

test("the Save handoff opens the export page by the tab's host", async () => {
  const opened = async (url) => {
    reset();
    TAB_URL = url;
    const reply = await handled({ type: "leket:ready", key: "k" }, { tab: { id: 3, index: 2, windowId: 1 } });
    return [reply, calls.tabsCreated[0] && new URL(calls.tabsCreated[0].url).pathname];
  };
  // a collected Discord save whose page has since moved off a conversation still opens
  assert.deepEqual(await opened("https://discord.com/channels/@me"), [{ ok: true }, "/src/modules/discord/export.html"]);
  for (const url of ["https://www.messenger.com/e2ee/t/7", "https://www.facebook.com/messages/t/7"]) {
    const [reply, path] = await opened(url);
    assert.deepEqual(reply, { ok: true });
    assert.equal(path, "/src/modules/messenger/export.html");
    assert.ok(shipped(path.slice(1)), "the Messenger export.html is in the extension");
  }
  // a Messenger host opens nothing off a thread page: facebook.com's feed shares the window
  // the bridge listens on
  for (const url of [
    "https://example.com/", "https://m.facebook.com/messages/t/7", "not a url",
    "https://www.facebook.com/", "https://www.facebook.com/messages/", "https://www.messenger.com/",
    "http://www.messenger.com/t/7",
  ]) {
    assert.deepEqual(await opened(url), [{ ok: false, reason: "not-a-thread" }, undefined], url);
  }
});

test("a Messenger launch on a facebook.com page that is no thread is refused, with nothing injected", async () => {
  reset();
  TAB_URL = "https://www.facebook.com/";
  const reply = await handled({ type: "leket:launch", command: "save", tabId: 5 }, { id: "test-extension-id" });
  assert.equal(reply.ok, false);
  assert.match(reply.error, /no longer a Discord conversation or a Messenger conversation/);
  assert.equal(calls.scripts.length, 0);
});

test("a Messenger launch injects its bridge, then read.js and the collector in the page's world", async () => {
  reset();
  TAB_URL = "https://www.messenger.com/e2ee/t/7";
  const reply = await handled({ type: "leket:launch", command: "save", tabId: 5 }, { id: "test-extension-id" });
  assert.deepEqual(reply, { ok: true });
  assert.deepEqual(calls.scripts.map((s) => [s.files[0], s.world ?? "ISOLATED"]), [
    ["src/modules/messenger/bridge.js", "ISOLATED"],
    ["src/modules/messenger/read.js", "MAIN"],
    ["src/modules/messenger/collector.js", "MAIN"],
    ["src/lib/panel-move.js", "ISOLATED"],
  ]);
  for (const s of calls.scripts) assert.ok(shipped(s.files[0]), s.files[0]);
});
