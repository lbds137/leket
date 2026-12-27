// Unit tests for src/modules/messenger/collector.js against test/fixtures/messenger_page.cjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const RUN = fileURLToPath(new URL("./fixtures/messenger_page.cjs", import.meta.url));

function loadRead() {
  const src = readFileSync(new URL("../src/modules/messenger/read.js", import.meta.url), "utf8");
  const mod = { exports: {} };
  vm.runInNewContext(src, { module: mod });
  return mod.exports;
}

const { validSaveName, validMediaName } = loadRead();

const keyOf = (scenario, args = []) => JSON.stringify([scenario, args]);
const pages = new Map();

const runPage = async (scenario, args = []) => {
  const key = keyOf(scenario, args);
  if (!pages.has(key)) {
    const p = new Promise((resolve, reject) => {
      execFile("node", [RUN, scenario, ...args], { encoding: "utf8" }, (err, stdout) => {
        if (err) return reject(err);
        try {
          resolve(JSON.parse(stdout));
        } catch (parseErr) {
          reject(new Error(`messenger_page ${scenario} printed invalid JSON (${parseErr.message}): ${stdout.slice(0, 200)}`));
        }
      });
    });
    p.catch(() => {});
    pages.set(key, p);
  }
  return structuredClone(await pages.get(key));
};

// Warm scenarios through a bounded pool
const WARM = [
  ["full"],
  ["video"],
  ["stalled"],
  ["pin"],
  ["group"],
  ["handoff-too-soon"],
  ["handoff-no-bridge"],
  ["handoff-no-ack"],
  ["handoff-nack"],
  ["off-thread"],
  ["short", ["(3) שלום עולם | Messenger"]],
  ["short", ["🎉🚀🌟 | Messenger"]],
  ["short"],
  ["short", ["(3) Messenger | Facebook"]],
  ["group", ["Messenger | Facebook"]],
  ["group", ["Messenger | Facebook", "Book Club | Messenger"]],
  ["short", ["Messenger | Facebook", "Book Club | Messenger"]],
  ["remint"],
  ["fractional"],
  ["scroll-stuck-down"],
  ["scroll-stuck-up"],
  ["async-mount"],
  ["throw-row"],
  ["sweep-throw"],
  ["remount-no-double"],
  ["save-close"],
  ["save-close-ack"],
  ["close-confirm"],
  ["control-stop-save"],
  ["control-stop-start"],
  ["control-start-while-sweeping"],
  ["control-save-mid-sweep"],
  ["second-launch"],
  ["broken-img"],
  ["move-fetch"],
  ["move-fetch-throw"],
  ["move-fetch-photo"],
  ["move-fetch-photo-throw"],
  ["move-wait"],
  ["move-wait-empty"],
  ["move-save-noack"],
  ["move-save-midsweep"],
  ["move-start"],
  ["move-stop"],
  ["move-thread"],
  ["handoff-pending-late"],
  ["handoff-pending-never"],
  ["handoff-not-a-thread"],
  ["settled"],
  ["large"],
  ["cdn"],
  ["cdn-stall"],
  ["cdn-mime"],
  ["cdn-full"],
  ["e2ee-cipher"],
  ["e2ee-cipher-noack"],
  ["e2ee-cipher-weakref-cleared"],
  ["e2ee-cipher", ["Messenger | Facebook"]],
  ["e2ee-cipher-admin-timed"],
  ["e2ee-cipher-admin-hostless"],
  ["e2ee-cipher-admin-noid"],
  ["e2ee-cipher-group"],
  ["idle-focus-move"],
  ["move-twice"],
  ["cdn-video-remount"],
  ["cdn-slot-shift"],
  ["cdn-close-abort"],
  ["cdn-abort-keeps-source"],
];
const POOL = 8;
const warmQueue = [...WARM];
for (let i = 0; i < POOL && warmQueue.length; i++) {
  (async () => {
    while (warmQueue.length) {
      const [s, a] = warmQueue.shift();
      await runPage(s, a).catch(() => {});
    }
  })();
}

test("1. full: 60 messages from two senders, swept up and down, sorted with senders and validSaveName", async () => {
  const page = await runPage("full");
  const exp = page.export;
  assert.equal(exp.leket, "messenger");
  assert.equal(exp.version, 1);
  assert.equal(exp.count, 60);
  assert.equal(exp.messages.length, 60);
  assert.equal(new Set(exp.messages.map((m) => m.id)).size, 60);

  for (let i = 1; i < exp.messages.length; i++) {
    const prev = exp.messages[i - 1];
    const cur = exp.messages[i];
    const cmp = Date.parse(prev.time) - Date.parse(cur.time) || String(prev.id).localeCompare(String(cur.id));
    assert.ok(cmp <= 0, `messages sorted at index ${i}: ${prev.id} (${prev.time}) vs ${cur.id} (${cur.time})`);
  }

  assert.deepEqual(exp.senders, { "101": "Ada Example", "102": "Bo Example" });
  for (const m of exp.messages) {
    assert.ok(m.sender === "Ada Example" || m.sender === "Bo Example", `sender set on ${m.id}`);
    assert.equal(typeof m.outgoing, "boolean", `outgoing boolean on ${m.id}`);
  }

  assert.equal(validSaveName(page.file), page.file);
  assert.equal(page.posted.type, "leket:messenger-export");
  assert.equal(page.downloaded, false);
  assert.match(page.statusAfterSweep, /^Done: 60 messages from the start of the conversation\. Press Save\./);
  assert.match(page.statusAfterSave, /^Handed to the export tab \(it opens next to this one\): 60 messages, /);
});

test("2. dedupe: rows seen on both legs are one message each, and null fields filled on the second read are merged", async () => {
  const page = await runPage("full");
  const exp = page.export;
  assert.equal(exp.messages.filter((m) => m.id === "msg-021").length, 1);
  assert.equal(page.rowVisits["msg-021"], 2, "row 20 (msg-021) was mounted on both legs");

  const lateFieldMsg = exp.messages.find((m) => m.id === "msg-021");
  assert.equal(lateFieldMsg.sender, "Ada Example");
  assert.equal(lateFieldMsg.outgoing, true);
  assert.deepEqual(lateFieldMsg.reply_to, { text: "reply filled on second mount" });

  // msg-016 never had contact.name on its own fiber chain, but gets it from senders map at Save
  const fromMapMsg = exp.messages.find((m) => m.id === "msg-016");
  assert.equal(fromMapMsg.sender, "Bo Example");
});

test("3. photo late: a data: photo row whose img completes only on its second mount is captured on the way down", async () => {
  const page = await runPage("full");
  const exp = page.export;
  const m = exp.messages.find((x) => x.id === "msg-026");
  assert.equal(page.rowVisits["msg-026"], 2);
  assert.equal(m.media.length, 1);
  const photo = m.media[0];
  assert.equal(photo.kind, "photo");
  assert.equal(photo.mime, "image/jpeg");
  assert.equal(photo.width, 240);
  assert.equal(photo.height, 180);
  assert.equal(photo.bytes, 96);
  assert.equal(photo.duration_s, null);

  const postedFile = page.posted.files.find((f) => f.name === photo.file);
  assert.ok(postedFile, "photo blob is in posted files");
  assert.equal(postedFile.isBlob, true);
  assert.equal(postedFile.size, 96);
  assert.deepEqual(postedFile.head.slice(0, 3), [0xff, 0xd8, 0xff]);
  assert.deepEqual(exp.media_not_captured, []);
});

test("4. video: a blob: video is captured with sniffed mime and duration_s; a throwing video is in media_not_captured", async () => {
  const page = await runPage("video");
  const exp = page.export;
  const m = exp.messages.find((x) => x.id === "msg-029");
  assert.ok(m.kinds.includes("video"), "video added to message kinds");
  assert.equal(m.media.length, 1);
  const vid = m.media[0];
  assert.equal(vid.kind, "video");
  assert.equal(vid.mime, "video/mp4");
  assert.ok(vid.file.endsWith(".mp4"), `expected .mp4 file name, got ${vid.file}`);
  assert.equal(vid.width, 640);
  assert.equal(vid.height, 360);
  assert.equal(vid.bytes, 96);
  assert.equal(vid.duration_s, 13.5);

  const postedVid = page.posted.files.find((f) => f.name === vid.file);
  assert.ok(postedVid);
  assert.equal(postedVid.size, 96);

  assert.equal(exp.media_not_captured.length, 1);
  assert.equal(exp.media_not_captured[0].message_id, "msg-029");
  assert.equal(exp.media_not_captured[0].kind, "video");
  assert.match(exp.media_not_captured[0].reason, /^fetch failed: .*MediaSource/);
});

test("5. link row: records first a[href^='http'] href as link and ignores its thumbnail img", async () => {
  const page = await runPage("full");
  const exp = page.export;
  const m = exp.messages.find((x) => x.id === "msg-031");
  assert.deepEqual(m.kinds, ["text", "media", "link"]);
  assert.equal(m.link, "https://example.com/shared-card");
  assert.deepEqual(m.media, []);
  assert.ok(!exp.media_not_captured.some((x) => x.message_id === "msg-031"));
});

test("6. unsent row: unsent is true and the message is kept", async () => {
  const page = await runPage("full");
  const exp = page.export;
  const m = exp.messages.find((x) => x.id === "msg-036");
  assert.ok(m, "unsent message is kept");
  assert.equal(m.unsent, true);
  assert.deepEqual(m.media, []);
});

test("7. filtered imgs: 16x16 receipt, 100x100 https avatar, and emoji img in a media row are neither captured nor reported", async () => {
  const page = await runPage("full");
  const exp = page.export;
  const m = exp.messages.find((x) => x.id === "msg-041");
  assert.equal(m.media.length, 1, "only the 180x180 photo is captured");
  assert.equal(m.media[0].width, 180);
  assert.equal(m.media[0].height, 180);
  assert.ok(!exp.media_not_captured.some((x) => x.message_id === "msg-041"));
});

test("8. name collision: two photos whose mediaName collides case-insensitively get -2", async () => {
  const page = await runPage("full");
  const exp = page.export;
  const m1 = exp.messages.find((x) => x.id === "MsgCollide");
  const m2 = exp.messages.find((x) => x.id === "msgcollide");
  assert.equal(m1.media.length, 1);
  assert.equal(m2.media.length, 1);
  const f1 = m1.media[0].file;
  const f2 = m2.media[0].file;
  assert.notEqual(f1.toLowerCase(), f2.toLowerCase());
  assert.match(f1, /^2026-11-15_MsgCollide_1\.jpg$/i);
  assert.match(f2, /^2026-11-15_msgcollide_1-2\.jpg$/i);
  assert.equal(validMediaName(f1), true);
  assert.equal(validMediaName(f2), true);
});

test("9. stalled: when the header never mounts, status contains STALLED and Save still works", async () => {
  const page = await runPage("stalled");
  assert.match(
    page.statusAfterSweep,
    /^STALLED, not at the start: 60 messages collected\. Press Save to keep them, or Start to try again\./,
  );
  assert.equal(page.export.count, 60);
  assert.equal(page.export.messages.length, 60);
  assert.equal(page.posted.type, "leket:messenger-export");
});

test("10. pin: when no rows mount within 10 virtual seconds, status shows PIN sentence and collector never clicks page elements", async () => {
  const page = await runPage("pin");
  assert.equal(page.elapsedMs, 10000);
  assert.equal(
    page.statusAfterSweep,
    "No messages are showing. If Messenger is asking for your PIN to restore chats, enter it there, then press Start again.",
  );
  // nothing collected: Save is off, so pressing it changes nothing, and Close closes at once
  assert.equal(page.controlsAfterSweep.save, true);
  assert.equal(page.statusAfterSave, page.statusAfterSweep);
  assert.equal(page.closedAtOnce, true);
  assert.deepEqual(page.nonPanelClicks, []);
  assert.equal(page.posted, false);
  assert.equal(page.downloaded, false);
});

test("11. group: three distinct senders set group_warning: true and show the warning in the status", async () => {
  const page = await runPage("group");
  assert.equal(page.export.group_warning, true);
  assert.equal(Object.keys(page.export.senders).length, 3);
  assert.ok(page.statusAfterSweep.includes("This looks like a group conversation; groups aren't checked yet."));
  assert.ok(page.statusAfterSave.includes("This looks like a group conversation; groups aren't checked yet."));
});

test("12. handoff: too-soon ack does not download and says wait; no-ack, nack, and no-bridge fall back to JSON download", async () => {
  const tooSoon = await runPage("handoff-too-soon");
  assert.equal(tooSoon.downloaded, false);
  assert.equal(tooSoon.statusAfterSave, "Saved less than 10 seconds ago: wait a moment and press Save again.");

  const noBridge = await runPage("handoff-no-bridge");
  assert.equal(noBridge.downloaded, true);
  assert.equal(noBridge.revokedUrlsCount, 1);
  assert.equal(noBridge.posted, null);
  assert.ok(noBridge.export.messages.every((m) => m.media.length === 0), "all message media lists emptied on fallback");
  const moved = noBridge.export.media_not_captured.filter(
    (x) => x.reason === "saved without the extension, so media files were not kept",
  );
  assert.equal(moved.length, 4, "all 4 captured photos in full scenario moved to media_not_captured");
  assert.deepEqual(
    moved.map((x) => x.message_id).sort(),
    ["MsgCollide", "msg-026", "msg-041", "msgcollide"],
  );

  for (const mode of ["handoff-no-ack", "handoff-nack"]) {
    const fb = await runPage(mode);
    assert.ok(fb.posted, `${mode}: tried to post to bridge first`);
    assert.equal(fb.downloaded, true, `${mode}: fell back to anchor download`);
    assert.equal(fb.revokedUrlsCount, 1, `${mode}: revoked fallback anchor object URL`);
    assert.match(fb.statusAfterSave, /^The extension didn't answer /);
    assert.ok(fb.export.messages.every((m) => m.media.length === 0));
  }
});

test("13. off-thread path (/t/abc): mounts open-a-conversation panel with Close only and no Start button", async () => {
  const page = await runPage("off-thread");
  assert.equal(page.panelMounted, true);
  assert.equal(
    page.status,
    "Open a one-to-one conversation on messenger.com or facebook.com/messages, then click Leket's button again.",
  );
  assert.deepEqual(page.buttons, ["Close"]);
});

test("14. title cleanup: Hebrew title with unread count and emoji title produce validSaveName files", async () => {
  const heb = await runPage("short", ["(3) שלום עולם | Messenger"]);
  assert.equal(heb.export.title, "שלום עולם");
  assert.equal(heb.file, "messenger-שלום_עולם-789012345.json");
  assert.equal(validSaveName(heb.file), heb.file);

  const emoji = await runPage("short", ["🎉🚀🌟 | Messenger"]);
  assert.equal(emoji.export.title, "🎉🚀🌟");
  assert.equal(emoji.file, "messenger-_-789012345.json");
  assert.equal(validSaveName(emoji.file), emoji.file);
});

test("14b. generic tab title: the tab title read again wins once it names the conversation; else a 1:1 takes the other person's name", async () => {
  // Facebook's own title at launch; the one person who is not you wrote in this thread
  const oneToOne = await runPage("short", ["(3) Messenger | Facebook"]);
  assert.equal(oneToOne.export.title, "Bo Example");
  assert.equal(oneToOne.file, "messenger-Bo_Example-789012345.json");
  assert.equal(oneToOne.heading, "Leket: Bo_Example");

  // a group has no single other person: the generic title is never kept as a title
  const group = await runPage("group", ["Messenger | Facebook"]);
  assert.equal(group.export.title, null);
  assert.equal(group.file, "messenger-messenger-789012345.json");

  // the tab title, read again on the same thread, names it later
  const late = await runPage("group", ["Messenger | Facebook", "Book Club | Messenger"]);
  assert.equal(late.export.title, "Book Club");
  assert.equal(late.file, "messenger-Book_Club-789012345.json");
  assert.equal(late.heading, "Leket: Book_Club");

  // with one other writer so far, a tab title that names the conversation still wins over that writer
  const oneWriter = await runPage("short", ["Messenger | Facebook", "Book Club | Messenger"]);
  assert.equal(oneWriter.export.title, "Book Club");
  assert.equal(oneWriter.file, "messenger-Book_Club-789012345.json");
});

test("15b. one: a one-row conversation's status says 1 message, not 1 messages (TASK-64)", async () => {
  const page = await runPage("one");
  assert.equal(page.statusAfterSweep, "Done: 1 message from the start of the conversation. Press Save.");
  assert.equal(page.export.count, 1);
});

test("15. short: 5 rows with no overflow and header mounted ends as Done with 5 messages", async () => {
  const page = await runPage("short");
  assert.equal(page.statusAfterSweep, "Done: 5 messages from the start of the conversation. Press Save.");
  assert.equal(page.export.count, 5);
  assert.equal(page.export.messages.length, 5);
});

test("16. remint: a video row whose blob: URL is new on each mount (same bytes) is captured only once", async () => {
  const page = await runPage("remint");
  const exp = page.export;
  const m = exp.messages.find((x) => x.id === "msg-033");
  assert.ok(page.fetchCalls.includes("blob:https://www.messenger.com/remint-1"));
  assert.ok(page.fetchCalls.includes("blob:https://www.messenger.com/remint-2"));
  assert.equal(m.media.length, 1);
  const videoFiles = page.posted.files.filter((f) => f.name.endsWith(".mp4"));
  assert.equal(videoFiles.length, 1);
});

test("17. termination: fractional scrollTop (0.4 px from top/bottom) and stuck scrollTop on either leg finish within virtual-time bound", async () => {
  const frac = await runPage("fractional");
  assert.ok(frac.elapsedMs < 35000, `fractional sweep finished in ${frac.elapsedMs}ms (< 35000ms)`);
  assert.match(frac.statusAfterSweep, /^Done: 60 messages from the start of the conversation\. Press Save\./);
  assert.equal(frac.export.count, 60);

  const stuckDown = await runPage("scroll-stuck-down");
  assert.ok(stuckDown.elapsedMs < 35000, `stuck-down sweep finished in ${stuckDown.elapsedMs}ms (< 35000ms)`);
  assert.match(stuckDown.statusAfterSweep, /^Done: 60 messages from the start of the conversation\. Press Save\./);

  const stuckUp = await runPage("scroll-stuck-up");
  assert.ok(stuckUp.elapsedMs < 35000, `stuck-up sweep finished in ${stuckUp.elapsedMs}ms (< 35000ms)`);
  assert.match(stuckUp.statusAfterSweep, /^STALLED, not at the start: /);
});

test("18. order: async-mounting scroller (rows mount after a setTimeout on scrollTop change) still harvests all 60 messages and the late photo", async () => {
  const page = await runPage("async-mount");
  assert.match(page.statusAfterSweep, /^Done: 60 messages from the start of the conversation\. Press Save\./);
  assert.equal(page.export.count, 60);
  const late = page.export.messages.find((m) => m.id === "msg-026");
  assert.equal(late.media.length, 1);
  assert.deepEqual(page.export.media_not_captured, []);
});

test("19. robustness: a throwing row fiber getter is skipped and counted in status; an unexpected sweep throw sets ERROR and Save still works", async () => {
  const rowThrow = await runPage("throw-row");
  assert.equal(
    rowThrow.statusAfterSweep,
    "Done: 59 messages from the start of the conversation. Press Save. (1 row could not be read)",
  );
  assert.equal(rowThrow.export.count, 59);
  assert.ok(!rowThrow.export.messages.some((m) => m.id === "msg-018"));

  const sweepThrow = await runPage("sweep-throw");
  assert.equal(
    sweepThrow.statusAfterSweep,
    "ERROR: scroller detached. Press Save to keep what was collected.",
  );
  assert.ok(sweepThrow.export.count > 0 && sweepThrow.export.count < 60);
  assert.equal(sweepThrow.posted.type, "leket:messenger-export");
});

test("20. no double bookkeeping: captured video remounted without src and captured photo remounted incomplete with new blob URL stay out of media_not_captured", async () => {
  const page = await runPage("remount-no-double");
  const exp = page.export;
  const vidMsg = exp.messages.find((m) => m.id === "msg-029");
  const photoMsg = exp.messages.find((m) => m.id === "msg-035");
  assert.equal(page.rowVisits["msg-029"], 2);
  assert.equal(page.rowVisits["msg-035"], 2);
  assert.equal(vidMsg.media.length, 1);
  assert.equal(vidMsg.media[0].kind, "video");
  assert.equal(photoMsg.media.length, 1);
  assert.equal(photoMsg.media[0].kind, "photo");
  assert.deepEqual(exp.media_not_captured, []);
});

test("21. memory: blob: reads slice only first/last 64 bytes, never call arrayBuffer() on the whole blob, and keep the Blob itself for posting", async () => {
  const page = await runPage("video");
  assert.equal(page.fullBlobArrayBufferCalls, 0);
  assert.deepEqual(page.blobSlices, [[0, 64], [32, null]]);
  const vidMsg = page.export.messages.find((m) => m.id === "msg-029");
  const postedVid = page.posted.files.find((f) => f.name === vidMsg.media[0].file);
  assert.ok(postedVid);
  assert.equal(postedVid.sameBlobInstance, true);
});

test("22. close: Save pressed mid-sweep then Close before ack posts nothing and downloads nothing; Close during ack wait skips fallback download", async () => {
  const mid = await runPage("save-close");
  assert.equal(mid.mountedAfterFirstClose, true, "a Save not yet done leaves the messages unsaved, so the first Close only asks");
  assert.equal(mid.panelMountedAfterClose, false);
  assert.equal(mid.posted, null);
  assert.equal(mid.downloaded, false);

  const duringAck = await runPage("save-close-ack");
  assert.equal(duringAck.downloaded, false);
});

test("23. controls and broken img: Stop+Save, Stop+Start, Start while sweeping, Save during sweep, second launch, and broken complete img", async () => {
  const stopSave = await runPage("control-stop-save");
  assert.equal(stopSave.statusAfterStop, "Stopped: press Save to keep what was collected, or Start to go on.");
  assert.ok(stopSave.export.count > 0 && stopSave.export.count < 60);
  assert.equal(stopSave.posted.type, "leket:messenger-export");

  const stopStart = await runPage("control-stop-start");
  assert.equal(stopStart.statusAfterStop, "Stopped: press Save to keep what was collected, or Start to go on.");
  assert.equal(stopStart.statusAfterSweep, "Done: 60 messages from the start of the conversation. Press Save.");
  assert.equal(stopStart.export.count, 60);

  const full = await runPage("full");
  const startWhileSweeping = await runPage("control-start-while-sweeping");
  assert.deepEqual(startWhileSweeping.scrollHistory, full.scrollHistory);
  assert.equal(startWhileSweeping.export.count, 60);

  const saveMidSweep = await runPage("control-save-mid-sweep");
  assert.equal(saveMidSweep.postCount, 1);
  assert.equal(saveMidSweep.scrollStepsAfterSave, 0);
  assert.ok(saveMidSweep.export.count > 0 && saveMidSweep.export.count < 60);

  const secondLaunch = await runPage("second-launch");
  assert.equal(secondLaunch.panelCount, 1);
  assert.equal(secondLaunch.export.count, 60);

  const broken = await runPage("broken-img");
  assert.deepEqual(broken.export.media_not_captured, [
    { message_id: "msg-030", kind: "photo", reason: "the photo never finished loading" },
  ]);
});

test("24. thread pin: a tab that moves to another conversation mid-sweep collects nothing more, says so, saves nothing; back on the path Save and Start work", async () => {
  const page = await runPage("move-thread");
  const MOVED = "This tab moved to another conversation. Go back to the conversation this panel was opened on, or close this panel.";
  assert.equal(page.statusAfterMove, MOVED);
  assert.equal(page.statusAfterSaveMoved, MOVED);
  assert.equal(page.postsAfterSaveMoved, page.postsBeforeSave, "Save on the wrong conversation posts nothing");
  assert.equal(page.downloadedWhileMoved, false, "and downloads nothing");

  // back on the launch path (written with a trailing slash): Save posts, and only the original thread
  assert.equal(page.postCount, 1);
  assert.ok(page.export.messages.length > 0 && page.export.messages.length < 60);
  assert.ok(!page.export.messages.some((m) => String(m.id).startsWith("foreign")), "no row of the other thread");
  assert.ok(!JSON.stringify(page.export).includes("foreign thread message"));
  assert.equal(page.export.thread_id, "789012345");
  assert.match(page.statusAfterReturnSave, /^Handed to the export tab/);

  // the title is the one the panel was opened with, not the other thread's
  assert.equal(page.export.title, "Ada Example");
  assert.equal(page.file, "messenger-Ada_Example-789012345.json");
  assert.equal(page.heading, "Leket: Ada_Example");

  // Start works again on the launch path
  assert.match(page.statusAfterRestart, /^Done: 60 messages from the start of the conversation\. Press Save\./);
});

test("25. late ack: after a pending ack the collector waits up to 120 s for the final one; with no pending ack it still falls back after 10 s", async () => {
  const late = await runPage("handoff-pending-late");
  assert.equal(late.downloaded, false, "the final ok came 30 virtual s after the post: handed over, no JSON-only download");
  assert.match(late.statusAfterSave, /^Handed to the export tab /);
  assert.ok(late.saveElapsedMs >= 30000 && late.saveElapsedMs < 120000, `waited ${late.saveElapsedMs} ms`);

  const never = await runPage("handoff-pending-never");
  assert.equal(never.downloaded, true, "pending and no final answer: fall back");
  assert.match(never.statusAfterSave, /^The extension didn't answer /);
  assert.ok(never.saveElapsedMs >= 120000 && never.saveElapsedMs < 130000, `gave up after ${never.saveElapsedMs} ms`);

  const none = await runPage("handoff-no-ack");
  assert.ok(none.saveElapsedMs >= 10000 && none.saveElapsedMs < 20000, `no pending ack: gave up after ${none.saveElapsedMs} ms`);
});

test("26. refused handoff reason: not-a-thread says the tab left the conversation's page and downloads nothing", async () => {
  const page = await runPage("handoff-not-a-thread");
  assert.equal(page.downloaded, false);
  assert.equal(
    page.statusAfterSave,
    "This tab is no longer on the conversation's page. Go back to the conversation and press Save again.",
  );
});

test("27. settled rows and not-captured reasons: https-only media rows are read once, and the reason names a source for photos and videos alike", async () => {
  const page = await runPage("settled");
  const mine = page.export.media_not_captured.filter((x) => x.message_id === "msg-045" || x.message_id === "msg-046");
  assert.deepEqual(mine, [
    { message_id: "msg-045", kind: "photo", reason: "not a data:, blob: or Facebook CDN source (https)" },
    { message_id: "msg-046", kind: "video", reason: "not a data:, blob: or Facebook CDN source (https)" },
  ]);
  assert.ok(page.rowVisits["msg-045"] >= 2, "the row was mounted more than once");
  assert.equal(page.fiberReads["msg-045"], 1, "a row of only an avatar and an https preview is read once, then settled");
  assert.equal(page.fiberReads["msg-046"], 1, "an https video row is read once, then settled");
  assert.ok(page.fiberReads["msg-001"] >= 1);
});

test("28. large media: past 1 GiB the counts line and Save's status say to keep both tabs open, and nothing is dropped", async () => {
  const page = await runPage("large");
  const NOTE = " — large save: keep this tab and the export tab open until it finishes";
  assert.ok(page.countsAfterSweep.endsWith(NOTE), page.countsAfterSweep);
  assert.match(page.statusAfterSave, /^Handed to the export tab .*, 4 photos, 1 video\. This is a large save \(1\.2 GB\): keep this tab and the export tab open until the export tab finishes\.$/);
  const m = page.export.messages.find((x) => x.id === "msg-029");
  assert.equal(m.media.length, 1);
  assert.equal(m.media[0].bytes, Math.round(1.2 * 1024 * 1024 * 1024));
  assert.equal(page.posted.files.length, 5, "4 photos and the huge video are all posted");

  const small = await runPage("full");
  assert.ok(!small.countsAfterSweep.includes("large save"));
  assert.ok(!small.statusAfterSave.includes("large save"));
});

const MOVED_TEXT = "This tab moved to another conversation. Go back to the conversation this panel was opened on, or close this panel.";
const noForeign = (exp) => !exp || !JSON.stringify(exp).includes("foreign");

test("29. thread pin across a read: a path change during a fetch records nothing (neither the bytes nor a failure), writes no Done/Going status and scrolls no more", async () => {
  for (const scenario of ["move-fetch", "move-fetch-throw"]) {
    const page = await runPage(scenario);
    assert.equal(page.statusWhileMoved, MOVED_TEXT, scenario);
    assert.equal(page.scrollsAfterMove, 0, `${scenario}: no scroll on the other conversation`);
    assert.equal(page.postsWhileMoved, 0, scenario);
    assert.ok(noForeign(page.export), scenario);
    const m = page.export.messages.find((x) => x.id === "msg-029");
    assert.deepEqual(m.media, [], `${scenario}: the read that finished after the move is not kept`);
    assert.ok(!page.export.media_not_captured.some((x) => x.message_id === "msg-029"), `${scenario}: no fetch failed entry`);
  }
  for (const scenario of ["move-fetch-photo", "move-fetch-photo-throw"]) {
    const page = await runPage(scenario);
    assert.equal(page.statusWhileMoved, MOVED_TEXT, scenario);
    assert.equal(page.scrollsAfterMove, 0, scenario);
    assert.ok(noForeign(page.export), scenario);
    assert.deepEqual(page.export.messages.find((x) => x.id === "msg-035").media, [], scenario);
    assert.ok(!page.export.media_not_captured.some((x) => x.message_id === "msg-035"), `${scenario}: no fetch failed entry`);
  }
});

test("30. thread pin during the wait for rows: foreign rows that mount while waiting are not scrolled, read or saved", async () => {
  const page = await runPage("move-wait");
  assert.equal(page.statusWhileMoved, MOVED_TEXT);
  assert.equal(page.scrollsAfterMove, 0);
  assert.equal(page.postsWhileMoved, 0);
  assert.equal(page.saveOffOnReturn, true, "nothing from the other conversation was kept, so Save is off");
  assert.equal(page.postCount, 0);
});

test("31. thread pin while Save waits: a handoff that times out on a moved tab does not download or report; a path change while Save waits for the sweep posts nothing", async () => {
  const noAck = await runPage("move-save-noack");
  assert.equal(noAck.statusWhileMoved, MOVED_TEXT);
  assert.equal(noAck.downloadedWhileMoved, false, "no fallback download after the move");
  assert.equal(noAck.postCount, 1, "only the post made before the move");
  assert.ok(noForeign(noAck.export));

  const mid = await runPage("move-save-midsweep");
  assert.equal(mid.statusWhileMoved, MOVED_TEXT);
  assert.equal(mid.postCount, 0, "Save saw the move after the sweep stopped, and posted nothing");
  assert.equal(mid.downloadedWhileMoved, false);
});

test("32. thread pin: Start pressed on the other conversation does nothing, and Save after returning holds only the original thread", async () => {
  const page = await runPage("move-start");
  assert.equal(page.scrollsAfterStart, 0);
  assert.equal(page.statusWhileMoved, MOVED_TEXT);
  assert.equal(page.postsWhileMoved, 0);
  assert.ok(noForeign(page.export));
  assert.match(page.statusAfterReturnSave, /^Handed to the export tab /);
});

test("33. completeness: a row is re-read while a qualifying img is loading or a read failed in passing, and settles once nothing it holds can change", async () => {
  const page = await runPage("settled");
  const msgOf = (id) => page.export.messages.find((x) => x.id === id);
  // an https preview plus a tiny still-loading emoji: settled after one read
  assert.equal(page.fiberReads["msg-047"], 1, "tiny incomplete emoji does not keep the row open");
  assert.deepEqual(
    page.export.media_not_captured.filter((x) => x.message_id === "msg-047"),
    [{ message_id: "msg-047", kind: "photo", reason: "not a data:, blob: or Facebook CDN source (https)" }],
  );
  // a read that failed once is tried again and kept
  assert.ok(page.fiberReads["msg-048"] >= 2, `flaky video read ${page.fiberReads["msg-048"]} times`);
  assert.equal(msgOf("msg-048").media.length, 1);
  assert.ok(!page.export.media_not_captured.some((x) => x.message_id === "msg-048"));
  // one captured photo, a second qualifying img that was still loading: read again, both kept
  assert.ok(page.fiberReads["msg-049"] >= 2, `late second photo row read ${page.fiberReads["msg-049"]} times`);
  assert.equal(msgOf("msg-049").media.length, 2);
  assert.ok(!page.export.media_not_captured.some((x) => x.message_id === "msg-049"));
});

test("34. thread pin: Stop pressed, then the tab moves before the stopped sweep reports: the status is the moved one, not Stopped", async () => {
  const page = await runPage("move-stop");
  assert.equal(page.statusWhileMoved, MOVED_TEXT);
  assert.equal(page.scrollsAfterMove, 0);
  assert.equal(page.postsWhileMoved, 0);
});

test("35. thread pin while waiting for rows: a move to a page with no rows is noticed within one step, not at the end of the 10 s wait", async () => {
  const page = await runPage("move-wait-empty");
  assert.equal(page.statusWhileMoved, MOVED_TEXT);
  assert.ok(page.movedLatencyMs <= 900, `moved status ${page.movedLatencyMs} ms after the move`);
  assert.equal(page.scrollsAfterMove, 0);
  assert.equal(page.postsWhileMoved, 0);
});

test("36. e2ee ciphertext: texts and quotes come from the row's text component, never the store's ciphertext; what stays encrypted is listed and retried", async () => {
  const page = await runPage("e2ee-cipher");
  const exp = page.export;
  const CIPHER = /^(\d+##\d+)AQ[A-Za-z0-9+/]+={0,2}\1$/;
  const msgOf = (id) => exp.messages.find((m) => m.id === id);
  assert.equal(exp.count, 60);
  for (const m of exp.messages) {
    assert.ok(!CIPHER.test(m.text ?? ""), `no ciphertext text on ${m.id}`);
    assert.ok(!CIPHER.test((m.reply_to && m.reply_to.text) ?? ""), `no ciphertext quote on ${m.id}`);
  }
  // the text component's plain text, past the same-id quote and the foreign-id decoy
  assert.equal(msgOf("msg-002").text, "synthetic message 2");
  assert.ok(!exp.messages.some((m) => m.text === "decoy foreign text"));
  // a ciphertext without `=` padding is recognised too
  assert.equal(msgOf("msg-006").text, "synthetic message 6");
  // text component missing on the first mount: the row is read again and filled
  assert.equal(page.rowVisits["msg-023"], 2);
  assert.equal(msgOf("msg-023").text, "synthetic message 23");
  // quotes: the plain replySnippet beats an encrypted replyMessageText; an encrypted-only
  // quote takes its collected source's words, and stays null when the source never came
  assert.deepEqual(msgOf("msg-011").reply_to, { text: "earlier synthetic line" });
  assert.deepEqual(msgOf("msg-013").reply_to, { text: "synthetic message 11" });
  assert.deepEqual(msgOf("msg-015").reply_to, { text: null });
  // no text component: null text, listed, and counted in both statuses
  assert.equal(msgOf("msg-008").text, null);
  // a row with no text component backs off from its first miss (6 walks over this mount
  // without the backoff, 3 when the first-sight miss went unrecorded), and a read row is
  // walked once
  assert.equal(page.rowVisits["msg-008"], 1);
  assert.equal(page.textWalks["msg-008"], 2);
  assert.equal(page.textWalks["msg-002"], 1);
  // a text component still loading is walked again on the very next harvest, so text that
  // renders later on the same mount is read
  // (with the backoff applied to it, that harvest is skipped and msg-009 saves as null)
  assert.equal(page.rowVisits["msg-009"], 1);
  assert.equal(msgOf("msg-009").text, "synthetic message 9");
  assert.equal(page.textWalks["msg-009"], 2);
  // neither the loading (empty) text component nor a same-id component without ranges is
  // taken for the text
  assert.ok(!exp.messages.some((m) => m.text === "decoy no-ranges text" || m.text === ""));
  // an emoji-only text and an admin notice are read through the text component inside
  // their same-id host (TASK-49), not the same-id header's descendant; each in one walk
  // (without the host match both save as null, are listed, and back off)
  assert.equal(msgOf("msg-017").text, String.fromCharCode(0x2764, 0xfe0f));
  assert.equal(msgOf("msg-019").text, "synthetic admin notice");
  assert.equal(page.textWalks["msg-017"], 1);
  assert.equal(page.textWalks["msg-019"], 1);
  // once its text is read, a confirmed admin notice (no time or name will ever come) is
  // complete: not read again on later visits
  assert.equal(page.fiberReads["msg-019"], 1);
  // a host with two bodies is no reading (no guess by walk order); a direct text component
  // beats a host body met earlier; a quoted preview of another message inside a host is
  // never its body
  assert.equal(msgOf("msg-027").text, null);
  assert.equal(msgOf("msg-029").text, "synthetic message 29");
  // a readable host beside an ambiguous or a still-loading host is no reading either
  assert.equal(msgOf("msg-037").text, null);
  assert.equal(msgOf("msg-039").text, null);
  // a host drawn as two same-props fibers still has one body, read; a host walk cut short
  // and a row walk cut short before a direct text component are no reading
  assert.equal(msgOf("msg-051").text, "synthetic nested emoji");
  assert.equal(msgOf("msg-053").text, null);
  assert.equal(msgOf("msg-055").text, null);
  const decoys = ["decoy header text", "decoy quoted text", "decoy first body", "decoy second body", "decoy host body",
    "decoy beside ambiguous", "decoy beside pending", "decoy other body a", "decoy other body b",
    "decoy deep body", "decoy host before cut"];
  assert.ok(!exp.messages.some((m) => decoys.includes(m.text)));
  // still unread after a second mount that lacked the stored text: a missing prop is not a reading
  assert.equal(page.rowVisits["msg-025"], 2);
  assert.equal(msgOf("msg-025").text, null);
  assert.deepEqual(
    exp.text_not_read.map((x) => [x.message_id, x.part]),
    [["msg-008", "text"], ["msg-015", "reply"], ["msg-025", "text"], ["msg-027", "text"], ["msg-037", "text"], ["msg-039", "text"],
      ["msg-053", "text"], ["msg-055", "text"]],
  );
  // 7 texts and msg-015's quote, counted apart (TASK-50), in the sweep's count and the save's
  assert.match(page.statusAfterSweep, / 7 texts and 1 quoted message were still encrypted and saved as "could not be read"\.$/);
  assert.match(page.statusAfterSave, / 7 texts and 1 quoted message were still encrypted/);
});

test("36d. a walk backoff whose held fiber was collected walks the row again instead of skipping it", async () => {
  const page = await runPage("e2ee-cipher-weakref-cleared");
  // msg-008 has no text component: 2 walks over its mount with the backoff (test 36), one
  // per visit when the mount can't be shown to be the same (the count of visits is the
  // fixture's, so only the intent is pinned: more walks than the backoff allows, none skipped)
  const walks = page.textWalks["msg-008"];
  assert.ok(walks > 2, `walked ${walks} times`);
  assert.equal(walks, page.fiberReads["msg-008"], "one walk per visit");
  assert.equal(page.export.messages.find((m) => m.id === "msg-002").text, "synthetic message 2");
});

test("36b. the fallback download's status counts the texts that stayed encrypted", async () => {
  const page = await runPage("e2ee-cipher-noack");
  assert.equal(page.downloaded, true);
  assert.match(page.statusAfterSave, /^The extension didn't answer .* 7 texts and 1 quoted message were still encrypted and saved as "could not be read"\.$/);
});

test("36c. an admin notice with a sender id of its own does not make a 1:1 a group, by either of its marks (TASK-60)", async () => {
  const GROUP = "This looks like a group conversation; groups aren't checked yet.";
  // both marks, as seen live: no time and no name, and the { cta, message } layout
  for (const scenario of ["e2ee-cipher", "e2ee-cipher-admin-timed", "e2ee-cipher-admin-hostless", "e2ee-cipher-admin-noid"]) {
    const page = await runPage(scenario);
    const notice = page.export.messages.find((m) => m.id === "msg-019");
    // the row still carries the sender id that used to count as a third person; in
    // -admin-noid the id field never loads, so the notice reads sender_id null (L004c)
    assert.equal(notice.sender_id, scenario === "e2ee-cipher-admin-noid" ? null : "1", scenario);
    assert.equal(notice.admin, scenario !== "e2ee-cipher-admin-hostless", scenario);
    assert.equal(notice.time === null, scenario !== "e2ee-cipher-admin-timed", scenario);
    // TASK-78: a row with no time keeps the names of its store fields (once each), never a value
    if (notice.time === null) {
      assert.ok(notice.raw_fields.includes("messageId") && !notice.raw_fields.includes("timestampMs"), scenario);
      assert.equal(new Set(notice.raw_fields).size, notice.raw_fields.length, scenario);
      assert.ok(notice.raw_fields.every((f) => /^[A-Za-z]\w*$/.test(f)), scenario);
      if (scenario === "e2ee-cipher-admin-noid") {
        // the first read predates the DOM layout's admin flag, so TASK-78's read history
        // keeps raw_fields — and senderId is absent from them: the store never had the id
        assert.ok(!notice.raw_fields.includes("senderId"), scenario);
      }
    }
    assert.equal(page.export.messages.find((m) => m.id === "msg-002").raw_fields, undefined, scenario);
    assert.equal(page.export.group_warning, false, scenario);
    assert.ok(!page.statusAfterSweep.includes(GROUP), scenario);
    // the shape alone (no layout seen) may be a person's row still loading: read again
    if (scenario === "e2ee-cipher-admin-hostless") assert.ok(page.fiberReads["msg-019"] >= 2, scenario);
    // the { cta, message } layout completes the row on its first read — the null id of
    // -admin-noid doesn't hold it back (L004c)
    if (scenario === "e2ee-cipher" || scenario === "e2ee-cipher-admin-noid") {
      assert.equal(page.fiberReads["msg-019"], 1, scenario);
    }
  }
  // nor is the notice taken for the other person when a generic tab title is named from them
  const named = await runPage("e2ee-cipher", ["Messenger | Facebook"]);
  assert.equal(named.export.title, "Bo Example");
  // and a real third person in the same encrypted thread, beside the notice, still warns
  const group = await runPage("e2ee-cipher-group");
  assert.equal(group.export.messages.find((m) => m.id === "msg-019").sender_id, "1");
  assert.equal(group.export.group_warning, true);
  assert.ok(group.statusAfterSweep.includes(GROUP));
});

test("37. plain threads carry an empty text_not_read and no encrypted note", async () => {
  const page = await runPage("full");
  assert.deepEqual(page.export.text_not_read, []);
  assert.doesNotMatch(page.statusAfterSweep, /encrypted/);
});

test("38. Facebook CDN media (TASK-61): https photos and videos on *.fbcdn.net are read from the page and saved once; look-alike hosts and http are never fetched; an expired link is a failed fetch, tried again", async () => {
  const page = await runPage("cdn");
  const msgOf = (id) => page.export.messages.find((x) => x.id === id);
  const photo = msgOf("msg-045").media;
  assert.equal(photo.length, 1, "a signed query that changes on remount does not save the photo twice");
  assert.equal(photo[0].kind, "photo");
  assert.equal(photo[0].mime, "image/jpeg");
  assert.deepEqual([photo[0].width, photo[0].height], [960, 720], "the natural size, not the size drawn");
  assert.ok(page.posted.files.some((f) => f.name === photo[0].file));
  const video = msgOf("msg-046").media;
  assert.equal(video.length, 1);
  assert.equal(video[0].kind, "video");
  assert.equal(video[0].mime, "video/mp4");
  assert.ok(page.posted.files.some((f) => f.name === video[0].file));
  assert.ok(page.rowVisits["msg-045"] >= 2, "the photo row was mounted more than once");
  // once its only photo is saved the row settles, so a remount's new signed link is never read
  assert.equal(page.fetchCalls.filter((u) => u.includes("photo_1.jpg")).length, 1);

  const fetched = page.fetchCalls.filter((u) => u.startsWith("http"));
  assert.ok(page.cdnFetchOpts.length > 0);
  assert.ok(page.cdnFetchOpts.every((o) => o && o.credentials === "omit"), "CDN reads send no cookies");
  for (const host of ["fbcdn.net.example.org", "notfbcdn.net", "http://"]) {
    assert.ok(!fetched.some((u) => u.includes(host)), `${host} must never be fetched`);
  }
  const why = (id) => page.export.media_not_captured.filter((x) => x.message_id === id).map((x) => x.reason);
  assert.deepEqual(why("msg-047"), [
    "not a data:, blob: or Facebook CDN source (https)",
    "not a data:, blob: or Facebook CDN source (https)",
    "not a data:, blob: or Facebook CDN source (http)",
  ]);
  assert.equal(page.fiberReads["msg-047"], 1, "never-fetchable sources settle the row after one read");
  assert.deepEqual(why("msg-048"), ["fetch failed: HTTP 403", "fetch failed: HTTP 429", "fetch failed: HTTP 408"]);
  assert.ok(page.fiberReads["msg-048"] >= 2, "a row whose link expired is visited again (a remount may bring a fresh link)");
  assert.equal(page.fetchCalls.filter((u) => u.includes("photo_gone.jpg")).length, 1, "the refused link itself is not fetched again");
  // a busy answer is not a refusal: the same link is read again on a later visit
  for (const name of ["photo_busy.jpg", "photo_slow_gate.jpg"]) {
    assert.ok(page.fetchCalls.filter((u) => u.includes(name)).length >= 2, `${name} is read again`);
  }
  assert.deepEqual(why("msg-049"), [
    "fetch failed: not a photo or video (text/html)",
    "fetch failed: redirected off Facebook's CDN",
    "fetch failed: HTTP 206",
  ]);
  assert.equal(msgOf("msg-049").media.length, 0, "none of them is saved as a photo");
  assert.deepEqual(why("msg-045"), []);
  assert.deepEqual(why("msg-046"), []);
});

test("38d. full-size photos (TASK-62): a CDN photo is saved from its attachment's full-size address at the size its bytes decode to; a full copy that stalls, is missing, belongs to another path, has expired, decodes smaller or does not decode leaves the preview, with why", async () => {
  const page = await runPage("cdn-full");
  const photo = (id) => {
    const media = page.export.messages.find((x) => x.id === id).media;
    assert.equal(media.length, 1, `${id} keeps one photo`);
    assert.ok(page.posted.files.some((f) => f.name === media[0].file), `${id}'s photo is in the zip`);
    return media[0];
  };
  const big = photo("msg-045");
  assert.equal(big.full_size, true);
  assert.equal(big.full_size_missing, null);
  assert.deepEqual([big.width, big.height], [2048, 1536], "the size of the bytes kept, not the row preview's");
  assert.ok(page.fetchCalls.includes("https://scontent.xx.fbcdn.net/v/t1/big.jpg?oh=full"));
  assert.ok(!page.fetchCalls.some((u) => u.includes("big.jpg?stp=")), "the preview is not read when the full copy is");

  const slow = photo("msg-046");
  assert.equal(slow.full_size, false);
  assert.equal(slow.full_size_missing, "the full-size copy failed: timed out");
  assert.deepEqual([slow.width, slow.height], [480, 360]);
  assert.equal(page.fetchCalls.filter((u) => u.includes("slow.jpg?oh=full")).length, 1, "the stalled full copy is waited on once");

  for (const id of ["msg-047", "msg-048"]) {
    const p = photo(id);
    assert.equal(p.full_size, false);
    assert.equal(p.full_size_missing, "the page named no full-size copy");
  }
  assert.ok(!page.fetchCalls.some((u) => u.includes("theirs.jpg")), "a neighbour's full-size address is never read");

  const small = photo("msg-049");
  assert.equal(small.full_size, false);
  assert.equal(small.full_size_missing, "the full-size copy was smaller (2048x300)", "shorter than the preview, though more pixels in all");
  assert.deepEqual([small.width, small.height], [480, 360]);

  const odd = photo("msg-050");
  assert.equal(odd.full_size, false);
  assert.equal(odd.full_size_missing, "the full-size copy did not decode");
  assert.deepEqual([odd.width, odd.height], [480, 360]);
  assert.ok(page.fetchCalls.includes("https://scontent.xx.fbcdn.net/v/t1/odd.jpg?stp=dst-jpg_s480x480&oh=prev"), "the preview is read instead");

  const same = photo("msg-051");
  assert.equal(same.full_size, true, "an attachment naming the row's own address is the full copy already");
  assert.equal(same.full_size_missing, null);
  assert.deepEqual([same.width, same.height], [480, 360]);
  assert.equal(page.fetchCalls.filter((u) => u.includes("same.jpg")).length, 1, "read once, not twice");

  const late = photo("msg-052");
  assert.equal(late.full_size, false);
  assert.equal(late.full_size_missing, "the full-size copy's link had expired");
  assert.deepEqual([late.width, late.height], [480, 360], "the preview is saved instead");
  assert.ok(!page.fetchCalls.some((u) => u.includes("late.jpg?oe=")), "an expired full-size link is never fetched");

  const nested = photo("msg-053");
  assert.equal(nested.full_size, true, "a nearer attachment on another path is passed over, not taken as the answer");
  assert.deepEqual([nested.width, nested.height], [1600, 1200]);

  const fresh = photo("msg-054");
  assert.equal(fresh.full_size, true, "an expired same-path attachment is passed over for a fresh one further up");
  assert.deepEqual([fresh.width, fresh.height], [1600, 1200]);
  assert.ok(!page.fetchCalls.some((u) => u.includes("fresh.jpg?oe=")), "the expired one is never fetched");
  assert.ok(!page.fetchCalls.some((u) => u.includes("fresh.jpg?stp=")), "nor is the preview");

  // TASK-67: a link that expired a minute ago by this computer's clock may be a fast clock
  const skew = photo("msg-055");
  assert.equal(skew.full_size, true, "a link just past its expiry is still read");
  assert.deepEqual([skew.width, skew.height], [1600, 1200]);

  const stale = photo("msg-056");
  assert.equal(stale.full_size, false);
  assert.equal(stale.full_size_missing, "the full-size copy's link had expired", "a neighbour's attachment met after an expired one is not the answer");
  assert.deepEqual([stale.width, stale.height], [480, 360]);

  const hang = photo("msg-058");
  assert.equal(hang.full_size, false);
  assert.equal(hang.full_size_missing, "the full-size copy did not decode in time");
  assert.deepEqual([hang.width, hang.height], [480, 360]);
  assert.equal(hang.full_size_stalled, true, "a stuck decode's photo is marked: a later save may get it");
  assert.match(page.statusAfterSweep, /^Done:/, "a stuck decode does not hold the sweep");
  // the bitmap that arrived after the deadline was closed
  assert.equal(page.lateBitmaps, 1);
  assert.equal(page.lateBitmapCloses, 1);

  // while the stuck decode still runs, later full-size copies are neither read nor decoded
  const after = photo("msg-059");
  assert.equal(after.full_size, false);
  assert.equal(after.full_size_missing, "the full-size copy was skipped while an earlier one was still decoding");
  assert.equal(after.full_size_stalled, true);
  assert.deepEqual([after.width, after.height], [480, 360]);
  assert.ok(!page.fetchCalls.includes("https://scontent.xx.fbcdn.net/v/t1/after.jpg?oh=full"), "the skipped copy is never fetched");

  // TASK-69: once the stuck decode's bitmap arrives, later photos get full size again
  const again = photo("msg-060");
  assert.equal(again.full_size, true, "the decoder is free again");
  assert.equal(again.full_size_stalled, false);
  assert.deepEqual([again.width, again.height], [1600, 1200]);

  // #275 lows: expiry is sampled before the read. Its link was 30 s from expiry when its
  // minute-long read began, so the CDN's refusal is reported as the refusal it is
  const drift = photo("msg-037");
  assert.equal(drift.full_size_missing, "the full-size copy failed: HTTP 403");
  // a 429 inside the skew margin is a retryable answer, not the expiry
  const busy = photo("msg-038");
  assert.equal(busy.full_size_missing, "the full-size copy failed: HTTP 429");
  assert.ok(page.fetchCalls.some((u) => u.includes("busy.jpg?oe=")), "it was read, being inside the margin");
  for (const p of [drift, busy]) assert.equal(p.full_size_stalled, false, "no stall involved");

  // a link inside the skew margin that the CDN refuses had expired: said so, not "HTTP 403"
  const gone = photo("msg-057");
  assert.equal(gone.full_size, false);
  assert.equal(gone.full_size_missing, "the full-size copy's link had expired");
  assert.deepEqual([gone.width, gone.height], [480, 360]);
  assert.ok(page.fetchCalls.some((u) => u.includes("gone.jpg?oe=")), "it was read, being inside the margin");

  assert.ok(!page.fetchCalls.some((u) => u.includes("theirs.jpg")), "a neighbour's full-size address is never read");
  assert.deepEqual(page.export.media_not_captured, []);
  // the scenario's other rows add data: photos, which have no size variants and are not counted
  assert.match(page.countsAfterSweep, /photos \d+ \(12 at preview size, 2 after a slow decode: Close and save again to retry them\)/);
  // TASK-70: the retry hint waits for the sweep to end; Closing mid-sweep loses what was read
  // (12 is the final count, so the 2 stalled photos are already counted mid-sweep, without the hint)
  // this positive sample proves the sweep was read mid-run, so the no-hint check below can't pass empty
  assert.ok(page.countsDuringSweep.some((c) => /\(12 at preview size\),/.test(c)), page.countsDuringSweep.join("\n"));
  assert.deepEqual(page.countsDuringSweep.filter((c) => c.includes("slow decode")), [], "no retry hint mid-sweep");
  const dataPhotos = page.export.messages.flatMap((m) => m.media).filter((m) => m.kind === "photo" && m.full_size === null);
  assert.ok(dataPhotos.length > 0 && dataPhotos.every((m) => m.full_size_missing === null), "a data: photo has no full-size verdict");
});

test("38d2. a stuck decode that fails after its deadline frees the decoder as a late bitmap does (TASK-69)", async () => {
  const page = await runPage("cdn-full-reject");
  const photo = (id) => page.export.messages.find((x) => x.id === id).media[0];
  assert.match(page.statusAfterSweep, /^Done:/);
  const hang = photo("msg-058");
  assert.equal(hang.full_size_missing, "the full-size copy did not decode in time");
  assert.equal(hang.full_size_stalled, true);
  assert.equal(photo("msg-059").full_size_stalled, true, "skipped while the decode was stuck");
  const again = photo("msg-060");
  assert.equal(again.full_size, true, "the failure freed the decoder");
  assert.equal(again.full_size_stalled, false);
  assert.equal(page.lateBitmaps, 0, "no bitmap arrived");
});

test("38d3. Start again in the same panel hides the retry hint at once; it returns when that sweep ends (TASK-70)", async () => {
  const page = await runPage("cdn-full-restart");
  assert.match(page.countsAfterSweep, /2 after a slow decode: Close and save again to retry them\)/);
  assert.match(page.countsAtRestart, /\(12 at preview size\)/, "the stalled photos are still counted, without the hint");
  assert.match(page.countsAfterRestart, /\(12 at preview size, 2 after a slow decode: Close and save again to retry them\)/);
});

test("38b. a CDN read that never finishes gives up at its deadline, is not waited on again, and the sweep still finishes", async () => {
  const page = await runPage("cdn-stall");
  assert.match(page.statusAfterSweep, /^Done:/);
  assert.ok(page.rowVisits["msg-049"] >= 2, "the row was visited again");
  assert.equal(page.fetchCalls.filter((u) => u.includes("stalled.jpg")).length, 1, "one wait, not one per visit");
  assert.equal(page.cdnAborts, 1, "the timed-out request itself is aborted, freeing its connection");
  assert.ok(page.export.media_not_captured.some((x) => x.message_id === "msg-049" && x.reason === "fetch failed: timed out"));
  assert.equal(page.export.messages.find((x) => x.id === "msg-049").media.length, 0);
});

test("38c. a CDN answer's bytes decide its type: photo bytes labelled text/html or octet-stream are saved as the photo they are, an error page or JSON answer labelled image/jpeg is not, and a real avif photo keeps its label (its ftyp box would sniff as mp4)", async () => {
  const page = await runPage("cdn-mime");
  const media = page.export.messages.find((x) => x.id === "msg-049").media;
  assert.deepEqual(media.map((m) => m.mime), ["image/jpeg", "image/jpeg", "image/avif"]);
  for (const m of media) {
    const posted = page.posted.files.find((f) => f.name === m.file);
    assert.ok(posted, `${m.file} is in the zip`);
    assert.equal(posted.type, m.mime, "the saved file carries the type its name says");
  }
  const why = page.export.media_not_captured.filter((x) => x.message_id === "msg-049").map((x) => x.reason);
  assert.deepEqual(why, [
    "fetch failed: not a photo or video (image/jpeg)",
    "fetch failed: not a photo or video (image/jpeg)",
    "fetch failed: not a photo or video (image/jpeg)",
    "fetch failed: not a photo or video (image/jpeg)",
    "fetch failed: not a photo or video (image/jpeg)",
  ], "HTML, BOM-prefixed JSON, plain-text error, all-whitespace and BOM+whitespace, all labelled image/jpeg");
});

test("39. panel controls (TASK-59): Start is off during a run and Stop when idle, Save is off until a message is collected; Close with unsaved messages asks in place, and closes at once once they are saved", async () => {
  const page = await runPage("close-confirm");
  const off = (c) => ({ start: c.start, stop: c.stop, save: c.save });
  assert.deepEqual(off(page.controlsAtLaunch), { start: false, stop: true, save: true }, "idle, nothing collected");
  assert.deepEqual(page.controlsAtLaunch.cursors, ["pointer", "not-allowed", "not-allowed"], "an off button shows the not-allowed cursor");
  assert.deepEqual(off(page.controlsAfterStart), { start: true, stop: false, save: true }, "running, nothing collected yet");
  assert.deepEqual(off(page.controlsMidSweep), { start: true, stop: false, save: false }, "running, messages collected");
  assert.deepEqual(off(page.controlsStopped), { start: false, stop: true, save: false }, "stopped, messages kept");
  assert.equal(page.controlsStopped.close, "Close");

  // unsaved messages: the first Close asks in place, in words as well as colour, and discards nothing
  const n = Number(page.collected.match(/^(\d+) messages/)[1]);
  assert.ok(n > 0);
  assert.equal(page.asking.close, `Close and discard ${n} messages?`);
  assert.equal(page.asking.background, "#f28b82");
  // a screen reader hears the ask from a status region, silent until Close asks
  assert.equal(page.asking.spokenBefore, "");
  // the region carries no count, which would go stale as the count grows (the button has it)
  assert.equal(page.asking.spoken, "Close and discard the unsaved messages? Press Close again to discard.");
  // a run started again while Close asks grows the button's count, but the ask isn't spoken again
  const grownN = Number(page.grown.collected.match(/^(\d+) messages/)[1]);
  assert.ok(grownN > n, page.grown.collected);
  assert.equal(page.grown.close, `Close and discard ${grownN} messages?`);
  assert.equal(page.grown.spoken, page.asking.spoken, "the status region re-announced the ask on a count change");
  // role=status implies aria-live and aria-atomic; both are set explicitly so the region
  // keeps its semantics against implicit-role variance (the Discord collector has the same)
  assert.deepEqual(page.closeAskAttrs, { role: "status", "aria-live": "polite", "aria-atomic": "true" });
  // the keyboard focus ring is a :focus-visible rule scoped to the panel (inline styles can't carry one)
  assert.match(page.panelStyle, /#leket-messenger-panel button:focus-visible\{outline:2px solid #b6beff/);
  assert.equal(page.asking.mounted, true, "Close with unsaved messages must ask before discarding them");
  assert.equal(page.mountedAfterSecondClose, false, "the second press discards");
  assert.equal(page.posted, false);
  assert.equal(page.downloaded, false);

  // a successful Save (handed over, or downloaded) leaves nothing unsaved: one Close closes
  for (const s of ["full", "handoff-no-bridge"]) {
    const saved = await runPage(s);
    assert.equal(saved.closeAfterSave, "Close", s);
    assert.equal(saved.closedAtOnceAfterSave, true, s);
  }
  // a Save the bridge refused saved nothing: Close still asks
  const refused = await runPage("handoff-too-soon");
  assert.equal(refused.closedAtOnceAfterSave, false);
});

test("40. hidden tab pauses Messenger sweep without stalling or timing out rows wait, and resumes when visible (TASK-73)", async () => {
  const PAUSED = "Paused while this tab is in the background: switch back to continue.";

  const mid = await runPage("hidden-mid-sweep");
  assert.match(mid.statusBeforeHide, /^Going up:/);
  assert.equal(mid.statusWhileHidden, PAUSED);
  assert.equal(mid.statusStillHidden, PAUSED);
  assert.equal(mid.scrollsAfterHiddenWait, mid.scrollsAtHide, "no scrolling while hidden");
  assert.equal(mid.statusOnReturn, mid.statusBeforeHide, "restores prior status on return");
  assert.equal(mid.statusSecondHide, PAUSED, "second hide pauses again cleanly");
  assert.match(mid.statusAfterSweep, /^Done: 60 messages from the start of the conversation\. Press Save\./);

  const saved = await runPage("hidden-save");
  assert.equal(saved.statusWhileHidden, PAUSED);
  assert.equal(saved.postCount, 1, "Save while paused must unblock and hand off");
  assert.match(saved.statusAfterSave, /^Handed to the export tab/);
  assert.equal(saved.scrollsAfterUnhide, 0, "unhiding after Save must not resume");

  const moved = await runPage("hidden-moved");
  assert.equal(moved.statusWhileHidden, PAUSED);
  assert.equal(moved.statusOnReturn, "This tab moved to another conversation. Go back to the conversation this panel was opened on, or close this panel.");
  assert.equal(moved.statusSettled, moved.statusOnReturn);
  assert.equal(moved.scrollsAfterMove, 0, "moving away while hidden must not scroll on return");

  const wait = await runPage("hidden-rows-wait");
  assert.equal(wait.statusWhileHidden, PAUSED);
  assert.equal(wait.statusAfterLongHide, PAUSED, "30 virtual seconds hidden must not trip 10 s ROWS_WAIT_MS");
  assert.match(wait.statusAfterSweep, /^Done: 60 messages from the start of the conversation\. Press Save\./);

  const sc = await runPage("hidden-stop-close");
  assert.equal(sc.statusWhileHidden, PAUSED);
  assert.match(sc.statusAfterStop, /^Stopped:/);
  assert.equal(sc.scrollsAfterUnhide, sc.scrollsAtHide, "unhiding after Stop must not resume");
  assert.equal(sc.statusHiddenIdle, sc.statusAfterStop, "hiding while idle leaves status unchanged");
  assert.equal(sc.visListenersBeforeClose, 1);
  assert.equal(sc.visListenersAfterClose, 0);
  assert.equal(sc.mountedAfterClose, false);

  const harv = await runPage("hidden-during-harvest");
  assert.equal(harv.statusAtHarvestHide, PAUSED);
  assert.equal(harv.statusAfterHarvestWhileHidden, PAUSED, "finishing harvest while hidden must not overwrite paused status");
  assert.equal(harv.scrollsAfterHarvestWhileHidden, harv.scrollsAtHarvestHide, "must not scroll after harvest while still hidden");
  assert.match(harv.statusAfterSweep, /^Done: 60 messages from the start of the conversation\. Press Save\./);
});

test("41. status live region announces terminal, Save, and pause/resume transitions without spamming Going up/down steps (TASK-88)", async () => {
  const full = await runPage("full");
  assert.equal(full.statusAttrs.role, undefined);
  assert.equal(full.statusAttrs["aria-live"], undefined);
  assert.deepEqual(full.statusLiveAttrs, { role: "status", "aria-live": "polite", "aria-atomic": "true" });
  assert.equal(full.statusAnnouncements.length, 2, `expected only Done + Save, got ${JSON.stringify(full.statusAnnouncements)}`);
  assert.match(full.statusAnnouncements[0], /^Done: 60 messages from the start of the conversation\. Press Save\./);
  assert.match(full.statusAnnouncements[1], /^Handed to the export tab/);

  const stalled = await runPage("stalled");
  assert.equal(stalled.statusAnnouncements.length, 2);
  assert.match(stalled.statusAnnouncements[0], /^STALLED, not at the start:/);
  assert.match(stalled.statusAnnouncements[1], /^Handed to the export tab/);

  const stopped = await runPage("control-stop-save");
  assert.equal(stopped.statusAnnouncements.length, 2);
  assert.match(stopped.statusAnnouncements[0], /^Stopped:/);
  assert.match(stopped.statusAnnouncements[1], /^Handed to the export tab/);

  const pin = await runPage("pin");
  assert.equal(pin.statusAnnouncements.length, 1);
  assert.match(pin.statusAnnouncements[0], /^No messages are showing\./);

  const mid = await runPage("hidden-mid-sweep");
  assert.deepEqual(mid.statusAnnouncements.slice(0, 4), [
    "Paused while this tab is in the background: switch back to continue.",
    "Sweep resumed.",
    "Paused while this tab is in the background: switch back to continue.",
    "Sweep resumed.",
  ]);
  assert.equal(mid.statusAnnouncements.length, 5);
  assert.match(mid.statusAnnouncements[4], /^Done: 60 messages from the start of the conversation\. Press Save\./);

  const moved = await runPage("move-thread");
  const MOVED = "This tab moved to another conversation. Go back to the conversation this panel was opened on, or close this panel.";
  assert.equal(moved.statusAnnouncements[0], MOVED, "announced once when sweep detects tab navigation");
  assert.equal(moved.statusAnnouncements[1], MOVED, "announced again when Save is explicitly pressed while moved away");
  assert.match(moved.statusAnnouncements[2], /^Handed to the export tab/);
  assert.match(moved.statusAnnouncements[3], /^Done: 60 messages from the start of the conversation\. Press Save\./);
  assert.equal(moved.statusAnnouncements.length, 4);
});

test("42. remounted CDN photo on an incomplete row with rotated oh= query is never saved twice when full-size outcome changes (TASK-89)", async () => {
  const page = await runPage("cdn-remount-outcome");
  assert.match(page.statusAfterSweep, /^Done:/);
  assert.ok(page.rowVisits["msg-045"] >= 2, "preview->full row mounted more than once");
  assert.ok(page.rowVisits["msg-046"] >= 2, "full->preview row mounted more than once");

  const pf = page.export.messages.find((x) => x.id === "msg-045");
  assert.equal(pf.media.length, 1, "preview->full remount keeps one photo, not two");
  assert.equal(pf.media[0].full_size, false);
  assert.deepEqual([pf.media[0].width, pf.media[0].height], [480, 360]);
  assert.equal(page.posted.files.filter((f) => f.name.includes("msg-045")).length, 1);
  assert.ok(!page.fetchCalls.some((u) => u.includes("remount_pf.jpg") && (u.includes("oh=v2") || u.includes("oh=full2"))),
    `remounted preview->full URL must not be re-fetched: ${JSON.stringify(page.fetchCalls)}`);

  const fp = page.export.messages.find((x) => x.id === "msg-046");
  assert.equal(fp.media.length, 1, "full->preview remount keeps one photo, not two");
  assert.equal(fp.media[0].full_size, true);
  assert.deepEqual([fp.media[0].width, fp.media[0].height], [2048, 1536]);
  assert.equal(page.posted.files.filter((f) => f.name.includes("msg-046")).length, 1);
  assert.ok(!page.fetchCalls.some((u) => u.includes("remount_fp.jpg") && (u.includes("oh=v2") || u.includes("oh=full2"))),
    `remounted full->preview URL must not be re-fetched: ${JSON.stringify(page.fetchCalls)}`);

  assert.match(page.countsAfterSweep, /\(1 at preview size\),/, "only the preview->full row counts as preview");
  assert.deepEqual(page.export.media_not_captured, []);
});

test("43. Close or thread move mid-readPhoto exits without extra fetches/decodes, and retry hint hides while saving or moved (TASK-90)", async () => {
  const closeFull = await runPage("close-readphoto-full");
  assert.equal(closeFull.mountedAfterClose, false);
  assert.equal(closeFull.bitmapCalls, 0, "Close during full-size fetch must skip createImageBitmap");
  assert.ok(!closeFull.fetchCalls.some((u) => u.includes("interrupt.jpg?stp=")), "Close during full-size fetch must not fall back to preview");
  assert.equal(closeFull.startDisabledAtClose, true);
  assert.equal(closeFull.startDisabledAfterClose, true, "runSweep finally must not call syncButtons() after Close");

  const closeFail = await runPage("close-readphoto-full-fail");
  assert.equal(closeFail.mountedAfterClose, false);
  assert.equal(closeFail.bitmapCalls, 0);
  assert.ok(!closeFail.fetchCalls.some((u) => u.includes("interrupt.jpg?stp=")), "Close during failing full-size fetch must not fall back to preview");

  const closeDecode = await runPage("close-readphoto-decode");
  assert.equal(closeDecode.mountedAfterClose, false);
  assert.equal(closeDecode.bitmapCalls, 1);
  assert.ok(!closeDecode.fetchCalls.some((u) => u.includes("interrupt.jpg?stp=")), "Close during decode must not fall back to preview");

  for (const [scen, expectedBitmaps] of [["move-readphoto-full", 0], ["move-readphoto-decode", 1]]) {
    const m = await runPage(scen);
    assert.equal(m.statusWhileMoved, MOVED_TEXT, scen);
    assert.equal(m.bitmapCalls, expectedBitmaps, scen);
    assert.ok(!m.fetchCalls.some((u) => u.includes("interrupt.jpg?stp=")), `${scen}: move must not fall back to preview`);
    assert.equal(m.scrollsAfterMove, 0, scen);
    assert.deepEqual(m.export.messages.find((x) => x.id === "msg-045").media, [], `${scen}: interrupted photo not recorded`);
    assert.ok(!m.export.media_not_captured.some((x) => x.message_id === "msg-045"), `${scen}: no not_captured entry`);
  }

  const hint = await runPage("cdn-full-hint-states");
  assert.match(hint.countsAfterSweep, /2 after a slow decode: Close and save again to retry them\)/);
  assert.match(hint.countsDuringSave, /\(12 at preview size\),/, "retry hint hidden while saving");
  assert.doesNotMatch(hint.countsDuringSave, /slow decode/);
  assert.match(hint.countsAfterSave, /2 after a slow decode: Close and save again to retry them\)/, "retry hint returns after Save");
  assert.equal(hint.statusWhileMoved, MOVED_TEXT);
  assert.match(hint.countsWhileMoved, /\(12 at preview size\),/, "retry hint hidden after moving to another thread");
  assert.doesNotMatch(hint.countsWhileMoved, /slow decode/);
  assert.match(hint.countsAfterReturnSave, /2 after a slow decode: Close and save again to retry them\)/, "retry hint returns once back on thread");
});

test("44. an idle return re-checks the move: focus (and popstate) notices a conversation change no run saw (carried low)", async () => {
  const page = await runPage("idle-focus-move");
  assert.match(page.statusIdle, /^Done: 60 messages/);
  assert.equal(page.statusAfterFocus, MOVED_TEXT,
    `focus after an idle move says so: ${page.statusAfterFocus}`);
  assert.equal(page.countsDeltaFocus, 1,
    `the counts line redraws once on the noticed move: ${page.countsDeltaFocus}`);
  assert.ok(page.announcedAfterFocus.includes(MOVED_TEXT),
    `the move is announced: ${JSON.stringify(page.announcedAfterFocus)}`);
  assert.equal(page.statusAfterSecondFocus, MOVED_TEXT,
    `visible status stays MOVED_TEXT on repeated idle focus: ${page.statusAfterSecondFocus}`);
  assert.deepEqual(page.announcedAfterSecondFocus, page.announcedAfterFocus,
    `a second idle focus while already moved must not re-announce: ${JSON.stringify(page.announcedAfterSecondFocus)}`);
  assert.equal(page.announcedAfterReturnAndMove.length, page.announcedAfterFocus.length + 1,
    `returning then moving away again re-announces once: ${JSON.stringify(page.announcedAfterReturnAndMove)}`);
  assert.equal(page.announcedAfterReturnAndMove.at(-1), MOVED_TEXT);
  // back on the launch path, popstate re-checks too: the counts line redraws (the status
  // line keeps the moved text until Start or Save runs again)
  assert.equal(page.countsDeltaPopstate, 1,
    `popstate on return redraws the counts: ${page.countsDeltaPopstate}`);
});

test("45. a known move redraws the counts once (on the false->true transition), not on every checkMoved (carried low)", async () => {
  const page = await runPage("move-twice");
  assert.equal(page.statusWhileMoved, MOVED_TEXT);
  // the Save attempt itself redraws twice (its opening redraw and the finally's retry-hint
  // redraw, TASK-90); a re-check of an already-known move adds none
  assert.equal(page.countsDeltaSaveWhileMoved, 2,
    `expected the two Save-own redraws only, got ${page.countsDeltaSaveWhileMoved}`);
});

test("46. carried-low pins: a captured CDN video remounting with a rotated query saves once, and a slot-shift capture sweeps the stale slot's not-captured by key", async () => {
  const video = await runPage("cdn-video-remount");
  assert.ok(video.rowVisits["msg-046"] >= 2, "the video row mounted more than once");
  const media = video.export.messages.find((x) => x.id === "msg-046").media;
  const vids = media.filter((m) => m.kind === "video");
  assert.equal(vids.length, 1, `the remounted video saves once: ${JSON.stringify(media)}`);
  assert.equal(vids[0].mime, "video/mp4");
  assert.ok(video.posted.files.some((f) => f.name === vids[0].file));
  assert.equal(video.fetchCalls.filter((u) => u.includes("clip_9.mp4")).length, 1,
    `the rotated-query remount is never fetched again: ${JSON.stringify(video.fetchCalls)}`);
  assert.deepEqual(video.export.media_not_captured.filter((x) => x.message_id === "msg-046"), []);

  const shift = await runPage("cdn-slot-shift");
  const shiftMedia = shift.export.messages.find((x) => x.id === "msg-045").media;
  assert.equal(shiftMedia.length, 1, `the shifted slot's photo saves once: ${JSON.stringify(shiftMedia)}`);
  assert.equal(shift.export.media_not_captured.filter((x) => x.message_id === "msg-045").length, 0,
    `the stale slot's not-captured entry is swept: ${JSON.stringify(shift.export.media_not_captured)}`);
  // oh=v1 answers 500: a 5xx is retryable by design (refusedForGood is 4xx-only), so the
  // collector may re-attempt it across visits — the pin only requires the attempt happened
  assert.ok(shift.fetchCalls.some((u) => u.includes("shift.jpg?oh=v1")), "the first-mount source was attempted");
  assert.equal(shift.fetchCalls.filter((u) => u.includes("shift.jpg?oh=v2")).length, 1,
    `the rotated second-mount source is captured once: ${JSON.stringify(shift.fetchCalls)}`);
});

test("47. Close aborts a stalled CDN read in flight, deadline-class, well before its deadline (carried low)", async () => {
  const page = await runPage("cdn-close-abort");
  assert.equal(page.cdnAborts, 1,
    `the stalled fetch's abort signal fired once: ${page.cdnAborts}`);
  assert.ok(page.elapsedMs < 60000,
    `the read settled long before its 5-minute deadline: ${page.elapsedMs}ms`);
  assert.equal(page.mountedAfterClose, false);
  assert.equal(page.announcedError, false, `no late error: ${JSON.stringify(page.statusAnnouncements)}`);
  assert.equal(page.postCount, 0);
  assert.equal(page.downloaded, false);
});

test("48. an external abort (a thread move) must not blacklist its CDN source: a later save reads it again (carried low)", async () => {
  const page = await runPage("cdn-abort-keeps-source");
  assert.equal(page.cdnAborts, 1,
    `the move's external abort fired the stalled fetch's signal once: ${page.cdnAborts}`);
  assert.equal(page.fetchCalls.filter((u) => u.includes("aborted_stall.jpg")).length, 2,
    `the later save fetched the source a second time, blacklist-free: ${JSON.stringify(page.fetchCalls)}`);
  const media = page.export.messages.find((x) => x.id === "msg-049").media;
  assert.equal(media.length, 1,
    `the externally aborted source is captured by the later save, not rejected "timed out": ${JSON.stringify(page.export.media_not_captured)}`);
  assert.equal(page.export.media_not_captured.filter((x) => x.message_id === "msg-049").length, 0,
    `no timed-out entry for the externally aborted source: ${JSON.stringify(page.export.media_not_captured)}`);
});

test("49. moving away and back mid-readPhoto bails on externalAbort without falling back to preview or pinning timed out", async () => {
  const page = await runPage("move-back-mid-read");
  assert.equal(page.cdnAborts, 1, "the move's external abort fired once");
  assert.equal(page.previewFetchedBeforeRestart, false,
    `moving back before readPhoto's catch must not fall back to preview: ${JSON.stringify(page.fetchCalls)}`);
  const m = page.export.messages.find((x) => x.id === "msg-045");
  assert.equal(m.media.length, 1);
  assert.equal(m.media[0].full_size, true, `subsequent sweep captures full size, not preview: ${JSON.stringify(m.media[0])}`);
  assert.deepEqual([m.media[0].width, m.media[0].height], [2048, 1536]);
  assert.deepEqual(page.export.media_not_captured.filter((x) => x.message_id === "msg-045"), []);
});

test("50. TASK-78: raw_fields unions in both partial->whole and whole->partial orders, and a store-marked timeless admin notice completes once without raw_fields or group warning", async () => {
  const page = await runPage("raw-fields-orders");
  const msgOf = (id) => page.export.messages.find((x) => x.id === id);

  // partial -> whole: row 20 (msg-021) lacked time on mount 1 and got it on mount 2; keeps partialKey in read history
  const pw = msgOf("msg-021");
  assert.ok(pw.time !== null, "row gained its time on the second mount");
  assert.ok(Array.isArray(pw.raw_fields) && pw.raw_fields.includes("partialKey"),
    `partial->whole keeps partial-read field names: ${JSON.stringify(pw.raw_fields)}`);
  assert.ok(!JSON.stringify(pw).includes("SECRET-A"));

  // whole -> partial: row 21 (msg-022) was timed+text on mount 1 and gained unknown bit 4 + lateKey on mount 2
  const wp = msgOf("msg-022");
  assert.ok(Array.isArray(wp.raw_fields) && wp.raw_fields.includes("lateKey"),
    `whole->partial gains later partial-read field names: ${JSON.stringify(wp.raw_fields)}`);
  assert.ok(!JSON.stringify(wp).includes("SECRET-B"));

  // store-marked timeless admin notice (senderId 0, timestampMs [0, 0], plain text)
  const admin = msgOf("msg-019");
  assert.equal(admin.admin, true);
  assert.equal(admin.sender_id, "0");
  assert.equal(admin.sender, null);
  assert.equal(admin.time, null);
  assert.equal(admin.raw_fields, undefined, "store-marked timeless admin notice needs no raw_fields");
  assert.equal(page.fiberReads["msg-019"], 1, "completes in one read without waiting for time or sender");
  assert.equal(page.export.group_warning, false, "senderless admin notice does not trigger group warning");
});

test("51. the save records whether the start was seen and how the last sweep ended, for every way a sweep can end; Save's status says what may be missing", async () => {
  const NOT_REACHED = "The start of the conversation was not reached: older messages may be missing.";
  const REACHED_BUT = "The start of the conversation was reached, but some messages may be missing.";
  const ended = async (scenario) => {
    const page = await runPage(scenario);
    return { reached_start: page.export.reached_start, sweep_ended: page.export.sweep_ended, status: page.statusAfterSave, page };
  };
  const same = (got, reached, how, why) => assert.deepEqual([got.reached_start, got.sweep_ended], [reached, how], why);

  // finished at the start: up to the thread's header, then back down
  const full = await ended("full");
  same(full, true, "done", "a finished sweep");
  assert.doesNotMatch(full.status, /may be missing/, "a whole save's status adds nothing");
  // the branch with nothing to scroll: the header is showing, or it is not
  same(await ended("short"), true, "done", "no scroller, header showing");
  const shortNoHeader = await ended("short-no-header");
  assert.match(shortNoHeader.page.statusAfterSweep, /^STALLED, not at the start: 5 messages collected\./);
  same(shortNoHeader, false, "stalled", "no scroller, no header");

  // stalled below the start
  const stalled = await ended("stalled");
  same(stalled, false, "stalled", "the header never mounted");
  assert.ok(stalled.status.startsWith("Handed to the export tab"), stalled.status);
  assert.ok(stalled.status.endsWith(` The collection stalled. ${NOT_REACHED}`), stalled.status);

  // the sweep threw
  const threw = await ended("sweep-throw");
  same(threw, false, "error", "an error ended the sweep");
  assert.ok(threw.status.endsWith(` The collection ended in an error. ${NOT_REACHED}`), threw.status);

  // Stop on the way up, then Save
  const stopped = await ended("control-stop-save");
  same(stopped, false, "stopped", "Stop on the way up");
  assert.ok(stopped.status.endsWith(` The collection was stopped. ${NOT_REACHED}`), stopped.status);
  // Stop, then Start again and let it finish: the second sweep saw the start
  same(await ended("control-stop-start"), true, "done", "resumed after a stop");
  // Save pressed while the sweep runs stops it first
  const saveMid = await runPage("control-save-mid-sweep");
  assert.deepEqual([saveMid.export.reached_start, saveMid.export.sweep_ended], [false, "stopped"], "Save during a sweep");
  assert.ok(saveMid.statusAfterSave.endsWith(` The collection was stopped. ${NOT_REACHED}`), saveMid.statusAfterSave);
  // the tab left the conversation mid-sweep, came back, and Save was pressed with no new Start
  const movedBack = await runPage("move-thread");
  assert.deepEqual([movedBack.export.reached_start, movedBack.export.sweep_ended], [false, "stopped"], "a sweep the tab's move ended");
  assert.ok(movedBack.statusAfterReturnSave.endsWith(` The collection was stopped. ${NOT_REACHED}`), movedBack.statusAfterReturnSave);

  // the start once seen stays seen (collected messages are never dropped), and the save
  // still says its last sweep did not finish
  const stopDown = await ended("control-stop-down");
  same(stopDown, true, "stopped", "Stop on the way back down");
  assert.ok(stopDown.status.endsWith(` The collection was stopped. ${REACHED_BUT}`), stopDown.status);
  assert.doesNotMatch(stopDown.status, /older messages/);
  same(await ended("control-done-start-stop"), true, "stopped", "a finished sweep, then a second one stopped");

  // the JSON downloaded without the extension carries the same two fields
  const noBridge = await ended("handoff-no-bridge");
  same(noBridge, true, "done", "the fallback download");
  // Save with nothing collected (no sweep, or one that found no rows) writes no file at all
  const pin = await runPage("pin");
  assert.deepEqual([pin.posted, pin.downloaded], [false, false]);
});
