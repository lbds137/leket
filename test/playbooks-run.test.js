// src/modules/playbooks/run.js: the export run, driven with stand-ins for chrome.* and
// the Books tab.
import { test } from "node:test";
import assert from "node:assert/strict";
import { runExport, summary, pauseWithFallback, MAX_FAILS_IN_A_ROW, MAX_NO_EXPORT_IN_A_ROW, MAX_EXPORT_UNSURE_IN_A_ROW, MAX_EXPORT_NAV_IN_A_ROW, PAUSE_MS, DEFAULT_ACSM_PAUSE_MS } from "../src/modules/playbooks/run.js";

const ACSM = { mime: "application/vnd.adobe.adept+xml", fileSize: 900 };
const HTML = { mime: "text/html", fileSize: 4000 };

// a run's deps: `library` maps kind → books; `acsm(id, format)` → what the URL download
// gives; `upload(id)` → { press, item }
function harness({ library = {}, acsm = () => ({ ok: true, item: ACSM }), upload = () => ({ press: { ok: true }, item: { state: "complete", filename: "x.pdf" } }), recoverTab, abortOutcome, stored = {}, kinds = ["purchase", "upload", "family"], limit = null, redownloadExpired = false, acsmPauseMs, bookTimeoutMs, now = () => "T", stopAfter = Infinity } = {}) {
  const log = { downloads: [], discarded: [], saves: 0, listed: [], recovered: [], pressed: [], pressOpts: [], pauses: [], said: [], aborted: 0 };
  let state = stored;
  let pending = null;
  const deps = {
    kinds,
    limit,
    redownloadExpired,
    acsmPauseMs,
    ...(bookTimeoutMs != null ? { bookTimeoutMs } : {}),
    load: async () => state,
    save: async (s) => { state = s; log.saves += 1; },
    listBooks: async (kind) => { log.listed.push(kind); return { books: library[kind] || [] }; },
    recoverTab: async (kind) => { log.recovered.push(kind); if (recoverTab) return recoverTab(kind); return { books: library[kind] || [] }; },
    abortBook: async () => { log.aborted += 1; return abortOutcome; },
    downloadUrl: async (req) => {
      log.downloads.push(req);
      const u = new URL(req.url);
      return acsm(u.searchParams.get("id"), u.searchParams.get("format"));
    },
    discard: async (item) => { log.discarded.push(item); },
    exportUpload: async (b, opts = {}) => { log.pressed.push(b.id); log.pressOpts.push({ id: b.id, ...(opts.requireId ? { requireId: true } : {}) }); const r = upload(b.id); pending = r.item; return r.press; },
    awaitUpload: async () => pending,
    pause: async (ms) => { log.pauses.push(ms); },
    stopped: () => log.downloads.length + log.pressed.length >= stopAfter,
    now,
    say: (t) => { log.said.push(t); },
  };
  return { deps, log, state: () => state };
}

const book = (id, title = id) => ({ id, title, author: "" });

test("a purchase takes the ACSM for EPUB and is recorded with its format", async () => {
  const h = harness({ library: { purchase: [book("p1")] } });
  const r = await runExport(h.deps);
  assert.equal(r.ended, "done");
  assert.equal(h.log.downloads.length, 1);
  assert.match(h.log.downloads[0].url, /-epub\.acsm\?id=p1&format=epub/);
  assert.equal(h.log.downloads[0].filename, "Play Books/p1 (p1).acsm");
  assert.equal(r.state.p1.status, "downloaded");
  assert.equal(r.state.p1.format, "acsm-epub");
  assert.equal(r.state.p1.kind, "purchase");
});

test("a 200 book body from the ACSM slot is recorded as a plain download (TASK-102)", async () => {
  const h = harness({ library: { purchase: [book("p9", "Nimona")] }, acsm: () => ({ plain: true, format: "epub" }) });
  const r = await runExport(h.deps);
  assert.equal(r.ended, "done");
  // the request carries the title and id so downloadAcsm can name the plain save
  assert.equal(h.log.downloads[0].title, "Nimona");
  assert.equal(h.log.downloads[0].id, "p9");
  assert.equal(r.state.p9.status, "downloaded");
  assert.equal(r.state.p9.kind, "plain");
  assert.equal(r.state.p9.source, "purchase");
  assert.equal(r.state.p9.format, "epub");
  assert.equal(r.state.p9.error, undefined);
});

test("a failed direct save of a book body names the cause and still falls back to PDF and Export", async () => {
  const BODY = { ok: false, noAcsm: true, notAcsm: true, plainSave: "interrupted", item: { mime: "application/epub+zip", fileSize: 50000, finalUrl: "https://books.google.com/books/download/p1-epub.acsm", status: 200 } };
  const NOT_FOUND = { ok: false, noAcsm: true, item: { mime: "text/html", fileSize: -1, finalUrl: "https://books.google.com/books/download/p1-pdf.acsm", status: 404 } };
  const h = harness({
    library: { purchase: [book("p1")] },
    acsm: (_id, format) => (format === "epub" ? BODY : NOT_FOUND),
    upload: () => ({ press: { ok: false, reason: "no Export in the menu" }, item: null }),
  });
  const r = await runExport(h.deps);
  assert.equal(r.state.p1.status, "failed");
  assert.equal(
    r.state.p1.error,
    "epub: Play Books answered with no ACSM (application/epub+zip, 50000 bytes, from books.google.com); the direct save failed (it was interrupted)"
      + "; pdf: Play Books answered with no ACSM (HTTP 404, text/html, unknown size, from books.google.com); Export fallback: no Export in the menu",
    "the epub attempt's error says what really happened to the direct save",
  );
});

test("an off-host book body whose direct save failed names the cause too", async () => {
  const BODY = { ok: false, noAcsm: false, notAcsm: true, plainSave: "refused", item: { mime: "application/epub+zip", fileSize: 50000, finalUrl: "https://accounts.google.com/ServiceLogin", status: 200 } };
  const h = harness({
    library: { purchase: [book("p1")] },
    acsm: () => BODY,
  });
  const r = await runExport(h.deps);
  assert.equal(r.state.p1.status, "failed");
  assert.equal(
    r.state.p1.error,
    "epub: Play Books answered with no ACSM (application/epub+zip, 50000 bytes, from accounts.google.com); the direct save failed (Chrome refused it)",
  );
});

test("an EPUB that comes back as a page is discarded and the PDF is taken instead", async () => {
  const h = harness({
    library: { purchase: [book("p1")] },
    acsm: (id, format) => ({ ok: true, item: format === "epub" ? HTML : ACSM }),
  });
  const r = await runExport(h.deps);
  assert.deepEqual(h.log.discarded, [HTML]);
  assert.equal(r.state.p1.format, "acsm-pdf");
});

test("a book with neither ACSM and no Export option fails with both answers described, and the run goes on", async () => {
  const h = harness({
    library: { purchase: [book("p1"), book("p2")] },
    acsm: (id) => (id === "p1" ? { ok: true, item: { ...HTML, finalUrl: "https://books.google.com/x?token=secret" } } : { ok: true, item: ACSM }),
    upload: () => ({ press: { ok: false, reason: "no Export in the menu" }, item: null }),
  });
  const r = await runExport(h.deps);
  assert.equal(r.state.p1.status, "failed");
  assert.equal(r.state.p1.error, "epub: Play Books answered with no ACSM (text/html, 4000 bytes, from books.google.com); pdf: Play Books answered with no ACSM (text/html, 4000 bytes, from books.google.com); Export fallback: no Export in the menu");
  assert.equal(h.log.discarded.length, 2);
  assert.equal(r.state.p2.status, "downloaded");
});

test("a DRM-free purchase (404/HTML ACSM for epub and pdf) falls back to Export UI and records kind plain", async () => {
  const NOT_FOUND = { ok: false, noAcsm: true, item: { mime: "text/html", fileSize: -1, finalUrl: "https://books.google.com/books/download/p1-epub.acsm", status: 404 } };
  const h = harness({
    library: { purchase: [book("p1"), book("p2")] },
    acsm: (id, format) => (id === "p1" ? NOT_FOUND : format === "epub" ? NOT_FOUND : { ok: true, item: ACSM }),
    upload: () => ({ press: { ok: true }, item: { state: "complete", filename: "/d/Play Books/p1 (p1).epub", mime: "application/epub+zip", fileSize: 50000 } }),
  });
  const r = await runExport(h.deps);
  assert.equal(r.ended, "done");
  assert.deepEqual(h.log.pressed, ["p1"], "only the book with 404 on both formats uses Export UI");
  assert.deepEqual([r.state.p1.status, r.state.p1.kind, r.state.p1.source, r.state.p1.format], ["downloaded", "plain", "purchase", "epub"]);
  assert.deepEqual([r.state.p2.status, r.state.p2.kind, r.state.p2.source, r.state.p2.format], ["downloaded", "purchase", undefined, "acsm-pdf"]);
  assert.equal(h.log.discarded.length, 0, "404 pre-check saves nothing to discard");
});

test("404/HTML with no Export option never triggers the five-failure stop, while real Export-fallback errors and HTTP 500 still do", async () => {
  const NOT_FOUND = { ok: false, noAcsm: true, item: { mime: "text/html", fileSize: -1, finalUrl: "https://books.google.com/books/download/x", status: 404 } };
  const ids = Array.from({ length: 8 }, (_, i) => book(`p${i}`));
  const h404 = harness({
    library: { purchase: ids, family: [book("f1")] },
    acsm: (id) => (id === "f1" ? { ok: true, item: ACSM } : NOT_FOUND),
    upload: () => ({ press: { ok: false, noExportLabel: true, reason: "no Export" }, item: null }),
  });
  const r404 = await runExport(h404.deps);
  assert.equal(r404.ended, "done", "eight 404/HTML books with no Export option must not trip the signed-out safety stop");
  assert.equal(r404.state.f1.status, "downloaded", "later kinds still run");
  assert.equal(r404.notes.length, 1, "one advisory note warns when noExportLabel repeats on purchase fallbacks");
  assert.match(r404.notes[0], /5 Export-button books in a row had no Export menu item/);

  const hFallbackFail = harness({
    library: { purchase: ids, family: [book("f1")] },
    acsm: (id) => (id === "f1" ? { ok: true, item: ACSM } : NOT_FOUND),
    upload: () => ({ press: { ok: true }, item: { state: "interrupted", filename: "x.epub" } }),
  });
  const rFallbackFail = await runExport(hFallbackFail.deps);
  assert.equal(rFallbackFail.ended, "fails", "five interrupted Export fallbacks in a row still trip the safety stop");
  assert.equal(Object.keys(rFallbackFail.state).length, MAX_FAILS_IN_A_ROW);

  const h500 = harness({
    library: { purchase: ids, family: [book("f1")] },
    acsm: () => ({ ok: false, item: { mime: "text/html", fileSize: -1, finalUrl: "https://books.google.com/books/download/x", status: 500 } }),
  });
  const r500 = await runExport(h500.deps);
  assert.equal(r500.ended, "fails", "real HTTP 500 errors still trigger the safety stop");
  assert.equal(Object.keys(r500.state).length, MAX_FAILS_IN_A_ROW);
  assert.deepEqual(h500.log.pressed, [], "HTTP 500 does not fall back to Export UI");
});

test("isolated unsure Export timeouts continue with ?id= guard, skip uploads (no ?id=), and cut only that kind after MAX_EXPORT_UNSURE_IN_A_ROW in a row", async () => {
  const NOT_FOUND = { ok: false, noAcsm: true, item: { mime: "text/html", fileSize: -1, finalUrl: "https://books.google.com/books/download/x", status: 404 } };

  // 1 unsure followed by a successful Export resets the streak and skips uploads (no ?id= guard)
  const hOne = harness({
    library: { purchase: [book("p1"), book("p2"), book("p3")], upload: [book("u1")] },
    kinds: ["purchase", "upload"],
    acsm: (id) => (id === "p3" ? { ok: true, item: ACSM } : NOT_FOUND),
    upload: (id) => (id === "p1"
      ? { press: { ok: true }, item: null }
      : { press: { ok: true }, item: { state: "complete", filename: `/d/Play Books/${id}.epub`, mime: "application/epub+zip", fileSize: 5000 } }),
  });
  const rOne = await runExport(hOne.deps);
  assert.equal(rOne.ended, "upload-unsure");
  assert.deepEqual(hOne.log.pressed, ["p1", "p2"]);
  assert.equal(rOne.state.p1.status, "failed");
  assert.equal(rOne.state.p2.status, "downloaded");
  assert.equal(rOne.state.p3.status, "downloaded");
  assert.equal(rOne.state.u1, undefined, "uploads are skipped after an earlier unsure purchase Export because uploads lack ?id=");

  // MAX_EXPORT_UNSURE_IN_A_ROW (3) in a row cuts remaining purchase Exports and skips uploads (no ?id=), while family still tries ?id=-guarded Exports
  const hStreak = harness({
    library: {
      purchase: [book("p1"), book("p2"), book("p3"), book("p4"), book("p5")],
      upload: [book("u1")],
      family: [book("f1")],
    },
    acsm: (id) => (id === "p5" ? { ok: true, item: ACSM } : NOT_FOUND),
    upload: (id) => (id.startsWith("p")
      ? { press: { ok: true }, item: null }
      : { press: { ok: true }, item: { state: "complete", filename: `/d/Play Books/${id}.epub`, mime: "application/epub+zip", fileSize: 5000 } }),
  });
  const rStreak = await runExport(hStreak.deps);
  assert.equal(rStreak.ended, "export-and-upload-unsure");
  assert.deepEqual(hStreak.log.pressed, ["p1", "p2", "p3", "f1"],
    "cuts purchase Export after 3 unsure in a row and skips uploads, while family still tries ?id=-guarded Exports");
  assert.match(rStreak.state.p4.error, /Export button skipped after earlier unsure downloads/);
  assert.equal(rStreak.state.p5.status, "downloaded", "normal ACSM purchase still runs");
  assert.equal(rStreak.state.u1, undefined, "uploads are skipped once requireExportId is active");
  assert.equal(rStreak.state.f1.status, "downloaded", "family Exports still run with ?id= guard");
  assert.match(summary(rStreak), /^Finished, except the uploads and some Export-button books\..*3 Export-button books in a row in purchases/);
});

test("Export tab navigation recovers the library tab on non-auth pages, cuts Exports on CAPTCHA, and stops on sign-in", async () => {
  const NOT_FOUND = { ok: false, noAcsm: true, item: { mime: "text/html", fileSize: -1, finalUrl: "https://books.google.com/books/download/x", status: 404 } };

  // Navigation to another page (e.g. books.google.com error, hidden non-permitted URL, or chrome-error) logs safely, recovers tab, and keeps going
  const hNav = harness({
    library: { purchase: [book("p1"), book("p2"), book("p3"), book("p4")], upload: [book("u1")] },
    kinds: ["purchase", "upload"],
    acsm: () => NOT_FOUND,
    upload: (id) => {
      if (id === "p1") return { press: { ok: true }, item: { noDownload: true, navigatedTo: "https://books.google.com/err/page?token=secret" } };
      if (id === "p2") return { press: { ok: false, navigatedAway: true }, item: null };
      if (id === "p3") return { press: { ok: false, navigatedTo: "chrome-error://chromewebdata/" }, item: null };
      return { press: { ok: true }, item: { state: "complete", filename: `/d/Play Books/${id}.epub`, mime: "application/epub+zip", fileSize: 5000 } };
    },
  });
  const rNav = await runExport(hNav.deps);
  assert.equal(rNav.ended, "done");
  assert.deepEqual(hNav.log.recovered, ["purchase", "purchase", "purchase"], "recovers the purchase filter tab after each navigation");
  assert.match(rNav.state.p1.error, /Export opened a page \(books\.google\.com\/err\/page\) instead of starting a download/);
  assert.doesNotMatch(rNav.state.p1.error, /secret/, "never logs query strings");
  assert.match(rNav.state.p2.error, /Export opened another page \(outside Play Books\) instead of starting a download/);
  assert.match(rNav.state.p3.error, /Export opened a page \(chrome-error:\/\/chromewebdata\/\) instead of starting a download/);
  assert.equal(rNav.state.p4.status, "downloaded", "subsequent DRM-free purchase still downloads after recovery");
  assert.equal(rNav.state.u1.status, "downloaded", "uploads still run");

  // Consecutive non-download navigations cap at MAX_EXPORT_NAV_IN_A_ROW and skip wasted recovery on the capping book
  const navBooks = Array.from({ length: MAX_EXPORT_NAV_IN_A_ROW + 2 }, (_, i) => book(`n${i}`));
  const hNavCap = harness({
    library: { purchase: navBooks, family: [book("f1")] },
    kinds: ["purchase", "family"],
    acsm: (id) => (id === "f1" ? { ok: true, item: ACSM } : NOT_FOUND),
    upload: () => ({ press: { ok: true }, item: { noDownload: true, navigatedAway: true } }),
  });
  const rNavCap = await runExport(hNavCap.deps);
  assert.equal(rNavCap.ended, "export-unsure");
  assert.equal(hNavCap.log.pressed.length, MAX_EXPORT_NAV_IN_A_ROW);
  assert.equal(hNavCap.log.recovered.length, MAX_EXPORT_NAV_IN_A_ROW - 1, "skips wasted recovery once nav cap trips");
  assert.match(rNavCap.state[`n${MAX_EXPORT_NAV_IN_A_ROW}`].error, /Export button skipped after repeated non-download page navigations/);
  assert.equal(rNavCap.state.f1.status, "downloaded");

  // Navigation to Google verification (/sorry) immediately cuts all further Exports and uploads
  const hCap = harness({
    library: { purchase: [book("p1"), book("p2"), book("p3")], upload: [book("u1")] },
    kinds: ["purchase", "upload"],
    acsm: (id) => (id === "p3" ? { ok: true, item: ACSM } : NOT_FOUND),
    upload: () => ({ press: { ok: true }, item: { noDownload: true, navigatedTo: "https://www.google.com/sorry/index?continue=secret" } }),
  });
  const rCap = await runExport(hCap.deps);
  assert.equal(rCap.ended, "export-and-upload-unsure");
  assert.deepEqual(hCap.log.pressed, ["p1"], "never hammers a Google verification page");
  assert.deepEqual(hCap.log.recovered, [], "leaves verification page undisturbed");
  assert.match(rCap.state.p1.error, /Google verification page \(www\.google\.com\/sorry\/index\)/);
  assert.match(rCap.state.p2.error, /skipped after a Google verification page/);
  assert.equal(rCap.state.p3.status, "downloaded", "ACSM downloads still finish");
  assert.deepEqual(hCap.log.listed, ["purchase"], "uploads skipped when global captcha cut is active");

  // Navigation to accounts.google.com stops the run immediately as signed-out
  const hAuth = harness({
    library: { purchase: [book("p1"), book("p2")] },
    kinds: ["purchase"],
    acsm: () => NOT_FOUND,
    upload: () => ({ press: { ok: true }, item: { noDownload: true, navigatedTo: "https://accounts.google.com/ServiceLogin?continue=x" } }),
  });
  const rAuth = await runExport(hAuth.deps);
  assert.equal(rAuth.ended, "signed-out");
  assert.deepEqual(hAuth.log.pressed, ["p1"]);
  assert.match(rAuth.state.p1.error, /Export redirected to sign-in \(accounts\.google\.com\/ServiceLogin\)/);
  assert.match(summary(rAuth), /^Stopped: Play Books redirected to sign-in/);

  // Unmatched Google download host and mismatched volume id diagnostics surface in failure error
  const hHost = harness({
    library: { purchase: [book("p1"), book("p2")] },
    kinds: ["purchase"],
    acsm: () => NOT_FOUND,
    upload: (id) => (id === "p1"
      ? { press: { ok: true }, item: { noDownload: true, unmatchedHosts: ["storage.googleapis.com"] } }
      : { press: { ok: true }, item: { noDownload: true, mismatchedId: "otherVol" } }),
  });
  const rHost = await runExport(hHost.deps);
  assert.match(rHost.state.p1.error, /no Play Books download started after Export \(saw download from storage\.googleapis\.com\)/);
  assert.match(rHost.state.p2.error, /no matching Play Books download started after Export \(saw download for another book id otherVol; Chrome may have saved it in your Downloads folder\)/);

  // Failed tab recovery cuts further Exports in that kind cleanly without crashing the run
  const hRecFail = harness({
    library: { purchase: [book("p1"), book("p2"), book("p3")] },
    kinds: ["purchase"],
    acsm: (id) => (id === "p3" ? { ok: true, item: ACSM } : NOT_FOUND),
    upload: () => ({ press: { ok: true }, item: { noDownload: true, navigatedTo: "https://books.googleusercontent.com/err" } }),
    recoverTab: async () => { throw new Error("tab closed"); },
  });
  const rRecFail = await runExport(hRecFail.deps);
  assert.equal(rRecFail.ended, "export-unsure");
  assert.deepEqual(hRecFail.log.pressed, ["p1"]);
  assert.match(rRecFail.state.p2.error, /skipped after earlier unsure downloads/);
  assert.equal(rRecFail.state.p3.status, "downloaded");
  assert.match(summary(rRecFail), /Couldn't return the Play Books tab to purchases \(tab closed\)/);
});

test("same-run deduplication skips books already seen in purchases when family lists them, and preserves kind=purchase across runs", async () => {
  let clockMs = Date.parse("2026-12-14T05:00:00.000Z");
  const NOT_FOUND = { ok: false, noAcsm: true, item: { mime: "text/html", fileSize: -1, finalUrl: "https://books.google.com/books/download/x", status: 404 } };

  // Shared purchase (s1) downloaded at 05:00 expires by 06:00 when family runs, plus shared failed book (s2)
  // and already-done prior plain book (s3): none should be re-run or overwritten to kind=family
  const stored = {
    s3: { id: "s3", title: "Already Plain", author: "", kind: "plain", source: "purchase", format: "epub", status: "downloaded", at: "2020-01-01T00:00:00.000Z" },
  };
  const h = harness({
    library: {
      purchase: [book("s1"), book("s2"), book("s3"), book("pOnly")],
      family: [book("s1"), book("s2"), book("s3"), book("fOnly")],
    },
    kinds: ["purchase", "family"],
    stored,
    redownloadExpired: true,
    now: () => new Date(clockMs).toISOString(),
    acsm: (id) => (id === "s2" ? NOT_FOUND : { ok: true, item: ACSM, expiresAt: new Date(clockMs + 15 * 60 * 1000).toISOString() }),
    upload: () => ({ press: { ok: false, noExportLabel: true, reason: "no Export" }, item: null }),
  });
  const origList = h.deps.listBooks;
  h.deps.listBooks = async (kind) => {
    if (kind === "family") clockMs += 60 * 60 * 1000; // 1 hour later — s1's ACSM is now expired
    return origList(kind);
  };
  const r = await runExport(h.deps);
  assert.equal(r.ended, "done");
  assert.deepEqual(h.log.downloads.map((d) => new URL(d.url).searchParams.get("id")), ["s1", "s2", "s2", "pOnly", "fOnly"],
    "s1 and s2 are never re-downloaded or retried in family during the same run");
  assert.equal(r.thisRun.downloaded, 3);
  assert.equal(r.thisRun.failed, 1);
  assert.equal(r.thisRun.skipped, 1, "s3 counted as skipped once, not double-counted in family");
  assert.equal(r.thisRun.duplicates, 3, "3 overlapping IDs deduplicated");
  assert.equal(r.state.s1.kind, "purchase", "shared downloaded purchase keeps kind=purchase");
  assert.equal(r.state.s2.kind, "purchase", "shared failed purchase keeps kind=purchase");
  assert.equal(r.state.fOnly.kind, "family");
  assert.match(summary(r), /Listed 4 purchases, 4 family-shared books \(3 also in an earlier filter\)\./);

  // Cross-run: a family-only run refreshing an expired purchase preserves kind=purchase (and source=purchase for plain)
  const crossStored = {
    s1: { id: "s1", title: "Owned", author: "", kind: "purchase", format: "acsm-epub", status: "downloaded", at: "2026-12-14T03:00:00.000Z", expiresAt: "2026-12-14T03:15:00.000Z" },
    s2: { id: "s2", title: "Owned Plain", author: "", kind: "purchase", format: null, status: "failed", error: "old" },
  };
  const hCross = harness({
    library: { family: [book("s1"), book("s2"), book("fNew")] },
    kinds: ["family"],
    stored: crossStored,
    redownloadExpired: true,
    now: () => "2026-12-14T05:00:00.000Z",
    acsm: (id) => (id === "s2" ? NOT_FOUND : { ok: true, item: ACSM, expiresAt: "2026-12-14T05:15:00.000Z" }),
    upload: () => ({ press: { ok: true }, item: { state: "complete", filename: "/d/Play Books/s2.epub", mime: "application/epub+zip", fileSize: 5000 } }),
  });
  const rCross = await runExport(hCross.deps);
  assert.equal(rCross.state.s1.kind, "purchase", "family-only refresh keeps kind=purchase");
  assert.deepEqual([rCross.state.s2.kind, rCross.state.s2.source], ["plain", "purchase"], "family-only plain fallback preserves source=purchase");
  assert.equal(rCross.state.fNew.kind, "family");
});

test("a DRM-free family book saved via Export preserves source: family alongside kind: plain", async () => {
  const NOT_FOUND = { ok: false, noAcsm: true, item: { mime: "text/html", fileSize: -1, finalUrl: "https://books.google.com/books/download/f1.acsm", status: 404 } };
  const h = harness({
    library: { family: [book("f1")] },
    kinds: ["family"],
    acsm: () => NOT_FOUND,
    upload: () => ({ press: { ok: true }, item: { state: "complete", filename: "/d/Play Books/f1 (f1).epub", mime: "application/epub+zip", fileSize: 5000 } }),
  });
  const r = await runExport(h.deps);
  assert.deepEqual([r.state.f1.status, r.state.f1.kind, r.state.f1.source, r.state.f1.format], ["downloaded", "plain", "family", "epub"]);
});

test("an off-host non-ACSM 200 response describes the non-ACSM answer, stops the book, and counts toward the streak", async () => {
  const ids = Array.from({ length: 6 }, (_, i) => book(`p${i}`));
  const OFF_HTML = { ok: false, noAcsm: false, notAcsm: true, item: { mime: "text/html", fileSize: 5000, finalUrl: "https://accounts.google.com/ServiceLogin", status: 200 } };
  const h = harness({ library: { purchase: ids }, kinds: ["purchase"], acsm: () => OFF_HTML });
  const r = await runExport(h.deps);
  assert.equal(r.ended, "fails");
  assert.equal(Object.keys(r.state).length, MAX_FAILS_IN_A_ROW);
  assert.equal(h.log.downloads.length, MAX_FAILS_IN_A_ROW, "does not fall back to PDF");
  assert.equal(r.state.p0.error, "epub: Play Books answered with no ACSM (text/html, 5000 bytes, from accounts.google.com)");
});

test("a Chrome-refused ACSM download says Chrome refused it without falling back to PDF", async () => {
  const h = harness({ library: { purchase: [book("p1")] }, kinds: ["purchase"], acsm: () => ({ ok: false, item: null, noWord: false, refused: true }) });
  const r = await runExport(h.deps);
  assert.equal(h.log.downloads.length, 1);
  assert.equal(r.state.p1.error, "epub: Chrome refused the download");
});

test("an upload in an unknown UI language stops uploads only with a note naming the language, never the five-fail stop", async () => {
  const uploads = Array.from({ length: 8 }, (_, i) => book(`u${i}`));
  const h = harness({
    library: { upload: uploads, family: [book("f1")] },
    kinds: ["upload", "family"],
    upload: () => ({ press: { ok: false, noExportLabel: true, unknownLang: true, lang: "fr", reason: 'no menu item reads as Export in a language Leket knows (the last reads "Exporter")' }, item: null }),
  });
  const r = await runExport(h.deps);
  assert.equal(r.ended, "upload-unsure");
  assert.deepEqual(h.log.pressed, ["u0"], "stops after the first upload");
  assert.equal(r.state.f1.status, "downloaded", "family ACSM still runs");
  assert.match(summary(r), /^Finished, except the uploads\..*language Leket doesn't know \(fr\).*switch Play Books to English or Hebrew/);
});

test("an unknown UI language on a DRM-free purchase cuts Export fallbacks and uploads while ACSM books still run", async () => {
  const NOT_FOUND = { ok: false, noAcsm: true, item: { mime: "text/html", fileSize: -1, finalUrl: "https://books.google.com/books/download/x", status: 404 } };
  const h = harness({
    library: { purchase: [book("p1"), book("p2"), book("p3")], upload: [book("u1")] },
    kinds: ["purchase", "upload"],
    acsm: (id) => (id === "p3" ? { ok: true, item: ACSM } : NOT_FOUND),
    upload: () => ({ press: { ok: false, noExportLabel: true, unknownLang: true, lang: "de", reason: 'no menu item reads as Export' }, item: null }),
  });
  const r = await runExport(h.deps);
  assert.equal(r.ended, "export-and-upload-unsure");
  assert.deepEqual(h.log.pressed, ["p1"]);
  assert.match(r.state.p2.error, /skipped after an earlier unknown UI language/);
  assert.equal(r.state.p3.status, "downloaded");
  assert.match(summary(r), /^Finished, except the uploads and some Export-button books\..*language Leket doesn't know \(de\)/);
});

test("noExportLabel on uploads never trips the signed-out stop, and cuts uploads after MAX_NO_EXPORT_IN_A_ROW in a row", async () => {
  const uploads = Array.from({ length: 8 }, (_, i) => book(`u${i}`));
  const h = harness({
    library: { upload: uploads, family: [book("f1")] },
    kinds: ["upload", "family"],
    upload: () => ({ press: { ok: false, noExportLabel: true, reason: "no Export" }, item: null }),
  });
  const r = await runExport(h.deps);
  assert.equal(r.ended, "upload-unsure");
  assert.equal(h.log.pressed.length, MAX_NO_EXPORT_IN_A_ROW);
  assert.equal(r.state.f1.status, "downloaded", "later kinds still run");
  assert.match(summary(r), /^Finished, except the uploads\..*5 uploads in a row/);
});

test("purchases and family books with no Export in their menu are recorded no-export, not failed, and tried again next run", async () => {
  const NOT_FOUND = { ok: false, noAcsm: true, item: { mime: "text/html", fileSize: -1, finalUrl: "https://books.google.com/books/download/x", status: 404 } };
  const press = { ok: false, noExportLabel: true, notOffered: true, lang: "he", reason: "the book's menu has no Export" };
  const library = {
    purchase: Array.from({ length: 6 }, (_, i) => book(`p${i}`)),
    family: [book("f1"), book("f2")],
  };
  const h = harness({ library, kinds: ["purchase", "family"], acsm: () => NOT_FOUND, upload: () => ({ press, item: null }) });
  const r = await runExport(h.deps);
  assert.equal(r.ended, "done");
  assert.equal(r.thisRun.failed, 0);
  assert.equal(r.thisRun["no-export"], 8);
  assert.deepEqual([r.state.p0.status, r.state.f1.status, r.state.f1.kind], ["no-export", "no-export", "family"]);
  assert.match(r.state.p0.error, /the book's menu has no Export/);
  assert.deepEqual(r.notes, [], "no advice to switch the language: it is known");
  assert.match(summary(r), /^Finished\. This run: 0 books saved, 8 with no Export in Play Books\..*Leket can't save it.*In all: 0 of 8 books saved\.$/);

  const again = harness({ library, kinds: ["purchase"], stored: r.state, acsm: () => NOT_FOUND });
  const r2 = await runExport(again.deps);
  assert.equal(r2.state.p0.status, "downloaded", "a book Play Books now offers Export for is saved");
  assert.equal(r2.state.p0.error, undefined);
  assert.doesNotMatch(summary(r2), /no Export/);
});

test("a book behind Google's per-book CAPTCHA is recorded captcha, and only look-alike scanned books go unpressed after it", async () => {
  const NOT_FOUND = { ok: false, noAcsm: true, item: { mime: "text/html", fileSize: -1, finalUrl: "https://books.google.com/books/download/x", status: 404 } };
  const WALL = { press: { ok: true }, item: { noDownload: true, navigatedTo: "https://books.google.com/books/download/A_Title.epub?id=x&capid=secret" } };
  const FILE = { press: { ok: true }, item: { state: "complete", filename: "/d/Play Books/b.epub", mime: "application/epub+zip", fileSize: 5000 } };
  const [scanFirst, scan1, scan2, scanFam] = ["aaaaAAAAYAAJ", "bbbbAAAAYAAJ", "ccccAAAAMAAJ", "ddddAAAAIAAJ"];
  const [paid, other] = ["eeeeBQAAQBAJ", "ffffffffEnIC"];
  const library = { purchase: [scanFirst, scan1, other, paid, scan2].map((id) => book(id)), upload: [book("u1")], family: [book(scanFam)] };
  const h = harness({ library, kinds: ["purchase", "upload", "family"], acsm: () => NOT_FOUND, upload: (id) => ([scanFirst, other].includes(id) ? WALL : FILE) });
  const r = await runExport(h.deps);
  assert.equal(r.ended, "done");
  assert.deepEqual(h.log.pressed, [scanFirst, other, paid, "u1"], "scanned books after the first are not pressed; everything else still is");
  assert.deepEqual(h.log.recovered, ["purchase", "purchase"], "the library comes back after each CAPTCHA page, and only then");
  assert.deepEqual([scanFirst, scan1, other, scan2, scanFam].map((id) => r.state[id].status), Array(5).fill("captcha"));
  assert.equal(r.state[scanFam].kind, "family");
  assert.deepEqual([r.state[paid].status, r.state.u1.status], ["downloaded", "downloaded"]);
  assert.match(r.state[scanFirst].error, /asks for a CAPTCHA before this book's file \(books\.google\.com\/books\/download\/A_Title\.epub\)/);
  assert.doesNotMatch(r.state[scanFirst].error, /secret/, "never logs query strings");
  assert.match(r.state[scan1].error, /Export not pressed: Google asked for a CAPTCHA/);
  assert.equal(r.thisRun.failed, 0);
  assert.equal(r.thisRun.captcha, 5);
  assert.match(summary(r), /^Finished\. This run: 2 books saved, 5 behind a Google CAPTCHA\..*press Export on it in Play Books yourself.*In all: 2 of 7 books saved\.$/);

  // the next run tries again, and a scanned book Google hands over without one is saved
  const again = harness({ library, kinds: ["purchase"], stored: r.state, acsm: () => NOT_FOUND, upload: () => FILE });
  const r2 = await runExport(again.deps);
  assert.deepEqual([scanFirst, scan1, scan2].map((id) => r2.state[id].status), Array(3).fill("downloaded"));
  assert.doesNotMatch(summary(r2), /CAPTCHA/);
});

test("an upload that opens the CAPTCHA page stays a failure and stops the uploads", async () => {
  const h = harness({ library: { upload: [book("u1"), book("u2")] }, kinds: ["upload"], upload: () => ({ press: { ok: true }, item: { noDownload: true, navigatedTo: "https://books.google.com/books/download/A.epub" } }) });
  const r = await runExport(h.deps);
  assert.equal(r.ended, "upload-unsure");
  assert.deepEqual(h.log.pressed, ["u1"]);
  assert.equal(r.state.u1.status, "failed");
});

test("an upload with no Export in its menu stays a failure and still cuts uploads", async () => {
  const uploads = Array.from({ length: 8 }, (_, i) => book(`u${i}`));
  const h = harness({ library: { upload: uploads }, kinds: ["upload"], upload: () => ({ press: { ok: false, noExportLabel: true, notOffered: true, lang: "en", reason: "no Export" }, item: null }) });
  const r = await runExport(h.deps);
  assert.equal(r.ended, "upload-unsure");
  assert.equal(r.state.u0.status, "failed");
  assert.equal(r.thisRun.failed, MAX_NO_EXPORT_IN_A_ROW);
});

test("ACSM expiresAt is stored on acsm-* entries and opt-in redownloadExpired refreshes only expired ACSMs", async () => {
  const NOW = "2026-12-14T05:00:00.000Z";
  const FRESH_EXP = "2026-12-14T06:00:00.000Z";
  const stored = {
    exp1: { id: "exp1", title: "Expired Explicit", author: "", kind: "purchase", format: "acsm-epub", status: "downloaded", at: "2026-12-14T03:00:00.000Z", expiresAt: "2026-12-14T04:00:00.000Z" },
    exp2: { id: "exp2", title: "Expired Legacy", author: "", kind: "purchase", format: "acsm-pdf", status: "downloaded", at: "2026-12-14T03:30:00.000Z" },
    live: { id: "live", title: "Still Valid", author: "", kind: "purchase", format: "acsm-epub", status: "downloaded", at: "2026-12-14T03:00:00.000Z", expiresAt: "2026-12-14T05:30:00.000Z" },
    plain1: { id: "plain1", title: "Plain Book", author: "", kind: "plain", source: "purchase", format: "epub", status: "downloaded", at: "2020-01-01T00:00:00.000Z" },
    fail1: { id: "fail1", title: "Failed Book", author: "", kind: "purchase", format: null, status: "failed", error: "old" },
    u1: { id: "u1", title: "Upload", author: "", kind: "upload", format: "pdf", status: "downloaded", at: "2020-01-01T00:00:00.000Z" },
  };
  const library = {
    purchase: [book("exp1"), book("exp2"), book("live"), book("plain1"), book("fail1"), book("new1")],
    upload: [book("u1")],
  };

  // off by default: expired ACSMs stay skipped
  const hOff = harness({
    library,
    kinds: ["purchase", "upload"],
    stored,
    now: () => NOW,
    acsm: () => ({ ok: true, item: ACSM, expiresAt: FRESH_EXP }),
  });
  const rOff = await runExport(hOff.deps);
  assert.deepEqual(hOff.log.downloads.map((d) => new URL(d.url).searchParams.get("id")), ["new1", "fail1"]);
  assert.equal(rOff.thisRun.skipped, 5);
  assert.equal(rOff.state.new1.expiresAt, FRESH_EXP);

  // opted in: fresh first, then expired ACSMs, then prior failures; unexpired/plain/uploads stay skipped
  const hOn = harness({
    library,
    kinds: ["purchase", "upload"],
    stored,
    redownloadExpired: true,
    now: () => NOW,
    acsm: () => ({ ok: true, item: ACSM, expiresAt: FRESH_EXP }),
  });
  const rOn = await runExport(hOn.deps);
  assert.deepEqual(hOn.log.downloads.map((d) => new URL(d.url).searchParams.get("id")), ["new1", "exp1", "exp2", "fail1"]);
  assert.equal(hOn.log.pressed.length, 0, "uploads are never re-downloaded by redownloadExpired");
  assert.equal(rOn.thisRun.skipped, 3, "live ACSM, plain purchase, and upload stayed skipped");
  assert.equal(rOn.state.exp1.expiresAt, FRESH_EXP);
  assert.equal(rOn.state.exp2.expiresAt, FRESH_EXP);
  assert.equal(rOn.state.plain1.expiresAt, undefined);

  // failures while re-downloading expired ACSMs still count toward MAX_FAILS_IN_A_ROW
  const expiredBooks = Array.from({ length: 8 }, (_, i) => book(`e${i}`));
  const expiredStored = Object.fromEntries(expiredBooks.map((b) => [b.id, {
    id: b.id, title: b.title, author: "", kind: "purchase", format: "acsm-epub", status: "downloaded",
    at: "2026-12-14T03:00:00.000Z", expiresAt: "2026-12-14T04:00:00.000Z",
  }]));
  const hFail = harness({
    library: { purchase: expiredBooks },
    kinds: ["purchase"],
    stored: expiredStored,
    redownloadExpired: true,
    now: () => NOW,
    acsm: () => ({ ok: false, item: null }),
  });
  const rFail = await runExport(hFail.deps);
  assert.equal(rFail.ended, "fails");
  assert.equal(hFail.log.downloads.length, MAX_FAILS_IN_A_ROW);
  assert.equal(rFail.state.e0.status, "failed", "a failed re-download replaces the prior expired record so the next run retries it");
  assert.equal(rFail.state.e0.format, null);
  assert.equal(rFail.state.e0.expiresAt, undefined);
  assert.equal(rFail.state.e5.status, "downloaded", "unreached expired books keep their prior record");
  assert.equal(rFail.state.e5.expiresAt, "2026-12-14T04:00:00.000Z");
});

test("an expired ACSM that now 404s on both formats falls back to Export UI and saves as kind plain", async () => {
  const NOT_FOUND = { ok: false, noAcsm: true, item: { mime: "text/html", fileSize: -1, finalUrl: "https://books.google.com/books/download/exp1.acsm", status: 404 } };
  const stored = {
    exp1: { id: "exp1", title: "Was DRM", author: "", kind: "purchase", format: "acsm-epub", status: "downloaded", at: "2026-12-14T03:00:00.000Z", expiresAt: "2026-12-14T04:00:00.000Z" },
  };
  const h = harness({
    library: { purchase: [book("exp1")] },
    kinds: ["purchase"],
    stored,
    redownloadExpired: true,
    now: () => "2026-12-14T05:00:00.000Z",
    acsm: () => NOT_FOUND,
    upload: () => ({ press: { ok: true }, item: { state: "complete", filename: "/d/Play Books/Was DRM (exp1).epub", mime: "application/epub+zip", fileSize: 50000 } }),
  });
  const r = await runExport(h.deps);
  assert.equal(r.ended, "done");
  assert.deepEqual(h.log.pressed, ["exp1"]);
  assert.deepEqual(
    [r.state.exp1.status, r.state.exp1.kind, r.state.exp1.source, r.state.exp1.format, r.state.exp1.expiresAt],
    ["downloaded", "plain", "purchase", "epub", undefined],
  );
});

test("noExportInARow on purchases tracks Export-button attempts across ACSM books and resets on any non-noExportLabel Export attempt", async () => {
  const NOT_FOUND = { ok: false, noAcsm: true, item: { mime: "text/html", fileSize: -1, finalUrl: "https://books.google.com/books/download/x", status: 404 } };

  // 5 Export-button books with ACSM books in between still fire the Export-button note
  const mixed = [book("e1"), book("a1"), book("e2"), book("e3"), book("a2"), book("e4"), book("e5")];
  const hMixed = harness({
    library: { purchase: mixed },
    kinds: ["purchase"],
    acsm: (id) => (id.startsWith("a") ? { ok: true, item: ACSM } : NOT_FOUND),
    upload: () => ({ press: { ok: false, noExportLabel: true, reason: "no Export" }, item: null }),
  });
  const rMixed = await runExport(hMixed.deps);
  assert.equal(rMixed.ended, "done");
  assert.equal(rMixed.notes.length, 1);
  assert.match(rMixed.notes[0], /5 Export-button books in a row had no Export menu item/);

  // An Export-button attempt that found Export (even if the download was interrupted) resets the streak
  const resetSeq = [book("e1"), book("e2"), book("e3"), book("e4"), book("okLabel"), book("e5"), book("e6"), book("e7"), book("e8")];
  const hReset = harness({
    library: { purchase: resetSeq },
    kinds: ["purchase"],
    acsm: () => NOT_FOUND,
    upload: (id) => (id === "okLabel"
      ? { press: { ok: true }, item: { state: "interrupted", filename: "x.epub" } }
      : { press: { ok: false, noExportLabel: true, reason: "no Export" }, item: null }),
  });
  const rReset = await runExport(hReset.deps);
  assert.equal(rReset.ended, "done");
  assert.equal(rReset.notes.length, 0, "an Export attempt whose label worked resets noExportInARow");
});

test("ACSM downloads use acsmPauseMs (default 12s); plain exports, uploads, failures, and 0s pace use PAUSE_MS; limit/stop skip trailing pause", async () => {
  const NOT_FOUND = { ok: false, noAcsm: true, item: { mime: "text/html", fileSize: -1, finalUrl: "https://books.google.com/books/download/x", status: 404 } };

  // default 12s after ACSM downloads; PAUSE_MS after plain fallback, failure, and upload
  const h = harness({
    library: {
      purchase: [book("acsm1"), book("plain1"), book("fail1"), book("acsm2")],
      upload: [book("u1"), book("u2")],
    },
    kinds: ["purchase", "upload"],
    acsm: (id) => {
      if (id === "plain1") return NOT_FOUND;
      if (id === "fail1") return { ok: false, item: null };
      return { ok: true, item: ACSM };
    },
    upload: () => ({ press: { ok: true }, item: { state: "complete", filename: "b.epub", mime: "application/epub+zip" } }),
  });
  const r = await runExport(h.deps);
  assert.equal(r.ended, "done");
  assert.equal(DEFAULT_ACSM_PAUSE_MS, 12000);
  // purchase gaps: after acsm1 (12s), after plain1 (1.5s), after fail1 (1.5s), none after acsm2;
  // upload gaps: after u1 (1.5s), none after u2
  assert.deepEqual(h.log.pauses, [DEFAULT_ACSM_PAUSE_MS, PAUSE_MS, PAUSE_MS, PAUSE_MS]);
  assert.ok(h.log.said.some((s) => /purchases: 1 of 4 — saved; 1 saved this run — waiting 12s before the next book/.test(s)));

  // custom pace (20s) and 0s pace (falls back to PAUSE_MS without waiting line)
  const h20 = harness({ library: { purchase: [book("p1"), book("p2")] }, kinds: ["purchase"], acsmPauseMs: 20000 });
  await runExport(h20.deps);
  assert.deepEqual(h20.log.pauses, [20000]);

  const h0 = harness({ library: { purchase: [book("p1"), book("p2")] }, kinds: ["purchase"], acsmPauseMs: 0 });
  await runExport(h0.deps);
  assert.deepEqual(h0.log.pauses, [PAUSE_MS]);
  assert.ok(!h0.log.said.some((s) => /waiting \d+s/.test(s)));

  // hitting limit or Stop skips the trailing pause after the last handled book
  const hLim = harness({ library: { purchase: [book("p1"), book("p2"), book("p3")] }, kinds: ["purchase"], limit: 2 });
  const rLim = await runExport(hLim.deps);
  assert.equal(rLim.ended, "limit");
  assert.deepEqual(hLim.log.pauses, [DEFAULT_ACSM_PAUSE_MS], "only pauses between p1 and p2, not after p2 hits limit");

  const hStop = harness({ library: { purchase: [book("p1"), book("p2"), book("p3")] }, kinds: ["purchase"], stopAfter: 1 });
  const rStop = await runExport(hStop.deps);
  assert.equal(rStop.ended, "stopped");
  assert.deepEqual(hStop.log.pauses, [], "no trailing pause after Stop");

  // ACSM pacing carries across kind boundary (purchase ACSM -> family ACSM)
  const hCross = harness({ library: { purchase: [book("p1")], family: [book("f1")] }, kinds: ["purchase", "family"] });
  const rCross = await runExport(hCross.deps);
  assert.equal(rCross.ended, "done");
  assert.deepEqual(hCross.log.pauses, [DEFAULT_ACSM_PAUSE_MS], "pauses before family's first book after purchase ended on ACSM");

  // Cross-kind ACSM gap subtracts time already spent in listBooks when now() returns ISO timestamps
  let clockMs = Date.parse("2026-12-14T05:00:00.000Z");
  const hSub = harness({
    library: { purchase: [book("p1")], family: [book("f1")] },
    kinds: ["purchase", "family"],
    now: () => new Date(clockMs).toISOString(),
  });
  const origList = hSub.deps.listBooks;
  hSub.deps.listBooks = async (kind) => {
    if (kind === "family") clockMs += 5000;
    return origList(kind);
  };
  await runExport(hSub.deps);
  assert.deepEqual(hSub.log.pauses, [DEFAULT_ACSM_PAUSE_MS - 5000], "subtracts 5s spent listing family from 12s cross-kind gap");

  // When listBooks subtracts into (0, PAUSE_MS), runs a short silent pause without "Waiting Xs"
  let clockShortMs = Date.parse("2026-12-14T05:00:00.000Z");
  const hShort = harness({
    library: { purchase: [book("p1")], family: [book("f1")] },
    kinds: ["purchase", "family"],
    now: () => new Date(clockShortMs).toISOString(),
  });
  const origShortList = hShort.deps.listBooks;
  hShort.deps.listBooks = async (kind) => {
    if (kind === "family") clockShortMs += DEFAULT_ACSM_PAUSE_MS - 500;
    return origShortList(kind);
  };
  await runExport(hShort.deps);
  assert.deepEqual(hShort.log.pauses, [500], "runs remaining 500ms cross-kind pause silently");
  assert.ok(!hShort.log.said.some((s) => /Waiting \d+s before family/.test(s)), "no Waiting Xs line when remaining wait <= PAUSE_MS");

  // When listBooks already lasted at least the ACSM gap, no extra cross-kind pause runs
  let clockLongMs = Date.parse("2026-12-14T05:00:00.000Z");
  const hLong = harness({
    library: { purchase: [book("p1")], family: [book("f1")] },
    kinds: ["purchase", "family"],
    now: () => new Date(clockLongMs).toISOString(),
  });
  const origLongList = hLong.deps.listBooks;
  hLong.deps.listBooks = async (kind) => {
    if (kind === "family") clockLongMs += 15000;
    return origLongList(kind);
  };
  await runExport(hLong.deps);
  assert.deepEqual(hLong.log.pauses, [], "skips cross-kind pause when listBooks already exceeded acsmPauseMs");
});

test("progress and ACSM-wait status lines distinguish list position from running saved/failed counts", async () => {
  const h = harness({
    library: { purchase: [book("f1", "Fail 1"), book("f2", "Fail 2"), book("ok1", "Saved Book"), book("ok2", "Next Book")] },
    kinds: ["purchase"],
    acsm: (id) => (id.startsWith("f") ? { ok: false, item: null } : { ok: true, item: ACSM }),
  });
  const r = await runExport(h.deps);
  assert.equal(r.ended, "done");
  assert.ok(h.log.said.includes("purchases: 1 of 4 — Fail 1"), "first book omits empty tally");
  assert.ok(h.log.said.includes("purchases: 3 of 4 (0 saved this run, 2 failed) — Saved Book"), "active line shows running counts");
  assert.ok(h.log.said.includes("purchases: 3 of 4 — saved; 1 saved this run, 2 failed — waiting 12s before the next book…"),
    `wait line separates position from running tally (said: ${JSON.stringify(h.log.said)})`);
  assert.ok(h.log.said.includes("purchases: 4 of 4 (1 saved this run, 2 failed) — Next Book"));
});

test("a purchase whose direct ACSM URLs 404 but Export button returns an ACSM saves as acsm-* and gets ACSM pacing", async () => {
  const NOT_FOUND = { ok: false, noAcsm: true, item: { mime: "text/html", fileSize: -1, finalUrl: "https://books.google.com/books/download/x", status: 404 } };
  const acceptFlags = [];
  const h = harness({
    library: { purchase: [book("p1"), book("p2"), book("p3"), book("p4")], upload: [book("u1")] },
    kinds: ["purchase", "upload"],
    acsm: (id) => (id === "p4" ? { ok: true, item: ACSM } : NOT_FOUND),
    upload: (id) => ({
      p1: { press: { ok: true, format: "epub" }, item: { state: "complete", filename: "/d/Play Books/p1 (p1).acsm", mime: "application/vnd.adobe.adept+xml", fileSize: 953 } },
      p2: { press: { ok: true }, item: { state: "complete", filename: "/d/Play Books/p2 (p2).acsm", finalUrl: "https://books.google.com/books/download/book-pdf.acsm?id=p2", mime: "application/octet-stream", fileSize: 953 } },
      p3: { press: { ok: true }, item: { state: "complete", filename: "/d/Play Books/p3 (p3).acsm", originalFilename: "Title-pdf.acsm", finalUrl: "https://books.google.com/books/download?id=p3", mime: "application/vnd.adobe.adept+xml", fileSize: 953 } },
      u1: { press: { ok: true }, item: { state: "complete", filename: "/d/Play Books/u1 (u1).pdf", mime: "application/pdf", fileSize: 5000 } },
    })[id],
  });
  const origExport = h.deps.exportUpload;
  h.deps.exportUpload = (b, opts) => { acceptFlags.push([b.id, opts && opts.acceptAcsm]); return origExport(b, opts); };
  const r = await runExport(h.deps);
  assert.equal(r.ended, "done");
  assert.equal(h.log.discarded.length, 0, "Export-button ACSM is kept, not discarded");
  assert.deepEqual([r.state.p1.status, r.state.p1.kind, r.state.p1.format], ["downloaded", "purchase", "acsm-epub"]);
  assert.deepEqual([r.state.p2.status, r.state.p2.kind, r.state.p2.format], ["downloaded", "purchase", "acsm-pdf"]);
  assert.deepEqual([r.state.p3.status, r.state.p3.kind, r.state.p3.format], ["downloaded", "purchase", "acsm-pdf"]);
  assert.deepEqual(acceptFlags, [["p1", true], ["p2", true], ["p3", true], ["u1", false]]);
  assert.deepEqual(h.log.pauses, [DEFAULT_ACSM_PAUSE_MS, DEFAULT_ACSM_PAUSE_MS, DEFAULT_ACSM_PAUSE_MS], "Export-button ACSMs get ACSM pacing");
});

test("an untyped small octet-stream .download on the Export fallback path is kept via sizeKnownBook, not misclassified as an ACSM", async () => {
  const NOT_FOUND = { ok: false, noAcsm: true, item: { mime: "text/html", fileSize: -1, finalUrl: "https://books.google.com/books/download/x", status: 404 } };
  const h = harness({
    library: { purchase: [book("p1")] },
    kinds: ["purchase"],
    acsm: () => NOT_FOUND,
    upload: () => ({
      press: { ok: true },
      item: { state: "complete", filename: "/d/Play Books/p1 (p1).download", mime: "application/octet-stream", fileSize: 5000 },
    }),
  });
  const r = await runExport(h.deps);
  assert.equal(r.state.p1.status, "failed");
  assert.match(r.state.p1.error, /Export fallback: Chrome couldn't tell whether the download is a PDF or an EPUB .*kept as p1 \(p1\)\.download$/);
  assert.equal(h.log.discarded.length, 0, "non-empty untyped download is kept, not discarded");
});

test("pauseWithFallback falls back on injection failure or early return, skips fallback when capped, and honours Stop", async () => {
  const never = new Promise(() => {});

  // 1. Rejecting injectPause triggers onFallback and sleeps the full remaining ms locally
  {
    let clock = 1000;
    let fallbacks = 0;
    const sleeps = [];
    await pauseWithFallback(500, {
      injectPause: async () => { throw new Error("tab gone"); },
      stopWait: never,
      onFallback: () => { fallbacks += 1; },
      now: () => clock,
      sleep: async (ms) => { sleeps.push(ms); clock += ms; },
    });
    assert.equal(fallbacks, 1);
    assert.deepEqual(sleeps, [500]);
  }

  // 2. Early-returning uncapped injectPause triggers onFallback and finishes the remainder
  {
    let clock = 2000;
    let fallbacks = 0;
    const sleeps = [];
    await pauseWithFallback(500, {
      injectPause: async () => { clock += 20; return { waited: true, capped: false }; },
      stopWait: never,
      onFallback: () => { fallbacks += 1; },
      now: () => clock,
      sleep: async (ms) => { sleeps.push(ms); clock += ms; },
    });
    assert.equal(fallbacks, 1);
    assert.deepEqual(sleeps, [480]);
  }

  // 3. Capped (smoke) return skips local fallback and does not increment onFallback
  {
    let clock = 3000;
    let fallbacks = 0;
    const sleeps = [];
    await pauseWithFallback(12000, {
      injectPause: async () => { clock += 20; return { waited: true, capped: true }; },
      stopWait: never,
      onFallback: () => { fallbacks += 1; },
      now: () => clock,
      sleep: async (ms) => { sleeps.push(ms); clock += ms; },
    });
    assert.equal(fallbacks, 0);
    assert.deepEqual(sleeps, []);
  }

  // 4. stopWait interrupts local fallback sleep cleanly
  {
    let clock = 4000;
    let stoppedFlag = false;
    let triggerStop;
    const stopWait = new Promise((r) => { triggerStop = r; });
    let fallbacks = 0;
    const sleeps = [];
    await pauseWithFallback(60000, {
      injectPause: async () => null,
      stopWait,
      stopped: () => stoppedFlag,
      onFallback: () => { fallbacks += 1; },
      now: () => clock,
      sleep: async (ms, race) => {
        sleeps.push(ms);
        stoppedFlag = true;
        triggerStop();
        await race;
      },
    });
    assert.equal(fallbacks, 1);
    assert.deepEqual(sleeps, [60000]);
  }

  // 5. Default stopWait (omitted) and real default sleep finish cleanly without throwing
  {
    let fallbacks = 0;
    const t0 = Date.now();
    await pauseWithFallback(35, {
      injectPause: async () => null,
      onFallback: () => { fallbacks += 1; },
    });
    const elapsed = Date.now() - t0;
    assert.equal(fallbacks, 1);
    assert.ok(elapsed >= 25, `default sleep waited wall-clock time (elapsed=${elapsed}ms)`);
  }

  // 6. Slow-but-complete injectPause that rejects/returns null after deadline does not overstate onFallback
  {
    let clock = 5000;
    let fallbacks = 0;
    const sleeps = [];
    await pauseWithFallback(12000, {
      injectPause: async () => { clock += 22000; throw new Error("timeout after wall-clock elapsed"); },
      stopWait: never,
      onFallback: () => { fallbacks += 1; },
      now: () => clock,
      sleep: async (ms) => { sleeps.push(ms); clock += ms; },
    });
    assert.equal(fallbacks, 0, "no local fallback ran because deadline already passed");
    assert.deepEqual(sleeps, []);
  }
});

test("a 30-minute upload timeout reports the timeout and moves on to the next upload", async () => {
  const h = harness({
    library: { upload: [book("u1"), book("u2")] },
    kinds: ["upload"],
    upload: (id) => (id === "u1"
      ? { press: { ok: true }, item: { id: 1, state: "interrupted", timedOut: true } }
      : { press: { ok: true }, item: { state: "complete", filename: "u2.pdf" } }),
  });
  const r = await runExport(h.deps);
  assert.equal(r.ended, "done");
  assert.equal(r.state.u1.status, "failed");
  assert.equal(r.state.u1.error, "the download didn't finish within 30 minutes");
  assert.equal(r.state.u2.status, "downloaded");
});

test("an EPUB download that never finishes or is interrupted fails the book without falling back to the PDF", async () => {
  for (const answer of [{ ok: false, item: null, noWord: true }, { ok: false, item: null }]) {
    const h = harness({ library: { purchase: [book("p1")] }, acsm: () => answer });
    const r = await runExport(h.deps);
    assert.deepEqual(h.log.downloads.map((d) => new URL(d.url).searchParams.get("format")), ["epub"], "the PDF is never asked for");
    assert.equal(r.state.p1.status, "failed");
    assert.match(r.state.p1.error, answer.noWord ? /^epub: the download never finished$/ : /^epub: the download was interrupted$/);
  }
});

test("a resumed run skips downloaded books, tries new books first and retries failures last", async () => {
  const stored = {
    p1: { id: "p1", title: "p1", author: "", kind: "purchase", format: "acsm-epub", status: "downloaded" },
    p2: { id: "p2", title: "p2", author: "", kind: "purchase", format: null, status: "failed", error: "x" },
  };
  const h = harness({ library: { purchase: [book("p1"), book("p2"), book("p3")] }, stored });
  const r = await runExport(h.deps);
  assert.deepEqual(h.log.downloads.map((d) => new URL(d.url).searchParams.get("id")), ["p3", "p2"]);
  assert.equal(r.thisRun.skipped, 1);
  assert.equal(r.state.p2.status, "downloaded");
  assert.equal(r.state.p2.error, undefined);
});

test("books an earlier run failed don't count toward the failure streak when they fail again", async () => {
  const ids = Array.from({ length: 8 }, (_, i) => `p${i}`);
  const stored = Object.fromEntries(ids.map((id) => [id, { id, title: id, author: "", kind: "purchase", format: null, status: "failed", error: "x" }]));
  const h = harness({ library: { purchase: ids.map((id) => book(id)), family: [book("f1")] }, stored, acsm: (id) => (id === "f1" ? { ok: true, item: ACSM } : { ok: true, item: HTML }) });
  const r = await runExport(h.deps);
  assert.equal(r.ended, "done", "eight known failures don't stop the run");
  assert.equal(r.state.f1.status, "downloaded", "the kinds after them are still reached");
});

test("the state is saved after every book", async () => {
  const h = harness({ library: { purchase: [book("a"), book("b")], upload: [book("c")] } });
  await runExport(h.deps);
  assert.equal(h.log.saves, 3);
});

test("uploads press their own Export and take the format from the file Chrome saved", async () => {
  const h = harness({
    library: { upload: [book("u1"), book("u2"), book("u3"), book("u4")] },
    upload: (id) => ({
      u1: { press: { ok: true }, item: { state: "complete", filename: "/d/Play Books/u1 (u1).epub" } },
      u2: { press: { ok: false, reason: "no Export in the menu" }, item: null },
      u3: { press: { ok: true }, item: { state: "interrupted", filename: "u3.pdf" } },
      u4: { press: { ok: true }, item: { state: "complete", filename: "/d/u4.pdf", mime: "text/html", fileSize: 900 } },
    })[id],
  });
  const r = await runExport(h.deps);
  assert.equal(h.log.downloads.length, 0, "an upload never goes through the ACSM endpoint");
  assert.deepEqual([r.state.u1.status, r.state.u1.format], ["downloaded", "epub"]);
  assert.deepEqual([r.state.u2.status, r.state.u2.error], ["failed", "no Export in the menu"]);
  assert.equal(r.state.u3.status, "failed");
  assert.match(r.state.u4.error, /neither a PDF nor an EPUB \(text\/html, 900 bytes\)/);
  assert.equal(h.log.discarded.length, 1, "the page saved in place of the upload goes");
  assert.equal(r.ended, "done");
});

test("an upload whose press may have happened without a download stops the uploads, not the run", async () => {
  for (const failMode of [{ press: { ok: true }, item: null }, { throws: new Error("the Play Books tab stopped answering") }]) {
    const h = harness({ library: { upload: [book("u1"), book("u2")], family: [book("f1")] }, kinds: ["upload", "family"] });
    h.deps.exportUpload = async (b) => {
      h.log.pressed.push(b.id);
      if (b.id === "u1" && failMode.throws) throw failMode.throws;
      return { ok: true };
    };
    h.deps.awaitUpload = async () => (h.log.pressed.at(-1) === "u1" ? failMode.item ?? null : { state: "complete", filename: "x.pdf" });
    const r = await runExport(h.deps);
    assert.equal(r.ended, "upload-unsure");
    assert.deepEqual(h.log.pressed, ["u1"], "the next upload is never pressed");
    assert.deepEqual(h.log.listed, ["upload", "family"], "family-shared books follow their downloads by id, so they still go");
    assert.equal(r.state.u1.status, "failed");
    assert.equal(r.state.u2, undefined);
    assert.equal(r.state.f1.status, "downloaded");
    assert.match(summary(r), /^Finished, except the uploads\..*no more uploads were pressed this run.*allow it; then start again\./);
  }
});

test("an untyped upload stays in the downloads and the failure says so", async () => {
  const h = harness({
    library: { upload: [book("u1"), book("u2")] },
    upload: (id) => ({
      u1: { press: { ok: true }, item: { state: "complete", filename: "/d/Play Books/u1 (u1).download", mime: "application/octet-stream", fileSize: 5000 } },
      u2: { press: { ok: true }, item: { state: "complete", filename: "/d/u2.download", mime: "application/octet-stream", fileSize: 0 } },
    })[id],
  });
  const r = await runExport(h.deps);
  assert.match(r.state.u1.error, /couldn't tell whether the download is a PDF or an EPUB .*kept as u1 \(u1\)\.download$/);
  assert.equal(r.state.u2.status, "failed");
  assert.equal(h.log.discarded.length, 1, "only the empty file goes");
});

test("the summary says when show all was already on and the list didn't come back", async () => {
  const h = harness({ library: { upload: [] }, kinds: ["upload"] });
  h.deps.listBooks = async () => ({ books: [book("u1")], note: "show-all-stuck" });
  h.deps.exportUpload = async () => ({ ok: false, reason: "x" });
  const r = await runExport(h.deps);
  assert.match(summary(r), /Listed 1 upload\. Play Books' “show all” was already on and didn't come back to the full list, so this run listed only 1 upload — start again to take the rest\./);
});

test("the summary lists what each filter showed, and says when show all didn't grow the list", async () => {
  const h = harness({ library: { purchase: [book("p1")], upload: [] }, kinds: ["purchase", "upload"] });
  h.deps.listBooks = async (kind) => ({ books: kind === "purchase" ? [book("p1")] : [], note: kind === "purchase" ? "show-all-no-growth" : "" });
  const r = await runExport(h.deps);
  assert.match(summary(r), /Listed 1 purchase, 0 uploads\. Play Books showed 1 purchase and “show all” added no more \(that may be all of them; if you have more, press “Show all” on the Play Books tab before starting again\)\./);
});

test("no pause follows a kind's last book", async () => {
  const h = harness({ library: { purchase: [book("p1"), book("p2")] } });
  let pauses = 0;
  h.deps.pause = async () => { pauses += 1; };
  await runExport(h.deps);
  assert.equal(pauses, 1);
});

test("family-shared books go through the ACSM endpoint like purchases", async () => {
  const h = harness({ library: { family: [book("f1")] } });
  const r = await runExport(h.deps);
  assert.equal(h.log.downloads.length, 1);
  assert.equal(r.state.f1.kind, "family");
});

test(`${MAX_FAILS_IN_A_ROW} failures in a row stop the run instead of failing the whole library`, async () => {
  const many = Array.from({ length: 20 }, (_, i) => book(`p${i}`));
  const h = harness({ library: { purchase: many, upload: [book("u1")] }, acsm: () => ({ ok: false, item: null }) });
  const r = await runExport(h.deps);
  assert.equal(r.ended, "fails");
  assert.equal(Object.keys(r.state).length, MAX_FAILS_IN_A_ROW);
  assert.deepEqual(h.log.listed, ["purchase"], "the next kind is never listed");
  assert.match(summary(r), /failures in a row/);
});

test("a success resets the failure count", async () => {
  const ids = ["a", "b", "c", "d", "ok", "e", "f", "g", "h"];
  const h = harness({
    library: { purchase: ids.map((id) => book(id)) },
    acsm: (id) => (id === "ok" ? { ok: true, item: ACSM } : { ok: false, item: null }),
  });
  const r = await runExport(h.deps);
  assert.equal(r.ended, "done");
  assert.equal(r.counts.total, ids.length);
});

test("the limit counts books handled this run, across kinds, and skips listing past it", async () => {
  const h = harness({ library: { purchase: [book("p1"), book("p2")], upload: [book("u1")], family: [book("f1")] }, limit: 3 });
  const r = await runExport(h.deps);
  assert.equal(r.ended, "limit");
  assert.equal(r.counts.total, 3);
  assert.deepEqual(h.log.listed, ["purchase", "upload"]);
  assert.match(summary(r), /number of books you asked for/);
});

test("Stop is honoured between books", async () => {
  const h = harness({ library: { purchase: [book("p1"), book("p2"), book("p3")] }, stopAfter: 1 });
  const r = await runExport(h.deps);
  assert.equal(r.ended, "stopped");
  assert.equal(r.counts.total, 1);
});

test("only the chosen kinds are listed, in order", async () => {
  const h = harness({ library: { purchase: [book("p1")], upload: [book("u1")] }, kinds: ["upload"] });
  await runExport(h.deps);
  assert.deepEqual(h.log.listed, ["upload"]);
});

test("a listing that throws ends the run with its reason", async () => {
  const h = harness();
  h.deps.listBooks = async () => { throw new Error("tab gone"); };
  const said = [];
  h.deps.say = (t) => said.push(t);
  const r = await runExport(h.deps);
  assert.equal(r.ended, "list-failed");
  assert.ok(said.some((t) => /tab gone/.test(t)));
});

test("after an unsure Export fallback, later purchase/family Exports require ?id= and cut immediately if an id-less download arrives", async () => {
  const seenOpts = [];
  const h = harness({
    library: { purchase: [book("p1"), book("p2"), book("p3")] },
    kinds: ["purchase"],
    acsm: () => ({ ok: false, noAcsm: true, item: { mime: "text/html", fileSize: -1, finalUrl: "https://books.google.com/books/download/x.acsm", status: 404 } }),
    upload: (id) => {
      if (id === "p1") return { press: { ok: true }, item: { noDownload: true } };
      if (id === "p2") return { press: { ok: true }, item: { noDownload: true, missingId: true } };
      return { press: { ok: true }, item: { state: "complete", mime: "application/epub+zip", filename: "p3.epub", fileSize: 1000 } };
    },
  });
  const orig = h.deps.exportUpload;
  h.deps.exportUpload = (b, opts) => { seenOpts.push([b.id, Boolean(opts && opts.requireId)]); return orig(b, opts); };
  const r = await runExport(h.deps);
  assert.deepEqual(seenOpts, [["p1", false], ["p2", true]], "p1 did not require ?id=, p2 did after p1 was unsure, and p3 was skipped after missingId cut");
  assert.equal(r.ended, "export-unsure");
  assert.match(r.state.p2.error, /id-less download was not claimed/);
  assert.match(r.state.p3.error, /Export button skipped after earlier unsure downloads/);
  assert.ok(r.notes.some((n) => /downloaded without a volume id/.test(n)));
});

test("a download that succeeds after navigating away during the grace window still triggers tab recovery", async () => {
  const recovered = [];
  const h = harness({
    library: { purchase: [book("p1"), book("p2")] },
    kinds: ["purchase"],
    acsm: () => ({ ok: false, noAcsm: true, item: { mime: "text/html", fileSize: -1, finalUrl: "https://books.google.com/books/download/x.acsm", status: 404 } }),
    upload: (id) => ({
      press: { ok: true },
      item: { state: "complete", mime: "application/epub+zip", filename: `${id}.epub`, fileSize: 1000, ...(id === "p1" ? { navigatedAway: true } : {}) },
    }),
  });
  h.deps.recoverTab = async (kind) => { recovered.push(kind); };
  const r = await runExport(h.deps);
  assert.equal(r.ended, "done");
  assert.equal(r.state.p1.status, "downloaded");
  assert.equal(r.state.p2.status, "downloaded");
  assert.deepEqual(recovered, ["purchase"], "tab is recovered after a post-navigation grace-window download");
});

test("unsure Export results do not count toward the consecutive sign-out failure stop", async () => {
  // 4 hard failures + 2 unsure Export fallbacks + 1 success + 1 hard failure stay below MAX_FAILS_IN_A_ROW (5)
  const ids = ["f1", "f2", "f3", "f4", "u1", "u2", "ok", "f5"];
  const h = harness({
    library: { purchase: ids.map((id) => book(id)) },
    kinds: ["purchase"],
    acsm: (id) => {
      if (id === "ok") return { ok: true, item: ACSM };
      if (id === "u1" || id === "u2") return { ok: false, noAcsm: true, item: { mime: "text/html", fileSize: -1, finalUrl: "https://books.google.com/books/download/x.acsm", status: 404 } };
      return { ok: false, item: null };
    },
    upload: () => ({ press: { ok: true }, item: { noDownload: true } }),
  });
  const r = await runExport(h.deps);
  assert.equal(r.ended, "done");
  assert.equal(r.state.ok.status, "downloaded");
  assert.equal(r.state.f5.status, "failed");
});

test("a book stuck past the wall-clock deadline fails with its phase, is cleaned up through abortBook, and the run advances", async () => {
  // p1's ACSM fetch never answers; p2 exports normally
  const h = harness({
    library: { purchase: [book("p1"), book("p2")] },
    kinds: ["purchase"],
    bookTimeoutMs: 50,
    acsm: (id) => (id === "p1" ? new Promise(() => {}) : { ok: true, item: ACSM }),
  });
  const r = await runExport(h.deps);
  assert.equal(r.ended, "done", "the run moves on to the next book after the deadline");
  assert.equal(r.state.p1.status, "failed");
  assert.match(r.state.p1.error, /didn't finish within 1 minute \(fetching the epub ACSM download\) and the run moved on/);
  assert.equal(h.log.aborted, 1, "abortBook disarmed/cancelled the stuck attempt once");
  assert.deepEqual(h.log.recovered, ["purchase"], "needRecover from the deadline reloads the library filter");
  assert.equal(r.state.p2.status, "downloaded");
  assert.ok(h.state().p1, "the failed record was saved before advancing");
});

test("a book stuck waiting for the Export download fails at the deadline and the stuck attempt is dropped", async () => {
  const NOT_FOUND = { ok: false, noAcsm: true, item: { mime: "text/html", fileSize: -1, finalUrl: "https://books.google.com/books/download/x.acsm", status: 404 } };
  const h = harness({
    library: { purchase: [book("p1"), book("p2")] },
    kinds: ["purchase"],
    bookTimeoutMs: 50,
    acsm: (id) => (id === "p1" ? NOT_FOUND : { ok: true, item: ACSM }),
  });
  // the Export press succeeds but awaitUpload never answers: the download may be in flight
  h.deps.awaitUpload = () => new Promise(() => {});
  const r = await runExport(h.deps);
  assert.equal(r.ended, "done");
  assert.equal(h.log.aborted, 1, "the watcher was cancelled so a late file can't be claimed by a later book");
  assert.deepEqual(h.log.pressed, ["p1"]);
  assert.match(r.state.p1.error, /didn't finish within 1 minute \(waiting for the Export download\)/);
  assert.equal(r.state.p2.status, "downloaded", "the next book still exports after the deadline");
});

test("a deadline that wins stops the detached attempt before its next step", async () => {
  // p1's ACSM fetch is parked; the deadline fires while it hangs; p2 exports. Only then
  // does p1's fetch answer with a good ACSM — the attempt must drop it on the floor:
  // no retry, no Export fallback, no discard, and the record stays the deadline's.
  let release;
  const parked = new Promise((resolve) => { release = resolve; });
  const h = harness({
    library: { purchase: [book("p1"), book("p2")] },
    kinds: ["purchase"],
    bookTimeoutMs: 50,
    acsm: (id) => (id === "p1" ? parked : { ok: true, item: ACSM }),
  });
  const r = await runExport(h.deps);
  assert.equal(r.state.p2.status, "downloaded", "p2 is already done when the parked fetch answers");
  const p1Calls = () => h.log.downloads.filter((req) => req.url.includes("id=p1")).length;
  assert.equal(p1Calls(), 1);
  release({ ok: true, item: ACSM });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(p1Calls(), 1, "the resumed attempt does not retry the download");
  assert.deepEqual(h.log.pressed, [], "the resumed attempt does not fall back to Export for p1");
  assert.deepEqual(h.log.discarded, [], "the resumed attempt does not discard anything");
  assert.match(r.state.p1.error, /didn't finish within 1 minute \(fetching the epub ACSM download\)/, "the record stays the deadline's");
  assert.equal(h.log.aborted, 1);
});

test("an upload stuck past the deadline cuts the uploads like an unsure Export", async () => {
  const h = harness({
    library: { upload: [book("u1"), book("u2")] },
    kinds: ["upload"],
    bookTimeoutMs: 50,
  });
  h.deps.awaitUpload = () => new Promise(() => {});
  const r = await runExport(h.deps);
  assert.equal(r.ended, "upload-unsure", "a deadline's unattributable Export stops the uploads");
  assert.equal(r.state.u1.status, "failed");
  assert.match(r.state.u1.error, /didn't finish within 1 minute \(waiting for the Export download\)/);
  assert.deepEqual(h.log.pressed, ["u1"], "the next upload is not pressed");
  assert.equal(h.log.aborted, 1);
});

test("an Export-phase deadline turns on the ?id= guard for later Export fallbacks", async () => {
  const NOT_FOUND = { ok: false, noAcsm: true, item: { mime: "text/html", fileSize: -1, finalUrl: "https://books.google.com/books/download/x.acsm", status: 404 } };
  const h = harness({
    library: { purchase: [book("p1"), book("p2")] },
    kinds: ["purchase"],
    bookTimeoutMs: 50,
    acsm: () => NOT_FOUND,
  });
  let awaited = 0;
  h.deps.awaitUpload = async () => (++awaited === 1
    ? new Promise(() => {})
    : { state: "complete", mime: "application/epub+zip", filename: "/d/Play Books/p2 (p2).epub", fileSize: 1000 });
  const r = await runExport(h.deps);
  assert.deepEqual(h.log.pressOpts, [{ id: "p1" }, { id: "p2", requireId: true }],
    "the deadline's unsure counts: the next Export fallback is id-verified");
  assert.equal(r.state.p1.status, "failed");
  assert.match(r.state.p1.error, /didn't finish within 1 minute \(waiting for the Export download\)/);
  assert.equal(r.state.p2.status, "downloaded");
  assert.equal(r.ended, "done");
});

test("the deadline's record reports what the cleanup actually did", async () => {
  const stuck = (abortOutcome) => {
    const h = harness({
      library: { purchase: [book("p1")] },
      kinds: ["purchase"],
      bookTimeoutMs: 50,
      acsm: () => new Promise(() => {}),
      abortOutcome,
    });
    return runExport(h.deps);
  };
  const cancelled = await stuck({ cancelled: true });
  assert.match(cancelled.state.p1.error, /— its download was cancelled and the run moved on/);
  const kept = await stuck({ retainedComplete: true });
  assert.match(kept.state.p1.error, /— a finished download was left in your Downloads folder and the run moved on/);
  const silent = await stuck(undefined);
  assert.doesNotMatch(silent.state.p1.error, /—/, "no outcome, no claim about one");
});

test("a deadline failure counts as a real failure toward the five-in-a-row stop", async () => {
  const h = harness({
    library: { purchase: Array.from({ length: MAX_FAILS_IN_A_ROW }, (_, i) => book(`p${i}`)) },
    kinds: ["purchase"],
    bookTimeoutMs: 20,
    acsm: () => new Promise(() => {}),
  });
  const r = await runExport(h.deps);
  assert.equal(r.ended, "fails", "five stuck books in a row mean something systemic: stop");
  assert.equal(h.log.aborted, MAX_FAILS_IN_A_ROW);
});

test("a crashed tab after Export is failed unsure with recovery, guards later Exports with ?id=, and skips uploads", async () => {
  const h = harness({
    library: { purchase: [book("p1"), book("p2")], upload: [book("u1")] },
    kinds: ["purchase", "upload"],
    acsm: () => ({ ok: false, noAcsm: true, item: { mime: "text/html", fileSize: -1, finalUrl: "https://books.google.com/books/download/x.acsm", status: 404 } }),
    upload: (id) => (id === "p1"
      ? { press: { ok: true }, item: { noDownload: true, tabCrashed: true } }
      : { press: { ok: true }, item: { state: "complete", mime: "application/epub+zip", filename: `/d/Play Books/${id}.epub`, fileSize: 1000 } }),
  });
  const r = await runExport(h.deps);
  assert.equal(r.ended, "upload-unsure");
  assert.equal(r.state.p1.status, "failed");
  assert.match(r.state.p1.error, /tab stopped answering after Export/);
  assert.deepEqual(h.log.recovered, ["purchase"], "needRecover from the crashed tab reloads the filter");
  assert.deepEqual(h.log.pressOpts, [{ id: "p1" }, { id: "p2", requireId: true }],
    "the unsure crash turns on the ?id= guard for later Export fallbacks");
  assert.equal(r.state.u1, undefined, "uploads are skipped while the ?id= guard is on");
  assert.equal(r.state.p2.status, "downloaded");
});

test("one upload Export navigating away cuts the uploads immediately, without touching purchase Exports", async () => {
  const h = harness({
    library: { purchase: [book("p1"), book("p2")], upload: [book("u1"), book("u2")] },
    kinds: ["purchase", "upload"],
    acsm: (id) => (id === "p1"
      ? { ok: false, noAcsm: true, item: { mime: "text/html", fileSize: -1, finalUrl: "https://books.google.com/books/download/x.acsm", status: 404 } }
      : { ok: true, item: ACSM }),
    upload: (id) => (id === "u1"
      ? { press: { ok: true }, item: { noDownload: true, navigatedTo: "https://books.google.com/err/page?token=secret" } }
      : { press: { ok: true }, item: { state: "complete", mime: "application/epub+zip", filename: `/d/Play Books/${id}.epub`, fileSize: 1000 } }),
  });
  const r = await runExport(h.deps);
  assert.equal(r.ended, "upload-unsure");
  // p1 (a purchase) navigated first, yet the uploads were still listed: a purchase
  // navigation never cuts uploads
  assert.deepEqual(h.log.pressed, ["p1", "u1"], "u2 is never pressed after u1's navigation");
  assert.equal(h.log.pressOpts[0].requireId, undefined, "a purchase navigation does not turn on the ?id= guard");
  assert.match(r.state.u1.error, /Export opened a page \(books\.google\.com\/err\/page\) instead of starting a download/);
  assert.doesNotMatch(r.state.u1.error, /secret/, "never logs query strings");
  assert.ok(r.notes.some((n) => /One upload's Export opened another page instead of downloading/.test(n)));
  assert.equal(r.state.p2.status, "downloaded", "purchases continue after the upload cut");
});

const NO_ACSM = { ok: false, noAcsm: true, item: { mime: "text/html", fileSize: -1, finalUrl: "https://books.google.com/books/download/x", status: 404 } };
const BOOK_CAPTCHA = { press: { ok: true }, item: { noDownload: true, navigatedTo: "https://books.google.com/books/download/A.epub" } };
const SAVED = { press: { ok: true }, item: { state: "complete", filename: "/d/Play Books/b.epub", mime: "application/epub+zip", fileSize: 5000 } };

test("an audiobook is recorded as one, without pressing Export or counting toward the sign-in stop", async () => {
  const audio = Array.from({ length: MAX_FAILS_IN_A_ROW + 1 }, (_, i) => `AQAAAEabcdef${i}M`);
  const library = { purchase: [book(audio[0]), book("eeeeBQAAQBAJ")], family: audio.slice(1).map((id) => book(id)) };
  const h = harness({ library, kinds: ["purchase", "family"], acsm: () => NO_ACSM, upload: () => SAVED });
  const r = await runExport(h.deps);
  assert.equal(r.ended, "done");
  assert.deepEqual(h.log.pressed, ["eeeeBQAAQBAJ"]);
  assert.deepEqual(audio.map((id) => r.state[id].status), audio.map(() => "audiobook"));
  assert.match(r.state[audio[0]].error, /this is an audiobook, which has no PDF or EPUB/);
  assert.equal(r.thisRun.failed, 0);
  assert.match(summary(r), /This run: 1 book saved, 6 audiobooks left out\..*the manifest marks them “audiobook”/);
  assert.ok(h.log.said.some((s) => s.includes("(0 saved this run, 1 audiobook)")), "the running tally counts them");

  // should Play Books ever hand one out, the next run saves it
  const again = harness({ library, kinds: ["purchase"], stored: r.state });
  const r2 = await runExport(again.deps);
  assert.equal(r2.state[audio[0]].status, "downloaded");
  assert.doesNotMatch(summary(r2), /audiobook/);
});

test("an upload behind a CAPTCHA page says nothing about the family's scanned books", async () => {
  const library = { upload: [book("u1")], family: [book("ddddAAAAIAAJ")] };
  const h = harness({ library, kinds: ["upload", "family"], acsm: () => NO_ACSM, upload: (id) => (id === "u1" ? BOOK_CAPTCHA : SAVED) });
  const r = await runExport(h.deps);
  assert.deepEqual(h.log.pressed, ["u1", "ddddAAAAIAAJ"]);
  assert.equal(r.state.ddddAAAAIAAJ.status, "downloaded");
});

test("after a Google verification page cuts Export, a scanned book is failed for that, not called captcha; an audiobook is still one", async () => {
  const [first, sorry, scanned, audio] = ["aaaaAAAAYAAJ", "eeeeBQAAQBAJ", "bbbbAAAAYAAJ", "AQAAAEabcdefgM"];
  const h = harness({
    library: { purchase: [first, sorry, scanned, audio].map((id) => book(id)) },
    kinds: ["purchase"],
    acsm: () => NO_ACSM,
    upload: (id) => (id === first ? BOOK_CAPTCHA : { press: { ok: true }, item: { noDownload: true, navigatedTo: "https://www.google.com/sorry/index" } }),
  });
  const r = await runExport(h.deps);
  assert.deepEqual(h.log.pressed, [first, sorry]);
  assert.equal(r.state[scanned].status, "failed");
  assert.match(r.state[scanned].error, /Export button skipped after a Google verification page/);
  assert.equal(r.state[audio].status, "audiobook");
});
