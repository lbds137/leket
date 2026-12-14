// src/modules/playbooks/manifest.js: format choice, per-book records, the manifest file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { pickFormat, isDone, makeEntry, record, counts, buildManifest } from "../src/modules/playbooks/manifest.js";

test("pickFormat prefers ACSM for EPUB, then ACSM for PDF, then EPUB, then PDF", () => {
  assert.equal(pickFormat(["acsm-pdf", "acsm-epub"]), "acsm-epub");
  assert.equal(pickFormat(["acsm-pdf"]), "acsm-pdf");
  assert.equal(pickFormat(["pdf", "epub"]), "epub");
  assert.equal(pickFormat(["pdf"]), "pdf");
});

test("pickFormat is null when nothing Leket knows was offered", () => {
  assert.equal(pickFormat([]), null);
  assert.equal(pickFormat(["mobi"]), null);
  assert.equal(pickFormat(undefined), null);
});

test("downloaded and no-export are final; failed is retried", () => {
  const base = { id: "v1", title: "T", author: "A", kind: "purchase" };
  assert.equal(isDone(makeEntry({ ...base, status: "downloaded", format: "acsm-epub" })), true);
  assert.equal(isDone(makeEntry({ ...base, status: "no-export" })), true);
  assert.equal(isDone(makeEntry({ ...base, status: "failed", error: "x" })), false);
  assert.equal(isDone(undefined), false);
});

test("makeEntry normalizes whitespace and refuses ids, kinds, statuses and formats it doesn't know", () => {
  const e = makeEntry({ id: "v1", title: "  A \n title ", author: "B\tC", kind: "upload", status: "downloaded", format: "pdf" });
  assert.deepEqual(e, { id: "v1", title: "A title", author: "B C", kind: "upload", format: "pdf", status: "downloaded" });
  assert.throws(() => makeEntry({ title: "x", kind: "upload", status: "failed" }), /volume id/);
  assert.throws(() => makeEntry({ id: "v", kind: "rental", status: "failed" }), /unknown kind/);
  assert.throws(() => makeEntry({ id: "v", kind: "upload", status: "done" }), /unknown status/);
  assert.throws(() => makeEntry({ id: "v", kind: "upload", status: "downloaded", format: "mobi" }), /unknown format/);
});

test("a later record for the same id replaces the earlier one, and counts follow", () => {
  let s = {};
  s = record(s, makeEntry({ id: "v1", title: "T", author: "", kind: "purchase", status: "failed", error: "timeout" }));
  s = record(s, makeEntry({ id: "v2", title: "U", author: "", kind: "family", status: "no-export" }));
  s = record(s, makeEntry({ id: "v1", title: "T", author: "", kind: "purchase", status: "downloaded", format: "acsm-epub" }));
  const c = counts(s);
  assert.equal(c.total, 2);
  assert.deepEqual(c.status, { downloaded: 1, failed: 0, "no-export": 1 });
  assert.deepEqual(c.kind, { purchase: 1, upload: 0, family: 1 });
  assert.equal(s.v1.error, undefined);
});

test("buildManifest orders books by kind, title, id and is stable across saves", () => {
  let s = {};
  for (const e of [
    { id: "b", title: "Zed", kind: "upload", status: "downloaded", format: "pdf" },
    { id: "a", title: "Alpha", kind: "family", status: "no-export" },
    { id: "d", title: "Mid", kind: "purchase", status: "downloaded", format: "acsm-pdf" },
    { id: "c", title: "Mid", kind: "purchase", status: "failed", error: "x" },
  ]) s = record(s, makeEntry({ author: "", ...e }));
  const m = buildManifest(s, { exportedAt: "2026-01-01T00:00:00Z" });
  assert.equal(m.source, "leket-extension");
  assert.equal(m.exported_at, "2026-01-01T00:00:00Z");
  assert.deepEqual(m.books.map((b) => b.id), ["c", "d", "b", "a"]);
  assert.equal(JSON.stringify(buildManifest(s, { exportedAt: "x" })), JSON.stringify(buildManifest({ ...s }, { exportedAt: "x" })));
});
