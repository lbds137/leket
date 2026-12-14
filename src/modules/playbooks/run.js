// The Play Books export run: which books to take, in what order, how each one is saved,
// and when to give up. Every chrome.* call and every touch of the Books tab comes in
// through `deps`, so the node tests drive the whole run with stand-ins (the page wires
// the real ones). One book at a time, with the state saved after each, so a run that is
// stopped, crashes or loses the tab resumes where it left off.
//
// deps:
//   kinds            the kinds to export, in order (subset of KINDS)
//   limit            stop after this many books saved or failed this run (null: all)
//   load() / save(s) the stored state (an object keyed by volume id)
//   listBooks(kind)  → { books: [{ id, title, author }], note? } from that kind's filter page
//   exportUpload(b)  → { ok: true } once the upload's own Export action was pressed, or
//                      { ok: false, reason } when nothing was pressed; a throw means it is
//                      unknown whether anything was pressed
//   awaitUpload(ms)  → the finished download item the Export press started, or null
//                      when none started within ms
//   downloadUrl(req) → { ok, item, noWord } for a chrome.downloads download of req (url,
//                      filename): ok once it completed, with Chrome's item for it; noWord
//                      when Chrome said nothing before the timeout (the page cancels it)
//   discard(item)    drop a finished download that turned out to be no book
//   pause(ms)        wait between books, in the Books tab (a background page's timers
//                    are throttled)
//   stopped()        true once Stop was pressed
//   now()            an ISO time for the record
//   say(text, cls)   the status line
import { makeEntry, record, isDone, counts } from "./manifest.js";
import { acsmUrl, saveName, isAcsm, describeDownload, bookFormatOf } from "./urls.js";
import { plural } from "../../lib/plural.js";

// this many failures in a row, among books no earlier run failed, means something is
// wrong with the session (signed out, a rate limit, Chrome blocking downloads), not with
// the books: stop instead of marking the rest of the library failed
export const MAX_FAILS_IN_A_ROW = 5;
export const PAUSE_MS = 1500;
export const UPLOAD_START_MS = 30 * 1000;

const KIND_WORD = { purchase: "purchases", upload: "uploads", family: "family-shared books" };
const KIND_ONE = { purchase: "purchase", upload: "upload", family: "family-shared book" };

// A purchase or family-shared book through the ACSM endpoint: the EPUB first. Only an
// answer that is no ACSM says the book has no EPUB, so only that moves on to the PDF; a
// download that was refused, interrupted or never finished leaves the book failed, to be
// tried again (EPUB first) on the next run.
async function saveAcsm(deps, book, authuser) {
  const errors = [];
  for (const format of ["epub", "pdf"]) {
    const req = { url: acsmUrl(book.id, format, book.title, authuser), filename: saveName(book.title, book.id, "acsm") };
    let got;
    try {
      got = await deps.downloadUrl(req);
    } catch (err) {
      errors.push(`${format}: Chrome refused the download (${(err && err.message) || err})`);
      break;
    }
    if (got && got.ok && isAcsm(got.item)) return { status: "downloaded", format: `acsm-${format}` };
    if (got && got.ok) {
      // a page or an error body, not an ACSM: no such file for this book (or the session
      // lapsed); what was saved is no book, so it goes
      if (got.item) await deps.discard(got.item);
      errors.push(`${format}: Play Books answered with no ACSM (${describeDownload(got.item)})`);
      continue;
    }
    errors.push(`${format}: the download ${got && got.noWord ? "never finished" : "was interrupted"}`);
    break;
  }
  return { status: "failed", error: errors.join("; ") };
}

// An upload through its own Export button. When the press may have happened but no
// download was claimed for it — the tab stopped answering mid-press, or no download
// started in time — a late download could still arrive while the next upload's watcher
// is armed and be taken for that book, so the run presses no more uploads (`unsure`).
// Purchases and family-shared books follow their own downloads by id, so the run goes
// on to them. The book is recorded failed: the next run retries it after the uploads
// no run has tried yet.
async function saveUpload(deps, book) {
  let pressed;
  try {
    pressed = await deps.exportUpload(book);
  } catch (err) {
    return { status: "failed", unsure: true, error: `the Play Books tab stopped answering while Export was being pressed (${(err && err.message) || err})` };
  }
  if (!pressed || !pressed.ok) return { status: "failed", error: (pressed && pressed.reason) || "the Export button could not be pressed" };
  const item = await deps.awaitUpload(UPLOAD_START_MS);
  if (!item) return { status: "failed", unsure: true, error: "no download started after Export (did Chrome ask to allow several downloads?)" };
  if (item.state !== "complete") return { status: "failed", error: "the download was interrupted" };
  const format = bookFormatOf(item);
  if (format) return { status: "downloaded", format };
  // untyped, with a name that says nothing either: it may well be the book, so it stays
  // in the downloads for the user to look at; a typed page or an empty file goes
  if (sizeKnownBook(item)) {
    return { status: "failed", error: `Chrome couldn't tell whether the download is a PDF or an EPUB (${describeDownload(item)}); it was kept as ${String(item.filename || "").split(/[\\/]/).pop()}` };
  }
  await deps.discard(item);
  return { status: "failed", error: `the download was neither a PDF nor an EPUB (${describeDownload(item)})` };
}

// an untyped download with something in it: neither a page nor an empty file
function sizeKnownBook(item) {
  const mime = String((item && item.mime) || "").split(";")[0].trim().toLowerCase();
  const size = Number(item && (item.fileSize ?? item.totalBytes));
  return (mime === "" || mime === "application/octet-stream") && size !== 0;
}

export async function runExport(deps, { authuser = "0" } = {}) {
  let state = (await deps.load()) || {};
  let handled = 0;
  let failsInARow = 0;
  const thisRun = { downloaded: 0, failed: 0, skipped: 0 };
  const listed = {};
  const notes = [];
  let ended = "done";
  let uploadsCut = false;

  outer:
  for (const kind of deps.kinds) {
    if (deps.stopped()) { ended = "stopped"; break; }
    if (deps.limit != null && handled >= deps.limit) { ended = "limit"; break; }
    deps.say(`Listing your ${KIND_WORD[kind]}…`);
    let got;
    try {
      got = await deps.listBooks(kind);
    } catch (err) {
      deps.say(`Couldn't list your ${KIND_WORD[kind]}: ${(err && err.message) || err}`, "warn");
      ended = "list-failed";
      break;
    }
    const books = (got && got.books) || [];
    listed[kind] = books.length;
    if (got && got.note === "show-all-no-growth") notes.push(`Play Books showed only the first ${plural(books.length, KIND_ONE[kind])} — if you have more, start again`);
    if (got && got.note === "show-all-stuck") notes.push(`Play Books' “show all” was already on and didn't come back to the full list, so this run listed only ${plural(books.length, KIND_ONE[kind])} — start again to take the rest`);
    // books no run has tried come first; ones an earlier run failed are retried last
    const fresh = books.filter((b) => !state[b.id]);
    const retry = books.filter((b) => state[b.id] && !isDone(state[b.id]));
    const todo = [...fresh, ...retry];
    thisRun.skipped += books.length - todo.length;
    for (let i = 0; i < todo.length; i += 1) {
      if (deps.stopped()) { ended = "stopped"; break outer; }
      if (deps.limit != null && handled >= deps.limit) { ended = "limit"; break outer; }
      const book = todo[i];
      const isRetry = i >= fresh.length;
      deps.say(`${KIND_WORD[kind]}: ${i + 1} of ${todo.length} — ${book.title || book.id}`);
      let out;
      try {
        out = kind === "upload" ? await saveUpload(deps, book) : await saveAcsm(deps, book, authuser);
      } catch (err) {
        out = { status: "failed", error: (err && err.message) || String(err) };
      }
      const { unsure, ...result } = out;
      state = record(state, makeEntry({ ...book, kind, ...result, at: deps.now() }));
      await deps.save(state);
      handled += 1;
      thisRun[result.status] += 1;
      if (unsure) {
        uploadsCut = true;
        notes.push("One upload's Export didn't lead to a download Leket could follow, so no more uploads were pressed this run (a late file mustn't be taken for the next one). If Chrome asked whether Play Books may download several files, allow it; then start again");
        break;
      }
      // a book an earlier run failed failing again says nothing new about the session
      if (result.status === "downloaded") failsInARow = 0;
      else if (!isRetry) failsInARow += 1;
      if (failsInARow >= MAX_FAILS_IN_A_ROW) { ended = "fails"; break outer; }
      if (i < todo.length - 1) await deps.pause(PAUSE_MS);
    }
  }
  if (uploadsCut && ended === "done") ended = "upload-unsure";
  return { ended, state, thisRun, listed, notes, counts: counts(state) };
}

// the status line for a finished run
export function summary({ ended, thisRun, listed = {}, notes = [], counts: c }) {
  const parts = [
    `${plural(thisRun.downloaded, "book")} saved`,
    thisRun.failed ? `${thisRun.failed} failed` : "",
    thisRun.skipped ? `${thisRun.skipped} already done` : "",
  ].filter(Boolean).join(", ");
  const found = Object.entries(listed).map(([k, n]) => plural(n, KIND_ONE[k])).join(", ");
  const lead = {
    done: "Finished.",
    stopped: "Stopped.",
    limit: "Stopped at the number of books you asked for.",
    fails: `Stopped after ${MAX_FAILS_IN_A_ROW} failures in a row — check that you're still signed in to Play Books and that Chrome isn't blocking downloads from it, then start again.`,
    "upload-unsure": "Finished, except the uploads.",
    "list-failed": "Stopped: the library couldn't be listed.",
  }[ended] || "Finished.";
  return [
    `${lead} This run: ${parts}.`,
    found ? `Listed ${found}.` : "",
    ...notes.map((n) => `${n}.`),
    `In all: ${c.status.downloaded} of ${plural(c.total, "book")} saved.`,
  ].filter(Boolean).join(" ");
}
