// `leket convert gemini`: src/convert/gemini.js rebuilds chats from Takeout's activity rows,
// bin/leket.js reads the Takeouts (folder, zip or JSON file) and writes. The fixture
// (test/fixtures/gemini-takeout.js) is synthetic; convert-gemini/lisbon.md is the reviewed output
// for its main chat.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { constants as bufferConstants } from "node:buffer";
import { tmpdir } from "node:os";
import { dirname, join, win32 } from "node:path";
import { fileURLToPath } from "node:url";

import { collect, convId, escapeTurns, fileNames, gutted, plan, siteTurns, slug, stemKey } from "../src/convert/gemini.js";
import { ZipWriter } from "../src/lib/zip.js";
import { fullExportLink, readGeminiExport, readSiteCopies } from "../bin/leket.js";
import { geminiSnapshots, siteCopy } from "./fixtures/gemini-takeout.js";

const here = dirname(fileURLToPath(import.meta.url));
const BIN = join(here, "..", "bin", "leket.js");
const leket = (args) => spawnSync(process.execPath, [BIN, ...args], { encoding: "utf8" });
const tmp = () => mkdtempSync(join(tmpdir(), "leket-gemini-"));
const run = (opts) => plan(collect(geminiSnapshots()), opts);
const byName = (r, name) => r.files.find((f) => f.name === name);

const golden = (name) => readFileSync(join(here, "fixtures", "convert-gemini", name), "utf8");
const LISBON = golden("lisbon.md");

test("a chat is rebuilt across snapshots: prompts, drafts, files, a gem, a canvas", () => {
  const r = run();
  const f = byName(r, "2025-03-01 Plan a trip to Lisbon 3 days, cheap.md");
  // the older snapshot's reply wins for a row both have; the newer adds "thanks";
  // a repeated draft and a blank one are dropped
  assert.equal(f.text, LISBON);
  assert.equal(f.kind, "chat");
  assert.equal(f.id, "aaa111");
  assert.equal(f.prompts, 3);
  assert.ok(!f.text.includes("Changed later"));
});

test("names: oldest chat first, a shared name gets the id, non-Latin prompts keep their letters", () => {
  const r = run();
  assert.deepEqual(r.files.map((f) => `${f.folder}|${f.name}`), [
    "|2025-03-01 Plan a trip to Lisbon 3 days, cheap.md",
    "|2025-03-01 Plan a trip to Lisbon 3 days, cheap (eee555).md",
    "|2025-03-02 https g co gemini share abc.md",
    "|2025-03-04 שלום, מה שלומך היום (טסט).md",
    "|other-activity.md",
    "canvases|2025-03-01 Packing List.md",
    "canvases|2025-03-03 Trip Plan.md",
  ]);
  assert.equal(slug({ title: `Prompted ${"word ".repeat(20)}` }), "word ".repeat(11) + "word");
  assert.equal(slug({ title: "Prompted ???" }), "untitled");
  // names keep only letters, digits and _ , ' ( ) -: nothing Windows refuses (* ? " < > |)
  assert.equal(slug({ title: 'Prompted a*b?c"d<e>f|g' }), "a b c d e f g");
});

test("a chat added from a link, and a reply that was a malformed <pre>", () => {
  const r = run();
  assert.match(byName(r, "2025-03-02 https g co gemini share abc.md").text,
    /### User · 2025-03-02T10:00:00Z\n\*\(chat added from a shared link\)\*\n\nhttps:\/\/g\.co\/gemini\/share\/abc\n\n### Gemini · 2025-03-02T10:00:00Z\nShared answer with \\\$5 and a\\\|pipe\.\n$/);
  assert.match(byName(r, "2025-03-04 שלום, מה שלומך היום (טסט).md").text,
    /> file: `photo\.png`\n\n### Gemini · 2025-03-04T12:00:00Z\n```\nmodel A \{\nid String\n\}\n-- end\n```\n$/);
});

test("rows of no chat go to other-activity.md; canvases get files; --other moves both", () => {
  let r = run();
  const other = byName(r, "other-activity.md").text;
  // a linked conversation with no prompt (phone Assistant) is not a chat
  assert.match(other, /\*Used an Assistant feature · 2025-03-02T11:00:00Z\*\nhttps:\/\/gemini\.google\.com\/app\/ccc333\n/);
  assert.match(other, /Document: \[canvases\/2025-03-03 Trip Plan\.md\]\(canvases\/2025-03-03%20Trip%20Plan\.md\)/);
  assert.match(other, /\*Gave feedback: Good response · 2025-03-03T08:30:00Z\*\n$/);
  assert.equal(byName(r, "2025-03-01 Packing List.md").text, "# Packing\n\n- socks\n- charger\n");
  r = run({ other: "gemini/misc", folders: { aaa111: "trips" } });
  assert.match(byName(r, "other-activity.md").text, /\(canvases\/2025-03-03%20Trip%20Plan\.md\)/);
  assert.equal(byName(r, "2025-03-01 Packing List.md").folder, "gemini/misc/canvases");
  assert.match(byName(r, "2025-03-01 Plan a trip to Lisbon 3 days, cheap.md").text,
    /\]\(\.\.\/gemini\/misc\/canvases\/2025-03-01%20Packing%20List\.md\)/);
  // two canvases of one name on one day are numbered
  const canvas = (t) => ({ header: "Gemini Apps", title: "Created Gemini Canvas titled Same", time: t, subtitles: [{ name: "x\ny" }] });
  const c = plan(collect([{ rows: [canvas("2025-01-01T01:00:00Z"), canvas("2025-01-01T02:00:00Z")] }]));
  assert.deepEqual(c.files.filter((f) => f.kind === "canvas").map((f) => f.name), ["2025-01-01 Same.md", "2025-01-01 Same (2).md"]);
  // a title with nothing left is "untitled"; a parenthesis in the link is encoded, or it
  // would end the Markdown link early
  const odd = (title) => ({ header: "Gemini Apps", title: `Created Gemini Canvas titled ${title}`, time: "2025-01-01T01:00:00Z", subtitles: [{ name: "x\ny" }] });
  const o = plan(collect([{ rows: [odd("???"), odd("1) List")] }]));
  assert.deepEqual(o.files.filter((f) => f.kind === "canvas").map((f) => f.name), ["2025-01-01 untitled.md", "2025-01-01 1) List.md"]);
  assert.match(byName(o, "other-activity.md").text, /\]\(canvases\/2025-01-01%201%29%20List\.md\)/);
});

test("--folders, --titles, --unlisted, labels and time zone", () => {
  const r = run({ folders: { eee555: "trips/again" }, unlisted: "unsorted", titles: { aaa111: "Lisbon trip" }, user: "Me", assistant: "Bot", timeZone: "America/New_York" });
  const f = r.files.find((x) => x.id === "aaa111");
  assert.equal(f.folder, "unsorted");
  assert.match(f.text, /^# Lisbon trip\n/);
  assert.match(f.text, /### Me · 2025-03-01T04:00:00-05:00\n/);
  assert.match(f.text, /### Bot \(draft 2\) · /);
  // the name comes from the prompt, not the title; in its own folder, no suffix
  assert.equal(r.files.find((x) => x.id === "eee555").name, "2025-03-01 Plan a trip to Lisbon 3 days, cheap.md");
  assert.equal(r.files.find((x) => x.id === "eee555").folder, "trips/again");
  // "Titles" naming Object.prototype's keys stay data
  assert.match(plan(collect(geminiSnapshots()), { titles: JSON.parse('{"__proto__": "x"}') }).files[0].text, /^# Plan a trip/);
});

test("the numbers the summary reports", () => {
  const s = run().stats;
  assert.deepEqual({ ...s, unknown: { ...s.unknown } }, {
    rows: 10, chats: 4, loose: 3, canvases: 2, prompts: 6, replies: 6, cut: 1, cutChats: 1,
    short: 0, unknown: {}, otherProducts: 1, unrecognised: false,
    cutNoFull: 1, siteTurns: 0, siteOnly: 0, fullLinked: 0,
  });
  // a Takeout in another language: links, but no row reads as a prompt
  const r = plan(collect([{ rows: [{ header: "Gemini-Apps", title: "Eingabe: hallo", time: "2025-01-01T00:00:00Z", details: [{ url: "https://gemini.google.com/app/abc" }] }] }]));
  assert.equal(r.stats.unrecognised, true);
  assert.equal(r.stats.chats, 0);
});

test("small parts: the chat id, the gutted test, the row filter", () => {
  assert.equal(convId({ details: [{ name: "x" }, { url: "https://gemini.google.com/app/0fa9?hl=en" }] }), "0fa9");
  assert.equal(convId({ details: "nope" }), null);
  // only a link that is to gemini.google.com, not one that mentions it
  assert.equal(convId({ details: [{ url: "https://e.example/?u=gemini.google.com/app/abc" }] }), null);
  // a row of no chat shows its title as written, inside the *…*
  const fb = plan(collect([{ rows: [{ header: "Gemini Apps", title: " Gave feedback: *bad* [x] ", time: "2025-01-01T00:00:00Z" }] }]));
  assert.match(byName(fb, "other-activity.md").text, /\n\*Gave feedback: \\\*bad\\\* \\\[x\\\] · 2025-01-01T00:00:00Z\*\n/);
  // line breaks of any kind in one-line fields (a row's title, an attachment's name, a
  // Gem's name, a chat's title, a full export's file name) come out as one space; a link
  // that can't be a <…> autolink is shown as code, not joined across the break; a
  // Canvas's text keeps its lines with \n endings; and no file holds a \r
  const crlf = plan(collect([{ rows: [
    { header: "Gemini Apps", title: "Gave\r\nfeedback\rhere", time: "2025-01-01T00:00:00Z",
      subtitles: [{ name: "a\rb", url: "https://e.example/x\r\ny" }, { name: "ok", url: "https://e.example/z" }] },
    { header: "Gemini Apps", title: "Prompted hi\r\nthere", time: "2025-01-01T00:00:00Z",
      details: [{ url: "https://gemini.google.com/app/abc" }], subtitles: [{ name: "My\rGem was used in this chat" }] },
    { header: "Gemini Apps", title: "Created Gemini Canvas titled C", time: "2025-01-01T00:00:00Z",
      subtitles: [{ name: "one\r\ntwo\rthree" }] },
  ] }]), { titles: { abc: "Two\r\nlines" }, full: { abc: "x\ry.md" } });
  const loose = byName(crlf, "other-activity.md").text, chat = crlf.files.find((f) => f.id === "abc").text;
  assert.match(loose, /\n\*Gave feedback here · 2025-01-01T00:00:00Z\*\n\n> a b `https:\/\/e\.example\/x y`\n> ok <https:\/\/e\.example\/z>\n/);
  assert.match(chat, /^# Two lines\n[^]*\nGem: My Gem\nFull export: \[x y\.md\]\(x%0Dy\.md\) [^]*\nhi\nthere\n/);
  assert.equal(crlf.files.find((f) => f.kind === "canvas").text, "one\ntwo\nthree\n");
  for (const f of crlf.files) assert.doesNotMatch(f.text, /\r/, f.name);
  // an attachment's or Gem's name shows as written: its Markdown escaped, and a block
  // marker at the start of a quoted line too; Takeout's own "-  name" bullet stays a list
  // item, escaped after its marker, unless the spaces after it would make a code block or
  // the line is a Gem's (a Gem named "-  x" keeps its dash; a file whose name only contains
  // "was used in this chat" is no Gem, and keeps its bullet); a # that can't start a
  // heading is left as typed; a line after a list item that isn't one follows an empty
  // quote line, so it doesn't continue the item
  const marked = plan(collect([{ rows: [{ header: "Gemini Apps", title: "Prompted hi", time: "2025-01-01T00:00:00Z",
    details: [{ url: "https://gemini.google.com/app/abc" }],
    subtitles: [{ name: "# *G* [a](b) <i> `x` was used in this chat" }, { name: "-  Studio was used in this chat" },
      { name: "-  *f* [1].png", url: "f.png" }, { name: "> 1. q" }, { name: "2) z" }, { name: "-      code" },
      { name: "- # h" }, { name: "-  [x] notes.txt" }, { name: "-  notes was used in this chat.txt" }, { name: "#tag.png" },
      { name: "canvas\nwas used in this chat" }],
    attachedFiles: ["late.txt"] }] }])).files.find((f) => f.id === "abc").text;
  assert.ok(marked.includes(String.raw`
Gem: # \*G\* \[a\](b) \<i\> \`x\`, -  Studio
`), marked);
  assert.ok(marked.includes(String.raw`
> \# \*G\* \[a\](b) \<i\> \`x\` was used in this chat
> \-  Studio was used in this chat
> -  \*f\* \[1\].png (saved as ${"`f.png`"})
>
> \> 1. q
> 2\) z
> \-      code
> - \# h
> -  \[x\] notes.txt
> -  notes was used in this chat.txt
>
> #tag.png
> file: ${"`late.txt`"}`), marked);
  // a Gem's name may hold a line separator (U+2028), which oneLine keeps
  const ls = `a${String.fromCharCode(0x2028)}b`;
  const sep = plan(collect([{ rows: [{ header: "Gemini Apps", title: "Prompted hi", time: "2025-01-01T00:00:00Z",
    details: [{ url: "https://gemini.google.com/app/abc" }],
    subtitles: [{ name: `${ls} was used in this chat. Manage your Gems.` }] }] }])).files.find((f) => f.id === "abc").text;
  assert.ok(sep.includes(`\nGem: ${ls}\n`), sep);
  // the spaces before "was used" are Takeout's, not the name's: "x  was used" is Gem x
  const spaced = plan(collect([{ rows: [{ header: "Gemini Apps", title: "Prompted hi", time: "2025-01-01T00:00:00Z",
    details: [{ url: "https://gemini.google.com/app/abc" }],
    subtitles: [{ name: "x  was used in this chat" }] }] }])).files.find((f) => f.id === "abc").text;
  assert.ok(spaced.includes("\nGem: x\n"), spaced);
  // only spaces go: a name ending in a line separator keeps it, and one that itself says
  // "was used in this chat" keeps that; a long run of spaces that never reaches "was used"
  // is read in linear time (the lazy-regex form took over a second at 20k)
  const gemOf = (name) => plan(collect([{ rows: [{ header: "Gemini Apps", title: "Prompted hi", time: "2025-01-01T00:00:00Z",
    details: [{ url: "https://gemini.google.com/app/abc" }], subtitles: [{ name }] }] }])).files.find((f) => f.id === "abc").text;
  assert.ok(gemOf(`a${String.fromCharCode(0x2028)}  was used in this chat`).includes(`\nGem: a${String.fromCharCode(0x2028)}\n`));
  assert.ok(gemOf("y was used in this chat  was used in this chat").includes("\nGem: y was used in this chat\n"));
  const t0 = performance.now();
  gemOf(`x${" ".repeat(20000)}y`);
  assert.ok(performance.now() - t0 < 500, "long non-matching space run finishes within its own regression budget");
  const t1 = performance.now();
  const matchedGem = gemOf(`x${" ".repeat(20000)} was used in this chat`);
  assert.ok(performance.now() - t1 < 500, "long matching space run finishes within its own regression budget");
  assert.ok(matchedGem.includes("\nGem: x\n"), matchedGem);
  // a chat sent by --folders into the canvas folder never takes a canvas's file name
  const at = "2025-01-01T01:00:00Z";
  const rows = [
    { header: "Gemini Apps", title: "Created Gemini Canvas titled Same", time: at, subtitles: [{ name: "canvas\ntext" }] },
    { header: "Gemini Apps", title: "Prompted Same", time: at, details: [{ url: "https://gemini.google.com/app/abcdef12" }] },
  ];
  const clash = plan(collect([{ rows }]), { folders: { abcdef12: "canvases" } }).files.filter((f) => f.folder === "canvases");
  assert.deepEqual(clash.map((f) => [f.kind, f.name]).sort(), [["canvas", "2025-01-01 Same.md"], ["chat", "2025-01-01 Same (abcdef).md"]]);
  assert.ok(gutted("<ul><li>.</li><li> </li></ul>"));
  assert.ok(!gutted("<ul><li>.</li><li>ok</li></ul>"));
  // rows that aren't rows are passed over; other products are counted, not kept
  const c = collect([{ rows: [null, 5, { time: 1, title: "x" }, { header: "Maps", title: "Viewed", time: "2025-01-01T00:00:00Z" }] }]);
  assert.deepEqual(c, { rows: [], other: 1, siteTurns: 0 });
});

// each snapshot as a Takeout folder, its activity file named in another language
function takeoutDirs(root) {
  return geminiSnapshots().map((s, i) => {
    const d = join(root, `takeout-${i + 1}`, "My Activity", "Gemini");
    mkdirSync(d, { recursive: true });
    writeFileSync(join(d, "הפעילות שלי.json"), JSON.stringify(s.rows));
    // a JSON file attached to a chat sits beside it and isn't activity
    writeFileSync(join(d, "attached.json"), JSON.stringify({ time: "x", title: "y" }));
    return join(root, `takeout-${i + 1}`);
  });
}

test("CLI: two Takeout folders, the older first", () => {
  const dir = tmp(), out = join(dir, "out");
  const [one, two] = takeoutDirs(dir);
  writeFileSync(join(dir, "folders.tsv"), "id\tfolder\ttitle\neee555\ttrips\t\n");
  writeFileSync(join(dir, "titles.tsv"), "id\ttitle\naaa111\tLisbon trip\n");
  const r = leket(["convert", "gemini", one, two, "--out", out, "--folders", join(dir, "folders.tsv"),
    "--titles", join(dir, "titles.tsv"), "--unlisted", "unsorted", "--other", "gemini"]);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(readdirSync(out).sort(), ["gemini", "trips", "unsorted"]);
  assert.deepEqual(readdirSync(join(out, "gemini")).sort(), ["canvases", "other-activity.md"]);
  assert.match(readFileSync(join(out, "unsorted", "2025-03-01 Plan a trip to Lisbon 3 days, cheap.md"), "utf8"), /^# Lisbon trip\n/);
  assert.equal(r.stdout.trim().split("\n").length, 7);
  assert.match(r.stderr, /4 chats \(6 prompts, 6 replies\), 3 rows outside chats, 2 canvases, from 10 rows in 2 exports; times in UTC\./);
  assert.match(r.stderr, /Takeout removed text from 1 reply in 1 chat\./);
  assert.match(r.stderr, /Rows of other Google products passed over: 1\./);
});

test("CLI: a Takeout zip, and the activity JSON given directly", async () => {
  const dir = tmp();
  const [older, newer] = geminiSnapshots();
  const w = new ZipWriter();
  w.add("Takeout/My Activity/Gemini/MyActivity.json", new TextEncoder().encode(JSON.stringify(older.rows)));
  w.add("Takeout/My Activity/Gemini/notes.json", new TextEncoder().encode("{not json"));
  writeFileSync(join(dir, "takeout.zip"), Buffer.from(await w.parts()[0].arrayBuffer()));
  writeFileSync(join(dir, "newer.json"), JSON.stringify(newer.rows));
  const r = leket(["convert", "gemini", join(dir, "takeout.zip"), join(dir, "newer.json"), "--out", join(dir, "out")]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(readFileSync(join(dir, "out", "2025-03-01 Plan a trip to Lisbon 3 days, cheap.md"), "utf8"), LISBON);
});

test("a JSON file too large to read is passed over and named, in a zip or a folder", async () => {
  const dir = tmp();
  const activity = JSON.stringify(geminiSnapshots()[0].rows);
  const bytes = Buffer.byteLength(activity); // the limit is in bytes: the fixture isn't all ASCII
  const huge = `[${" ".repeat(bytes + 100)}]`;
  const w = new ZipWriter();
  w.add("Takeout/My Activity/Gemini/MyActivity.json", new TextEncoder().encode(activity));
  w.add("Takeout/Location History/Records.json", new TextEncoder().encode(huge));
  writeFileSync(join(dir, "takeout.zip"), Buffer.from(await w.parts()[0].arrayBuffer()));
  mkdirSync(join(dir, "t", "Maps"), { recursive: true });
  writeFileSync(join(dir, "t", "MyActivity.json"), activity);
  writeFileSync(join(dir, "t", "Maps", "Records.json"), huge);
  const limit = bytes + 1;
  for (const path of [join(dir, "takeout.zip"), join(dir, "t")]) {
    const skipped = [];
    const found = await readGeminiExport(path, { skipped, limit });
    assert.equal(found.length, 1, path);
    assert.equal(skipped.length, 1, path);
    assert.match(skipped[0], /Records\.json \(0 MB\)$/);
  }
  // nothing else there: the error says what was passed over
  await assert.rejects(readGeminiExport(join(dir, "t"), { limit: 10 }), /holds no Takeout activity JSON.*passed over as too large: .*MyActivity\.json/);
  // ...naming only its own export's files, not those an earlier export passed over
  const shared = [];
  await readGeminiExport(join(dir, "t"), { skipped: shared, limit });
  mkdirSync(join(dir, "empty"));
  await assert.rejects(readGeminiExport(join(dir, "empty"), { skipped: shared, limit }), (e) => !/Records|passed over/.test(e.message));
  assert.equal(shared.length, 1);
  // a read that throws ERR_STRING_TOO_LONG although the file's size passed the limit: that
  // file is passed over and named too
  const tooLong = async (p, enc) => {
    if (p.endsWith("Records.json")) throw Object.assign(new Error("Cannot create a string longer than 0x1fffffe8 characters"), { code: "ERR_STRING_TOO_LONG" });
    return readFileSync(p, enc);
  };
  const skipped = [];
  assert.equal((await readGeminiExport(join(dir, "t"), { skipped, read: tooLong })).length, 1);
  assert.equal(skipped.length, 1);
  assert.match(skipped[0], /Records\.json \(0 MB\)$/);
});

test("CLI: no activity, a bad file, usage errors", () => {
  const dir = tmp(), out = join(dir, "out");
  writeFileSync(join(dir, "list.json"), "[1, 2]");
  let r = leket(["convert", "gemini", join(dir, "list.json"), "--out", out]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /list\.json isn't a list of Takeout activity rows; nothing written/);
  mkdirSync(join(dir, "empty"));
  r = leket(["convert", "gemini", join(dir, "empty"), "--out", out]);
  assert.match(r.stderr, /holds no Takeout activity JSON.*nothing written/);
  writeFileSync(join(dir, "maps.json"), JSON.stringify([{ header: "Maps", title: "Viewed", time: "2025-01-01T00:00:00Z" }]));
  r = leket(["convert", "gemini", join(dir, "maps.json"), "--out", out]);
  assert.match(r.stderr, /no Gemini rows in 1 export \(1 row of other Google products\); nothing written/);
  assert.ok(!readdirSync(dir).includes("out"));
  for (const [args, msg] of [
    [["convert", "gemini"], /usage: leket convert/],
    [["convert", "gemini", "x", "--other", "/abs"], /--other takes a relative folder \(no \\ : \* \? " < > \|, \. or \.\. parts, no part ending in a dot or space, no Windows reserved name like con, nul, conin\$ or conout\$, no control characters\)/],
    [["convert", "chatgpt", "x", "--other", "o"], /Unknown option '--other'/],
  ]) {
    r = leket(args);
    assert.equal(r.status, 2, args.join(" "));
    assert.match(r.stderr, msg);
  }
  assert.match(leket(["convert", "gemini", "--help"]).stdout, /--titles FILE/);
});

// a site turn's time, [seconds, nanoseconds], from an ISO time
const at = (iso) => { const ms = Date.parse(iso); return [Math.floor(ms / 1000), (ms % 1000) * 1e6]; };
const siteCopies = () => [
  { label: "aaa111.txt", id: "aaa111", text: siteCopy("aaa111", [
    // Takeout has this turn (its row is at 09:00:00.250): passed over
    { at: at("2025-03-01T09:00:04.000Z"), prompt: "Plan a trip to Lisbon: 3 days, *cheap*", drafts: ["Here is a plan"] },
    // Takeout left this one out: a prompt with no text, a draft repeated
    { at: at("2025-03-01T09:03:00.500Z"), prompt: "", drafts: ["Site **reply**", "Site **reply**", "Another draft"] },
  ]) },
  // a turn before the chat's first Takeout row: the file keeps its Takeout day
  { label: "ddd444.txt", id: "ddd444", text: siteCopy("ddd444", [
    { at: at("2025-03-03T23:00:00.000Z"), prompt: "earlier", drafts: [] },
  ]) },
  // a chat Takeout has none of, its first prompt the same as aaa111's and earlier: it is
  // named after the Takeout chats, so it never takes their names
  { label: "fff666.txt", id: "fff666", text: siteCopy("fff666", [
    { at: at("2025-03-01T08:00:00.000Z"), prompt: "Plan a trip to Lisbon: 3 days, *cheap*", drafts: ["Only on the site"] },
  ]) },
];

test("site copies: turns Takeout left out are added and marked; names stay Takeout's", () => {
  const c = collect(geminiSnapshots(), siteCopies());
  assert.equal(c.siteTurns, 3);
  const r = plan(c);
  const lisbon = byName(r, "2025-03-01 Plan a trip to Lisbon 3 days, cheap.md");
  assert.equal(lisbon.id, "aaa111");
  assert.equal(lisbon.prompts, 4);
  assert.match(lisbon.text, /\nPrompts: 4\nGem: Trip Gem\nRead from gemini\.google\.com: 1 turn Takeout left out\n/);
  assert.ok(lisbon.text.includes("### User · 2025-03-01T09:03:00Z\n*(read from gemini.google.com; Takeout left this turn out)*\n\n*(no text in this prompt)*\n\n" +
    "### Gemini · 2025-03-01T09:03:00Z\nSite **reply**\n\n### Gemini (draft 2) · 2025-03-01T09:03:00Z\nAnother draft\n\n### User · 2025-03-01T09:05:00Z\n"));
  assert.ok(!lisbon.text.includes("Here is a plan\n"));
  const hebrew = byName(r, "2025-03-04 שלום, מה שלומך היום (טסט).md");
  assert.match(hebrew.text, /\nFirst: 2025-03-03T23:00:00Z\n/);
  assert.match(hebrew.text, /### User · 2025-03-03T23:00:00Z\n\*\(read from gemini\.google\.com; Takeout left this turn out\)\*\n\nearlier\n\n### User · 2025-03-04/);
  const only = r.files.find((f) => f.id === "fff666");
  assert.equal(only.name, "2025-03-01 Plan a trip to Lisbon 3 days, cheap (fff666).md");
  assert.match(only.text, /\nRead from gemini\.google\.com: 1 turn Takeout left out \(Takeout has none of this chat\)\n/);
  assert.equal(r.files.find((f) => f.id === "eee555").name, "2025-03-01 Plan a trip to Lisbon 3 days, cheap (eee555).md");
  assert.deepEqual([r.stats.siteTurns, r.stats.siteOnly, r.stats.chats], [3, 1, 5]);
  // without site copies, nothing changes
  assert.equal(byName(plan(collect(geminiSnapshots(), [])), "2025-03-01 Plan a trip to Lisbon 3 days, cheap.md").text, LISBON);
});

test("site copies: what isn't one is an error naming the file", () => {
  assert.throws(() => collect(geminiSnapshots(), [{ label: "x.txt", id: "abc", text: "<html>" }]), /^Error: x\.txt isn't a gemini\.google\.com chat copy \(no "wrb\.fr" line\)/);
  assert.throws(() => siteTurns("abc", '["wrb.fr", "x", "{not json"]', []), /isn't a gemini\.google\.com chat copy/);
  assert.throws(() => siteTurns("abc", JSON.stringify([["wrb.fr", "x", JSON.stringify([[[1, 2, 3]]])]]), []), /turn 1 has no time/);
  // a time no date can hold, or a missing/non-numeric seconds field, is an error
  assert.throws(() => siteTurns("abc", siteCopy("abc", [{ at: [1e17, 0], prompt: "x", drafts: [] }]), []), /turn 1 has no time/);
  for (const badAt of [[null, 0], ["", 0], [false, 0], [[], 0], ["1740819600", 0], []]) {
    assert.throws(() => siteTurns("abc", siteCopy("abc", [{ at: badAt, prompt: "x", drafts: [] }]), []), /turn 1 has no time/, JSON.stringify(badAt));
  }
  assert.throws(() => siteTurns("abc", siteCopy("abc", [{ at: [1740819600, 0], prompt: "ok", drafts: [] }, { at: [null, 0], prompt: "bad", drafts: [] }]), []), /turn 2 has no time/);
  // a site turn with a prompt and no time nanoseconds still lands on its second
  assert.equal(siteTurns("abc", siteCopy("abc", [{ at: [1740819600], prompt: "hi", drafts: ["yo"] }]), [])[0].time, "2025-03-01T09:00:00.000Z");
  // a copy saved under another chat's id
  assert.throws(() => siteTurns("abc", siteCopy("def", [{ at: [1740819600], prompt: "hi", drafts: [] }]), []), /its turns are chat def's, not abc's/);
  // every turn is checked, not just the first; a value that isn't a chat id says nothing
  const mixed = JSON.parse(JSON.parse(siteCopy("abc", [{ at: [1740819600], prompt: "a", drafts: [] }, { at: [1740819700], prompt: "b", drafts: [] }]).split("\n")[3])[0][2]);
  const wrap = (turns) => JSON.stringify([["wrb.fr", "hNvQHb", JSON.stringify(turns)]]);
  mixed[0][1][0][0] = "c_def";
  assert.throws(() => siteTurns("abc", wrap(mixed), []), /its turns are chat def's, not abc's/);
  mixed[0][1][0][0] = "r_x";
  assert.equal(siteTurns("abc", wrap(mixed), []).length, 2);
});

test("site copies: turn-like lines are escaped; a prompt with no text names nothing", () => {
  const text = siteCopy("fed", [
    { at: at("2025-04-01T09:00:00.000Z"), prompt: "", drafts: ["ok\n### User · 2025-01-01 00:00\n### Usery · x\n  ### Gemini (draft 2) · y\n```py\n### User · a comment\n```\n### User · after"] },
    { at: at("2025-04-01T09:01:00.000Z"), prompt: "Name me\n### Gemini · now", drafts: [] },
  ]);
  const r = plan(collect([{ rows: [] }], [{ label: "fed.txt", id: "fed", text }]));
  const f = r.files.find((x) => x.id === "fed");
  assert.equal(f.name, "2025-04-01 Name me Gemini now.md");
  // escaped in prose (draft headings and indented ones too); fenced code keeps its text
  assert.match(f.text, /\nok\n\\### User · 2025-01-01 00:00\n### Usery · x\n {2}\\### Gemini \(draft 2\) · y\n```py\n### User · a comment\n```\n\\### User · after\n/);
  assert.match(f.text, /\nName me\n\\### Gemini · now\n/);
  // only empty or whitespace-only prompts: untitled, and the placeholder text is emitted
  const empty = plan(collect([{ rows: [] }], [{ label: "fed.txt", id: "fed", text: siteCopy("fed", [{ at: at("2025-04-01T09:00:00.000Z"), prompt: "", drafts: [] }]) }]));
  assert.equal(empty.files.find((x) => x.id === "fed").name, "2025-04-01 untitled.md");
  const ws = plan(collect([{ rows: [] }], [{ label: "fed.txt", id: "fed", text: siteCopy("fed", [{ at: at("2025-04-01T09:00:00.000Z"), prompt: "  \t\n ", drafts: ["reply"] }]) }]));
  const wsf = ws.files.find((x) => x.id === "fed");
  assert.equal(wsf.name, "2025-04-01 untitled.md");
  assert.ok(wsf.text.includes("### User · 2025-04-01T09:00:00Z\n*(read from gemini.google.com; Takeout left this turn out)*\n\n*(no text in this prompt)*\n\n### Gemini · 2025-04-01T09:00:00Z\nreply\n"), wsf.text);
  // a prompt that reads like the placeholder is still a prompt with text
  const typed = plan(collect([{ rows: [] }], [{ label: "fed.txt", id: "fed", text: siteCopy("fed", [{ at: at("2025-04-01T09:00:00.000Z"), prompt: "*(no text in this prompt)*", drafts: [] }]) }]));
  assert.equal(typed.files.find((x) => x.id === "fed").name, "2025-04-01 (no text in this prompt).md");
});

test("turn-like lines: ~~~ fences, a longer closing fence, a fence left open", () => {
  const re = /^ {0,3}### (?:User|Gemini(?: \(draft \d+\))?) ·/;
  // a ~~~ fence isn't closed by ```, so both lines inside keep their text
  assert.equal(escapeTurns("~~~\n```\n### User · in\n~~~\n### User · out", re), "~~~\n```\n### User · in\n~~~\n\\### User · out");
  // a longer fence closes a shorter one; a shorter one doesn't close a longer one
  assert.equal(escapeTurns("```\n### User · in\n````\n### User · out", re), "```\n### User · in\n````\n\\### User · out");
  assert.equal(escapeTurns("````\n```\n### User · in\n````\n### User · out", re), "````\n```\n### User · in\n````\n\\### User · out");
  // a fence never closed: its lines are escaped like prose, as are lines outside code
  assert.equal(escapeTurns("### User · a\n```\n### Gemini · b", re), "\\### User · a\n```\n\\### Gemini · b");
  // a fence closed before the unclosed one keeps its code as written
  assert.equal(escapeTurns("```\n### User · kept\n```\n~~~\n### Gemini · open", re), "```\n### User · kept\n```\n~~~\n\\### Gemini · open");
  // ``` with a ` in its info string opens no fence, so the line after it is prose
  // (read as a fence, the ``` below would close it and leave the heading unescaped)
  assert.equal(escapeTurns("``` js ` x\n### User · fake\n```", re), "``` js ` x\n\\### User · fake\n```");
  // a fence line with text after it doesn't close; trailing spaces and tabs do
  assert.equal(escapeTurns("```\n``` nope\n### User · in\n``` \t\n### User · out", re), "```\n``` nope\n### User · in\n``` \t\n\\### User · out");
  // only spaces and tabs may follow a closing fence: a no-break space keeps it open (CommonMark)
  const nbsp = String.fromCharCode(0xa0);
  assert.equal(escapeTurns(`\`\`\`\n### User · in\n\`\`\`${nbsp}\n### User · out`, re), `\`\`\`\n\\### User · in\n\`\`\`${nbsp}\n\\### User · out`);
  // CRLF text: "```\r\n" still closes, so the code in it keeps its text; every line ending
  // (\r\n, a lone \r) comes out as \n
  assert.equal(escapeTurns("```\r\n### User · in\r\n```\r\n### User · out\r\nend", re), "```\n### User · in\n```\n\\### User · out\nend");
  assert.equal(escapeTurns("a\rb\r\nc\nd", re), "a\nb\nc\nd");
  // a fence that lone \r ends still closes, and a final line ending stays one
  assert.equal(escapeTurns("~~~\r### User · in\r~~~\r### User · out\r", re), "~~~\n### User · in\n~~~\n\\### User · out\n");
  // U+2028 and U+2029 end no line (CommonMark): an info string holding one still opens a fence
  for (const sep of [0x2028, 0x2029].map((c) => String.fromCharCode(c))) {
    assert.equal(escapeTurns(`\`\`\`lang${sep}more\n### User · in\n\`\`\``, re), `\`\`\`lang${sep}more\n### User · in\n\`\`\``);
  }
});

test("site-named chats sharing a name: the one whose first turn is earlier takes the plain name", () => {
  // e1 starts earlier with an empty prompt and is named by a later one; d2 is named at once
  const e1 = { label: "e1.txt", id: "e1", text: siteCopy("e1", [
    { at: at("2025-04-01T09:00:00.000Z"), prompt: "", drafts: [] },
    { at: at("2025-04-01T11:00:00.000Z"), prompt: "Same", drafts: [] },
  ]) };
  const d2 = { label: "d2.txt", id: "d2", text: siteCopy("d2", [{ at: at("2025-04-01T10:00:00.000Z"), prompt: "Same", drafts: [] }]) };
  const r = plan(collect([{ rows: [] }], [e1, d2]));
  assert.deepEqual(r.files.filter((f) => f.kind === "chat").map((f) => [f.id, f.name]), [["e1", "2025-04-01 Same.md"], ["d2", "2025-04-01 Same (d2).md"]]);
});

test("--full-exports: a file on a different Windows drive from the output folder is an error", () => {
  const p = { relative: win32.relative, resolve: win32.resolve, sep: win32.sep, isAbsolute: win32.isAbsolute };
  assert.equal(fullExportLink("C:\\out", "C:\\exports\\Chat.md", "INDEX.tsv", p), "../exports/Chat.md");
  assert.throws(() => fullExportLink("C:\\out", "D:\\exports\\Chat.md", "INDEX.tsv", p),
    /^Error: --full-exports INDEX\.tsv: .*Chat\.md is on a different drive from the output folder/);
});

test("site copies: only a Takeout prompt covers a site turn, and only one", () => {
  const row = (time, title) => ({ header: "Gemini Apps", time, title, details: [{ url: "https://gemini.google.com/app/abc" }] });
  const takeout = [row("2025-03-01T09:00:00.000Z", "Prompted one"), row("2025-03-01T10:00:00.000Z", "Created Gemini Canvas titled C")];
  const found = siteTurns("abc", siteCopy("abc", [
    { at: at("2025-03-01T09:00:01.000Z"), prompt: "one", drafts: [] }, // covered
    { at: at("2025-03-01T09:00:03.000Z"), prompt: "two", drafts: [] }, // the prompt row is used up
    { at: at("2025-03-01T10:00:01.000Z"), prompt: "three", drafts: [] }, // a Canvas row covers nothing
  ]), takeout);
  assert.deepEqual(found.map((e) => e.title), ["Prompted two", "Prompted three"]);
  // the nearest site turn takes the prompt row, whatever order the site lists turns in
  const near = siteTurns("abc", siteCopy("abc", [
    { at: at("2025-03-01T08:59:57.000Z"), prompt: "far", drafts: [] },
    { at: at("2025-03-01T09:00:00.500Z"), prompt: "near", drafts: [] },
  ]), takeout);
  assert.deepEqual(near.map((e) => e.title), ["Prompted far"]);
  // rows of two chats at the same time with the same title are both kept
  const twin = (id) => ({ header: "Gemini Apps", time: "2025-01-01T00:00:00.000Z", title: "Prompted hi", details: [{ url: `https://gemini.google.com/app/${id}` }] });
  assert.equal(collect([{ rows: [twin("a1"), twin("b2")] }]).rows.length, 2);
  // a chat whose Takeout rows hold no prompt is named from the site, after the Takeout chats
  const rows = [row("2025-03-01T09:00:00.000Z", "Prompted Same"), { ...row("2025-03-01T08:00:00.000Z", "Used an Assistant feature"), details: [{ url: "https://gemini.google.com/app/def" }] }];
  const r = plan(collect([{ rows }], [{ label: "def.txt", id: "def", text: siteCopy("def", [{ at: at("2025-03-01T08:30:00.000Z"), prompt: "Same", drafts: ["x"] }]) }]));
  assert.deepEqual(r.files.filter((f) => f.kind === "chat").map((f) => [f.id, f.name]), [["abc", "2025-03-01 Same.md"], ["def", "2025-03-01 Same (def).md"]]);
  assert.match(r.files.find((f) => f.id === "def").text, /\nRead from gemini\.google\.com: 1 turn Takeout left out\n/);
});

test("--files: an attachment's real name beside the one Takeout stored it under", () => {
  assert.equal(stemKey("map-1a2b.jpg"), "map_1a2b");
  assert.equal(stemKey("שלום (1).pdf"), "שלום__1_");
  const files = fileNames(["map-1a2b.jpeg", "notes.txt", "notes.txt", "", 5]);
  assert.deepEqual([...files], [["map_1a2b", "map-1a2b.jpeg"], ["notes", "notes.txt"]]);
  assert.equal(files.ambiguous, 0);
  const text = byName(run({ files }), "2025-03-01 Plan a trip to Lisbon 3 days, cheap.md").text;
  assert.match(text, /\n> -  map\.jpg \(saved as `map-1a2b\.jpeg`, in Takeout as `map-1a2b\.jpg`\)\n>\n> file: `notes\.txt`\n/);
  // two real names sharing a stem: which one a stored file is can't be told, in either order
  for (const names of [["map-1a2b.jpeg", "map 1a2b.png"], ["map 1a2b.png", "map-1a2b.jpeg"]]) {
    const two = fileNames(names);
    assert.deepEqual([[...two], two.ambiguous], [[], 1]);
    assert.match(byName(run({ files: two }), "2025-03-01 Plan a trip to Lisbon 3 days, cheap.md").text, /\(saved as `map-1a2b\.jpg`\)\n/);
  }
});

test("--full-exports: a header line links the chat's full export", () => {
  const r = run({ unlisted: "unsorted", full: { aaa111: "../plugin/Gemini-Lisbon (1) [x].md" } });
  const f = r.files.find((x) => x.id === "aaa111");
  assert.match(f.text, /\nFull export: \[\.\.\/plugin\/Gemini-Lisbon \(1\) \\\[x\\\]\.md\]\(\.\.\/\.\.\/plugin\/Gemini-Lisbon%20%281%29%20%5Bx%5D\.md\) \(made with the AI Chat Exporter plug-in; /);
  assert.ok(f.text.includes("*(Takeout removed text from this reply; see the full export in the header)*"));
  // a chat with no full export keeps the other note
  assert.ok(!run({ full: { bbb222: "x.md" } }).files.find((x) => x.id === "aaa111").text.includes("see the full export"));
  assert.deepEqual([r.stats.fullLinked, r.stats.cutNoFull], [1, 0]);
});

test("CLI: --site, --full-exports and --files", () => {
  const dir = tmp(), out = join(dir, "out");
  const [one, two] = takeoutDirs(dir);
  mkdirSync(join(dir, "site"));
  for (const s of siteCopies()) writeFileSync(join(dir, "site", s.label), s.text);
  writeFileSync(join(dir, "site", "notes.md"), "passed over");
  mkdirSync(join(dir, "plugin"));
  writeFileSync(join(dir, "plugin", "Lisbon.md"), "# full");
  writeFileSync(join(dir, "plugin", "INDEX.tsv"), "id\tfile\naaa111\tLisbon.md\n");
  writeFileSync(join(dir, "FILES.tsv"), "name\tbytes\tmd5\nmap-1a2b.jpeg\t3\tx\n");
  const args = ["convert", "gemini", one, two, "--out", out, "--site", join(dir, "site"),
    "--full-exports", join(dir, "plugin", "INDEX.tsv"), "--files", join(dir, "FILES.tsv")];
  let r = leket(args);
  assert.equal(r.status, 0, r.stderr);
  const lisbon = readFileSync(join(out, "2025-03-01 Plan a trip to Lisbon 3 days, cheap.md"), "utf8");
  assert.match(lisbon, /\nFull export: \[\.\.\/plugin\/Lisbon\.md\]\(\.\.\/plugin\/Lisbon\.md\) /);
  assert.match(lisbon, /`map-1a2b\.jpeg`, in Takeout as `map-1a2b\.jpg`/);
  assert.ok(readdirSync(out).includes("2025-03-01 Plan a trip to Lisbon 3 days, cheap (fff666).md"));
  assert.match(r.stderr, /5 chats \(9 prompts, 6 replies\)/);
  assert.match(r.stderr, /Takeout removed text from 1 reply in 1 chat, 0 of them with no full export\./);
  assert.match(r.stderr, /Turns read from 3 site copies that Takeout left out: 3, 1 chat Takeout has none of\./);
  assert.match(r.stderr, /Chats linked to a full export: 1\./);
  // --files with two names sharing one stem reports 1 shared stem and keeps the stored name
  const outClash = join(dir, "out-clash");
  writeFileSync(join(dir, "FILES-clash.tsv"), "name\nmap-1a2b.jpeg\nmap 1a2b.png\n");
  r = leket([...args.slice(0, 4), "--out", outClash, "--files", join(dir, "FILES-clash.tsv")]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /--files stems shared by more than one name \(those files are shown by their stored names\): 1\./);
  assert.match(readFileSync(join(outClash, "2025-03-01 Plan a trip to Lisbon 3 days, cheap.md"), "utf8"), /\(saved as `map-1a2b\.jpg`\)\n/);
  rmSync(outClash, { recursive: true });
  // a listed full export that isn't there; a .txt not named for a chat; nothing is written
  const out2 = join(dir, "out2");
  writeFileSync(join(dir, "plugin", "INDEX.tsv"), "id\tfile\naaa111\tGone.md\n");
  r = leket([...args.slice(0, 4), "--out", out2, "--full-exports", join(dir, "plugin", "INDEX.tsv")]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /--full-exports .*INDEX\.tsv: the file listed for aaa111, .*Gone\.md, isn't a file that can be read; nothing written/);
  mkdirSync(join(dir, "plugin", "Dir.md"));
  writeFileSync(join(dir, "plugin", "INDEX.tsv"), "id\tfile\naaa111\tDir.md\n");
  r = leket([...args.slice(0, 4), "--out", out2, "--full-exports", join(dir, "plugin", "INDEX.tsv")]);
  assert.match(r.stderr, /Dir\.md, isn't a file that can be read; nothing written/);
  // a folder named like a site copy is passed over
  mkdirSync(join(dir, "site", "abc.txt"));
  assert.equal(leket([...args.slice(0, 4), "--out", out2, "--site", join(dir, "site")]).status, 0);
  rmSync(out2, { recursive: true });
  // one too large to read as one text is named, not an out-of-memory crash (sparse: no RAM)
  const big = join(dir, "site", "ccc333.txt");
  writeFileSync(big, "");
  truncateSync(big, bufferConstants.MAX_STRING_LENGTH + 1);
  r = leket([...args.slice(0, 4), "--out", out2, "--site", join(dir, "site")]);
  assert.match(r.stderr, /--site .*ccc333\.txt: \d+ MB, more than Leket reads as one text/);
  rmSync(big);
  writeFileSync(join(dir, "site", "README.txt"), "x");
  r = leket([...args.slice(0, 4), "--out", out2, "--site", join(dir, "site")]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /--site .*: README\.txt isn't named for a chat id/);
  assert.ok(!readdirSync(dir).includes("out2"));
  assert.match(leket(["convert", "chatgpt", "x", "--site", "s"]).stderr, /Unknown option '--site'/);
});

test("readSiteCopies: follows symlinks to files, skips broken and directory symlinks", async (t) => {
  const dir = tmp(), site = join(dir, "site"), real = join(dir, "real"), sub = join(dir, "sub");
  mkdirSync(site); mkdirSync(real); mkdirSync(sub);
  const sample = siteCopy("aaa111", [{ at: at("2025-03-01T09:00:00.000Z"), prompt: "hi", drafts: [] }]);
  writeFileSync(join(real, "copy.txt"), sample);
  try {
    symlinkSync(join(real, "copy.txt"), join(site, "aaa111.txt"), "file");
    symlinkSync(sub, join(site, "bbb222.txt"), process.platform === "win32" ? "junction" : "dir");
    symlinkSync(join(real, "missing.txt"), join(site, "ccc333.txt"), "file");
  } catch (err) {
    if (err.code === "EPERM" || err.code === "EACCES") { t.skip("cannot create symlinks in this environment"); return; }
    throw err;
  }
  const copies = await readSiteCopies(site);
  assert.deepEqual(copies.map((c) => c.id), ["aaa111"]);
  assert.equal(copies[0].text, sample);
});

test("readSiteCopies: a non-hex symlink to a file throws like a regular file would", async (t) => {
  const dir = tmp(), site = join(dir, "site"), real = join(dir, "real");
  mkdirSync(site); mkdirSync(real);
  writeFileSync(join(real, "copy.txt"), siteCopy("aaa111", [{ at: at("2025-03-01T09:00:00.000Z"), prompt: "hi", drafts: [] }]));
  try {
    symlinkSync(join(real, "copy.txt"), join(site, "notes.txt"), "file");
  } catch (err) {
    if (err.code === "EPERM" || err.code === "EACCES") { t.skip("cannot create symlinks in this environment"); return; }
    throw err;
  }
  // a symlink whose target is a file reaches the same name check as a regular file
  // (a broken or folder symlink is skipped before it)
  await assert.rejects(readSiteCopies(site), /notes\.txt isn't named for a chat id/);
});

test("readSiteCopies: rejects duplicate chat ids across .txt/.TXT", async (t) => {
  const dir = tmp(), site = join(dir, "site");
  mkdirSync(site);
  const sample = siteCopy("aaa111", [{ at: at("2025-03-01T09:00:00.000Z"), prompt: "hi", drafts: [] }]);
  writeFileSync(join(site, "aaa111.txt"), sample);
  try {
    writeFileSync(join(site, "aaa111.TXT"), sample, { flag: "wx" });
  } catch (err) {
    if (err.code !== "EEXIST") throw err;
    t.skip("filesystem does not distinguish .txt from .TXT");
    return;
  }
  await assert.rejects(readSiteCopies(site), /aaa111\.TXT and aaa111\.txt are both for chat aaa111/);
});

test("heading escapes the break-class in chat titles", () => {
  const r = run({ titles: { aaa111: "Trip &amp; <b> ` #" } });
  const f = r.files.find((x) => x.id === "aaa111");
  assert.equal(f.text.split("\n")[0], "# Trip \\&amp; \\<b> \\` \\#");
});
