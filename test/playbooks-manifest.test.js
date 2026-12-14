// src/modules/playbooks/manifest.js: per-book records and the manifest file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { isDone, makeEntry, record, counts, buildManifest } from "../src/modules/playbooks/manifest.js";

test("downloaded is final; failed is retried", () => {
  const base = { id: "v1", title: "T", author: "A", kind: "purchase" };
  assert.equal(isDone(makeEntry({ ...base, status: "downloaded", format: "acsm-epub" })), true);
  assert.equal(isDone(makeEntry({ ...base, status: "failed", error: "x" })), false);
  assert.equal(isDone(undefined), false);
});

test("makeEntry normalizes whitespace and refuses ids, kinds, sources, statuses and formats it doesn't know", () => {
  const e = makeEntry({ id: "v1", title: "  A \n title ", author: "B\tC", kind: "upload", status: "downloaded", format: "pdf" });
  assert.deepEqual(e, { id: "v1", title: "A title", author: "B C", kind: "upload", format: "pdf", status: "downloaded" });
  const p = makeEntry({ id: "v2", title: "Plain", author: "", kind: "plain", source: "family", status: "downloaded", format: "epub" });
  assert.deepEqual(p, { id: "v2", title: "Plain", author: "", kind: "plain", source: "family", format: "epub", status: "downloaded" });
  assert.throws(() => makeEntry({ title: "x", kind: "upload", status: "failed" }), /volume id/);
  assert.throws(() => makeEntry({ id: "v", kind: "rental", status: "failed" }), /unknown kind/);
  assert.throws(() => makeEntry({ id: "v", kind: "plain", source: "plain", status: "downloaded" }), /unknown source/);
  assert.throws(() => makeEntry({ id: "v", kind: "upload", status: "done" }), /unknown status/);
  assert.throws(() => makeEntry({ id: "v", kind: "upload", status: "downloaded", format: "mobi" }), /unknown format/);
});

test("a later record for the same id replaces the earlier one, and counts follow", () => {
  let s = {};
  s = record(s, makeEntry({ id: "v1", title: "T", author: "", kind: "purchase", status: "failed", error: "timeout" }));
  s = record(s, makeEntry({ id: "v2", title: "U", author: "", kind: "family", status: "downloaded", format: "acsm-pdf" }));
  s = record(s, makeEntry({ id: "v1", title: "T", author: "", kind: "purchase", status: "downloaded", format: "acsm-epub" }));
  s = record(s, makeEntry({ id: "v3", title: "P", author: "", kind: "plain", status: "downloaded", format: "epub" }));
  const c = counts(s);
  assert.equal(c.total, 3);
  assert.deepEqual(c.status, { downloaded: 3, failed: 0 });
  assert.deepEqual(c.kind, { purchase: 1, plain: 1, upload: 0, family: 1 });
  assert.equal(s.v1.error, undefined);
});

test("buildManifest orders books by kind, title, id and is stable across saves", () => {
  let s = {};
  for (const e of [
    { id: "b", title: "Zed", kind: "upload", status: "downloaded", format: "pdf" },
    { id: "a", title: "Alpha", kind: "family", status: "failed", error: "y" },
    { id: "p", title: "Plain", kind: "plain", status: "downloaded", format: "epub" },
    { id: "d", title: "Mid", kind: "purchase", status: "downloaded", format: "acsm-pdf" },
    { id: "c", title: "Mid", kind: "purchase", status: "failed", error: "x" },
  ]) s = record(s, makeEntry({ author: "", ...e }));
  const m = buildManifest(s, { exportedAt: "2026-01-01T00:00:00Z" });
  assert.equal(m.source, "leket-extension");
  assert.equal(m.exported_at, "2026-01-01T00:00:00Z");
  assert.deepEqual(m.books.map((b) => b.id), ["c", "d", "p", "b", "a"]);
  assert.equal(JSON.stringify(buildManifest(s, { exportedAt: "x" })), JSON.stringify(buildManifest({ ...s }, { exportedAt: "x" })));
});
