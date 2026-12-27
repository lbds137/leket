// renderMarkdown (src/modules/messenger/read.js) against a real CommonMark parser
// (test/md-oracle.js): a message's text, quote and sender name come back as literal text,
// with no heading, list, code, HTML, link or emphasis made from them. Fixed cases pin each
// class a review found; a seeded fuzz over md-oracle's generator looks for new ones.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

import { loadCommonmark, prng, generate } from "./md-oracle.js";

const sandbox = {};
vm.runInNewContext(readFileSync(new URL("../src/modules/messenger/read.js", import.meta.url), "utf8"), sandbox);
const R = vm.runInContext("globalThis.LeketMessengerRead", sandbox);
const cm = loadCommonmark();
const NBSP = String.fromCharCode(0xa0);

// a whole save (the start reached, the sweep done), so the header is the title and the meta line
const one = (fields) => R.renderMarkdown({
  title: "T", host: "www.messenger.com", thread_id: "1", time_zone: "UTC", reached_start: true, sweep_ended: "done",
  messages: [{ id: "m1", time: "2026-11-15T10:00:00.000Z", sender: "S", outgoing: false,
    text: null, reply_to: null, unsent: false, kinds: [], link: null, media: [], ...fields }],
});

// What a reader sees for the input text: lines (any line ending) with leading spaces
// shown as no-break spaces and trailing whitespace gone, blank runs as one paragraph break.
function expected(text) {
  const paras = [];
  let cur = [];
  for (const l of String(text).split(/\r\n|\r|\n/)) {
    if (l.trim() === "") {
      if (cur.length) paras.push(cur);
      cur = [];
    } else {
      cur.push(l.replace(/^[ \t]+/, (w) => w.replace(/\t/g, "    ").replace(/ /g, NBSP)).replace(/[ \t]+$/, ""));
    }
  }
  if (cur.length) paras.push(cur);
  // commonmark.js trims a paragraph with JS trim(), which takes no-break spaces too, so a
  // paragraph's first-line indent is lost there (markdown-it keeps it); the text is not
  return paras.map((p) => p.join("\n").replace(/^\s+/, "")).join("\n\n");
}

// The literal text of a run of paragraph blocks, or why it isn't plain text.
function literal(blocks) {
  const paras = [];
  for (const b of blocks) {
    if (b.type !== "paragraph") return `block ${b.type}`;
    let s = "";
    for (let n = b.firstChild; n; n = n.next) {
      if (n.type === "text") s += n.literal;
      else if (n.type === "linebreak" || n.type === "softbreak") s += "\n";
      else return `inline ${n.type}`;
    }
    paras.push(s.split("\n").map((l) => l.replace(/[ \t]+$/, "")).join("\n"));
  }
  return paras.join("\n\n");
}

const children = (node) => {
  const out = [];
  for (let n = node.firstChild; n; n = n.next) out.push(n);
  return out;
};

// [h1, meta, h2 day, header, ...rest]
function parsed(md) {
  const top = children(new cm.Parser().parse(md));
  assert.deepEqual(top.slice(0, 3).map((n) => n.type), ["heading", "paragraph", "heading"], md);
  return { header: top[3], rest: top.slice(4) };
}

function checkText(text) {
  const md = one({ text });
  const { rest } = parsed(md);
  assert.equal(literal(rest), expected(text), `text ${JSON.stringify(text)}\n${md}`);
}

function checkQuote(quoteText) {
  const md = one({ reply_to: { text: quoteText }, text: "after" });
  const { rest } = parsed(md);
  assert.equal(rest[0].type, "block_quote", md);
  assert.equal(literal(children(rest[0])), expected(quoteText), `quote ${JSON.stringify(quoteText)}\n${md}`);
  assert.equal(literal(rest.slice(1)), "after", `quote ${JSON.stringify(quoteText)} swallowed the text\n${md}`);
}

function checkSender(sender) {
  const md = one({ sender, text: "x" });
  const { header } = parsed(md);
  const strong = header.firstChild;
  assert.equal(strong?.type, "strong", `sender ${JSON.stringify(sender)}\n${md}`);
  const shown = sender.replace(/\s+/g, " ").trim() || "unknown";
  assert.equal(literal([{ type: "paragraph", firstChild: strong.firstChild }]), shown, md);
  assert.equal(strong.next?.literal, " 10:00", md);
}

const NASTY = [
  "```", "~~~\ncode", "===", "a\n===", "a\n---", "   - item", "    four", "\tx", "1. one", "2) two", "+ p", "* s",
  "# h", "#", "> q", "<b>x</b>", "<div>", "[l](u)", "[a]: /u", "![i](u)", "*em* _em_ **b**", "~~s~~", "a|b\n-|-",
  "&amp; &#65;", "C:\\dir\\x", "ends in \\", "\\", "a\rb", "a\r\r\nb", "a\r\rb", "line\r===\r# H1\r- list",
  "https://example.com/x", "<https://example.com>", "`code`", "a  \nb", "   ", "x\n\n\n\ny", ` ${NBSP}x`,
];

test("message text renders literally (fixed cases)", () => {
  for (const t of NASTY) checkText(t);
});

test("a reply quote is its own block and renders literally", () => {
  for (const t of NASTY) if (t.trim()) checkQuote(t);
});

test("a sender name renders literally on one line, inside the bold", () => {
  for (const s of ["A*b", "**", "Alice ", " Alice", "Alice\n# H\n- item", "a_b_", "<b>", "[x](y)", "\\", "1.", "#", "`"]) {
    checkSender(s);
  }
  assert.ok(one({ sender: "   ", sender_id: "7", text: "x" }).includes("**7** 10:00"));
  // TASK-78: a senderless admin notice (sender null + sender_id null or "0") labels itself Messenger
  assert.ok(one({ time: null, sender: null, sender_id: "0", outgoing: false, admin: true, text: "Encrypted." }).includes("## (no date)\n\n**Messenger**\n\nEncrypted."));
  assert.ok(one({ time: null, sender: null, sender_id: "0", outgoing: true, admin: true, text: "Encrypted." }).includes("## (no date)\n\n**Messenger**\n\nEncrypted."));
  assert.ok(one({ time: null, sender: null, sender_id: null, outgoing: false, admin: true, text: "Encrypted." }).includes("## (no date)\n\n**Messenger**\n\nEncrypted."));
  // a participant-attributed admin row keeps its sender name or real sender_id (and (you)), and a non-admin "0" row stays **0**
  assert.ok(one({ sender: "Alice", sender_id: "7", outgoing: true, admin: true, text: "Alice set a nickname." }).includes("**Alice (you)** 10:00\n\nAlice set a nickname."));
  assert.ok(one({ sender: null, sender_id: "7", outgoing: true, admin: true, text: "Set a nickname." }).includes("**7 (you)** 10:00\n\nSet a nickname."));
  assert.ok(one({ sender: null, sender_id: "0", outgoing: false, admin: false, text: "Plain." }).includes("**0** 10:00\n\nPlain."));
});

test("message text, quotes and names render literally (seeded fuzz)", () => {
  const n = Number(process.env.LEKET_FUZZ_N || 300);
  const rand = prng(Number(process.env.LEKET_FUZZ_SEED || 1115));
  for (let i = 0; i < n; i++) {
    const s = generate(rand);
    if (s.trim()) {
      checkText(s);
      checkQuote(s);
    }
    checkSender(s.split(/\r\n|\r|\n/)[0]);
  }
});

test("the meta line is escaped once", () => {
  const md = R.renderMarkdown({ host: "a_b", thread_id: "t_1", messages: [] });
  const meta = children(new cm.Parser().parse(md))[1];
  assert.equal(literal([meta]).startsWith("a_b · thread t_1 · 0 messages"), true, md);
});

test("notes: unsent hides media, fallback without an entry, partial capture, link destination", () => {
  const notes = (fields, extra = {}) => {
    const md = R.renderMarkdown({ time_zone: "UTC", ...extra, messages: [{ id: "m1", time: "2026-11-15T10:00:00.000Z",
      sender: "S", text: null, kinds: [], link: null, media: [], ...fields }] });
    return md.slice(md.indexOf("**S** 10:00") + "**S** 10:00".length).trim();
  };
  assert.equal(notes({ unsent: true, kinds: ["media", "sticker", "link"], link: "https://e.x/u",
    media: [{ file: "u.jpg", kind: "photo" }] }, { media_not_captured: [{ message_id: "m1", kind: "video" }] }), "[unsent]");
  assert.equal(notes({ kinds: ["media"] }), "[photo, not captured]");
  // TASK-78: a message with nothing left to show still says it was there
  assert.equal(notes({ kinds: ["sticker"] }), "[sticker]");
  assert.equal(notes({ kinds: ["other:4"] }), "[an item Leket can't show yet (kind 4)]");
  assert.equal(notes({ kinds: ["other:8", "other:4"] }), "[an item Leket can't show yet (kind 8, 4)]");
  assert.equal(notes({ kinds: [] }), "[an item Leket can't show yet]");
  assert.equal(notes({ kinds: ["other:8", "link"] }), "[link, not captured]");
  assert.equal(notes({ kinds: ["other:4"], text: "words" }), "words");
  assert.equal(notes({ kinds: ["other:4"], unsent: true }), "[unsent]");
  assert.equal(notes({ kinds: ["link"], link: "javascript:alert(1)" }), "[link, not shown]");
  assert.equal(notes({ kinds: ["text"] }), "[an item Leket can't show yet]");
  // a quote or an unread marker is something to show: no placeholder
  assert.equal(notes({ kinds: ["other:4"], reply_to: { text: "quoted" } }), "> quoted");
  assert.equal(notes({ kinds: ["text"] }, { text_not_read: [{ message_id: "m1", part: "text" }] }), "[text, could not be read]");
  assert.equal(notes({ kinds: ["media", "video"] }), "[video, not captured]");
  assert.equal(notes({ kinds: ["media"], media: [{ file: "p.jpg", kind: "photo" }] },
    { media_not_captured: [{ message_id: "m1", kind: "photo" }, { message_id: "m1", kind: "video" }] }),
  "![photo](messenger-media/p.jpg)\\\n[photo, not captured]\\\n[video, not captured]");
  assert.equal(notes({ kinds: ["media"], media: [{ file: "v.mp4", kind: "video", duration_s: 9.6 }] }),
    "[video, 10 s](messenger-media/v.mp4)");
  // TASK-62: a photo kept at preview size says why; full size or no verdict adds nothing
  assert.equal(notes({ kinds: ["media"], media: [{ file: "p.jpg", kind: "photo", full_size: false,
    full_size_missing: "the full-size copy failed: HTTP 403" }] }),
  "![photo](messenger-media/p.jpg) (preview size: the full-size copy failed: HTTP 403)");
  assert.equal(notes({ kinds: ["media"], media: [{ file: "p.jpg", kind: "photo", full_size: false,
    full_size_missing: "line one\nline\ttwo" }] }),
  "![photo](messenger-media/p.jpg) (preview size: line one line two)");
  assert.equal(notes({ kinds: ["media"], media: [{ file: "p.jpg", kind: "photo", full_size: false,
    full_size_missing: "  \n\t  " }] }),
  "![photo](messenger-media/p.jpg) (preview size: no reason recorded)");
  for (const full_size of [true, null]) {
    assert.equal(notes({ kinds: ["media"], media: [{ file: "p.jpg", kind: "photo", full_size, full_size_missing: null }] }),
      "![photo](messenger-media/p.jpg)");
  }

  const link = "https://example.com/a b/<c>\\d(1)";
  const md = one({ kinds: ["link"], link });
  let dest = null;
  const w = new cm.Parser().parse(md).walker();
  for (let e; (e = w.next());) if (e.entering && e.node.type === "link") dest = e.node.destination;
  assert.equal(decodeURIComponent(dest), link, md);
});

test("TASK-69: the header counts photos kept at preview size after a slow decode, and says a new save may get them", () => {
  const photo = (file, stalled) => ({ file, kind: "photo", full_size: false, full_size_missing: "x", full_size_stalled: stalled });
  const save = (messages) => R.renderMarkdown({ title: "T", time_zone: "UTC", messages: messages.map((m, i) => ({
    id: `m${i}`, time: "2026-11-15T10:00:00.000Z", sender: "S", text: null, kinds: ["media"], link: null, unsent: false, ...m })) });
  // the header's slow-decode line, found by its words; it sits before the first day heading
  const stalledLine = (md) => {
    const lines = md.split("\n");
    const at = lines.findIndex((l) => l.includes("after a slow decode"));
    const firstDay = lines.findIndex((l) => l.startsWith("## "));
    assert.ok(firstDay > 0, "a day heading follows the header");
    if (at === -1) return null;
    assert.ok(at < firstDay, "the line is in the header, before the first day");
    return lines[at];
  };
  assert.equal(
    stalledLine(save([{ media: [photo("a.jpg", true), photo("b.jpg", false)] }, { media: [photo("c.jpg", true)] }])),
    "2 photos kept at preview size after a slow decode: saving the conversation again may get them at full size.",
  );
  assert.equal(stalledLine(save([{ media: [photo("a.jpg", true)] }])).split(" kept")[0], "1 photo");
  // none stalled (or only on an unsent message, whose photos aren't shown): no line
  for (const messages of [[{ media: [photo("a.jpg", false)] }], [{ unsent: true, media: [photo("a.jpg", true)] }], [{ media: [] }]]) {
    assert.equal(stalledLine(save(messages)), null);
  }
});

test("the header says when the start was not reached or the last sweep did not finish; an older save without the fields still opens, and says it can't tell", () => {
  const NOT_REACHED = "The start of the conversation was not reached: older messages may be missing.";
  const REACHED_BUT = "The start of the conversation was reached, but some messages may be missing.";
  const UNKNOWN = "This save does not say whether the start of the conversation was reached: older messages may be missing.";
  const cases = [
    [{ reached_start: true, sweep_ended: "done" }, null],
    [{ reached_start: false, sweep_ended: "stalled" }, `The collection stalled. ${NOT_REACHED}`],
    [{ reached_start: false, sweep_ended: "stopped" }, `The collection was stopped. ${NOT_REACHED}`],
    [{ reached_start: false, sweep_ended: "error" }, `The collection ended in an error. ${NOT_REACHED}`],
    [{ reached_start: false, sweep_ended: "no-messages" }, `The last collection run found no messages showing. ${NOT_REACHED}`],
    // the start once seen stays seen, but a later sweep that did not finish is still said
    [{ reached_start: true, sweep_ended: "stopped" }, `The collection was stopped. ${REACHED_BUT}`],
    [{ reached_start: true, sweep_ended: "stalled" }, `The collection stalled. ${REACHED_BUT}`],
    // an ending this version doesn't know, or none: never read as finished
    [{ reached_start: false, sweep_ended: "later-word" }, NOT_REACHED],
    [{ reached_start: false }, NOT_REACHED],
    [{ reached_start: true }, `The collection did not finish. ${REACHED_BUT}`],
    [{ reached_start: true, sweep_ended: 7 }, `The collection did not finish. ${REACHED_BUT}`],
    // a save from before the fields, or one where reached_start is not a yes or no
    [{}, UNKNOWN],
    [{ sweep_ended: "done" }, UNKNOWN],
    [{ reached_start: "true", sweep_ended: "done" }, UNKNOWN],
    [{ reached_start: null }, UNKNOWN],
  ];
  const message = { id: "m1", time: "2026-11-15T10:00:00.000Z", sender: "S", outgoing: false,
    text: "hello", reply_to: null, unsent: false, kinds: ["text"], link: null, media: [] };
  for (const [fields, note] of cases) {
    const exp = { title: "T", host: "www.messenger.com", thread_id: "1", time_zone: "UTC", messages: [message], ...fields };
    assert.equal(R.sweepNote(exp), note, JSON.stringify(fields));
    const md = R.renderMarkdown(exp);
    const header = md.slice(0, md.indexOf("\n## "));
    assert.ok(md.includes("**S** 10:00\n\nhello"), `the save still renders: ${JSON.stringify(fields)}`);
    if (note === null) assert.doesNotMatch(md, /may be missing|did not finish|not reached/, JSON.stringify(fields));
    // its own paragraph in the header, before the first day, and plain text to a Markdown reader
    else {
      assert.ok(header.split("\n").includes(note), `${JSON.stringify(fields)}: ${header}`);
      const para = children(new cm.Parser().parse(md)).find((n) => literal([n]) === note);
      assert.equal(para && para.type, "paragraph", JSON.stringify(fields));
    }
  }
  // not a save at all
  for (const exp of [null, undefined, "x", 5]) assert.equal(R.sweepNote(exp), UNKNOWN);
});

test("a save marked as a group says so in the header, in the panel's own words; any other value says nothing", () => {
  const GROUP = "This looks like a group conversation; groups aren't checked yet.";
  const save = (fields) => ({ title: "T", host: "www.messenger.com", thread_id: "1", time_zone: "UTC",
    reached_start: true, sweep_ended: "done", ...fields,
    messages: [{ id: "m1", time: "2026-11-15T10:00:00.000Z", sender: "S", outgoing: false,
      text: "hello", reply_to: null, unsent: false, kinds: ["text"], link: null, media: [] }] });
  assert.equal(R.groupNote(save({ group_warning: true })), GROUP);
  const md = R.renderMarkdown(save({ group_warning: true }));
  const header = md.slice(0, md.indexOf("\n## ")).split("\n");
  assert.ok(header.includes(GROUP), md);
  const para = children(new cm.Parser().parse(md)).find((n) => literal([n]) === GROUP);
  assert.equal(para && para.type, "paragraph", "plain text to a Markdown reader");
  // after the line about the start, when both apply
  const both = R.renderMarkdown(save({ group_warning: true, reached_start: false, sweep_ended: "stalled" })).split("\n");
  assert.ok(both.indexOf(GROUP) > both.findIndex((l) => l.includes("older messages may be missing")), both.slice(0, 8).join("|"));
  for (const group_warning of [false, undefined, null, "true", 1]) {
    assert.equal(R.groupNote(save({ group_warning })), null, JSON.stringify(group_warning));
    assert.doesNotMatch(R.renderMarkdown(save({ group_warning })), /group/, JSON.stringify(group_warning));
  }
  for (const exp of [null, undefined, "x"]) assert.equal(R.groupNote(exp), null);
});

test("mediaName ignores Object.prototype keys as MIME types", () => {
  for (const mime of ["constructor", "__proto__", "toString", "hasOwnProperty"]) {
    assert.equal(R.mediaName("2026-11-15", "m1", 1, mime), "2026-11-15_m1_1.bin");
  }
});

test("a save that is not shaped like ours: a non-array messages, non-object entries, and a non-web link", () => {
  const base = { title: "T", host: "www.messenger.com", thread_id: "1", time_zone: "UTC" };
  for (const messages of ["x", 5, {}, null, undefined]) {
    const md = R.renderMarkdown({ ...base, messages });
    assert.match(md, /^# T\n/, `messages ${JSON.stringify(messages)}`);
  }
  const good = { id: "m1", time: "2026-11-15T10:00:00.000Z", sender: "S", outgoing: false,
    text: "hello", reply_to: null, unsent: false, kinds: [], link: null, media: [] };
  const md = R.renderMarkdown({ ...base, messages: [null, 3, "s", good] });
  assert.ok(md.includes("**S** 10:00\n\nhello"), md);
  for (const link of ["javascript:alert(1)", "JavaScript:alert(1)", "data:text/html,x", "//e.x/u", "ftp://e.x/u", 5, {}]) {
    const out = R.renderMarkdown({ ...base, messages: [{ ...good, kinds: ["link"], link }] });
    assert.ok(!out.includes("link preview"), `${JSON.stringify(link)} rendered: ${out}`);
  }
  for (const link of ["https://e.x/u", "HTTP://e.x/u"]) {
    const out = R.renderMarkdown({ ...base, messages: [{ ...good, kinds: ["link"], link }] });
    assert.ok(out.includes(`[link preview](<${link}>)`), out);
  }
});

test("text_not_read: an unreadable text or quote shows a could-not-be-read marker; a read one shows its words", () => {
  const md = (fields, unread) => R.renderMarkdown({
    title: "T", host: "www.messenger.com", thread_id: "1", time_zone: "UTC", text_not_read: unread,
    messages: [{ id: "m1", time: "2026-11-15T10:00:00.000Z", sender: "S", outgoing: false,
      text: null, reply_to: null, unsent: false, kinds: ["text"], link: null, media: [], ...fields }],
  });
  const both = md({ reply_to: { text: null } }, [{ message_id: "m1", part: "text" }, { message_id: "m1", part: "reply" }]);
  assert.match(both, /\n> \[quoted message, could not be read\]\n\n\[text, could not be read\]\n/);
  const html = new cm.HtmlRenderer().render(new cm.Parser().parse(both));
  assert.match(html, /<blockquote>\s*<p>\[quoted message, could not be read\]<\/p>\s*<\/blockquote>/);
  assert.match(html, /<p>\[text, could not be read\]<\/p>/);
  const readText = md({ text: "words" }, [{ message_id: "m2", part: "text" }]);
  assert.doesNotMatch(readText, /could not be read/, "an entry for another message is not this one's");
  assert.doesNotMatch(md({}, undefined), /could not be read/, "an older save without the list");
});
