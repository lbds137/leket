// tab-fetch.js: rename and delete send through the claude.ai tab (TASK-71), because
// claude.ai refuses session writes from the extension page's origin. These tests run
// the injected function the way chrome.scripting does, from its SOURCE (so a closure
// over module scope would fail here as it would in the tab), against a stand-in page
// world, and pin how each kind of answer reaches the rename and delete runs.
import { test } from "node:test";
import assert from "node:assert/strict";

globalThis.fetch = async () => { throw new Error("no network in tests: inject a fetch stand-in"); };

const { CLAUDE_ORIGIN, tabIdFrom, pageFetch, tabFetch } = await import("../src/modules/claude-sessions/tab-fetch.js");
const { renameAll } = await import("../src/modules/claude-sessions/rename.js");
const { deleteAll } = await import("../src/modules/claude-sessions/delete.js");

// a stand-in chrome.scripting: re-evaluates the func from its source, as Chrome
// serializes it, and runs it in a fake page world (location + fetch swapped in for the
// call, restored after). `world` is what the tab's page fetch does with each request.
const scriptingFor = (origin, world) => {
  const injected = [];
  const executeScript = async (opts) => {
    injected.push(opts);
    const fn = (0, eval)(`(${opts.func.toString()})`);
    const saved = { location: globalThis.location, fetch: globalThis.fetch };
    globalThis.location = { origin };
    globalThis.fetch = world;
    try {
      return [{ result: await fn(...opts.args) }];
    } finally {
      globalThis.location = saved.location;
      globalThis.fetch = saved.fetch;
    }
  };
  return { scripting: { executeScript }, injected };
};

const answer = (status, body) => ({ ok: status >= 200 && status < 300, status, text: async () => body });

test("tabIdFrom reads a plain decimal ?tab= id, and nothing else", () => {
  assert.equal(tabIdFrom("?tab=7"), 7);
  assert.equal(tabIdFrom("?tab=1234567"), 1234567);
  assert.equal(tabIdFrom(""), null, "a bare page has no tab");
  for (const bad of ["?tab=", "?tab=abc", "?tab=-1", "?tab=1.5", "?tab=0x10", "?other=7"]) {
    assert.equal(tabIdFrom(bad), null, bad);
  }
});

test("the tab fetch injects pageFetch into the tab's MAIN world, signal dropped, timeout carried", async () => {
  const seen = [];
  const { scripting, injected } = scriptingFor(CLAUDE_ORIGIN, async (url, init) => { seen.push({ url, init }); return answer(200, '{"a":1}'); });
  const send = tabFetch(42, { scripting, timeoutMs: 1234 });
  const r = await send("https://claude.ai/v1/code/sessions/session_x", {
    method: "PUT", headers: { "content-type": "application/json" }, body: '{"title":"t"}', signal: AbortSignal.timeout(1000),
  });
  assert.equal(injected.length, 1);
  assert.deepEqual(injected[0].target, { tabId: 42 });
  assert.equal(injected[0].world, "MAIN", "the tab's own page world, where the console script ran");
  assert.equal(injected[0].func, pageFetch);
  const [url, init, timeoutMs, origin] = injected[0].args;
  assert.equal(url, "https://claude.ai/v1/code/sessions/session_x");
  assert.deepEqual(init, { method: "PUT", headers: { "content-type": "application/json" }, body: '{"title":"t"}' }, "no signal crosses (it can't be serialized)");
  assert.equal(timeoutMs, 1234);
  assert.equal(origin, CLAUDE_ORIGIN);
  // inside the tab: the login rides along, and the timeout is rebuilt as a signal
  assert.equal(seen[0].init.credentials, "include");
  assert.ok(seen[0].init.signal instanceof AbortSignal);
  assert.equal(r.ok, true);
  assert.equal(r.status, 200);
  assert.equal(await r.text(), '{"a":1}');
  assert.deepEqual(await r.json(), { a: 1 });
});

test("a tab that left claude.ai sends nothing, and the first rename says it didn't take", async () => {
  let fetched = 0;
  const { scripting } = scriptingFor("https://example.com", async () => { fetched++; return answer(200, "{}"); });
  const done = await renameAll([["cse_a", "new"]], { fetch: tabFetch(1, { scripting }) });
  assert.equal(fetched, 0, "no request leaves a tab that isn't on claude.ai");
  assert.equal(done.stopped, true);
  assert.equal(done.error, "Stopped: the first rename didn't take (rename 0: not sent: the tab is on https://example.com, not https://claude.ai). Nothing else was changed.");
});

test("a fetch that fails inside the tab is unanswered: the first rename says it may have taken", async () => {
  const { scripting } = scriptingFor(CLAUDE_ORIGIN, async () => { throw new TypeError("Failed to fetch"); });
  const done = await renameAll([["cse_a", "new"]], { fetch: tabFetch(1, { scripting }) });
  assert.equal(done.error, "Stopped: the first rename got no answer (Failed to fetch) — it may have taken; check that session. Nothing else was changed.");
});

test("a tab that never answers fails after the timeout plus grace, as unanswered", async () => {
  const scripting = { executeScript: () => new Promise(() => {}) };
  const send = tabFetch(1, { scripting, timeoutMs: 10, graceMs: 10 });
  await assert.rejects(send("https://claude.ai/x", { method: "DELETE" }), { message: "the claude.ai tab gave no answer in 0s" });
});

test("an injection with no result (the tab navigated mid-request) throws, never reads as an answer", async () => {
  const send = tabFetch(1, { scripting: { executeScript: async () => [{ result: null }] } });
  await assert.rejects(send("https://claude.ai/x", {}), /returned nothing/);
  const closed = tabFetch(1, { scripting: { executeScript: async () => { throw new Error("No tab with id: 1."); } } });
  await assert.rejects(closed("https://claude.ai/x", {}), { message: "No tab with id: 1." });
});

test("a rename through the tab: PUT and read-back both go out from claude.ai, and it reads back", async () => {
  // the world here is claude.ai's rule: writes only from its own origin. The stand-in
  // page world IS claude.ai, so the PUT passes; the read-back sees the new title.
  let title = "old";
  const calls = [];
  const { scripting, injected } = scriptingFor(CLAUDE_ORIGIN, async (url, init) => {
    calls.push(init.method || "GET");
    if (init.method === "PUT") { title = JSON.parse(init.body).title; return answer(200, "{}"); }
    return answer(200, JSON.stringify({ response_shape: { title } }));
  });
  const done = await renameAll([["cse_a", "new"]], { fetch: tabFetch(3, { scripting }) });
  assert.deepEqual(done, { ok: 1, failed: [], uncertain: 0, stopped: false });
  assert.deepEqual(calls, ["PUT", "GET"]);
  assert.ok(injected.every((i) => i.target.tabId === 3 && i.world === "MAIN"));
});

test("a delete through the tab: read 200, DELETE, read 404, all from claude.ai", async () => {
  let gone = false;
  const calls = [];
  const { scripting } = scriptingFor(CLAUDE_ORIGIN, async (url, init) => {
    calls.push(init.method || "GET");
    if (init.method === "DELETE") { gone = true; return answer(204, ""); }
    return gone ? answer(404, "{}") : answer(200, "{}");
  });
  const done = await deleteAll([{ id: "cse_a", title: "doomed" }], { fetch: tabFetch(3, { scripting }) });
  assert.deepEqual(done, { deleted: 1, failed: [], unanswered: 0, stopped: false });
  assert.deepEqual(calls, ["GET", "DELETE", "GET"]);
});
