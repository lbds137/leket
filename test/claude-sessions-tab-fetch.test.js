// tab-fetch.js: rename and delete send through the claude.ai tab (TASK-71), because
// claude.ai refuses session writes from the extension page's origin. These tests run
// the injected function the way chrome.scripting does, from its SOURCE (so a closure
// over module scope would fail here as it would in the tab), against a stand-in page
// world, and pin how each kind of answer reaches the rename and delete runs.
import { test } from "node:test";
import assert from "node:assert/strict";

globalThis.fetch = async () => { throw new Error("no network in tests: inject a fetch stand-in"); };

const { CLAUDE_ORIGIN, tabIdFrom, pageFetch, tabFetch, resolveWriterTab } = await import("../src/modules/claude-sessions/tab-fetch.js");
const { currentTitles, renameAll } = await import("../src/modules/claude-sessions/rename.js");
const { deleteAll } = await import("../src/modules/claude-sessions/delete.js");

// a stand-in chrome.scripting: re-evaluates the func from its source, as Chrome
// serializes it, and runs it in a fake page world (location + fetch swapped in for the
// call, restored after). `world` is what the tab's page fetch does with each request.
// `startDelayMs` holds the injection back before it runs, as a busy tab would.
const scriptingFor = (origin, world, { startDelayMs = 0 } = {}) => {
  const injected = [];
  const executeScript = async (opts) => {
    injected.push(opts);
    if (startDelayMs) await new Promise((r) => setTimeout(r, startDelayMs));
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
  const [url, init, timeoutMs, origin, startBy] = injected[0].args;
  assert.equal(url, "https://claude.ai/v1/code/sessions/session_x");
  assert.deepEqual(init, { method: "PUT", headers: { "content-type": "application/json" }, body: '{"title":"t"}' }, "no signal crosses (it can't be serialized)");
  assert.equal(timeoutMs, 1234);
  assert.equal(origin, CLAUDE_ORIGIN);
  assert.ok(Number.isFinite(startBy) && startBy > Date.now() - 1000 && startBy <= Date.now() + 5000, `a start-by deadline within the grace (${startBy})`);
  // inside the tab: the login rides along, the timeout is rebuilt as a signal, and a
  // write refuses redirects (fetch would re-send a PUT to a 307/308 target)
  assert.equal(seen[0].init.credentials, "include");
  assert.ok(seen[0].init.signal instanceof AbortSignal);
  assert.equal(seen[0].init.redirect, "error");
  assert.equal(r.ok, true);
  assert.equal(r.status, 200);
  assert.equal(await r.text(), '{"a":1}');
  assert.deepEqual(await r.json(), { a: 1 });
});

test("a tab that left claude.ai sends nothing, and the first rename says it wasn't sent", async () => {
  let fetched = 0;
  const { scripting } = scriptingFor("https://example.com", async () => { fetched++; return answer(200, "{}"); });
  const done = await renameAll([["cse_a", "new"]], { fetch: tabFetch(1, { scripting }) });
  assert.equal(fetched, 0, "no request leaves a tab that isn't on claude.ai");
  assert.equal(done.stopped, true);
  assert.equal(done.uncertain, 0);
  assert.equal(done.error, "Stopped: the first rename (cse_a) wasn't sent (the tab is on https://example.com, not https://claude.ai). Nothing else was changed.");
  assert.deepEqual(done.failed, []); // first-item stop: the stopped line is the record (TASK-118 L003)
});

test("a read follows redirects; only writes refuse them", async () => {
  const seen = [];
  const { scripting } = scriptingFor(CLAUDE_ORIGIN, async (url, init) => { seen.push(init.redirect); return answer(200, "{}"); });
  const send = tabFetch(1, { scripting });
  await send("https://claude.ai/x", {});
  await send("https://claude.ai/x", { method: "DELETE" });
  assert.deepEqual(seen, ["follow", "error"]);
});

test("an injection that starts after its grace sends nothing: a write can't land after the run gave up on it", async () => {
  let fetched = 0;
  const { scripting } = scriptingFor(CLAUDE_ORIGIN, async () => { fetched++; return answer(200, "{}"); }, { startDelayMs: 40 });
  const r = await tabFetch(1, { scripting, timeoutMs: 1000, graceMs: 10 })("https://claude.ai/x", { method: "DELETE" });
  assert.equal(fetched, 0, "the late injection refused before fetching");
  assert.equal(r.ok, false);
  assert.equal(await r.text(), "not sent: the tab was too busy to start the request in time");
});

test("a fetch that fails inside the tab is unanswered: the first rename says it may have taken", async () => {
  const { scripting } = scriptingFor(CLAUDE_ORIGIN, async () => { throw new TypeError("Failed to fetch"); });
  const done = await renameAll([["cse_a", "new"]], { fetch: tabFetch(1, { scripting }) });
  assert.equal(done.error, "Stopped: the first rename (cse_a) got no answer (Failed to fetch) — it may have taken; check that session. Nothing else was changed.");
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
  assert.deepEqual(done, { deleted: 1, failed: [], uncertain: 0, stopped: false });
  assert.deepEqual(calls, ["GET", "DELETE", "GET"]);
});

test("resolveWriterTab refuses bare, gone and non-claude.ai tabs, and returns a tabFetch for a claude.ai tab", async () => {
  await assert.rejects(resolveWriterTab("", { tabs: { get: async () => { throw new Error("should not call"); } } }),
    /this page wasn't opened from one/);
  await assert.rejects(resolveWriterTab("?tab=9", { tabs: { get: async () => { throw new Error("No tab with id: 9."); } } }),
    /tab this page was opened from is gone/);
  await assert.rejects(resolveWriterTab("?tab=9", { tabs: { get: async () => ({ url: "https://example.com/x" }) } }),
    /no longer on claude\.ai/);
  await assert.rejects(resolveWriterTab("?tab=9", { tabs: { get: async () => ({ url: "" }) } }),
    /no longer on claude\.ai/);
  const { scripting } = scriptingFor(CLAUDE_ORIGIN, async () => answer(200, '{"ok":true}'));
  const send = await resolveWriterTab("?tab=9", { tabs: { get: async () => ({ url: "https://claude.ai/code" }) }, scripting });
  const r = await send("https://claude.ai/v1/code/sessions/session_x", { method: "DELETE" });
  assert.equal(r.ok, true);
});

test("stalled bodies preserve HTTP status: 200 write succeeds, 403 write reports 403, 200 GET fails read-back", async () => {
  // 200 write with stalled body -> ok: true; rename proceeds to read-back and succeeds
  const { scripting: okStall } = scriptingFor(CLAUDE_ORIGIN, async (url, init) => {
    if (init.method === "PUT" || init.method === "DELETE") {
      return { ok: true, status: 200, text: async () => { throw new Error("body stalled"); } };
    }
    return answer(200, '{"response_shape":{"title":"new"}}');
  });
  const sendOk = tabFetch(1, { scripting: okStall });
  const r = await sendOk("https://claude.ai/v1/code/sessions/session_a", { method: "DELETE" });
  assert.equal(r.ok, true);
  assert.equal(r.status, 200);
  const done = await renameAll([["cse_a", "new"]], { fetch: sendOk });
  assert.deepEqual(done, { ok: 1, failed: [], uncertain: 0, stopped: false });

  // 403 write with stalled body -> reports answered with an error (403), NOT unanswered
  const { scripting: errStall } = scriptingFor(CLAUDE_ORIGIN, async (url, init) => {
    if (init.method === "PUT" || init.method === "DELETE") {
      return { ok: false, status: 403, text: async () => { throw new Error("body stalled"); } };
    }
    return answer(200, "{}");
  });
  const sendErr = tabFetch(1, { scripting: errStall });
  const rErr = await renameAll([["cse_a", "new"]], { fetch: sendErr });
  assert.equal(rErr.stopped, true);
  assert.equal(rErr.error, "Stopped: the first rename (cse_a) answered with an error (rename 403). Nothing else was changed.");
  const dErr = await deleteAll([{ id: "cse_a", title: "doomed" }], { fetch: sendErr });
  assert.equal(dErr.stopped, true);
  assert.equal(dErr.error, "First delete answered with an error (delete 403): stopped, nothing else deleted.");

  // 200 GET with stalled body during rename read-back -> accepted, check failed (body stalled)
  const { scripting: getStall } = scriptingFor(CLAUDE_ORIGIN, async (url, init) => {
    if (init.method === "PUT") return answer(200, "{}");
    return { ok: true, status: 200, text: async () => { throw new Error("get body stalled"); } };
  });
  const rGet = await renameAll([["cse_a", "new"]], { fetch: tabFetch(1, { scripting: getStall }) });
  assert.equal(rGet.stopped, true);
  assert.match(rGet.error, /accepted, but its check failed \(get body stalled\)/);
});

test("refused reads surface the refusal text instead of bare status 0; delete read-back asks to check the session list", async () => {
  const { scripting: offOrigin } = scriptingFor("https://example.com", async () => answer(200, "{}"));
  const sendOff = tabFetch(1, { scripting: offOrigin });
  await assert.rejects(currentTitles([["cse_a", "new"]], { fetch: sendOff }), /not sent: the tab is on https:\/\/example\.com/);

  // delete precheck refused
  const pre = await deleteAll([{ id: "cse_a", title: "doomed" }], { fetch: sendOff });
  assert.equal(pre.stopped, true);
  assert.match(pre.error, /not sent: the tab is on https:\/\/example\.com/);

  // delete succeeded, then tab left claude.ai before read-back
  let origin = CLAUDE_ORIGIN;
  const scriptingMid = {
    executeScript: async (opts) => {
      const fn = (0, eval)(`(${opts.func.toString()})`);
      const saved = { location: globalThis.location, fetch: globalThis.fetch };
      globalThis.location = { origin };
      globalThis.fetch = async (url, init) => {
        if (init.method === "DELETE") { origin = "https://example.com"; return answer(204, ""); }
        return answer(200, "{}");
      };
      try { return [{ result: await fn(...opts.args) }]; }
      finally { globalThis.location = saved.location; globalThis.fetch = saved.fetch; }
    },
  };
  const rb = await deleteAll([{ id: "cse_a", title: "doomed" }], { fetch: tabFetch(1, { scripting: scriptingMid }) });
  assert.equal(rb.stopped, true);
  assert.match(rb.error, /not sent: the tab is on https:\/\/example\.com/);
  assert.match(rb.error, /check the session list/);
});

test("renameAll and deleteAll stop immediately at the first mid-run origin refusal", async () => {
  // rename: first succeeds, then tab leaves claude.ai before item 2 -> item 3 is never injected
  let origin = CLAUDE_ORIGIN;
  let renameInjects = 0;
  const renameScripting = {
    executeScript: async (opts) => {
      renameInjects++;
      const fn = (0, eval)(`(${opts.func.toString()})`);
      const saved = { location: globalThis.location, fetch: globalThis.fetch };
      globalThis.location = { origin };
      globalThis.fetch = async (url, init) => {
        if (init.method === "PUT") return answer(200, "{}");
        origin = "https://example.com";
        return answer(200, '{"response_shape":{"title":"t1"}}');
      };
      try { return [{ result: await fn(...opts.args) }]; }
      finally { globalThis.location = saved.location; globalThis.fetch = saved.fetch; }
    },
  };
  const rDone = await renameAll([["cse_1", "t1"], ["cse_2", "t2"], ["cse_3", "t3"]], { fetch: tabFetch(1, { scripting: renameScripting }) });
  assert.equal(rDone.stopped, true);
  assert.equal(rDone.ok, 1);
  assert.equal(renameInjects, 3, "PUT 1, GET 1, refused PUT 2 — never probed item 3");
  assert.match(rDone.error, /Stopped after 1\/3 renamed: the tab left claude\.ai on cse_2 .*1 later session was not sent\./);

  // delete: first succeeds + read-back 404, then tab leaves before item 2 -> item 3 is never injected
  origin = CLAUDE_ORIGIN;
  let delInjects = 0;
  let firstDeleted = false;
  const delScripting = {
    executeScript: async (opts) => {
      delInjects++;
      const fn = (0, eval)(`(${opts.func.toString()})`);
      const saved = { location: globalThis.location, fetch: globalThis.fetch };
      globalThis.location = { origin };
      globalThis.fetch = async (url, init) => {
        if (init.method === "DELETE") { firstDeleted = true; return answer(204, ""); }
        if (firstDeleted) { origin = "https://example.com"; return answer(404, "{}"); }
        return answer(200, "{}");
      };
      try { return [{ result: await fn(...opts.args) }]; }
      finally { globalThis.location = saved.location; globalThis.fetch = saved.fetch; }
    },
  };
  const dDone = await deleteAll(
    [{ id: "cse_1", title: "one" }, { id: "cse_2", title: "two" }, { id: "cse_3", title: "three" }],
    { fetch: tabFetch(1, { scripting: delScripting }) },
  );
  assert.equal(dDone.stopped, true);
  assert.equal(dDone.deleted, 1);
  assert.equal(delInjects, 4, "GET 1, DELETE 1, GET 1, refused DELETE 2 — never probed item 3");
  assert.match(dDone.error, /Stopped after 1 deleted: the tab left claude\.ai on "two" .*1 later session was not sent\./);
});

test("mid-run origin stop preserves earlier failed and uncertain counts", async () => {
  // delete: 1 deleted, 2nd times out (uncertain), 3rd returns 403 (failed), tab leaves before 4th; 5th & 6th not sent
  let origin = CLAUDE_ORIGIN;
  let delStep = 0;
  const delScripting = {
    executeScript: async (opts) => {
      const fn = (0, eval)(`(${opts.func.toString()})`);
      const saved = { location: globalThis.location, fetch: globalThis.fetch };
      globalThis.location = { origin };
      globalThis.fetch = async (url, init) => {
        if (init.method !== "DELETE") return delStep ? answer(404, "{}") : answer(200, "{}");
        delStep++;
        if (delStep === 1) return answer(204, "");
        if (delStep === 2) throw new Error("timed out");
        if (delStep === 3) { origin = "https://example.com"; return answer(403, "forbidden"); }
        return answer(204, "");
      };
      try { return [{ result: await fn(...opts.args) }]; }
      finally { globalThis.location = saved.location; globalThis.fetch = saved.fetch; }
    },
  };
  const hits = ["one", "two", "three", "four", "five", "six"].map((t, i) => ({ id: `cse_${i + 1}`, title: t }));
  const dDone = await deleteAll(hits, { fetch: tabFetch(1, { scripting: delScripting }) });
  assert.equal(dDone.stopped, true);
  assert.equal(dDone.deleted, 1);
  assert.equal(dDone.uncertain, 1);
  assert.equal(dDone.failed.length, 3);
  assert.match(dDone.error, /Stopped after 1 deleted; 1 failed, 1 may have been deleted \(check the session list\): the tab left claude\.ai on "four" .*2 later sessions were not sent\.$/);

  // rename: 1 ok, 2nd times out (uncertain), 3rd returns 403 (failed), tab leaves before 4th; 5th not sent
  origin = CLAUDE_ORIGIN;
  let putStep = 0;
  const renScripting = {
    executeScript: async (opts) => {
      const fn = (0, eval)(`(${opts.func.toString()})`);
      const saved = { location: globalThis.location, fetch: globalThis.fetch };
      globalThis.location = { origin };
      globalThis.fetch = async (url, init) => {
        if (init.method !== "PUT") return answer(200, '{"response_shape":{"title":"t1"}}');
        putStep++;
        if (putStep === 1) return answer(200, "{}");
        if (putStep === 2) throw new Error("timed out");
        if (putStep === 3) { origin = "https://example.com"; return answer(403, "forbidden"); }
        return answer(200, "{}");
      };
      try { return [{ result: await fn(...opts.args) }]; }
      finally { globalThis.location = saved.location; globalThis.fetch = saved.fetch; }
    },
  };
  const rDone = await renameAll([["cse_1", "t1"], ["cse_2", "t2"], ["cse_3", "t3"], ["cse_4", "t4"], ["cse_5", "t5"]], { fetch: tabFetch(1, { scripting: renScripting }) });
  assert.equal(rDone.stopped, true);
  assert.equal(rDone.ok, 1);
  assert.equal(rDone.uncertain, 1);
  assert.equal(rDone.failed.length, 3);
  assert.match(rDone.error, /Stopped after 1\/5 renamed; 1 failed, 1 may have taken \(check those sessions\): the tab left claude\.ai on cse_4 .*1 later session was not sent\.$/);
});

test("renameAll stops immediately when tab leaves claude.ai during an accepted rename's read-back", async () => {
  // item 1 ok, item 2 times out (uncertain), item 3 returns 403 (failed), item 4 PUT 200 then tab leaves before GET read-back; item 5 not sent
  let origin = CLAUDE_ORIGIN;
  let putStep = 0;
  let injects = 0;
  const scripting = {
    executeScript: async (opts) => {
      injects++;
      const fn = (0, eval)(`(${opts.func.toString()})`);
      const saved = { location: globalThis.location, fetch: globalThis.fetch };
      globalThis.location = { origin };
      globalThis.fetch = async (url, init) => {
        if (init.method !== "PUT") return answer(200, '{"response_shape":{"title":"t1"}}');
        putStep++;
        if (putStep === 1) return answer(200, "{}");
        if (putStep === 2) throw new Error("timed out");
        if (putStep === 3) return answer(403, "forbidden");
        if (putStep === 4) { origin = "https://example.com"; return answer(200, "{}"); }
        return answer(200, "{}");
      };
      try { return [{ result: await fn(...opts.args) }]; }
      finally { globalThis.location = saved.location; globalThis.fetch = saved.fetch; }
    },
  };
  const done = await renameAll([["cse_1", "t1"], ["cse_2", "t2"], ["cse_3", "t3"], ["cse_4", "t4"], ["cse_5", "t5"]], { fetch: tabFetch(1, { scripting }) });
  assert.equal(done.stopped, true);
  assert.equal(done.ok, 1);
  assert.equal(done.uncertain, 2, "item 2 (timeout) + item 4 (accepted, read-back refused)");
  assert.equal(done.failed.length, 3);
  assert.equal(injects, 6, "PUT 1, GET 1, PUT 2, PUT 3, PUT 4, refused GET 4 — item 5 never injected");
  assert.match(done.error, /Stopped after 1\/5 renamed; 1 failed, 1 may have taken \(check those sessions\): the tab left claude\.ai during cse_4's read-back \(read: not sent: .*\) — check that session\. 1 later session was not sent\.$/);
});

test("renameAll and deleteAll stop immediately when tab leaves claude.ai during a 5xx read-back", async () => {
  // rename: item 1 ok, item 2 PUT 500 then tab leaves before read-back; item 3 not sent
  let origin = CLAUDE_ORIGIN;
  let putStep = 0;
  let renInjects = 0;
  const renScripting = {
    executeScript: async (opts) => {
      renInjects++;
      const fn = (0, eval)(`(${opts.func.toString()})`);
      const saved = { location: globalThis.location, fetch: globalThis.fetch };
      globalThis.location = { origin };
      globalThis.fetch = async (url, init) => {
        if (init.method !== "PUT") return answer(200, '{"response_shape":{"title":"t1"}}');
        putStep++;
        if (putStep === 1) return answer(200, "{}");
        origin = "https://example.com";
        return answer(500, "boom");
      };
      try { return [{ result: await fn(...opts.args) }]; }
      finally { globalThis.location = saved.location; globalThis.fetch = saved.fetch; }
    },
  };
  const rDone = await renameAll([["cse_1", "t1"], ["cse_2", "t2"], ["cse_3", "t3"]], { fetch: tabFetch(1, { scripting: renScripting }) });
  assert.equal(rDone.stopped, true);
  assert.equal(rDone.ok, 1);
  assert.equal(rDone.uncertain, 1);
  assert.equal(renInjects, 4, "PUT 1, GET 1, PUT 2 (500), refused GET 2 — item 3 never injected");
  assert.match(rDone.error, /Stopped after 1\/3 renamed: the tab left claude\.ai during cse_2's read-back after a 500 answer \(read: not sent: .*\) — check that session\. 1 later session was not sent\.$/);

  // delete: item 1 ok, item 2 DELETE 502 then tab leaves before read-back; item 3 not sent
  origin = CLAUDE_ORIGIN;
  let delStep = 0;
  let delInjects = 0;
  const delScripting = {
    executeScript: async (opts) => {
      delInjects++;
      const fn = (0, eval)(`(${opts.func.toString()})`);
      const saved = { location: globalThis.location, fetch: globalThis.fetch };
      globalThis.location = { origin };
      globalThis.fetch = async (url, init) => {
        if (init.method !== "DELETE") return delStep ? answer(404, "{}") : answer(200, "{}");
        delStep++;
        if (delStep === 1) return answer(204, "");
        origin = "https://example.com";
        return answer(502, "bad gateway");
      };
      try { return [{ result: await fn(...opts.args) }]; }
      finally { globalThis.location = saved.location; globalThis.fetch = saved.fetch; }
    },
  };
  const dDone = await deleteAll(
    [{ id: "cse_1", title: "one" }, { id: "cse_2", title: "two" }, { id: "cse_3", title: "three" }],
    { fetch: tabFetch(1, { scripting: delScripting }) },
  );
  assert.equal(dDone.stopped, true);
  assert.equal(dDone.deleted, 1);
  assert.equal(dDone.uncertain, 1);
  assert.equal(delInjects, 5, "GET 1, DELETE 1, GET 1, DELETE 2 (502), refused GET 2 — item 3 never injected");
  assert.match(dDone.error, /Stopped after 1 deleted: the tab left claude\.ai during "two"'s read-back after a 502 answer \(not sent: .*\) — check the session list\. 1 later session was not sent\.$/);

  // first delete not sent (tab left between precheck and DELETE) -> says wasn't sent, nothing deleted
  origin = CLAUDE_ORIGIN;
  const firstDelOff = {
    executeScript: async (opts) => {
      const fn = (0, eval)(`(${opts.func.toString()})`);
      const saved = { location: globalThis.location, fetch: globalThis.fetch };
      globalThis.location = { origin };
      globalThis.fetch = async () => { origin = "https://example.com"; return answer(200, "{}"); };
      try { return [{ result: await fn(...opts.args) }]; }
      finally { globalThis.location = saved.location; globalThis.fetch = saved.fetch; }
    },
  };
  const dNotSent = await deleteAll([{ id: "cse_1", title: "one" }], { fetch: tabFetch(1, { scripting: firstDelOff }) });
  assert.equal(dNotSent.stopped, true);
  assert.equal(dNotSent.deleted, 0);
  assert.equal(dNotSent.uncertain, 0);
  assert.equal(dNotSent.error, "First delete wasn't sent (the tab is on https://example.com, not https://claude.ai): stopped, nothing deleted.");
});
