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
import { runExport, summary, pauseWithFallback, DEFAULT_ACSM_PAUSE_MS, MAX_ACSM_PAUSE_SEC } from "./run.js";
import { buildManifest, counts, isExpiredAcsm, KINDS } from "./manifest.js";
import { libraryUrl, authuserOf, FOLDER, classifyNavigationUrl } from "./urls.js";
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
// smoke-only knob (the smoke scenario opens the page with it; the shipped paths never
// do): a short per-book deadline so the scenario can watch the real deadline fire —
// the real wiring through abortBook to the watcher's cancel — without waiting an hour
const rawDeadlineMs = Number(new URLSearchParams(location.search).get("bookTimeoutMs"));
const smokeBookTimeoutMs = Number.isFinite(rawDeadlineMs) && rawDeadlineMs >= 1000 ? rawDeadlineMs : null;

const load = async () => (await bounded(chrome.storage.local.get(STORE_KEY), 15 * 1000, "reading past runs"))[STORE_KEY] || {};
const save = (state) => bounded(chrome.storage.local.set({ [STORE_KEY]: state }), 30 * 1000, "saving progress");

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

// chrome.* service calls with no bound of their own (storage, tabs, windows, the
// downloads list): a wedged service must fail this step with a message instead of
// hanging the run until the per-book deadline
async function bounded(promise, ms, what) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          const err = new Error(`Chrome didn't answer while ${what}`);
          err.timedOut = true;
          reject(err);
        }, ms);
      }),
    ]);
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
    tab = await bounded(chrome.tabs.update(tabId, { url, active: true }), 30 * 1000, "opening the library page");
  } catch (err) {
    unhook();
    throw err;
  }
  try { await bounded(chrome.windows.update(tab.windowId, { focused: true }), 10 * 1000, "bringing the library window forward"); } catch { /* the tab update already brought it forward */ }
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
  try {
    tab = await bounded(chrome.tabs.get(tabId), 10 * 1000, "asking about the tab");
  } catch (err) {
    // a bound that timed out is Chrome being slow, not a closed tab — name it as such
    say(err instanceof Error && err.timedOut
      ? `${err.message} — wait a moment, then press Start export again.`
      : "The Play Books tab is gone — open play.google.com/books, click the toolbar button, and start again.",
      "warn");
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
  const runSettings = {
    kinds,
    limit,
    redownload_expired: redownloadExpired,
    acsm_pause_ms: acsmPauseMs,
    pause_fallbacks: 0,
  };

  running = true;
  lastRunSettings = null;
  stopRequested = false;
  const stopWait = new Promise((r) => { resolveStop = r; });
  $("run").disabled = true;
  $("stop").disabled = false;
  $("forget").disabled = true;
  let watch = null;
  let navWatch = null;
  const disarmExportWatches = () => {
    if (watch) { watch.disarm(); watch = null; }
    if (navWatch) { navWatch.disarm(); navWatch = null; }
  };
  const loadFilter = async (kind) => {
    await openFilter(kind, authuser);
    return inject(listLibrary, [{}], 4 * 60 * 1000);
  };
  const armNavWatch = () => {
    let navigated = false;
    let navigatedUrl = "";
    let delayTimer = null;
    let resolveNav;
    const left = new Promise((r) => { resolveNav = r; });
    const onUpdated = (id, info, t) => {
      if (id !== tabId || info.status !== "complete") return;
      const at = match(t && t.url);
      if (!at || at.id !== "playbooks") {
        navigated = true;
        navigatedUrl = (t && t.url) || "";
        // Cut quickly on known terminal pages (sign-in, verification, chrome-error), and
        // allow a 5 s grace window on other/hidden navigations so slow interstitial
        // downloads still have time to start before the watcher disarms.
        const navKind = classifyNavigationUrl(navigatedUrl);
        const fast = navKind === "signed-out" || navKind === "captcha" || navigatedUrl.startsWith("chrome-error:");
        if (!delayTimer) delayTimer = setTimeout(() => resolveNav(navigatedUrl), fast ? 500 : 5000);
      }
    };
    chrome.tabs.onUpdated.addListener(onUpdated);
    return {
      left,
      state: () => ({ navigated, url: navigatedUrl }),
      disarm: () => {
        clearTimeout(delayTimer);
        chrome.tabs.onUpdated.removeListener(onUpdated);
      },
    };
  };
  const currentNavState = async (nw) => {
    const seen = nw ? nw.state() : { navigated: false, url: "" };
    if (seen.navigated) return { navigated: true, url: seen.url, tabGone: false };
    try {
      const cur = await bounded(chrome.tabs.get(tabId), 10 * 1000, "asking about the Play Books tab");
      const at = match(cur && cur.url);
      if (!at || at.id !== "playbooks") return { navigated: true, url: (cur && cur.url) || "", tabGone: false };
      return { navigated: false, url: "", tabGone: false };
    } catch {
      return { navigated: false, url: "", tabGone: true };
    }
  };
  try {
    const result = await runExport({
      kinds,
      limit,
      redownloadExpired,
      acsmPauseMs,
      ...(smokeBookTimeoutMs ? { bookTimeoutMs: smokeBookTimeoutMs } : {}),
      load,
      save,
      listBooks: loadFilter,
      recoverTab: loadFilter,
      downloadUrl: (req, { signal = null } = {}) => downloadAcsm(req, { downloads: chrome.downloads, signal }),
      discard: async (item) => {
        if (!item || item.id == null) return;
        try { await bounded(chrome.downloads.removeFile(item.id), 10 * 1000, "removing a refused download's file"); } catch { /* already gone */ }
        try { await bounded(chrome.downloads.erase({ id: item.id }), 10 * 1000, "forgetting a refused download"); } catch { /* already gone */ }
      },
      abortBook: async () => {
        // the loop is quiescent here, so `watch` still belongs to the timed-out attempt;
        // cancel reports what it did (cancelled / retainedComplete) for the record
        const w = watch;
        const outcome = w && typeof w.cancel === "function"
          ? await w.cancel().catch(() => null)
          : null;
        disarmExportWatches();
        return outcome || {};
      },
      exportUpload: async (book, { acceptAcsm = false, requireId = false } = {}) => {
        disarmExportWatches();
        const w = armUploadWatch(book, { downloads: chrome.downloads, acceptAcsm, requireId });
        const nw = armNavWatch();
        watch = w;
        navWatch = nw;
        // The failure paths disarm only watches this attempt still owns: a deadline can
        // fire while the press is pending, and the next book's exportUpload arms its own
        // watches before this late throw (or not-ok press) settles — the shared
        // disarmExportWatches() would kill those instead (r2 review).
        const disarmIfMine = () => {
          if (watch === w) { w.disarm(); watch = null; }
          if (navWatch === nw) { nw.disarm(); navWatch = null; }
        };
        let pressed;
        try {
          pressed = await inject(exportUpload, [book.id, {}], 60 * 1000);
        } catch (err) {
          const nav = await currentNavState(nw);
          disarmIfMine();
          if (nav.navigated) return { ok: false, navigatedAway: true, ...(nav.url ? { navigatedTo: nav.url } : {}) };
          throw err;
        }
        if (!pressed || !pressed.ok) {
          const nav = await currentNavState(nw);
          disarmIfMine();
          if (nav.navigated) return { ok: false, navigatedAway: true, ...(nav.url ? { navigatedTo: nav.url } : {}) };
        }
        return pressed || { ok: false, reason: "nothing came back from the Play Books tab" };
      },
      awaitUpload: async (ms) => {
        const w = watch;
        const nw = navWatch;
        try {
          if (!w) {
            if (nw) nw.disarm();
            return null;
          }
          const item = await w.wait(ms, { cancelWait: nw ? nw.left : null });
          if (item) {
            const nav = await currentNavState(nw);
            return nav.navigated ? { ...item, navigatedAway: true } : item;
          }
          const diag = w.diagnostics ? w.diagnostics() : { unmatchedHosts: [], mismatchedId: null, missingId: false };
          const nav = await currentNavState(nw);
          if (nav.tabGone) return { noDownload: true, tabCrashed: true };
          if (nav.navigated) {
            return { noDownload: true, navigatedAway: true, ...(nav.url ? { navigatedTo: nav.url } : {}) };
          }
          const alive = await inject(() => true, [], 5000).catch(() => false);
          if (!alive) return { noDownload: true, tabCrashed: true };
          return {
            noDownload: true,
            ...(diag.unmatchedHosts.length ? { unmatchedHosts: diag.unmatchedHosts } : {}),
            ...(diag.mismatchedId ? { mismatchedId: diag.mismatchedId } : {}),
            ...(diag.missingId ? { missingId: true } : {}),
          };
        } finally {
          if (nw) nw.disarm();
          // only when this attempt still owns them: after a per-book deadline the
          // abortBook cleanup has already cancelled and disarmed (and nulled) them
          if (watch === w) watch = null;
          if (navWatch === nw) navWatch = null;
        }
      },
      pause: (ms) => pauseWithFallback(ms, {
        injectPause: (want) => inject(pauseInTab, [want], want + 10000),
        stopWait,
        stopped: () => stopRequested,
        onFallback: () => { runSettings.pause_fallbacks += 1; },
      }),
      stopped: () => stopRequested,
      now: () => new Date().toISOString(),
      say,
    }, { authuser });
    lastRunSettings = runSettings;
    const saved = await saveManifest(result.state, { quiet: true, lastRunSettings }).catch(() => false);
    const where = saved
      ? `The manifest is in Chrome's downloads as ${MANIFEST_NAME}.`
      : "The manifest didn't save — press “Save the manifest” to try again.";
    say(`${summary(result)} ${where}`, saved && (result.ended === "done" || result.ended === "limit") ? "ok" : "warn");
  } catch (err) {
    disarmExportWatches();
    say(`The export stopped: ${(err && err.message) || err} — keep the Play Books tab open and in front, then start again; saved books are skipped.`, "warn");
  } finally {
    running = false;
    resolveStop = null;
    $("run").disabled = false;
    $("stop").disabled = true;
    $("forget").disabled = false;
  }
}

async function saveManifest(state, { quiet = false, lastRunSettings: settings = lastRunSettings } = {}) {
  const st = state || await load();
  const payload = buildManifest(st, {
    exportedAt: new Date().toISOString(),
    version: extVersion(),
    ...(settings ? { lastRunSettings: settings } : {}),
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

if (tabId == null) {
  say(NO_TAB, "warn");
  const bgNote = $("bg-tab-note");
  if (bgNote) bgNote.hidden = true;
} else load().then((s) => {
  const c = counts(s);
  if (c.total) {
    const expired = Object.values(s).filter((e) => isExpiredAcsm(e, Date.now())).length;
    const expNote = expired ? ` (${plural(expired, "expired ACSM")})` : "";
    say(`Past runs: ${c.status.downloaded} of ${plural(c.total, "book")} saved${expNote}. Start export to continue where they stopped.`);
  }
}, () => {});
