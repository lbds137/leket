// The Play Books page: exports the library in the Play Books tab the popup matched, one
// book at a time. The run itself (src/modules/playbooks/run.js) decides what to take and
// when to stop; this page wires it to Chrome: the tab it navigates between the library's
// filters, the driver steps it injects there (src/modules/playbooks/driver.js), the
// downloads, and the state kept in chrome.storage.local, so a later run skips what an
// earlier one saved. Purchases and family-shared books download by URL from the same
// endpoint their Export button uses; an upload's file comes from a signed link only its
// own Export button holds, so for uploads the driver presses it.
import { match } from "../registry.js";
import { listLibrary, exportUpload, pauseInTab } from "./driver.js";
import { runExport, summary } from "./run.js";
import { buildManifest, counts, KINDS } from "./manifest.js";
import { libraryUrl, authuserOf, saveName, isAcsm, bookFormatOf, fromBookHost, FOLDER } from "./urls.js";
import { trackDownload } from "../../lib/download.js";
import { plural } from "../../lib/plural.js";

const STORE_KEY = "playbooks.books";
const MANIFEST_NAME = `${FOLDER}/playbooks-manifest.json`;
const $ = (id) => document.getElementById(id);
const line = $("status");
const say = (text, cls = "") => { line.textContent = text; line.className = cls; line.hidden = false; };

const NO_TAB = "This page was opened without a Play Books tab: close it, open play.google.com/books, click the toolbar button, and start again.";
const rawTab = new URLSearchParams(location.search).get("tab");
const tabId = rawTab && /^\d+$/.test(rawTab) ? Number(rawTab) : null;

const load = async () => (await chrome.storage.local.get(STORE_KEY))[STORE_KEY] || {};
const save = (state) => chrome.storage.local.set({ [STORE_KEY]: state });

// one injected step, given up on after `ms`: a frozen or discarded tab never answers
async function inject(func, args, ms) {
  let timer;
  try {
    const [res] = await Promise.race([
      chrome.scripting.executeScript({ target: { tabId }, func, args }),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("the Play Books tab stopped answering")), ms); }),
    ]);
    return res && res.result;
  } finally {
    clearTimeout(timer);
  }
}

// the Books tab to a filter page, in front, once it has loaded; a load that lands
// anywhere but the Play Books library (a sign-in page) fails the listing
async function openFilter(kind, authuser) {
  const url = libraryUrl(kind, authuser);
  let on;
  let timer;
  const unhook = () => { clearTimeout(timer); chrome.tabs.onUpdated.removeListener(on); };
  const loaded = new Promise((resolve, reject) => {
    timer = setTimeout(() => { unhook(); reject(new Error("the library page didn't load within a minute")); }, 60000);
    on = (id, info, tab) => {
      if (id !== tabId || info.status !== "complete") return;
      unhook();
      const at = match(tab && tab.url);
      if (at && at.id === "playbooks") resolve();
      else reject(new Error("the Play Books tab left the library (signed out?)"));
    };
    chrome.tabs.onUpdated.addListener(on);
  });
  let tab;
  try {
    tab = await chrome.tabs.update(tabId, { url, active: true });
  } catch (err) {
    unhook();
    throw err;
  }
  try { await chrome.windows.update(tab.windowId, { focused: true }); } catch { /* the tab update already brought it forward */ }
  await loaded;
}

// The download a pressed Export starts is Chrome's next download from Play Books' own
// hosts (uploads from books.googleusercontent.com, DRM-free purchases from
// books.google.com or redirected from it). Armed just before the press, the watcher
// names it into the Play Books folder and follows it to its end; other downloads pass
// through untouched. Its size isn't known yet when it is named, so the name takes the
// type, then the file name, and anything else gets a neutral extension: the run checks
// the finished file and discards it if it is no book.
function armUploadWatch(book) {
  let downloadId = null;
  let resolveCreated;
  const created = new Promise((resolve) => { resolveCreated = resolve; });
  const naming = (item, suggest) => {
    if (downloadId == null && fromBookHost(item)) {
      downloadId = item.id;
      const ext = bookFormatOf({ mime: item.mime, filename: item.filename, fileSize: -1 }) || "download";
      suggest({ filename: saveName(book.title, book.id, ext), conflictAction: "overwrite" });
      resolveCreated(item.id);
      return;
    }
    suggest();
  };
  chrome.downloads.onDeterminingFilename.addListener(naming);
  const disarm = () => chrome.downloads.onDeterminingFilename.removeListener(naming);
  // ms to wait for the download to start; then up to 30 minutes for it to finish
  const wait = async (ms) => {
    let timer;
    const id = await Promise.race([created, new Promise((resolve) => { timer = setTimeout(() => resolve(null), ms); })]);
    clearTimeout(timer);
    disarm();
    if (id == null) return null;
    await new Promise((resolve) => {
      const done = setTimeout(finish, 30 * 60 * 1000);
      function finish() { clearTimeout(done); chrome.downloads.onChanged.removeListener(on); resolve(); }
      function on(delta) {
        const s = delta.id === id && delta.state && delta.state.current;
        if (s === "complete" || s === "interrupted") finish();
      }
      chrome.downloads.onChanged.addListener(on);
      chrome.downloads.search({ id }).then(([it]) => {
        if (it && (it.state === "complete" || it.state === "interrupted")) finish();
      }, () => {});
    });
    const [item] = await chrome.downloads.search({ id });
    return item || null;
  };
  return { wait, disarm };
}

let stopRequested = false;
let running = false;

async function start() {
  if (running) return;
  if (tabId == null) { say(NO_TAB, "warn"); return; }
  let tab;
  try { tab = await chrome.tabs.get(tabId); } catch {
    say("The Play Books tab is gone — open play.google.com/books, click the toolbar button, and start again.", "warn");
    return;
  }
  const mod = match(tab.url);
  if (!mod || mod.id !== "playbooks") {
    say("That tab is no longer on your Play Books library — go back to play.google.com/books, click the toolbar button, and start again.", "warn");
    return;
  }
  const kinds = KINDS.filter((k) => $(`kind-${k}`).checked);
  if (!kinds.length) { say("Tick at least one kind of book.", "warn"); return; }
  // an empty box means all; anything else must be a whole number of books (a typed "3x"
  // reads as empty to .value, so the box's own validity is asked too)
  const box = $("limit");
  const rawLimit = box.value.trim();
  const limit = rawLimit === "" ? null : Number(rawLimit);
  if (box.validity.badInput || (limit !== null && !(Number.isInteger(limit) && limit >= 1))) {
    say("“Stop after” needs a whole number of books, 1 or more — or leave it empty for all.", "warn");
    return;
  }
  const authuser = authuserOf(tab.url);

  running = true;
  stopRequested = false;
  $("run").disabled = true;
  $("stop").disabled = false;
  $("forget").disabled = true;
  let watch = null;
  try {
    const result = await runExport({
      kinds,
      limit,
      load,
      save,
      listBooks: async (kind) => {
        await openFilter(kind, authuser);
        return inject(listLibrary, [{}], 4 * 60 * 1000);
      },
      downloadUrl: async (req) => {
        // Fetch the ACSM response before touching chrome.downloads: DRM-free purchases
        // return 404 text/html here, which would otherwise fail in Chrome's downloads
        // tray as "file wasn't available on site" before falling back to the Export UI.
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 3 * 60 * 1000);
        let res;
        try {
          res = await fetch(req.url, { credentials: "include", signal: ctrl.signal });
        } catch (err) {
          clearTimeout(timer);
          if (err && err.name === "AbortError") return { ok: false, item: null, noWord: true };
          throw err;
        }
        const mime = String(res.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
        const finalUrl = res.url || req.url;
        let onBooksHost = false;
        try { onBooksHost = new URL(finalUrl).hostname.toLowerCase() === "books.google.com"; } catch { /* malformed */ }
        if (res.status === 404) {
          clearTimeout(timer);
          res.body?.cancel?.().catch(() => {});
          return { ok: false, noAcsm: onBooksHost, item: { mime, fileSize: -1, finalUrl, status: 404 } };
        }
        if (!res.ok) {
          clearTimeout(timer);
          res.body?.cancel?.().catch(() => {});
          return { ok: false, item: { mime, fileSize: -1, finalUrl, status: res.status }, noWord: false };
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
        const item = { mime, fileSize: blob.size, finalUrl, status: res.status };
        if (!isAcsm(item)) {
          return { ok: false, noAcsm: onBooksHost, item };
        }
        const blobUrl = URL.createObjectURL(blob);
        try {
          let id = null;
          const ok = await trackDownload(chrome.downloads, { url: blobUrl, filename: req.filename, conflictAction: "overwrite" }, {
            timeout: 3 * 60 * 1000,
            onStart: (mid) => { id = mid; },
          });
          if (ok === null && id != null) {
            // still running after the timeout: stop it, so a late finish can't land under
            // this book's name while the next run retries it
            try { await chrome.downloads.cancel(id); } catch { /* already ended */ }
            try { await chrome.downloads.erase({ id }); } catch { /* already gone */ }
            return { ok: false, item: null, noWord: true };
          }
          return { ok: ok === true, item, noWord: ok === null };
        } finally {
          URL.revokeObjectURL(blobUrl);
        }
      },
      discard: async (item) => {
        if (!item || item.id == null) return;
        try { await chrome.downloads.removeFile(item.id); } catch { /* already gone */ }
        try { await chrome.downloads.erase({ id: item.id }); } catch { /* already gone */ }
      },
      exportUpload: async (book) => {
        if (watch) { watch.disarm(); watch = null; }
        watch = armUploadWatch(book);
        let pressed;
        try {
          pressed = await inject(exportUpload, [book.id, {}], 60 * 1000);
        } catch (err) {
          // the uploads stop here (it can't know whether Export was pressed); the watcher
          // goes with it
          watch.disarm();
          watch = null;
          throw err;
        }
        if (!pressed || !pressed.ok) { watch.disarm(); watch = null; }
        return pressed || { ok: false, reason: "nothing came back from the Play Books tab" };
      },
      awaitUpload: async (ms) => {
        const w = watch;
        watch = null;
        return w ? w.wait(ms) : null;
      },
      pause: (ms) => inject(pauseInTab, [ms], ms + 30000).catch(() => {}),
      stopped: () => stopRequested,
      now: () => new Date().toISOString(),
      say,
    }, { authuser });
    const saved = await saveManifest(result.state, { quiet: true }).catch(() => false);
    const where = saved
      ? `The manifest is in Chrome's downloads as ${MANIFEST_NAME}.`
      : "The manifest didn't save — press “Save the manifest” to try again.";
    say(`${summary(result)} ${where}`, saved && (result.ended === "done" || result.ended === "limit") ? "ok" : "warn");
  } catch (err) {
    if (watch) watch.disarm();
    say(`The export stopped: ${(err && err.message) || err} — keep the Play Books tab open and in front, then start again; saved books are skipped.`, "warn");
  } finally {
    running = false;
    $("run").disabled = false;
    $("stop").disabled = true;
    $("forget").disabled = false;
  }
}

async function saveManifest(state, { quiet = false } = {}) {
  const st = state || await load();
  const blob = new Blob([`${JSON.stringify(buildManifest(st, { exportedAt: new Date().toISOString() }), null, 2)}\n`], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  try {
    const ok = await trackDownload(chrome.downloads, { url, filename: MANIFEST_NAME, conflictAction: "overwrite" });
    if (!quiet) {
      say(ok ? `Saved ${MANIFEST_NAME}: ${plural(counts(st).total, "book")}.` : `The manifest didn't save — see Chrome's downloads.`, ok ? "ok" : "warn");
    }
    return ok === true;
  } finally {
    URL.revokeObjectURL(url);
  }
}

// forgetting past runs re-exports everything next time: it takes a second press
let forgetArmed = false;
async function forget() {
  const n = counts(await load()).total;
  if (!forgetArmed) {
    forgetArmed = true;
    $("forget").textContent = `Press again to forget ${plural(n, "book")}`;
    say(`Forgetting means the next run exports all ${plural(n, "book")} again. Press the button again to forget them, or leave it.`, "warn");
    return;
  }
  forgetArmed = false;
  $("forget").textContent = "Forget past runs";
  await chrome.storage.local.remove(STORE_KEY);
  say(`Forgot ${plural(n, "book")}: the next run starts from the beginning. Files already saved stay where they are.`, "ok");
}

$("run").addEventListener("click", () => { forgetArmed = false; $("forget").textContent = "Forget past runs"; start(); });
$("stop").addEventListener("click", () => {
  stopRequested = true;
  $("stop").disabled = true;
  say("Stopping after the current book…");
});
$("manifest").addEventListener("click", () => saveManifest().catch((err) => say(`The manifest didn't save: ${(err && err.message) || err}`, "warn")));
$("forget").addEventListener("click", () => forget().catch((err) => say(`Couldn't forget: ${(err && err.message) || err}`, "warn")));

if (tabId == null) say(NO_TAB, "warn");
else load().then((s) => {
  const c = counts(s);
  if (c.total) say(`Past runs: ${c.status.downloaded} of ${plural(c.total, "book")} saved. Start export to continue where they stopped.`);
}, () => {});
