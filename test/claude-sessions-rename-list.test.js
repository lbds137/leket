// The Rename section's list (TASK-76): rows from the listing, the search, the edits
// turned into the paste box's [id, title] pairs, and the prune after a run re-lists.
import { test } from "node:test";
import assert from "node:assert/strict";

const { listRows, filterRows, editedPairs, pruneEdits } = await import("../src/modules/claude-sessions/rename-list.js");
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
