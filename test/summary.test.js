// src/lib/summary.js: the export tab's click decisions and its summary, as plain data.
// These are the scenarios once checked by hand in Chrome: a retry, a click while
// downloading, a click before Chrome gave an id, a click before the build returned, and a
// click after the part was saved.
import { test } from "node:test";
import assert from "node:assert/strict";
import { STOP_ERROR } from "../src/lib/files.js";
import { clickStep, endStep, stateStep, summarize } from "../src/lib/summary.js";

const idle = { busy: false, saved: false, inFlight: false };

test("a click after the part was saved, or while a click is answered, does nothing", () => {
  assert.equal(clickStep({ ...idle, saved: true, lastId: 3 }), "ignore");
  assert.equal(clickStep({ ...idle, busy: true, lastId: 3 }), "ignore");
  assert.equal(clickStep({ ...idle, saved: true, inFlight: true, lastId: 3 }), "ignore");
});

test("a click while a download is under way never starts another", () => {
  assert.equal(clickStep({ ...idle, inFlight: true, lastId: null }), "starting", "before Chrome gave an id");
  assert.equal(clickStep({ ...idle, inFlight: true, lastId: 3 }), "downloading");
});

test("a retry asks Chrome about the last download first, and downloads again only when it is over or gone", () => {
  assert.equal(clickStep({ ...idle, lastId: 3 }), "ask");
  assert.equal(stateStep("complete"), "saved", "it finished after all");
  assert.equal(stateStep("in_progress"), "downloading");
  assert.equal(stateStep("interrupted"), "retry");
  assert.equal(stateStep(null), "retry", "erased from Chrome's list");
  assert.equal(stateStep("unavailable"), "unavailable", "Chrome couldn't be asked: nothing is known");
  // the start was refused, so there is no id to ask about
  assert.equal(clickStep({ ...idle, lastId: null }), "retry");
});

test("a try's end: a finish saves whichever try it was; a failure speaks only for the latest", () => {
  const latest = { saved: false, latest: true, inFlight: false };
  assert.equal(endStep({ ...latest, ok: true }), "save");
  assert.equal(endStep({ ...latest, ok: false }), "didnt-finish");
  assert.equal(endStep({ ...latest, ok: null }), "no-word");
  // an older try held up past the wait, finishing while a retry runs: still saves
  assert.equal(endStep({ ok: true, saved: false, latest: false, inFlight: true }), "save");
  // ...but its failure must not relabel the retry, nor the latest's own after it
  assert.equal(endStep({ ok: false, saved: false, latest: false, inFlight: true }), "ignore");
  assert.equal(endStep({ ok: false, saved: false, latest: false, inFlight: false }), "ignore");
  // the latest try's late failure while a newer click is starting one is not said either
  assert.equal(endStep({ ok: false, saved: false, latest: true, inFlight: true }), "ignore");
  // once saved, a cancelled or late try leaves the label be
  assert.equal(endStep({ ok: false, saved: true, latest: true, inFlight: false }), "keep");
  assert.equal(endStep({ ok: null, saved: true, latest: true, inFlight: false }), "keep");
});

// a streamed save whose part 2 failed: two files in it, one dead link, one left behind
const rec = (filename, extra = {}) => ({ filename, error: "x", ...extra });
const streamedFailure = () => ({
  failed: [rec("a.png", { failedPart: 2 }), rec("b.png", { failedPart: 2 }), rec("dead.png")],
  messages: 40, attachments: 10, streamed: true,
});

test("a failed part: the save is held, its files are lost, the status says to click it", () => {
  const s = summarize({ ...streamedFailure(), leftBehind: 0, first: true,
    results: [{ index: 1, ok: true }, { index: 2, ok: false }, { index: 3, ok: true }] });
  assert.equal(s.release, false);
  assert.equal(s.close, false);
  assert.equal(s.lost.length, 3);
  assert.match(s.detail, /^The save is in 3 parts: .*1 part above didn't finish/);
  assert.match(s.status, /^Saved 40 messages and 7 of 10 attachments\. 1 part didn't finish/);
  assert.match(s.status, /If your disk is full/);
  assert.doesNotMatch(s.status, /discord-attachments\.json was written before/);
  assert.equal(s.warn, true);
});

test("a click saves the failed part after the build: its files count as saved, the manifest note shows", () => {
  const s = summarize({ ...streamedFailure(), leftBehind: 0, first: false,
    results: [{ index: 1, ok: true }, { index: 2, ok: true }, { index: 3, ok: true }] });
  assert.deepEqual(s.lost.map((r) => r.filename), ["dead.png"]);
  assert.equal(s.release, true);
  assert.match(s.status, /9 of 10 attachments/);
  assert.match(s.status, /discord-attachments\.json was written before part 2 was saved/);
});

test("a click saves the part before the build returned: the first draw keeps the tab open to say so", () => {
  const f = streamedFailure();
  f.failed = f.failed.slice(0, 2);   // no dead link: everything ends up saved
  const s = summarize({ ...f, leftBehind: 0, first: true,
    results: [{ index: 1, ok: true }, { index: 2, ok: true }, { index: 3, ok: true }] });
  assert.equal(s.lost.length, 0);
  assert.equal(s.close, false, "the manifest no longer tells the truth, so the tab says so");
  assert.match(s.status, /Every part is downloaded\. discord-attachments\.json was written before part 2/);
  assert.equal(s.warn, true);
});

test("a clean save closes on its first draw; saved by a click later, it stays with an answer", () => {
  const clean = { failed: [], messages: 5, attachments: 2, streamed: false, results: [{ index: 1, ok: true }],
    records: [{ filename: "a", part: 1 }, { filename: "b", part: 1 }] };
  const first = summarize({ ...clean, first: true });
  assert.equal(first.close, true);
  assert.equal(first.release, true);
  assert.equal(first.detail, "Unzip it and open index.html to read it. ");
  const later = summarize({ ...clean, first: false });
  assert.equal(later.close, false);
  assert.equal(later.status, "Saved 5 messages and 2 of 2 attachments. Every part is downloaded.");
  assert.equal(later.warn, false);
});

test("files left out of every part keep the save held, whatever the parts do", () => {
  const s = summarize({ ...streamedFailure(), leftBehind: 4, first: false,
    results: [{ index: 1, ok: true }, { index: 2, ok: true }, { index: 3, ok: true }] });
  assert.equal(s.release, false);
  assert.match(s.status, /This tab stays open because 1 attachment could not be saved\. The save stopped early, so 4 of them/);
  // the retry is the whole conversation: a reload re-downloads the parts already on
  // disk too, and the wording says so (review #370 r1)
  assert.match(s.status, /reload this tab to save the whole conversation again \(those with it\)\./);
  assert.doesNotMatch(s.status, /for the rest|for those\./);
  assert.match(s.status, /discord-attachments\.json was written before part 2 was saved/);
  // while a part is still failing, the stop's own advice shows
  const failing = summarize({ ...streamedFailure(), leftBehind: 4, first: true,
    results: [{ index: 1, ok: true }, { index: 2, ok: false }, { index: 3, ok: true }] });
  assert.match(failing.status, /The save stopped there — 4 attachments never got into a part/);
  assert.match(failing.status, /reload this tab to save the whole conversation again \(the left-out attachments with it\)\./);
  assert.doesNotMatch(failing.status, /for the rest|for those\./, "the old only-the-leftovers phrasing is gone");
});

test("a save without attachments counts only messages, and only once their zip is saved", () => {
  const s = summarize({ failed: [], messages: 3, attachments: 0, streamed: false, results: [{ index: 1, ok: false }], first: true });
  assert.match(s.status, /^The 3 messages are in the zip, which isn't saved yet\. 1 part didn't finish — click it above/);
  // one message takes "is", and a count of one stays singular in every clause (TASK-64)
  const one = summarize({ failed: [], messages: 1, attachments: 0, streamed: false, results: [{ index: 1, ok: false }], first: true });
  assert.match(one.status, /^The 1 message is in the zip, which isn't saved yet\./);
  const oneSaved = summarize({ failed: [], messages: 1, attachments: 0, streamed: false, results: [{ index: 1, ok: true }], first: true });
  assert.match(oneSaved.status, /^Saved 1 message\./);
  const saved = summarize({ failed: [], messages: 3, attachments: 0, streamed: false, results: [{ index: 1, ok: true }], first: true });
  assert.match(saved.status, /^Saved 3 messages\. Every part is downloaded\./);
});

// a small save in 3 parts: 10 files, one dead link, four of them in part 2
const smallSave = () => {
  const records = Array.from({ length: 10 }, (_, k) => ({ filename: `f${k}`, part: k < 3 ? 1 : k < 7 ? 2 : 3 }));
  records[9] = { filename: "dead.png", error: "x" };   // never fetched: in no part
  return { records, failed: [records[9]], messages: 40, attachments: 10, streamed: false };
};

test("a small save's failed part: its files aren't counted as saved until a click saves it", () => {
  const s = summarize({ ...smallSave(), first: true,
    results: [{ index: 1, ok: true }, { index: 2, ok: false }, { index: 3, ok: true }] });
  assert.match(s.status, /^Saved 40 messages and 5 of 10 attachments\. 1 part didn't finish/);
  assert.equal(s.lost.length, 1, "the part's files are waiting on a click, not lost");
  const later = summarize({ ...smallSave(), first: false,
    results: [{ index: 1, ok: true }, { index: 2, ok: true }, { index: 3, ok: true }] });
  assert.match(later.status, /^Saved 40 messages and 9 of 10 attachments\./);
});

test("part 1 not saved: the messages aren't counted as saved, in either kind of save", () => {
  const small = summarize({ ...smallSave(), first: true,
    results: [{ index: 1, ok: false }, { index: 2, ok: true }, { index: 3, ok: true }] });
  assert.match(small.status, /^The 40 messages are in part 1, which isn't saved yet; saved 6 of 10 attachments\. 1 part didn't finish/);
  // a streamed save stops at its failed first part: every file is left behind, and only
  // the manifest's own part goes out after it
  const left = Array.from({ length: 10 }, (_, k) => rec(`f${k}`, { error: "not saved — the save stopped early" }));
  const streamed = summarize({ failed: left, leftBehind: 10, messages: 40, attachments: 10, streamed: true, first: true,
    results: [{ index: 1, ok: false }, { index: 2, ok: true }] });
  assert.match(streamed.status, /^The 40 messages are in part 1, which isn't saved yet; saved 0 of 10 attachments\. 1 part didn't finish/);
  // build.js's drain names every streamed part `${base}-part${index}.zip`, so even with
  // only the first handed over, "part 1" is its name
  const alone = summarize({ failed: left, leftBehind: 10, messages: 40, attachments: 10, streamed: true, first: true,
    results: [{ index: 1, ok: false }] });
  assert.match(alone.status, /^The 40 messages are in part 1, which isn't saved yet/);
});

test("a user-chosen stop reads as the choice it was, not as a failure (review #363 r3)", () => {
  const left = Array.from({ length: 3 }, (_, k) => rec(`f${k}`, { error: "not saved — the save stopped early" }));
  const s = summarize({ failed: left, leftBehind: 3, messages: 40, attachments: 3, streamed: true, first: true,
    userStopped: true, results: [{ index: 1, ok: true }, { index: 2, ok: true }] });
  assert.match(s.status, /^Saved 40 messages and 0 of 3 attachments\. You stopped the save, so 3 attachments were left out\./);
  // the retry the wording names is this tab's: the Discord tab holds the save, and
  // reloading that one would drop it (review #369 r1)
  assert.match(s.status, /Reload this tab to save again and fetch them\./);
  assert.equal(s.allLeftOut, true);
  assert.equal(s.userStopped, true);
  assert.equal(s.release, false, "the save is held for the retry");
  assert.equal(s.close, false);
  // a genuine failure beside the stop keeps the failure wording: those links may be gone,
  // so the expiry warning still applies to them
  const mixed = summarize({ failed: [rec("gone.mp4", { error: "link expired or gone (HTTP 404)" }), ...left],
    leftBehind: 3, messages: 40, attachments: 4, streamed: true, first: true,
    userStopped: true, results: [{ index: 1, ok: true }, { index: 2, ok: true }] });
  assert.match(mixed.status, /could not be saved\./);
  assert.match(mixed.status, /The save stopped early/);
  assert.equal(mixed.allLeftOut, false);
  // no stop, no user wording
  const failed = summarize({ failed: left, leftBehind: 3, messages: 40, attachments: 3, streamed: true, first: true,
    results: [{ index: 1, ok: true }, { index: 2, ok: true }] });
  assert.match(failed.status, /could not be saved\./);
  assert.equal(failed.userStopped, false);
  assert.equal(failed.allLeftOut, false);
});

test("a stop beside a part that later saves: the stale-manifest note survives the user-stop wording (review #369 r1)", () => {
  // a stop lands while part 2 fails; the click then saves part 2, so its records leave
  // `lost` and only stop-kept records remain — the user-stop wording wins, but the
  // manifest still lists part 2's files as unsaved, so the stale note must survive
  const p2 = [rec("p2a.png", { error: "download didn't finish" }), rec("p2b.png", { error: "download didn't finish" })]
    .map((r) => ({ ...r, failedPart: 2 }));
  const left = Array.from({ length: 2 }, (_, k) => rec(`f${k}`, { error: "not saved — the save stopped early" }));
  const base = { failed: [...p2, ...left], leftBehind: 2, messages: 40, attachments: 4,
    streamed: true, userStopped: true, first: false };
  const before = summarize({ ...base, results: [{ index: 1, ok: true }, { index: 2, ok: false }] });
  assert.equal(before.allLeftOut, false, "the failed part's records are still lost");
  assert.match(before.status, /1 part didn't finish/);
  const after = summarize({ ...base, results: [{ index: 1, ok: true }, { index: 2, ok: true }] });
  assert.equal(after.allLeftOut, true, "only stop-kept records remain lost");
  assert.match(after.status, /You stopped the save, so 2 attachments were left out\./);
  assert.match(after.status, /Reload this tab to save again and fetch them\./);
  assert.match(after.status, /discord-attachments\.json was written before part 2 was saved/);
});

test("with a sticker among them the files are called files, and a lost sticker isn't blamed on an expired link", () => {
  const sticker = rec("Hi", { sticker: "71" });
  const base = { failed: [sticker], records: [sticker, { filename: "a", part: 1 }], messages: 2, attachments: 2, streamed: false,
    results: [{ index: 1, ok: true }], first: true };
  const s = summarize(base);
  assert.match(s.status, /^Saved 2 messages and 1 of 2 files\. This tab stays open because 1 file could not be saved\./);
  assert.equal(s.lostText, "1 sticker picture could not be saved. The save still names that sticker; save again to retry.");
  // an attachment lost with it: its link may well have expired
  const both = summarize({ ...base, failed: [sticker, rec("a")] });
  assert.match(both.lostText, /^2 files could not be saved\. Links Discord gives out expire/);
  const alone = summarize({ ...base, failed: [rec("a")], records: [] });
  assert.match(alone.lostText, /^1 attachment could not be saved\. Links Discord gives out expire/);
  // its part was built and only the download failed: that part is the way to retry
  const inPart = summarize({ ...base, failed: [rec("Hi", { sticker: "71", failedPart: 2 })], streamed: true,
    results: [{ index: 1, ok: true }, { index: 2, ok: false }] });
  assert.match(inPart.lostText, /click the part above that didn.t finish to retry\.$/);
  const stopped = summarize({ ...base, failed: [rec("Hi", { sticker: "71", error: STOP_ERROR })], userStopped: true });
  assert.equal(stopped.lostText, "You stopped the save, so 1 file was left out. Reload this tab to save again and fetch them.");
});

test("a lost custom emoji is named as one, and says a deleted one may not come back", () => {
  const emoji = rec(":a:", { emoji: "81" });
  const lost = (failed, over = {}) => summarize({ failed, records: failed, messages: 2, attachments: 5, streamed: false,
    results: [{ index: 1, ok: true }], first: true, ...over }).lostText;
  const gone = " An emoji its server has deleted may be gone for good.";
  assert.equal(lost([emoji]), `1 emoji picture could not be saved. The save still names that emoji; save again to retry.${gone}`);
  assert.equal(lost([emoji, rec(":b:", { emoji: "82" })]), `2 emoji pictures could not be saved. The save still names those emoji; save again to retry.${gone}`);
  assert.equal(lost([emoji, rec("Hi", { sticker: "71" })]), `2 sticker or emoji pictures could not be saved. The save still names them; save again to retry.${gone}`);
  assert.match(lost([emoji, rec("a")]), /^2 files could not be saved\. Links Discord gives out expire/);
  assert.match(lost([rec(":a:", { emoji: "81", failedPart: 2 })], { streamed: true, results: [{ index: 1, ok: true }, { index: 2, ok: false }] }),
    /click the part above that didn.t finish to retry\.$/);
});

test("a lost profile picture is named as one, without the expiring-link advice", () => {
  const r = rec("Al's profile picture", { avatar: "1_a" });
  const lost = (failed) => summarize({ failed, records: failed, messages: 2, attachments: 1, streamed: false, results: [{ index: 1, ok: true }], first: true }).lostText;
  assert.equal(lost([r]), "1 profile picture could not be saved. The page shows an initial in its place; save again to retry.");
  assert.equal(lost([r, rec("Bo's profile picture", { avatar: "2_b" })]),
    "2 profile pictures could not be saved. The page shows initials in their place; save again to retry.");
  // the save doesn't name a profile picture, so a mix with one makes no such promise
  const mixed = lost([r, rec("Hi", { sticker: "71" })]);
  assert.match(mixed, /^2 .*pictures could not be saved\. Save again to retry\.$/);
});
