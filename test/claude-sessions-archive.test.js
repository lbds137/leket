// The archive half's guards (TASK-96), pinned one by one like the rename and delete
// tests: the selector refusals, the criteria/ids/count confirm, the first-archive proof
// (a fresh listing must show it archived before the rest run), and the run's outcome
// taxonomy. Everything runs against an injected fetch and an injected list — no test
// may open a socket, and her live session list never enters a test.
import { test } from "node:test";
import assert from "node:assert/strict";

// a red line under every test, like claude-sessions.test.js: an un-injected fetch is a bug
globalThis.fetch = async () => { throw new Error("no network in tests: inject a fetch stand-in"); };

const { archiveAll, checkCriteria, compileCriteria, confirmArchiveHits, archiveGuard,
  findArchiveHits, archiveMatchNote, criteriaChanged, CLOUD_RUNS_SOURCE } =
  await import("../src/modules/claude-sessions/archive.js");
const { archiveDoneLine } = await import("../src/modules/claude-sessions/narration.js");

const DOT = String.fromCharCode(0xb7); // U+00B7 MIDDLE DOT — the preset's separator

// a stand-in fetch that routes on method + pathname, and remembers every call (the
// rename/delete tests' shape). A route answers with { status?, text? }; no status means 200.
const apiFetch = (routes) => {
  const calls = [];
  const fetch = async (url, opts = {}) => {
    calls.push({ url, opts, method: opts.method || "GET" });
    const u = new URL(url);
    const route = routes.find(([m, p]) => (opts.method || "GET") === m && u.pathname === p);
    if (!route) throw new Error(`no stand-in for ${(opts.method || "GET")} ${url}`);
    const out = await route[2](u, opts);
    return {
      ok: (out.status ?? 200) < 400,
      status: out.status ?? 200,
      text: async () => out.text ?? "",
    };
  };
  return { calls, fetch };
};

const session = (id, title, extra = {}) => ({ id, title, ...extra });

// --- the selector ---

test("checkCriteria refuses an empty selector: prefix and regex both blank", () => {
  for (const input of [undefined, {}, { prefix: "", regexSource: "" }, { prefix: "   ", regexSource: " " }]) {
    assert.throws(() => checkCriteria(input), /Type a prefix or a regex first/);
  }
});

test("checkCriteria keeps the texts as typed and coerces the boxes to booleans", () => {
  const c = checkCriteria({ prefix: "cloud ", regexSource: "a|b", onlyCompleted: 1, excludeRunning: "" });
  assert.deepEqual(c, { prefix: "cloud ", regexSource: "a|b", onlyCompleted: true, excludeRunning: false });
});

test("compileCriteria refuses a regex that doesn't compile, before any listing", () => {
  assert.throws(() => compileCriteria({ prefix: "", regexSource: "(a", onlyCompleted: false, excludeRunning: false }),
    /The regex doesn't compile/);
  const ok = compileCriteria({ prefix: "x", regexSource: "", onlyCompleted: false, excludeRunning: false });
  assert.equal(ok.regex, null);
  assert.equal(compileCriteria({ prefix: "", regexSource: "a+", onlyCompleted: false, excludeRunning: false }).regex.source, "a+");
});

test("the preset's title source matches both cloud-run forms, and only them", () => {
  const re = new RegExp(CLOUD_RUNS_SOURCE);
  assert.match(`Leket ${DOT} cloud test`, re);
  assert.match(`Tzurot ${DOT} cloud test`, re);
  assert.match("leket-d61d3af3d4-20261202T183000Z", re);
  assert.match("machloket-client-a1b2c3d4e5-20261201T091530Z", re);
  assert.match(`${"a".repeat(40)}-d61d3af3d4-20261202T183000Z`, re); // the label's top length
  // not the role-session titles, not near-misses of either form
  assert.doesNotMatch(`Deck ${DOT} role session ${DOT} 2026-11-30 → 2026-12-01`, re);
  assert.doesNotMatch("notes from today", re);
  assert.doesNotMatch(`Leket ${DOT} cloud testing notes`, re); // the pair form is anchored to the title's end
  assert.doesNotMatch(`${"a".repeat(41)}-d61d3af3d4-20261202T183000Z`, re); // the label's bound: 41 chars can't come from the launcher
  assert.doesNotMatch("leket-d61d3af3d-20261202T183000Z", re); // 9 hex, not 10
  assert.doesNotMatch("leket-d61d3af3d4-20261202T183000", re); // no Z
  assert.doesNotMatch("LEKET-D61D3AF3D4-20261202T183000Z", re); // sha10 is lower hex, pinned
});

// --- the matches ---

test("findArchiveHits: prefix, regex, and both together (AND)", () => {
  const sessions = new Map([
    ["a", session("a", "cloud run one")],
    ["b", session("b", "cloud run two")],
    ["c", session("c", "other")],
    ["d", session("d", "a run of cloud")], // prefix "cloud run" misses, regex /run/ hits
  ]);
  assert.deepEqual(findArchiveHits(sessions, { prefix: "cloud run", regexSource: "", onlyCompleted: false, excludeRunning: false }).hits.map((s) => s.id), ["a", "b"]);
  assert.deepEqual(findArchiveHits(sessions, { prefix: "", regexSource: "run", onlyCompleted: false, excludeRunning: false }).hits.map((s) => s.id), ["a", "b", "d"]);
  // both set: a session must match both
  assert.deepEqual(findArchiveHits(sessions, { prefix: "cloud", regexSource: "two", onlyCompleted: false, excludeRunning: false }).hits.map((s) => s.id), ["b"]);
});

test("findArchiveHits: a session with no string title never matches", () => {
  const sessions = new Map([["a", { id: "a", title: 42 }], ["b", { id: "b" }]]);
  const { hits, archived } = findArchiveHits(sessions, { prefix: "", regexSource: ".", onlyCompleted: false, excludeRunning: false });
  assert.deepEqual(hits, []);
  assert.equal(archived, 0);
});

test("findArchiveHits: already-archived sessions are skipped and counted, never hit", () => {
  const sessions = new Map([
    ["a", session("a", "cloud one", { status: "active" })],
    ["b", session("b", "cloud two", { status: "archived" })],
    ["c", session("c", "cloud three")], // no status: eligible (absent is not "archived")
  ]);
  const { hits, archived } = findArchiveHits(sessions, { prefix: "cloud", regexSource: "", onlyCompleted: false, excludeRunning: false });
  assert.deepEqual(hits.map((s) => s.id), ["a", "c"]);
  assert.equal(archived, 1);
});

test("findArchiveHits: the status rules apply only when their box is ticked", () => {
  const sessions = new Map([
    ["ok", session("ok", "run one", { status_bucket: "completed", worker_status: "idle" })],
    ["failed", session("failed", "run two", { status_bucket: "failed", worker_status: "idle" })],
    ["nobucket", session("nobucket", "run three", { worker_status: "idle" })],
    ["running", session("running", "run four", { status_bucket: "completed", worker_status: "running" })],
    ["nobody", session("nobody", "run five", { status_bucket: "completed" })],
  ]);
  const off = { prefix: "", regexSource: "run", onlyCompleted: false, excludeRunning: false };
  assert.equal(findArchiveHits(sessions, off).hits.length, 5);
  const both = { prefix: "", regexSource: "run", onlyCompleted: true, excludeRunning: true };
  assert.deepEqual(findArchiveHits(sessions, both).hits.map((s) => s.id), ["ok", "nobody"]);
});

// --- the note and the confirm ---

test("archiveMatchNote names the active rules, the counts, and what was skipped", () => {
  const criteria = { prefix: "cloud", regexSource: "", onlyCompleted: true, excludeRunning: true };
  const note = archiveMatchNote({
    listed: 5, matches: 1, shown: 1, cap: 200, skippedArchived: 2, criteria, boxCriteria: criteria,
  });
  assert.equal(note, '5 sessions listed; 1 match titled with "cloud" and finished runs only (status_bucket completed) and running ones left (worker_status isn\'t running), '
    + 'and Archive archives it, whether the search shows it or not. 1 shown. 2 already archived: skipped.');
});

test("archiveMatchNote: zero matches, the cap, and boxes edited after the dry run", () => {
  const criteria = { prefix: "x", regexSource: "", onlyCompleted: false, excludeRunning: false };
  assert.equal(archiveMatchNote({ listed: 3, matches: 0, shown: 0, cap: 200, skippedArchived: 0, criteria, boxCriteria: criteria }),
    '3 sessions listed; 0 match titled with "x": nothing to archive.');
  const two = [{}, {}];
  const capped = archiveMatchNote({ listed: 9, matches: 2, shown: 2, cap: 1, skippedArchived: 0, criteria, boxCriteria: criteria });
  assert.match(capped, /Archive archives all 2.*\(the first 1 drawn: search to narrow\)/);
  const stale = archiveMatchNote({ listed: 9, matches: 2, shown: 2, cap: 200, skippedArchived: 0, criteria, boxCriteria: { ...criteria, prefix: "y" } });
  assert.match(stale, /The boxes changed since the dry run/);
});

test("criteriaChanged covers every box", () => {
  const base = { prefix: "a", regexSource: "b", onlyCompleted: false, excludeRunning: false };
  assert.equal(criteriaChanged(base, base), false);
  assert.equal(criteriaChanged(base, { ...base, onlyCompleted: true }), true);
  assert.equal(criteriaChanged(base, { ...base, excludeRunning: true }), true);
  assert.equal(criteriaChanged(base, { ...base, regexSource: "c" }), true);
  // truthy/falsy box differences only, not 1 vs true (both read as ticked)
  const ticked = { ...base, onlyCompleted: true };
  assert.equal(criteriaChanged(ticked, { ...ticked, onlyCompleted: 1 }), false);
});

test("archiveGuard: plain digits only, equal to the hit count", () => {
  const hits = [{}, {}];
  assert.doesNotThrow(() => archiveGuard(hits, "2"));
  assert.doesNotThrow(() => archiveGuard(hits, " 2 ")); // trimmed
  assert.throws(() => archiveGuard(hits, "0x2"), /The confirm count reads "0x2" but 2 sessions match now/);
  assert.throws(() => archiveGuard(hits, "3"), /reads "3" but 2 sessions match now/);
  assert.throws(() => archiveGuard([], ""), /reads "nothing" but 0 sessions match now/);
  assert.throws(() => archiveGuard([{}], "2"), /1 session match now/);
});

test("confirmArchiveHits: no dry run, edited boxes, or a changed list each refuse", () => {
  const criteria = { prefix: "a", regexSource: "", onlyCompleted: false, excludeRunning: false };
  const stored = { criteria, ids: ["cse_1", "cse_2"] };
  assert.throws(() => confirmArchiveHits(null, criteria, [], "0"), /Run the dry run first/);
  assert.throws(() => confirmArchiveHits(stored, { ...criteria, prefix: "b" }, [{ id: "cse_1" }, { id: "cse_2" }], "2"), /The boxes changed since the dry run/);
  assert.throws(() => confirmArchiveHits(stored, { ...criteria, onlyCompleted: true }, [{ id: "cse_1" }, { id: "cse_2" }], "2"), /The boxes changed/);
  assert.throws(() => confirmArchiveHits(stored, criteria, [{ id: "cse_1" }, { id: "cse_3" }], "2"), /The matching sessions changed since the dry run \(2 then, 2 now\)/);
  assert.throws(() => confirmArchiveHits(stored, criteria, [{ id: "cse_1" }], "1"), /2 then, 1 now/);
  assert.doesNotThrow(() => confirmArchiveHits(stored, criteria, [{ id: "cse_2" }, { id: "cse_1" }], "2"));
});

// --- the run ---

const listingOf = (entries) => new Map(entries.map((e) => [e.id, e]));
const archiveRoute = (id, answer) => ["POST", `/v1/code/sessions/${id.replace(/^cse_/, "session_")}/archive`, () => answer];

test("archiveAll: the happy run POSTs each hit, proves the first in the list, and reports every one", async () => {
  const { calls, fetch } = apiFetch([
    archiveRoute("cse_a", { status: 200 }),
    archiveRoute("cse_b", { status: 200 }),
  ]);
  const progress = [];
  const done = await archiveAll(
    [session("cse_a", "one"), session("cse_b", "two")],
    { fetch, list: async () => listingOf([{ id: "cse_a", status: "archived" }]), onProgress: (d, t) => progress.push([d, t]) },
  );
  assert.deepEqual({ archived: done.archived, failed: done.failed, uncertain: done.uncertain, stopped: done.stopped }, { archived: 2, failed: [], uncertain: 0, stopped: false });
  assert.equal(done.verifiedAfterError, undefined); // an archiveAll result never carries it (delete's is a live, delete-side field)
  assert.deepEqual(progress, [[1, 2], [2, 2]]); // the bar never jumps 0 → 2
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url, "https://claude.ai/v1/code/sessions/session_a/archive"); // cse_ in, session_ out
  assert.equal(calls[0].method, "POST");
  assert.equal(calls[0].opts.credentials, "include");
  assert.equal(calls[0].opts.headers["anthropic-version"], "2023-06-01");
});

test("archiveAll: nothing to do makes no calls", async () => {
  const { calls, fetch } = apiFetch([]);
  const done = await archiveAll([], { fetch, list: async () => new Map() });
  assert.deepEqual(done, { archived: 0, failed: [], uncertain: 0, stopped: false });
  assert.equal(calls.length, 0);
});

test("archiveAll: a 200 that didn't archive (list still says active) stops the run", async () => {
  const { calls, fetch } = apiFetch([archiveRoute("cse_a", { status: 200 }), archiveRoute("cse_b", { status: 200 })]);
  const done = await archiveAll([session("cse_a", "one"), session("cse_b", "two")],
    { fetch, list: async () => listingOf([{ id: "cse_a", status: "active" }]) });
  assert.equal(done.stopped, true);
  assert.equal(done.archived, 0);
  assert.match(done.error, /answered 200, but the fresh listing still shows it "active", not archived: stopped.*it didn't take, or the list hasn't caught up/);
  assert.equal(calls.length, 1); // b was never sent
});

test("archiveAll: a proof that can't read the list stops the run uncertain", async () => {
  const { calls, fetch } = apiFetch([archiveRoute("cse_a", { status: 200 }), archiveRoute("cse_b", { status: 200 })]);
  const done = await archiveAll([session("cse_a", "one"), session("cse_b", "two")],
    { fetch, list: async () => { throw new Error("relist boom"); } });
  assert.equal(done.stopped, true);
  assert.equal(done.uncertain, 1);
  assert.match(done.error, /the proof the listing failed \(relist boom\)/);
  assert.equal(calls.length, 1); // b was never sent
});

test("archiveAll: a session gone from the list, or without a status, can't be proven", async () => {
  const { calls, fetch } = apiFetch([archiveRoute("cse_a", { status: 200 }), archiveRoute("cse_b", { status: 200 })]);
  const gone = await archiveAll([session("cse_a", "one"), session("cse_b", "two")], { fetch, list: async () => new Map() });
  assert.equal(gone.uncertain, 1);
  assert.match(gone.error, /the proof the session no longer lists/);
  assert.equal(calls.length, 1); // b was never sent
  const statusless = await archiveAll([session("cse_a", "one")],
    { fetch, list: async () => listingOf([{ id: "cse_a" }]) });
  assert.match(statusless.error, /the list carries no status for it/);
});

test("archiveAll: a 5xx that archived anyway is counted and stops the run", async () => {
  const { calls, fetch } = apiFetch([archiveRoute("cse_a", { status: 502, text: "bad gateway" })]);
  const done = await archiveAll([session("cse_a", "one"), session("cse_b", "two")],
    { fetch, list: async () => listingOf([{ id: "cse_a", status: "archived" }]) });
  assert.equal(done.stopped, true);
  assert.equal(done.archived, 1); // and the result no longer carries verifiedAfterError at all (delete keeps its own, live)
  assert.equal(Object.hasOwn(done, "verifiedAfterError"), false); // the field is gone from every archiveAll result, this branch included
  assert.match(done.error, /answered 502 \(bad gateway\), but the fresh listing shows it archived — it took despite the error/);
  assert.equal(calls.length, 1); // the rest was never sent
});

test("archiveAll: the first-item proof runs through the list argument passed in", async () => {
  const { fetch } = apiFetch([archiveRoute("cse_a", { status: 502, text: "bad gateway" })]);
  let listed = 0;
  const done = await archiveAll([session("cse_a", "one")],
    { fetch, list: async () => { listed++; return listingOf([{ id: "cse_a", status: "archived" }]); } });
  assert.equal(done.archived, 1);
  assert.equal(listed, 1); // the proof called the caller's list exactly once
});

test("archiveAll: a 5xx that didn't archive is a confirmed stop, nothing archived", async () => {
  const { calls, fetch } = apiFetch([archiveRoute("cse_a", { status: 502, text: "bad gateway" }), archiveRoute("cse_b", { status: 200 })]);
  const done = await archiveAll([session("cse_a", "one"), session("cse_b", "two")],
    { fetch, list: async () => listingOf([{ id: "cse_a", status: "paused" }]) });
  assert.equal(done.stopped, true);
  assert.equal(done.archived, 0);
  assert.equal(done.uncertain, 0);
  assert.match(done.error, /answered 502 \(bad gateway\), but the fresh listing still shows it "paused", not archived/);
  assert.equal(calls.length, 1); // b was never sent
});

test("archiveAll: a first-item 408 or 504 whose proof still shows the old status stops uncertain", async () => {
  for (const [status, text] of [[504, "gateway timeout"], [408, "request timeout"]]) {
    const { calls, fetch } = apiFetch([archiveRoute("cse_a", { status, text }), archiveRoute("cse_b", { status: 200 })]);
    const done = await archiveAll([session("cse_a", "one"), session("cse_b", "two")],
      { fetch, list: async () => listingOf([{ id: "cse_a", status: "paused" }]) });
    assert.equal(done.stopped, true);
    assert.equal(done.archived, 0);
    assert.equal(done.uncertain, 1);
    assert.equal(done.error, `First archive answered ${status} (${text}), and the fresh listing still shows it "paused", not archived — a late commit is still possible: stopped, nothing else sent; check the session list before running again.`);
    assert.equal(calls.length, 1); // b was never sent
  }
});

test("archiveAll: a first 4xx stops before any listing", async () => {
  const { calls, fetch } = apiFetch([archiveRoute("cse_a", { status: 409, text: "nope" }), archiveRoute("cse_b", { status: 200 })]);
  let listed = 0;
  const done = await archiveAll([session("cse_a", "one"), session("cse_b", "two")],
    { fetch, list: async () => { listed++; return new Map(); } });
  assert.equal(done.stopped, true);
  assert.equal(done.archived, 0);
  assert.equal(done.uncertain, 0);
  assert.match(done.error, /First archive answered with an error \(archive 409: nope\)/);
  assert.equal(listed, 0); // a refused 4xx proves itself; no listing was spent on it
  assert.equal(calls.length, 1); // b was never sent
});

test("archiveAll: no answer from the first POST stops the run uncertain", async () => {
  const fetch = async () => { throw new Error("socket gone"); };
  const done = await archiveAll([session("cse_a", "one")], { fetch, list: async () => new Map() });
  assert.equal(done.stopped, true);
  assert.equal(done.uncertain, 1);
  assert.match(done.error, /First archive got no answer \(socket gone\) — it may have been archived/);
});

test("archiveAll: a not-sent first POST sends nothing and is not counted uncertain", async () => {
  const fetch = async () => ({ ok: false, status: 0, refused: true, originRefused: true, text: async () => "not sent: the tab is on example.com" });
  const done = await archiveAll([session("cse_a", "one")], { fetch, list: async () => new Map() });
  assert.equal(done.stopped, true);
  assert.equal(done.uncertain, 0);
  assert.match(done.error, /First archive wasn't sent \(the tab is on example\.com\): stopped, nothing archived\./);
});

test("archiveAll: a later 4xx is recorded and the run goes on", async () => {
  const { calls, fetch } = apiFetch([
    archiveRoute("cse_a", { status: 200 }),
    archiveRoute("cse_b", { status: 409, text: "state conflict" }),
    archiveRoute("cse_c", { status: 200 }),
  ]);
  const done = await archiveAll(
    [session("cse_a", "one"), session("cse_b", "two"), session("cse_c", "three")],
    { fetch, list: async () => listingOf([{ id: "cse_a", status: "archived" }]) },
  );
  assert.equal(done.stopped, false);
  assert.equal(done.archived, 2);
  assert.deepEqual(done.failed, ["two: archive 409: state conflict"]);
  assert.equal(done.uncertain, 0);
  assert.equal(calls.length, 3);
});

test("archiveAll: a later 5xx is uncertain, and says it may have been archived", async () => {
  const { fetch } = apiFetch([
    archiveRoute("cse_a", { status: 200 }),
    archiveRoute("cse_b", { status: 504, text: "gateway timeout" }),
  ]);
  const done = await archiveAll([session("cse_a", "one"), session("cse_b", "two")],
    { fetch, list: async () => listingOf([{ id: "cse_a", status: "archived" }]) });
  assert.equal(done.stopped, false);
  assert.equal(done.uncertain, 1);
  assert.match(done.failed[0], /archive 504: gateway timeout — it may have been archived; check the session list/);
});

test("archiveAll: the tab leaving claude.ai stops the run at once", async () => {
  const refused = async () => ({ ok: false, status: 0, refused: true, originRefused: true, text: async () => "not sent: the tab is on example.com" });
  const probed = [];
  const { calls, fetch } = apiFetch([archiveRoute("cse_a", { status: 200 })]);
  const done = await archiveAll(
    [session("cse_a", "one"), session("cse_b", "two"), session("cse_c", "three")],
    { fetch: async (url, opts) => (new URL(url).pathname.endsWith("/session_a/archive") ? fetch(url, opts) : (probed.push(url), refused())), list: async () => listingOf([{ id: "cse_a", status: "archived" }]) },
  );
  assert.equal(done.stopped, true);
  assert.equal(done.archived, 1);
  assert.match(done.error, /Stopped after 1 archived: the tab left claude\.ai on "two"/);
  assert.match(done.error, / 1 later session was not sent\./);
  assert.equal(calls.length, 1); // a was routed; b's refusal came from the wrapper
  assert.equal(probed.length, 1); // only b was probed before the stop — c was never touched
});

// --- the done line ---

test("archiveDoneLine: clean, single, and mixed-failure variants", () => {
  assert.equal(archiveDoneLine({ archived: 2, failed: [], uncertain: 0 }).text,
    "Done: 2 archived (the first proven in a fresh listing; the rest on the server's OK).");
  assert.equal(archiveDoneLine({ archived: 2, failed: [], uncertain: 0 }).cls, "ok");
  // a single archived session has no "rest": the clause is dropped, not lied about
  assert.equal(archiveDoneLine({ archived: 1, failed: [], uncertain: 0 }).text,
    "Done: 1 archived (the first proven in a fresh listing).");
  const mixed = archiveDoneLine({ archived: 3, failed: ["x: archive 409: no", "y: no answer"], uncertain: 1 });
  assert.equal(mixed.text,
    "Done: 3 archived (the first proven in a fresh listing; the rest on the server's OK), 1 failed, 1 may have been archived (no answer, timed out, or unverified error — check the session list).");
  assert.equal(mixed.cls, "warn");
});
