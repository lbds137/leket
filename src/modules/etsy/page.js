// The Etsy conversations page: one section over the module's pure logic. Every rule lives
// in messages.js / registry.js — this file only wires inputs, the button, progress and
// the failure list. The page fetches Etsy itself with the login (credentials: include)
// riding the manifest's etsy.com host permission; the popup passes the matched tab's id
// as a query, so the ids box can prefill from the open /messages/<id> tab.
import { match } from "../registry.js";
import { parseIds, ignoredTokens, ignoredLine, withoutPickerId, prefillState, collectConversations, serializePayload, outputName, finishMessage, failureLines, counted, listInboxConversations, rowText } from "./messages.js";
import { trackDownload } from "../../lib/download.js";

const $ = (id) => document.getElementById(id);

const line = $("etsy-status"), bar = $("etsy-bar"), fails = $("etsy-fails");
const prefillNote = $("etsy-prefill"), more = $("etsy-more"), idsInput = $("ids");
const listStatus = $("etsy-list-status"), pick = $("etsy-pick"), pickStatus = $("etsy-pick-status");
const say = (text, cls = "") => { line.textContent = text; line.className = cls; line.hidden = false; };
const progress = (done, total) => { bar.max = total || 1; bar.value = done; bar.hidden = !total; };
const failures = (items) => fails.replaceChildren(...items.map((t) => {
  const li = document.createElement("li");
  li.textContent = t;
  return li;
}));
// the refused uncheck's one warning — named once so the set site and the clear sites can
// never drift apart, and shown in its own element (#etsy-pick-status), never in the
// listing line: a picker warning may not erase — or hide after erasing — what the
// listing has to say (a partial list's notice included). The three picker paths that
// hand the box back — a successful uncheck, a successful append, a hand edit — all run
// the clear, and a fresh list clears it too
const boxWarning = "That conversation is already in the box — remove it there.";
const clearBoxWarning = () => {
  pickStatus.hidden = true;
  pickStatus.textContent = "";
};

// runs are one-at-a-time in practice, but a no-word save outlives its click: a second
// run must not have the first run's late end overwrite its line, so every run carries
// a sequence number
let runSeq = 0;

// the popup matched an etsy.com tab and passed its id as a query. prefill() reads that
// tab via chrome.tabs.get: a matched conversation pre-fills quietly and leaves "More
// options" closed; any other Etsy page (or a gone/tabless open) explains the open-tab
// path and opens "More options" so the paste box is ready. The tab's pathname is kept for
// the click flow too: an emptied box falls back to the same conversation. Editing the box
// drops the prefill note and blocks a late fill.
let tabPathname = "";
let idsEdited = false;
// editing the box by hand or picking a row from the inbox checklist are the same hand on
// the ids: both drop the prefill note and block a late fill. A hand edit also takes the
// box away from the picker — every outstanding picker claim is revoked, so unchecking a
// row no longer removes what the picker appended: the box is the user's now, and its
// text is never rewritten under them. A picker append claims ownership instead
// (markBoxEdited only, never idsTouched, so appends never self-revoke)
let pickerOwnsBox = false;
const pickerIds = new Set();
const markBoxEdited = () => {
  idsEdited = true;
  prefillNote.textContent = "";
};
const idsTouched = () => {
  markBoxEdited();
  pickerOwnsBox = false;
  pickerIds.clear();
};
// every #etsy-pick checkbox reflects the box as it stands — checked exactly when the
// box's ids hold its value — wherever the box changes under any hand
const syncPickBoxes = () => {
  const ids = parseIds(idsInput.value, "");
  for (const box of pick.querySelectorAll('input[type="checkbox"]')) box.checked = ids.includes(box.value);
};
idsInput.addEventListener("input", () => {
  idsTouched();
  clearBoxWarning();
  syncPickBoxes();
});
const applyPrefill = (pathname, opts) => {
  if (idsEdited || idsInput.value.trim() || runSeq > 0) return;
  const state = prefillState(pathname, opts);
  if (state.ids.length) idsInput.value = state.ids.join(", ");
  if (state.openMore) more.open = true;
  prefillNote.textContent = state.note;
};
const prefill = async () => {
  try {
    const raw = new URLSearchParams(location.search).get("tab");
    const tabId = raw && /^\d+$/.test(raw) ? Number(raw) : null;
    if (tabId == null) {
      applyPrefill("", { hasTab: false });
      return;
    }
    const tab = await chrome.tabs.get(tabId);
    const mod = match(tab.url);
    if (!mod || mod.id !== "etsy") {
      applyPrefill("", { hasTab: false });
      return;
    }
    tabPathname = new URL(tab.url).pathname;
    applyPrefill(tabPathname, { hasTab: true });
  } catch {
    applyPrefill("", { hasTab: false });
  }
};
const prefillDone = prefill();

// a run sleeps BOTH buttons while it is in flight: a Save leaves List clickable, and a
// click there would blank the save's status line and start a second concurrent etsy.com
// walk — a List during a Save is symmetric — so the whole pair disables for the duration
// of either run and wakes after it
const busy = async (buttons, run) => {
  for (const b of buttons) b.disabled = true;
  try {
    await run();
  } finally {
    for (const b of buttons) b.disabled = false;
  }
};

// the inbox checklist: page the inbox itself, one checkbox per conversation, and a
// checked row adds its id to the box above the paste flow — never clobbering what the
// box already holds (the prefilled tab id included), so the Save button stays the only
// save path. Unchecking takes back only what the picker appended while it still owns the
// box. Errors reach the main status line, like the save flow's
$("etsy-list").addEventListener("click", (e) => busy([e.currentTarget, $("etsy-run")], async () => {
  await prefillDone;
  // a listing clears the main status line: a previous run's warn must not survive into
  // the picker's own status flow
  line.textContent = "";
  line.hidden = true;
  listStatus.hidden = false;
  listStatus.className = "advice";
  // onProgress overwrites this at page 1; without it a rerun shows the previous list's
  // last line until the first page lands
  listStatus.textContent = "Reading your inbox — keep this tab open.";
  // a fresh list also empties the picker's warning line: it spoke for the old checklist's
  // box state, and the single-element design erased it by overwrite
  clearBoxWarning();
  // the rows become checkboxes off-DOM and swap in only once there is a swap-worthy
  // result: a failure without renderable rows keeps the previous checklist on screen,
  // boxes and all
  const renderRows = (rows) => {
    const fresh = document.createDocumentFragment();
    for (const row of rows) {
      const box = document.createElement("input");
      box.type = "checkbox";
      box.value = row.id;
      box.addEventListener("change", () => {
        if (!box.checked) {
          // only the picker's own append, and only while no hand edit intervened
          if (!pickerOwnsBox || !pickerIds.has(row.id)) {
            // the id stays in the box, so the checkbox must say so again — the UI never
            // claims a removal that didn't happen, and the picker's own line says where
            // to remove it
            pickStatus.hidden = false;
            pickStatus.textContent = boxWarning;
            syncPickBoxes();
            return;
          }
          idsInput.value = withoutPickerId(idsInput.value, row.id);
          pickerIds.delete(row.id);
          clearBoxWarning();
          syncPickBoxes();
          return;
        }
        // append after whatever the box holds, deduped against it; the box counts as
        // edited, but the picker keeps (or takes) ownership
        if (parseIds(idsInput.value, "").includes(row.id)) return;
        const cur = idsInput.value.trim();
        idsInput.value = cur ? `${cur}, ${row.id}` : row.id;
        pickerIds.add(row.id);
        pickerOwnsBox = true;
        markBoxEdited();
        clearBoxWarning();
        syncPickBoxes();
      });
      const label = document.createElement("label");
      // text nodes only: a title carrying markup rides as literal text, never as elements
      label.append(box, document.createTextNode(` ${rowText(row)}`));
      fresh.append(label);
    }
    pick.replaceChildren(fresh);
    pick.hidden = !rows.length;
    // the list shows the box as it stands: a row whose id is already in the box (picked
    // earlier, or prefilled) renders checked. pickerIds/pickerOwnsBox are deliberately
    // not reset — the box content is unchanged, so the picker's ownership claims stay
    // valid
    syncPickBoxes();
  };
  try {
    const { rows, pages, stoppedAtCap, maxPages } = await listInboxConversations({
      // the smoke harness seeds a fast pause on its Etsy page, as for the save flow
      ...(globalThis.__leketSmokePauseMs ? { pauseMs: Number(globalThis.__leketSmokePauseMs) } : {}),
      onProgress: (n, found) => {
        listStatus.hidden = false;
        listStatus.textContent = `Reading your inbox, page ${n} — ${counted(found, "conversation")} so far — keep this tab open.`;
      },
    });
    renderRows(rows);
    listStatus.hidden = false;
    listStatus.textContent = `Found ${counted(rows.length, "conversation")} across ${counted(pages, "page")}`
      + (stoppedAtCap ? `, stopped at the ${maxPages}-page cap — some may be missing` : "") + ".";
  } catch (err) {
    // a mid-walk transport failure names what it gathered (err.rows, err.stoppedAt):
    // those rows render as the partial list they are — never as the whole inbox
    if (Array.isArray(err && err.rows) && err.rows.length) {
      renderRows(err.rows);
      listStatus.hidden = false;
      listStatus.className = "advice warn";
      const throughPage = err.stoppedAt - 1;
      listStatus.textContent = `Found ${counted(err.rows.length, "conversation")} on ${throughPage === 1 ? "page 1" : `pages 1..${throughPage}`}`
        + ` — page ${err.stoppedAt} failed to load; re-list to try again.`;
    } else {
      listStatus.hidden = true;
      say((err && err.message) || String(err), "warn");
    }
  }
}));

$("etsy-run").addEventListener("click", (e) => busy([e.currentTarget, $("etsy-list")], async () => {
  await prefillDone;
  const seq = ++runSeq;
  prefillNote.textContent = "";
  failures([]);
  // read every input once, before any further await — an empty box falls back to the
  // conversation the popup was opened on
  const box = $("ids").value;
  const ignored = ignoredTokens(box);
  if (ignored.length) {
    // a typo'd or foreign token stops the run: dropped silently, the rest would save
    // under a green line that never mentions the conversation that was meant
    more.open = true;
    say(ignoredLine(ignored), "warn");
    return;
  }
  const ids = parseIds(box, tabPathname);
  if (!ids.length) {
    more.open = true;
    say("No conversation ids given.", "warn");
    return;
  }
  try {
    progress(0, ids.length);
    const conversations = await collectConversations(ids, {
      // the smoke harness seeds a fast pause on its Etsy page; without the seed the
      // collector's own pacing stands
      ...(globalThis.__leketSmokePauseMs ? { pauseMs: Number(globalThis.__leketSmokePauseMs) } : {}),
      onProgress: (i, total, id, seenSize) => {
        progress(i - 1, total);
        say(`Conversation ${i}/${total} (${id}): ${counted(seenSize, "message")} — keep this tab open.`);
      },
    });
    progress(ids.length, ids.length);
    say("Saving…");
    const json = serializePayload(conversations);
    const blobUrl = URL.createObjectURL(new Blob([json], { type: "application/json" }));
    const filename = outputName();
    const finish = (saved) => {
      const done = finishMessage({ saved, conversations, filename, seq, runSeq });
      if (!done) return;
      failures(failureLines(conversations));
      say(done.text, done.cls);
    };
    let saved;
    try {
      saved = await trackDownload(chrome.downloads, {
        url: blobUrl,
        filename,
        saveAs: false,
        // the name carries UTC time to the second, so separate runs land in separate files;
        // overwrite avoids a "(1)" copy only on a same-second rerun
        conflictAction: "overwrite",
      }, {
        // a save with no word in 15 minutes may still be reading the blob URL: free it
        // only once the download truly ends; finishMessage drops a stale run's late end
        // (stale run → null) so a second run keeps the line
        onLate: (ok) => { URL.revokeObjectURL(blobUrl); finish(ok); },
      });
    } catch (err) {
      // a refused download started nothing and watches nothing: the URL is freed here
      URL.revokeObjectURL(blobUrl);
      throw err;
    }
    if (saved !== null) URL.revokeObjectURL(blobUrl);
    finish(saved);
  } catch (err) {
    say((err && err.message) || String(err), "warn");
  }
}));
