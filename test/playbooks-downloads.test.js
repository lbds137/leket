// src/modules/playbooks/downloads.js: ACSM response mapping, ACSM download timeout/refusal
// handling, and armUploadWatch against a stand-in chrome.downloads.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseAcsmExpiration, classifyAcsmResponse, downloadAcsm, armUploadWatch } from "../src/modules/playbooks/downloads.js";

function fakeDownloads({ onDownload, items = {} } = {}) {
  const naming = new Set();
  const changed = new Set();
  const calls = { download: [], cancel: [], erase: [], removeFile: [] };
  const store = { ...items };
  return {
    calls,
    store,
    listeners: { naming, changed },
    api: {
      onDeterminingFilename: {
        addListener: (fn) => naming.add(fn),
        removeListener: (fn) => naming.delete(fn),
      },
      onChanged: {
        addListener: (fn) => changed.add(fn),
        removeListener: (fn) => changed.delete(fn),
      },
      download: (req) => {
        calls.download.push(req);
        return onDownload(req, store);
      },
      search: async ({ id }) => (store[id] ? [store[id]] : []),
      cancel: async (id) => {
        calls.cancel.push(id);
        // Chrome refuses to cancel anything not in progress (a completed download
        // included), and leaves an in-progress entry interrupted
        const it = store[id];
        if (!it || it.state !== "in_progress") throw new Error("not in progress");
        store[id] = { ...it, state: "interrupted" };
      },
      removeFile: async (id) => {
        calls.removeFile.push(id);
        // Chrome only removes the file of a completed download
        const it = store[id];
        if (!it || it.state !== "complete") throw new Error("no file to remove");
        delete store[id];
      },
      erase: async (q) => { calls.erase.push(q); },
    },
    emitNaming(item) {
      let suggested;
      for (const fn of [...naming]) fn(item, (s) => { suggested = s; });
      return suggested;
    },
    emitChanged(delta) {
      for (const fn of [...changed]) fn(delta);
    },
  };
}

function fakeResponse({ status = 200, ok = status >= 200 && status < 300, contentType = "", url = "", body = "xml" } = {}) {
  let canceled = false;
  return {
    status,
    ok,
    url,
    headers: { get: (k) => (k.toLowerCase() === "content-type" ? contentType : null) },
    body: { cancel: async () => { canceled = true; } },
    blob: async () => new Blob([body], { type: contentType }),
    wasCanceled: () => canceled,
  };
}

test("parseAcsmExpiration extracts and normalizes <expiration> from ACSM XML", () => {
  assert.equal(
    parseAcsmExpiration('<?xml version="1.0"?><fulfillmentToken xmlns="http://ns.adobe.com/adept"><expiration>2026-12-14T03:45:12-00:00</expiration></fulfillmentToken>'),
    "2026-12-14T03:45:12.000Z",
  );
  assert.equal(
    parseAcsmExpiration('<fulfillmentToken><!-- <expiration>2000-01-01T00:00:00Z</expiration> --><adept:expiration> 2026-12-14T05:45:12+02:00 </adept:expiration></fulfillmentToken>'),
    "2026-12-14T03:45:12.000Z",
  );
  assert.equal(
    parseAcsmExpiration("<fulfillmentToken><expiration>2026-12-14T05:45:12+0200</expiration></fulfillmentToken>"),
    "2026-12-14T03:45:12.000Z",
  );
  assert.equal(parseAcsmExpiration("<fulfillmentToken><resourceItemInfo/></fulfillmentToken>"), null);
  assert.equal(parseAcsmExpiration("<fulfillmentToken><expiration>2026-12-14T03:45:12</expiration></fulfillmentToken>"), null);
  assert.equal(parseAcsmExpiration("<fulfillmentToken><expiration>not-a-date</expiration></fulfillmentToken>"), null);
  assert.equal(parseAcsmExpiration(""), null);
  assert.equal(parseAcsmExpiration(null), null);
});

test("classifyAcsmResponse separates on-host no-ACSM, off-host non-ACSM, HTTP errors and valid ACSM", () => {
  const on404 = classifyAcsmResponse({
    status: 404, ok: false, mime: "text/html; charset=utf-8", finalUrl: "https://books.google.com/books/download/x.acsm",
  });
  assert.equal(on404.ok, false);
  assert.equal(on404.noAcsm, true);
  assert.equal(on404.noWord, undefined);
  assert.equal(on404.item.status, 404);
  assert.equal(on404.item.mime, "text/html");

  const off404 = classifyAcsmResponse({
    status: 404, ok: false, mime: "text/html", finalUrl: "https://accounts.google.com/missing",
  });
  assert.equal(off404.ok, false);
  assert.equal(off404.noAcsm, false);
  assert.equal(off404.noWord, undefined);
  assert.equal(off404.item.status, 404);

  const err500 = classifyAcsmResponse({
    status: 500, ok: false, mime: "text/plain", finalUrl: "https://books.google.com/books/download/x.acsm",
  });
  assert.equal(err500.ok, false);
  assert.equal(err500.noAcsm, undefined);
  assert.equal(err500.noWord, undefined);
  assert.equal(err500.item.status, 500);

  const onHtml = classifyAcsmResponse({
    status: 200, ok: true, mime: "text/html", size: 2400, finalUrl: "https://books.google.com/books/download/x.acsm",
  });
  assert.equal(onHtml.ok, false);
  assert.equal(onHtml.noAcsm, true);
  assert.equal(onHtml.notAcsm, true);
  assert.equal(onHtml.noWord, undefined);

  const offHtml = classifyAcsmResponse({
    status: 200, ok: true, mime: "text/html", size: 5000, finalUrl: "https://accounts.google.com/ServiceLogin",
  });
  assert.equal(offHtml.ok, false);
  assert.equal(offHtml.noAcsm, false);
  assert.equal(offHtml.notAcsm, true);
  assert.equal(offHtml.noWord, undefined);

  const valid = classifyAcsmResponse({
    status: 200, ok: true, mime: "application/vnd.adobe.adept+xml", size: 900, finalUrl: "https://books.google.com/books/download/x.acsm",
  });
  assert.equal(valid.ok, true);
  assert.equal(valid.noWord, undefined);
  assert.equal(valid.item.mime, "application/vnd.adobe.adept+xml");
  assert.equal(valid.item.fileSize, 900);
});

test("downloadAcsm saves a valid ACSM with credentialed fetch and revokes its blob URL", async () => {
  const d = fakeDownloads({
    onDownload: async (_req, store) => {
      store[7] = { id: 7, state: "complete" };
      return 7;
    },
  });
  const fetchCalls = [];
  const revoked = [];
  const r = await downloadAcsm(
    { url: "https://books.google.com/books/download/a-epub.acsm?id=v1", filename: "Play Books/A (v1).acsm" },
    {
      downloads: d.api,
      fetchImpl: async (url, init) => {
        fetchCalls.push({ url, credentials: init.credentials });
        return fakeResponse({
          status: 200,
          contentType: "application/vnd.adobe.adept+xml",
          url,
          body: "<fulfillmentToken><expiration>2026-12-14T04:00:00-00:00</expiration></fulfillmentToken>",
        });
      },
      createObjectURL: () => "blob:test-acsm",
      revokeObjectURL: (u) => revoked.push(u),
    },
  );
  assert.equal(r.ok, true);
  assert.equal(r.noWord, false);
  assert.equal(r.expiresAt, "2026-12-14T04:00:00.000Z");
  assert.equal(fetchCalls[0].credentials, "include");
  assert.deepEqual(d.calls.download, [{ url: "blob:test-acsm", filename: "Play Books/A (v1).acsm", conflictAction: "overwrite" }]);
  assert.deepEqual(revoked, ["blob:test-acsm"]);
});

test("downloadAcsm saves a 200 EPUB body as the book itself instead of dropping it (TASK-102)", async () => {
  const d = fakeDownloads({
    onDownload: async (_req, store) => {
      store[9] = { id: 9, state: "complete" };
      return 9;
    },
  });
  const r = await downloadAcsm(
    { url: "https://books.google.com/books/download/n-epub.acsm?id=v9", filename: "Play Books/N (v9).acsm", title: "Nimona", id: "v9" },
    {
      downloads: d.api,
      fetchImpl: async (url) => fakeResponse({ status: 200, contentType: "application/epub+zip", url, body: "PK epub" }),
      createObjectURL: () => "blob:plain",
      revokeObjectURL: () => {},
    },
  );
  assert.deepEqual(r, { plain: true, format: "epub" });
  assert.deepEqual(d.calls.download, [{ url: "blob:plain", filename: "Play Books/Nimona (v9).epub", conflictAction: "overwrite" }]);
});

test("downloadAcsm saves a 200 PDF body as the book itself under its pdf name", async () => {
  const d = fakeDownloads({
    onDownload: async (_req, store) => {
      store[10] = { id: 10, state: "complete" };
      return 10;
    },
  });
  const r = await downloadAcsm(
    { url: "https://books.google.com/books/download/n-pdf.acsm?id=v9", filename: "Play Books/N (v9).acsm", title: "Nimona", id: "v9" },
    {
      downloads: d.api,
      fetchImpl: async (url) => fakeResponse({ status: 200, contentType: "application/pdf", url, body: "%PDF-1.4" }),
      createObjectURL: () => "blob:plain-pdf",
      revokeObjectURL: () => {},
    },
  );
  assert.deepEqual(r, { plain: true, format: "pdf" });
  assert.deepEqual(d.calls.download, [{ url: "blob:plain-pdf", filename: "Play Books/Nimona (v9).pdf", conflictAction: "overwrite" }]);
});

test("downloadAcsm still drops a 200 page body and returns the no-ACSM shape", async () => {
  const d = fakeDownloads({
    onDownload: async () => { throw new Error("no save expected for a page body"); },
  });
  const r = await downloadAcsm(
    { url: "https://books.google.com/books/download/n-epub.acsm?id=v9", filename: "Play Books/N (v9).acsm", title: "Nimona", id: "v9" },
    {
      downloads: d.api,
      fetchImpl: async (url) => fakeResponse({ status: 200, contentType: "text/html", url, body: "abcd" }),
      createObjectURL: () => "blob:x",
      revokeObjectURL: () => {},
    },
  );
  assert.deepEqual(r, { ok: false, noAcsm: true, notAcsm: true, item: { mime: "text/html", fileSize: 4, finalUrl: "https://books.google.com/books/download/n-epub.acsm?id=v9", status: 200 } });
  assert.deepEqual(d.calls.download, []);
});

test("downloadAcsm falls back to the no-ACSM shape when the plain save is refused", async () => {
  const d = fakeDownloads({
    onDownload: async () => { throw new Error("user refused"); },
  });
  const r = await downloadAcsm(
    { url: "https://books.google.com/books/download/n-epub.acsm?id=v9", filename: "Play Books/N (v9).acsm", title: "Nimona", id: "v9" },
    {
      downloads: d.api,
      fetchImpl: async (url) => fakeResponse({ status: 200, contentType: "application/epub+zip", url, body: "PK epub" }),
      createObjectURL: () => "blob:plain",
      revokeObjectURL: () => {},
    },
  );
  assert.equal(r.notAcsm, true);
  assert.equal(r.noAcsm, true);
  assert.equal(r.plainSave, "refused", "the cause rides to the error text");
  assert.deepEqual(d.calls.cancel, []);
  assert.deepEqual(d.calls.removeFile, []);
  assert.deepEqual(d.calls.erase, []);
});

test("downloadAcsm never saves a book body on a request with no title or id", async () => {
  const d = fakeDownloads({
    onDownload: async () => { throw new Error("no save expected without a title and id to name the file by"); },
  });
  const r = await downloadAcsm(
    { url: "https://books.google.com/books/download/n-epub.acsm?id=v9", filename: "Play Books/N (v9).acsm" },
    {
      downloads: d.api,
      fetchImpl: async (url) => fakeResponse({ status: 200, contentType: "application/epub+zip", url, body: "PK epub" }),
      createObjectURL: () => "blob:x",
      revokeObjectURL: () => {},
    },
  );
  assert.equal(r.ok, false);
  assert.equal(r.notAcsm, true);
  assert.equal(r.plainSave, undefined);
  assert.deepEqual(d.calls.download, [], "a book body without a name falls back like a page, never to the .acsm save");
});

test("downloadAcsm drops a plain save the deadline caught mid-save", async () => {
  const d = fakeDownloads({
    onDownload: async (_req, store) => {
      store[13] = { id: 13, state: "in_progress" };
      return 13;
    },
  });
  const ctrl = new AbortController();
  const p = downloadAcsm(
    { url: "https://books.google.com/books/download/n-epub.acsm?id=v9", filename: "Play Books/N (v9).acsm", title: "Nimona", id: "v9" },
    {
      downloads: d.api,
      fetchImpl: async (url) => fakeResponse({ status: 200, contentType: "application/epub+zip", url, body: "PK epub" }),
      createObjectURL: () => "blob:plain",
      revokeObjectURL: () => {},
      signal: ctrl.signal,
    },
  );
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(d.calls.download.length, 1, "the plain save started before the deadline fired");
  assert.equal(d.calls.download[0].filename, "Play Books/Nimona (v9).epub");
  ctrl.abort();
  d.store[13] = { id: 13, state: "complete" };
  d.emitChanged({ id: 13, state: { current: "complete" } });
  const r = await p;
  assert.deepEqual(r, { ok: false, item: null, noWord: true }, "a plain save landing into a fired deadline is dropped whole");
  assert.deepEqual(d.calls.cancel, [13]);
  assert.deepEqual(d.calls.removeFile, [13], "even the finished book goes: the run already failed it");
  assert.equal(d.store[13], undefined, "no file stays under the book's name");
  assert.deepEqual(d.calls.erase, [{ id: 13 }]);
});

test("downloadAcsm drops a plain save that times out and reports the timeout cause", async () => {
  const d = fakeDownloads({
    onDownload: async (_req, store) => {
      store[14] = { id: 14, state: "in_progress" };
      return 14;
    },
  });
  const r = await downloadAcsm(
    { url: "https://books.google.com/books/download/n-epub.acsm?id=v9", filename: "Play Books/N (v9).acsm", title: "Nimona", id: "v9" },
    {
      downloads: d.api,
      fetchImpl: async (url) => fakeResponse({ status: 200, contentType: "application/epub+zip", url, body: "PK epub" }),
      createObjectURL: () => "blob:slow",
      revokeObjectURL: () => {},
      timeoutMs: 15,
    },
  );
  assert.equal(r.ok, false);
  assert.equal(r.noAcsm, true);
  assert.equal(r.plainSave, "timeout");
  assert.deepEqual(d.calls.cancel, [14], "the timed-out plain save is stopped");
  assert.deepEqual(d.calls.erase, [{ id: 14 }], "no file to remove on an unfinished save, so the entry just goes");
});

test("downloadAcsm marks an interrupted plain save with its cause, leaving the entry to the tray", async () => {
  const d = fakeDownloads({
    onDownload: async (_req, store) => {
      store[15] = { id: 15, state: "interrupted" };
      return 15;
    },
  });
  const r = await downloadAcsm(
    { url: "https://books.google.com/books/download/n-epub.acsm?id=v9", filename: "Play Books/N (v9).acsm", title: "Nimona", id: "v9" },
    {
      downloads: d.api,
      fetchImpl: async (url) => fakeResponse({ status: 200, contentType: "application/epub+zip", url, body: "PK epub" }),
      createObjectURL: () => "blob:cut",
      revokeObjectURL: () => {},
    },
  );
  assert.equal(r.ok, false);
  assert.equal(r.noAcsm, true);
  assert.equal(r.plainSave, "interrupted");
  assert.deepEqual(d.calls.cancel, [], "an interrupted plain save needs no cancel");
  assert.deepEqual(d.calls.erase, [], "its entry stays in the tray, like an interrupted ACSM save");
});

test("downloadAcsm cancels and erases a download that times out after starting", async () => {
  const d = fakeDownloads({
    onDownload: async (_req, store) => {
      store[42] = { id: 42, state: "in_progress" };
      return 42;
    },
  });
  const revoked = [];
  const r = await downloadAcsm(
    { url: "https://books.google.com/books/download/a-epub.acsm?id=v1", filename: "Play Books/A (v1).acsm" },
    {
      downloads: d.api,
      fetchImpl: async (url) => fakeResponse({ status: 200, contentType: "application/vnd.adobe.adept+xml", url, body: "<acsm/>" }),
      createObjectURL: () => "blob:hang",
      revokeObjectURL: (u) => revoked.push(u),
      timeoutMs: 15,
    },
  );
  assert.deepEqual(r, { ok: false, item: null, noWord: true });
  assert.deepEqual(d.calls.cancel, [42]);
  assert.deepEqual(d.calls.erase, [{ id: 42 }]);
  assert.deepEqual(revoked, ["blob:hang"]);
  assert.equal(d.listeners.changed.size, 0, "onChanged listener is removed after timeout");
});

test("downloadAcsm drops the save when the external signal aborted before it started", async () => {
  const d = fakeDownloads();
  const ctrl = new AbortController();
  ctrl.abort();
  const r = await downloadAcsm(
    { url: "https://books.google.com/books/download/a-epub.acsm?id=v1", filename: "Play Books/A (v1).acsm" },
    {
      downloads: d.api,
      fetchImpl: async (url) => fakeResponse({ status: 200, contentType: "application/vnd.adobe.adept+xml", url, body: "<acsm/>" }),
      createObjectURL: () => "blob:x",
      revokeObjectURL: () => {},
      signal: ctrl.signal,
    },
  );
  assert.deepEqual(r, { ok: false, item: null, noWord: true });
  assert.deepEqual(d.calls.download, [], "no download starts for an already-aborted attempt");
  assert.deepEqual(d.calls.cancel, []);
  assert.deepEqual(d.calls.erase, []);
});

test("downloadAcsm cancels and erases a save that lands after the deadline fired", async () => {
  const d = fakeDownloads({
    onDownload: async (_req, store) => {
      store[7] = { id: 7, state: "in_progress" };
      return 7;
    },
  });
  const ctrl = new AbortController();
  const p = downloadAcsm(
    { url: "https://books.google.com/books/download/a-epub.acsm?id=v1", filename: "Play Books/A (v1).acsm" },
    {
      downloads: d.api,
      fetchImpl: async (url) => fakeResponse({ status: 200, contentType: "application/vnd.adobe.adept+xml", url, body: "<acsm/>" }),
      createObjectURL: () => "blob:late",
      revokeObjectURL: () => {},
      signal: ctrl.signal,
    },
  );
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(d.calls.download.length, 1, "the save started before the deadline fired");
  ctrl.abort();
  d.store[7] = { id: 7, state: "complete" };
  d.emitChanged({ id: 7, state: { current: "complete" } });
  const r = await p;
  assert.deepEqual(r, { ok: false, item: null, noWord: true }, "a save that lands into a fired deadline is dropped");
  assert.deepEqual(d.calls.cancel, [7], "the stray .acsm is cancelled");
  assert.deepEqual(d.calls.removeFile, [7], "a save that finished before the abort loses its file too");
  assert.equal(d.store[7], undefined, "no stray .acsm file stays on disk");
  assert.deepEqual(d.calls.erase, [{ id: 7 }], "and its history entry erased");
});

test("downloadAcsm also drops the file when the save completed right at the save timeout", async () => {
  const d = fakeDownloads({
    onDownload: async (_req, store) => {
      store[42] = { id: 42, state: "in_progress" };
      return 42;
    },
  });
  // the download completes in the store mid-wait, without emitting onChanged, so
  // trackDownload still answers null at the timeout — the unverified file must not
  // stay on disk
  setTimeout(() => { d.store[42] = { id: 42, state: "complete" }; }, 5);
  const r = await downloadAcsm(
    { url: "https://books.google.com/books/download/a-epub.acsm?id=v1", filename: "Play Books/A (v1).acsm" },
    {
      downloads: d.api,
      fetchImpl: async (url) => fakeResponse({ status: 200, contentType: "application/vnd.adobe.adept+xml", url, body: "<acsm/>" }),
      createObjectURL: () => "blob:just-at-timeout",
      revokeObjectURL: () => {},
      timeoutMs: 15,
    },
  );
  assert.deepEqual(r, { ok: false, item: null, noWord: true });
  assert.deepEqual(d.calls.cancel, [42]);
  assert.deepEqual(d.calls.removeFile, [42], "a save that finished right at the timeout loses its file too");
  assert.equal(d.store[42], undefined, "no stray .acsm file stays on disk");
  assert.deepEqual(d.calls.erase, [{ id: 42 }]);
});

test("downloadAcsm marks a rejected downloads.download() as refused, distinct from interrupted", async () => {
  const refusedD = fakeDownloads({
    onDownload: () => Promise.reject(new Error("Download blocked")),
  });
  const rRefused = await downloadAcsm(
    { url: "https://books.google.com/books/download/a-epub.acsm?id=v1", filename: "Play Books/A (v1).acsm" },
    {
      downloads: refusedD.api,
      fetchImpl: async (url) => fakeResponse({ status: 200, contentType: "application/vnd.adobe.adept+xml", url, body: "<acsm/>" }),
      createObjectURL: () => "blob:refused",
      revokeObjectURL: () => {},
    },
  );
  assert.equal(rRefused.ok, false);
  assert.equal(rRefused.refused, true);
  assert.equal(rRefused.item, null);
  assert.equal(rRefused.noWord, false);

  const interruptedD = fakeDownloads({
    onDownload: async (_req, store) => {
      store[9] = { id: 9, state: "interrupted" };
      return 9;
    },
  });
  const rInterrupted = await downloadAcsm(
    { url: "https://books.google.com/books/download/a-epub.acsm?id=v1", filename: "Play Books/A (v1).acsm" },
    {
      downloads: interruptedD.api,
      fetchImpl: async (url) => fakeResponse({ status: 200, contentType: "application/vnd.adobe.adept+xml", url, body: "<acsm/>" }),
      createObjectURL: () => "blob:interrupted",
      revokeObjectURL: () => {},
    },
  );
  assert.equal(rInterrupted.ok, false);
  assert.equal(rInterrupted.refused, undefined);
  assert.equal(rInterrupted.noWord, false);
  assert.deepEqual(rInterrupted.item, {
    mime: "application/vnd.adobe.adept+xml",
    fileSize: 7,
    finalUrl: "https://books.google.com/books/download/a-epub.acsm?id=v1",
    status: 200,
  });
});

test("downloadAcsm returns noWord on fetch or res.blob() AbortError and cancels body on non-404 HTTP errors", async () => {
  const d = fakeDownloads({ onDownload: () => { throw new Error("must not start download"); } });
  const abortErr = Object.assign(new Error("aborted"), { name: "AbortError" });

  const rFetchAbort = await downloadAcsm(
    { url: "https://books.google.com/books/download/a.acsm", filename: "Play Books/A (v1).acsm" },
    { downloads: d.api, fetchImpl: async () => { throw abortErr; } },
  );
  assert.deepEqual(rFetchAbort, { ok: false, item: null, noWord: true });

  const rBlobAbort = await downloadAcsm(
    { url: "https://books.google.com/books/download/a.acsm", filename: "Play Books/A (v1).acsm" },
    {
      downloads: d.api,
      fetchImpl: async (url) => ({
        ...fakeResponse({ status: 200, contentType: "application/vnd.adobe.adept+xml", url }),
        blob: async () => { throw abortErr; },
      }),
    },
  );
  assert.deepEqual(rBlobAbort, { ok: false, item: null, noWord: true });

  const res500 = fakeResponse({ status: 500, contentType: "text/plain", url: "https://books.google.com/books/download/a.acsm" });
  const r500 = await downloadAcsm(
    { url: "https://books.google.com/books/download/a.acsm", filename: "Play Books/A (v1).acsm" },
    { downloads: d.api, fetchImpl: async () => res500 },
  );
  assert.equal(r500.ok, false);
  assert.equal(r500.item.status, 500);
  assert.equal(res500.wasCanceled(), true);
  assert.equal(d.calls.download.length, 0);
});

test("downloadAcsm does not touch chrome.downloads on 404 or off-host HTML, and cancels the 404 body", async () => {
  const d = fakeDownloads({ onDownload: () => { throw new Error("must not start download"); } });
  const res404 = fakeResponse({ status: 404, contentType: "text/html", url: "https://books.google.com/books/download/a.acsm" });
  const r404 = await downloadAcsm(
    { url: "https://books.google.com/books/download/a.acsm", filename: "Play Books/A (v1).acsm" },
    { downloads: d.api, fetchImpl: async () => res404 },
  );
  assert.equal(r404.ok, false);
  assert.equal(r404.noAcsm, true);
  assert.equal(res404.wasCanceled(), true);

  const rOff = await downloadAcsm(
    { url: "https://books.google.com/books/download/a.acsm", filename: "Play Books/A (v1).acsm" },
    {
      downloads: d.api,
      fetchImpl: async () => fakeResponse({ status: 200, contentType: "text/html", url: "https://accounts.google.com/signin", body: "<html>sign in</html>" }),
    },
  );
  assert.equal(rOff.ok, false);
  assert.equal(rOff.noAcsm, false);
  assert.equal(rOff.notAcsm, true);
  assert.equal(d.calls.download.length, 0);
});

test("armUploadWatch ignores unrelated hosts, renames a Play Books download, and resolves on completion", async () => {
  const d = fakeDownloads();
  const watch = armUploadWatch({ id: "u1", title: "My Upload" }, { downloads: d.api, finishMs: 500 });
  const waiting = watch.wait(500);

  // unrelated download passes through untouched
  const other = d.emitNaming({ id: 1, finalUrl: "https://example.com/file.pdf", mime: "application/pdf", filename: "file.pdf" });
  assert.equal(other, undefined);

  // Play Books download is claimed and named into Play Books/
  d.store[2] = { id: 2, state: "in_progress", finalUrl: "https://books.googleusercontent.com/books/content?req=1", mime: "application/epub+zip", filename: "raw.epub" };
  const suggested = d.emitNaming(d.store[2]);
  assert.deepEqual(suggested, { filename: "Play Books/My Upload (u1).epub", conflictAction: "overwrite" });

  // complete the claimed download
  d.store[2] = { ...d.store[2], state: "complete", filename: "/d/Play Books/My Upload (u1).epub", fileSize: 12345 };
  d.emitChanged({ id: 2, state: { current: "complete" } });

  const item = await waiting;
  assert.equal(item.id, 2);
  assert.equal(item.state, "complete");
  assert.equal(d.listeners.naming.size, 0, "naming listener is disarmed");
  assert.equal(d.listeners.changed.size, 0, "onChanged listener is removed");
});

test("armUploadWatch returns null and disarms when no download starts in time", async () => {
  const d = fakeDownloads();
  const watch = armUploadWatch({ id: "u2", title: "Slow" }, { downloads: d.api, finishMs: 100 });
  const item = await watch.wait(15);
  assert.equal(item, null);
  assert.equal(d.listeners.naming.size, 0);
  assert.equal(d.calls.cancel.length, 0);
});

test("armUploadWatch cancels and erases a stalled download when finishMs expires", async () => {
  const d = fakeDownloads();
  const watch = armUploadWatch({ id: "u3", title: "Stalled" }, { downloads: d.api, finishMs: 20 });
  const waiting = watch.wait(500);

  d.store[11] = { id: 11, state: "in_progress", finalUrl: "https://books.googleusercontent.com/books/content?req=3", mime: "application/pdf", filename: "big.pdf" };
  d.emitNaming(d.store[11]);

  const item = await waiting;
  assert.deepEqual(item, { id: 11, state: "interrupted", timedOut: true });
  assert.deepEqual(d.calls.cancel, [11]);
  assert.deepEqual(d.calls.erase, [{ id: 11 }]);
  assert.equal(d.listeners.changed.size, 0);
});

test("armUploadWatch keeps a download that completed just as finishMs fired", async () => {
  const d = fakeDownloads();
  const watch = armUploadWatch({ id: "u4", title: "JustInTime" }, { downloads: d.api, finishMs: 20 });
  const waiting = watch.wait(500);

  d.store[12] = { id: 12, state: "in_progress", finalUrl: "https://books.googleusercontent.com/books/content?req=4", mime: "application/pdf", filename: "ok.pdf" };
  d.emitNaming(d.store[12]);
  // finishes silently in store without emitting onChanged before timeout
  d.store[12] = { ...d.store[12], state: "complete", filename: "/d/Play Books/JustInTime (u4).pdf", fileSize: 500 };

  const item = await waiting;
  assert.equal(item.state, "complete");
  assert.equal(item.originalFilename, "ok.pdf");
  assert.equal(d.calls.cancel.length, 0, "already-complete download is not cancelled");
  assert.equal(d.calls.erase.length, 0);
});

test("armUploadWatch gives .acsm extension only when acceptAcsm is set and item is an explicit ACSM", async () => {
  // ADEPT MIME on Export fallback -> .acsm
  const d = fakeDownloads();
  const watch = armUploadWatch({ id: "p9", title: "DRM via Export" }, { downloads: d.api, finishMs: 500, acceptAcsm: true });
  const waiting = watch.wait(500);

  d.store[21] = {
    id: 21,
    state: "in_progress",
    finalUrl: "https://books.google.com/books/download/book-epub.acsm?id=p9",
    mime: "application/vnd.adobe.adept+xml",
    filename: "book-epub.acsm",
  };
  const suggested = d.emitNaming(d.store[21]);
  assert.deepEqual(suggested, { filename: "Play Books/DRM via Export (p9).acsm", conflictAction: "overwrite" });

  d.store[21] = { ...d.store[21], state: "complete", filename: "/d/Play Books/DRM via Export (p9).acsm", fileSize: 953 };
  d.emitChanged({ id: 21, state: { current: "complete" } });

  const item = await waiting;
  assert.equal(item.state, "complete");
  assert.equal(item.mime, "application/vnd.adobe.adept+xml");
  assert.equal(item.originalFilename, "book-epub.acsm", "preserves server filename from before suggest() rename");

  // Filename-only .acsm with generic MIME on Export fallback -> .acsm (even with unknown size at naming time)
  const dName = fakeDownloads();
  const wName = armUploadWatch({ id: "p10", title: "Generic ACSM" }, { downloads: dName.api, finishMs: 500, acceptAcsm: true });
  const waitName = wName.wait(500);
  dName.store[22] = {
    id: 22,
    state: "in_progress",
    finalUrl: "https://books.google.com/books/download/book-pdf.acsm?id=p10",
    mime: "application/octet-stream",
    filename: "book-pdf.acsm",
    fileSize: -1,
  };
  assert.deepEqual(dName.emitNaming(dName.store[22]), { filename: "Play Books/Generic ACSM (p10).acsm", conflictAction: "overwrite" });
  dName.store[22] = { ...dName.store[22], state: "complete", fileSize: 953 };
  dName.emitChanged({ id: 22, state: { current: "complete" } });
  await waitName;

  // HTML error page served under a .acsm name -> .download (never .acsm)
  const dHtml = fakeDownloads();
  const wHtml = armUploadWatch({ id: "p11", title: "HTML Error" }, { downloads: dHtml.api, finishMs: 500, acceptAcsm: true });
  const waitHtml = wHtml.wait(500);
  dHtml.store[23] = {
    id: 23,
    state: "in_progress",
    finalUrl: "https://books.google.com/books/download/book-epub.acsm?id=p11",
    mime: "text/html",
    filename: "book-epub.acsm",
  };
  assert.deepEqual(dHtml.emitNaming(dHtml.store[23]), { filename: "Play Books/HTML Error (p11).download", conflictAction: "overwrite" });
  dHtml.store[23] = { ...dHtml.store[23], state: "complete", fileSize: 953 };
  dHtml.emitChanged({ id: 23, state: { current: "complete" } });
  await waitHtml;

  // Upload (acceptAcsm: false) with a .acsm name and generic MIME -> .download (never .acsm)
  const dUp = fakeDownloads();
  const wUp = armUploadWatch({ id: "u7", title: "Upload Not ACSM" }, { downloads: dUp.api, finishMs: 500, acceptAcsm: false });
  const waitUp = wUp.wait(500);
  dUp.store[24] = {
    id: 24,
    state: "in_progress",
    finalUrl: "https://books.googleusercontent.com/books/content?req=7",
    mime: "application/octet-stream",
    filename: "weird.acsm",
    fileSize: 953,
  };
  assert.deepEqual(dUp.emitNaming(dUp.store[24]), { filename: "Play Books/Upload Not ACSM (u7).download", conflictAction: "overwrite" });
  dUp.store[24] = { ...dUp.store[24], state: "complete" };
  dUp.emitChanged({ id: 24, state: { current: "complete" } });
  await waitUp;
});

test("armUploadWatch keeps .pdf/.download for small octet-stream files instead of mistaking them for .acsm", async () => {
  // Small application/octet-stream PDF must stay .pdf (not .acsm)
  const dPdf = fakeDownloads();
  const wPdf = armUploadWatch({ id: "u5", title: "Tiny PDF" }, { downloads: dPdf.api, finishMs: 500, acceptAcsm: true });
  const waitPdf = wPdf.wait(500);
  dPdf.store[31] = {
    id: 31,
    state: "in_progress",
    finalUrl: "https://books.googleusercontent.com/books/content?req=5",
    mime: "application/octet-stream",
    filename: "foo.pdf",
    fileSize: 12000,
  };
  assert.deepEqual(dPdf.emitNaming(dPdf.store[31]), { filename: "Play Books/Tiny PDF (u5).pdf", conflictAction: "overwrite" });
  dPdf.store[31] = { ...dPdf.store[31], state: "complete" };
  dPdf.emitChanged({ id: 31, state: { current: "complete" } });
  await waitPdf;

  // Small application/octet-stream with unknown extension gets .download (not .acsm)
  const dBin = fakeDownloads();
  const wBin = armUploadWatch({ id: "u6", title: "Unknown Bin" }, { downloads: dBin.api, finishMs: 500, acceptAcsm: true });
  const waitBin = wBin.wait(500);
  dBin.store[32] = {
    id: 32,
    state: "in_progress",
    finalUrl: "https://books.googleusercontent.com/books/content?req=6",
    mime: "application/octet-stream",
    filename: "payload.bin",
    fileSize: 12000,
  };
  assert.deepEqual(dBin.emitNaming(dBin.store[32]), { filename: "Play Books/Unknown Bin (u6).download", conflictAction: "overwrite" });
  dBin.store[32] = { ...dBin.store[32], state: "complete" };
  dBin.emitChanged({ id: 32, state: { current: "complete" } });
  await waitBin;
});

test("armUploadWatch refuses mismatched books.google.com volume IDs, records only Google unmatched hosts, claims a later matching download, and supports cancelWait", async () => {
  const d = fakeDownloads();
  const watch = armUploadWatch({ id: "wantId", title: "Wanted Book" }, { downloads: d.api, finishMs: 500 });
  let cancel;
  const cancelWait = new Promise((r) => { cancel = r; });
  const waiting = watch.wait(5000, { cancelWait });

  // A late download carrying a different books.google.com ?id= is not claimed
  const wrongBook = d.emitNaming({
    id: 41,
    finalUrl: "https://books.google.com/books/download/other.epub?id=otherId",
    mime: "application/epub+zip",
    filename: "other.epub",
  });
  assert.equal(wrongBook, undefined, "must not rename a late download belonging to another volume id");

  // Unrelated non-Google download is ignored and NOT recorded in unmatchedHosts (privacy)
  const unrelated = d.emitNaming({
    id: 42,
    finalUrl: "https://private-bank.example.com/statement.pdf",
    mime: "application/pdf",
    filename: "statement.pdf",
  });
  assert.equal(unrelated, undefined);

  // Unmatched Google-owned host IS recorded for diagnostics
  const otherGoogleHost = d.emitNaming({
    id: 43,
    finalUrl: "https://storage.googleapis.com/file.epub?token=secret",
    mime: "application/epub+zip",
    filename: "file.epub",
  });
  assert.equal(otherGoogleHost, undefined);

  // cancelWait stops wait() promptly before the 5s timeout
  cancel();
  const item = await waiting;
  assert.equal(item, null);
  assert.equal(d.listeners.naming.size, 0, "naming listener disarmed on cancelWait");
  assert.deepEqual(watch.diagnostics(), { unmatchedHosts: ["storage.googleapis.com"], mismatchedId: "otherId", missingId: false });

  // After refusing a mismatched volume id, a matching download for wantId IS still claimed
  const d2 = fakeDownloads();
  const w2 = armUploadWatch({ id: "wantId", title: "Wanted Book" }, { downloads: d2.api, finishMs: 500 });
  const wait2 = w2.wait(500);
  assert.equal(d2.emitNaming({
    id: 51,
    finalUrl: "https://books.google.com/books/download/other.epub?id=otherId",
    mime: "application/epub+zip",
    filename: "other.epub",
  }), undefined);
  d2.store[52] = {
    id: 52,
    state: "in_progress",
    finalUrl: "https://books.google.com/books/download/wanted.epub?id=wantId",
    mime: "application/epub+zip",
    filename: "wanted.epub",
  };
  assert.deepEqual(d2.emitNaming(d2.store[52]), { filename: "Play Books/Wanted Book (wantId).epub", conflictAction: "overwrite" });
  d2.store[52] = { ...d2.store[52], state: "complete", filename: "/d/Play Books/Wanted Book (wantId).epub", fileSize: 5000 };
  d2.emitChanged({ id: 52, state: { current: "complete" } });
  const matched = await wait2;
  assert.equal(matched.id, 52);
  assert.equal(matched.state, "complete");
});

test("armUploadWatch with requireId refuses id-less Play Books downloads and still claims a matching ?id=", async () => {
  const d = fakeDownloads();
  const watch = armUploadWatch({ id: "wantId", title: "Wanted Book" }, { downloads: d.api, finishMs: 500, requireId: true });
  let cancel;
  const cancelWait = new Promise((r) => { cancel = r; });
  const waiting = watch.wait(5000, { cancelWait });

  // Id-less books.google.com and googleusercontent downloads are both refused when requireId is set
  assert.equal(d.emitNaming({
    id: 61,
    finalUrl: "https://books.google.com/books/download/plain.epub",
    mime: "application/epub+zip",
    filename: "plain.epub",
  }), undefined);
  assert.equal(d.emitNaming({
    id: 62,
    finalUrl: "https://books.googleusercontent.com/books/content?req=abc",
    mime: "application/epub+zip",
    filename: "cdn.epub",
  }), undefined);

  cancel();
  assert.equal(await waiting, null);
  assert.deepEqual(watch.diagnostics(), { unmatchedHosts: [], mismatchedId: null, missingId: true });

  // A matching ?id= download IS claimed even after an id-less download was refused
  const d2 = fakeDownloads();
  const w2 = armUploadWatch({ id: "wantId", title: "Wanted Book" }, { downloads: d2.api, finishMs: 500, requireId: true });
  const wait2 = w2.wait(500);
  assert.equal(d2.emitNaming({
    id: 63,
    finalUrl: "https://books.google.com/books/download/no-id.epub",
    mime: "application/epub+zip",
    filename: "no-id.epub",
  }), undefined);
  d2.store[64] = {
    id: 64,
    state: "in_progress",
    url: "https://books.google.com/books/download/wanted.epub?id=wantId",
    finalUrl: "https://books.googleusercontent.com/books/content?req=signed",
    mime: "application/epub+zip",
    filename: "wanted.epub",
  };
  assert.deepEqual(d2.emitNaming(d2.store[64]), { filename: "Play Books/Wanted Book (wantId).epub", conflictAction: "overwrite" });
  d2.store[64] = { ...d2.store[64], state: "complete", filename: "/d/Play Books/Wanted Book (wantId).epub", fileSize: 5000 };
  d2.emitChanged({ id: 64, state: { current: "complete" } });
  const matched = await wait2;
  assert.equal(matched.id, 64);
  assert.equal(matched.state, "complete");
});

test("armUploadWatch.cancel stops following the book: a claimed download is cancelled and erased, naming disarmed", async () => {
  const d = fakeDownloads();
  const watch = armUploadWatch({ id: "u9", title: "Doomed" }, { downloads: d.api, finishMs: 60 * 60 * 1000 });
  const waiting = watch.wait(30 * 60 * 1000);

  // the download is claimed and named, still in flight when the deadline hits
  d.store[21] = { id: 21, state: "in_progress", finalUrl: "https://books.googleusercontent.com/books/content?req=9", mime: "application/pdf", filename: "big.pdf" };
  d.emitNaming(d.store[21]);

  const outcome = await watch.cancel();
  assert.deepEqual(outcome, { cancelled: true }, "the deadline's record learns the download was cancelled");
  assert.deepEqual(d.calls.cancel, [21], "the in-flight download is cancelled");
  assert.deepEqual(d.calls.erase, [{ id: 21 }]);
  assert.equal(d.listeners.naming.size, 0, "the naming listener is disarmed");

  // the cancellation ends the pending wait (interrupted), whose result the run drops
  d.store[21] = { ...d.store[21], state: "interrupted" };
  d.emitChanged({ id: 21, state: { current: "interrupted" } });
  const item = await waiting;
  assert.equal(item.state, "interrupted");
});

test("armUploadWatch.cancel retains a download that already finished: it may be the book itself", async () => {
  const d = fakeDownloads();
  const watch = armUploadWatch({ id: "u12", title: "Finished" }, { downloads: d.api, finishMs: 60 * 60 * 1000 });
  const waiting = watch.wait(30 * 60 * 1000);

  d.store[41] = { id: 41, state: "in_progress", finalUrl: "https://books.googleusercontent.com/books/content?req=12", mime: "application/pdf", filename: "done.pdf" };
  d.emitNaming(d.store[41]);
  // the download completes just before the deadline's cancel arrives
  d.store[41] = { ...d.store[41], state: "complete", filename: "/d/Play Books/Finished (u12).pdf", fileSize: 900 };

  const outcome = await watch.cancel();
  assert.deepEqual(outcome, { cancelled: false, retainedComplete: true });
  assert.deepEqual(d.calls.cancel, [], "a complete download is not cancelled");
  assert.deepEqual(d.calls.erase, [], "its history entry stays; the next retry overwrites the file");
  assert.equal(d.listeners.naming.size, 0, "the naming listener is disarmed all the same");
});

test("armUploadWatch.cancel with no download yet only disarms and cancels nothing", async () => {
  const d = fakeDownloads();
  const watch = armUploadWatch({ id: "u10", title: "Empty" }, { downloads: d.api, finishMs: 60 * 60 * 1000 });
  const waiting = watch.wait(20);

  await watch.cancel();
  assert.deepEqual(d.calls.cancel, []);
  assert.deepEqual(d.calls.erase, []);
  assert.equal(d.listeners.naming.size, 0);

  // the start timer resolves the abandoned wait with null; nobody is listening
  const item = await waiting;
  assert.equal(item, null);
  assert.equal(d.listeners.changed.size, 0, "wait's onChanged listener was never armed (no download started)");
});

test("a downloads.search that never answers cannot hang the watcher: the bounded search falls back", async () => {
  const d = fakeDownloads();
  // a search that hangs: the timed-out branch must still cancel + erase and resolve
  d.api.search = () => new Promise(() => {});
  const watch = armUploadWatch({ id: "u11", title: "Wedged" }, { downloads: d.api, finishMs: 30, searchBoundMs: 30 });
  const waiting = watch.wait(30 * 60 * 1000);

  d.store[31] = { id: 31, state: "in_progress", finalUrl: "https://books.googleusercontent.com/books/content?req=11", mime: "application/pdf", filename: "stuck.pdf" };
  d.emitNaming(d.store[31]);

  const item = await waiting;
  assert.deepEqual(item, { id: 31, state: "interrupted", timedOut: true }, "the search hang falls back to the cancel+erase path within the bound");
  assert.deepEqual(d.calls.cancel, [31]);
  assert.deepEqual(d.calls.erase, [{ id: 31 }]);
});
