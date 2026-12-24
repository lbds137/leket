// The Play Books export run: which books to take, in what order, how each one is saved,
// and when to give up. Every chrome.* call and every touch of the Books tab comes in
// through `deps`, so the node tests drive the whole run with stand-ins (the page wires
// the real ones). One book at a time, with the state saved after each, so a run that is
// stopped, crashes or loses the tab resumes where it left off.
//
// deps:
//   kinds              the kinds to export, in order (subset of KINDS)
//   limit              stop after this many books saved or failed this run (null: all)
//   redownloadExpired  when true, re-download acsm-* books whose token has expired
//   acsmPauseMs        pause after each downloaded .acsm token (default DEFAULT_ACSM_PAUSE_MS;
//                      plain EPUB/PDF exports, uploads, and failures always use PAUSE_MS)
//   load() / save(s)   the stored state (an object keyed by volume id)
//   listBooks(kind)    → { books: [{ id, title, author }], note? } from that kind's filter page
//   exportUpload(b)    → { ok: true } once the upload's own Export action was pressed, or
//                        { ok: false, reason } when nothing was pressed; a throw means it is
//                        unknown whether anything was pressed
//   awaitUpload(ms)    → the finished download item the Export press started, null when
//                        none started within ms, or { noDownload: true, navigatedTo?,
//                        tabCrashed?, unmatchedHosts? } with timeout diagnostics
//   recoverTab(kind)   → optional: reload the Play Books filter page + full card list
//                        after an Export press navigated or crashed the tab
//   abortBook()        → optional: cancel the current attempt's in-flight download and
//                        disarm its upload/navigation watchers, called once when a book
//                        hits the wall-clock deadline (BOOK_TIMEOUT_MS, overridable per
//                        run with bookTimeoutMs) so a late file can't be claimed later
//   downloadUrl(req)   → { ok, item, expiresAt, noWord, noAcsm, notAcsm, refused,
//                        plainSave } for an ACSM fetch + chrome.downloads save of req
//                        (url, filename, title, id): ok once saved (with expiresAt when
//                        <expiration> was parsed), noAcsm on a 404/non-ACSM page on
//                        books.google.com, notAcsm on a non-ACSM 2xx off
//                        books.google.com, refused when Chrome rejected
//                        downloads.download(), noWord on timeout (the page cancels it).
//                        When the 2xx body is itself a real PDF or EPUB (the DRM-free
//                        case, TASK-102) it is saved as the book and the shape is
//                        { plain, format } instead; when that plain save itself is
//                        refused, interrupted or timed out the shape falls back to the
//                        no-ACSM one with plainSave naming which ("refused" | "timeout"
//                        | "interrupted"). A second { signal } argument aborts the
//                        in-flight fetch when the book's deadline fires.
//   discard(item)    drop a finished download that turned out to be no book
//   pause(ms)        wait between books, in the Books tab (a background page's timers
//                    are throttled)
//   stopped()        true once Stop was pressed
//   now()            an ISO time for the record
//   say(text, cls)   the status line
import { makeEntry, record, isDone, counts } from "./manifest.js";
import { acsmUrl, saveName, isAcsm, isExplicitAcsm, describeDownload, bookFormatOf, describePageUrl, classifyNavigationUrl, isScannedId, isAudiobookId } from "./urls.js";
import { plural } from "../../lib/plural.js";

// this many failures in a row, among books no earlier run failed, means something is
// wrong with the session (signed out, a rate limit, Chrome blocking downloads), not with
// the books: stop instead of marking the rest of the library failed
export const MAX_FAILS_IN_A_ROW = 5;
export const MAX_NO_EXPORT_IN_A_ROW = 5;
export const MAX_EXPORT_UNSURE_IN_A_ROW = 3;
export const MAX_EXPORT_NAV_IN_A_ROW = 20;
export const PAUSE_MS = 1500;
export const DEFAULT_ACSM_PAUSE_MS = 12 * 1000;
export const MAX_ACSM_PAUSE_SEC = 300;
export const UPLOAD_START_MS = 30 * 1000;
// Wall-clock cap on one book's whole attempt (ACSM fetches, Export press, download
// finish). The slowest legitimate attempt stays well under it: an ACSM download is
// bounded by ACSM_TIMEOUT_MS twice over (fetch, then the save), and an Export download
// by UPLOAD_FINISH_MS (30 min) plus the 60 s press and 30 s start — about 45 min with
// slack for Chrome's throttled background-tab timers, which delay a single setTimeout
// by at most about a minute. Beyond that the book is stuck (the waits Chrome itself
// bounds have all been audited; the unbounded ones left are chrome.* service calls the
// page wraps), so it is failed and the run moves on. Tests pass a shorter
// deps.bookTimeoutMs.
export const BOOK_TIMEOUT_MS = 60 * 60 * 1000;

const KIND_WORD = { purchase: "purchases", upload: "uploads", family: "family-shared books" };
const KIND_ONE = { purchase: "purchase", upload: "upload", family: "family-shared book" };

// Thrown by an attempt the moment it notices its deadline has fired (the wrapper aborts
// the signal and every later dep call checks it), so a detached attempt stops before its
// next step instead of pressing Export or saving files for a book already being failed.
// An in-flight call can still land — a submitted menu click cannot be retracted, and the
// tab is re-navigated by the needRecover recovery before the next book — but nothing
// further is started for the old book. Inner catches rethrow this; the wrapper never
// sees it (the deadline's own record is the book's outcome).
class DeadlineAbort extends Error {
  constructor() { super("the book's deadline fired"); }
}
const DEADLINE_ABORT = new DeadlineAbort();

// the ACSM slot answered with the book body itself and its direct plain save then
// failed (downloadUrl's plainSave field): name the real cause in the error instead of
// a bare "no ACSM" that hides it
const PLAIN_SAVE_WORDS = { refused: "Chrome refused it", timeout: "it timed out", interrupted: "it was interrupted" };
const plainSaveCause = (got) => (got && got.plainSave
  ? `; the direct save failed (${PLAIN_SAVE_WORDS[got.plainSave] || got.plainSave})`
  : "");

// A purchase or family-shared book through the ACSM endpoint: the EPUB first. Only a
// clean "no ACSM" answer (HTTP 404 or an HTML/non-ACSM page on books.google.com) moves
// on to the PDF; when both EPUB and PDF answer with no ACSM (as DRM-free purchases do),
// fall back to the book's own Export dialog and record it as kind "plain". A 404/HTML
// answer never counts toward the five-failure sign-in stop (noCount: true). A download
// that was refused, interrupted, timed out or returned another HTTP error leaves the
// book failed (counting toward the streak) without trying PDF or the UI.
async function saveAcsm(deps, book, authuser, { kind = "purchase", uiCut = "", skipScanned = false, requireId = false, setPhase = () => {}, signal = null } = {}) {
  // an attempt whose deadline has fired stops before its next side effect, not after it
  const deadlineHit = () => signal && signal.aborted;
  const errors = [];
  let noAcsmFormats = 0;
  for (const format of ["epub", "pdf"]) {
    const req = { url: acsmUrl(book.id, format, book.title, authuser), filename: saveName(book.title, book.id, "acsm"), title: book.title, id: book.id };
    let got;
    if (deadlineHit()) throw DEADLINE_ABORT;
    setPhase(`fetching the ${format} ACSM download`);
    try {
      got = await deps.downloadUrl(req, { signal });
    } catch (err) {
      if (deadlineHit()) throw DEADLINE_ABORT;
      errors.push(`${format}: the request failed (${(err && err.message) || err})`);
      break;
    }
    if (deadlineHit()) throw DEADLINE_ABORT;
    if (got && got.ok && isAcsm(got.item)) {
      return { status: "downloaded", format: `acsm-${format}`, ...(got.expiresAt ? { expiresAt: got.expiresAt } : {}) };
    }
    if (got && got.plain) {
      // the ACSM slot answered with the DRM-free book itself (TASK-102): downloadAcsm
      // has already saved it, so record it like an Export-fallback plain book
      return { status: "downloaded", kind: "plain", source: kind, format: got.format };
    }
    if (got && (got.noAcsm || got.ok)) {
      // 404 or a non-ACSM page on books.google.com: no such ACSM for this format.
      // got.ok reaching here means downloadUrl answered ok for a non-ACSM body —
      // classifyAcsmResponse no longer produces that (the body would be saved plain
      // instead), so the discard is contract-drift protection the deps seam can still
      // simulate
      if (got.ok && got.item) {
        if (deadlineHit()) throw DEADLINE_ABORT;
        await deps.discard(got.item);
      }
      noAcsmFormats += 1;
      const detail = got.item && got.item.status === 404
        ? `HTTP 404, ${describeDownload(got.item)}`
        : describeDownload(got.item);
      errors.push(`${format}: Play Books answered with no ACSM (${detail})${plainSaveCause(got)}`);
      continue;
    }
    if (got && got.notAcsm) {
      errors.push(`${format}: Play Books answered with no ACSM (${describeDownload(got.item)})${plainSaveCause(got)}`);
    } else if (got && got.item && got.item.status && got.item.status !== 200) {
      errors.push(`${format}: Play Books answered HTTP ${got.item.status} (${describeDownload(got.item)})`);
    } else if (got && got.refused) {
      errors.push(`${format}: Chrome refused the download`);
    } else {
      errors.push(`${format}: the download ${got && got.noWord ? "never finished" : "was interrupted"}`);
    }
    break;
  }
  if (noAcsmFormats === 2) {
    if (isAudiobookId(book.id)) {
      return { status: "audiobook", noCount: true, error: `${errors.join("; ")}; Export not pressed: this is an audiobook, which has no PDF or EPUB` };
    }
    // a cut comes before the scanned-book guess: it is why Export wasn't pressed
    if (uiCut) {
      const cutReason = uiCut === "lang"
        ? "an earlier unknown UI language"
        : uiCut === "captcha"
          ? "a Google verification page"
          : uiCut === "nav"
            ? "repeated non-download page navigations"
            : "earlier unsure downloads";
      return {
        status: "failed",
        noCount: true,
        skippedUi: true,
        error: `${errors.join("; ")}; Export button skipped after ${cutReason}`,
      };
    }
    if (skipScanned && isScannedId(book.id)) {
      return {
        status: "captcha",
        noCount: true,
        error: `${errors.join("; ")}; Export not pressed: Google asked for a CAPTCHA before another book's file this run, and this looks like the same kind of book (scanned from print)`,
      };
    }
    if (deadlineHit()) throw DEADLINE_ABORT;
    const plain = await saveViaExport(deps, book, { acceptAcsm: true, requireId, setPhase, signal });
    if (plain.status === "downloaded") {
      const recover = plain.needRecover ? { needRecover: true } : {};
      if (plain.format === "acsm-epub" || plain.format === "acsm-pdf") {
        return { status: "downloaded", format: plain.format, triedExport: true, ...recover };
      }
      return { status: "downloaded", kind: "plain", source: kind, format: plain.format, triedExport: true, ...recover };
    }
    // Only exempt per-book missing-Export, non-download page navigations, and ui-cutting
    // states from the streak; real Export-fallback errors (interrupted downloads, broken
    // dialogs, HTML error pages) still count toward MAX_FAILS_IN_A_ROW.
    const exempt = !!(plain.noExportLabel || plain.unknownLang || plain.unsure || plain.captcha || plain.noCount);
    return {
      status: plain.notOffered ? "no-export" : plain.bookCaptcha ? "captcha" : "failed",
      ...(plain.bookCaptcha ? { bookCaptcha: true } : {}),
      ...(plain.notOffered ? { notOffered: true } : {}),
      triedExport: true,
      ...(plain.unsure ? { unsure: true } : {}),
      ...(plain.missingId ? { missingId: true } : {}),
      ...(plain.navigated ? { navigated: true } : {}),
      ...(plain.signedOut ? { signedOut: true } : {}),
      ...(plain.captcha ? { captcha: true } : {}),
      ...(plain.needRecover ? { needRecover: true } : {}),
      ...(plain.noExportLabel ? { noExportLabel: true } : {}),
      ...(plain.unknownLang ? { unknownLang: true, ...(plain.lang ? { lang: plain.lang } : {}) } : {}),
      ...(exempt ? { noCount: true } : {}),
      error: `${errors.join("; ")}; Export fallback: ${plain.error}`,
    };
  }
  return { status: "failed", error: errors.join("; ") };
}

// A book exported through its card's own Export button (an upload, or a DRM-free
// purchase whose ACSM URL 404ed). When a press navigates the tab to another page instead
// of starting a download, the destination (host/path when visible, without query) is
// recorded and the tab is restored to the library filter; for uploads that stops the
// uploads right there (a late file mustn't be taken for the next one, and upload URLs
// carry no volume id to check it against), while purchases/family tolerate up to
// MAX_EXPORT_NAV_IN_A_ROW in a row per kind. When no download starts while still on
// Play Books, uploads likewise stop after one unsure result, while purchase/family
// Export fallbacks tolerate up to MAX_EXPORT_UNSURE_IN_A_ROW in a row per kind and
// switch armUploadWatch to requireId: true after the first unsure so id-less downloads
// are refused on later purchase/family Exports and uploads (which carry no ?id=) are
// skipped for the rest of the run.
function navigationOutcome(url) {
  const navKind = url ? classifyNavigationUrl(url) : "other";
  const where = describePageUrl(url);
  if (navKind === "signed-out") {
    return { status: "failed", signedOut: true, error: `Export redirected to sign-in (${where})` };
  }
  if (navKind === "captcha") {
    return { status: "failed", captcha: true, error: `Export redirected to a Google verification page (${where})` };
  }
  return {
    status: "failed",
    navigated: true,
    needRecover: true,
    noCount: true,
    ...(navKind === "book-captcha" ? { bookCaptcha: true } : {}),
    error: navKind === "book-captcha"
      ? `Google asks for a CAPTCHA before this book's file (${where})`
      : url
      ? `Export opened a page (${where}) instead of starting a download`
      : `Export opened ${where} instead of starting a download`,
  };
}

async function saveViaExport(deps, book, { acceptAcsm = false, requireId = false, setPhase = () => {}, signal = null } = {}) {
  const deadlineHit = () => signal && signal.aborted;
  let pressed;
  if (deadlineHit()) throw DEADLINE_ABORT;
  setPhase("pressing Export");
  try {
    pressed = await deps.exportUpload(book, { acceptAcsm, ...(requireId ? { requireId: true } : {}) });
  } catch (err) {
    if (deadlineHit()) throw DEADLINE_ABORT;
    return { status: "failed", unsure: true, needRecover: true, error: `the Play Books tab stopped answering while Export was being pressed (${(err && err.message) || err})` };
  }
  if (deadlineHit()) throw DEADLINE_ABORT;
  if (!pressed || !pressed.ok) {
    if (pressed && (pressed.navigatedAway || pressed.navigatedTo)) {
      return navigationOutcome(pressed.navigatedTo || "");
    }
    return {
      status: "failed",
      ...(pressed && pressed.noExportLabel ? { noExportLabel: true } : {}),
      ...(pressed && pressed.notOffered ? { notOffered: true } : {}),
      ...(pressed && pressed.unknownLang ? { unknownLang: true, ...(pressed.lang ? { lang: pressed.lang } : {}) } : {}),
      error: (pressed && pressed.reason) || "the Export button could not be pressed",
    };
  }
  if (deadlineHit()) throw DEADLINE_ABORT;
  setPhase("waiting for the Export download");
  const item = await deps.awaitUpload(UPLOAD_START_MS);
  if (deadlineHit()) throw DEADLINE_ABORT;
  if (!item || item.noDownload) {
    if (item && (item.navigatedAway || item.navigatedTo)) {
      return navigationOutcome(item.navigatedTo || "");
    }
    if (item && item.tabCrashed) {
      return { status: "failed", unsure: true, needRecover: true, error: "the Play Books tab stopped answering after Export" };
    }
    if (item && item.mismatchedId) {
      return {
        status: "failed",
        unsure: true,
        error: `no matching Play Books download started after Export (saw download for another book id ${item.mismatchedId}; Chrome may have saved it in your Downloads folder)`,
      };
    }
    if (item && item.missingId) {
      return {
        status: "failed",
        unsure: true,
        missingId: true,
        error: "no id-verified Play Books download started after Export (an earlier Export was unsure, so an id-less download was not claimed; Chrome may have saved it in your Downloads folder)",
      };
    }
    const hosts = item && Array.isArray(item.unmatchedHosts) && item.unmatchedHosts.length
      ? ` (saw download from ${item.unmatchedHosts.join(", ")})`
      : "";
    return {
      status: "failed",
      unsure: true,
      error: hosts
        ? `no Play Books download started after Export${hosts}`
        : "no download started after Export (did Chrome ask to allow several downloads?)",
    };
  }
  const recover = item.navigatedAway ? { needRecover: true } : {};
  if (item.timedOut) return { status: "failed", ...recover, error: "the download didn't finish within 30 minutes" };
  if (item.state !== "complete") return { status: "failed", ...recover, error: "the download was interrupted" };
  const format = bookFormatOf(item);
  if (format) return { status: "downloaded", format, ...recover };
  // Some DRM purchases 404 on the guessed ACSM URL yet return a valid ACSM when their
  // own Export dialog button is pressed: accept explicit ACSM downloads (ADEPT MIME, or
  // .acsm name that passes isAcsm) so small untyped error bodies still fall through to
  // sizeKnownBook. Browser-initiated downloads don't expose file bytes here, so expiresAt
  // is omitted and isExpiredAcsm falls back to at + ACSM_FALLBACK_TTL_MS (15 min).
  if (acceptAcsm && isExplicitAcsm(item)) {
    const isPdfAcsm = pressed.format === "pdf"
      || /-pdf\.acsm(?:[?#]|$)/i.test(String(item.finalUrl || item.url || ""))
      || /-pdf\.acsm$/i.test(String(item.originalFilename || ""));
    const acsmFmt = isPdfAcsm ? "acsm-pdf" : "acsm-epub";
    return { status: "downloaded", format: acsmFmt, ...recover };
  }
  // untyped, with a name that says nothing either: it may well be the book, so it stays
  // in the downloads for the user to look at; a typed page or an empty file goes
  if (sizeKnownBook(item)) {
    return { status: "failed", ...recover, error: `Chrome couldn't tell whether the download is a PDF or an EPUB (${describeDownload(item)}); it was kept as ${String(item.filename || "").split(/[\\/]/).pop()}` };
  }
  if (deadlineHit()) throw DEADLINE_ABORT;
  await deps.discard(item);
  return { status: "failed", ...recover, error: `the download was neither a PDF nor an EPUB (${describeDownload(item)})` };
}

// an untyped download with something in it: neither a page nor an empty file
function sizeKnownBook(item) {
  const mime = String((item && item.mime) || "").split(";")[0].trim().toLowerCase();
  const size = Number(item && (item.fileSize ?? item.totalBytes));
  return (mime === "" || mime === "application/octet-stream") && size !== 0;
}

function runTally(thisRun) {
  const parts = [`${thisRun.downloaded} saved this run`];
  if (thisRun.failed) parts.push(`${thisRun.failed} failed`);
  if (thisRun["no-export"]) parts.push(`${thisRun["no-export"]} with no Export`);
  if (thisRun.captcha) parts.push(`${thisRun.captcha} behind a CAPTCHA`);
  if (thisRun.audiobook) parts.push(plural(thisRun.audiobook, "audiobook"));
  return parts.join(", ");
}

// One book's attempt under a wall-clock deadline: whichever of the attempt and the
// deadline settles first wins. `startAttempt(signal)` builds the attempt so the wrapper
// owns its abort signal. When the deadline does fire, the signal is aborted BEFORE the
// cleanup — every later dep call inside the attempt checks it and stops at
// DeadlineAbort, so the detached attempt never presses Export, starts a download or
// discards a file for a book already being failed (the loop is quiescent during this,
// so the page's watchers still belong to this attempt when deps.abortBook runs). The
// book is failed with the phase it was stuck in and what the cleanup actually did: a
// download that already completed is retained (it may be the book itself — its history
// entry and file stay, and the next run's retry overwrites it), never claimed as
// cancelled. A late rejection of the losing attempt is consumed by the catch attached
// before the race.
async function attemptWithinDeadline(deps, timeoutMs, startAttempt, phase) {
  const ctrl = new AbortController();
  const attempt = startAttempt(ctrl.signal);
  attempt.catch(() => {});
  let timer;
  const deadline = new Promise((resolve) => {
    timer = setTimeout(() => resolve({ bookDeadline: true }), timeoutMs);
  });
  let out;
  try {
    out = await Promise.race([attempt, deadline]);
  } finally {
    clearTimeout(timer);
  }
  if (!out || !out.bookDeadline) return out;
  const stuckAt = phase();
  ctrl.abort();
  let cleanup = {};
  if (typeof deps.abortBook === "function") {
    try {
      cleanup = (await deps.abortBook()) || {};
    } catch { /* the watches disarm all the same */ }
  }
  const mins = Math.max(1, Math.round(timeoutMs / 60000));
  const did = cleanup.cancelled
    ? "its download was cancelled"
    : cleanup.retainedComplete
      ? "a finished download was left in your Downloads folder"
      : "";
  // an Export-phase deadline counts as unsure, like any other Export that may have
  // started a download nobody can attribute: uploads have no ?id= to check a late file
  // against, so the uploads cut, and purchase/family Export fallbacks switch to
  // id-verified claiming
  const unsure = stuckAt === "pressing Export" || stuckAt === "waiting for the Export download";
  return {
    status: "failed",
    needRecover: true,
    ...(unsure ? { unsure: true } : {}),
    error: `the book didn't finish within ${plural(mins, "minute")} (${stuckAt})${did ? ` — ${did}` : ""} and the run moved on`,
  };
}

export async function runExport(deps, { authuser = "0" } = {}) {
  let state = (await deps.load()) || {};
  let handled = 0;
  let failsInARow = 0;
  const thisRun = { downloaded: 0, failed: 0, "no-export": 0, captcha: 0, audiobook: 0, skipped: 0, duplicates: 0 };
  const listed = {};
  const notes = [];
  const seenThisRun = new Set();
  let ended = "done";
  let uploadsCut = false;
  let plainCut = false;
  let globalUiCut = "";
  let requireExportId = false;
  // once one book's Export met Google's per-book CAPTCHA, the other scanned books would
  // each open one too: they are recorded "captcha" without pressing (every other
  // Export-button book is still pressed)
  let sawBookCaptcha = false;
  let plainNoExportNoted = false;
  const redownloadExpired = Boolean(deps.redownloadExpired);
  const acsmPauseMs = Number.isFinite(deps.acsmPauseMs) && deps.acsmPauseMs >= 0
    ? deps.acsmPauseMs
    : DEFAULT_ACSM_PAUSE_MS;
  let needAcsmGap = false;
  let acsmGapAt = NaN;

  outer:
  for (const kind of deps.kinds) {
    if (deps.stopped()) { ended = "stopped"; break; }
    if (deps.limit != null && handled >= deps.limit) { ended = "limit"; break; }
    if (kind === "upload" && (globalUiCut || requireExportId)) {
      uploadsCut = true;
      if (!globalUiCut && requireExportId) {
        notes.push("An earlier Export didn't start a download Leket could follow, so uploads were skipped this run (a late file mustn't be taken for an upload) — start again to export your uploads");
      }
      continue;
    }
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
    if (got && got.note === "show-all-no-growth") notes.push(`Play Books showed ${plural(books.length, KIND_ONE[kind])} and “show all” added no more (that may be all of them; if you have more, press “Show all” on the Play Books tab before starting again)`);
    if (got && got.note === "show-all-stuck") notes.push(`Play Books' “show all” was already on and didn't come back to the full list, so this run listed only ${plural(books.length, KIND_ONE[kind])} — start again to take the rest`);
    // Books shared to the family library appear under both ?source=purchases and
    // ?source=family-shared: skip any id already seen in an earlier filter this run so
    // purchases aren't re-downloaded or overwritten as family in the same run.
    const unseen = books.filter((b) => !seenThisRun.has(b.id));
    thisRun.duplicates += books.length - unseen.length;
    for (const b of unseen) seenThisRun.add(b.id);
    const nowMs = redownloadExpired ? Date.parse(deps.now()) : NaN;
    // books no run has tried come first; expired ACSMs (when opted in) next;
    // ones an earlier run failed are retried last
    const fresh = unseen.filter((b) => !state[b.id]);
    const expired = redownloadExpired
      ? unseen.filter((b) => state[b.id] && state[b.id].status === "downloaded" && !isDone(state[b.id], { redownloadExpired: true, nowMs }))
      : [];
    const retry = unseen.filter((b) => state[b.id] && state[b.id].status !== "downloaded" && !isDone(state[b.id]));
    const todo = [...fresh, ...expired, ...retry];
    thisRun.skipped += unseen.length - todo.length;
    if (needAcsmGap && kind !== "upload" && todo.length > 0
      && !deps.stopped() && !(deps.limit != null && handled >= deps.limit)) {
      const nowAfterList = Date.parse(deps.now());
      const elapsed = Number.isFinite(acsmGapAt) && Number.isFinite(nowAfterList)
        ? Math.max(0, nowAfterList - acsmGapAt) : 0;
      const waitMs = Math.max(0, Math.max(PAUSE_MS, acsmPauseMs) - elapsed);
      if (waitMs > 0) {
        if (waitMs > PAUSE_MS) {
          deps.say(`Waiting ${Math.round(waitMs / 1000)}s before ${KIND_WORD[kind]}…`);
        }
        await deps.pause(waitMs);
      }
      needAcsmGap = false;
      acsmGapAt = NaN;
    }
    let noExportInARow = 0;
    let unsureInARow = 0;
    let navInARow = 0;
    let kindUiCut = globalUiCut;
    for (let i = 0; i < todo.length; i += 1) {
      if (deps.stopped()) { ended = "stopped"; break outer; }
      if (deps.limit != null && handled >= deps.limit) { ended = "limit"; break outer; }
      const book = todo[i];
      const isRetry = i >= fresh.length + expired.length;
      const prev = state[book.id];
      // Preserve kind "purchase" when a later family-only run updates a shared purchase
      const entryKind = (kind === "family" && prev
        && (prev.kind === "purchase" || (prev.kind === "plain" && prev.source === "purchase")))
        ? "purchase"
        : kind;
      const tally = handled > 0 ? ` (${runTally(thisRun)})` : "";
      deps.say(`${KIND_WORD[kind]}: ${i + 1} of ${todo.length}${tally} — ${book.title || book.id}`);
      let out;
      const bookPhase = { label: "starting this book" };
      const setPhase = (label) => { bookPhase.label = label; };
      const timeoutMs = Number.isFinite(deps.bookTimeoutMs) && deps.bookTimeoutMs > 0
        ? deps.bookTimeoutMs
        : BOOK_TIMEOUT_MS;
      try {
        out = await attemptWithinDeadline(
          deps,
          timeoutMs,
          (signal) => (kind === "upload"
            ? saveViaExport(deps, book, { setPhase, signal })
            : saveAcsm(deps, book, authuser, { kind: entryKind, uiCut: kindUiCut, skipScanned: sawBookCaptcha, requireId: requireExportId, setPhase, signal })),
          () => bookPhase.label,
        );
      } catch (err) {
        out = { status: "failed", error: (err && err.message) || String(err) };
      }
      const { unsure, missingId, navigated, signedOut, captcha, needRecover, unknownLang, lang, noExportLabel, notOffered, noCount, skippedUi, triedExport, bookCaptcha, ...result } = out;
      if (skippedUi) plainCut = true;
      if (bookCaptcha && kind !== "upload") sawBookCaptcha = true;
      // A failed opted-in expired-ACSM re-download intentionally replaces the prior
      // downloaded record with status "failed" so the error lands in the manifest and
      // the next run retries it even without the checkbox; unreached expired books keep
      // their prior record.
      const at = deps.now();
      state = record(state, makeEntry({ ...book, kind: entryKind, ...result, at }));
      await deps.save(state);
      handled += 1;
      thisRun[result.status] += 1;
      if (signedOut) {
        ended = "signed-out";
        break outer;
      }
      if (captcha) {
        globalUiCut = "captcha";
        kindUiCut = "captcha";
        if (kind === "upload") {
          uploadsCut = true;
          notes.push("Play Books showed a Google verification page, so no more uploads were pressed this run — open Play Books in Chrome to check, then start again");
          break;
        }
        plainCut = true;
        notes.push("Play Books showed a Google verification page, so no more Export-button books were pressed this run — open Play Books in Chrome to check, then start again");
      } else if (unknownLang) {
        globalUiCut = "lang";
        kindUiCut = "lang";
        const langTag = lang ? ` (${lang})` : "";
        if (kind === "upload") {
          uploadsCut = true;
          notes.push(`Play Books is in a language Leket doesn't know${langTag}, so no more uploads were pressed this run — switch Play Books to English or Hebrew, then start again`);
          break;
        }
        plainCut = true;
        notes.push(`Play Books is in a language Leket doesn't know${langTag}, so no more Export-button books were pressed this run — switch Play Books to English or Hebrew, then start again`);
      } else if (navigated) {
        unsureInARow = 0;
        noExportInARow = 0;
        navInARow += 1;
        if (kind === "upload") {
          // one upload Export opening another page is the same hazard as an unsure one:
          // a late file mustn't be taken for the next upload, and there is no ?id= to
          // check it against, so uploads stop here rather than after MAX_EXPORT_NAV_IN_A_ROW
          kindUiCut = "nav";
          uploadsCut = true;
          notes.push("One upload's Export opened another page instead of downloading, so no more uploads were pressed this run (a late file mustn't be taken for the next one). If Chrome asked whether Play Books may download several files, allow it; then start again");
          break;
        }
        if (navInARow >= MAX_EXPORT_NAV_IN_A_ROW) {
          // uploads never get here: their first nav already cut them above
          kindUiCut = "nav";
          plainCut = true;
          notes.push(`${MAX_EXPORT_NAV_IN_A_ROW} Export-button books in a row in ${KIND_WORD[kind]} opened another page instead of downloading, so no more Export-button books were pressed in ${KIND_WORD[kind]}`);
        }
      } else if (unsure) {
        navInARow = 0;
        unsureInARow += 1;
        if (kind === "upload") {
          kindUiCut = "unsure";
          uploadsCut = true;
          notes.push("One upload's Export didn't lead to a download Leket could follow, so no more uploads were pressed this run (a late file mustn't be taken for the next one). If Chrome asked whether Play Books may download several files, allow it; then start again");
          break;
        }
        requireExportId = true;
        if (missingId) {
          kindUiCut = "unsure";
          plainCut = true;
          notes.push(`An Export-button book in ${KIND_WORD[kind]} downloaded without a volume id after an earlier unsure Export, so no more Export-button books were pressed in ${KIND_WORD[kind]} (a late file mustn't be taken for the next one)`);
        } else if (unsureInARow >= MAX_EXPORT_UNSURE_IN_A_ROW) {
          kindUiCut = "unsure";
          plainCut = true;
          notes.push(`${MAX_EXPORT_UNSURE_IN_A_ROW} Export-button books in a row in ${KIND_WORD[kind]} didn't lead to a download Leket could follow, so no more Export-button books were pressed in ${KIND_WORD[kind]}. If Chrome asked whether Play Books may download several files, allow it; then start again`);
        }
      } else if (noExportLabel) {
        navInARow = 0;
        unsureInARow = 0;
        noExportInARow += 1;
        if (noExportInARow >= MAX_NO_EXPORT_IN_A_ROW) {
          if (kind === "upload") {
            uploadsCut = true;
            notes.push(`Play Books didn't show an Export option on ${MAX_NO_EXPORT_IN_A_ROW} uploads in a row, so no more uploads were pressed this run — Play Books may be in a language Leket doesn't know or have renamed Export`);
            break;
          }
          // books recorded as no-export get the end line's own sentence instead
          if (!plainNoExportNoted && !notOffered) {
            plainNoExportNoted = true;
            notes.push(`${MAX_NO_EXPORT_IN_A_ROW} Export-button books in a row had no Export menu item — if Play Books is in another language or renamed Export, switch Play Books to English or Hebrew and start again`);
          }
        }
      } else if (kind === "upload" || triedExport) {
        noExportInARow = 0;
        unsureInARow = 0;
        navInARow = 0;
      }
      if (needRecover && !kindUiCut && i < todo.length - 1 && !deps.stopped()
        && !(deps.limit != null && handled >= deps.limit)
        && typeof deps.recoverTab === "function") {
        deps.say(`Returning the Play Books tab to ${KIND_WORD[kind]}…`);
        try {
          await deps.recoverTab(kind);
        } catch (recErr) {
          kindUiCut = "unsure";
          const msg = (recErr && recErr.message) || recErr;
          if (kind === "upload") {
            uploadsCut = true;
            notes.push(`Couldn't return the Play Books tab to your uploads (${msg}), so no more uploads were pressed this run`);
            break;
          }
          plainCut = true;
          notes.push(`Couldn't return the Play Books tab to ${KIND_WORD[kind]} (${msg}), so no more Export-button books were pressed in ${KIND_WORD[kind]}`);
        }
      }
      // a book an earlier run failed failing again, a 404/HTML non-ACSM answer, a missing
      // Export menu item, an unknown UI language, a verification page, or an unsure Export
      // says nothing about whether the session is signed out
      if (result.status === "downloaded") failsInARow = 0;
      else if (!isRetry && !noCount && !unknownLang && !noExportLabel && !captcha && !unsure) failsInARow += 1;
      if (failsInARow >= MAX_FAILS_IN_A_ROW) { ended = "fails"; break outer; }
      const isAcsmDownload = result.status === "downloaded"
        && (result.format === "acsm-epub" || result.format === "acsm-pdf");
      needAcsmGap = false;
      acsmGapAt = NaN;
      if (i < todo.length - 1 && !deps.stopped() && !(deps.limit != null && handled >= deps.limit)) {
        const waitMs = isAcsmDownload ? Math.max(PAUSE_MS, acsmPauseMs) : PAUSE_MS;
        if (waitMs > PAUSE_MS) {
          deps.say(`${KIND_WORD[kind]}: ${i + 1} of ${todo.length} — saved; ${runTally(thisRun)} — waiting ${Math.round(waitMs / 1000)}s before the next book…`);
        }
        await deps.pause(waitMs);
      } else if (isAcsmDownload) {
        needAcsmGap = true;
        acsmGapAt = Date.parse(at);
      }
    }
  }
  if (ended === "done") {
    if (plainCut && uploadsCut) ended = "export-and-upload-unsure";
    else if (plainCut) ended = "export-unsure";
    else if (uploadsCut) ended = "upload-unsure";
  }
  return { ended, state, thisRun, listed, notes, counts: counts(state) };
}

// Wait `ms` preferring a foreground-tab timer (`injectPause`) so Chrome doesn't throttle
// background timers; if injection fails or returns early (without the smoke harness's
// `capped: true` flag), finish the remaining wait locally so an injection failure does not
// skip the wait. `stopWait` (optional) cuts either wait short immediately.
export async function pauseWithFallback(ms, {
  injectPause,
  stopWait = null,
  stopped = () => false,
  onFallback = () => {},
  now = () => Date.now(),
  sleep = (waitMs, race) => {
    let timer;
    const wait = new Promise((r) => { timer = setTimeout(r, waitMs); });
    return (race ? Promise.race([wait, race]) : wait).finally(() => clearTimeout(timer));
  },
} = {}) {
  const want = Math.max(0, Number(ms) || 0);
  if (stopped() || want <= 0) return;
  const deadline = now() + want;
  const injected = Promise.resolve().then(() => injectPause(want)).catch(() => null);
  const res = stopWait
    ? await Promise.race([injected, stopWait.then(() => ({ stopped: true }))])
    : await injected;
  if (stopped() || (res && (res.stopped || res.capped))) return;
  const left = deadline - now();
  if (left > 0 && (!res || left > 50)) onFallback();
  while (!stopped()) {
    const remaining = deadline - now();
    if (remaining <= 0) return;
    await sleep(remaining, stopWait);
  }
}

// the status line for a finished run
export function summary({ ended, thisRun, listed = {}, notes = [], counts: c }) {
  const noExport = thisRun["no-export"] || 0;
  const parts = [
    `${plural(thisRun.downloaded, "book")} saved`,
    thisRun.failed ? `${thisRun.failed} failed` : "",
    noExport ? `${noExport} with no Export in Play Books` : "",
    thisRun.captcha ? `${thisRun.captcha} behind a Google CAPTCHA` : "",
    thisRun.audiobook ? `${plural(thisRun.audiobook, "audiobook")} left out` : "",
    thisRun.skipped ? `${thisRun.skipped} already done` : "",
  ].filter(Boolean).join(", ");
  const found = Object.entries(listed).map(([k, n]) => plural(n, KIND_ONE[k])).join(", ");
  const dupNote = thisRun.duplicates ? ` (${thisRun.duplicates} also in an earlier filter)` : "";
  const lead = {
    done: "Finished.",
    stopped: "Stopped.",
    limit: "Stopped at the number of books you asked for.",
    "signed-out": "Stopped: Play Books redirected to sign-in — sign in again, then start again.",
    fails: `Stopped after ${MAX_FAILS_IN_A_ROW} failures in a row — check that you're still signed in to Play Books and that Chrome isn't blocking downloads from it, then start again.`,
    "upload-unsure": "Finished, except the uploads.",
    "export-unsure": "Finished, except some Export-button books.",
    "export-and-upload-unsure": "Finished, except the uploads and some Export-button books.",
    "list-failed": "Stopped: the library couldn't be listed.",
  }[ended] || "Finished.";
  return [
    `${lead} This run: ${parts}.`,
    found ? `Listed ${found}${dupNote}.` : "",
    ...notes.map((n) => `${n}.`),
    noExport ? "Where Play Books' menu has no Export for a book, Leket can't save it; the manifest marks these “no-export”. If you do see Export on one of them, Play Books may have renamed it." : "",
    thisRun.captcha ? "Google hands some books, mostly old public-domain ones, out only after a CAPTCHA, which Leket can't answer; the manifest marks these “captcha”. To save one, press Export on it in Play Books yourself, or look for a free copy elsewhere." : "",
    thisRun.audiobook ? "Audiobooks have no PDF or EPUB to save; the manifest marks them “audiobook”." : "",
    `In all: ${c.status.downloaded} of ${plural(c.total, "book")} saved.`,
  ].filter(Boolean).join(" ");
}
