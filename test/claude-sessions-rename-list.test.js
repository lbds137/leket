// The Rename section's list (TASK-76): rows from the listing, the search, the edits
// turned into the paste box's [id, title] pairs, and the prune after a run re-lists.
import { test } from "node:test";
import assert from "node:assert/strict";

const { listRows, filterRows, editedPairs, pruneEdits, listNote } = await import("../src/modules/claude-sessions/rename-list.js");
const { parseRenames } = await import("../src/modules/claude-sessions/rename.js");

const listing = (...sessions) => new Map(sessions.map((s) => [s.id, s]));
const s = (id, title, last = "2026-01-01T00:00:00Z") => ({ id, title, last_event_at: last });

test("listRows: newest activity first; a non-string title becomes null (shown, not editable)", () => {
  const rows = listRows(listing(
    s("cse_old", "old", "2026-01-01T00:00:00Z"),
    s("cse_new", "new", "2026-03-01T00:00:00Z"),
    s("cse_none", undefined, "2026-02-01T00:00:00Z"),
    s("cse_num", 7, "2025-01-01T00:00:00Z"),
  ));
  assert.deepEqual(rows.map((r) => r.id), ["cse_new", "cse_none", "cse_old", "cse_num"]);
  assert.equal(rows.find((r) => r.id === "cse_none").title, null);
  assert.equal(rows.find((r) => r.id === "cse_num").title, null);
});

test("filterRows: every word must match the title or the id, any case; empty shows all", () => {
  const rows = listRows(listing(s("cse_a1", "Leket outbox sync"), s("cse_b2", "Tzurot memory"), s("cse_c3", null)));
  assert.equal(filterRows(rows, "").length, 3);
  assert.equal(filterRows(rows, "   ").length, 3);
  assert.deepEqual(filterRows(rows, "OUTBOX leket").map((r) => r.id), ["cse_a1"]);
  assert.deepEqual(filterRows(rows, "outbox tzurot").map((r) => r.id), [], "both words must match the same row");
  assert.deepEqual(filterRows(rows, "c3").map((r) => r.id), ["cse_c3"], "the id matches too, untitled included");
});

test("editedPairs: trimmed, back-to-original is no edit, hidden rows still count, untitled skipped", () => {
  const rows = listRows(listing(s("cse_a", "one"), s("cse_b", "two"), s("cse_c", "three"), s("cse_d", null)));
  const edits = new Map([["cse_a", "  uno  "], ["cse_b", "two "], ["cse_d", "named"], ["cse_gone", "x"]]);
  // the search plays no part: the pairs come from every row, shown or not
  assert.deepEqual(editedPairs(rows, edits), [["cse_a", "uno"]]);
});

test("a title with its own spaces, typed back exactly, is no edit — nor is it trimmed and sent", () => {
  const rows = listRows(listing(s("cse_p", " Project ")));
  assert.deepEqual(editedPairs(rows, new Map([["cse_p", " Project "]])), []);
  assert.deepEqual(editedPairs(rows, new Map([["cse_p", "Project"]])), [["cse_p", "Project"]], "a real change still goes");
  const edits = new Map([["cse_p", " Project "]]);
  assert.equal(pruneEdits(edits, rows).size, 0);
});

test("editedPairs: a blank edit is refused, naming the session, not dropped", () => {
  const rows = listRows(listing(s("cse_a", "one"), s("cse_b", "two")));
  assert.throws(() => editedPairs(rows, new Map([["cse_a", "fine"], ["cse_b", "   "]])),
    (e) => /"two" is blank/.test(e.message));
});

test("editedPairs' output passes parseRenames as a paste would — and a bad id is refused there", () => {
  const rows = listRows(listing(s("cse_a", "one")));
  assert.deepEqual(parseRenames(JSON.stringify(editedPairs(rows, new Map([["cse_a", "uno"]])))), [["cse_a", "uno"]]);
  const evil = listRows(listing(s("../x", "one")));
  assert.throws(() => parseRenames(JSON.stringify(editedPairs(evil, new Map([["../x", "uno"]])))), /doesn't look like a session id/);
});

test("pruneEdits: done and gone edits drop; a failed one stays for the retry", () => {
  const edits = new Map([["cse_done", "new"], ["cse_failed", "wanted"], ["cse_gone", "x"], ["cse_untitled", "y"]]);
  const rows = listRows(listing(s("cse_done", "new"), s("cse_failed", "still old"), s("cse_untitled", null)));
  pruneEdits(edits, rows);
  assert.deepEqual([...edits.keys()], ["cse_failed"]);
});

test("listRows orders by time, not text: an offset time sorts where it falls; a missing time sorts last", () => {
  // as text, the +05:00 time (03:00 local) sorts after the Z time (00:00) on the same
  // day, but it is 22:00 UTC the day before, so it is the older of the two
  const rows = listRows(listing(
    s("cse_offset", "a", "2026-03-01T03:00:00+05:00"),
    s("cse_utc", "b", "2026-03-01T00:00:00Z"),
    s("cse_none", "c", undefined),
    s("cse_junk", "d", "not a time"),
    s("cse_num", "e", 1772323200000),
  ));
  assert.deepEqual(rows.map((r) => r.id).slice(0, 2), ["cse_utc", "cse_offset"]);
  assert.deepEqual(rows.map((r) => r.id).slice(2).sort(), ["cse_junk", "cse_none", "cse_num"]);
});

test("listNote: counts in words, one and many; the cap is named; hidden edits are counted", () => {
  const one = listRows(listing(s("cse_a", "alpha")));
  assert.equal(listNote(one, new Map(), "", 200), "1 session listed, 1 shown; 0 edited.");
  const rows = listRows(listing(s("cse_a", "alpha"), s("cse_b", "beta"), s("cse_c", "gamma")));
  assert.equal(listNote(rows, new Map([["cse_a", "x"]]), "beta", 200),
    "3 sessions listed, 1 shown; 1 edited. 1 edited one isn't shown, and will be sent too.");
  assert.equal(listNote(rows, new Map([["cse_a", "x"], ["cse_c", "y"]]), "beta", 200),
    "3 sessions listed, 1 shown; 2 edited. 2 edited ones aren't shown, and will be sent too.");
  // past the cap: the undrawn rows' edits count as hidden even though the search shows them
  assert.equal(listNote(rows, new Map([["cse_c", "y"]]), "", 2),
    "3 sessions listed, 3 shown (the first 2 drawn: search to narrow); 1 edited. 1 edited one isn't shown, and will be sent too.");
});

test("listNote: a failed refresh appends the stale line, after the counts", () => {
  const rows = listRows(listing(s("cse_a", "alpha")));
  const note = listNote(rows, new Map(), "", 200, { stale: true });
  assert.match(note, /^1 session listed, 1 shown; 0 edited\. The list couldn't refresh after the run, so its titles are from before it: click Load sessions to edit again\.$/);
});
