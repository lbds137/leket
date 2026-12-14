// src/modules/playbooks/run.js: the export run, driven with stand-ins for chrome.* and
// the Books tab.
import { test } from "node:test";
import assert from "node:assert/strict";
import { runExport, summary, MAX_FAILS_IN_A_ROW } from "../src/modules/playbooks/run.js";

const ACSM = { mime: "application/vnd.adobe.adept+xml", fileSize: 900 };
const HTML = { mime: "text/html", fileSize: 4000 };

// a run's deps: `library` maps kind → books; `acsm(id, format)` → what the URL download
// gives; `upload(id)` → { press, item }
function harness({ library = {}, acsm = () => ({ ok: true, item: ACSM }), upload = () => ({ press: { ok: true }, item: { state: "complete", filename: "x.pdf" } }), stored = {}, kinds = ["purchase", "upload", "family"], limit = null, stopAfter = Infinity } = {}) {
  const log = { downloads: [], discarded: [], saves: 0, listed: [], pressed: [] };
  let state = stored;
  let pending = null;
  const deps = {
    kinds,
    limit,
    load: async () => state,
    save: async (s) => { state = s; log.saves += 1; },
    listBooks: async (kind) => { log.listed.push(kind); return { books: library[kind] || [] }; },
    downloadUrl: async (req) => {
      log.downloads.push(req);
      const u = new URL(req.url);
      return acsm(u.searchParams.get("id"), u.searchParams.get("format"));
    },
    discard: async (item) => { log.discarded.push(item); },
    exportUpload: async (b) => { log.pressed.push(b.id); const r = upload(b.id); pending = r.item; return r.press; },
    awaitUpload: async () => pending,
    pause: async () => {},
    stopped: () => log.downloads.length + log.pressed.length >= stopAfter,
    now: () => "T",
    say: () => {},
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

test("an EPUB that comes back as a page is discarded and the PDF is taken instead", async () => {
  const h = harness({
    library: { purchase: [book("p1")] },
    acsm: (id, format) => ({ ok: true, item: format === "epub" ? HTML : ACSM }),
  });
  const r = await runExport(h.deps);
  assert.deepEqual(h.log.discarded, [HTML]);
  assert.equal(r.state.p1.format, "acsm-pdf");
});

test("a book with neither ACSM fails with both answers described, and the run goes on", async () => {
  const h = harness({
    library: { purchase: [book("p1"), book("p2")] },
    acsm: (id) => (id === "p1" ? { ok: true, item: { ...HTML, finalUrl: "https://books.google.com/x?token=secret" } } : { ok: true, item: ACSM }),
  });
  const r = await runExport(h.deps);
  assert.equal(r.state.p1.status, "failed");
  assert.equal(r.state.p1.error, "epub: Play Books answered with no ACSM (text/html, 4000 bytes, from books.google.com); pdf: Play Books answered with no ACSM (text/html, 4000 bytes, from books.google.com)");
  assert.equal(h.log.discarded.length, 2);
  assert.equal(r.state.p2.status, "downloaded");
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
  for (const u1 of [{ press: { ok: true }, item: null }, { throws: new Error("the Play Books tab stopped answering") }]) {
    const h = harness({ library: { upload: [book("u1"), book("u2")], family: [book("f1")] }, kinds: ["upload", "family"] });
    h.deps.exportUpload = async (b) => {
      h.log.pressed.push(b.id);
      if (b.id === "u1" && u1.throws) throw u1.throws;
      return { ok: true };
    };
    h.deps.awaitUpload = async () => (h.log.pressed.at(-1) === "u1" ? u1.item ?? null : { state: "complete", filename: "x.pdf" });
    const r = await runExport(h.deps);
    assert.equal(r.ended, "upload-unsure");
    assert.deepEqual(h.log.pressed, ["u1"], "the next upload is never pressed");
    assert.deepEqual(h.log.listed, ["upload", "family"], "family-shared books follow their downloads by id, so they still go");
    assert.equal(r.state.u1.status, "failed");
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
  assert.match(summary(r), /Listed 1 purchase, 0 uploads\. Play Books showed only the first 1 purchase — if you have more, start again\./);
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
