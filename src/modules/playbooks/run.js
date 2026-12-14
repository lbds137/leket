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
//   exportUpload(b)  → { ok: true } once the upload's own Export button was pressed, or
//                      { ok: false, reason, final? } (final: the book has no Export)
//   awaitUpload(ms)  → the download item the Export press started, or null after ms
//   downloadUrl(req) → { ok, item, noWord } for a chrome.downloads download of req (url,
//                      filename): ok once it completed, with Chrome's item for it; noWord
//                      when Chrome said nothing before the timeout
//   discard(item)    drop a finished download that turned out to be no book
//   pause(ms)        wait between books, in the Books tab (a background page's timers
//                    are throttled)
//   stopped()        true once Stop was pressed
//   now()            an ISO time for the record
//   say(text, cls)   the status line
import { makeEntry, record, isDone, counts } from "./manifest.js";
import { acsmUrl, saveName, isAcsm, formatOfFile } from "./urls.js";
import { plural } from "../../lib/plural.js";

// this many failures in a row means something is wrong with the session (signed out, a
// rate limit, Chrome blocking downloads), not with the books: stop instead of marking the
// rest of the library failed
export const MAX_FAILS_IN_A_ROW = 5;
export const PAUSE_MS = 1500;
export const UPLOAD_START_MS = 30 * 1000;

const KIND_WORD = { purchase: "purchases", upload: "uploads", family: "family-shared books" };

// a purchase or family-shared book through the ACSM endpoint: the EPUB first, the PDF
// when the EPUB comes back as no book
async function saveAcsm(deps, book, authuser) {
  const errors = [];
  for (const format of ["epub", "pdf"]) {
    const req = { url: acsmUrl(book.id, format, book.title, authuser), filename: saveName(book.title, book.id, "acsm") };
    let got;
    try {
      got = await deps.downloadUrl(req);
    } catch (err) {
      errors.push(`${format}: Chrome refused the download (${(err && err.message) || err})`);
      continue;
    }
    if (got && got.ok && isAcsm(got.item)) return { status: "downloaded", format: `acsm-${format}` };
    if (got && got.ok) {
      // a page, not an ACSM: Play Books has no such file for this book (or the session
      // lapsed); the saved page is no book, so it goes
      await deps.discard(got.item);
      errors.push(`${format}: Play Books answered with a page instead of an ACSM`);
    } else {
      errors.push(`${format}: the download ${got && got.noWord ? "never finished" : "was interrupted"}`);
    }
  }
  return { status: "failed", error: errors.join("; ") };
}

async function saveUpload(deps, book) {
  const pressed = await deps.exportUpload(book);
  if (!pressed || !pressed.ok) {
    return pressed && pressed.final
      ? { status: "no-export", error: pressed.reason || "" }
      : { status: "failed", error: (pressed && pressed.reason) || "the Export button could not be pressed" };
  }
  const item = await deps.awaitUpload(UPLOAD_START_MS);
  if (!item) return { status: "failed", error: "no download started after Export (did Chrome ask to allow several downloads?)" };
  if (item.state !== "complete") return { status: "failed", error: "the download was interrupted" };
  const format = formatOfFile(item.filename);
  return format ? { status: "downloaded", format } : { status: "failed", error: "the download was neither a PDF nor an EPUB" };
}

export async function runExport(deps, { authuser = "0" } = {}) {
  let state = (await deps.load()) || {};
  let handled = 0;
  let failsInARow = 0;
  const thisRun = { downloaded: 0, failed: 0, "no-export": 0, skipped: 0 };
  let ended = "done";

  outer:
  for (const kind of deps.kinds) {
    if (deps.stopped()) { ended = "stopped"; break; }
    if (deps.limit != null && handled >= deps.limit) { ended = "limit"; break; }
    deps.say(`Listing your ${KIND_WORD[kind]}…`);
    let listed;
    try {
      listed = await deps.listBooks(kind);
    } catch (err) {
      deps.say(`Couldn't list your ${KIND_WORD[kind]}: ${(err && err.message) || err}`, "warn");
      ended = "list-failed";
      break;
    }
    const books = (listed && listed.books) || [];
    const todo = books.filter((b) => !isDone(state[b.id]));
    thisRun.skipped += books.length - todo.length;
    for (let i = 0; i < todo.length; i += 1) {
      if (deps.stopped()) { ended = "stopped"; break outer; }
      if (deps.limit != null && handled >= deps.limit) { ended = "limit"; break outer; }
      const book = todo[i];
      deps.say(`${KIND_WORD[kind]}: ${i + 1} of ${todo.length} — ${book.title || book.id}`);
      let out;
      try {
        out = kind === "upload" ? await saveUpload(deps, book) : await saveAcsm(deps, book, authuser);
      } catch (err) {
        out = { status: "failed", error: (err && err.message) || String(err) };
      }
      state = record(state, makeEntry({ ...book, kind, ...out, at: deps.now() }));
      await deps.save(state);
      handled += 1;
      thisRun[out.status] += 1;
      failsInARow = out.status === "failed" ? failsInARow + 1 : 0;
      if (failsInARow >= MAX_FAILS_IN_A_ROW) { ended = "fails"; break outer; }
      await deps.pause(PAUSE_MS);
    }
  }
  return { ended, state, thisRun, counts: counts(state) };
}

// the status line for a finished run
export function summary({ ended, thisRun, counts: c }) {
  const parts = [
    `${plural(thisRun.downloaded, "book")} saved`,
    thisRun.failed ? `${thisRun.failed} failed` : "",
    thisRun["no-export"] ? `${thisRun["no-export"]} without an Export` : "",
    thisRun.skipped ? `${thisRun.skipped} already done` : "",
  ].filter(Boolean).join(", ");
  const lead = {
    done: "Finished.",
    stopped: "Stopped.",
    limit: "Stopped at the number of books you asked for.",
    fails: `Stopped after ${MAX_FAILS_IN_A_ROW} failures in a row — check that you're still signed in to Play Books and that Chrome isn't blocking downloads from it, then start again.`,
    "list-failed": "Stopped: the library couldn't be listed.",
  }[ended] || "Finished.";
  return `${lead} This run: ${parts}. In all: ${c.status.downloaded} of ${plural(c.total, "book")} saved.`;
}
