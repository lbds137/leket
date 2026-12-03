// The sessions page: four sections (Export, Rename, Archive, Delete) over the module's
// pure logic. Every guard lives in export.js / rename.js / archive.js / delete.js —
// this file only wires inputs, buttons, progress and the failure lists. Reads (the
// export, the listings, the rename's title check) go out from here: absolute
// https://claude.ai/ URLs with credentials included, under the manifest's claude.ai
// host permission. The rename, archive and delete runs send through the claude.ai tab
// the popup was clicked on (?tab=<id>, see tab-fetch.js): claude.ai refuses writes from
// this page's origin (TASK-71). This tab owns the run — a popup would die on focus loss
// — so the buttons say to keep it open.
import { listSessions } from "./listing.js";
import { parseRenames, orderRenames, renameAll, currentTitles } from "./rename.js";
import { listRows, filterRows, editedPairs, pruneEdits, unedited, listNote } from "./rename-list.js";
import { checkPrefix, findHits, confirmHits, deleteAll, matchNote } from "./delete.js";
import {
  archiveMatchNote, archiveAll, checkCriteria, compileCriteria, confirmArchiveHits,
  findArchiveHits, CLOUD_RUNS_SOURCE,
} from "./archive.js";
import { parseKnown, knownNote, MAX_KNOWN_BYTES, parseResume, exportSessions, runKey } from "./export.js";
import { createSaves, savePartOrStop } from "./save.js";
import { resumeLine, stopMessage, finalLine, lateNote, renameDoneLine, deleteDoneLine, archiveDoneLine } from "./narration.js";
import { resolveWriterTab } from "./tab-fetch.js";
import { plural } from "../../lib/plural.js";

const $ = (id) => document.getElementById(id);

// The claude.ai tab the writes go out from, checked before a run starts: a page opened
// bare, a closed tab or one that has left claude.ai refuses here, before anything is
// sent, with what to do. Returns the tab-backed fetch for renameAll / archiveAll /
// deleteAll.
const writerTab = () => resolveWriterTab(location.search);

// on load, a #export, #rename, #archive or #delete hash (what the popup's commands open)
// lands on its own
// section: scroll to it and flash it, then drop the flash. A malformed hash decodes to
// nothing — the page just opens at the top.
const section = (() => {
  try {
    return document.getElementById(decodeURIComponent(location.hash.slice(1)));
  } catch {
    return null;
  }
})();
if (section && section.tagName === "SECTION") {
  section.scrollIntoView();
  section.classList.add("flash");
  setTimeout(() => section.classList.remove("flash"), 1000);
}

// what the dry run saw: its prefix and the exact session ids it listed. The delete
// click must match all of it (confirmHits), not just the count — a session that
// started matching after the dry run would otherwise die with the count unchanged.
let storedDryRun = null;

// one status line per section, a progress counter, and the failures as a list
const panel = (statusId, barId, failsId) => {
  const line = $(statusId), bar = $(barId), fails = $(failsId);
  const say = (text, cls = "") => { line.textContent = text; line.className = cls; line.hidden = false; };
  const progress = (done, total) => { bar.max = total || 1; bar.value = done; bar.hidden = !total; };
  const failures = (items) => fails.replaceChildren(...items.map((t) => {
    const li = document.createElement("li");
    li.textContent = t;
    return li;
  }));
  return { say, progress, failures };
};

const renamePanel = panel("rename-status", "rename-bar", "rename-failures");
const deletePanel = panel("delete-status", "delete-bar", "delete-failures");
const exportPanel = panel("export-status", "export-bar", "export-failures");
// the stop's paste-ready resume line, in its own element beside the status line: a
// late note can then update the line without touching the stop message
const resumeEl = $("export-resume");
// TASK-76: beside the line, a button that puts it in the resume box and runs again, so a
// stopped run resumes without a copy and paste. It shows exactly while the line does.
// "This run" includes its incremental box: the text the stopped run read goes back into
// #known too, so an edit made after the stop doesn't change what the resume exports.
const resumeRun = $("export-resume-run");
let runKnownText = ""; // the #known text the latest run read, at its click
let runKnownFileName = "";
const showResume = (line) => {
  resumeEl.textContent = line;
  resumeEl.hidden = !line;
  resumeRun.hidden = !line;
};
// TASK-86: file loader + live summary for the already-archived (#known) box. One owner
// for the Export section's button state (exportRunning). If a picked file is oversized or
// unreadable, knownFileError holds the reason so clicking Export refuses instead of
// silently falling through to a full export; editing, clearing or loading a valid file
// clears it.
let exportRunning = false;
let knownFileName = "";
let knownFileError = "";
// revision counter incremented on any edit/clear/resume so a slow file.text() read never
// overwrites text the user typed or pasted while the read was in flight
let knownEditRev = 0;
let knownNoteTimer = null;
// reuse the last validated map on Export click so a loaded multi-MB file isn't parsed twice
let cachedKnownText = null;
let cachedKnown = null;
const syncExportControls = () => {
  $("export-run").disabled = exportRunning;
  resumeRun.disabled = exportRunning;
  $("known-load").disabled = exportRunning;
  $("known-clear").disabled = exportRunning || (!$("known").value && !knownFileError);
};
const syncKnownNote = () => {
  clearTimeout(knownNoteTimer);
  const note = $("known-note");
  const text = $("known").value;
  const said = knownFileError
    ? { text: knownFileError, cls: "warn", known: null }
    : knownNote(text, knownFileName);
  cachedKnownText = said.known ? text : null;
  cachedKnown = said.known || null;
  if (note.textContent !== said.text) note.textContent = said.text;
  note.className = said.cls;
  syncExportControls();
};
const exportBusy = async (run) => {
  if (exportRunning) return;
  exportRunning = true;
  syncExportControls();
  try {
    await run();
  } finally {
    exportRunning = false;
    syncExportControls();
  }
};
$("known").addEventListener("input", () => {
  knownEditRev++;
  knownFileName = "";
  knownFileError = "";
  cachedKnownText = null;
  cachedKnown = null;
  syncExportControls();
  // debounce advisory parsing while typing/pasting so a multi-MB box stays responsive
  clearTimeout(knownNoteTimer);
  knownNoteTimer = setTimeout(syncKnownNote, 200);
});
$("known-clear").addEventListener("click", () => {
  knownEditRev++;
  $("known").value = "";
  knownFileName = "";
  knownFileError = "";
  syncKnownNote();
});
$("known-load").addEventListener("click", () => $("known-file").click());
$("known-file").addEventListener("change", () => {
  const input = $("known-file");
  if (exportRunning) { input.value = ""; return; }
  exportBusy(async () => {
    try {
      const file = input.files && input.files[0];
      if (!file) return;
      const rev = knownEditRev;
      if (file.size > MAX_KNOWN_BYTES) {
        knownFileName = "";
        knownFileError = `${file.name} is too large (${(file.size / 1048576).toFixed(1)} MB) — expected a known-sessions file (like claude-sessions-known.json), not an export part file. Click Clear, edit the box, or load another file before exporting.`;
        syncKnownNote();
        return;
      }
      let text;
      try {
        text = await file.text();
      } catch (err) {
        if (knownEditRev !== rev) return;
        knownFileName = "";
        knownFileError = `Couldn't read ${file.name}: ${(err && err.message) || err}. Click Clear, edit the box, or load another file before exporting.`;
        syncKnownNote();
        return;
      }
      if (knownEditRev !== rev) return;
      $("known").value = text;
      knownFileName = file.name;
      knownFileError = "";
      syncKnownNote();
    } finally {
      // clear the input so picking an updated file with the same name fires change again
      input.value = "";
    }
  });
});
syncKnownNote();

// an incremental box edited after the stop is replaced, and the note under the export
// button says so (the status line is the run's, and the run rewrites it at once); any
// other export click clears it
const exportNote = $("export-note");
let replacedKnown = false;
resumeRun.addEventListener("click", () => {
  if (resumeEl.hidden || !resumeEl.textContent) return;
  knownEditRev++;
  replacedKnown = $("known").value !== runKnownText || Boolean(knownFileError);
  $("known").value = runKnownText;
  knownFileName = runKnownFileName;
  knownFileError = "";
  syncKnownNote();
  $("resume").value = resumeEl.textContent;
  $("export-run").click();
});

// runs are one-at-a-time in practice, but a no-word part save outlives its click: a
// second run must not have the first run's late end overwrite its line, so every run
// carries a sequence number (the claude-chat page's pattern)
let runSeq = 0;

$("export-run").addEventListener("click", () => exportBusy(async () => {
  const seq = ++runSeq;
  exportPanel.failures([]);
  showResume("");
  exportNote.textContent = replacedKnown
    ? "Resume this run put the incremental box back to the text the stopped run read, replacing your edit to it."
    : "";
  exportNote.hidden = !replacedKnown;
  replacedKnown = false;
  try {
    // every input is read once, before any await: the boxes stay editable while a run
    // is in flight, and a mid-run edit must not re-target what this run exports. A
    // parser error says what to paste and fetches nothing.
    if (knownFileError) throw new Error(knownFileError);
    runKnownText = $("known").value;
    runKnownFileName = knownFileName;
    const known = (cachedKnown && runKnownText === cachedKnownText) ? cachedKnown : parseKnown(runKnownText);
    const { skip, partStart } = parseResume($("resume").value);
    const run = runKey(); // the run's key, taken at click time: it names every part file
    exportPanel.say("Listing every session (active, paused, archived)…");
    const sessions = await listSessions();
    let savedMB = 0;
    let markerFailed = false;
    let markerPending = false; // the marker's save resolved null — it may still land, late
    let failedCount = 0; // the late marker append's class reads it
    let doneLine = null; // the retained summary line a late marker end appends to
    // the part that stopped the run: its name, flush state and session ids (never its
    // lines — a ~150 MB part would stay alive until the next click), plus the stop
    // message and class the status line carries. A late note for it appends to that
    // message and rebuilds the resume line; the stop messages point at the resume
    // element instead of embedding the raw line, so the line can move without touching
    // the message.
    let stopped = null;
    const mb = (n) => n.toFixed(1);
    // the save seam (save.js): Blob, download and revoke discipline live there — the
    // factory narrates only the late ends, through this hook, and only while this run
    // still owns the line; the narration module says what to print, this hook says it
    const saves = createSaves({
      downloads: chrome.downloads,
      stillCurrent: () => seq === runSeq,
      note: (ev) => {
        const said = lateNote({
          marker: ev.marker, ok: ev.ok, name: ev.name, size: ev.size,
          stopped, doneLine, savedMB, run, failedCount,
        });
        if (!ev.marker && !stopped && ev.ok) savedMB += ev.size / 1048576;
        exportPanel.say(said.text, said.cls);
        if (said.resume) showResume(said.resume);
      },
    });
    const result = await exportSessions(sessions, {
      known, skip, partStart, run,
      onFlush: async (lines, name, state, ids) => {
        // a refused, silent or failed save stops the run (save.js's savePartOrStop):
        // later sessions are not fetched and no done marker is written. The stop writes
        // the resume line into its own element from the state as of before this part,
        // so it names exactly what is already on disk. (For a silent part the URL stays
        // alive and the factory's onLate still narrates how it ended, late.)
        const size = await savePartOrStop(saves.savePart, lines, name, (kind, err) => {
          const message = stopMessage(kind, name, err);
          showResume(resumeLine(state));
          stopped = { name, ids, state, message, cls: "warn" };
          return message;
        });
        savedMB += size / 1048576;
        exportPanel.say(`Saved ${name} (${mb(savedMB)} MB) — keep this tab open.`);
      },
      onMarker: async (payload, name) => {
        const { saved } = await saves.saveMarker(payload, name);
        if (saved === false) markerFailed = true;
        else if (saved === null) markerPending = true;
        // (null: the marker save may still be running — the factory's onLate handles its end)
      },
      onProgress: (d, t, evs, failed) => {
        failedCount = failed;
        exportPanel.progress(d, t);
        exportPanel.say(`Session ${d} of ${t} — ${plural(evs, "event")}, ${failed} failed so far… keep this tab open.`);
      },
    });
    exportPanel.failures(result.failed);
    const done = finalLine({
      markerFailed, markerPending, failedCount: result.failed.length,
      totals: { sessions: result.sessions, events: result.events, parts: result.parts, mb: mb(savedMB) },
      run,
    });
    exportPanel.say(done.text, done.cls);
    if (markerPending) doneLine = done.text; // a late marker end appends to this line
  } catch (err) {
    exportPanel.say((err && err.message) || String(err), "warn");
  }
}));

// TASK-76: the Rename section's list. The rows are the latest listing; the edits (id →
// typed text) live apart from the DOM, so a search that hides a row keeps its edit, and
// Rename edited sends every edit, shown or not. The list's pairs go through parseRenames
// like a paste, so both paths share every guard.
let renameRows = [];
const renameEdits = new Map();
const ROW_CAP = 200; // rows drawn at once; the search narrows past it
const listRun = $("rename-list-run");
// the one owner of the section's enabled state: during any rename-section run (listing
// included) every button and every title input sleeps — the re-list at a run's end
// redraws rows, and a redraw must not wake anything before the run is over; otherwise
// the list's button names how many it will send, and sleeps with nothing edited
let renameRunning = false;
// the re-list after a run failed: the rows' titles are from before the run, and edits
// that took would still count, so the inputs and Rename edited sleep until a Load
// succeeds (Load itself stays awake)
let renameStale = false;
const syncRenameControls = () => {
  const n = renameEdits.size;
  $("rename-run").disabled = renameRunning;
  $("rename-load").disabled = renameRunning;
  listRun.textContent = n ? `Rename ${plural(n, "edited session")}` : "Rename edited";
  listRun.disabled = renameRunning || renameStale || !n;
  for (const input of $("rename-rows").querySelectorAll("input")) input.disabled = renameRunning || renameStale;
};
// visible notes update synchronously; screen-reader announcements go to a separate
// polite live region (debounced while typing in a search box so a screen reader doesn't
// re-read the whole note on every keystroke)
const setNote = (el, text) => {
  if (el.textContent !== text) el.textContent = text;
  el.hidden = false;
};
const liveAnnouncer = (liveId) => {
  let timer = null;
  const write = (text) => {
    const el = $(liveId);
    if (el && el.textContent !== text) el.textContent = text;
  };
  return (text, { debounceMs = 0 } = {}) => {
    clearTimeout(timer);
    if (debounceMs > 0) timer = setTimeout(() => write(text), debounceMs);
    else write(text);
  };
};
const announceRename = liveAnnouncer("rename-list-live");
const announceDelete = liveAnnouncer("delete-list-live");
const showListNote = ({ fromSearch = false } = {}) => {
  const query = $("rename-search").value;
  const full = listNote(renameRows, renameEdits, query, ROW_CAP, { stale: renameStale });
  setNote($("rename-list-note"), full);
  if (fromSearch) {
    const shown = filterRows(renameRows, query);
    const drawn = new Set(shown.slice(0, ROW_CAP).map((r) => r.id));
    const hidden = [...renameEdits.keys()].filter((id) => !drawn.has(id)).length;
    announceRename(`${shown.length} shown.` + (hidden ? ` ${hidden} edited ${hidden === 1 ? "one isn't" : "ones aren't"} shown.` : ""), { debounceMs: 350 });
  } else {
    announceRename(full);
  }
  syncRenameControls();
};
const renderRows = ({ fromSearch = false } = {}) => {
  const shown = filterRows(renameRows, $("rename-search").value);
  $("rename-rows").replaceChildren(...shown.slice(0, ROW_CAP).map((r, i) => {
    const li = document.createElement("li");
    if (r.title === null) {
      li.textContent = `${r.id} — untitled; can't be renamed here`;
      return li;
    }
    const input = document.createElement("input");
    input.value = renameEdits.has(r.id) ? renameEdits.get(r.id) : r.title;
    // the id tells apart two sessions with the same title
    input.setAttribute("aria-label", `New title for: ${r.title} (${r.id})`);
    input.dataset.id = r.id;
    // the edited marker is words, never colour alone: what it was, under the new text
    const mark = document.createElement("span");
    mark.className = "mark";
    // tied to its input, so a screen reader reads "edited — was: …" with the field
    mark.id = `rename-mark-${i}`;
    input.setAttribute("aria-describedby", mark.id);
    const sync = () => { mark.textContent = renameEdits.has(r.id) ? `edited — was: ${r.title}` : ""; };
    input.addEventListener("input", () => {
      if (unedited(input.value, r.title)) renameEdits.delete(r.id);
      else renameEdits.set(r.id, input.value);
      sync();
      showListNote();
    });
    sync();
    li.append(input, mark);
    return li;
  }));
  showListNote({ fromSearch });
};
// re-lists and redraws; edits that took (or whose session is gone) drop out, so a
// failed rename keeps its edit and the next click retries only it
const loadRows = async () => {
  renameRows = listRows(await listSessions());
  renameStale = false;
  pruneEdits(renameEdits, renameRows);
  $("rename-search").disabled = false;
  renderRows();
};
$("rename-search").addEventListener("input", () => { if (renameRows.length) renderRows({ fromSearch: true }); });
// one run at a time across the section; a click while one runs does nothing (its
// buttons are asleep anyway). Each run starts with a clean bar.
const renameBusy = async (run) => {
  if (renameRunning) return;
  renameRunning = true;
  syncRenameControls();
  renamePanel.progress(0, 0);
  try {
    await run();
  } finally {
    renameRunning = false;
    syncRenameControls();
  }
};

$("rename-load").addEventListener("click", () => renameBusy(async () => {
  renamePanel.failures([]);
  try {
    // the listing itself is a read and works from here, but the renames it leads to
    // need the claude.ai tab: refuse now, before anyone edits a list that can't send
    await writerTab();
    renamePanel.say("Listing every session (active, paused, archived)…");
    await loadRows();
    renamePanel.say("Listed. Edit titles in the list, then click Rename edited.");
  } catch (err) {
    renamePanel.say((err && err.message) || String(err), "warn");
  }
}));

// one rename run, the paste's or the list's: tab check, live titles, first-real-change
// order, the run, its end line; then a loaded list re-lists, so its titles are current
const runRenames = async (list) => {
  const send = await writerTab();
  renamePanel.say("Reading the sessions' current titles…");
  const titles = await currentTitles(list);
  const ordered = orderRenames(list, titles);
  if (!ordered) {
    renamePanel.say("Every session is already at its target title: nothing to change (the first rename must be a real change, or the read-back proves nothing).");
  } else {
    renamePanel.progress(0, ordered.length);
    renamePanel.say(`Renaming ${plural(ordered.length, "session")}… keep this tab open.`);
    const done = await renameAll(ordered, {
      fetch: send,
      onProgress: (d, t) => { renamePanel.progress(d, t); renamePanel.say(`Processed ${d} of ${t}…`); },
    });
    renamePanel.failures(done.failed);
    if (done.stopped) {
      renamePanel.say(done.error, "warn");
    } else {
      const line = renameDoneLine(done, ordered.length);
      renamePanel.say(line.text, line.cls);
    }
  }
  if (!renameRows.length) return;
  // the refresh's own failure is appended, never put in place of the run's end line
  try {
    await loadRows();
  } catch (err) {
    const line = $("rename-status");
    line.textContent += ` (The list couldn't refresh: ${(err && err.message) || err} Click Load sessions again.)`;
    renameStale = true;
    showListNote();
  }
};

$("rename-run").addEventListener("click", () => renameBusy(async () => {
  renamePanel.failures([]);
  try {
    await runRenames(parseRenames($("renames").value));
  } catch (err) {
    renamePanel.say((err && err.message) || String(err), "warn");
  }
}));

$("rename-list-run").addEventListener("click", () => renameBusy(async () => {
  renamePanel.failures([]);
  try {
    // the edits are read before any await: typing during the run must not change what
    // this run sends. parseRenames re-checks the pairs exactly as it checks a paste.
    // A stale list (its re-list failed) refuses here too, not only by its sleeping button
    if (renameStale) throw new Error("The list couldn't refresh after the last run, so its titles may be out of date: click Load sessions first.");
    const pairs = editedPairs(renameRows, renameEdits);
    if (!pairs.length) throw new Error("Nothing edited: change a title in the list first.");
    await runRenames(parseRenames(JSON.stringify(pairs)));
  } catch (err) {
    renamePanel.say((err && err.message) || String(err), "warn");
  }
}));

const dryRun = async () => {
  const prefix = checkPrefix($("prefix").value);
  // the listing is a read and works from here, but the delete it leads to needs the
  // claude.ai tab: refuse now, before anyone reads a list that can't be deleted
  await writerTab();
  deletePanel.say("Listing every session (active, paused, archived)…");
  const sessions = await listSessions();
  const hits = findHits(sessions, prefix);
  deletePanel.say(`${plural(sessions.size, "session")} listed; ${hits.length} titled with this prefix.`
    + (hits.length ? ` They're listed below. To delete, type ${hits.length} in the confirm box, then click Delete.` : " Nothing to delete."));
  // the delete set's ids come from the hits themselves; the rows are only their drawing
  return { prefix, listed: sessions.size, ids: hits.map((s) => s.id), rows: listRows(new Map(hits.map((s) => [s.id, s]))) };
};

// TASK-76: the Delete section's list — the dry run's matches, drawn read-only. The dry
// run is the one writer of both the list and storedDryRun (setDryRun), so the rows
// drawn as "Delete deletes these" are the same hits whose ids confirmHits checks at
// delete time. The search narrows only what is drawn; a prefix edited after the dry run
// changes only the note, which says the list is still the dry run's. A dry run is used
// once: a new Dry run click clears it before listing (a failed one leaves none armed),
// and a delete clears it as its deletes start.
let dryListed = 0;
let dryRows = [];
let deleteNote = ""; // the note shown while there is no dry run (after a delete took one)
const setDryRun = (result, note = "") => {
  storedDryRun = result && { prefix: result.prefix, ids: [...result.ids] };
  dryListed = result ? result.listed : 0;
  dryRows = result ? result.rows : [];
  deleteNote = note;
  // TASK-85: clear any leftover search query so each dry run starts fully drawn
  $("delete-search").value = "";
  renderDeleteRows();
};
// one owner of the section's enabled state, as in Rename: while a dry run or a delete
// runs, both buttons and the search sleep, and a redraw mid-run wakes nothing
let deleteRunning = false;
const syncDeleteControls = () => {
  $("dry-run").disabled = deleteRunning;
  $("delete-run").disabled = deleteRunning;
  $("delete-search").disabled = deleteRunning || !dryRows.length;
};
const showMatchNote = ({ fromSearch = false } = {}) => {
  const note = $("delete-list-note");
  const dry = storedDryRun;
  if (dry) {
    const shownCount = filterRows(dryRows, $("delete-search").value).length;
    const full = matchNote({
      listed: dryListed, matches: dryRows.length, shown: shownCount,
      cap: ROW_CAP, prefix: dry.prefix, boxPrefix: $("prefix").value,
    });
    setNote(note, full);
    if (fromSearch) {
      announceDelete(`${shownCount} of ${dryRows.length} shown.`, { debounceMs: 350 });
    } else {
      announceDelete(full);
    }
  } else if (deleteNote) {
    setNote(note, deleteNote);
    announceDelete(deleteNote);
  } else {
    note.hidden = true;
    announceDelete("");
  }
  syncDeleteControls();
};
// textContent only: a title is the user's (or a session's) own text, never markup
const renderDeleteRows = ({ fromSearch = false } = {}) => {
  const shown = filterRows(dryRows, $("delete-search").value);
  $("delete-rows").replaceChildren(...shown.slice(0, ROW_CAP).map((r) => {
    const li = document.createElement("li");
    li.textContent = `${r.title} (${r.id})`;
    return li;
  }));
  showMatchNote({ fromSearch });
};
$("delete-search").addEventListener("input", () => renderDeleteRows({ fromSearch: true }));
$("prefix").addEventListener("input", () => showMatchNote());
const deleteBusy = async (run) => {
  if (deleteRunning) return;
  deleteRunning = true;
  syncDeleteControls();
  deletePanel.progress(0, 0);
  try {
    await run();
  } finally {
    deleteRunning = false;
    syncDeleteControls();
  }
};

$("dry-run").addEventListener("click", () => deleteBusy(async () => {
  deletePanel.failures([]);
  // the previous dry run and the count typed for it go first, so a dry run that fails
  // leaves nothing a Delete click could still use
  setDryRun(null);
  $("delete-confirm").value = "";
  try {
    setDryRun(await dryRun());
  } catch (err) {
    deletePanel.say((err && err.message) || String(err), "warn");
  }
}));

$("delete-run").addEventListener("click", () => deleteBusy(async () => {
  deletePanel.failures([]);
  try {
    // every input is read once, before any await: the boxes stay editable while a run
    // is in flight, and a mid-run edit must not re-target what this run deletes (an
    // empty prefix matches every session — checkPrefix refuses it here, at capture);
    // the dry run it is checked against is pinned here too
    const prefix = checkPrefix($("prefix").value);
    const typed = $("delete-confirm").value;
    const dry = storedDryRun;
    const send = await writerTab();
    // the listing runs again at delete time, and the result must match the dry run —
    // prefix, exact ids, and the typed count — not the count alone: a session that
    // started matching after the dry run could slip in under an unchanged count
    deletePanel.say("Listing every session again — the confirm must still match the dry run…");
    const hits = findHits(await listSessions(), prefix);
    confirmHits(dry, prefix, hits, typed);
    // past the confirm the dry run is spent, before the first delete goes out: however
    // the run ends (stopped, partly failed, or thrown), the next delete needs a new dry
    // run and a new count
    setDryRun(null, "Delete took this dry run, so its list is cleared: click Dry run to list what matches now.");
    $("delete-confirm").value = "";
    deletePanel.progress(0, hits.length);
    deletePanel.say(`Deleting ${plural(hits.length, "session")} — the first is read back before the rest… keep this tab open.`);
    const done = await deleteAll(hits, {
      fetch: send,
      onProgress: (d, t) => { deletePanel.progress(d, t); deletePanel.say(`Processed ${d} of ${t}…`); },
    });
    deletePanel.failures(done.failed);
    if (done.stopped) {
      deletePanel.say(done.error, "warn");
    } else {
      const line = deleteDoneLine(done);
      deletePanel.say(line.text, line.cls);
    }
  } catch (err) {
    deletePanel.say((err && err.message) || String(err), "warn");
  }
}));

// TASK-96: the Archive section — Delete's guard over the archive endpoint (reversible,
// so the run is lighter: later items aren't individually read back, an uncertain one is
// discoverable in the list), plus a preset that fills the boxes for finished cloud-test
// runs. The dry run is the one writer of both the list and archiveDry (setArchiveRun),
// so the rows drawn as "Archive archives these" are the hits whose ids and criteria
// confirmArchiveHits checks at archive time. The search narrows only what is drawn; a
// box edited after the dry run changes only the note, which says the list is still the
// dry run's. A dry run is used once: a new Dry run or preset click clears it before
// listing (a failed one leaves none armed), and an archive clears it as its POSTs start.
let archiveDry = null; // { criteria, ids } — what the dry run saw
let archiveListed = 0;
let archiveRows = [];
let archiveSkipped = 0; // matches the dry run skipped as already archived
let archiveNote = ""; // the note shown while there is no dry run (after an archive took one)
const archivePanel = panel("archive-status", "archive-bar", "archive-failures");
const readBoxes = () => ({
  prefix: $("archive-prefix").value,
  regexSource: $("archive-regex").value,
  onlyCompleted: $("archive-completed").checked,
  excludeRunning: $("archive-not-running").checked,
});
const setArchiveRun = (result, note = "") => {
  archiveDry = result && { criteria: result.criteria, ids: [...result.ids] };
  archiveListed = result ? result.listed : 0;
  archiveRows = result ? result.rows : [];
  archiveSkipped = result ? result.skippedArchived : 0;
  archiveNote = note;
  $("archive-search").value = ""; // each dry run starts fully drawn, as in Delete
  renderArchiveRows();
};
let archiveRunning = false;
const syncArchiveControls = () => {
  $("archive-preset").disabled = archiveRunning;
  $("archive-dry-run").disabled = archiveRunning;
  $("archive-run").disabled = archiveRunning;
  $("archive-search").disabled = archiveRunning || !archiveRows.length;
};
const announceArchive = liveAnnouncer("archive-list-live");
const showArchiveNote = ({ fromSearch = false } = {}) => {
  const note = $("archive-list-note");
  if (archiveDry) {
    const shownCount = filterRows(archiveRows, $("archive-search").value).length;
    const full = archiveMatchNote({
      listed: archiveListed, matches: archiveRows.length, shown: shownCount,
      cap: ROW_CAP, skippedArchived: archiveSkipped,
      criteria: archiveDry.criteria, boxCriteria: readBoxes(),
    });
    setNote(note, full);
    if (fromSearch) {
      announceArchive(`${shownCount} of ${archiveRows.length} shown.`, { debounceMs: 350 });
    } else {
      announceArchive(full);
    }
  } else if (archiveNote) {
    setNote(note, archiveNote);
    announceArchive(archiveNote);
  } else {
    note.hidden = true;
    announceArchive("");
  }
  syncArchiveControls();
};
// textContent only, as in Delete: a title is the user's (or a session's) own text
const renderArchiveRows = ({ fromSearch = false } = {}) => {
  const shown = filterRows(archiveRows, $("archive-search").value);
  $("archive-rows").replaceChildren(...shown.slice(0, ROW_CAP).map((r) => {
    const li = document.createElement("li");
    li.textContent = `${r.title} (${r.id})`;
    return li;
  }));
  showArchiveNote({ fromSearch });
};
$("archive-search").addEventListener("input", () => renderArchiveRows({ fromSearch: true }));
for (const id of ["archive-prefix", "archive-regex", "archive-completed", "archive-not-running"]) {
  $(id).addEventListener("input", () => showArchiveNote());
}
const archiveBusy = async (run) => {
  if (archiveRunning) return;
  archiveRunning = true;
  syncArchiveControls();
  archivePanel.progress(0, 0);
  try {
    await run();
  } finally {
    archiveRunning = false;
    syncArchiveControls();
  }
};
// the listing is a read and works from here, but the archive it leads to needs the
// claude.ai tab: refuse first, before anyone reads a list that can't be archived (as in
// the Delete section). The criteria compile before the tab check, so a bad regex or an
// empty selector refuses without touching Chrome's tab list.
const runArchiveDryRun = async () => {
  const criteria = compileCriteria(checkCriteria(readBoxes()));
  await writerTab();
  archivePanel.say("Listing every session (active, paused, archived)…");
  const sessions = await listSessions();
  const { hits, archived } = findArchiveHits(sessions, criteria);
  archivePanel.say(`${plural(sessions.size, "session")} listed; ${hits.length} match the boxes.`
    + (hits.length ? ` They're listed below. To archive, type ${hits.length} in the confirm box, then click Archive.` : " Nothing to archive.")
    + (archived ? ` ${archived} already archived: skipped.` : ""));
  return { criteria, listed: sessions.size, ids: hits.map((s) => s.id), skippedArchived: archived, rows: listRows(new Map(hits.map((s) => [s.id, s]))) };
};
const clearArchiveRun = () => {
  setArchiveRun(null);
  $("archive-confirm").value = "";
};
$("archive-preset").addEventListener("click", () => archiveBusy(async () => {
  archivePanel.failures([]);
  // the preset is the boxes' filler: everything it selects stays visible in the boxes
  // and checkboxes, and the dry run it starts is the same one the Dry run button runs
  $("archive-prefix").value = "";
  $("archive-regex").value = CLOUD_RUNS_SOURCE;
  $("archive-completed").checked = true;
  $("archive-not-running").checked = true;
  clearArchiveRun(); // a failed dry run leaves nothing armed, as in Delete
  try {
    setArchiveRun(await runArchiveDryRun());
  } catch (err) {
    archivePanel.say((err && err.message) || String(err), "warn");
  }
}));
$("archive-dry-run").addEventListener("click", () => archiveBusy(async () => {
  archivePanel.failures([]);
  clearArchiveRun();
  try {
    setArchiveRun(await runArchiveDryRun());
  } catch (err) {
    archivePanel.say((err && err.message) || String(err), "warn");
  }
}));
$("archive-run").addEventListener("click", () => archiveBusy(async () => {
  archivePanel.failures([]);
  try {
    // every input is read once, before any await (as in Delete): the boxes stay
    // editable while a run is in flight, and a mid-run edit must not re-target what
    // this run archives; the dry run it is checked against is pinned here too
    const criteria = compileCriteria(checkCriteria(readBoxes()));
    const typed = $("archive-confirm").value;
    const dry = archiveDry;
    const send = await writerTab();
    // the listing runs again at archive time, and the result must match the dry run —
    // criteria, exact ids, and the typed count — not the count alone
    archivePanel.say("Listing every session again — the confirm must still match the dry run…");
    const { hits } = findArchiveHits(await listSessions(), criteria);
    confirmArchiveHits(dry, criteria, hits, typed);
    // past the confirm the dry run is spent, before the first POST goes out: however
    // the run ends, the next archive needs a new dry run and a new count
    setArchiveRun(null, "Archive took this dry run, so its list is cleared: click Dry run to list what matches now.");
    $("archive-confirm").value = "";
    archivePanel.progress(0, hits.length);
    archivePanel.say(`Archiving ${plural(hits.length, "session")} — the first is proven in a fresh listing before the rest… keep this tab open.`);
    const done = await archiveAll(hits, {
      fetch: send,
      list: () => listSessions({ fetch: send }),
      onProgress: (d, t) => { archivePanel.progress(d, t); archivePanel.say(`Processed ${d} of ${t}…`); },
    });
    archivePanel.failures(done.failed);
    if (done.stopped) {
      archivePanel.say(done.error, "warn");
    } else {
      const line = archiveDoneLine(done);
      archivePanel.say(line.text, line.cls);
    }
  } catch (err) {
    archivePanel.say((err && err.message) || String(err), "warn");
  }
}));
