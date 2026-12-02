// The Etsy conversations page: one section over the module's pure logic. Every rule lives
// in messages.js / registry.js — this file only wires inputs, the button, progress and
// the failure list. The page fetches Etsy itself with the login (credentials: include)
// riding the manifest's etsy.com host permission; the popup passes the matched tab's id
// as a query, so the ids box can prefill from the open /messages/<id> tab.
import { match } from "../registry.js";
import { parseIds, ignoredTokens, ignoredLine, prefillState, collectConversations, serializePayload, outputName, finishMessage, failureLines, counted, listInboxConversations, rowText } from "./messages.js";
import { trackDownload } from "../../lib/download.js";

const $ = (id) => document.getElementById(id);

const line = $("etsy-status"), bar = $("etsy-bar"), fails = $("etsy-fails");
const prefillNote = $("etsy-prefill"), more = $("etsy-more"), idsInput = $("ids");
const listStatus = $("etsy-list-status"), pick = $("etsy-pick");
const say = (text, cls = "") => { line.textContent = text; line.className = cls; line.hidden = false; };
const progress = (done, total) => { bar.max = total || 1; bar.value = done; bar.hidden = !total; };
const failures = (items) => fails.replaceChildren(...items.map((t) => {
  const li = document.createElement("li");
  li.textContent = t;
  return li;
}));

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
// the ids: both drop the prefill note and block a late fill
const idsTouched = () => {
  idsEdited = true;
  prefillNote.textContent = "";
};
idsInput.addEventListener("input", idsTouched);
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

// a button sleeps while its run is in flight, so a double click can't double-download
const busy = async (button, run) => {
  button.disabled = true;
  try {
    await run();
  } finally {
    button.disabled = false;
  }
};

// the inbox checklist: page the inbox itself, one checkbox per conversation, and a
// checked row adds its id to the box above the paste flow — never clobbering what the
// box already holds (the prefilled tab id included), so the Save button stays the only
// save path. Errors reach the main status line, like the save flow's
$("etsy-list").addEventListener("click", (e) => busy(e.target, async () => {
  await prefillDone;
  pick.replaceChildren();
  pick.hidden = true;
  listStatus.hidden = false;
  listStatus.className = "advice";
  try {
    const { rows, pages, stoppedAtCap } = await listInboxConversations({
      // the smoke harness seeds a fast pause on its Etsy page, as for the save flow
      ...(globalThis.__leketSmokePauseMs ? { pauseMs: Number(globalThis.__leketSmokePauseMs) } : {}),
      onProgress: (n, found) => {
        listStatus.textContent = `Reading your inbox, page ${n} — ${counted(found, "conversation")} so far — keep this tab open.`;
      },
    });
    for (const row of rows) {
      const box = document.createElement("input");
      box.type = "checkbox";
      box.value = row.id;
      box.addEventListener("change", () => {
        if (!box.checked) return;
        // append after whatever the box holds, deduped against it, then the box counts
        // as touched the same as a hand edit
        if (parseIds(idsInput.value, "").includes(row.id)) return;
        const cur = idsInput.value.trim();
        idsInput.value = cur ? `${cur}, ${row.id}` : row.id;
        idsTouched();
      });
      const label = document.createElement("label");
      label.append(box, document.createTextNode(` ${rowText(row)}`));
      pick.append(label);
    }
    pick.hidden = !rows.length;
    listStatus.textContent = `Found ${counted(rows.length, "conversation")} across ${counted(pages, "page")}`
      + (stoppedAtCap ? ", stopped at the 50-page cap — some may be missing" : "") + ".";
  } catch (err) {
    listStatus.hidden = true;
    say((err && err.message) || String(err), "warn");
  }
}));

$("etsy-run").addEventListener("click", (e) => busy(e.target, async () => {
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
