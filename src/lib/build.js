// From an export to the zip: fetch the attachments (an extension page may, with the host
// permissions in manifest.json), then write the JSON, the readable page and the manifest,
// then the files. Kept apart from the page so the tests can run it under node.
import { ZipWriter, crc32 } from "./zip.js";
import { FOLDER, MANIFEST, STOP_ERROR, attachmentList, fetchable, isPicture } from "./files.js";
import { render } from "./render.js";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// a sleep that a stop cuts short
const rest = (ms, signal) => new Promise((r) => {
  const done = () => { clearTimeout(t); signal?.removeEventListener("abort", done); r(); };
  const t = setTimeout(done, ms);
  signal?.addEventListener("abort", done, { once: true });
});

// Pacing for the attachment fetches (build's concurrency and gap): two at a time, each
// worker resting a jittered 0.5-1 s between files, so a large save doesn't pull from the
// CDN as fast as it answers. The requests carry no login, but they all come from one address.
export const restBetweenFiles = () => 500 + Math.random() * 500;

// One file as a Blob with its crc32, read piece by piece. A download that sends nothing for
// `idle` ms is dropped and tried again (a stalled connection never ends by itself); an
// expired or deleted link (403, 404) or a format not served (415) is not tried again.
// Discord's CDN answers 503/504 for stretches at a time, so the retries back off: wait,
// 2×wait, 3×wait…
// `signal` is the save's stop: it drops the try in flight and cuts a back-off short, and
// the answer is then { stopped: true } (no error of its own: the stop is the reason).
// `maxBytes` (left out: no cap) refuses a file that says or turns out to be larger, before
// it is held whole: { error, tooBig: true }, not tried again (a retry gets the same file).
// The error text is a raw byte count: a caller maps tooBig to its own reason.
export async function fetchFile(url, { fetchFn = fetch, tries = 5, wait = 3000, idle = 60000, signal, maxBytes = Infinity } = {}) {
  const tooBig = { error: `over ${maxBytes} bytes`, tooBig: true };
  let last;
  for (let i = 0; i < tries; i++) {
    if (signal?.aborted) return { stopped: true };
    const stop = new AbortController();
    const halt = () => stop.abort(signal.reason);
    signal?.addEventListener("abort", halt, { once: true });
    let timer;
    const quiet = () => {
      clearTimeout(timer);
      timer = setTimeout(() => stop.abort(new Error(`nothing received for ${idle / 1000} s`)), idle);
    };
    try {
      quiet();
      const resp = await fetchFn(url, { credentials: "omit", signal: stop.signal });
      if (!resp.ok) {
        // let the connection go now rather than at garbage collection
        resp.body?.cancel().catch(() => {});
        if (resp.status === 403 || resp.status === 404) return { error: `link expired or gone (HTTP ${resp.status})` };
        // the server has no such format of the file: asking again gets the same answer
        if (resp.status === 415) return { error: "not served in this format (HTTP 415)" };
        throw new Error(`HTTP ${resp.status}`);
      }
      // a compressed response's length is the compressed size, not the file's
      const expected = resp.headers.get("content-encoding") ? 0 : Number(resp.headers.get("content-length") || 0);
      if (expected > maxBytes) {
        resp.body?.cancel().catch(() => {});
        return tooBig;
      }
      const pieces = [];
      let crc = 0, size = 0;
      const reader = resp.body.getReader();
      for (;;) {
        quiet();
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > maxBytes) {
          reader.cancel().catch(() => {});
          return tooBig;
        }
        crc = crc32(value, crc);
        pieces.push(value);
      }
      if (expected && size !== expected) throw new Error(`got ${size} of ${expected} bytes`);
      return { blob: new Blob(pieces), crc };
    } catch (e) {
      if (signal?.aborted) return { stopped: true };
      last = (stop.signal.aborted && stop.signal.reason && stop.signal.reason.message) || (e && e.message) || String(e);
      if (i + 1 < tries) await rest(wait * (i + 1), signal);
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", halt);
    }
  }
  return { error: last };
}

// From an export to the zip(s). Two ways, chosen by whether an `onPart` is given:
//
// Without one (small saves), everything is fetched into memory, then packed as it always
// was — JSON, page, manifest, files — and every part comes back as a Blob in the result.
// The page is rendered after the fetches, so it marks the attachments that failed.
//
// With one (a save too big to hold twice, per needsParts), the JSON and the page are
// sealed into their own small first part and downloaded before any attachment is fetched —
// the text survives whatever happens to the rest. Rendered that early, the page cannot
// mark failures; the manifest part lists them. Each fetched file is packed as it arrives,
// workers pause while a hand-off is in flight, and a sealed part is handed to onPart
// ({blob, name, index}), whose download finishes before more is fetched — so the memory
// is bounded: a downloading part, the part being filled, and whatever the few fetches
// already in flight add when they land. onPart
// returning false stops the save: the part still being filled is discarded, nothing more
// is fetched or downloaded, and everything that didn't land in a downloaded part is
// listed as unsaved in the manifest. The manifest still gets its own small part at the
// end, in both cases. Parts are named <base>-partN.zip: the total isn't known until the
// last one seals.
export async function build(exp, { file, attachments = true, timeZone = "UTC", partLimit, fetchFn, wait, idle,
  // signal: a user stop (the export tab passes it only for streamed saves — the Stop
  // button; a small save has no button yet). Its listener is removed when build returns
  // normally (a build that throws leaves it attached: firing it touches only that
  // build's own dead state), so a signal may outlive the build it stopped.
  concurrency = 2, gap = restBetweenFiles, onProgress = () => {}, onPart, signal = null } = {}) {
  const records = attachments ? attachmentList(exp) : [];
  const stream = !!onPart && records.length > 0;
  // the writer hands sealed parts to the queue; the drain passes them on one at a time
  let zip = new ZipWriter({ ...(partLimit ? { partLimit } : {}),
    ...(stream ? {
      onPart: (blob, n) => { sealedParts.push({ blob, n, idx: sinceSeal }); sinceSeal = []; },
    } : {}) });
  const enc = new TextEncoder();
  const base = file.replace(/\.json$/, "");
  const handedOff = [];
  // parts sealed while the fetches run wait here; the drain hands each one over and lets
  // only one drain run at a time, so part N's download finishes before part N+1 fills
  const sealedParts = [];
  // which records went into the part being filled, and which sit in parts already
  // downloaded (everything else is unsaved when the save stops early)
  let sinceSeal = [];
  const sealedSet = new Set();
  let stopped = false;
  // which stop got there first: true only when the abort's stopNow was the effective
  // (first) stop, so a press after a refused part's stop stays the refusal's save
  let stoppedByUser = false;
  // the stop as a signal, for the fetches: a worker retrying a 503 stops at once
  // instead of holding the manifest back through its back-off
  const halt = new AbortController();
  // the stop itself, unguarded: a refused part applies it mid-loop, where a guarded
  // helper would skip clearing the queue; stopNow carries the guard (review #363 r3)
  const doStop = () => {
    stopped = true;
    halt.abort();
    sealedParts.length = 0;
  };
  // a user stop from the export tab: the same stop as a failed part, minus the
  // failed-part marking — the part in flight downloads fine and counts saved. Only a
  // press that acted (the first stop) sets stoppedByUser (review #369 r2)
  const stopNow = () => {
    if (!stopped) { stoppedByUser = true; doStop(); }
  };
  // the export tab arms the signal when the button shows, before build() runs, so the
  // signal can already be aborted here — an aborted signal fires no event, the flag
  // itself must be checked (review round 1)
  signal?.addEventListener("abort", stopNow, { once: true });
  if (signal?.aborted) stopNow();
  let draining = null;
  // hands every sealed part over, one drain at a time; a caller arriving mid-drain waits
  // for it, which also covers anything sealed since it started. onPart false stops it —
  // parts queued behind the failed one are dropped there. The forced drains go out even
  // after a stop: the readable part at the start, the manifest at the tail.
  const drain = async (force = false) => {
    while (draining) await draining;
    if (!force && (stopped || !sealedParts.length)) return;
    draining = (async () => {
      try {
        while (sealedParts.length && (!stopped || force)) {
          const item = sealedParts.shift();
          // numbered by hand-off order, not seal order: a stop discards some sealed parts,
          // and the save's parts must not have gaps in their names
          const index = handedOff.length + 1;
          const entry = { blob: item.blob, index, name: `${base}-part${index}.zip` };
          handedOff.push(entry);
          const ok = await onPart(entry);
          // the part is the callback's while it runs; dropped after, so a streamed save
          // never holds on to the parts it has already handed off
          entry.blob = null;
          if (ok === false) {
            doStop();
            // the failed part's own files are named by part, and the line must stay true
            // after the export tab has closed; failedPart is the same fact for the export
            // tab to read (the manifest doesn't carry it)
            for (const i of item.idx) {
              if (!records[i].error) {
                records[i].failedPart = entry.index;
                records[i].error = `saved into part ${entry.index}, which didn't finish downloading — retry part ${entry.index} in the export tab if it's still open, otherwise save again to get this file`;
                failed++;
              }
            }
          } else for (const i of item.idx) sealedSet.add(i);
        }
      } finally {
        draining = null;
      }
    })();
    await draining;
  };

  let next = 0, done = 0, failed = 0, packed = 0;
  const got = stream ? null : new Array(records.length);
  const worker = async () => {
    let fetchedLast = false;
    while (next < records.length && !stopped) {
      // paced: a worker rests between its requests to the CDN (no rest, no timer: a gap of
      // 0 moves on within the same turn, as the gate tests expect)
      const rest = fetchedLast ? (typeof gap === "function" ? gap() : gap) : 0;
      if (rest > 0) {
        await sleep(rest);
        if (stopped || next >= records.length) break;
      }
      // streamed: before fetching more, wait until every part already sealed has been
      // handed off, so a slow download can't pile 2 GiB parts up in memory
      if (!got) {
        while ((draining || sealedParts.length) && !stopped) await drain();
        // others may have claimed the last records while this one waited at the gate
        if (stopped || next >= records.length) break;
      }
      const i = next++;
      const r = records[i];
      fetchedLast = fetchable(r.url);
      const res = fetchedLast ? await fetchFile(r.url, { fetchFn, wait, idle, signal: halt.signal, maxBytes: r.cap }) : { error: "not a Discord attachment link" };
      if ((stopped && !got) || res.stopped) {
        // the save stopped while this was being fetched: it never reaches a part (and a
        // stopped answer carries no blob, whichever kind of save this is)
        r.error = res.error || STOP_ERROR;
        failed++;
      } else if (res.error) {
        r.error = res.tooBig && isPicture(r) ? `larger than ${r.sticker ? "a sticker" : r.emoji ? "an emoji" : "a profile picture"} should be (over ${r.cap} bytes)` : res.error;
        failed++;
      } else if (got) {
        got[i] = res;
      } else {
        // each file goes in as the Blob it was fetched into, not a copy
        try {
          zip.add(`${FOLDER}/${r.file}`, res.blob, res.crc);
        } catch (e) {
          r.error = `couldn't be added to the zip: ${(e && e.message) || e}`;
          failed++;
          onProgress({ phase: "fetch", done: ++done, total: records.length, failed });
          await drain();
          continue;
        }
        sinceSeal.push(i);
        packed++;
        onProgress({ phase: "zip", done: packed, total: records.length });
        await drain();
      }
      onProgress({ phase: "fetch", done: ++done, total: records.length, failed });
    }
  };

  if (stream) {
    // the readable part stands alone, and is out of the way before the first fetch;
    // rendered this early it cannot mark failures — the manifest part lists them. It is
    // handed off forced: a stop that landed before this (the press can beat the build)
    // must not drop it — part 1 holds the messages, whatever happens to the rest (r2)
    zip.add(file, enc.encode(JSON.stringify(exp, null, 1)));
    zip.add("index.html", enc.encode(render(exp, records, { timeZone, streamed: true })));
    zip.close();
    await drain(true);
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, records.length) }, worker));

  // streamed, the attachment parts are sealed and handed off before the manifest is
  // written, so a failure of the last attachment part stops the save while the manifest
  // can still name that part's files and still goes out; a stop during the fetches
  // discards the part still being filled; the manifest gets its own small part at the end
  // either way.
  if (stopped) {
    zip.discard();
    sealedParts.length = 0;
  } else if (stream && packed > 0) {
    zip.close();
    await drain();
  }
  if (stopped) {
    for (let i = 0; i < records.length; i++) {
      if (!records[i].error && !sealedSet.has(i)) { records[i].error = STOP_ERROR; failed++; }
    }
  }
  if (!stream) {
    zip.add(file, enc.encode(JSON.stringify(exp, null, 1)));
    zip.add("index.html", enc.encode(render(exp, records, { timeZone })));
  }
  if (records.length) {
    const manifest = records.map(({ message_id, sticker, emoji, avatar, filename, file: f, forwarded, error }) =>
      ({ message_id, ...(sticker ? { sticker } : {}), ...(emoji ? { emoji } : {}), ...(avatar ? { avatar } : {}), filename, file: f, ...(forwarded !== undefined ? { forwarded } : {}), ...(error ? { error } : {}) }));
    zip.add(MANIFEST, enc.encode(JSON.stringify(manifest, null, 1)));
  }
  if (got && !stopped) {
    for (let i = 0; i < records.length; i++) {
      if (!got[i]) continue;
      // which part the file is in: the export tab downloads the parts after the build,
      // and a file counts as saved only once its part is
      records[i].part = zip.add(`${FOLDER}/${records[i].file}`, got[i].blob, got[i].crc);
      got[i] = null;
      onProgress({ phase: "zip", done: i + 1, total: records.length });
    }
  }
  const parts = zip.parts();
  await drain(stopped);   // after a stop, only the manifest part is left to hand over
  // leftBehind: records the stop kept out of every part. Retrying the failed parts can't
  // save them, so a save with any of these isn't complete however the retries go. A small
  // save stopped by the signal counts too: summarize() needs the count to hold the tab
  // and say so, instead of releasing a save where nothing landed (review round 2)
  const leftBehind = records.filter((r) => r.error === STOP_ERROR).length;
  // userStopped in the result is the user's own stop (the press that acted first, before
  // build returned) as against a refused part's: the summary words the two differently
  // (review #363 r3). A press after a refused part's stop reads false — the kept-out
  // records are the refusal's (review #369 r2). A press during the final manifest drain
  // reads true — harmless, since nothing was left out and the clean summary wins.
  let res;
  if (stream) {
    res = { parts: handedOff.map(({ name, index }) => ({ name, index })), records,
      saved: records.length - failed, failed: records.filter((r) => r.error), leftBehind, userStopped: stoppedByUser };
  } else {
    const named = parts.map((blob, i) => ({ blob, index: i + 1,
      name: parts.length === 1 ? `${base}.zip` : `${base}-part${i + 1}-of-${parts.length}.zip` }));
    res = { parts: named, records, saved: records.length - failed, failed: records.filter((r) => r.error), leftBehind, userStopped: stoppedByUser };
  }
  signal?.removeEventListener("abort", stopNow);
  return res;
}
