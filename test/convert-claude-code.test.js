// `leket convert claude-code`: src/convert/claude-code.js turns transcript lines into turns
// and Markdown, bin/leket.js reads the .jsonl files and writes. Every record below is
// synthetic, shaped on Claude Code's transcript records (field names and nesting as it
// writes them). On real transcripts the port matched the private converter it replaces
// turn for turn, apart from the deliberate differences the module's header names.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { minute, plan, planSegments, redact, render, renderIndex, titleOf, turns } from "../src/convert/claude-code.js";
import { readClaudeCodeSessions } from "../bin/leket.js";

const here = dirname(fileURLToPath(import.meta.url));
const BIN = join(here, "..", "bin", "leket.js");
const leket = (args) => spawnSync(process.execPath, [BIN, ...args], { encoding: "utf8" });
const tmp = () => mkdtempSync(join(tmpdir(), "leket-claude-code-"));

// Record builders. at(n): n minutes after the fixture's start, 14:00 UTC (09:00 in New York).
const at = (n) => new Date(Date.UTC(2024, 2, 5, 14, n)).toISOString();
const base = (n, extra = {}) => ({ isSidechain: false, sessionId: "sess-0001-aaaa", timestamp: at(n), uuid: `u${n}`, ...extra });
const prompt = (n, content, origin = "human") => ({ ...base(n), type: "user", turnOrigin: origin, message: { role: "user", content } });
const reply = (n, ...blocks) => ({ ...base(n), type: "assistant", message: { role: "assistant", content: blocks } });
const text = (t) => ({ type: "text", text: t });
const tool = (id, name = "Bash", input = { command: "ls" }) => ({ type: "tool_use", id, name, input });
const result = (n, id, content, extra = {}) => ({ ...base(n), type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content }] }, ...extra });
const ask = (id, questions) => tool(id, "AskUserQuestion", { questions });

const run = (records) => {
  const t = turns();
  for (const r of records) t.feed(typeof r === "string" ? r : JSON.stringify(r));
  return t.end();
};
const shape = (s) => s.turns.map((t) => [t.role, t.text]);

test("a reply's text is kept only after its last tool call, joined, with the first kept block's time", () => {
  const s = run([
    prompt(0, "Count the files?"),
    reply(1, text("Let me look."), tool("t1")), // shown before a tool call: dropped
    result(2, "t1", "a\nb"),
    reply(3, text("Two files.")),
    reply(4, text("  Both are text.  ")),
  ]);
  assert.deepEqual(shape(s), [["user", "Count the files?"], ["assistant", "Two files.\n\nBoth are text."]]);
  assert.equal(s.turns[1].at, at(3));
});

test("a tool call in a later record drops the text before it", () => {
  const s = run([prompt(0, "Go"), reply(1, text("Thinking aloud")), reply(2, tool("t1")), result(3, "t1", "x"), reply(4, text("Done."))]);
  assert.deepEqual(shape(s), [["user", "Go"], ["assistant", "Done."]]);
});

test("AskUserQuestion: the text before it, the question and options, then the answers", () => {
  const s = run([
    prompt(0, "Pick for me"),
    reply(1, text("Two ways to go."), ask("q1", [{ question: "Which colour?", options: [{ label: "Blue", description: "calm" }, { label: "Red" }] }])),
    result(2, "q1", "User has answered", { toolUseResult: { questions: [], answers: { "Which colour?": "Blue" } } }),
    reply(3, ask("q2", [{ question: "Which shapes?", multiSelect: true, options: [{ label: "Square", description: "" }] }])),
    result(4, "q2", "x", { toolUseResult: { answers: { "Which shapes?": ["Square", "Circle"] } } }),
    reply(5, ask("q3", [{ question: "Proceed?", options: [] }])),
    result(6, "q3", "The user declined to answer", { toolUseResult: "Error: declined" }), // no answers: the tool's text
    reply(7, text("Blue it is.")),
  ]);
  assert.deepEqual(shape(s), [
    ["user", "Pick for me"],
    ["assistant", "Two ways to go.\n\n**Question:** Which colour?\n\n- Blue: calm\n- Red: "],
    ["user", "*(answering the question)*\n\nWhich colour? → **Blue**"],
    ["assistant", "**Question:** Which shapes?\n\n- Square: "],
    ["user", "*(answering the question)*\n\nWhich shapes? → **Square, Circle**"],
    ["assistant", "**Question:** Proceed?\n\n"],
    ["user", "*(answering the question)*\n\nThe user declined to answer"],
    ["assistant", "Blue it is."],
  ]);
  assert.deepEqual(s.turns.map((t) => !!t.answer), [false, false, true, false, true, false, true, false]);
});

test("two questions answered in one record: its answers go to the first, the second keeps its own text", () => {
  const s = run([
    prompt(0, "Ask twice"),
    reply(1, ask("q1", [{ question: "A?", options: [] }]), ask("q2", [{ question: "B?", options: [] }])),
    { ...base(2), type: "user", toolUseResult: { answers: { "A?": "yes" } },
      message: { role: "user", content: [{ type: "tool_result", tool_use_id: "q1", content: "x" }, { type: "tool_result", tool_use_id: "q2", content: "skipped" }] } },
  ]);
  assert.deepEqual(shape(s).filter(([r]) => r === "user").slice(1), [
    ["user", "*(answering the question)*\n\nA? → **yes**"],
    ["user", "*(answering the question)*\n\nskipped"],
  ]);
});

test("two questions in one record, answers naming the second: they go to the second, matched by question text", () => {
  const s = run([
    prompt(0, "Ask twice"),
    reply(1, ask("q1", [{ question: "A?", options: [] }]), ask("q2", [{ question: "B?", options: [] }])),
    { ...base(2), type: "user", toolUseResult: { answers: { "B?": "no" } },
      message: { role: "user", content: [{ type: "tool_result", tool_use_id: "q1", content: "skipped" }, { type: "tool_result", tool_use_id: "q2", content: "x" }] } },
  ]);
  assert.deepEqual(shape(s).filter(([r]) => r === "user").slice(1), [
    ["user", "*(answering the question)*\n\nskipped"],
    ["user", "*(answering the question)*\n\nB? → **no**"],
  ]);
});

test("plan: a session whose only turn from the person is an answer is kept, untitled", () => {
  const s = run([reply(0, ask("q1", [{ question: "Go?", options: [] }])), result(1, "q1", "x", { toolUseResult: { answers: { "Go?": "yes" } } })]);
  const { files, stats } = plan([{ ...s, id: "sess-0009", source: "s.jsonl" }]);
  assert.deepEqual(files.map((f) => f.name), ["2024-03-05 Untitled session.md"]);
  assert.equal(stats.sessions, 1);
});

test("an answer recorded as blocks is their text; an unrelated tool's output neither shows nor ends the reply", () => {
  const s = run([
    prompt(0, "Ask me"),
    reply(1, ask("q1", [{ question: "Sure?", options: [] }])),
    result(2, "q1", [text("yes"), { type: "image" }, text("really")]),
    reply(3, text("Part one.")),
    result(4, "other", "unrelated output"), // a tool call this reply never made: passed over
    reply(5, text("Part two.")),
  ]);
  assert.deepEqual(shape(s).slice(2), [["user", "*(answering the question)*\n\nyes\n\nreally"], ["assistant", "Part one.\n\nPart two."]]);
});

test("a prompt not typed by the person ends the reply but isn't shown; reminders are stripped", () => {
  const s = run([
    prompt(0, "Start"),
    reply(1, text("Working.")),
    prompt(2, "<task-notification>done</task-notification>", "task_notification"),
    { ...base(3), type: "user", isMeta: true, message: { role: "user", content: "meta" } }, // no turnOrigin
    reply(4, text("Finished.")),
    prompt(5, "<system-reminder>\nnoise\n</system-reminder>\n"), // only a reminder: dropped
    prompt(6, [text("Look <system-reminder>x</system-reminder>  here"), { type: "image", source: {} }, text("and here")]),
  ]);
  assert.deepEqual(shape(s), [["user", "Start"], ["assistant", "Working."], ["assistant", "Finished."], ["user", "Look here\n\nand here"]]);
  assert.equal(s.origins, 4);
});

test("a compaction's summary is recorded as the person's prompt but isn't shown; it ends the reply before it", () => {
  const s = run([
    prompt(0, "Keep going"),
    reply(1, text("On it.")),
    { ...prompt(2, "This session is being continued from a previous conversation. Summary: …"), isCompactSummary: true, isVisibleInTranscriptOnly: true },
    reply(3, text("Picking up.")),
    prompt(4, "Thanks"),
  ]);
  assert.deepEqual(shape(s), [["user", "Keep going"], ["assistant", "On it."], ["assistant", "Picking up."], ["user", "Thanks"]]);
  assert.equal(s.origins, 3); // the summary still counts as a record that says who typed it
  assert.equal(titleOf({ ...run([{ ...prompt(0, "Summary first"), isCompactSummary: true }, prompt(1, "Real start")]), title: "" }), "Real start");
  const last = run([prompt(0, "Go"), reply(1, text("Done.")), { ...prompt(2, "Summary last"), isCompactSummary: true }]);
  assert.deepEqual(shape(last), [["user", "Go"], ["assistant", "Done."]]);
});

test("subagents' records, other record types and odd shapes are passed over; a half-written line is counted", () => {
  const s = run([
    { type: "custom-title", customTitle: "Old name", sessionId: "sess-0001-aaaa" },
    prompt(0, "Hi"),
    { ...reply(1, text("Subagent text"), tool("s1")), isSidechain: true }, // neither shown nor clearing
    { ...prompt(2, "Subagent prompt"), isSidechain: true },
    reply(3, text("Hello.")),
    { type: "attachment", timestamp: at(4) },
    { ...base(5), type: "assistant" }, // no message
    { ...base(6), type: "assistant", message: { content: "plain string reply" } },
    reply(7, "not a block", null, text("   ")),
    "",
    "[1, 2]",
    { type: "custom-title", customTitle: "Line\none", sessionId: "sess-0001-aaaa" },
    '{"type":"assistant","message":{"content":[{"type":"te',
  ]);
  assert.deepEqual(shape(s), [["user", "Hi"], ["assistant", "Hello.\n\nplain string reply"]]);
  assert.equal(s.unparsed, 1);
  assert.equal(s.title, "Line\none");
  assert.equal(s.sessionId, "sess-0001-aaaa");
  assert.equal(titleOf(s), "Line one");
});

test("titleOf: the session's name, else the start of its first prompt, cut at a word", () => {
  const long = "Please help me rename every file in the photos folder so the dates sort properly";
  assert.equal(titleOf({ title: "", turns: [{ role: "user", text: `${long}\n\nmore` }] }), "Please help me rename every file in the photos folder so…");
  assert.equal(titleOf({ title: " ", turns: [{ role: "user", text: "Short\none" }] }), "Short one");
  assert.equal(titleOf({ title: "", turns: [{ role: "assistant", text: "x" }] }), "Untitled session");
  // an answer isn't a prompt: the first prompt names the session, even one typed to look
  // like an answer; a session of only answers is untitled
  assert.equal(titleOf({ title: "", turns: [{ role: "user", answer: true, text: "*(answering the question)*\n\nQ → **A**" }, { role: "user", text: "Real start" }] }), "Real start");
  assert.equal(titleOf({ title: "", turns: [{ role: "user", text: "*(answering myself)* ok" }] }), "*(answering myself)* ok");
  assert.equal(titleOf({ title: "", turns: [{ role: "user", answer: true, text: "*(answering the question)*\n\nQ → **A**" }] }), "Untitled session");
  // no space past the 30th character: cut at 60 code points, an emoji kept whole
  const smile = String.fromCodePoint(0x1f600);
  assert.equal(titleOf({ title: "", turns: [{ role: "user", text: `${"a".repeat(59)}${smile}b` }] }), `${"a".repeat(59)}${smile}…`);
  // a prompt of only a character JavaScript calls space but Python doesn't: still a title
  assert.equal(titleOf({ title: "", turns: [{ role: "user", text: String.fromCharCode(0xfeff) }] }), String.fromCharCode(0xfeff));
  assert.equal(titleOf({ title: "", turns: [{ role: "user", text: String.fromCharCode(0x3000) }] }), "Untitled session");
});

test("render: heading, span, labels and times in the zone given", () => {
  const s = { ...run([prompt(0, "Is it *on*?"), reply(2, text("It is."))]), id: "sess-0001-aaaa", source: "dir/sess.jsonl" };
  assert.equal(render(s, { user: "Wren", assistant: "Helper", timeZone: "America/New_York" }), [
    "# Is it \\*on\\*?",
    "",
    "Claude Code session `sess-0001-aaaa`, 2024-03-05 09:00 to 2024-03-05 09:02; 2 messages. Source: `dir/sess.jsonl`.",
    "",
    "## Wren · 2024-03-05 09:00", "", "Is it *on*?", "",
    "## Helper · 2024-03-05 09:02", "", "It is.", "",
  ].join("\n"));
  assert.equal(minute("not a time"), "");
  // a session name with a line break and a trailing #, and labels with markup, each stay on one heading line
  const named = { ...s, title: "Fix\n# the build #" };
  const r = render(named, { user: "*me*", assistant: "C#", timeZone: "UTC" });
  assert.match(r, /^# Fix # the build \\#\n/);
  assert.match(r, /\n## \\\*me\\\* · 2024-03-05 14:00\n/);
  assert.match(r, /\n## C# · 2024-03-05 14:02\n/);
});

test("plan: oldest first, clashing names told apart by the session id, empty sessions counted by kind", () => {
  const sess = (id, n, records) => ({ ...run(records), id, source: `${id}.jsonl` });
  const p = plan([
    sess("bbbbbbbb-2", 10, [prompt(10, "Same title")]),
    sess("aaaaaaaa-1", 5, [prompt(5, "Same title")]),
    sess("bbbbbbbb-9", 20, [prompt(20, "SAME TITLE")]), // a case-blind clash, the same id start
    // a scheduled run's reply alone is left out, as is an old transcript's
    sess("cccccccc-3", 0, [prompt(0, "Run nightly", "scheduled"), reply(1, text("ok"))]),
    sess("dddddddd-4", 0, [prompt(0, "Nightly", "scheduled")]),
    sess("eeeeeeee-5", 0, [{ ...base(0), type: "user", message: { content: "old format" } }, reply(1, text("answer"))]),
  ], { timeZone: "UTC" });
  assert.deepEqual(p.files.map((f) => f.name), [
    "2024-03-05 Same title.md", "2024-03-05 Same title (bbbbbbbb).md", "2024-03-05 SAME TITLE (bbbbbbbb 2).md",
  ]);
  assert.deepEqual(p.stats, { sessions: 3, turns: 3, noPrompt: 2, noOrigin: 1, unparsed: 0 });
  const j = plan([sess("aaaaaaaa-1", 5, [prompt(5, "Hi")])], { json: true });
  assert.equal(j.files[0].name, "2024-03-05 Hi.json");
  assert.deepEqual(JSON.parse(j.files[0].text), { id: "aaaaaaaa-1", source: "aaaaaaaa-1.jsonl", title: "Hi", turns: [{ at: at(5), role: "user", text: "Hi" }] });
  // an answer turn keeps its flag in the JSON, so a wrapper can tell it from a typed prompt
  const a = plan([sess("aaaaaaaa-2", 6, [
    prompt(6, "Pick"), reply(7, ask("q1", [{ question: "Which?", options: [{ label: "A", description: "a" }] }])),
    result(8, "q1", "x", { toolUseResult: { answers: { "Which?": "A" } } }),
  ])], { json: true });
  assert.equal(JSON.parse(a.files[0].text).turns.filter((t) => t.answer === true).length, 1);
});

const jsonl = (records) => `${records.map((r) => JSON.stringify(r)).join("\n")}\n`;

test("CLI: a folder's top-level transcripts become one file each; the summary names what was left out", () => {
  const d = tmp(), src = join(d, "project"), out = join(d, "out");
  mkdirSync(join(src, "sess-0001-aaaa", "subagents"), { recursive: true });
  writeFileSync(join(src, "sess-0001-aaaa.jsonl"), jsonl([prompt(0, "Hello there"), reply(1, text("Hi."))]) + '{"half');
  writeFileSync(join(src, "sess-0002-bbbb.jsonl"), jsonl([prompt(0, "Nightly", "scheduled")]));
  writeFileSync(join(src, "sess-0001-aaaa", "subagents", "agent-1.jsonl"), jsonl([prompt(0, "Not read")]));
  writeFileSync(join(src, "notes.txt"), "not a transcript");
  const r = leket(["convert", "claude-code", src, "--out", out, "--tz", "America/New_York"]);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(readdirSync(out), ["2024-03-05 Hello there.md"]);
  assert.match(readFileSync(join(out, "2024-03-05 Hello there.md"), "utf8"), /^# Hello there\n\nClaude Code session `sess-0001-aaaa`, 2024-03-05 09:00 to 2024-03-05 09:01; 2 messages\./);
  assert.match(r.stderr, /1 session, 2 messages; times in America\/New_York\./);
  assert.match(r.stderr, /no prompt typed by a person.*: 1\./);
  assert.match(r.stderr, /Lines that aren't JSON.*: 1\./);
  const j = leket(["convert", "claude-code", join(src, "sess-0001-aaaa.jsonl"), "--out", out, "--json"]);
  assert.equal(j.status, 0, j.stderr);
  assert.equal(JSON.parse(readFileSync(join(out, "2024-03-05 Hello there.json"), "utf8")).turns.length, 2);
  // a transcript given itself, in its folder and by a link is read once
  symlinkSync(join(src, "sess-0001-aaaa.jsonl"), join(d, "link.jsonl"));
  const twice = leket(["convert", "claude-code", join(src, "sess-0001-aaaa.jsonl"), src, join(d, "link.jsonl"), "--out", join(d, "twice")]);
  assert.equal(twice.status, 0, twice.stderr);
  assert.deepEqual(readdirSync(join(d, "twice")), ["2024-03-05 Hello there.md"]);
  assert.match(twice.stderr, /1 session, 2 messages/);
});

test("reader: lines end at \\n only, a CRLF's \\r goes, and the file name is the id when no record has one", async () => {
  const d = tmp(), f = join(d, "named-by-file.jsonl");
  const ls = String.fromCharCode(0x2028), ps = String.fromCharCode(0x2029);
  const { sessionId, ...noId } = prompt(0, `one${ls}two${ps}three`);
  writeFileSync(f, `${JSON.stringify({ ...noId, sessionId: "  " })}\r\n${JSON.stringify(reply(1, text("ok")))}`);
  const [s] = await readClaudeCodeSessions([f]);
  assert.deepEqual(shape(s), [["user", `one${ls}two${ps}three`], ["assistant", "ok"]]);
  assert.equal(s.unparsed, 0);
  // the blank id is passed over; the reply's record names the session
  assert.equal(s.id, sessionId);
  writeFileSync(f, JSON.stringify(noId));
  assert.equal((await readClaudeCodeSessions([f]))[0].id, "named-by-file");
});

test("CLI: usage errors exit 2; a missing transcript or an empty folder exits 1 with nothing written", () => {
  const d = tmp();
  assert.equal(leket(["convert", "claude-code"]).status, 2);
  assert.equal(leket(["convert", "claude-code", d, "--tz", "Nowhere/Else"]).status, 2);
  assert.equal(leket(["convert", "claude-code", d, "--user", "two\nlines"]).status, 2);
  const missing = leket(["convert", "claude-code", join(d, "nope.jsonl"), "--out", join(d, "out")]);
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /nothing written/);
  const empty = leket(["convert", "claude-code", d]);
  assert.equal(empty.status, 1);
  assert.match(empty.stderr, /holds no \.jsonl transcript; nothing written/);
});

test("a .JSONL transcript in a folder is read, and named by its file without the extension in any case", async () => {
  const dir = mkdtempSync(join(tmpdir(), "leket-cc-"));
  writeFileSync(join(dir, "sess-0001.JSONL"), "");
  const [s] = await readClaudeCodeSessions([dir]);
  assert.equal(s.id, "sess-0001");
});

// --segments, --redact and --index-header. Names below are invented; the redaction file holds
// only their hashes, as a real one would.
const digest = (s) => createHash("sha256").update(s, "utf8").digest("hex");
const hashesOf = (...names) => new Map(names.map((n) => [digest(n.toLowerCase()), n.split(" ").length]));

test("redact: a listed name becomes [old name] in any case, a two-word name matches across a line break, a comma is no gap", () => {
  const h = hashesOf("Zorblat", "Quimby Fenn", "Éléonore");
  assert.equal(redact("Zorblat met Quimby\nFenn and ÉLÉONORE.", h, digest), "[old name] met [old name] and [old name].");
  assert.equal(redact("zORBLAT", h, digest), "[old name]");
  // no gap of whitespace, so "Quimby" alone is not listed and stays
  assert.equal(redact("Quimby, Fenn", h, digest), "Quimby, Fenn");
  // a hyphen or underscore joins a pair; underscores also delimit single-word names; a decomposed accent (e + U+0301) stays in its word and is hashed as NFC
  assert.equal(redact("Quimby-Fenn", h, digest), "[old name]");
  assert.equal(redact("Quimby_Fenn", h, digest), "[old name]");
  assert.equal(redact("/home/quimby_fenn/.claude/zorblat_project/s.jsonl", h, digest), "/home/[old name]/.claude/[old name]_project/s.jsonl");
  assert.equal(redact("__zorblat__ and Quimby__Fenn", h, digest), "__[old name]__ and Quimby__Fenn");
  // existing redact entries hashed with underscores (e.g. handles like a_b_c) still match
  assert.equal(redact("from jdoe_99 and a_b_c!", hashesOf("jdoe_99", "a_b_c"), digest), "from [old name] and [old name]!");
  assert.equal(redact("jdoe_99 Smith and a_b_c", hashesOf("jdoe_99 smith", "a_b_c", "b"), digest), "[old name] and [old name]");
  const decomposed = `${String.fromCharCode(0x45, 0x301)}le${String.fromCharCode(0x301)}onore`;
  assert.equal(redact(`hi ${decomposed}!`, h, digest), "hi [old name]!");
  assert.equal(redact(`Quimby_${decomposed}`, hashesOf("Quimby Éléonore"), digest), "[old name]");
  assert.equal(redact("nothing to see here", h, digest), "nothing to see here");
});

test("redact: a pair takes precedence over its first word alone; overlapping matches merge into one", () => {
  // "Quimby" is listed by itself as well: in "Quimby Fenn" the pair wins, one replacement
  assert.equal(redact("Quimby Fenn and Quimby", hashesOf("Quimby", "Quimby Fenn"), digest), "[old name] and [old name]");
  // three listed words in a row: the second pair overlaps the first; nothing of either shows
  // (the ported original dropped the second match and left "Fenn")
  assert.equal(redact("Zorblat Quimby Fenn", hashesOf("Zorblat Quimby", "Quimby Fenn"), digest), "[old name]");
  assert.equal(redact("Zorblat_Quimby-Fenn", hashesOf("Zorblat Quimby", "Quimby Fenn"), digest), "[old name]");
  // adjacent but not overlapping: two replacements
  assert.equal(redact("Zorblat Quimby Fenn", hashesOf("Zorblat Quimby", "Fenn"), digest), "[old name] [old name]");
});

const sessAt = (id, records) => ({ ...run(records), id, source: `${id}.jsonl` });
const SEG_A = sessAt("aaaa1111-0001", [prompt(0, "A zero"), reply(1, text("A one")), prompt(2, "A two"), reply(3, text("A three"))]);
const SEG_B = sessAt("bbbb2222-0001", [prompt(0, "B zero"), reply(1, text("B one"))]);
const row = (n, file, session, from, to, title = "T") => ({ row: n, file, title, session, from, to });

test("segments: rows of one file are one chat in row order, its title the last row's; bounds are inclusive", () => {
  const p = planSegments([SEG_A, SEG_B], [
    row(2, "topic/x.md", "aaaa", at(1), at(2), "First"),
    row(3, "y.md", "bbbb", at(0), at(9), "Other"),
    row(4, "topic/x.md", "bbbb", at(1), at(1), "Last"),
  ]);
  assert.deepEqual(p.files.map((f) => [f.folder, f.name]), [["topic", "x.md"], ["", "y.md"]]);
  const x = p.files[0].text;
  assert.match(x, /^# Last\n/);
  const order = ["A one", "A two", "B one"].map((t) => x.indexOf(t));
  assert.ok(order.every((i) => i > 0) && order[0] < order[1] && order[1] < order[2], x);
  assert.doesNotMatch(x, /A zero|A three|B zero/);
  assert.equal(p.stats.chats, 2);
  // row 2 keeps 2 turns, row 3 keeps 2, row 4 keeps 1
  assert.equal(p.stats.turns, 5);
});

test("segments: a prefix matching no transcript or two, a stretch with no turns, and a bad file name each fail naming the row", () => {
  const twin = sessAt("aaaa9999-0002", [prompt(0, "Twin")]);
  assert.throws(() => planSegments([SEG_A], [row(2, "x.md", "zzzz", at(0), at(9))]), { message: 'row 2: session "zzzz" matches 0 transcripts' });
  assert.throws(() => planSegments([SEG_A, twin], [row(2, "x.md", "aaaa", at(0), at(9))]), { message: 'row 2: session "aaaa" matches 2 transcripts' });
  assert.throws(() => planSegments([SEG_B], [row(2, "x.md", "bbbb", at(50), at(60))]), {
    message: `row 2 (x.md): no turns in session bbbb from ${at(50)} to ${at(60)}`,
  });
  for (const file of ["../x.md", "x", "/abs.md", "a//b.md", ".md", "con/x.md"]) {
    assert.throws(() => planSegments([SEG_B], [row(2, file, "bbbb", at(0), at(9))]), /row 2 has file/, file);
  }
  const same = /would be written as the same file/;
  assert.throws(() => planSegments([SEG_B], [row(2, "X.md", "bbbb", at(0), at(9)), row(3, "x.md", "bbbb", at(0), at(9))]), same);
  assert.throws(() => planSegments([SEG_B], [row(2, "t/a: b.md", "bbbb", at(0), at(9)), row(3, "t/a? b.md", "bbbb", at(0), at(9))]), same);
});

test("segments: a file name unsafe on Windows is made safe as titles are, and counted", () => {
  const p = planSegments([SEG_B], [row(2, "t/a: b.md", "bbbb", at(0), at(9)), row(3, "a/con.md", "bbbb", at(0), at(9)), row(4, "t/a: b.md", "bbbb", at(0), at(9))]);
  assert.deepEqual(p.files.map((f) => [f.folder, f.name]), [["t", "a- b.md"], ["a", "con-.md"]]);
  assert.equal(p.stats.renamed, 2);
  assert.equal(planSegments([SEG_B], [row(2, "plain.md", "bbbb", at(0), at(9))]).stats.renamed, 0);
});

test("segments: a chat from two sessions names both in code, joined by commas; one session keeps the singular", () => {
  const p = planSegments([SEG_A, SEG_B], [row(2, "both.md", "aaaa", at(0), at(9)), row(3, "both.md", "bbbb", at(0), at(9))], { index: true });
  assert.match(p.files[0].text, /^Source: Claude Code sessions `aaaa1111-0001`, `bbbb2222-0001`, from `aaaa1111-0001\.jsonl`, `bbbb2222-0001\.jsonl`\n/m);
  const one = planSegments([SEG_A, SEG_B], [row(2, "one.md", "aaaa", at(0), at(9))]);
  assert.match(one.files[0].text, /Claude Code session `aaaa1111-0001`, /);
});

test("index-header: the exact header and turn blocks an index builder reads", () => {
  const s = sessAt("aaaa1111-0001", [prompt(0, "Is it *on*?"), reply(1, text("It is."))]);
  assert.equal(renderIndex(s), [
    "# Is it \\*on\\*?",
    "",
    "Source: Claude Code session `aaaa1111-0001`, from `aaaa1111-0001.jsonl`",
    "Created: 2024-03-05T14:00:00.000Z",
    "Updated: 2024-03-05T14:01:00.000Z",
    "Messages: 2",
    "",
    "### User · 2024-03-05T14:00:00.000Z",
    "Is it *on*?",
    "",
    "### Claude · 2024-03-05T14:01:00.000Z",
    "It is.",
    "",
  ].join("\n"));
});

test("redact: names in the turns and the title are replaced before the file is named, rendered or written as JSON", () => {
  const redaction = { hashes: hashesOf("Zorblat"), digest };
  const s = { ...sessAt("aaaa1111-0001", [prompt(0, "Zorblat's plan")]), title: "Zorblat notes" };
  const p = plan([s], { timeZone: "UTC", redaction });
  assert.equal(p.files[0].name, "2024-03-05 [old name] notes.md");
  assert.doesNotMatch(p.files[0].text, /Zorblat/);
  assert.match(p.files[0].text, /\[old name\]'s plan/);
  const j = plan([s], { json: true, redaction });
  assert.doesNotMatch(j.files[0].text, /Zorblat/);
});

test("redact: the source path's parts are replaced in every header form and the JSON; ids are kept", () => {
  const redaction = { hashes: hashesOf("Quimby Fenn", "Zorblat"), digest };
  const s = { ...sessAt("aaaa1111-0001", [prompt(0, "Hi"), reply(1, text("Hello."))]), source: "/home/x/-home-x-Projects-quimby-fenn/zorblat/aaaa1111-0001.jsonl" };
  const forms = [plan([s], { redaction }), plan([s], { index: true, redaction }), plan([s], { json: true, redaction })];
  for (const p of forms) {
    assert.doesNotMatch(p.files[0].text, /quimby|fenn|zorblat/i);
    assert.match(p.files[0].text, /\/home\/x\/-home-x-Projects-\[old name\]\/\[old name\]\/aaaa1111-0001\.jsonl/);
  }
  assert.match(forms[1].files[0].text, /^Source: Claude Code session `aaaa1111-0001`, from `/m);
  // --segments: each source the chat lists, and the session's name it falls back to
  const named = { ...s, title: "Zorblat notes" };
  const seg = planSegments([named], [row(2, "x.md", "aaaa", at(0), at(9), "")], { index: true, redaction });
  assert.match(seg.files[0].text, /^# \\\[old name\\\] notes\n/);
  assert.doesNotMatch(seg.files[0].text, /quimby|fenn|zorblat/i);
});

test("segments: an empty title falls back to the row's session's name, then the chat's first prompt", () => {
  const named = { ...SEG_B, title: "Named session" };
  assert.match(planSegments([named], [row(2, "x.md", "bbbb", at(0), at(9), "")]).files[0].text, /^# Named session\n/);
  assert.match(planSegments([SEG_B], [row(2, "x.md", "bbbb", at(0), at(9), "")]).files[0].text, /^# B zero\n/);
  // a blank title counts as empty, and the fallback is the LAST row's session's name
  const a = { ...SEG_A, title: "First name" };
  const two = planSegments([a, named], [row(2, "x.md", "aaaa", at(0), at(9), "Row title"), row(3, "x.md", "bbbb", at(0), at(9), "   ")]);
  assert.match(two.files[0].text, /^# Named session\n/);
});

test("segments: from and to compare as instants, so a bound without milliseconds or in an offset keeps its turn", () => {
  // the turns are at 14:00:00.000Z and 14:01:00.000Z; as strings "…:00Z" sorts after "…:00.000Z"
  const p = planSegments([SEG_B], [row(2, "x.md", "bbbb", "2024-03-05T14:00:00Z", "2024-03-05T09:01:00-05:00")]);
  assert.equal(p.stats.turns, 2);
  // the real case: the opening prompt at .511 of the second the bound names; one ms either side
  const odd = sessAt("cccc3333-0001", [{ ...prompt(0, "Opening"), timestamp: "2024-03-05T14:00:37.511Z" }, { ...reply(1, text("Closing")), timestamp: "2024-03-05T14:00:59.999Z" }]);
  const window = (from, to) => planSegments([odd], [row(2, "x.md", "cccc", from, to)]).stats.turns;
  assert.equal(window("2024-03-05T14:00:37Z", "2024-03-05T14:00:59.999Z"), 2);
  assert.equal(window("2024-03-05T14:00:37.512Z", "2024-03-05T14:01:00Z"), 1);
  assert.equal(window("2024-03-05T14:00:37Z", "2024-03-05T14:00:59.998Z"), 1);
  const notTime = /^Error: row 2 has (from|to) ".*", which isn't a valid time: a real date and time with a Z or an offset, and at most 3 digits after the seconds, like 2024-03-05T14:00:00Z or 2024-03-05T14:00:00\.250\+01:00$/;
  const bad = [["2024-03-05T14:00:00", at(9)], [at(0), "soon"], ["", at(9)], ["2024-02-30T00:00:00Z", at(9)],
    ["2024-03-05T24:00:00Z", at(9)], ["2024-03-05T14:00:00.0009Z", at(9)], [at(0), "2024-03-05T14:00:00+25:00"]];
  for (const [from, to] of bad) assert.throws(() => planSegments([SEG_B], [row(2, "x.md", "bbbb", from, to)]), notTime, `${from} ${to}`);
  // a real leap day passes; a reversed range says so rather than "no turns"
  assert.throws(() => planSegments([SEG_B], [row(2, "x.md", "bbbb", "2024-02-29T00:00:00Z", "2024-02-28T00:00:00Z")]), /^Error: row 2 has from "2024-02-29T00:00:00Z" after to "2024-02-28T00:00:00Z"$/);
});

const in2 = (records) => records.map((r) => ({ ...r, sessionId: "sess-0002-bbbb" }));
const seg = (...lines) => `${lines.join("\n")}\n`;

test("CLI: --segments writes the listed chats under their folders with names redacted; unlisted sessions are not written", () => {
  const d = tmp(), src = join(d, "zorblat-project"), out = join(d, "out");
  mkdirSync(src);
  writeFileSync(join(src, "sess-0001-aaaa.jsonl"), jsonl([prompt(0, "Zorblat wants a list"), reply(1, text("Here it is.")), prompt(2, "Left out")]));
  writeFileSync(join(src, "sess-0002-bbbb.jsonl"), jsonl(in2([prompt(0, "Quimby\nFenn joins too"), reply(1, text("Welcome."))])));
  writeFileSync(join(src, "sess-0003-cccc.jsonl"), jsonl([{ ...prompt(0, "Unlisted"), sessionId: "sess-0003-cccc" }]));
  const segPath = join(d, "segments.tsv"), redPath = join(d, "redact.tsv");
  writeFileSync(segPath, seg(
    "file\ttitle\tsession\tfrom\tto",
    `topic/chat one.md\tChat with Zorblat\tsess-0001\t${at(0)}\t${at(1)}`,
    `two.md\tQuimby Fenn talks\tsess-0002\t${at(0)}\t${at(9)}`,
  ));
  writeFileSync(redPath, seg("sha256\twords", `${digest("zorblat")}\t1`, `${digest("quimby fenn")}\t2`));
  const r = leket(["convert", "claude-code", src, "--out", out, "--segments", segPath, "--redact", redPath]);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(readdirSync(out).sort(), ["topic", "two.md"]);
  assert.deepEqual(readdirSync(join(out, "topic")), ["chat one.md"]);
  const one = readFileSync(join(out, "topic", "chat one.md"), "utf8");
  // a heading escapes its brackets, as every title does; the body's [old name] is plain text
  assert.match(one, /^# Chat with \\\[old name\\\]\n/);
  assert.match(one, /\[old name\] wants a list\n/);
  assert.match(one, /Here it is\./);
  assert.doesNotMatch(one, /Left out|zorblat/i);
  // the source path names the redacted folder, not the name
  assert.match(one, /\[old name\]-project\/sess-0001-aaaa\.jsonl`/);
  const two = readFileSync(join(out, "two.md"), "utf8");
  assert.match(two, /^# \\\[old name\\\] talks\n/);
  assert.match(two, /\[old name\] joins too/);
  assert.doesNotMatch(two, /Quimby|Fenn/);
  assert.match(r.stderr, /leket: 2 chats from 2 segments, 4 messages;/);
});

test("CLI: a segment that fails writes nothing and exits 1; a bad redaction row or a missing column does too", () => {
  const d = tmp(), src = join(d, "project"), out = join(d, "out");
  mkdirSync(src);
  writeFileSync(join(src, "sess-0001-aaaa.jsonl"), jsonl([prompt(0, "Hi"), reply(1, text("Hello."))]));
  const good = join(d, "good.tsv"), noSession = join(d, "nosession.tsv"), noCol = join(d, "nocol.tsv"), badRed = join(d, "red.tsv");
  writeFileSync(good, seg("file\ttitle\tsession\tfrom\tto", `ok.md\tOK\tsess-0001\t${at(0)}\t${at(1)}`));
  writeFileSync(noSession, seg("file\ttitle\tsession\tfrom\tto", `ok.md\tOK\tsess-0001\t${at(0)}\t${at(1)}`, `bad.md\tBad\tsess-9999\t${at(0)}\t${at(1)}`));
  writeFileSync(noCol, seg("file\ttitle\tfrom\tto", `ok.md\tOK\t${at(0)}\t${at(1)}`));
  writeFileSync(badRed, seg("sha256\twords", `${digest("zorblat")}\t3`));
  const fail = leket(["convert", "claude-code", src, "--out", out, "--segments", noSession]);
  assert.equal(fail.status, 1);
  assert.match(fail.stderr, /row 3: session "sess-9999" matches 0 transcripts; nothing written/);
  assert.equal(existsSync(out), false);
  const col = leket(["convert", "claude-code", src, "--out", out, "--segments", noCol]);
  assert.equal(col.status, 1);
  assert.match(col.stderr, /"session"/);
  const red = leket(["convert", "claude-code", src, "--out", out, "--segments", good, "--redact", badRed]);
  assert.equal(red.status, 1);
  assert.match(red.stderr, /row 2 has words "3", which isn't 1 or 2/);
  assert.equal(existsSync(out), false);
});

test("CLI: --segments with --json, --index-header with --tz or --json are usage errors (exit 2)", () => {
  const d = tmp(), src = join(d, "project");
  mkdirSync(src);
  writeFileSync(join(src, "sess-0001-aaaa.jsonl"), jsonl([prompt(0, "Hi")]));
  const segPath = join(d, "s.tsv");
  writeFileSync(segPath, seg("file\ttitle\tsession\tfrom\tto", `a.md\tA\tsess-0001\t${at(0)}\t${at(1)}`));
  assert.equal(leket(["convert", "claude-code", src, "--segments", segPath, "--json", "--out", d]).status, 2);
  assert.equal(leket(["convert", "claude-code", src, "--index-header", "--tz", "Europe/Paris", "--out", d]).status, 2);
  assert.equal(leket(["convert", "claude-code", src, "--index-header", "--json", "--out", d]).status, 2);
});

test("CLI: --index-header writes the index header, and the plain form is unchanged without it", () => {
  const d = tmp(), src = join(d, "project"), out = join(d, "out");
  mkdirSync(src);
  writeFileSync(join(src, "sess-0001-aaaa.jsonl"), jsonl([prompt(0, "Hello there"), reply(1, text("Hi."))]));
  const r = leket(["convert", "claude-code", src, "--out", out, "--index-header"]);
  assert.equal(r.status, 0, r.stderr);
  const t = readFileSync(join(out, "2024-03-05 Hello there.md"), "utf8");
  assert.match(t, /\nSource: Claude Code session `sess-0001-aaaa`, from `/);
  assert.match(t, /\nCreated: 2024-03-05T14:00:00\.000Z\nUpdated: 2024-03-05T14:01:00\.000Z\nMessages: 2\n/);
  const plain = leket(["convert", "claude-code", src, "--out", join(d, "plain")]);
  assert.equal(plain.status, 0, plain.stderr);
  assert.match(readFileSync(join(d, "plain", "2024-03-05 Hello there.md"), "utf8"), /^# Hello there\n\nClaude Code session `sess-0001-aaaa`, 2024-03-05 14:00 to/);
});

test("CLI: --redact without --segments, alone and with --index-header, replaces names in the file name, text and source path", () => {
  const d = tmp(), src = join(d, "zorblat-project");
  mkdirSync(src);
  writeFileSync(join(src, "sess-0001-aaaa.jsonl"), jsonl([prompt(0, "Zorblat says hello"), reply(1, text("Hi, Zorblat."))]));
  const redPath = join(d, "redact.tsv");
  writeFileSync(redPath, seg("sha256\twords", `${digest("zorblat")}\t1`));
  for (const extra of [[], ["--index-header"]]) {
    const out = join(d, `out${extra.length}`);
    const r = leket(["convert", "claude-code", src, "--out", out, "--redact", redPath, ...extra]);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(readdirSync(out), ["2024-03-05 [old name] says hello.md"]);
    const t = readFileSync(join(out, "2024-03-05 [old name] says hello.md"), "utf8");
    assert.doesNotMatch(t, /zorblat/i);
    assert.match(t, /\[old name\]-project\/sess-0001-aaaa\.jsonl`/);
    assert.match(t, extra.length ? /\nSource: Claude Code session `sess-0001-aaaa`, from `/ : /\nClaude Code session `sess-0001-aaaa`, 2024-03-05 14:00 to /);
  }
});

test("redact: underscore-delimited paths and filename-derived ids are redacted across all forms without breaking --segments", () => {
  const redaction = { hashes: hashesOf("Quimby Fenn", "Zorblat"), digest };
  const stripSid = (r) => { const { sessionId, ...rest } = r; return rest; };
  const noSid = (id, source, records) => ({ ...run(records.map(stripSid)), id, source });
  const a = noSid("quimby_fenn_notes", "/home/quimby_fenn/.claude/zorblat_project/quimby_fenn_notes.jsonl", [prompt(0, "Hi from zorblat_project"), reply(1, text("Hello."))]);
  const b = noSid("zorblat", "/home/quimby_fenn/zorblat.jsonl", [prompt(2, "Hi from zorblat_project"), reply(3, text("Again."))]);
  const c = noSid("quimby_fenn", "/home/quimby_fenn/quimby_fenn.jsonl", [prompt(4, "Second session"), reply(5, text("Done."))]);

  for (const [label, p] of [
    ["plain", plan([a], { redaction })],
    ["index", plan([a], { index: true, redaction })],
    ["json", plan([a], { json: true, redaction })],
  ]) {
    assert.doesNotMatch(p.files[0].text, /quimby|fenn|zorblat/i, label);
    assert.equal(p.files[0].id, "[old name]_notes", label);
    assert.match(p.files[0].text, /\/home\/\[old name\]\/\.claude\/\[old name\]_project\/\[old name\]_notes\.jsonl/, label);
  }
  assert.match(plan([a], { redaction }).files[0].text, /Claude Code session `\[old name\]_notes`, /);
  assert.match(plan([a], { index: true, redaction }).files[0].text, /^Source: Claude Code session `\[old name\]_notes`, from `/m);
  assert.equal(JSON.parse(plan([a], { json: true, redaction }).files[0].text).id, "[old name]_notes");

  // clashing titles with same-timestamp filename-derived ids that both redact to "[old name]":
  // tie-breaking uses raw ids so input order doesn't change which session gets the plain name,
  // and colliding files use a plain counter instead of slicing "[old name]" mid-token
  const sameA = noSid("quimby_fenn", "/home/quimby_fenn/quimby_fenn.jsonl", [prompt(0, "Same title"), reply(1, text("From A."))]);
  const sameB = noSid("zorblat", "/home/quimby_fenn/zorblat.jsonl", [prompt(0, "Same title"), reply(1, text("From B."))]);
  const fwd = plan([sameA, sameB], { redaction });
  const rev = plan([sameB, sameA], { redaction });
  assert.deepEqual(fwd.files.map((f) => f.name), ["2024-03-05 Same title.md", "2024-03-05 Same title (2).md"]);
  assert.deepEqual(rev.files.map((f) => f.name), fwd.files.map((f) => f.name));
  assert.match(fwd.files[0].text, /From A\./);
  assert.match(rev.files[0].text, /From A\./);
  assert.match(fwd.files[1].text, /From B\./);
  assert.match(rev.files[1].text, /From B\./);
  for (const f of [...fwd.files, ...rev.files]) {
    assert.doesNotMatch(f.name, /quimby|fenn|zorblat/i);
    assert.doesNotMatch(f.text, /quimby|fenn|zorblat/i);
  }

  // explicit sessionId from the transcript is still kept untouched (even if it contains a listed word)
  const explicit = { ...run([{ ...prompt(0, "Hi"), sessionId: "zorblat-0001" }]), id: "zorblat-0001", source: "/home/zorblat_project/zorblat-0001.jsonl" };
  assert.match(plan([explicit], { redaction }).files[0].text, /Claude Code session `zorblat-0001`, .*Source: `\/home\/\[old name\]_project\/\[old name\]-0001\.jsonl`\./);

  // a redacted-id session and an explicit-sessionId session on one base title draw suffixes
  // from the same taken set: the sort runs on raw ids before redaction, so with equal times
  // `aaaaaaaa-1111` (sorting before `quimby_fenn`) takes the plain name and the redacted
  // one takes `(2)`; an earlier redacted session instead leaves the explicit one the
  // 8-character `(aaaaaaaa)` tag
  const mixedExplicit = (n) => ({ ...run([{ ...prompt(n, "Same title"), sessionId: "aaaaaaaa-1111" }]), id: "aaaaaaaa-1111", source: "/home/me/aaaaaaaa-1111.jsonl" });
  const mixedRedacted = (n) => noSid("quimby_fenn", "/home/quimby_fenn/quimby_fenn.jsonl", [prompt(n, "Same title"), reply(n + 1, text("From R."))]);
  const tie = plan([mixedRedacted(0), mixedExplicit(0)], { redaction });
  assert.deepEqual(tie.files.map((f) => f.name), ["2024-03-05 Same title.md", "2024-03-05 Same title (2).md"]);
  assert.match(tie.files[0].text, /Claude Code session `aaaaaaaa-1111`/);
  assert.match(tie.files[1].text, /From R\./);
  assert.doesNotMatch(tie.files[1].text, /quimby|fenn/i);
  const early = plan([mixedRedacted(0), mixedExplicit(2)], { redaction });
  assert.deepEqual(early.files.map((f) => f.name), ["2024-03-05 Same title.md", "2024-03-05 Same title (aaaaaaaa).md"]);
  assert.match(early.files[0].text, /From R\./);
  assert.match(early.files[1].text, /Claude Code session `aaaaaaaa-1111`/);

  // --segments matches the raw filename-derived id, then renders the redacted id and source
  const seg = planSegments([a], [row(2, "chat.md", "quimby_fenn", at(0), at(9), "Talk")], { index: true, redaction });
  assert.doesNotMatch(seg.files[0].text, /quimby|fenn|zorblat/i);
  assert.equal(seg.files[0].id, "[old name]_notes");
  assert.match(seg.files[0].text, /^Source: Claude Code session `\[old name\]_notes`, from `\/home\/\[old name\]\/\.claude\/\[old name\]_project\/\[old name\]_notes\.jsonl`\n/m);

  // two distinct filename-derived sessions whose redacted ids both become "[old name]" both stay listed
  const both = planSegments([b, c], [
    row(2, "both.md", "zorblat", at(0), at(9), "Both"),
    row(3, "both.md", "quimby_fenn", at(0), at(9), "Both"),
  ], { index: true, redaction });
  assert.doesNotMatch(both.files[0].text, /quimby|fenn|zorblat/i);
  assert.match(both.files[0].text, /^Source: Claude Code sessions `\[old name\]`, `\[old name\]`, from `\/home\/\[old name\]\/\[old name\]\.jsonl`, `\/home\/\[old name\]\/\[old name\]\.jsonl`\n/m);
});

test("CLI: --redact redacts underscore-delimited paths and filename-derived ids across plain, --index-header, --json and --segments", () => {
  const d = tmp(), src = join(d, "quimby_fenn", "zorblat_project");
  mkdirSync(src, { recursive: true });
  const { sessionId: _s1, ...p0 } = prompt(0, "Notes in zorblat_project");
  const { sessionId: _s2, ...r1 } = reply(1, text("Saved under quimby_fenn."));
  writeFileSync(join(src, "quimby_fenn_chat.jsonl"), jsonl([p0, r1]));
  const redPath = join(d, "redact.tsv");
  writeFileSync(redPath, seg("sha256\twords", `${digest("zorblat")}\t1`, `${digest("quimby fenn")}\t2`));
  const segPath = join(d, "segments.tsv");
  writeFileSync(segPath, seg("file\ttitle\tsession\tfrom\tto", `chat.md\tSession\tquimby_fenn_chat\t${at(0)}\t${at(9)}`));

  for (const [name, extra, outFile] of [
    ["plain", [], "2024-03-05 Notes in [old name]_project.md"],
    ["index", ["--index-header"], "2024-03-05 Notes in [old name]_project.md"],
    ["json", ["--json"], "2024-03-05 Notes in [old name]_project.json"],
    ["segments", ["--segments", segPath], "chat.md"],
  ]) {
    const out = join(d, `out-${name}`);
    const r = leket(["convert", "claude-code", src, "--out", out, "--redact", redPath, ...extra]);
    assert.equal(r.status, 0, `${name}: ${r.stderr}`);
    assert.deepEqual(readdirSync(out), [outFile], name);
    const content = readFileSync(join(out, outFile), "utf8");
    assert.doesNotMatch(content, /quimby|fenn|zorblat/i, name);
    assert.match(content, /\[old name\]_chat/, name);
    assert.match(content, /\[old name\]\/\[old name\]_project\/\[old name\]_chat\.jsonl/, name);
  }
});

test("cachedDigest: a repeated key is hashed once, and the cache starts over past its size", async () => {
  const { cachedDigest } = await import("../bin/leket.js");
  let calls = 0;
  const h = cachedDigest((s) => { calls++; return `#${s}`; }, 2);
  assert.deepEqual(["a", "a", "b", "a"].map(h), ["#a", "#a", "#b", "#a"]);
  assert.equal(calls, 2);
  h("c"); // the third key: the cache starts over with it
  h("a");
  assert.equal(calls, 4);
});
