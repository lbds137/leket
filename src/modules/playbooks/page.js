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
import { libraryUrl, authuserOf, saveName, formatOfFile, FOLDER } from "./urls.js";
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

// the Books tab to a filter page, in front, once it has loaded
async function openFilter(kind, authuser) {
  const url = libraryUrl(kind, authuser);
  const loaded = new Promise((resolve, reject) => {
    const timer = setTimeout(() => { chrome.tabs.onUpdated.removeListener(on); reject(new Error("the library page didn't load within a minute")); }, 60000);
    function on(id, info) {
      if (id !== tabId || info.status !== "complete") return;
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(on);
      resolve();
    }
    chrome.tabs.onUpdated.addListener(on);
  });
  const tab = await chrome.tabs.update(tabId, { url, active: true });
  try { await chrome.windows.update(tab.windowId, { focused: true }); } catch { /* the tab update already brought it forward */ }
  await loaded;
}

// The upload a pressed Export starts is Chrome's next download from Play Books' content
// host. Armed just before the press, the watcher names it into the Play Books folder and
// follows it to its end; other downloads pass through untouched.
const CONTENT_HOST = "books.googleusercontent.com";
const fromContentHost = (item) => {
  try { return new URL(item.finalUrl || item.url).hostname === CONTENT_HOST; } catch { return false; }
};
function armUploadWatch(book) {
  let downloadId = null;
  let resolveCreated;
  const created = new Promise((resolve) => { resolveCreated = resolve; });
  const naming = (item, suggest) => {
    if (downloadId == null && fromContentHost(item)) {
      downloadId = item.id;
      const ext = formatOfFile(item.filename) || "pdf";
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
  const rawLimit = $("limit").value.trim();
  const limit = rawLimit === "" ? null : Math.max(1, Math.floor(Number(rawLimit)) || 1);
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
        let id = null;
        const ok = await trackDownload(chrome.downloads, { ...req, conflictAction: "overwrite" }, {
          timeout: 3 * 60 * 1000,
          onStart: (mid) => { id = mid; },
        });
        const item = id == null ? null : (await chrome.downloads.search({ id }))[0] || null;
        return { ok: ok === true, item, noWord: ok === null };
      },
      discard: async (item) => {
        try { await chrome.downloads.removeFile(item.id); } catch { /* already gone */ }
        try { await chrome.downloads.erase({ id: item.id }); } catch { /* already gone */ }
      },
      exportUpload: async (book) => {
        watch = armUploadWatch(book);
        const pressed = await inject(exportUpload, [book.id, {}], 60 * 1000);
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
    await saveManifest(result.state, { quiet: true });
    say(`${summary(result)} The manifest is in Chrome's downloads as ${MANIFEST_NAME}.`, result.ended === "done" || result.ended === "limit" ? "ok" : "warn");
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
