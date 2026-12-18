// Play Books download helpers, kept free of the DOM and global chrome.* so the node tests
// can drive them directly with stand-ins for fetch and chrome.downloads.
import { trackDownload } from "../../lib/download.js";
import { saveName, isAcsm, isExplicitAcsm, bookFormatOf, fromBookHost, urlVolumeId, isGoogleHost } from "./urls.js";

export const ACSM_TIMEOUT_MS = 3 * 60 * 1000;
export const UPLOAD_FINISH_MS = 30 * 60 * 1000;
// how long downloads.search may take to answer inside the watcher: a rejection is
// already caught, but a wedged downloads service would otherwise hang the run until the
// per-book deadline (BOOK_TIMEOUT_MS) — this bounds the wait and falls back to "unknown"
const SEARCH_BOUND_MS = 10 * 1000;
const ACSM_PARSE_MAX_BYTES = 256 * 1024;

// resolve with fallback when promise neither resolves nor rejects within ms
function bounded(promise, ms, fallback) {
  let timer;
  const cap = new Promise((resolve) => { timer = setTimeout(() => resolve(fallback), ms); });
  return Promise.race([promise, cap]).finally(() => clearTimeout(timer));
}

// Extract the <expiration> timestamp from an Adobe ADEPT ACSM XML document and normalize
// it to an ISO-8601 UTC string, or null when missing/unparseable.
export function parseAcsmExpiration(xml) {
  if (typeof xml !== "string" || !xml) return null;
  const stripped = xml.replace(/<!--[\s\S]*?-->/g, "");
  const m = /<(?:[A-Za-z0-9_.-]+:)?expiration(?:\s[^>]*)?>\s*([^<]+?)\s*<\/(?:[A-Za-z0-9_.-]+:)?expiration>/i.exec(stripped);
  if (!m) return null;
  const raw = m[1].trim();
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw)) return null;
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

function isOnBooksHost(url) {
  try {
    return new URL(url).hostname.toLowerCase() === "books.google.com";
  } catch {
    return false;
  }
}

// Map a credentialed ACSM fetch response (either its headers on a non-2xx status, or its
// headers + blob size on a 2xx status) into the outcome shape saveAcsm consumes.
// - 404 or non-ACSM 2xx on books.google.com -> noAcsm: true (try PDF / Export UI fallback,
//   exempt from the five-failure stop).
// - non-ACSM 2xx off books.google.com (e.g. redirect to accounts.google.com) -> notAcsm: true,
//   noAcsm: false (described as "no ACSM", stops the book, counts toward the streak).
// - other HTTP errors -> ok: false with status (described as HTTP <status>, counts).
export function classifyAcsmResponse({ status, ok, mime = "", size = -1, finalUrl = "" }) {
  const cleanMime = String(mime || "").split(";")[0].trim().toLowerCase();
  const onBooksHost = isOnBooksHost(finalUrl);
  if (status === 404) {
    return { ok: false, noAcsm: onBooksHost, item: { mime: cleanMime, fileSize: -1, finalUrl, status: 404 } };
  }
  if (!ok) {
    return { ok: false, item: { mime: cleanMime, fileSize: -1, finalUrl, status } };
  }
  const item = { mime: cleanMime, fileSize: size, finalUrl, status };
  if (!isAcsm(item)) {
    return { ok: false, noAcsm: onBooksHost, notAcsm: true, item };
  }
  return { ok: true, item };
}

// Fetch the ACSM response before touching chrome.downloads: DRM-free purchases return 404
// text/html here, which would otherwise fail in Chrome's downloads tray as "file wasn't
// available on site" before falling back to the Export UI.
export async function downloadAcsm(req, {
  downloads,
  fetchImpl = fetch,
  createObjectURL = URL.createObjectURL,
  revokeObjectURL = URL.revokeObjectURL,
  timeoutMs = ACSM_TIMEOUT_MS,
  signal = null,
} = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  // an aborted attempt cancels the in-flight fetch too (no stray file — the .acsm
  // token, or the plain book below — may land for a book the run already gave up on).
  // The window the signal cannot reach is the save: a deadline firing between the
  // fetch answering and the save finishing is caught by the aborted checks around
  // trackDownload, which cancel and erase the stray file; everything after downloadUrl
  // returns is the caller's deadline checks.
  const fetchSignal = signal ? AbortSignal.any([ctrl.signal, signal]) : ctrl.signal;
  let res;
  try {
    res = await fetchImpl(req.url, { credentials: "include", signal: fetchSignal });
  } catch (err) {
    clearTimeout(timer);
    if (err && err.name === "AbortError") return { ok: false, item: null, noWord: true };
    throw err;
  }
  const mime = res.headers.get("content-type") || "";
  const finalUrl = res.url || req.url;
  if (!res.ok) {
    clearTimeout(timer);
    res.body?.cancel?.().catch(() => {});
    return classifyAcsmResponse({ status: res.status, ok: false, mime, finalUrl });
  }
  let blob;
  try {
    blob = await res.blob();
  } catch (err) {
    clearTimeout(timer);
    if (err && err.name === "AbortError") return { ok: false, item: null, noWord: true };
    throw err;
  }
  clearTimeout(timer);
  const checked = classifyAcsmResponse({ status: res.status, ok: true, mime, size: blob.size, finalUrl });
  // a 200 whose body is a real PDF or EPUB is the DRM-free book itself, not a failed
  // ACSM (TASK-102): it is saved below as a plain book instead of being dropped. The
  // title and id to name the file by are part of the plain test: without them nothing
  // saves, and the book-shaped body returns here instead of reaching the ACSM save,
  // which would write it under the .acsm filename (r1 review)
  const plainFmt = (!checked.ok && checked.item && req.title != null && req.id != null)
    ? bookFormatOf(checked.item)
    : null;
  if (!checked.ok && !plainFmt) return checked;

  let expiresAt = null;
  if (checked.ok && blob.size <= ACSM_PARSE_MAX_BYTES && typeof blob.text === "function") {
    try {
      expiresAt = parseAcsmExpiration(await blob.text());
    } catch {
      expiresAt = null;
    }
  }

  const blobUrl = createObjectURL(blob);
  // stop a claimed save and leave nothing behind: cancel it, remove its file, then
  // erase its history entry — erase alone drops the entry but not the file, so a save
  // that finished before the abort kept a stray .acsm on disk (r2 review); an
  // unfinished save has no file, where removeFile just refuses. Both saves drop on an
  // abort: an .acsm is never the book, and a plain book caught by the deadline
  // belongs to an attempt the run already failed, whose retry re-downloads it.
  // armUploadWatch is the deliberate contrast: it follows downloads it did not start,
  // so it re-reads and retains one that already finished — it may be the book itself
  const drop = async (mid) => {
    try { await downloads.cancel(mid); } catch { /* already ended */ }
    try { await downloads.removeFile(mid); } catch { /* no file, or already gone */ }
    try { await downloads.erase({ id: mid }); } catch { /* already gone */ }
  };
  try {
    if (signal && signal.aborted) return { ok: false, item: null, noWord: true };
    if (plainFmt) {
      // the plain save mirrors the ACSM save's guards: a deadline firing mid-save
      // leaves nothing behind, and a timeout mid-save is dropped so a late finish
      // can't land under this book's name. A refused, interrupted or timed-out save
      // falls back to the checked no-ACSM shape, whose Export fallback still tries,
      // carrying plainSave so the error can name the real cause (r1 review)
      let plainId = null;
      const saved = await trackDownload(downloads, { url: blobUrl, filename: saveName(req.title, req.id, plainFmt), conflictAction: "overwrite" }, {
        timeout: timeoutMs,
        onStart: (mid) => { plainId = mid; },
      });
      if (signal && signal.aborted) {
        if (plainId != null) await drop(plainId);
        return { ok: false, item: null, noWord: true };
      }
      if (saved === true) return { plain: true, format: plainFmt };
      if (saved === null && plainId != null) await drop(plainId);
      return { ...checked, plainSave: saved === null ? "timeout" : plainId == null ? "refused" : "interrupted" };
    }
    let id = null;
    const ok = await trackDownload(downloads, { url: blobUrl, filename: req.filename, conflictAction: "overwrite" }, {
      timeout: timeoutMs,
      onStart: (mid) => { id = mid; },
    });
    if (signal && signal.aborted) {
      // the deadline fired while the save ran (or just before it started): leave
      // nothing — not even the history entry or a finished file — for a book the run
      // already recorded failed
      if (id != null) await drop(id);
      return { ok: false, item: null, noWord: true };
    }
    if (ok === null) {
      if (id != null) {
        // never finished within the timeout: stop it, so a late finish can't land
        // under this book's name while the next run retries it (a save that completed
        // right at the timeout is unverified too, so its file goes as well)
        await drop(id);
      }
      return { ok: false, item: null, noWord: true };
    }
    if (ok === true) return { ok: true, item: checked.item, noWord: false, ...(expiresAt ? { expiresAt } : {}) };
    // trackDownload resolves false without calling onStart when downloads.download() rejects
    if (id == null) return { ok: false, item: null, noWord: false, refused: true };
    return { ok: false, item: checked.item, noWord: false };
  } finally {
    revokeObjectURL(blobUrl);
  }
}

// The download a pressed Export starts is Chrome's next download from Play Books' own
// hosts (uploads from books.googleusercontent.com, DRM-free purchases from
// books.google.com or redirected from it). Armed just before the press, the watcher
// names it into the Play Books folder and follows it to its end; other downloads pass
// through untouched. Its size isn't known yet when it is named, so the name takes the
// type, then the file name, and anything else gets a neutral extension: the run checks
// the finished file and discards it if it is no book.
export function armUploadWatch(book, { downloads, finishMs = UPLOAD_FINISH_MS, searchBoundMs = SEARCH_BOUND_MS, acceptAcsm = false, requireId = false } = {}) {
  let downloadId = null;
  let originalFilename = "";
  const unmatchedHosts = new Set();
  let mismatchedId = null;
  let missingId = false;
  let resolveCreated;
  const created = new Promise((resolve) => { resolveCreated = resolve; });
  const naming = (item, suggest) => {
    if (downloadId == null) {
      if (fromBookHost(item)) {
        const gotId = urlVolumeId(item.finalUrl) || urlVolumeId(item.url);
        if (gotId && book && book.id && gotId !== book.id) {
          mismatchedId = gotId;
          suggest();
          return;
        }
        if (requireId && (!gotId || !book || !book.id)) {
          missingId = true;
          suggest();
          return;
        }
        downloadId = item.id;
        originalFilename = item.filename || "";
        const fmt = bookFormatOf({ mime: item.mime, filename: item.filename, fileSize: -1 });
        const ext = fmt || (acceptAcsm && isExplicitAcsm(item, { requireSize: false }) ? "acsm" : "download");
        suggest({ filename: saveName(book.title, book.id, ext), conflictAction: "overwrite" });
        resolveCreated(item.id);
        return;
      }
      for (const candidate of [item && item.finalUrl, item && item.url]) {
        try {
          const u = new URL(candidate);
          if ((u.protocol === "http:" || u.protocol === "https:") && isGoogleHost(u.hostname)) {
            unmatchedHosts.add(u.hostname.toLowerCase());
            break;
          }
        } catch { /* ignore */ }
      }
    }
    suggest();
  };
  const withOriginal = (it) => (it && originalFilename ? { ...it, originalFilename } : it);
  downloads.onDeterminingFilename.addListener(naming);
  const disarm = () => downloads.onDeterminingFilename.removeListener(naming);
  const diagnostics = () => ({ unmatchedHosts: [...unmatchedHosts], mismatchedId, missingId });
  // ms to wait for the download to start; then up to finishMs (30 minutes) for it to finish
  const wait = async (ms, { cancelWait = null } = {}) => {
    let timer;
    const racers = [created, new Promise((resolve) => { timer = setTimeout(() => resolve(null), ms); })];
    if (cancelWait) racers.push(cancelWait.then(() => null, () => null));
    const id = await Promise.race(racers);
    clearTimeout(timer);
    disarm();
    if (id == null) return null;
    const timedOut = await new Promise((resolve) => {
      let settled = false;
      const done = setTimeout(() => finish(true), finishMs);
      function finish(wasTimeout) {
        if (settled) return;
        settled = true;
        clearTimeout(done);
        downloads.onChanged.removeListener(on);
        resolve(wasTimeout);
      }
      function on(delta) {
        const s = delta.id === id && delta.state && delta.state.current;
        if (s === "complete" || s === "interrupted") finish(false);
      }
      downloads.onChanged.addListener(on);
      downloads.search({ id }).then(([it]) => {
        if (it && (it.state === "complete" || it.state === "interrupted")) finish(false);
      }, () => {});
    });
    if (timedOut) {
      const [current] = await bounded(downloads.search({ id }), searchBoundMs, []).catch(() => []);
      if (current && current.state === "complete") return withOriginal(current);
      // still running after 30 minutes (Play Books uploads cap at 100 MB, so a 30-min
      // hang is stalled): cancel and erase it, matching downloadAcsm, so a late file
      // doesn't land under this book's name after it was recorded failed. When the
      // search never answers, cancelling is still the right call: the file may be
      // complete but unverifiable, and it must not sit under this book's name.
      try { await downloads.cancel(id); } catch { /* already ended */ }
      try { await downloads.erase({ id }); } catch { /* already gone */ }
      return { id, state: "interrupted", timedOut: true };
    }
    const [item] = await bounded(downloads.search({ id }), searchBoundMs, []).catch(() => []);
    return withOriginal(item || null);
  };
  // stop following this book (the per-book deadline in run.js calls this through the
  // page): drop the naming listener and, if a download was claimed, stop it. A completed
  // download is RETAINED — its file and history stay, since it may be the book itself,
  // and a failed record's next retry overwrites it — while only a confirmed interrupted
  // download is erased, so nothing unfinished lands under this book's name after the run
  // gave up on it. When the search never answers, the state is unknown, so only the
  // erase is skipped — erasing an unknown download could erase a completed book — while
  // the cancel still fires, where it is harmless on a completed download. Returns what
  // it did, for the deadline's failure record.
  const cancel = async () => {
    disarm();
    if (downloadId == null) return { cancelled: false };
    const [current] = await bounded(downloads.search({ id: downloadId }), searchBoundMs, []).catch(() => []);
    if (current && current.state === "complete") return { cancelled: false, retainedComplete: true };
    try { await downloads.cancel(downloadId); } catch { /* already ended */ }
    // re-read before erasing: the download can finish between the first look and the
    // cancel, and only a confirmed non-complete terminal state loses its history
    const [after] = await bounded(downloads.search({ id: downloadId }), searchBoundMs, []).catch(() => []);
    if (after && after.state === "interrupted") {
      try { await downloads.erase({ id: downloadId }); } catch { /* already gone */ }
      return { cancelled: true };
    }
    return after && after.state === "complete" ? { cancelled: false, retainedComplete: true } : { cancelled: false };
  };
  return { wait, disarm, cancel, diagnostics };
}
