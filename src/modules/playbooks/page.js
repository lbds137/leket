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
import { runExport, summary, DEFAULT_ACSM_PAUSE_MS, MAX_ACSM_PAUSE_SEC } from "./run.js";
import { buildManifest, counts, isExpiredAcsm, KINDS } from "./manifest.js";
import { libraryUrl, authuserOf, FOLDER } from "./urls.js";
import { armUploadWatch, downloadAcsm } from "./downloads.js";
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

let stopRequested = false;
let resolveStop = null;
let running = false;
let lastRunSettings = null;
const extVersion = () => (chrome.runtime && typeof chrome.runtime.getManifest === "function"
  ? chrome.runtime.getManifest().version || null : null);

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
  const paceBox = $("acsm-pace");
  const rawPace = paceBox.value.trim();
  const paceSec = rawPace === "" ? DEFAULT_ACSM_PAUSE_MS / 1000 : Number(rawPace);
  if (paceBox.validity.badInput || !(Number.isInteger(paceSec) && paceSec >= 0 && paceSec <= MAX_ACSM_PAUSE_SEC)) {
    say(`“Pause … seconds after each .acsm download” needs a whole number of seconds from 0 to ${MAX_ACSM_PAUSE_SEC} (default ${DEFAULT_ACSM_PAUSE_MS / 1000}).`, "warn");
    return;
  }
  const authuser = authuserOf(tab.url);
  const redownloadExpired = $("redownload-expired").checked;
  const acsmPauseMs = paceSec * 1000;
  let pauseFallbacks = 0;
  lastRunSettings = { kinds, limit, redownloadExpired, acsmPauseMs, pauseFallbacks: 0 };

  running = true;
  stopRequested = false;
  const stopWait = new Promise((r) => { resolveStop = r; });
  $("run").disabled = true;
  $("stop").disabled = false;
  $("forget").disabled = true;
  let watch = null;
  try {
    const result = await runExport({
      kinds,
      limit,
      redownloadExpired,
      acsmPauseMs,
      load,
      save,
      listBooks: async (kind) => {
        await openFilter(kind, authuser);
        return inject(listLibrary, [{}], 4 * 60 * 1000);
      },
      downloadUrl: (req) => downloadAcsm(req, { downloads: chrome.downloads }),
      discard: async (item) => {
        if (!item || item.id == null) return;
        try { await chrome.downloads.removeFile(item.id); } catch { /* already gone */ }
        try { await chrome.downloads.erase({ id: item.id }); } catch { /* already gone */ }
      },
      exportUpload: async (book) => {
        if (watch) { watch.disarm(); watch = null; }
        watch = armUploadWatch(book, { downloads: chrome.downloads });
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
      pause: async (ms) => {
        const want = Math.max(0, Number(ms) || 0);
        if (stopRequested || want <= 0) return;
        const deadline = Date.now() + want;
        // Prefer running the timer in the foreground Books tab so Chrome doesn't throttle
        // a background extension page's timer; if injection fails or returns early
        // (without the smoke harness's leket-poll-ms cap), finish the remaining wait
        // locally so pacing can never collapse to 0 ms.
        const res = await Promise.race([
          inject(pauseInTab, [want], want + 30000).catch(() => null),
          stopWait.then(() => ({ stopped: true })),
        ]);
        if (stopRequested || (res && (res.stopped || res.capped))) return;
        const left = deadline - Date.now();
        if (!res || left > 50) {
          pauseFallbacks += 1;
          if (lastRunSettings) lastRunSettings.pauseFallbacks = pauseFallbacks;
        }
        while (!stopRequested) {
          const remaining = deadline - Date.now();
          if (remaining <= 0) return;
          let timer;
          await Promise.race([
            new Promise((r) => { timer = setTimeout(r, remaining); }),
            stopWait,
          ]);
          clearTimeout(timer);
        }
      },
      stopped: () => stopRequested,
      now: () => new Date().toISOString(),
      say,
    }, { authuser });
    lastRunSettings = { kinds, limit, redownloadExpired, acsmPauseMs, pauseFallbacks };
    const saved = await saveManifest(result.state, { quiet: true, settings: lastRunSettings }).catch(() => false);
    const where = saved
      ? `The manifest is in Chrome's downloads as ${MANIFEST_NAME}.`
      : "The manifest didn't save — press “Save the manifest” to try again.";
    say(`${summary(result)} ${where}`, saved && (result.ended === "done" || result.ended === "limit") ? "ok" : "warn");
  } catch (err) {
    if (watch) watch.disarm();
    say(`The export stopped: ${(err && err.message) || err} — keep the Play Books tab open and in front, then start again; saved books are skipped.`, "warn");
  } finally {
    running = false;
    resolveStop = null;
    $("run").disabled = false;
    $("stop").disabled = true;
    $("forget").disabled = false;
  }
}

async function saveManifest(state, { quiet = false, settings = lastRunSettings } = {}) {
  const st = state || await load();
  const payload = buildManifest(st, {
    exportedAt: new Date().toISOString(),
    version: extVersion(),
    ...(settings ? { settings } : {}),
  });
  const blob = new Blob([`${JSON.stringify(payload, null, 2)}\n`], { type: "application/json" });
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
  if (resolveStop) resolveStop();
  $("stop").disabled = true;
  say("Stopping after the current book…");
});
$("manifest").addEventListener("click", () => saveManifest().catch((err) => say(`The manifest didn't save: ${(err && err.message) || err}`, "warn")));
$("forget").addEventListener("click", () => forget().catch((err) => say(`Couldn't forget: ${(err && err.message) || err}`, "warn")));

if (tabId == null) say(NO_TAB, "warn");
else load().then((s) => {
  const c = counts(s);
  if (c.total) {
    const expired = Object.values(s).filter((e) => isExpiredAcsm(e, Date.now())).length;
    const expNote = expired ? ` (${plural(expired, "expired ACSM")})` : "";
    say(`Past runs: ${c.status.downloaded} of ${plural(c.total, "book")} saved${expNote}. Start export to continue where they stopped.`);
  }
}, () => {});
