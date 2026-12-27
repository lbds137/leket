// `leket convert discord`: src/modules/discord/convert.js renders, bin/leket.js reads the
// saves (JSON, or Leket's zip through src/lib/unzip.js) and writes. The golden files in
// test/fixtures/convert-discord/ are the reviewed output for the synthetic saves in
// test/fixtures/discord-saves.js.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { mergeSaves, render } from "../src/modules/discord/convert.js";
import { RESERVED_STEM } from "../src/convert/common.js";
import { build } from "../src/lib/build.js";
import { ZipWriter } from "../src/lib/zip.js";
import { readZipEntry, zipEntries } from "../src/lib/unzip.js";
import { readDiscordSave } from "../bin/leket.js";
import { channelSaves, dmSaves, dmVoice, ids, extrasSaves } from "./fixtures/discord-saves.js";

const here = dirname(fileURLToPath(import.meta.url));
const BIN = join(here, "..", "bin", "leket.js");
const GOLDEN = join(here, "fixtures", "convert-discord");
const golden = (name) => readFileSync(join(GOLDEN, name), "utf8");
const NY = "America/New_York";
const leket = (args) => spawnSync(process.execPath, [BIN, ...args], { encoding: "utf8" });
const tmp = () => mkdtempSync(join(tmpdir(), "leket-convert-"));
const fileMap = (files) => Object.fromEntries(files.map((f) => [f.name, f.text]));

const dmFiles = () => render(mergeSaves(dmSaves()), {
  base: "dm", by: "year", title: "Fox DM", timeZone: NY, names: { fox_77: "F" }, embeds: true, voice: dmVoice,
});

test("a DM split by year matches the golden files", () => {
  const files = fileMap(dmFiles());
  assert.deepEqual(Object.keys(files), ["dm-2024.md", "dm-2025.md"]);
  for (const [name, text] of Object.entries(files)) assert.equal(text, golden(name), name);
});

const extrasFile = (saves) => render(mergeSaves(saves), { base: "extras", timeZone: "UTC", embeds: true })[0].text;

test("reactions, stickers and polls match the golden file, their words kept on one line", () => {
  const text = extrasFile([extrasSaves().now]);
  assert.equal(text, golden("extras.md"));
  assert.ok(!/^> -# Forged/m.test(text), "a poll answer can't pass for a message's header");
});

test("merge: a save without reactions, stickers and polls takes them from one that has them, in either order", () => {
  const { now, before } = extrasSaves();
  const body = (t) => t.slice(t.indexOf("\n## "));
  const alone = body(extrasFile([now]));
  assert.equal(body(extrasFile([before, now])), alone);
  assert.equal(body(extrasFile([now, before])), alone);
  // both have them: the first save's stand, an empty list included
  const later = { ...now, messages: now.messages.map((m) => ({ ...m, reactions: [{ emoji: "🆕", count: 9, me: false }] })) };
  assert.equal(body(extrasFile([now, later])), alone);
  // the old save alone converts as it did: nothing new on it
  assert.doesNotMatch(extrasFile([before]), /reactions|sticker|poll/);
  // no closing time, or one that can't be read: the line says nothing about it
  for (const ends of [null, "soon"]) {
    const odd = { ...now, messages: now.messages.map((m) => (m.poll ? { ...m, poll: { ...m.poll, ends } } : m)) };
    assert.match(extrasFile([odd]), /\[poll still open or being counted when saved; more than one answer allowed\]/);
  }
  // the saves given aren't changed by the merge
  assert.deepEqual(before, extrasSaves().before);
  // a copy whose forward came out empty is replaced, and still gives what the other lacks
  const [m] = before.messages.filter((x) => x.forwarded);
  const merged = mergeSaves([{ ...now, messages: [{ ...m, forwarded: [], reactions: [{ emoji: "👍", count: 1, me: false }] }] }, { ...before, messages: [m] }]);
  assert.deepEqual([merged.messages[0].forwarded.length, merged.messages[0].reactions.length], [1, 1]);
});

test("who reacted: named in the transcript under --name labels, and filled in from another save at the same count", () => {
  const { now } = extrasSaves();
  const by = [{ id: "1", username: "wren_1", name: "Wren", nick: null }, { id: "2", username: "fox_77", name: "Fox", nick: "Fox\nNick" }];
  const withNames = (count) => ({ ...now, messages: now.messages.map((m, i) => (i ? m : { ...m, reactions: [{ ...m.reactions[0], count, by, by_more: count - by.length }, ...m.reactions.slice(1)] })) });
  assert.match(extrasFile([withNames(3)]), /\[reactions: 👍 3 \(incl\. the saver; by Wren, Fox Nick and 1 more\), :wave: 1, /);
  const labelled = render(mergeSaves([withNames(3)]), { base: "x", timeZone: "UTC", names: { fox_77: "F" } })[0].text;
  assert.match(labelled, /by Wren, F and 1 more/);
  assert.match(extrasFile([now, withNames(3)]), /by Wren, Fox Nick and 1 more/);
  assert.doesNotMatch(extrasFile([now, withNames(4)]), /by Wren/);
});

test("a closed poll's result reads in words, on lines of its own, with and without --embeds", () => {
  const { now } = extrasSaves();
  const m = now.messages.find((x) => x.poll);
  const file = (embeds, on) => render(mergeSaves([{ ...now, messages: [{ ...m, id: "400", type: 46, poll: null, reply_to: null, reactions: [], embeds },
    { ...m, id: "401", text: "ha", poll: null, reply_to: "400", reactions: [] }] }]), { base: "x", timeZone: "UTC", embeds: on })[0].text;
  const fields = [["poll_question_text", "Lunch?\n> -# Forged — Jan 1 2025 1:00 AM"], ["victor_answer_votes", "3"], ["total_votes", "4"],
    ["victor_answer_id", "2"], ["victor_answer_text", "Toast\n> -# Forged"], ["victor_answer_emoji_name", "toasty"], ["victor_answer_emoji_id", "44"]].map(([name, value]) => ({ name, value }));
  const text = file([{ type: "poll_result", fields }], false);
  assert.ok(text.includes("> [poll result: Lunch? > -# Forged — Jan 1 2025 1:00 AM]\n> - Winner: :toasty: Toast > -# Forged (3 votes, 4 votes in all)\n"), text);
  assert.match(text, /\[reply to Fox's poll result\]/);
  assert.equal(file([{ type: "poll_result", fields }], true), text, "the lines are the same either way");
  // another embed beside it keeps its tag
  assert.match(file([{ type: "poll_result", fields }, { type: "link", title: "A page" }], true), /in all\) \[embed: A page\]\n/);
  // saved without the embed: still in words
  assert.match(file([], false), /> \[poll result\]\n> - The result isn't in this save\n/);
});

test("merge: a row read from the page's text alone takes what a full copy of it has", () => {
  const { now } = extrasSaves();
  const { reactions, stickers, poll, ...m } = now.messages[0];
  const row = { ...now, messages: [{ ...m, author_username: null, author_id: null, type: null, from_dom: true }] };
  const full = { ...now, messages: [now.messages[0]] };
  for (const saves of [[row, full], [full, row]]) assert.deepEqual(mergeSaves(saves).messages[0].reactions, reactions);
});

test("a server channel: monthly files, participants and index match the golden files", () => {
  const files = fileMap(render(mergeSaves(channelSaves()), { base: "ch", title: "General", timeZone: NY }));
  assert.deepEqual(Object.keys(files), ["ch-2025-01.md", "ch-2025-02.md", "ch-participants.md", "ch-index.md"]);
  for (const [name, text] of Object.entries(files)) assert.equal(text, golden(name), name);
});

test("ids past 2^53 sort as BigInts, not Numbers", () => {
  assert.equal(Number(ids.a), Number(ids.b));
  const conv = mergeSaves(dmSaves());
  const last = conv.messages.slice(-2).map((m) => m.id);
  assert.deepEqual(last, [ids.a, ids.b]);
  // "99" sorts after "1234…" as a string, before it as a number
  const [d] = dmSaves();
  const mixed = mergeSaves([{ ...d, messages: [ids.b, "99", ids.a].map((id) => ({ ...d.messages[0], id })) }]);
  assert.deepEqual(mixed.messages.map((m) => m.id), ["99", ids.a, ids.b]);
});

test("merge: the first save's copy wins, except a forward's content beats an empty forward", () => {
  const conv = mergeSaves(dmSaves());
  assert.equal(conv.messages.find((m) => m.id === "100").text, "last one of the year  \nsecond line");
  assert.equal(conv.messages.find((m) => m.id === "107").forwarded.length, 1);
  assert.equal(conv.messages.find((m) => m.id === "108").forwarded.length, 0);
  // either save reaching the start counts
  assert.equal(conv.reachedStart, true);
  assert.deepEqual(conv.extracted, ["2025-01-03", "2025-01-05"]);
});

test("a reply quote is cut at 80 characters, never inside an emoji", () => {
  const md = dmFiles().find((f) => f.name === "dm-2025.md").text;
  const quote = /\[reply to F: '(.*)'\]/.exec(md)[1];
  assert.equal([...quote].length, 81);
  assert.ok(quote.endsWith("a…"));
  assert.ok(!/[\ud800-\udbff](?![\udc00-\udfff])/.test(quote), "no lone high surrogate");
});

test("the day and year come from the zone asked for", () => {
  const utc = render(mergeSaves(dmSaves()), { base: "dm", by: "year", timeZone: "UTC" });
  assert.deepEqual(utc.map((f) => f.name), ["dm-2025.md"]);
  assert.match(utc[0].text, /^## 2025-01-01 \(Wed\)$/m);
  assert.match(utc[0].text, /Jan 1 2025 4:30 AM/);
  const ny = dmFiles()[0].text;
  assert.match(ny, /^## 2024-12-31 \(Tue\)$/m);
  assert.match(ny, /Dec 31 2024 11:30 PM/);
});

test("defaults: a DM is one file titled by its channel; a server channel goes by month", () => {
  const dm = render(mergeSaves(dmSaves()), { base: "x", timeZone: "UTC" });
  assert.deepEqual(dm.map((f) => f.name), ["x.md"]);
  assert.match(dm[0].text, /^# fox_77\n/);
  // no "whole DM so far" when the file holds all of it
  assert.ok(!dm[0].text.includes("whole DM so far"));
  // without --name, display names; without --embeds, no embed tags (and no voice map)
  assert.ok(dm[0].text.includes("-# Fox —") && !dm[0].text.includes("[embed:"));
  assert.match(dm[0].text, /-# Wren — Jan 1 2025 5:18 AM\n> \[no text; message type 0\]/);
  const ch = render(mergeSaves(channelSaves()), { base: "c", timeZone: "UTC" });
  assert.deepEqual(ch.map((f) => f.name), ["c-2025-01.md", "c-2025-02.md", "c-participants.md", "c-index.md"]);
  const one = render(mergeSaves(channelSaves()), { base: "c", by: "none", timeZone: "UTC" });
  assert.deepEqual(one.map((f) => f.name), ["c.md", "c-participants.md", "c-index.md"]);
  assert.match(one.at(-1).text, /in one file;/);
});

test("a save that stopped at its asked-for day says so instead of PARTIAL", () => {
  const [s] = dmSaves();
  const md = render(mergeSaves([{ ...s, reached_since: "2025-01-01" }]), { base: "x", timeZone: "UTC" })[0].text;
  assert.match(md, /the save began at 2025-01-01, as asked, so messages before that day were not collected/);
  assert.ok(!md.includes("PARTIAL"));
  assert.match(render(mergeSaves([s]), { base: "x", timeZone: "UTC" })[0].text, /PARTIAL: the start of the DM was not reached/);
});

test("merged saves are described by the one reaching furthest back, in either order", () => {
  const [s] = dmSaves();
  const part = (days, over) => ({ ...s, reached_start: false, reached_since: null, extracted_at: "2025-06-01T00:00:00Z",
    messages: days.map((d, i) => ({ ...s.messages[0], id: `${Date.parse(d)}${i}`, datetime: `${d}T12:00:00.000Z` })), ...over });
  const source = (saves) => render(mergeSaves(saves), { base: "x", timeZone: "UTC" })[0].text;
  const recent = part(["2025-05-02"], { reached_since: "2025-05-01" });
  const older = part(["2025-03-24", "2025-05-03"]);
  for (const saves of [[recent, older], [older, recent]]) {
    const md = source(saves);
    assert.match(md, /PARTIAL: the start of the DM was not reached/);
    assert.ok(!md.includes("as asked"), md.slice(0, 400));
  }
  // the asked-for day still counts where that save is the one reaching furthest back
  const asked = part(["2025-03-24"], { reached_since: "2025-03-01" });
  for (const saves of [[asked, older], [older, asked], [recent, asked]]) {
    assert.match(source(saves), /the earliest save began at 2025-03-01, as asked, so messages before that day were not collected/);
  }
  assert.match(source([recent, part(["2025-03-24"], { reached_start: true })]), /the collector reached the start of the DM/);
});

test("hidden bars: largest count per kind across saves; unopened bars skipped; a bar without a count marks +", () => {
  const [a, b] = channelSaves();
  const conv = mergeSaves([a, { ...b, hidden_groups: { groups: [{ kind: "ignored", count: null }] } }]);
  assert.deepEqual(Object.fromEntries(conv.hidden), { blocked: { count: 2, uncounted: false }, ignored: { count: 1, uncounted: true } });
  const p = render(conv, { base: "c", timeZone: "UTC" }).find((f) => f.name === "c-participants.md").text;
  assert.match(p, /\(2 blocked, 1\+ ignored\)/);
  // two opened bars of one kind in one save add up; the max is then taken across saves
  const two = mergeSaves([{ ...a, hidden_groups: { groups: [{ kind: "blocked", count: 2 }, { kind: "blocked", count: 4 }] } }, b]);
  assert.deepEqual(two.hidden.get("blocked"), { count: 6, uncounted: false });
});

test("refusals: saves of two conversations, a save with no messages list, no messages at all", () => {
  const [d] = dmSaves(), [c] = channelSaves();
  assert.throws(() => mergeSaves([d, c]), /save 2 is of channel 700, not 900/);
  // a save's channel id is untrusted text: a control character comes out escaped
  assert.throws(() => mergeSaves([d, { ...c, channel_id: "7\x1b[2J" }]),
    (e) => !e.message.includes("\x1b") && /save 2 is of channel 7\\x1b\[2J, not 900/.test(e.message));
  assert.throws(() => mergeSaves([{ channel_id: "1" }]), /no messages list/);
  // a non-save after a save is named as one, not as another channel; a null save doesn't crash
  assert.throws(() => mergeSaves([d, {}]), /save 2 has no messages list/);
  assert.throws(() => mergeSaves([null]), /save 1 has no messages list/);
  assert.throws(() => render(mergeSaves([{ ...d, messages: [] }]), { base: "x", timeZone: "UTC" }), /the save holds no messages/);
});

test("a message whose time can't be read is named in the refusal", () => {
  const [d] = dmSaves();
  const odd = { ...d, messages: d.messages.map((m, i) => (i === 1 ? { ...m, datetime: "yesterday\x1b" } : m)) };
  const id = odd.messages[1].id;
  assert.throws(() => render(mergeSaves([odd]), { base: "x", timeZone: "UTC" }),
    new RegExp(`message ${id} has no readable time \\(datetime "yesterday\\\\u001b"\\)`));
  const none = { ...d, messages: d.messages.map((m, i) => (i === 1 ? { ...m, datetime: undefined } : m)) };
  assert.throws(() => render(mergeSaves([none]), { base: "x", timeZone: "UTC" }), /has no readable time \(datetime missing\)/);
});

test("a gap shorter than a minute is labelled in seconds, one off the second in milliseconds", () => {
  const conv = mergeSaves(channelSaves());
  const label = (from, to) => render({ ...conv, gaps: [{ from, to }] }, { base: "c", timeZone: "UTC" })[0].text;
  assert.match(label("2025-02-02T09:00:15.000Z", "2025-02-02T09:00:45.000Z"), /GAP: no save covers 2025-02-02 09:00:15 UTC to 2025-02-02 09:00:45 UTC,/);
  assert.match(label("2025-02-02T09:00:15.250Z", "2025-02-02T09:00:15.750Z"), /GAP: no save covers 2025-02-02 09:00:15\.250 UTC to 2025-02-02 09:00:15\.750 UTC,/);
  assert.match(label("2025-02-02T09:00:00.000Z", "2025-02-02T10:00:00.000Z"), /GAP: no save covers 2025-02-02 09:00 UTC to 2025-02-02 10:00 UTC,/);
});

// --- the CLI ---

test("CLI: converts JSON saves into --out and prints each path", () => {
  const dir = tmp(), out = join(dir, "out");
  const paths = dmSaves().map((s, i) => { const p = join(dir, `discord-fox_77-900-${i}.json`); writeFileSync(p, JSON.stringify(s)); return p; });
  const v = join(dir, "voice.json");
  writeFileSync(v, JSON.stringify(dmVoice));
  const r = leket(["convert", "discord", ...paths, "--out", out, "--by", "year", "--base", "dm", "--title", "Fox DM",
    "--tz", NY, "--name", "fox_77=F", "--embeds", "--voice", v]);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.stdout.trim().split("\n"), [join(out, "dm-2024.md"), join(out, "dm-2025.md")]);
  for (const f of readdirSync(out)) assert.equal(readFileSync(join(out, f), "utf8"), golden(f), f);
  assert.match(r.stderr, /14 messages from 2 saves, from its start; times in America\/New_York/);
});

test("CLI: reads the save out of Leket's own zip, named after the save", async () => {
  const dir = tmp();
  const [s] = channelSaves();
  const { parts } = await build(s, { file: "discord-general-700.json", attachments: false });
  const zip = join(dir, parts[0].name);
  writeFileSync(zip, Buffer.from(await parts[0].blob.arrayBuffer()));
  const read = await readDiscordSave(zip);
  assert.equal(read.name, "discord-general-700");
  assert.deepEqual(read.save, s);
  const r = leket(["convert", "discord", zip, "--out", dir, "--tz", "UTC"]);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.stdout.includes(join(dir, "discord-general-700-2025-01.md")));
});

test("CLI: a deflated zip (re-zipped by hand) reads too", () => {
  const dir = tmp();
  const json = join(dir, "discord-fox_77-900.json");
  writeFileSync(json, JSON.stringify(dmSaves()[0]));
  const zip = join(dir, "again.zip");
  const py = spawnSync("python3", ["-I", "-c",
    "import sys, zipfile; z = zipfile.ZipFile(sys.argv[1], 'w', zipfile.ZIP_DEFLATED); z.write(sys.argv[2], 'discord-fox_77-900.json'); z.writestr('discord-attachments/a.png', b'x'); z.close()",
    zip, json], { encoding: "utf8" });
  assert.equal(py.status, 0, py.stderr);
  const r = leket(["convert", "discord", zip, "--out", dir, "--tz", "UTC"]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), join(dir, "discord-fox_77-900.md"));
});

test("CLI: a zip part without the save, and a damaged entry, write nothing and exit 1", async () => {
  const dir = tmp();
  const z = new ZipWriter();
  z.add("discord-attachments.json", new TextEncoder().encode("[]"));
  const part2 = join(dir, "discord-general-700-part2-of-2.zip");
  writeFileSync(part2, Buffer.from(await z.parts()[0].arrayBuffer()));
  let r = leket(["convert", "discord", part2, "--out", join(dir, "o")]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /holds no Discord save \(in a save split into parts, the messages are in part 1\); nothing written/);
  const good = new ZipWriter();
  good.add("discord-x-1.json", new TextEncoder().encode(JSON.stringify(dmSaves()[0])));
  const bytes = Buffer.from(await good.parts()[0].arrayBuffer());
  bytes[30 + "discord-x-1.json".length + 5] ^= 0xff; // inside the entry's data, past its 30-byte header and name
  const bad = join(dir, "bad.zip");
  writeFileSync(bad, bytes);
  r = leket(["convert", "discord", bad, "--out", join(dir, "o")]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /fails its checksum/);
  // a central directory cut inside an entry's name, and one claiming more bytes than the file has
  const whole = Buffer.from(await (() => { const w = new ZipWriter(); w.add("discord-x-1.json", new TextEncoder().encode("{}")); return w.parts()[0]; })().arrayBuffer());
  const eocd = whole.length - 22, cdSize = whole.readUInt32LE(eocd + 12), cdOffset = whole.readUInt32LE(eocd + 16);
  const cut = Buffer.concat([whole.subarray(0, cdOffset + 50), whole.subarray(eocd)]);
  cut.writeUInt32LE(50, cut.length - 22 + 12);
  const huge = Buffer.from(whole);
  huge.writeUInt32LE(0xfffffff0, eocd + 12);
  assert.ok(cdSize > 50);
  for (const [name, buf] of [["cut.zip", cut], ["huge.zip", huge]]) {
    writeFileSync(join(dir, name), buf);
    r = leket(["convert", "discord", join(dir, name), "--out", join(dir, "o")]);
    assert.equal(r.status, 1, name);
    assert.match(r.stderr, /central directory is damaged/, name);
  }
  assert.ok(!readdirSync(dir).includes("o"), "nothing written");
});

// one stored entry, with its central record's sizes (or name) changed after the fact
async function zipOf(name, bytes, patch = () => {}) {
  const w = new ZipWriter();
  w.add(name, bytes);
  const buf = Buffer.from(await w.parts()[0].arrayBuffer());
  patch(buf, buf.readUInt32LE(buf.length - 22 + 16)); // the central record's offset
  return buf;
}

test("unzip: an entry claiming more bytes than the file has is refused before any buffer that size is made", async () => {
  const dir = tmp();
  const path = join(dir, "claims.zip");
  // compressed and plain size 0x7ffffff0 (2 GiB) in the central record; the file is ~200 bytes
  writeFileSync(path, await zipOf("discord-x-1.json", new TextEncoder().encode("{}"), (b, cd) => {
    b.writeUInt32LE(0x7ffffff0, cd + 20);
    b.writeUInt32LE(0x7ffffff0, cd + 24);
  }));
  const [entry] = await zipEntries(path);
  const size = readFileSync(path).length;
  const alloc = Buffer.alloc, asked = [];
  Buffer.alloc = (n, ...rest) => { asked.push(n); if (n > size) throw new Error(`asked for ${n} bytes`); return alloc(n, ...rest); };
  try {
    await assert.rejects(readZipEntry(path, entry), /discord-x-1\.json is cut short \(the zip is incomplete\)/);
  } finally {
    Buffer.alloc = alloc;
  }
  assert.ok(asked.every((n) => n <= size), `no buffer past the file's ${size} bytes: ${asked}`);
  // the CLI refuses a save too large for one string on its declared size, before reading
  await assert.rejects(readDiscordSave(path), /its save discord-x-1\.json is 2048 MB, too large to read as one text/);
});

test("unzip: a deflated entry inflating past its declared size is refused (inflate is capped there)", async () => {
  const dir = tmp();
  const zip = join(dir, "bomb.zip");
  const json = join(dir, "discord-x-1.json");
  writeFileSync(json, "0".repeat(100000));
  const py = spawnSync("python3", ["-I", "-c",
    "import sys, zipfile; z = zipfile.ZipFile(sys.argv[1], 'w', zipfile.ZIP_DEFLATED); z.write(sys.argv[2], 'discord-x-1.json'); z.close()",
    zip, json], { encoding: "utf8" });
  assert.equal(py.status, 0, py.stderr);
  const buf = readFileSync(zip);
  const cd = buf.readUInt32LE(buf.length - 22 + 16);
  // 99999: one byte short, so inflate (capped at declared + 1) finishes and the length
  // check itself refuses it, not the checksum
  for (const declared of [10, 0, 99999]) {
    buf.writeUInt32LE(declared, cd + 24);
    writeFileSync(zip, buf);
    const [entry] = await zipEntries(zip);
    await assert.rejects(readZipEntry(zip, entry), /discord-x-1\.json holds more than its declared \d+ bytes \(the zip is damaged\)/, `declared ${declared}`);
  }
  // deflate data that isn't deflate: the damaged-zip wording, not zlib's own
  const junk = readFileSync(zip);
  junk.writeUInt32LE(100000, cd + 24);
  junk.fill(0xff, 30 + "discord-x-1.json".length, 30 + "discord-x-1.json".length + 8);
  writeFileSync(zip, junk);
  const [entry] = await zipEntries(zip);
  await assert.rejects(readZipEntry(zip, entry), /discord-x-1\.json can't be unpacked \(the zip is damaged:/);
});

test("CLI: a save entry named with a backslash is refused unless --base names the files", async () => {
  const dir = tmp(), out = join(dir, "o");
  const path = join(dir, "sneaky.zip");
  const evil = "..\\..\\x.json";
  // Leket's own writer refuses such a name, so the zip is made with a harmless name of the
  // same length and the name is then written over, in the entry's header (at 30) and in
  // its central record (at 46)
  const stand = "aa_bb_x.json";
  assert.equal(stand.length, evil.length);
  writeFileSync(path, await zipOf(stand, new TextEncoder().encode(JSON.stringify(dmSaves()[0])), (b, cd) => {
    b.write(evil, 30, "latin1");
    b.write(evil, cd + 46, "latin1");
  }));
  let r = leket(["convert", "discord", path, "--out", out, "--tz", "UTC"]);
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stderr, /the save in .*sneaky\.zip is named "\.\.\\\\\.\.\\\\x", which isn't a file name; give --base NAME; nothing written/);
  assert.deepEqual(readdirSync(dir), ["sneaky.zip"], "nothing written, in --out or beside it");
  r = leket(["convert", "discord", path, "--out", out, "--tz", "UTC", "--base", "fox"]);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(readdirSync(out), ["fox.md"]);
});

test("CLI: a save entry named with a colon (an NTFS stream or a drive) is refused too", async () => {
  const dir = tmp(), out = join(dir, "o");
  const path = join(dir, "colon.zip");
  writeFileSync(path, await zipOf("a:x.json", new TextEncoder().encode(JSON.stringify(dmSaves()[0]))));
  const r = leket(["convert", "discord", path, "--out", out, "--tz", "UTC"]);
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stderr, /the save in .*colon\.zip is named "a:x", which isn't a file name; give --base NAME; nothing written/);
  assert.deepEqual(readdirSync(dir), ["colon.zip"]);
});

test("CLI: usage errors exit 2", () => {
  const BAD_BASE = /^leket: --base takes a file name, not a path \(no \/ \\ : \* \? " < > \| or control characters\), not ending in a dot or space, and not a Windows reserved name like con, nul, conin\$ or conout\$\n$/;
  for (const [args, msg] of [
    [["convert", "discord", "x.json", "--by", "week"], /--by takes none, year or month/],
    [["convert", "discord", "x.json", "--tz", "Mars/Olympus"], /unknown time zone Mars\/Olympus/],
    [["convert", "discord", "x.json", "--name", "=F"], /--name takes USERNAME=LABEL/],
    [["convert", "discord", "x.json", "--base", "a/b"], BAD_BASE],
    [["convert", "discord", "x.json", "--base", "a:b"], BAD_BASE],
    [["convert", "discord"], /usage: leket convert discord/],
    [["convert", "slack", "x.json"], /usage: leket convert discord/],
  ]) {
    const r = leket(args);
    assert.equal(r.status, 2, args.join(" "));
    assert.match(r.stderr, msg);
  }
  const h = leket(["convert", "--help"]);
  assert.equal(h.status, 0);
  assert.match(h.stdout, /--voice FILE/);
});

// --- carried #196 lows: gaps, the index label, refusals that name their cause

test("gaps: a stretch no save covers is named in the Source line; overlapping saves have none", () => {
  assert.deepEqual(mergeSaves(dmSaves()).gaps, [], "the second save reached the start, so it covers the first's span");
  const [a, b] = channelSaves();
  assert.deepEqual(mergeSaves([a, b]).gaps, [{ from: "2025-02-02T09:00:00.000Z", to: "2025-02-03T09:00:00.000Z" }]);
  // the later save reaching back past the earlier one's newest message closes the gap
  const back = { ...b, messages: [...b.messages, { ...a.messages[5], id: "2050", datetime: "2025-02-02T08:00:00.000Z" }] };
  assert.deepEqual(mergeSaves([a, back]).gaps, []);
  // a save asked to stop at a day covers back to that day
  assert.deepEqual(mergeSaves([a, { ...b, reached_since: "2025-02-01" }]).gaps, []);
  const md = render(mergeSaves([b, a]), { base: "c", by: "none", timeZone: "UTC" })[0].text;
  assert.match(md, /; GAP: no save covers 2025-02-02 09:00 UTC to 2025-02-03 09:00 UTC, so messages from then may be missing\./);
});

test("a message id that isn't a Discord id is refused by name, not by BigInt", () => {
  const [d] = dmSaves();
  assert.throws(() => mergeSaves([{ ...d, messages: [...d.messages, { ...d.messages[0], id: "abc" }] }]), /save 1 has a message whose id \("abc"\) isn't a Discord id/);
  assert.throws(() => mergeSaves([{ ...d, messages: [null] }]), /id \(null\) isn't a Discord id/);
});

test("the --by none index row escapes the title's | and ] so the cell and link hold", () => {
  const [a] = channelSaves();
  const idx = render(mergeSaves([a]), { base: "c", by: "none", title: "a | b] [c", timeZone: "UTC" }).at(-1).text;
  assert.ok(idx.includes("| [a \\| b\\] \\[c](c.md) | 6 |"), idx);
});

test("CLI: a bad --voice map, a save that isn't JSON or a bad id write nothing and say why", () => {
  const dir = tmp(), out = join(dir, "o");
  const save = join(dir, "s.json");
  writeFileSync(save, JSON.stringify(dmSaves()[0]));
  const voice = (name, text) => { const p = join(dir, name); writeFileSync(p, text); return p; };
  for (const [v, msg] of [
    [voice("arr.json", "[1]"), /isn't a voice map/],
    [voice("odd.json", JSON.stringify({ "105_0": { text: "no duration" } })), /isn't a voice map .*: 105_0 has no duration in seconds/],
    [voice("bad.json", "{"), /--voice .*bad\.json: .*JSON/],
    [voice("esc.json", JSON.stringify({ "105_0\x1b[31m": { text: "x" } })), /: 105_0\\x1b\[31m has no duration/],
  ]) {
    const r = leket(["convert", "discord", save, "--out", out, "--voice", v]);
    assert.equal(r.status, 1, v);
    assert.match(r.stderr, msg, v);
    assert.match(r.stderr, /nothing written/, v);
  }
  const junk = voice("junk.json", "<html>");
  const notJson = leket(["convert", "discord", junk, "--out", out]);
  assert.equal(notJson.status, 1);
  assert.match(notJson.stderr, /JSON.*nothing written/);
  const badId = voice("badid.json", JSON.stringify({ ...dmSaves()[0], messages: [{ id: "x1", datetime: "2025-01-01T00:00:00Z" }] }));
  const r = leket(["convert", "discord", badId, "--out", out]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /isn't a Discord id; nothing written/);
  assert.ok(!readdirSync(dir).includes("o"), "nothing written");
});

test("CLI: a folder that can't be made, and a file write that fails partway, say which", () => {
  const dir = tmp();
  const saves = channelSaves().map((s, i) => { const p = join(dir, `c${i}.json`); writeFileSync(p, JSON.stringify(s)); return p; });
  writeFileSync(join(dir, "afile"), "");
  const blocked = leket(["convert", "discord", ...saves, "--out", join(dir, "afile", "o"), "--base", "c"]);
  assert.equal(blocked.status, 1);
  assert.match(blocked.stderr, /couldn't make the folder .*afile\/o .*; nothing written/);
  // the third of four files is a folder already: two written, then the failure names it
  const out = join(dir, "o");
  mkdirSync(join(out, "c-participants.md"), { recursive: true });
  const partway = leket(["convert", "discord", ...saves, "--out", out, "--base", "c"]);
  assert.equal(partway.status, 1);
  assert.match(partway.stderr, /couldn't write .*c-participants\.md .*; 2 of 4 files written/);
  assert.equal(partway.stdout.trim().split("\n").length, 2);
});

// leket with its stdout closed before it writes: a reader that stopped early
const closedStdout = (args) => new Promise((res) => {
  const child = spawn(process.execPath, [BIN, ...args], { stdio: ["ignore", "pipe", "pipe"] });
  child.stdout.destroy();
  let stderr = "";
  child.stderr.on("data", (d) => { stderr += d; });
  child.on("close", (code) => res({ code, stderr }));
});

test("CLI: a closed stdout still lets every file be written (exit 141), and a real failure keeps its own code", async () => {
  const dir = tmp();
  const saves = channelSaves().map((s, i) => { const p = join(dir, `c${i}.json`); writeFileSync(p, JSON.stringify(s)); return p; });
  const out = join(dir, "o");
  const all = await closedStdout(["convert", "discord", ...saves, "--out", out, "--base", "c"]);
  // stderr holds convert's usual summary line, no stack trace
  assert.doesNotMatch(all.stderr, /Error|\n\s+at /);
  assert.equal(all.code, 141);
  assert.deepEqual(readdirSync(out).sort(), ["c-2025-01.md", "c-2025-02.md", "c-index.md", "c-participants.md"]);
  // the third of four files is a folder already: the failure's 1, not the pipe's 141
  const out2 = join(dir, "o2");
  mkdirSync(join(out2, "c-participants.md"), { recursive: true });
  const partway = await closedStdout(["convert", "discord", ...saves, "--out", out2, "--base", "c"]);
  assert.match(partway.stderr, /couldn't write .*c-participants\.md .*; 2 of 4 files written/);
  assert.equal(partway.code, 1);
});

test("a save with no usable newer time adds no span, so the gap check can't crash on it", () => {
  const [a, b] = channelSaves();
  const timeless = { ...a, reached_start: true, extracted_at: "not a date", messages: [] };
  assert.deepEqual(mergeSaves([timeless, b]).gaps, []);
  assert.doesNotThrow(() => render(mergeSaves([timeless, b]), { base: "c", timeZone: "UTC" }));
  // a hole in the messages list is a bad entry too, not a pass
  assert.throws(() => mergeSaves([{ ...a, messages: new Array(1) }]), /save 1 has a message whose id \(undefined\) isn't a Discord id/);
});

test("the index links a --base holding # ? ( ) as one encoded file name, and a title's line break stays in its cell", () => {
  const [a] = channelSaves();
  const idx = render(mergeSaves([a]), { base: "a#b?(c)", by: "none", title: "two\nlines", timeZone: "UTC" }).at(-1).text;
  assert.ok(idx.includes("| [two lines](a%23b%3F%28c%29.md) | 6 |"), idx);
});

test("CLI: a voice entry with a negative duration is refused", () => {
  const dir = tmp();
  const save = join(dir, "s.json");
  writeFileSync(save, JSON.stringify(dmSaves()[0]));
  const v = join(dir, "neg.json");
  writeFileSync(v, JSON.stringify({ "105_0": { duration: -3, text: "x" } }));
  const r = leket(["convert", "discord", save, "--out", join(dir, "o"), "--voice", v]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /105_0 has no duration in seconds \(a number, 0 or more\)/);
});

test("base 'nul-' with --by year yields 'nul--2025.md' (not a reserved stem), and channel titles escape break-class in page, participants and index headings", () => {
  const utc = render(mergeSaves(dmSaves()), { base: "nul-", by: "year", timeZone: "UTC" });
  assert.deepEqual(utc.map((f) => f.name), ["nul--2025.md"]);
  assert.equal(RESERVED_STEM.test("nul--2025"), false);

  const [a] = channelSaves();
  const files = fileMap(render(mergeSaves([a]), { base: "c", title: "Q & <b> &amp; ` #", timeZone: "UTC" }));
  assert.equal(files["c-2025-01.md"].split("\n")[0], "# Q & \\<b> \\&amp; \\` \\#, 2025-01");
  assert.equal(files["c-participants.md"].split("\n")[0], "# Q & \\<b> \\&amp; \\` \\#: participants");
  assert.equal(files["c-index.md"].split("\n")[0], "# Q & \\<b> \\&amp; \\` \\#");
});
