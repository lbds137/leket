// src/lib/build.js, files.js and render.js: an export in, the zip's files out.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build, fetchFile, restBetweenFiles } from "../src/lib/build.js";
import { AVATAR_CAP, FOLDER, EMOJI_CAP, STICKER_CAP, attachmentList, fetchable, fileName, needsParts, saveName } from "../src/lib/files.js";
import { PART_LIMIT } from "../src/lib/zip.js";
import { render } from "../src/lib/render.js";

const CHECK = fileURLToPath(new URL("./zipcheck.py", import.meta.url));
const CDN = "https://cdn.discordapp.com/attachments/1";

const exp = () => ({
  channel: "general", guild_name: "Test <Server>", extracted_at: "2021-01-03T12:00:00Z",
  reached_start: false, reached_since: null, hidden_groups: { not_opened: 1 }, forwards_without_snapshot: 0,
  participants: [{ id: "1", username: "alice_u", global_name: "Alice", nick: "Al", webhook: false }],
  messages: [
    { id: "10", datetime: "2021-01-01T10:00:00.000Z", author: "Alice", author_id: "1", nick: "Al",
      text: "hi <@1> see https://example.com/a?b=1&c=2). <script>x</script> `code <b>`",
      reply_to: null, attachments: [{ filename: "cat pic.png", url: `${CDN}/10/cat.png?ex=1` }], embeds: [], edited: true },
    { id: "11", datetime: "2021-01-01T10:01:00.000Z", author: "Bob", author_id: "2", nick: null, text: "```js\nlet a = '<i>';\n```",
      reply_to: "10", attachments: [{ filename: "gone.mp4", url: `${CDN}/11/gone.mp4` }, { filename: "evil.png", url: "https://evil.example/x.png" }],
      embeds: [{ title: "Card", url: "https://example.com", description: "desc" }] },
    { id: "12", datetime: "2021-01-02T09:00:00.000Z", author: "Bob", author_id: "2", text: "", reply_to: null, attachments: [], embeds: [],
      forward_of: { message_id: "5" }, forwarded: [{ text: "fwd text", attachments: [{ filename: "f.ogg", url: `${CDN}/12/f.ogg` }], embeds: [] }] },
  ],
});

// a fetch that answers from a table: bytes, or a status
const fakeFetch = (table) => async (url) => {
  const v = table[url.split("?")[0]];
  if (v === undefined) throw new TypeError("Failed to fetch");
  if (typeof v === "number") return new Response("", { status: v });
  return new Response(v, { status: 200, headers: { "content-length": String(Buffer.byteLength(v)) } });
};

async function unzip(parts) {
  const dir = mkdtempSync(join(process.env.CLAUDE_JOB_DIR ? join(process.env.CLAUDE_JOB_DIR, "tmp") : tmpdir(), "build-"));
  const paths = [];
  for (const [i, { blob }] of parts.entries()) {
    const p = join(dir, `${i}.zip`);
    writeFileSync(p, Buffer.from(await blob.arrayBuffer()));
    paths.push(p);
  }
  const got = JSON.parse(execFileSync("python3", [CHECK, ...paths], { encoding: "utf8" }));
  return paths.map((p) => got[p]);
}

test("file names follow the Python fetcher's layout and stay under 240 bytes", () => {
  assert.equal(fileName("2021-01-01_10_0_", "cat pic (1).png"), "2021-01-01_10_0_cat_pic_1_.png");
  const long = fileName("2021-01-01_10_0_", `${"ש".repeat(200)}.jpeg`);
  assert.ok(Buffer.byteLength(long) <= 240, Buffer.byteLength(long));
  assert.ok(long.endsWith(".jpeg"));
  const list = attachmentList(exp());
  assert.deepEqual(list.map((r) => r.file), ["2021-01-01_10_0_cat_pic.png", "2021-01-01_11_0_gone.mp4",
    "2021-01-01_11_1_evil.png", "2021-01-02_12_f0_0_f.ogg"]);
  assert.equal(list[3].forwarded, 0);
  assert.ok(!("size" in list[0]), "a size the export doesn't carry stays absent");
  const sized = attachmentList({ messages: [{ id: "9", datetime: "2021-01-01T10:00:00.000Z",
    attachments: [{ filename: "a.png", url: `${CDN}/a`, size: "123" }] }] });
  assert.equal(sized[0].size, 123);
  assert.ok(fetchable(`${CDN}/x.png`) && fetchable("https://media.discordapp.net/x.png"));
  assert.ok(!fetchable("https://evil.example/x.png") && !fetchable("http://cdn.discordapp.com/x") && !fetchable("nonsense"));
});

test("a message's id and date go into a file name only as digits and a date: a save posted with anything else can't name a path", () => {
  const att = (filename) => [{ filename, url: `${CDN}/${filename}` }];
  const list = attachmentList({ messages: [
    { id: "../../x", datetime: "../../y/", attachments: att("a.png") },
    { id: "7/..", datetime: "2021-01-01T10:00:00.000Z", attachments: att("b.png"),
      forwarded: [{ attachments: att("c.png") }] },
    { id: "8", datetime: "..\\..\\z", attachments: att("d.png") },
    { id: "9\n", attachments: att("e.png") },
    { id: 10, datetime: "2021-01-02T10:00:00.000Z", attachments: att("f.png") },
  ] });
  for (const r of list) assert.doesNotMatch(r.file, /[/\\]|\.\.|[\u0000-\u001f]/, r.file);
  // a bad id becomes the message's place in the save (so two such messages never share a
  // name), a bad date "no-date"; good ones are kept, a number included
  assert.deepEqual(list.map((r) => r.file), ["no-date_x0_0_a.png", "2021-01-01_x1_0_b.png", "2021-01-01_x1_f0_0_c.png",
    "no-date_8_0_d.png", "no-date_x3_0_e.png", "2021-01-02_10_0_f.png"]);
  // the record still names its message as the save did: only the file name is made safe
  assert.equal(list[0].message_id, "../../x");
});

test("a save streams when the attachments are big, or their sizes unknown", () => {
  const rec = (size) => ({ url: `${CDN}/x`, size });
  assert.equal(needsParts([]), false);
  assert.equal(needsParts([rec(1000)]), false);
  assert.equal(needsParts([rec(PART_LIMIT)]), true);
  assert.equal(needsParts([{ url: `${CDN}/x` }]), true, "no size: assume it doesn't fit");
});

test("an expired link isn't retried; a network error is, then reported", async () => {
  let calls = 0;
  const gone = await fetchFile(`${CDN}/a`, { fetchFn: async () => { calls++; return new Response("", { status: 404 }); }, wait: 0 });
  assert.deepEqual([gone.error, calls], ["link expired or gone (HTTP 404)", 1]);
  calls = 0;
  const flaky = await fetchFile(`${CDN}/a`, { fetchFn: async () => { if (++calls < 3) throw new TypeError("Failed to fetch"); return new Response("ok"); }, wait: 0 });
  assert.equal(await flaky.blob.text(), "ok");
  const down = await fetchFile(`${CDN}/a`, { fetchFn: async () => new Response("", { status: 503 }), wait: 0, tries: 2 });
  assert.equal(down.error, "HTTP 503");
  const short = await fetchFile(`${CDN}/a`, { fetchFn: async () => new Response("abc", { headers: { "content-length": "10" } }), wait: 0, tries: 1 });
  assert.equal(short.error, "got 3 of 10 bytes");
  // a compressed response's length is not the file's
  const gz = await fetchFile(`${CDN}/a`, { fetchFn: async () => new Response("abcdef", { headers: { "content-length": "4", "content-encoding": "gzip" } }), wait: 0, tries: 1 });
  assert.equal(await gz.blob.text(), "abcdef");
  // a CDN 504 stretch gets the default five tries, backing off between them
  calls = 0;
  const t1 = Date.now();
  const timing = await fetchFile(`${CDN}/a`, { fetchFn: async () => { calls++; return new Response("", { status: 504 }); }, wait: 5 });
  assert.equal(timing.error, "HTTP 504");
  assert.equal(calls, 5);
  // the waits back off (5+10+15+20 ms); a flat wait would sum to 20 ms
  assert.ok(Date.now() - t1 >= 40, "the waits between the tries back off");
});

test("maxBytes refuses a file that says or turns out to be larger, once, and lets go of its body", async () => {
  // a body sent in 4-byte pieces with no content-length, which records its cancel
  const streamed = (n, onCancel) => new ReadableStream({
    pull(c) { if (n <= 0) return c.close(); c.enqueue(new Uint8Array(Math.min(4, n))); n -= 4; },
    cancel() { onCancel(); },
  });
  let calls = 0, cancelled = 0;
  // declared too large: refused before a byte is read, and not tried again
  const said = await fetchFile(`${CDN}/a`, { fetchFn: async () => { calls++; return new Response(streamed(12, () => cancelled++), { headers: { "content-length": "12" } }); }, wait: 0, maxBytes: 10 });
  assert.deepEqual([said.error, said.tooBig, said.blob, calls, cancelled], ["over 10 bytes", true, undefined, 1, 1]);
  // no length given: refused once the read passes the cap, the rest never read
  calls = 0; cancelled = 0;
  const grew = await fetchFile(`${CDN}/a`, { fetchFn: async () => { calls++; return new Response(streamed(40, () => cancelled++)); }, wait: 0, maxBytes: 10 });
  assert.deepEqual([grew.error, grew.tooBig, calls, cancelled], ["over 10 bytes", true, 1, 1]);
  // exactly the cap is kept
  const fits = await fetchFile(`${CDN}/a`, { fetchFn: async () => new Response(streamed(8, () => {})), wait: 0, maxBytes: 8 });
  assert.equal((await fits.blob.arrayBuffer()).byteLength, 8);
  assert.equal(fits.tooBig, undefined);
  // a compressed response's length is not the file's, so it isn't refused on it; the cap
  // still holds for what is read
  const gz = await fetchFile(`${CDN}/a`, { fetchFn: async () => new Response(streamed(4, () => {}), { headers: { "content-length": "100", "content-encoding": "gzip" } }), wait: 0, tries: 1, maxBytes: 10 });
  assert.equal((await gz.blob.arrayBuffer()).byteLength, 4);
  const gzBig = await fetchFile(`${CDN}/a`, { fetchFn: async () => new Response(streamed(40, () => {}), { headers: { "content-encoding": "gzip" } }), wait: 0, tries: 1, maxBytes: 10 });
  assert.equal(gzBig.tooBig, true);
  // left out, there is no cap
  const open = await fetchFile(`${CDN}/a`, { fetchFn: async () => new Response(streamed(40, () => {})), wait: 0 });
  assert.equal((await open.blob.arrayBuffer()).byteLength, 40);
});

test("a download that stalls is dropped after the idle time, and the build goes on", async () => {
  const stalls = async (url, { signal }) => new Response(new ReadableStream({
    start(c) {
      c.enqueue(new TextEncoder().encode("par"));
      signal.addEventListener("abort", () => c.error(signal.reason));
    },
  }));
  const t = Date.now();
  const r = await fetchFile(`${CDN}/a`, { fetchFn: stalls, wait: 0, tries: 2, idle: 100 });
  assert.equal(r.error, "nothing received for 0.1 s");
  assert.ok(Date.now() - t < 2000);
});

test("a stop cuts a retry's back-off short and drops the try in flight", async () => {
  // stopped during the back-off after a 503: no second try, and no 3 s wait
  let calls = 0;
  const halt = new AbortController();
  const t = Date.now();
  const backingOff = fetchFile(`${CDN}/a`, { fetchFn: async () => { calls++; return new Response("", { status: 503 }); },
    wait: 3000, signal: halt.signal });
  await new Promise((r) => setTimeout(r, 20));
  halt.abort();
  assert.deepEqual(await backingOff, { stopped: true });
  assert.equal(calls, 1);
  assert.ok(Date.now() - t < 1000, `took ${Date.now() - t} ms`);
  // stopped mid-download: the fetch's own signal is aborted, and the answer is the stop,
  // not the download's error
  const halt2 = new AbortController();
  let seen;
  const hangs = async (url, { signal }) => {
    seen = signal;
    return new Response(new ReadableStream({ start(c) { signal.addEventListener("abort", () => c.error(signal.reason)); } }));
  };
  const reading = fetchFile(`${CDN}/a`, { fetchFn: hangs, wait: 3000, signal: halt2.signal });
  await new Promise((r) => setTimeout(r, 20));
  halt2.abort();
  assert.deepEqual(await reading, { stopped: true });
  assert.equal(seen.aborted, true, "the try in flight was dropped");
  // a stop that came first: nothing is fetched at all
  calls = 0;
  assert.deepEqual(await fetchFile(`${CDN}/a`, { fetchFn: async () => { calls++; return new Response("ok"); }, signal: AbortSignal.abort() }),
    { stopped: true });
  assert.equal(calls, 0);
});

test("the zip holds the JSON, the page, the manifest and the files that came", async () => {
  const fetchFn = fakeFetch({ [`${CDN}/10/cat.png`]: "PNGDATA", [`${CDN}/11/gone.mp4`]: 404, [`${CDN}/12/f.ogg`]: "OGG" });
  const r = await build(exp(), { file: "discord-general-600.json", fetchFn, wait: 0, gap: 0 });
  assert.deepEqual(r.parts.map((p) => p.name), ["discord-general-600.zip"]);
  assert.equal(r.saved, 2);
  assert.deepEqual(r.failed.map((f) => [f.filename, f.error]), [["gone.mp4", "link expired or gone (HTTP 404)"],
    ["evil.png", "not a Discord attachment link"]]);
  const [files] = await unzip(r.parts);
  // small saves pack as they always did: page, manifest, then the files
  assert.deepEqual(Object.keys(files), ["discord-general-600.json", "index.html", "discord-attachments.json",
    "discord-attachments/2021-01-01_10_0_cat_pic.png", "discord-attachments/2021-01-02_12_f0_0_f.ogg"]);
  assert.equal(files["discord-attachments/2021-01-01_10_0_cat_pic.png"], "PNGDATA");
  assert.equal(JSON.parse(files["discord-general-600.json"]).messages.length, 3);
  const manifest = JSON.parse(files["discord-attachments.json"]);
  assert.deepEqual(manifest[0], { message_id: "10", filename: "cat pic.png", file: "2021-01-01_10_0_cat_pic.png" });
  assert.deepEqual(manifest[3], { message_id: "12", filename: "f.ogg", file: "2021-01-02_12_f0_0_f.ogg", forwarded: 0 });
  assert.equal(manifest[1].error, "link expired or gone (HTTP 404)");
  assert.ok(!JSON.stringify(manifest).includes("ex=1"), "no signed links in the manifest");
});

test("without attachments, nothing is fetched and the page says so", async () => {
  const r = await build(exp(), { file: "x.json", attachments: false, fetchFn: () => assert.fail("fetched") });
  const [files] = await unzip(r.parts);
  assert.deepEqual(Object.keys(files), ["x.json", "index.html"]);
  assert.match(files["index.html"], /saving attachments was turned off/);
});

test("a streamed page names the manifest as its failure list; a small save's page does not", () => {
  assert.ok(render(exp(), [], { timeZone: "UTC", streamed: true }).includes("files missing here are listed in discord-attachments.json"));
  assert.ok(!render(exp(), [], { timeZone: "UTC" }).includes("files missing here are listed"));
});

test("past the part limit the save comes in numbered parts, the page in the first", async () => {
  const big = "x".repeat(40000);
  const fetchFn = fakeFetch({ [`${CDN}/10/cat.png`]: big, [`${CDN}/11/gone.mp4`]: big, [`${CDN}/12/f.ogg`]: big });
  const r = await build(exp(), { file: "d.json", fetchFn, wait: 0, gap: 0, partLimit: 60000 });
  assert.deepEqual(r.parts.map((p) => p.name), ["d-part1-of-3.zip", "d-part2-of-3.zip", "d-part3-of-3.zip"]);
  const parts = await unzip(r.parts);
  assert.ok("index.html" in parts[0]);
  assert.equal(parts.flatMap((p) => Object.keys(p)).filter((n) => n.startsWith("discord-attachments/")).length, 3);
  // each part is numbered, and each file names the part it went into (the export tab
  // counts a file as saved only once that part is)
  assert.deepEqual(r.parts.map((p) => p.index), [1, 2, 3]);
  const packed = r.records.filter((m) => !m.error);
  assert.equal(packed.length, 3);
  for (const rec of packed) {
    assert.ok(`${FOLDER}/${rec.file}` in parts[rec.part - 1], `${rec.file} is in part ${rec.part}`);
  }
  assert.ok(r.records.filter((m) => m.error).every((m) => m.part === undefined), "a file not fetched is in no part");
});

test("streamed, the text part goes out first and the attachment parts follow, one part at a time", async () => {
  const big = "x".repeat(40000);
  const fetchFn = fakeFetch({ [`${CDN}/10/cat.png`]: big, [`${CDN}/11/gone.mp4`]: big, [`${CDN}/12/f.ogg`]: big });
  const blobs = [], handed = [];
  const r = await build(exp(), { file: "d.json", fetchFn, wait: 0, gap: 0, partLimit: 60000,
    onPart: async (p) => { blobs.push(p.blob); handed.push(p); } });
  // the total isn't known while streaming, so names carry only the part number; the
  // manifest comes last, in its own small part
  assert.deepEqual(r.parts.map((p) => [p.name, p.index]),
    [["d-part1.zip", 1], ["d-part2.zip", 2], ["d-part3.zip", 3], ["d-part4.zip", 4], ["d-part5.zip", 5]]);
  assert.ok(r.parts.every((p) => !("blob" in p)));
  const [text, catPart, gonePart, oggPart, manifestPart] = await unzip(blobs.map((blob) => ({ blob })));
  assert.deepEqual(Object.keys(text), ["d.json", "index.html"]);
  for (const p of [catPart, gonePart, oggPart])
    assert.ok(Object.keys(p).length === 1 && Object.keys(p)[0].startsWith("discord-attachments/"),
      "each attachment part holds one file, whichever order the fetches finished in");
  assert.deepEqual(Object.keys(manifestPart), ["discord-attachments.json"]);
  assert.equal(r.saved, 3);
  assert.equal(r.leftBehind, 0);
});

test("when the last attachment part fails, nothing is left behind: retrying that part completes the save", async () => {
  const big = "x".repeat(40000);
  const fetchFn = fakeFetch({ [`${CDN}/10/cat.png`]: big, [`${CDN}/11/gone.mp4`]: big, [`${CDN}/12/f.ogg`]: big });
  const r = await build(exp(), { file: "d.json", fetchFn, wait: 0, gap: 0, partLimit: 60000,
    onPart: async (p) => p.index !== 4 });
  assert.deepEqual(r.parts.map((p) => p.index), [1, 2, 3, 4, 5]);
  assert.equal(r.records.filter((m) => (m.error || "").startsWith("saved into part 4")).length, 1);
  assert.equal(r.leftBehind, 0);
});

test("streamed with nothing fetched (every link gone), the text and the manifest still come out", async () => {
  const fetchFn = fakeFetch({ [`${CDN}/10/cat.png`]: 404, [`${CDN}/11/gone.mp4`]: 404, [`${CDN}/12/f.ogg`]: 404 });
  const blobs = [], handed = [];
  const r = await build(exp(), { file: "d.json", fetchFn, wait: 0, gap: 0, partLimit: 60000,
    onPart: async (p) => { blobs.push(p.blob); handed.push(p); } });
  assert.deepEqual(r.parts.map((p) => p.name), ["d-part1.zip", "d-part2.zip"]);
  const [text, manifestPart] = await unzip(blobs.map((blob) => ({ blob })));
  assert.deepEqual(Object.keys(text), ["d.json", "index.html"]);
  assert.deepEqual(Object.keys(manifestPart), ["discord-attachments.json"]);
  assert.equal(r.saved, 0);
});

test("a handed-off part's blob is released once its download is done, mid-build", async () => {
  const big = "x".repeat(40000);
  const fetchFn = fakeFetch({ [`${CDN}/10/cat.png`]: big, [`${CDN}/11/gone.mp4`]: big, [`${CDN}/12/f.ogg`]: big });
  const handed = [];
  let seenReleased = null;
  const r = await build(exp(), { file: "d.json", fetchFn, wait: 0, gap: 0, partLimit: 60000,
    onPart: async (p) => {
      // while part 3's download runs, parts 1 and 2 must already be out of the build's hands
      if (p.index === 3) seenReleased = handed[0].blob === null && handed[1].blob === null;
      handed.push(p);
    } });
  assert.equal(seenReleased, true, "earlier parts were released while a later one downloaded");
  assert.ok(handed.every((p) => p.blob === null));
  assert.ok(r.parts.every((p) => !("blob" in p)));
});

test("onPart false stops the save: nothing downloads after the failed part, the manifest lists the rest", async () => {
  const big = "x".repeat(40000);
  const fetchFn = fakeFetch({ [`${CDN}/10/cat.png`]: big, [`${CDN}/11/gone.mp4`]: big, [`${CDN}/12/f.ogg`]: big });
  const blobs = [], handed = [];
  // three fetches in flight when part 2 fails: the counts below are for that timing
  const r = await build(exp(), { file: "d.json", fetchFn, wait: 0, gap: 0, concurrency: 3, partLimit: 60000,
    onPart: async (p) => { blobs.push(p.blob); handed.push(p); return p.index !== 2; } });
  // part 1 (text) + part 2 (the failed one) + the manifest part; the half-filled part is
  // discarded, so nothing after part 2 comes out — and part 3 is the manifest, not files
  assert.deepEqual(r.parts.map((p) => [p.name, p.index]),
    [["d-part1.zip", 1], ["d-part2.zip", 2], ["d-part3.zip", 3]]);
  const [text, , manifestPart] = await unzip(blobs.map((blob) => ({ blob })));
  assert.deepEqual(Object.keys(text), ["d.json", "index.html"]);
  assert.deepEqual(Object.keys(manifestPart), ["discord-attachments.json"]);
  const manifest = JSON.parse(manifestPart["discord-attachments.json"]);
  // zipcheck reads zip contents as latin-1, so the em-dashes in the markers arrive
  // mangled; the ASCII prefixes pin them
  const inFailedPart = manifest.filter((m) => (m.error || "").startsWith("saved into part 2"));
  assert.equal(inFailedPart.length, 1, "the failed part's file is named by part");
  const unsaved = manifest.filter((m) => (m.error || "").startsWith("not saved"));
  assert.equal(unsaved.length, 2, "everything not in a downloaded part is listed unsaved");
  assert.equal(r.saved, 0);
  assert.equal(r.failed.length, 4);
  assert.equal(r.userStopped, false, "a refused part's stop is not the user's (review #363 r3)");
});

test("a fetch in flight when the save stops still counts as failed", async () => {
  const big = "x".repeat(40000);
  let release404;
  const slow404 = new Promise((r) => { release404 = r; });
  const fetchFn = async (url) => {
    const u = url.split("?")[0];
    if (u === `${CDN}/11/gone.mp4`) { await slow404; return new Response("", { status: 404 }); }
    const v = { [`${CDN}/10/cat.png`]: big, [`${CDN}/12/f.ogg`]: big }[u];
    if (v === undefined) throw new TypeError("Failed to fetch");
    return new Response(v, { status: 200, headers: { "content-length": String(Buffer.byteLength(v)) } });
  };
  const blobs = [];
  const r = await build(exp(), { file: "d.json", fetchFn, wait: 0, gap: 0, partLimit: 60000,
    onPart: async (p) => {
      blobs.push(p.blob);
      if (p.index !== 2) return true;
      // gone's 404 must land after the stop: release it here, with no await before
      // the false comes back, so the stop is already set when the fetch resumes
      release404();
      return false;
    } });
  // cat alone is packed into part 2, whose download failed and stopped the save; f.ogg's
  // add is what seals part 2, so f.ogg sits in the half-filled part 3 that the stop
  // discards; gone's 404 lands after that stop and must still count as failed; evil
  // can't be fetched. The manifest still goes out and names every file's fate.
  assert.equal(r.saved, 0);
  assert.equal(r.failed.length, 4);
  assert.equal(r.records.find((m) => m.filename === "gone.mp4").error, "link expired or gone (HTTP 404)");
  // records are in-process, so unlike the unzipped-manifest asserts below these can
  // pin the full strings, em-dashes included
  assert.equal(r.records.find((m) => m.filename === "cat pic.png").error,
    "saved into part 2, which didn't finish downloading — retry part 2 in the export tab if it's still open, otherwise save again to get this file");
  assert.equal(r.records.find((m) => m.filename === "cat pic.png").failedPart, 2);
  assert.equal(r.records.find((m) => m.filename === "f.ogg").error, "not saved — the save stopped early");
  assert.equal(r.records.find((m) => m.filename === "f.ogg").failedPart, undefined, "in no part at all");
  // f.ogg is in no part, so retrying part 2 can't complete this save
  assert.equal(r.leftBehind, 1);
  assert.deepEqual(r.parts.map((p) => [p.name, p.index]),
    [["d-part1.zip", 1], ["d-part2.zip", 2], ["d-part3.zip", 3]]);
  const [text, , manifestPart] = await unzip(blobs.map((blob) => ({ blob })));
  assert.deepEqual(Object.keys(text), ["d.json", "index.html"]);
  assert.deepEqual(Object.keys(manifestPart), ["discord-attachments.json"]);
  const manifest = JSON.parse(manifestPart["discord-attachments.json"]);
  // zipcheck reads zip contents as latin-1, so the em-dashes in the markers arrive
  // mangled; the ASCII prefixes pin them
  const inFailedPart = manifest.filter((m) => (m.error || "").startsWith("saved into part 2"));
  assert.equal(inFailedPart.length, 1, "the failed part's file is named by part");
  assert.ok(manifest.every((m) => !("failedPart" in m)), "the manifest says it in words only");
  const unsaved = manifest.filter((m) => (m.error || "").startsWith("not saved"));
  assert.equal(unsaved.length, 1, "the file that triggered the seal sat in the discarded half-filled part");
});

test("streamed hand-offs gate the fetches: a failing worker waits, it does not churn on", async () => {
  const big = "x".repeat(40000);
  let fetches = 0;
  const table = { [`${CDN}/1/f.png`]: big, [`${CDN}/2/f.png`]: big };
  const fetchFn = async (url) => {
    fetches++;
    const v = table[url.split("?")[0]];
    if (v === undefined) return new Response("", { status: 404 });
    return new Response(v, { status: 200, headers: { "content-length": String(Buffer.byteLength(v)) } });
  };
  // f1 and f2 fill part 2; every record after is a 404, and a worker holding one skips the
  // post-add drain — only the top-of-loop gate stops it from churning through the rest
  // while part 2's download is held
  const many = exp();
  many.messages = Array.from({ length: 30 }, (_, k) => ({ id: String(k + 1),
    datetime: `2021-01-01T10:${String(k).padStart(2, "0")}:00.000Z`,
    attachments: [{ filename: `f${k + 1}.png`, url: `${CDN}/${k + 1}/f.png` }] }));
  let release;
  const gate = new Promise((r) => { release = r; });
  let reachedGate;
  const reached = new Promise((r) => { reachedGate = r; });
  const building = build(many, { file: "d.json", fetchFn, wait: 0, gap: 0, partLimit: 60000,
    onPart: async (p) => { if (p.index === 2) { reachedGate(); await gate; } } });
  await reached;   // part 2 sealed and its hand-off is gated
  // the initial workers (two by default), plus the handful one may have churned before the gate
  // landed; ungated, the 404 workers would run through all 30 records
  assert.ok(fetches <= 10, `fetches stalled near the initial workers (got ${fetches})`);
  release();
  await building;
});

test("streamed gate: a worker waking at the gate after others claimed the last record stops cleanly", async () => {
  const four = exp();
  four.messages = Array.from({ length: 4 }, (_, k) => ({
    id: String(k + 1),
    datetime: `2021-01-01T10:0${k}:00.000Z`,
    attachments: [{ filename: `f${k + 1}.bin`, url: `${CDN}/${k + 1}/f.bin` }],
  }));
  const payload = "x".repeat(15000);
  const blobs = [];
  const r = await build(four, {
    file: "d.json",
    partLimit: 20000,
    concurrency: 3,
    wait: 0, gap: 0,
    fetchFn: async () => new Response(payload, { status: 200, headers: { "content-length": "15000" } }),
    onPart: async (p) => {
      blobs.push(p.blob);
      await new Promise((res) => setTimeout(res, 20));
    },
  });
  assert.equal(r.saved, 4);
  assert.equal(r.failed.length, 0);
  const lastPart = (await unzip([{ blob: blobs[blobs.length - 1] }]))[0];
  assert.deepEqual(Object.keys(lastPart), ["discord-attachments.json"]);
});

test("a dead link answering while a part downloads parks its worker at the gate; the save still finishes", async () => {
  const five = exp();
  five.messages = Array.from({ length: 5 }, (_, k) => ({
    id: String(k + 1),
    datetime: `2021-01-01T10:0${k}:00.000Z`,
    attachments: [{ filename: `f${k + 1}.bin`, url: `${CDN}/${k + 1}/f.bin` }],
  }));
  const payload = "x".repeat(15000);
  // every fetch answers when the test says, and part 2's download is held until the test
  // lets it go, so the steps below happen in this order whatever the machine's speed
  const answer = {}, asked = [];
  const fetchFn = (url) => {
    const k = Number(url.split("/")[5]);
    asked.push(k);
    return new Promise((res) => { answer[k] = res; });
  };
  const ok = (k) => answer[k](new Response(payload, { status: 200, headers: { "content-length": "15000" } }));
  const dead = (k) => answer[k](new Response("", { status: 403 }));
  let letPart2Go;
  const part2Held = new Promise((res) => { letPart2Go = res; });
  const names = [];
  let fetched = 0, packed = 0;
  const building = build(five, {
    file: "d.json",
    partLimit: 20000,
    concurrency: 3,
    wait: 0, gap: 0,
    fetchFn,
    onProgress: ({ phase, done }) => { if (phase === "fetch") fetched = done; else packed = done; },
    onPart: async (p) => {
      names.push(p.name);
      if (p.index === 2) await part2Held;
    },
  });
  // the build's own steps run on promise callbacks; this waits them out, never a clock
  const until = async (cond, what) => {
    for (let i = 0; i < 1000 && !cond(); i++) await new Promise((res) => setImmediate(res));
    assert.ok(cond(), `never got to: ${what}`);
  };
  await until(() => asked.length === 3, "three workers fetching");
  ok(1);
  await until(() => asked.includes(4), "file 1 packed, its worker on to file 4");
  ok(2);   // file 2 doesn't fit beside file 1: part 2 seals, and its download is held
  await until(() => names.length === 2, "part 2 handed over");
  dead(3); // the dead link skips the packing path, so its worker goes straight to the gate
  // the count and the gate come in one step, so once file 3 is counted its worker is parked
  await until(() => fetched === 2, "file 3 counted");
  assert.deepEqual(asked, [1, 2, 3, 4], "parked at the gate with file 5 still unclaimed");
  ok(4);   // file 4 seals file 2's part behind part 2's held download
  await until(() => packed === 3, "file 4 packed");
  letPart2Go();
  await until(() => asked.length === 5, "file 5 claimed once the gate opens");
  ok(5);
  const r = await building;
  assert.equal(r.saved, 4);
  assert.deepEqual(r.failed.map((rec) => [rec.filename, rec.error]), [["f3.bin", "link expired or gone (HTTP 403)"]]);
  assert.deepEqual(names, r.parts.map((p) => p.name));
  assert.equal(r.leftBehind, 0);
});

test("streamed build records a duplicate zip entry name on that record instead of rejecting the build", async () => {
  const dup = exp();
  dup.messages = [
    { id: "10", datetime: "2021-01-01T10:00:00.000Z", attachments: [{ filename: "same.png", url: `${CDN}/10/same.png` }] },
    { id: "10", datetime: "2021-01-01T10:00:00.000Z", attachments: [{ filename: "same.png", url: `${CDN}/10/same.png` }] },
  ];
  const blobs = [];
  const r = await build(dup, {
    file: "d.json",
    fetchFn: fakeFetch({ [`${CDN}/10/same.png`]: "PNGDATA" }),
    wait: 0, gap: 0,
    onPart: async (p) => { blobs.push(p.blob); },
  });
  assert.equal(r.saved, 1);
  assert.equal(r.failed.length, 1);
  const bad = r.records.filter((rec) => (rec.error || "").startsWith("couldn't be added to the zip:"));
  assert.equal(bad.length, 1);
  const lastPart = (await unzip([{ blob: blobs[blobs.length - 1] }]))[0];
  assert.deepEqual(Object.keys(lastPart), ["discord-attachments.json"]);
});

test("the page escapes what people wrote and shows Discord's markup readably", () => {
  const records = attachmentList(exp());
  records[1].error = "link expired or gone (HTTP 404)";
  // a custom emoji with no record of its picture, as in a save made without attachments
  const e = exp();
  e.messages[0].text += " <:wave:123>";
  const html = render(e, records, { timeZone: "UTC" });
  assert.ok(!html.includes("<script>x</script>") && html.includes("&lt;script&gt;x&lt;/script&gt;"));
  assert.ok(html.includes("<title>general · Test &lt;Server&gt;</title>"));
  assert.ok(html.includes('<a href="https://example.com/a?b=1&amp;c=2">https://example.com/a?b=1&amp;c=2</a>).'));
  assert.ok(html.includes('<span class="mention">@Al</span>'));
  assert.ok(html.includes("<code>code &lt;b&gt;</code>"));
  assert.ok(html.includes('<span class="emoji">:wave:</span>'));
  assert.ok(html.includes("<pre>let a = &#39;&lt;i&gt;&#39;;\n</pre>"));
  assert.ok(html.includes('<img loading="lazy" src="discord-attachments/2021-01-01_10_0_cat_pic.png" alt="cat pic.png">'));
  assert.ok(html.includes("gone.mp4 <em>(not saved: link expired or gone (HTTP 404))</em>"));
  assert.ok(html.includes('<a class="reply" href="#m10">↪ Al: hi'));
  assert.ok(html.includes('<div class="f-label">Forwarded</div>fwd text'));
  assert.ok(html.includes('<audio controls preload="metadata" src="discord-attachments/2021-01-02_12_f0_0_f.ogg">'));
  assert.ok(html.includes("(edited)"));
  assert.ok(html.includes("Friday, January 1, 2021") && html.includes("Saturday, January 2, 2021"));
  assert.match(html, /The start of the conversation was not reached/);
  assert.match(html, /1 group of blocked or ignored messages would not open/);
  assert.match(html, /1 attachment could not be saved\./);
  // a count of one takes "was", more take "were" (TASK-64)
  const singles = exp();
  singles.forwards_without_snapshot = 1;
  singles.messages[0].from_dom = true;
  const singlesHtml = render(singles, [], { timeZone: "UTC" });
  assert.match(singlesHtml, /1 message was saved from the page's text only/);
  assert.match(singlesHtml, /1 forwarded message was saved without what was forwarded/);
  singles.forwards_without_snapshot = 2;
  singles.messages[1].from_dom = true;
  const pluralsHtml = render(singles, [], { timeZone: "UTC" });
  assert.match(pluralsHtml, /2 messages were saved from the page's text only/);
  assert.match(pluralsHtml, /2 forwarded messages were saved without what was forwarded/);
  // only web addresses are links; a wiki address keeps its closing parenthesis
  const odd = exp();
  odd.messages[0].text = "see https://en.wikipedia.org/wiki/Foo_(bar), ok";
  odd.messages[1].embeds = [{ title: "Click", url: "javascript:alert(1)", image: "data:text/html,x" }];
  const oddHtml = render(odd, [], { timeZone: "UTC" });
  assert.ok(oddHtml.includes('<a href="https://en.wikipedia.org/wiki/Foo_(bar)">https://en.wikipedia.org/wiki/Foo_(bar)</a>, ok'));
  assert.ok(!/href="(javascript|data):/i.test(oddHtml));
  assert.ok(oddHtml.includes('<div class="e-title">Click</div>'));
  // nothing on the page reaches out to the web by itself: no remote src
  assert.ok(![...html.matchAll(/\ssrc="([^"]+)"/g)].some(([, s]) => /^https?:/.test(s)));
});

test("the page renders Discord's markdown subset while keeping code and edge cases literal", () => {
  const d = exp();
  d.messages = [
    {
      id: "20", datetime: "2021-01-01T10:00:00.000Z", author: "Alice", author_id: "1",
      text: "a **bold** *star* _under_ __line__ ~~strike~~ ***both*** ||<secret> *ok*|| snake_case_name **unclosed `*not italic*`",
      attachments: [], embeds: [],
    },
    {
      id: "21", datetime: "2021-01-01T10:01:00.000Z", author: "Bob", author_id: "2",
      text: [
        "# Head 1",
        "## Head 2",
        "### Head 3",
        "-# tiny note",
        "> quoted **bold**",
        "> second line",
        "- item a",
        "  - nested b",
        "1. first",
        "  1. sub first",
        ">>> rest of",
        "the message",
      ].join("\n"),
      attachments: [], embeds: [],
    },
  ];
  const html = render(d, [], { timeZone: "UTC" });
  assert.ok(html.includes("<strong>bold</strong>"));
  assert.ok(html.includes("<em>star</em>") && html.includes("<em>under</em>"));
  assert.ok(html.includes("<u>line</u>") && html.includes("<s>strike</s>"));
  assert.ok(html.includes("<strong><em>both</em></strong>"));
  assert.ok(html.includes('<span class="spoiler" onclick="this.classList.add(\'open\')">&lt;secret&gt; <em>ok</em></span>'));
  assert.ok(html.includes("snake_case_name **unclosed <code>*not italic*</code>"));
  assert.ok(html.includes('<h3 class="md-h1">Head 1</h3>'));
  assert.ok(html.includes('<h4 class="md-h2">Head 2</h4>'));
  assert.ok(html.includes('<h5 class="md-h3">Head 3</h5>'));
  assert.ok(html.includes('<div class="md-sub">tiny note</div>'));
  assert.ok(html.includes('<blockquote class="md-quote">quoted <strong>bold</strong><br>second line</blockquote>'));
  assert.ok(html.includes("<ul><li>item a<ul><li>nested b</li></ul></li></ul>"));
  assert.ok(html.includes("<ol><li>first<ol><li>sub first</li></ol></li></ol>"));
  assert.ok(html.includes('<blockquote class="md-quote">rest of<br>the message</blockquote>'));
  assert.ok(![...html.matchAll(/\ssrc="([^"]+)"/g)].some(([, s]) => /^https?:/.test(s)));
});

test("review follow-ups: sentinels, unclosed fences, bold links, CRLF, list type switch", () => {
  const d = exp();
  const one = (text) => {
    d.messages = [{ id: "30", datetime: "2021-01-01T10:00:00.000Z", author: "A", author_id: "1", text, attachments: [], embeds: [] }];
    return render(d, [], { timeZone: "UTC" });
  };
  // U+0001/U+0002 are internal placeholders; a message's own ones are stripped, never restored
  const sent = one("a \x01 42 \x02 b");
  assert.ok(sent.includes("a  42  b") && !sent.includes("undefined"));
  // an unclosed fence is closed, its tail stays code
  const unclosed = one("```js\nlet a = 1;\n# not a heading");
  assert.ok(unclosed.includes("# not a heading</pre>") && !unclosed.includes('<h3 class="md-h1">'));
  // bold around a link: the closers are trimmed off the URL and pair with the opener
  const boldLink = one("**see https://example.com/x**");
  assert.ok(boldLink.includes('<strong>see <a href="https://example.com/x">https://example.com/x</a></strong>'));
  // CRLF line endings break lines like LF ones
  assert.ok(one("# Head\r\nnext").includes('<h3 class="md-h1">Head</h3>'));
  // a ul switching to an ol at the same level makes sibling lists, not nesting
  assert.ok(one("- a\n1. b").includes("<ul><li>a</li></ul><ol><li>b</li></ol>"));
});

test("ordered list start numbers, backslash escapes, backtick-bounded URLs, single-line fences and escaped note counts", () => {
  const d = exp();
  const one = (text) => {
    d.messages = [{ id: "30", datetime: "2021-01-01T10:00:00.000Z", author: "A", author_id: "1", text, attachments: [], embeds: [] }];
    return render(d, [], { timeZone: "UTC" });
  };
  assert.ok(one("1998. what a year").includes('<div class="text"><ol start="1998"><li>what a year</li></ol></div>'));
  assert.ok(one("3. three\n4. four").includes('<div class="text"><ol start="3"><li>three</li><li>four</li></ol></div>'));
  assert.ok(one("1. a").includes('<div class="text"><ol><li>a</li></ol></div>'));
  assert.ok(one("0. a").includes('<div class="text"><ol start="0"><li>a</li></ol></div>'));
  assert.ok(one("- a\n  2. b").includes("<ul><li>a<ol start=\"2\"><li>b</li></ol></li></ul>"));
  assert.ok(one("- a\n2. b").includes("<ul><li>a</li></ul><ol start=\"2\"><li>b</li></ol>"));
  assert.ok(one("\\*x\\*").includes('<div class="text">*x*</div>'));
  assert.ok(one("\\_x\\_").includes('<div class="text">_x_</div>'));
  assert.ok(one("\\||s\\||").includes('<div class="text">||s||</div>'));
  assert.ok(one("\\\\").includes('<div class="text">\\</div>'));
  assert.ok(one("C:\\Users").includes('<div class="text">C:\\Users</div>'));
  assert.ok(one("`\\*`").includes('<div class="text"><code>\\*</code></div>'));
  assert.ok(one("see https://x.com/a`b`").includes('<div class="text">see <a href="https://x.com/a">https://x.com/a</a><code>b</code></div>'));
  assert.ok(one("```hello\n```").includes('<div class="text"><pre>hello\n</pre></div>'));
  assert.ok(one("```hello\nworld```").includes('<div class="text"><pre>world</pre></div>'));
  const notesExp = exp();
  notesExp.hidden_groups = { not_opened: "<b>1</b>" };
  notesExp.forwards_without_snapshot = "<script>2</script>";
  const notesHtml = render(notesExp, [], { timeZone: "UTC" });
  assert.ok(notesHtml.includes("&lt;b&gt;1&lt;/b&gt; groups") && !notesHtml.includes("<b>1</b>"));
  assert.ok(notesHtml.includes("&lt;script&gt;2&lt;/script&gt; forwarded") && !notesHtml.includes("<script>2</script>"));
});

test("attachments are fetched two at a time by default, each worker resting between files", async (t) => {
  // A fake clock, advanced a millisecond at a time: the two workers run in lockstep (their
  // rests end on the same tick), so each claims its next file before either finishes one.
  // On a real clock a slipped timer can leave one worker finishing f5 while f6 is still
  // unclaimed: it starts a legitimate fifth rest, the other worker takes f6, and it finds
  // nothing left to fetch, so an exact count would be flaky.
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const six = exp();
  six.messages = Array.from({ length: 6 }, (_, k) => ({
    id: String(k + 1), datetime: `2021-01-01T10:0${k}:00.000Z`,
    attachments: [{ filename: `f${k + 1}.bin`, url: `${CDN}/${k + 1}/f.bin` }],
  }));
  let inFlight = 0, most = 0;
  const starts = [];
  const fetchFn = async () => {
    starts.push(Date.now());
    most = Math.max(most, ++inFlight);
    await new Promise((r) => setTimeout(r, 5));
    inFlight--;
    return new Response("data", { status: 200 });
  };
  const rests = [];
  let settled = false;
  const run = build(six, { file: "d.json", fetchFn, wait: 0, gap: () => { rests.push(1); return 40; } })
    .finally(() => { settled = true; });
  // a real setImmediate lets the pending promise work run before each tick. This assumes
  // the fetch path is microtask-only between timers: a macrotask hop added to it (a
  // setImmediate, blob.arrayBuffer(), real I/O) shifts the offsets below by 1 ms a hop,
  // and the exact offsets then fail every run, not flakily
  for (let ms = 0; !settled && ms < 1000; ms++) {
    await new Promise((resolve) => setImmediate(resolve));
    t.mock.timers.tick(1);
  }
  assert.ok(settled, "the build did not settle within 1000 fake ms");
  const r = await run;
  assert.equal(r.failed.length, 0);
  assert.equal(most, 2);
  // a rest before every file but each worker's first: 6 files, 2 workers
  assert.equal(rests.length, 4);
  // the pairs start one fetch (5 ms) plus one rest (40 ms) apart
  assert.deepEqual(starts.map((s) => s - starts[0]), [0, 0, 45, 45, 90, 90]);
});

test("a worker that finishes while the last file is still unclaimed rests, then finds nothing left", async (t) => {
  // The interleaving the lockstep test above rules out: staggered fetches (5 and 7 ms,
  // f5 only 1 ms) let worker 1 finish f5 at 91 ms while f6 is still unclaimed. It starts
  // a fifth rest; worker 2 claims f6 at 94 ms; worker 1 wakes to nothing and stops.
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const six = exp();
  six.messages = Array.from({ length: 6 }, (_, k) => ({
    id: String(k + 1), datetime: `2021-01-01T10:0${k}:00.000Z`,
    attachments: [{ filename: `f${k + 1}.bin`, url: `${CDN}/${k + 1}/f.bin` }],
  }));
  const took = { 1: 5, 2: 7, 3: 5, 4: 7, 5: 1, 6: 7 };
  const starts = [];
  const fetchFn = async (url) => {
    const k = Number(url.split("/")[5]);
    starts.push([k, Date.now()]);
    await new Promise((r) => setTimeout(r, took[k]));
    return new Response("data", { status: 200 });
  };
  const rests = [];
  let settled = false;
  const run = build(six, { file: "d.json", fetchFn, wait: 0, gap: () => { rests.push(Date.now()); return 40; } })
    .finally(() => { settled = true; });
  // the same drive loop as the lockstep test, with the same microtask-only assumption
  for (let ms = 0; !settled && ms < 1000; ms++) {
    await new Promise((resolve) => setImmediate(resolve));
    t.mock.timers.tick(1);
  }
  assert.ok(settled, "the build did not settle within 1000 fake ms");
  const r = await run;
  assert.equal(r.failed.length, 0);
  const t0 = starts[0][1];
  assert.deepEqual(starts.map(([k, at]) => [k, at - t0]), [[1, 0], [2, 0], [3, 45], [4, 47], [5, 90], [6, 94]],
    "six fetches, each file once: no seventh after the fifth rest");
  assert.deepEqual(rests.map((at) => at - t0), [5, 7, 50, 54, 91], "the fifth rest starts as f5 ends, f6 unclaimed");
});

test("the default rest between files is 0.5-1 s", () => {
  for (let i = 0; i < 200; i++) {
    const ms = restBetweenFiles();
    assert.ok(ms >= 500 && ms < 1000, String(ms));
  }
});

test("with no gap given, a worker rests at least half a second between files", async () => {
  const two = exp();
  two.messages = [1, 2].map((k) => ({ id: String(k), datetime: `2021-01-01T10:0${k}:00.000Z`,
    attachments: [{ filename: `f${k}.bin`, url: `${CDN}/${k}/f.bin` }] }));
  const starts = [];
  const fetchFn = async () => { starts.push(Date.now()); return new Response("data", { status: 200 }); };
  const r = await build(two, { file: "d.json", fetchFn, wait: 0, concurrency: 1 });
  assert.equal(r.failed.length, 0);
  assert.ok(starts[1] - starts[0] >= 490, `second file started ${starts[1] - starts[0]} ms after the first`);
});

test("a worker that rests past the last file stops there: an odd count with two workers", async () => {
  const three = exp();
  three.messages = [1, 2, 3].map((k) => ({ id: String(k), datetime: `2021-01-01T10:0${k}:00.000Z`,
    attachments: [{ filename: `f${k}.bin`, url: `${CDN}/${k}/f.bin` }] }));
  let calls = 0;
  const fetchFn = async () => { calls++; return new Response("data", { status: 200 }); };
  const r = await build(three, { file: "d.json", fetchFn, wait: 0, gap: 20 });
  assert.equal(r.failed.length, 0);
  assert.equal(calls, 3);
});

test("a stop landing during a worker's rest: nothing more is fetched after it", async () => {
  const big = "x".repeat(40000);
  const four = exp();
  four.messages = [1, 2, 3, 4].map((k) => ({ id: String(k), datetime: `2021-01-01T10:0${k - 1}:00.000Z`,
    attachments: [{ filename: `f${k}.bin`, url: `${CDN}/${k}/f.bin` }] }));
  const fetched = [];
  const fetchFn = async (url) => {
    fetched.push(url.split("?")[0]);
    return new Response(big, { status: 200, headers: { "content-length": String(Buffer.byteLength(big)) } });
  };
  // both workers fetch in parallel; the second add is what seals part 2 (around the
  // first file), and its hand-off returns false. By then the other worker is inside its
  // post-add rest, so the stop lands mid-rest: it must wake, see the stop, and claim
  // nothing more. Its own file sits in the discarded half-filled part, so only the file
  // inside the handed part counts as saved.
  // The stop is checked in four places, each a backstop for the others: the worker's
  // while condition, the post-rest break, the streamed-gate break, and fetchFile's check
  // before each try. This pins the invariant (nothing is fetched once the stop has
  // landed), not any one line: killing all four reddens it, while killing the worker's
  // three, together or one at a time, stays green. fetchFile's check has its own tests.
  const handed = [];
  const r = await build(four, { file: "d.json", fetchFn, wait: 0, gap: 250, partLimit: 60000, concurrency: 2,
    onPart: async (p) => { handed.push(p.index); return p.index !== 2; } });
  assert.deepEqual(handed, [1, 2, 3], "text, the part whose hand-off stopped the save, then the manifest");
  assert.deepEqual(fetched.slice().sort(), [`${CDN}/1/f.bin`, `${CDN}/2/f.bin`],
    "only the first two files were fetched; the resting worker fetched no more");
  // which of the two fetched files sits in part 2 follows the add race; either way that
  // part's hand-off said false, so nothing counts as saved (as in the onPart-false test)
  assert.equal(r.saved, 0);
  assert.equal(r.failed.length, 4);
  assert.equal(r.leftBehind, 3);
  assert.equal(r.records.filter((m) => m.failedPart === 2).length, 1,
    "the file inside the refused part is named by part, retryable there");
  for (const name of ["f3.bin", "f4.bin"]) {
    assert.equal(r.records.find((m) => m.filename === name).error, "not saved — the save stopped early");
    assert.equal(r.records.find((m) => m.filename === name).failedPart, undefined, `${name} is in no part`);
  }
});

test("a stop landing while a worker sits in the part hand-off: nothing more is fetched after it", async () => {
  const big = "x".repeat(40000);
  const four = exp();
  four.messages = [1, 2, 3, 4].map((k) => ({ id: String(k), datetime: `2021-01-01T10:0${k - 1}:00.000Z`,
    attachments: [{ filename: `f${k}.bin`, url: `${CDN}/${k}/f.bin` }] }));
  const fetched = [];
  let releaseFirst, releasePart2;
  const firstHeld = new Promise((r) => { releaseFirst = r; });
  const part2Held = new Promise((r) => { releasePart2 = r; });
  let reachedPart2;
  const reached = new Promise((r) => { reachedPart2 = r; });
  const fetchFn = async (url) => {
    const u = url.split("?")[0];
    fetched.push(u);
    if (u === `${CDN}/1/f.bin`) await firstHeld;   // worker 1 parks in this fetch the whole time
    return new Response(big, { status: 200, headers: { "content-length": String(Buffer.byteLength(big)) } });
  };
  // gap 0 as a function, exercising that branch: no rests anywhere. Worker 1 parks in its
  // gated f1 fetch; worker 2 claims f2, whose add fills part 2, then claims f3, whose add
  // seals part 2 — and parks inside the held hand-off (the post-add drain), not the
  // streamed-gate loop: both workers' gate checks there run on an empty queue. Releasing
  // the hand-off lands the stop while worker 2 sits in drain(); only then f1 is released,
  // too late to be added. Neither worker may fetch f4. (The same four-layer note as the
  // rest test; with gap 0 the rest break never fires, and here both workers exit at the
  // while condition, with the gate break and fetchFile's check as backstops.)
  const handed = [];
  const building = build(four, { file: "d.json", fetchFn, wait: 0, gap: () => 0, partLimit: 60000, concurrency: 2,
    onPart: async (p) => {
      handed.push(p.index);
      if (p.index === 2) { reachedPart2(); await part2Held; return false; }
      return true;
    } });
  await reached;          // worker 2 is parked inside the held hand-off
  releasePart2();         // the hand-off says false: the stop lands while it is parked
  await new Promise((r) => setTimeout(r, 0));   // let the stop flush before f1 resolves
  releaseFirst();
  const r = await building;
  assert.deepEqual(handed, [1, 2, 3], "text, the refused part, then the manifest");
  assert.deepEqual(fetched.slice().sort(), [`${CDN}/1/f.bin`, `${CDN}/2/f.bin`, `${CDN}/3/f.bin`],
    "f4 was never fetched, least of all by the worker parked at the gate");
  assert.equal(r.saved, 0);
  assert.equal(r.failed.length, 4);
  assert.equal(r.leftBehind, 3);
  assert.equal(r.records.find((m) => m.filename === "f2.bin").failedPart, 2,
    "part 2 held f2 alone, and its refusal names it");
  for (const name of ["f1.bin", "f3.bin", "f4.bin"]) {
    assert.equal(r.records.find((m) => m.filename === name).error, "not saved — the save stopped early");
    assert.equal(r.records.find((m) => m.filename === name).failedPart, undefined, `${name} is in no part`);
  }
});

test("a stop reaches a worker retrying a 503: the manifest goes out without waiting the back-off", async () => {
  const big = "x".repeat(40000);
  const three = exp();
  three.messages = [1, 2, 3].map((k) => ({ id: String(k), datetime: `2021-01-01T10:0${k - 1}:00.000Z`,
    attachments: [{ filename: `f${k}.bin`, url: `${CDN}/${k}/f.bin` }] }));
  let busyTries = 0;
  const fetchFn = async (url) => {
    if (url.startsWith(`${CDN}/2/`)) { busyTries++; return new Response("", { status: 503 }); }
    return new Response(big, { status: 200, headers: { "content-length": String(Buffer.byteLength(big)) } });
  };
  // worker 1 takes f1 then f3, whose add seals part 2 (f1); part 2's hand-off says
  // false. Worker 2 is backing off from f2's 503 by then (3 s, then 6, 9, 12): the stop
  // must cut that short rather than hold the manifest for half a minute.
  const handed = [];
  const t = Date.now();
  const r = await build(three, { file: "d.json", fetchFn, wait: 3000, gap: 0, partLimit: 60000, concurrency: 2,
    onPart: async (p) => { handed.push(p.index); return p.index !== 2; } });
  assert.ok(Date.now() - t < 2000, `the build took ${Date.now() - t} ms`);
  assert.deepEqual(handed, [1, 2, 3], "text, the refused part, then the manifest");
  assert.equal(busyTries, 1, "no retry after the stop");
  const f2 = r.records.find((m) => m.filename === "f2.bin");
  assert.equal(f2.error, "not saved — the save stopped early", "the stop, not the 503, is why f2 is unsaved");
  assert.equal(r.leftBehind, 2, "f2 and f3 never got into a part");
});

test("the save's name keeps the collector's shape and stays short enough for its zip parts", () => {
  assert.equal(saveName("discord-general-123.json"), "discord-general-123.json");
  assert.equal(saveName("../etc/passwd"), "discord-export.json");
  assert.equal(saveName("discord-a b-1.json"), "discord-export.json");
  // a 100-character CJK thread name is ~300 bytes: cut on a character boundary
  const long = saveName(`discord-${"字".repeat(100)}-123456789012345678.json`);
  assert.match(long, /^discord-字+-123456789012345678\.json$/u);
  assert.ok(new TextEncoder().encode(long).length <= 200, long);
  // the longest part name the build makes from it still fits in 255 bytes
  assert.ok(new TextEncoder().encode(long.replace(/\.json$/, "-part99-of-99.zip")).length <= 255);
});

test("a Discord notice with nothing to show says what it is instead of an empty bubble", () => {
  const e = exp();
  e.messages = [{ ...e.messages[0], id: "900", text: "", attachments: [], embeds: [], edited: false, type: 7 }];
  const html = render(e, [], { timeZone: "UTC" });
  assert.match(html, /<div class="text"><em>a Discord notice \(type 7\): its wording isn't saved<\/em><\/div>/);
  // an ordinary empty message (0), a reply (19), a bot's command reply (20, 23) and a
  // thread starter (21) get no notice
  for (const type of [0, 19, 20, 21, 23, undefined]) {
    e.messages = [{ ...e.messages[0], text: "", attachments: [], embeds: [], type }];
    assert.doesNotMatch(render(e, [], { timeZone: "UTC" }), /a Discord notice/, String(type));
  }
  // nor does one that had something Discord's record of it didn't let us read
  e.messages = [{ ...e.messages[0], type: 7, embeds_unread: 1 }];
  assert.doesNotMatch(render(e, [], { timeZone: "UTC" }), /a Discord notice/);
});

test("the page shows reactions, stickers and polls in words, escaped, and a message of only those isn't bare", () => {
  const e = exp();
  const [m] = e.messages;
  const blank = { ...m, text: "", attachments: [], embeds: [], edited: false, reactions: [], stickers: [], poll: null };
  const answer = (over) => ({ text: null, votes: 0, me: false, ...over });
  e.messages = [
    { ...blank, id: "1", text: "hi", reactions: [{ emoji: "👍", count: 3, me: true }, { emoji: "<b>", emoji_id: "3", count: 1, me: true }, { emoji: null, emoji_id: "4", count: 2, me: false }] },
    { ...blank, id: "2", type: 7, stickers: [{ id: "7", name: "<i>Hi", format_type: 1 }] },
    { ...blank, id: "3", type: 7, poll: { question: "<u>Lunch?", multiple: true, ends: "2021-01-05T12:00:00.000Z", finalized: false,
      answers: [answer({ text: "Soup", emoji: "🍲", votes: 1, me: true }), answer({ text: "<s>", votes: 2 }), answer({ votes: null })] } },
    { ...blank, id: "4", reply_to: "2", text: "a" }, { ...blank, id: "5", reply_to: "3", text: "b" },
    { ...blank, id: "6", forward_of: { message_id: "9" }, forwarded: [{ text: "", attachments: [], embeds: [], stickers: [{ id: "8", name: "Passed on", format_type: 1 }] }] },
    { ...blank, id: "7", type: 7, reactions: [{ emoji: "👋", count: 1, me: false }] },
  ];
  const html = render(e, [], { timeZone: "UTC" });
  const row = (id) => html.slice(html.indexOf(`id="m${id}"`)).split('<div class="msg')[0];
  assert.ok(row(1).includes('<ul class="reactions" aria-label="Reactions"><li>👍 3 (including you)</li><li>:&lt;b&gt;: 1 (you)</li><li>unknown emoji 2</li></ul>'), row(1));
  assert.ok(row(2).includes('Sticker: &lt;i&gt;Hi <em>(picture not saved)</em>') && !row(2).includes("a Discord notice"), row(2));
  assert.ok(row(3).includes("&lt;u&gt;Lunch?") && !row(3).includes("a Discord notice"), row(3));
  assert.ok(row(3).includes("<li>🍲 Soup: 1 vote (you)</li><li>&lt;s&gt;: 2 votes</li><li>no text: votes not known</li>"), row(3));
  assert.match(row(3), /Not final when saved: set to close Jan 5, 2021, 12:00\sPM · more than one answer allowed/);
  assert.ok(row(4).includes("<em>sticker</em>") && row(5).includes("<em>poll</em>"));
  assert.ok(row(6).includes("Sticker: Passed on"));
  // who reacted, by the name each goes by there; a save that lacks names says so
  e.messages = [{ ...blank, id: "8", text: "x", reactions: [{ emoji: "👍", count: 4, me: true, by_more: 1, by: [
    { id: "1", username: "a", name: "A", nick: "<b>Nick" }, { id: "2", username: "b", name: "Bee", nick: null }, { id: "3", username: "c", name: null, nick: null }] }] }];
  e.reactor_names = { not_named: 2 };
  const named = render(e, [], { timeZone: "UTC" });
  assert.ok(named.includes("<li>👍 4 (including you): &lt;b&gt;Nick, Bee, c and 1 more</li>"), named);
  assert.match(named, /2 reactions were saved without the names of who reacted\./);
  // a notice with a reaction on it is still a notice
  assert.ok(row(7).includes("a Discord notice (type 7)") && row(7).includes("👋 1"));
  // a save from before has none of the fields, and shows none
  assert.doesNotMatch(render(exp(), [], { timeZone: "UTC" }), /Sticker:|Poll|<ul class="reactions"/);
});

test("the message a closed poll leaves reads in words, escaped, whatever its fields hold", () => {
  const e = exp();
  const [m] = e.messages;
  const shown = (fields, over = {}) => {
    const embeds = fields ? [{ type: "poll_result", fields: Object.entries(fields).map(([name, value]) => ({ name, value })) }] : [];
    e.messages = [{ ...m, id: "1", type: 46, text: "", attachments: [], embeds, edited: false, ...over },
      { ...m, id: "2", text: "ha", attachments: [], embeds: [], reply_to: "1" }];
    const html = render(e, [], { timeZone: "UTC" });
    assert.ok(html.includes("<em>poll result</em>"), "a reply to it says what it answers");
    assert.doesNotMatch(html, /victor_|poll_question|total_votes|a Discord notice/);
    return html.match(/Poll result<\/div>(.*?)<\/div><\/div>/s)[1];
  };
  const won = { poll_question_text: "<u>Lunch?", victor_answer_votes: "3", total_votes: "5", victor_answer_id: "1" };
  assert.equal(shown({ ...won, victor_answer_text: "<b>Soup", victor_answer_emoji_name: "🍲" }),
    '<div class="e-title">&lt;u&gt;Lunch?</div><div>Winner: 🍲 &lt;b&gt;Soup (3 votes, 5 votes in all)');
  assert.match(shown({ ...won, victor_answer_emoji_name: "<i>", victor_answer_emoji_id: "44" }), /Winner: :&lt;i&gt;: \(/);
  assert.match(shown(won), /Winner: no text \(3 votes, 5 votes in all\)$/);
  // no answer won alone: Discord names no winner
  assert.match(shown({ poll_question_text: "Q", victor_answer_votes: "1", total_votes: "2" }), /<div>No single winner \(the most any answer got: 1 vote, 2 votes in all\)$/);
  assert.match(shown({ poll_question_text: "Q", victor_answer_votes: "0", total_votes: "0" }), /<div>No votes$/);
  // counts that aren't counts are left out, and an embed without the fields, or none at all, says so
  assert.match(shown({ ...won, victor_answer_text: "Soup", victor_answer_votes: "<b>", total_votes: "" }), /<div>Winner: Soup$/);
  assert.equal(shown({ other: "x" }), "<div>The result isn't in this save");
  assert.equal(shown(null), "<div>The result isn't in this save");
});

test("an abort signal stops the stream save after the part in flight: the rest is leftBehind, the manifest still goes out", async () => {
  const big = "x".repeat(40000);
  const three = exp();
  three.messages = [1, 2, 3].map((k) => ({ id: String(k), datetime: `2021-01-01T10:0${k - 1}:00.000Z`,
    attachments: [{ filename: `f${k}.bin`, url: `${CDN}/${k}/f.bin` }] }));
  // the abort lands inside the first attachment part's hand-off: that part returns true
  // (it downloads fine and counts saved), then the save stops — the part being filled is
  // discarded, nothing more is fetched, and the manifest goes out on its own. Part 1 is
  // the text part, handed off before any fetch starts, so part 2 is the first attachment
  // part (and aborting at part 1 would stop the save before a single file was fetched).
  const ctrl = new AbortController();
  const blobs = [], handed = [];
  const r = await build(three, { file: "d.json", wait: 0, gap: 0, partLimit: 60000,
    fetchFn: fakeFetch({ [`${CDN}/1/f.bin`]: big, [`${CDN}/2/f.bin`]: big, [`${CDN}/3/f.bin`]: big }),
    signal: ctrl.signal,
    onPart: async (p) => { blobs.push(p.blob); handed.push(p.index); if (p.index === 2) ctrl.abort(); return true; } });
  // text, the attachment part in flight when the abort landed, then the manifest — no gaps
  assert.deepEqual(r.parts.map((p) => [p.name, p.index]),
    [["d-part1.zip", 1], ["d-part2.zip", 2], ["d-part3.zip", 3]]);
  const [text, attachmentPart, manifestPart] = await unzip(blobs.map((blob) => ({ blob })));
  assert.deepEqual(Object.keys(text), ["d.json", "index.html"]);
  assert.equal(Object.keys(attachmentPart).length, 1, "the in-flight part carries its one file");
  assert.deepEqual(Object.keys(manifestPart), ["discord-attachments.json"]);
  const manifest = JSON.parse(manifestPart["discord-attachments.json"]);
  assert.equal(manifest.filter((m) => (m.error || "").startsWith("not saved")).length, 2,
    "everything that never reached a downloaded part is listed unsaved");
  assert.equal(r.saved, 1);
  assert.equal(r.leftBehind, 2);
  assert.equal(r.failed.length, 2, "the returned failed counts the left-behind records");
  assert.equal(r.failed.length, r.records.filter((m) => m.error).length);
  assert.equal(r.userStopped, true, "the aborting signal is the user's stop (review #363 r3)");
});

test("an abort during a small save keeps the readable save and lists every attachment unsaved", async () => {
  const ctrl = new AbortController();
  let release;
  const gate = new Promise((r) => { release = r; });
  const asked = [];
  const fetchFn = async (url) => {
    const u = url.split("?")[0];
    asked.push(u);
    // the first file resolves; everything after parks until the test has aborted
    if (u === `${CDN}/10/cat.png`) return new Response("PNGDATA", { status: 200, headers: { "content-length": "7" } });
    await gate;
    return new Response("data", { status: 200, headers: { "content-length": "4" } });
  };
  const until = async (cond, what) => {
    for (let i = 0; i < 1000 && !cond(); i++) await new Promise((res) => setImmediate(res));
    assert.ok(cond(), `never got to: ${what}`);
  };
  const building = build(exp(), { file: "d.json", fetchFn, wait: 0, gap: 0, concurrency: 1, signal: ctrl.signal });
  await until(() => asked.length === 2, "the first file fetched, the second parked at the gate");
  ctrl.abort();
  release();
  const r = await building;
  // the fetched file the manifest was about to list unsaved is not re-added either
  const [files] = await unzip(r.parts);
  assert.equal(JSON.parse(files["d.json"]).channel, "general", "the readable save is in the part");
  assert.ok(Object.keys(files).every((n) => !n.startsWith(`${FOLDER}/`)), "no attachment files are in any part");
  const manifest = JSON.parse(files["discord-attachments.json"]);
  assert.equal(manifest.length, 4);
  for (const m of manifest) assert.ok((m.error || "").startsWith("not saved"), `${m.filename} is listed unsaved`);
  assert.equal(r.saved, 0);
  assert.equal(r.failed.length, 4);
  // the stop kept all four out of the save: summarize() holds the tab and says so
  // (a leftBehind of 0 would release it with nothing saved — review round 2)
  assert.equal(r.leftBehind, 4);
  assert.equal(r.userStopped, true, "a stopped small save reports the user's stop too");
});

test("a signal already aborted before build() keeps the readable part and stops the rest", async () => {
  const big = "x".repeat(40000);
  const three = exp();
  three.messages = [1, 2, 3].map((k) => ({ id: String(k), datetime: `2021-01-01T10:0${k - 1}:00.000Z`,
    attachments: [{ filename: `f${k}.bin`, url: `${CDN}/${k}/f.bin` }] }));
  // the export tab arms its signal when the button shows, which is before build() runs:
  // a press in between lands on an already-aborted signal, whose event never fires, so
  // the build must check the flag itself (review round 1) — and the readable part still
  // goes out, so "Saved N messages" stays true (review round 2)
  const ctrl = new AbortController();
  ctrl.abort();
  const blobs = [], handed = [];
  const r = await build(three, { file: "d.json", wait: 0, gap: 0, partLimit: 60000,
    fetchFn: fakeFetch({ [`${CDN}/1/f.bin`]: big, [`${CDN}/2/f.bin`]: big, [`${CDN}/3/f.bin`]: big }),
    signal: ctrl.signal,
    onPart: async (p) => { blobs.push(p.blob); handed.push(p.index); return true; } });
  // nothing is fetched and no attachment part exists: part 1 is the readable save,
  // part 2 the manifest listing everything unsaved
  assert.deepEqual(handed, [1, 2], "the readable part, then the manifest");
  assert.equal(r.saved, 0);
  assert.equal(r.leftBehind, 3);
  assert.equal(r.failed.length, 3);
  assert.deepEqual(r.parts.map((p) => p.name), ["d-part1.zip", "d-part2.zip"]);
  const [readable, manifestPart] = await unzip(blobs.map((blob) => ({ blob })));
  assert.deepEqual(Object.keys(readable).sort(), ["d.json", "index.html"], "part 1 holds the messages");
  assert.deepEqual(Object.keys(manifestPart), ["discord-attachments.json"]);
  const manifest = JSON.parse(manifestPart["discord-attachments.json"]);
  assert.equal(manifest.filter((m) => (m.error || "").startsWith("not saved")).length, 3);
});

test("a stop while a part fails: the failed part keeps its failedPart marking", async () => {
  const big = "x".repeat(40000);
  const three = exp();
  three.messages = [1, 2, 3].map((k) => ({ id: String(k), datetime: `2021-01-01T10:0${k - 1}:00.000Z`,
    attachments: [{ filename: `f${k}.bin`, url: `${CDN}/${k}/f.bin` }] }));
  // the abort lands first (the listener runs on abort()), then the part's hand-off is
  // refused: its own file is still named by that part — a retry can save it — and only
  // the never-fetched records are the stop's leftBehind (review round 1)
  const ctrl = new AbortController();
  const handed = [];
  const r = await build(three, { file: "d.json", wait: 0, gap: 0, partLimit: 60000,
    fetchFn: fakeFetch({ [`${CDN}/1/f.bin`]: big, [`${CDN}/2/f.bin`]: big, [`${CDN}/3/f.bin`]: big }),
    signal: ctrl.signal,
    onPart: async (p) => { handed.push(p.index); if (p.index === 2) { ctrl.abort(); return false; } return true; } });
  assert.deepEqual(handed, [1, 2, 3], "text, the refused part, then the manifest");
  const f1 = r.records.find((m) => m.filename === "f1.bin");
  assert.equal(f1.failedPart, 2, "the failed part's file is named by that part");
  assert.match(f1.error, /^saved into part 2/, "its reason is the failed part, not the stop");
  const stopped = r.records.filter((m) => m.filename !== "f1.bin");
  for (const m of stopped) assert.equal(m.error, "not saved — the save stopped early");
  assert.equal(r.saved, 0);
  assert.equal(r.failed.length, 3);
  assert.equal(r.leftBehind, 2, "leftBehind counts the stop's records, not the failed part's");
  assert.equal(r.userStopped, true, "the user's press counts even though a part also failed");
});

test("a press after a refused part's stop is the refusal's save, not the user's (review #369 r2)", async () => {
  const big = "x".repeat(40000);
  const three = exp();
  three.messages = [1, 2, 3].map((k) => ({ id: String(k), datetime: `2021-01-01T10:0${k - 1}:00.000Z`,
    attachments: [{ filename: `f${k}.bin`, url: `${CDN}/${k}/f.bin` }] }));
  // part 1 is refused first (drain applies the stop), then the signal aborts while the
  // manifest part hands off: the press is a no-op on an already-stopped build, and the
  // kept-out records stay the refusal's — a summary must not call them the user's choice
  const ctrl = new AbortController();
  const handed = [];
  const r = await build(three, { file: "d.json", wait: 0, gap: 0, partLimit: 60000,
    fetchFn: fakeFetch({ [`${CDN}/1/f.bin`]: big, [`${CDN}/2/f.bin`]: big, [`${CDN}/3/f.bin`]: big }),
    signal: ctrl.signal,
    onPart: async (p) => { handed.push(p.index); if (p.index === 1) return false; ctrl.abort(); return true; } });
  assert.deepEqual(handed, [1, 2], "the refused part, then the manifest");
  assert.equal(r.userStopped, false, "the refusal got there first; the press did nothing");
  assert.equal(r.leftBehind, 3, "every attachment is the refusal's keep-out");
});

// a 1×1 picture and a one-line Lottie stand in for real stickers
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
const MEDIA = "https://media.discordapp.net/stickers";
const stickerExp = () => {
  const e = exp();
  const [m] = e.messages;
  const row = (id, stickers, over = {}) => ({ ...m, id, text: "", attachments: [], embeds: [], stickers, ...over });
  const st = (id, format_type, name = `s${id}`) => ({ id, name, format_type });
  e.messages = [
    row("1", [st("71", 1, "<i>Hi")]), row("2", [st("71", 1, "<i>Hi")]), row("3", [st("72", 2)]), row("4", [st("73", 3)]),
    row("5", [], { forward_of: { message_id: "9" }, forwarded: [{ text: "", attachments: [], embeds: [], stickers: [st("74", 4)] }] }),
    row("6", [st("75", 9)]), row("7", [st("../76", 1)]), row("8", [st(null, 1)]), row("9", [st("77", null)]),
    row("10", [st("78", 1, null)], { attachments: [{ filename: "a.png", url: `${CDN}/10/a.png`, size: 1 }] }),
  ];
  return e;
};
const stickerRow = (html, id) => html.slice(html.indexOf(`id="m${id}"`)).split('<div class="msg')[0];

test("a sticker is fetched once, from where Discord serves its format; one with no usable id or format isn't", () => {
  const list = attachmentList(stickerExp());
  assert.deepEqual(list.map((r) => [r.sticker, r.message_id, r.url, r.file]), [
    ["71", "1", `${MEDIA}/71.png`, "sticker_71.png"], ["72", "3", `${MEDIA}/72.png`, "sticker_72.png"],
    ["73", "4", "https://cdn.discordapp.com/stickers/73.json", "sticker_73.json"],
    ["74", "5", `${MEDIA}/74.gif`, "sticker_74.gif"], ["78", "10", `${MEDIA}/78.png`, "sticker_78.png"],
    [undefined, "10", `${CDN}/10/a.png`, "2021-01-01_10_0_a.png"],
  ]);
  assert.ok(list.every((r) => fetchable(r.url)));
});

test("a sticker's unknown size doesn't stream a save: its cap counts instead", () => {
  const list = attachmentList(stickerExp());
  assert.equal(needsParts(list), false);
  assert.equal(needsParts([...list, { url: `${CDN}/x` }]), true, "an attachment of unknown size still does");
  assert.equal(needsParts(Array.from({ length: 1100 }, () => ({ cap: STICKER_CAP }))), true, "enough stickers fill a part");
});

test("sticker pictures land in the zip and on the page; one that couldn't be saved says why", async () => {
  const calls = {};
  const table = { [`${MEDIA}/71.png`]: PNG, "https://cdn.discordapp.com/stickers/73.json": "{}", [`${CDN}/10/a.png`]: "x" };
  const status = { [`${MEDIA}/74.gif`]: 415, [`${MEDIA}/78.png`]: 404 };
  const fetchFn = async (url) => {
    calls[url] = (calls[url] || 0) + 1;
    // 72 says it is larger than any sticker
    if (url === `${MEDIA}/72.png`) return new Response("x", { headers: { "content-length": String(STICKER_CAP + 1) } });
    return status[url] ? new Response("", { status: status[url] }) : new Response(table[url]);
  };
  const { parts, records } = await build(stickerExp(), { file: "x.json", fetchFn, wait: 0, gap: 0 });
  const [z] = await unzip(parts);
  assert.deepEqual(Object.keys(z).filter((n) => n.startsWith(FOLDER + "/")).sort(),
    ["2021-01-01_10_0_a.png", "sticker_71.png", "sticker_73.json"].map((f) => `${FOLDER}/${f}`));
  assert.ok(Object.values(calls).every((n) => n === 1), JSON.stringify(calls));
  assert.deepEqual(records.filter((r) => r.error).map((r) => [r.sticker, r.error]), [
    ["72", `larger than a sticker should be (over ${STICKER_CAP} bytes)`], ["74", "not served in this format (HTTP 415)"],
    ["78", "link expired or gone (HTTP 404)"]]);
  const html = render(stickerExp(), records, { timeZone: "UTC" });
  const shown = `<figure class="sticker"><img loading="lazy" src="${FOLDER}/sticker_71.png" alt=""><figcaption>Sticker: &lt;i&gt;Hi</figcaption></figure>`;
  assert.ok(stickerRow(html, 1).includes(shown) && stickerRow(html, 2).includes(shown), "shown at both messages that sent it");
  assert.ok(stickerRow(html, 3).includes("Sticker: s72 <em>(picture not saved: larger than a sticker should be"));
  assert.ok(stickerRow(html, 4).includes(`Sticker: s73 <em>(an animation this page can't play: <a href="${FOLDER}/sticker_73.json">its file</a>)</em>`));
  assert.ok(stickerRow(html, 5).includes("Sticker: s74 <em>(picture not saved: not served in this format"));
  for (const id of [6, 7, 8, 9]) assert.ok(stickerRow(html, id).includes("<em>(picture not saved)</em>"), String(id));
  // a sticker on a message with an attachment isn't taken for one of its attachments
  assert.equal(stickerRow(html, 10).match(/Sticker: no name/g).length, 1);
  assert.ok(!stickerRow(html, 10).includes("a sticker with no name") && stickerRow(html, 10).includes('alt="a.png"'));
  assert.ok(html.includes("3 sticker pictures could not be saved.") && !/attachments? could not be saved/.test(html));
});

test("the manifest names each sticker by its id, beside the attachments", async () => {
  const fetchFn = async () => new Response(PNG);
  const { parts } = await build(stickerExp(), { file: "x.json", fetchFn, wait: 0, gap: 0 });
  const dir = mkdtempSync(join(process.env.CLAUDE_JOB_DIR ? join(process.env.CLAUDE_JOB_DIR, "tmp") : tmpdir(), "build-"));
  const p = join(dir, "s.zip");
  writeFileSync(p, Buffer.from(await parts[0].blob.arrayBuffer()));
  const manifest = JSON.parse(execFileSync("python3", ["-I", "-c",
    "import sys,zipfile; print(zipfile.ZipFile(sys.argv[1]).read('discord-attachments.json').decode())", p], { encoding: "utf8" }));
  assert.deepEqual(manifest[0], { message_id: "1", sticker: "71", filename: "<i>Hi", file: "sticker_71.png" });
  assert.ok(!("sticker" in manifest.at(-1)));
});

// custom emoji in each place the page draws one
const emojiUrl = (id) => `https://cdn.discordapp.com/emojis/${id}.webp?size=96&animated=true`;
const emojiExp = () => {
  const e = exp();
  const [m] = e.messages;
  const row = (id, over) => ({ ...m, id, text: "", attachments: [], embeds: [], stickers: [], reactions: [], poll: null, reply_to: null, ...over });
  const field = (name, value) => ({ name, value });
  e.messages = [
    row("1", { text: "hi <:wave:81> and <a:spin:82> and <:wave:81>" }),
    row("2", { reactions: [{ emoji: "wave", emoji_id: "81", count: 2, me: false }, { emoji: "react", emoji_id: "83", count: 1, me: false }, { emoji: "👍", count: 1, me: false }] }),
    row("3", { poll: { question: "q", answers: [{ text: "Soup", emoji: "bowl", emoji_id: "84", votes: 1, me: false }] } }),
    row("4", { forward_of: { message_id: "9" }, forwarded: [{ text: "<:fwd:85>", attachments: [], stickers: [], embeds: [{ description: "<:fdesc:86>" }] }] }),
    row("5", { embeds: [{ description: "<:desc:87>", fields: [field("f", "<:field:88>")] }] }),
    row("6", { type: 46, embeds: [{ type: "poll_result", fields: [field("victor_answer_id", "1"), field("victor_answer_emoji_name", "won"), field("victor_answer_emoji_id", "89")] }] }),
    row("7", { text: "`<:code:90>` \\<:escaped:91> ```\n<:fence:92>\n``` ```<:open:93>" }),
    row("8", { reactions: [{ emoji: "bad", emoji_id: "../94", count: 1, me: false }, { emoji: null, emoji_id: "95", count: 1, me: false }] }),
    row("9", { reply_to: "1", text: "yes" }),
  ];
  return e;
};
const emojiImg = (id, name) => `<img class="emoji" loading="lazy" src="${FOLDER}/emoji_${id}.webp" alt=":${name}:" title=":${name}:">`;

test("each custom emoji the page draws is listed once; code, an escaped one and one with no usable id or name aren't", () => {
  const list = attachmentList(emojiExp());
  assert.deepEqual(list.map((r) => [r.emoji, r.message_id, r.filename]), [
    ["81", "1", ":wave:"], ["82", "1", ":spin:"], ["83", "2", ":react:"], ["84", "3", ":bowl:"], ["85", "4", ":fwd:"],
    ["86", "4", ":fdesc:"], ["87", "5", ":desc:"], ["88", "5", ":field:"], ["89", "6", ":won:"]]);
  assert.deepEqual(list[0], { message_id: "1", emoji: "81", filename: ":wave:", url: emojiUrl("81"), file: "emoji_81.webp", cap: EMOJI_CAP });
  assert.ok(list.every((r) => fetchable(r.url)));
  assert.equal(needsParts(list), false, "an unknown size counts as the cap");
});

test("custom emoji land in the zip once and show wherever they were used", async () => {
  const calls = {};
  const fetchFn = async (url) => { calls[url] = (calls[url] || 0) + 1; return new Response(PNG); };
  const { parts, records } = await build(emojiExp(), { file: "x.json", fetchFn, wait: 0, gap: 0 });
  const [z] = await unzip(parts);
  assert.equal(Object.keys(z).filter((n) => n.startsWith(`${FOLDER}/emoji_`)).length, 9);
  assert.ok(Object.values(calls).every((n) => n === 1), JSON.stringify(calls));
  const html = render(emojiExp(), records, { timeZone: "UTC" });
  const row = (id) => stickerRow(html, id);
  assert.equal(row(1).split(emojiImg("81", "wave")).length, 3, "both uses");
  assert.ok(row(1).includes(emojiImg("82", "spin")));
  assert.ok(row(2).includes(`<li>${emojiImg("81", "wave")} 2</li><li>${emojiImg("83", "react")} 1</li><li>👍 1</li>`), row(2));
  assert.ok(row(3).includes(`<li>${emojiImg("84", "bowl")} Soup: 1 vote</li>`), row(3));
  assert.ok(row(4).includes(emojiImg("85", "fwd")) && row(4).includes(emojiImg("86", "fdesc")));
  assert.ok(row(5).includes(emojiImg("87", "desc")) && row(5).includes(emojiImg("88", "field")));
  assert.ok(row(6).includes(`Winner: ${emojiImg("89", "won")}`), row(6));
  assert.ok(!/<img/.test(row(7)) && !/<img/.test(row(8)));
  assert.ok(row(9).includes("hi :wave: and :spin: and :wave:</a>"), "a reply's preview names them");
});

test("a custom emoji that couldn't be saved stays as its name, and the page counts it apart from attachments", async () => {
  const fetchFn = async (url) => {
    if (url === emojiUrl("81")) return new Response("", { status: 404 });
    if (url === emojiUrl("83")) return new Response("x", { headers: { "content-length": String(EMOJI_CAP + 1) } });
    return new Response(PNG);
  };
  const { parts, records } = await build(emojiExp(), { file: "x.json", fetchFn, wait: 0, gap: 0 });
  const [z] = await unzip(parts);
  assert.ok(z[`${FOLDER}/emoji_82.webp`] && !z[`${FOLDER}/emoji_81.webp`], "the others are still saved");
  assert.deepEqual(records.filter((r) => r.error).map((r) => [r.emoji, r.error]), [
    ["81", "link expired or gone (HTTP 404)"], ["83", `larger than an emoji should be (over ${EMOJI_CAP} bytes)`]]);
  const html = render(emojiExp(), records, { timeZone: "UTC" });
  assert.ok(stickerRow(html, 1).includes(`hi <span class="emoji">:wave:</span> and ${emojiImg("82", "spin")}`));
  assert.ok(stickerRow(html, 2).includes("<li>:wave: 2</li><li>:react: 1</li>"));
  assert.ok(html.includes("2 emoji pictures could not be saved.") && !/attachments? could not be saved/.test(html));
  const mixed = render(emojiExp(), [...records, { sticker: "71", error: "x" }], { timeZone: "UTC" });
  assert.ok(mixed.includes("3 sticker or emoji pictures could not be saved."));
});

test("the manifest names each custom emoji by its id", async () => {
  const { parts } = await build(emojiExp(), { file: "x.json", fetchFn: async () => new Response(PNG), wait: 0, gap: 0 });
  const [z] = await unzip(parts);
  const manifest = JSON.parse(Buffer.from(z["discord-attachments.json"]).toString());
  assert.deepEqual(manifest[0], { message_id: "1", emoji: "81", filename: ":wave:", file: "emoji_81.webp" });
});

// profile pictures: two people with one, one without, and a webhook posting under two names
const [HASH_A, HASH_B, HASH_C] = ["a", "b", "c"].map((c) => c.repeat(32));
const avatarUrl = (id, hash) => `https://cdn.discordapp.com/avatars/${id}/${hash}.webp?size=80`;
const avatarExp = () => {
  const e = exp();
  const person = (id, username, avatar, over) => ({ id, username, global_name: null, nick: null, webhook: false, avatar, ...over });
  e.participants = [person("1", "alice_u", HASH_A, { nick: "Al" }), person("2", "bob_u", null), person("3", "bad_u", "../x"),
    person("9", "Proxy One", HASH_B, { webhook: true }), person("9", "Proxy Two", HASH_C, { webhook: true })];
  const row = (id, author_id, author_username, over) => ({ id, datetime: `2021-01-01T1${id}:00:00.000Z`, author: author_username, author_username,
    author_id, nick: null, text: "t", reply_to: null, attachments: [], embeds: [], ...over });
  e.messages = [row("1", "1", "alice_u"), row("2", "2", "bob_u"), row("3", "9", "Proxy One"), row("4", "9", "Proxy Two"), row("5", "1", "alice_u"),
    // straight after message 5, by the same person: drawn without a second heading
    row("8", "1", "alice_u", { datetime: "2021-01-01T15:01:00.000Z" }),
    row("6", "3", "bad_u"), row("7", null, null, { author: null, from_dom: true })];
  return e;
};
const avatarImg = (id, hash) => `<img loading="lazy" src="${FOLDER}/avatar_${id}_${hash}.webp" alt="" onerror="this.remove()">`;

test("each person's profile picture is listed once, under their first message; an unusable one isn't", () => {
  const list = attachmentList(avatarExp());
  assert.deepEqual(list.map((r) => [r.avatar, r.message_id]), [[`1_${HASH_A}`, "1"], [`9_${HASH_B}`, "3"], [`9_${HASH_C}`, "4"]]);
  assert.deepEqual(list[0], { message_id: "1", avatar: `1_${HASH_A}`, filename: "Al's profile picture", url: avatarUrl("1", HASH_A),
    file: `avatar_1_${HASH_A}.webp`, cap: AVATAR_CAP });
  assert.ok(list.every((r) => fetchable(r.url)));
  assert.equal(needsParts(list), false, "an unknown size counts as the cap");
  const e = avatarExp();
  e.messages = e.messages.filter((m) => m.author_id !== "1");
  assert.ok(!attachmentList(e).some((r) => r.avatar.startsWith("1_")), "nor is that of someone with no message in the save");
});

test("profile pictures land in the zip once and stand beside their person's name", async () => {
  const calls = [];
  const fetchFn = async (url) => { calls.push(url); return new Response(PNG); };
  const { parts, records } = await build(avatarExp(), { file: "x.json", fetchFn, wait: 0, gap: 0 });
  const [z] = await unzip(parts);
  assert.deepEqual(calls.sort(), [avatarUrl("1", HASH_A), avatarUrl("9", HASH_B), avatarUrl("9", HASH_C)]);
  assert.equal(Object.keys(z).filter((n) => n.startsWith(`${FOLDER}/avatar_`)).length, 3);
  assert.equal(JSON.parse(Buffer.from(z["discord-attachments.json"]).toString())[0].avatar, `1_${HASH_A}`);
  const html = render(avatarExp(), records, { timeZone: "UTC" });
  const row = (id) => stickerRow(html, id);
  assert.ok(row(1).includes(`<span class="avatar" aria-hidden="true">A${avatarImg("1", HASH_A)}</span><span class="name">`), row(1));
  assert.ok(row(5).includes(avatarImg("1", HASH_A)));
  assert.ok(!row(8).includes('class="avatar"'), "a message under the same heading has no second one");
  assert.ok(row(3).includes(avatarImg("9", HASH_B)) && row(4).includes(avatarImg("9", HASH_C)), "each webhook name has its own");
  for (const id of [2, 6]) assert.ok(row(id).includes('<span class="avatar" aria-hidden="true">B</span>'), row(id));
  assert.match(row(7), /<span class="avatar" aria-hidden="true">.<\/span>/u, "a message with no author still has a mark");
});

test("a profile picture that couldn't be saved leaves the initial, and the rest of the save goes on", async () => {
  const fetchFn = async (url) => {
    if (url === avatarUrl("1", HASH_A)) return new Response("", { status: 404 });
    if (url === avatarUrl("9", HASH_B)) return new Response("x", { headers: { "content-length": String(AVATAR_CAP + 1) } });
    return new Response(PNG);
  };
  const { parts, records } = await build(avatarExp(), { file: "x.json", fetchFn, wait: 0, gap: 0 });
  const [z] = await unzip(parts);
  assert.ok(z["index.html"] && z[`${FOLDER}/avatar_9_${HASH_C}.webp`]);
  assert.deepEqual(records.filter((r) => r.error).map((r) => r.error), ["link expired or gone (HTTP 404)", `larger than a profile picture should be (over ${AVATAR_CAP} bytes)`]);
  const html = render(avatarExp(), records, { timeZone: "UTC" });
  assert.ok(stickerRow(html, 1).includes('<span class="avatar" aria-hidden="true">A</span>'));
  assert.ok(html.includes("2 profile pictures could not be saved.") && !/attachments? could not be saved/.test(html));
  const mixed = render(avatarExp(), [...records, { sticker: "71", error: "x" }, { emoji: "81", error: "x" }], { timeZone: "UTC" });
  assert.ok(mixed.includes("4 sticker, emoji or profile pictures could not be saved."));
});

test("a save from before profile pictures were collected has no place for them", () => {
  const html = render(exp(), attachmentList(exp()), { timeZone: "UTC" });
  assert.ok(!html.includes('class="avatar"') && html.includes("<main>"));
});

test("a streamed page is drawn before the pictures are fetched: it points at them, and the manifest lists the lost ones", async () => {
  for (const [e, img] of [[emojiExp(), emojiImg("81", "wave")], [avatarExp(), avatarImg("1", HASH_A)]]) {
    const blobs = [];
    const { records } = await build(e, { file: "d.json", fetchFn: async () => new Response("", { status: 404 }), wait: 0, gap: 0,
      onPart: async (p) => { blobs.push(p.blob); } });
    const [text, manifest] = await unzip(blobs.map((blob) => ({ blob })));
    assert.ok(stickerRow(Buffer.from(text["index.html"]).toString(), 1).includes(img));
    const listed = JSON.parse(Buffer.from(manifest["discord-attachments.json"]).toString());
    assert.equal(listed.length, records.length);
    assert.ok(listed.length && listed.every((r) => r.error === "link expired or gone (HTTP 404)"));
  }
});

test("with attachments turned off no emoji or profile picture is fetched: names and initials stand in", async () => {
  for (const [e, stand] of [[emojiExp(), '<span class="emoji">:wave:</span>'], [avatarExp(), '<span class="avatar" aria-hidden="true">A</span>']]) {
    const { parts } = await build(e, { file: "x.json", attachments: false, fetchFn: () => assert.fail("fetched") });
    const [z] = await unzip(parts);
    assert.deepEqual(Object.keys(z), ["x.json", "index.html"]);
    const row = stickerRow(Buffer.from(z["index.html"]).toString(), 1);
    assert.ok(row.includes(stand) && !/<img/.test(row), row);
  }
});
