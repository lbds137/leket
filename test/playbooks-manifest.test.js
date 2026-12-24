// src/modules/playbooks/manifest.js: per-book records and the manifest file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { isDone, isExpiredAcsm, ACSM_FALLBACK_TTL_MS, makeEntry, record, counts, buildManifest } from "../src/modules/playbooks/manifest.js";

test("downloaded is final; failed is retried; expired ACSMs only re-run when opted in", () => {
  const base = { id: "v1", title: "T", author: "A", kind: "purchase" };
  const acsm = makeEntry({ ...base, status: "downloaded", format: "acsm-epub", at: "2026-12-14T01:00:00.000Z", expiresAt: "2026-12-14T02:00:00.000Z" });
  const before = Date.parse("2026-12-14T01:59:59.000Z");
  const atExp = Date.parse("2026-12-14T02:00:00.000Z");
  assert.equal(isDone(acsm), true);
  assert.equal(isDone(acsm, { redownloadExpired: false, nowMs: atExp }), true);
  assert.equal(isDone(acsm, { redownloadExpired: true, nowMs: before }), true);
  assert.equal(isDone(acsm, { redownloadExpired: true, nowMs: atExp }), false);
  assert.equal(isExpiredAcsm(acsm, before), false);
  assert.equal(isExpiredAcsm(acsm, atExp), true);

  // explicit expiresAt overrides at + 15m even when at is > 15m old
  const longToken = makeEntry({ ...base, status: "downloaded", format: "acsm-pdf", at: "2026-12-13T00:00:00.000Z", expiresAt: "2026-12-15T00:00:00.000Z" });
  assert.equal(isExpiredAcsm(longToken, atExp), false);

  // older acsm-* entries lacking expiresAt fall back to at + 15m
  assert.equal(ACSM_FALLBACK_TTL_MS, 15 * 60 * 1000);
  const legacy = makeEntry({ ...base, status: "downloaded", format: "acsm-epub", at: "2026-12-14T01:00:00.000Z" });
  assert.equal(isExpiredAcsm(legacy, Date.parse("2026-12-14T01:00:00.000Z") + ACSM_FALLBACK_TTL_MS - 1), false);
  assert.equal(isExpiredAcsm(legacy, Date.parse("2026-12-14T01:00:00.000Z") + ACSM_FALLBACK_TTL_MS), true);

  // acsm-* entry lacking both expiresAt and at counts expired against a real clock, never against NaN
  const timeless = makeEntry({ ...base, status: "downloaded", format: "acsm-epub" });
  assert.equal(isExpiredAcsm(timeless, atExp), true);
  assert.equal(isExpiredAcsm(timeless, NaN), false);

  // plain EPUBs and uploads never expire
  const plain = makeEntry({ ...base, kind: "plain", source: "purchase", status: "downloaded", format: "epub", at: "2020-01-01T00:00:00.000Z" });
  const upload = makeEntry({ ...base, kind: "upload", status: "downloaded", format: "pdf", at: "2020-01-01T00:00:00.000Z" });
  assert.equal(isExpiredAcsm(plain, atExp), false);
  assert.equal(isExpiredAcsm(upload, atExp), false);
  assert.equal(isDone(plain, { redownloadExpired: true, nowMs: atExp }), true);
  assert.equal(isDone(upload, { redownloadExpired: true, nowMs: atExp }), true);

  assert.equal(isDone(makeEntry({ ...base, status: "failed", error: "x" })), false);
  assert.equal(isDone(makeEntry({ ...base, status: "no-export", error: "x" })), false, "Play Books may offer Export later");
  assert.equal(isDone(undefined), false);
});

test("makeEntry normalizes whitespace and refuses ids, kinds, sources, statuses and formats it doesn't know", () => {
  const e = makeEntry({ id: "v1", title: "  A \n title ", author: "B\tC", kind: "upload", status: "downloaded", format: "pdf" });
  assert.deepEqual(e, { id: "v1", title: "A title", author: "B C", kind: "upload", format: "pdf", status: "downloaded" });
  const p = makeEntry({ id: "v2", title: "Plain", author: "", kind: "plain", source: "family", status: "downloaded", format: "epub" });
  assert.deepEqual(p, { id: "v2", title: "Plain", author: "", kind: "plain", source: "family", format: "epub", status: "downloaded" });
  const exp = makeEntry({ id: "v3", title: "T", author: "", kind: "purchase", status: "downloaded", format: "acsm-epub", expiresAt: "2026-12-14T04:00:00.000Z" });
  assert.equal(exp.expiresAt, "2026-12-14T04:00:00.000Z");
  assert.throws(() => makeEntry({ title: "x", kind: "upload", status: "failed" }), /volume id/);
  assert.throws(() => makeEntry({ id: "v", kind: "rental", status: "failed" }), /unknown kind/);
  assert.throws(() => makeEntry({ id: "v", kind: "plain", source: "plain", status: "downloaded" }), /unknown source/);
  assert.throws(() => makeEntry({ id: "v", kind: "upload", status: "done" }), /unknown status/);
  assert.throws(() => makeEntry({ id: "v", kind: "upload", status: "downloaded", format: "mobi" }), /unknown format/);
  assert.throws(() => makeEntry({ id: "v", kind: "purchase", status: "downloaded", format: "acsm-epub", expiresAt: "not-a-date" }), /invalid expiresAt/);
});

test("a later record for the same id replaces the earlier one, and counts follow", () => {
  let s = {};
  s = record(s, makeEntry({ id: "v1", title: "T", author: "", kind: "purchase", status: "failed", error: "timeout" }));
  s = record(s, makeEntry({ id: "v2", title: "U", author: "", kind: "family", status: "downloaded", format: "acsm-pdf" }));
  s = record(s, makeEntry({ id: "v1", title: "T", author: "", kind: "purchase", status: "downloaded", format: "acsm-epub" }));
  s = record(s, makeEntry({ id: "v3", title: "P", author: "", kind: "plain", status: "downloaded", format: "epub" }));
  const c = counts(s);
  assert.equal(c.total, 3);
  assert.deepEqual(c.status, { downloaded: 3, failed: 0, "no-export": 0, captcha: 0, audiobook: 0 });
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
  assert.equal("version" in m, false);
  assert.equal("last_run_settings" in m, false);
  assert.deepEqual(m.books.map((b) => b.id), ["c", "d", "p", "b", "a"]);
  assert.equal(JSON.stringify(buildManifest(s, { exportedAt: "x" })), JSON.stringify(buildManifest({ ...s }, { exportedAt: "x" })));

  const withMeta = buildManifest(s, {
    exportedAt: "2026-01-01T00:00:00Z",
    version: "0.21.6",
    lastRunSettings: { kinds: ["purchase"], limit: null, redownload_expired: true, acsm_pause_ms: 12000, pause_fallbacks: 0 },
  });
  assert.equal(withMeta.version, "0.21.6");
  assert.deepEqual(withMeta.last_run_settings, { kinds: ["purchase"], limit: null, redownload_expired: true, acsm_pause_ms: 12000, pause_fallbacks: 0 });
});
