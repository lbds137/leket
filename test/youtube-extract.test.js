// src/modules/youtube/extract.js: the youtube-extract/v1 builder and Markdown shared by
// the CLI and the extension. Every name and text here is invented.
import { test } from "node:test";
import assert from "node:assert/strict";

import * as extract from "../src/modules/youtube/extract.js";
import {
  SCHEMA, parseLikes, formatTimestamp, json3ToTranscript, pickCaptionTrack, threadsFromYtDlp,
  buildExtract, renderMarkdown, baseName,
} from "../src/modules/youtube/extract.js";

test("parseLikes reads the counts YouTube displays, and blank or junk as 0", () => {
  assert.equal(parseLikes("1.2K"), 1200);
  assert.equal(parseLikes("3.4M"), 3400000);
  assert.equal(parseLikes("1,234"), 1234);
  assert.equal(parseLikes("7"), 7);
  assert.equal(parseLikes(""), 0);
  assert.equal(parseLikes(null), 0);
  assert.equal(parseLikes("abc"), 0);
  assert.equal(parseLikes("Infinity"), 0);
});

test("parseLikes strips the bidi marks YouTube wraps its like counts in", () => {
  // U+202B/U+202C around "11", U+2068/U+2069 around "1.2K": the marks the DOM read
  // carries, per the 11-25 probes
  assert.equal(parseLikes(`${String.fromCodePoint(0x202b)}11${String.fromCodePoint(0x202c)}`), 11);
  assert.equal(parseLikes(`${String.fromCodePoint(0x2068)}1.2K${String.fromCodePoint(0x2069)}`), 1200);
});

test("formatTimestamp writes the transcript panel's stamps", () => {
  assert.equal(formatTimestamp(0), "0:00");
  assert.equal(formatTimestamp(14_900), "0:14");
  assert.equal(formatTimestamp(723_000), "12:03");
  assert.equal(formatTimestamp(3_723_000), "1:02:03");
  assert.equal(formatTimestamp(undefined), "0:00");
});

test("json3ToTranscript joins segs, drops header and newline-only append events, flattens line breaks", () => {
  const rows = json3ToTranscript({
    events: [
      { tStartMs: 0, dDurationMs: 99999, id: 1, wpWinPosId: 1 },
      { tStartMs: 1200, segs: [{ utf8: "hello" }, { utf8: " there", tOffsetMs: 400 }] },
      { tStartMs: 2000, aAppend: 1, segs: [{ utf8: "\n" }] },
      { tStartMs: 62_500, segs: [{ utf8: "two\nlines" }] },
      { tStartMs: 70_000, segs: [{}] },
    ],
  });
  assert.deepEqual(rows, [
    { time: "0:01", text: "hello there" },
    { time: "1:02", text: "two lines" },
  ]);
  assert.deepEqual(json3ToTranscript(null), []);
  assert.deepEqual(json3ToTranscript({}), []);
});

test("pickCaptionTrack prefers manual, then <lang>-orig, then the plain auto track (translated when tlang is set)", () => {
  const t = (url, ext = "json3") => [{ ext: "vtt", url: `${url}&fmt=vtt` }, { ext, url }];
  const info = {
    subtitles: { en: t("https://y.test/manual?lang=en") },
    automatic_captions: { "en-orig": t("https://y.test/orig?lang=en"), en: t("https://y.test/auto?lang=en&tlang=en") },
  };
  assert.deepEqual(pickCaptionTrack(info, "en"), { url: "https://y.test/manual?lang=en", kind: "manual", language: "en" });
  delete info.subtitles.en;
  assert.equal(pickCaptionTrack(info, "en").kind, "auto");
  assert.equal(pickCaptionTrack(info, "en").url, "https://y.test/orig?lang=en");
  delete info.automatic_captions["en-orig"];
  assert.equal(pickCaptionTrack(info, "en").kind, "auto-translated");
  info.automatic_captions.en = t("https://y.test/auto?lang=en");
  assert.equal(pickCaptionTrack(info, "en").kind, "auto");
  // a regional human track (en-GB, en-US) beats every auto track; the first by key wins
  const regional = {
    subtitles: { "en-US": t("https://y.test/us"), "en-GB": t("https://y.test/gb"), eng: t("https://y.test/eng") },
    automatic_captions: { "en-orig": t("https://y.test/orig") },
  };
  assert.deepEqual(pickCaptionTrack(regional, "en"), { url: "https://y.test/gb", kind: "manual", language: "en-GB" });
  assert.deepEqual(pickCaptionTrack(regional, "EN"), { url: "https://y.test/gb", kind: "manual", language: "en-GB" });
  // ...unless the video's own language names a region: that one, in any case
  assert.equal(pickCaptionTrack({ ...regional, language: "en-US" }, "en").language, "en-US");
  assert.equal(pickCaptionTrack({ ...regional, language: "EN-us" }, "en").language, "en-US");
  // a video language without a region, or in another language, leaves the key order
  assert.equal(pickCaptionTrack({ ...regional, language: "en" }, "en").language, "en-GB");
  assert.equal(pickCaptionTrack({ ...regional, language: "fr-FR" }, "en").language, "en-GB");
  // a language with only non-json3 formats, or none at all, has no track
  assert.equal(pickCaptionTrack({ automatic_captions: { fr: [{ ext: "vtt", url: "https://y.test/v" }] } }, "fr"), null);
  assert.equal(pickCaptionTrack({}, "en"), null);
});

test("threadsFromYtDlp puts a reply-to-a-reply in its thread and drops replies whose thread is missing", () => {
  const { threads, droppedReplies } = threadsFromYtDlp([
    { id: "A", parent: "root", author: "@a", text: "top", like_count: 2, _time_text: "1 day ago", is_pinned: true },
    { id: "A.x", parent: "A", author: "@b", text: "reply", like_count: 0, _time_text: "1 hour ago" },
    // yt-dlp names the reply it answers as the parent, not the thread
    { id: "A.y", parent: "A.x", author: "@c", text: "reply to reply", like_count: 1 },
    { id: "Z.q", parent: "Z", author: "@d", text: "orphan" },
    { id: "B", parent: "root", author: "@e", text: "second" },
  ]);
  assert.equal(droppedReplies, 1);
  assert.equal(threads.length, 2);
  assert.deepEqual(threads[0], {
    author: "@a", likes: "2", time: "1 day ago", pinned: true, reply_count_label: null, text: "top",
    replies: [
      { author: "@b", likes: "0", time: "1 hour ago", text: "reply" },
      { author: "@c", likes: "1", time: "", text: "reply to reply" },
    ],
  });
  assert.equal(threads[1].likes, "0");
  assert.deepEqual(threadsFromYtDlp(undefined), { threads: [], droppedReplies: 0 });
});

test("threadsFromYtDlp walks the parent chain, so a thread is found even when ids don't share its prefix", () => {
  const { threads, droppedReplies } = threadsFromYtDlp([
    { id: "T1", parent: "root", author: "@a", text: "top" },
    { id: "r1", parent: "T1", author: "@b", text: "one" },
    { id: "r2", parent: "r1", author: "@c", text: "two" },
    // a loop that never reaches a thread is dropped, not followed forever
    { id: "L1", parent: "L2", author: "@d", text: "loop" },
    { id: "L2", parent: "L1", author: "@e", text: "loop" },
  ]);
  assert.deepEqual(threads[0].replies.map((r) => r.text), ["one", "two"]);
  assert.equal(droppedReplies, 2);
});

test("buildExtract keeps the v1 shape, sorts by likes stably, and adds extra metadata only when set", () => {
  const x = buildExtract({
    extractedAt: "2026-01-01T00:00:00.000Z",
    metadata: { title: "T", channel: "C", url: "https://y.test/w", total_comments_reported: "~5", source: "test", transcript_note: "" },
    transcript: [{ time: "0:00", text: "hi", extra: 1 }],
    comments: [
      { author: "@low", likes: "1", time: "", pinned: false, text: "l", replies: [] },
      { author: "@k", likes: "1.2K", time: "t", pinned: true, reply_count_label: "2 replies", text: "k", replies: [{ author: "@r", likes: "3", text: "r" }] },
      { author: "@low2", likes: "1", time: "", pinned: false, text: "l2" },
    ],
  });
  assert.equal(x.schema, SCHEMA);
  assert.equal(x.extracted_at, "2026-01-01T00:00:00.000Z");
  assert.deepEqual(x.metadata, {
    title: "T", channel: "C", url: "https://y.test/w", total_comments_reported: "~5",
    transcript_segment_count: 1, comments_captured: 3, source: "test",
  });
  assert.deepEqual(x.transcript, [{ time: "0:00", text: "hi" }]);
  assert.deepEqual(x.comments.map((c) => c.author), ["@k", "@low", "@low2"]);
  assert.deepEqual(x.comments[0], {
    author: "@k", likes: "1.2K", likes_numeric: 1200, time: "t", pinned: true, reply_count_label: "2 replies", text: "k",
    replies: [{ author: "@r", likes: "3", likes_numeric: 3, time: "", text: "r" }],
  });
  assert.deepEqual(x.comments[2].replies, []);
});

test("renderMarkdown keeps the console script's layout, fences past any backticks, and keeps comments on one line", () => {
  const x = buildExtract({
    metadata: { title: "T", channel: "C", url: "u", transcript_note: "No captions.", transcript_kind: "auto", transcript_language: "en" },
    transcript: [{ time: "0:01", text: "code ``` here" }],
    comments: [{ author: "@a", likes: "2", time: "now", pinned: true, text: "line one\nline two", replies: [{ author: "@b", likes: "0", text: "ok\n> not a quote" }] }],
  });
  const md = renderMarkdown(x);
  assert.match(md, /^# YouTube Video Reference File\n/);
  assert.match(md, /- \*\*Transcript:\*\* en \(auto\)\n/);
  assert.match(md, /- \*\*Transcript note:\*\* No captions\.\n/);
  assert.match(md, /\n````\n0:01\tcode ``` here\n````\n/);
  assert.match(md, /1\. \*\*@a\*\* — 2 likes · now · PINNED\n {3}> line one line two\n {3}- ↳ \*\*@b\*\* \(0\): ok > not a quote\n/);
  assert.match(md, /Comments captured:\*\* 1 top-level \+ 1 replies/);
});

test("renderMarkdown escapes < outside the transcript fence and indents past a two-digit marker", () => {
  const comments = Array.from({ length: 10 }, (_, i) => ({ author: `@u${i}`, likes: String(10 - i), time: "", text: `t${i}`, replies: [] }));
  comments[9].text = "<img src=x onerror=alert(1)> hi";
  comments[9].replies = [{ author: "<b>@r</b>", likes: "0", text: "r" }];
  const md = renderMarkdown(buildExtract({ metadata: { title: "<script>", url: "u" }, transcript: [{ time: "0:00", text: "a <b> c" }], comments }));
  assert.match(md, /\*\*Title:\*\* &lt;script>/);
  assert.match(md, /\n10\. \*\*@u9\*\* — 1 likes\n {4}> &lt;img src=x onerror=alert\(1\)> hi\n {4}- ↳ \*\*&lt;b>@r&lt;\/b>\*\* \(0\): r\n/);
  // inside the fence the text is literal already, so it stays as said
  assert.match(md, /\n0:00\ta <b> c\n/);
  assert.doesNotMatch(md, /<img|<script|<b>@r/);
});

test("renderMarkdown shows a stranger's text as written: no live image, link, emphasis or heading from a comment, name or title", () => {
  const IMG = "![x](https://tracker.example/p.png)";
  const LINK = "[free prize](javascript:alert(1))";
  const md = renderMarkdown(buildExtract({
    metadata: { title: `T ${IMG}`, channel: `C ${LINK}`, url: `https://www.youtube.com/watch?v=x${LINK}`, comments_note: `n ${IMG}` },
    transcript: [{ time: "0:00", text: `said ${IMG}` }],
    comments: [
      { author: `@a ${IMG}`, likes: "2", time: "now", text: `look ${IMG} and ${LINK}`, replies: [{ author: `@b** ${LINK}`, likes: "0", text: `re ${IMG} [ref][1] *bold* _it_ \`code\` ~~gone~~ \\[kept]` }] },
      { author: "@c", likes: "1", time: "", text: "# not a heading", replies: [] },
      { author: "@d", likes: "1", time: "", text: "- not a list", replies: [] },
      { author: "@e", likes: "1", time: "", text: "1. not a list either", replies: [] },
      { author: "@f", likes: "1", time: "", text: "snake_case stays (so do parens), #tags, 50% and a-b_c! > too", replies: [] },
    ],
  }));
  const outsideFence = md.replace(/\n````?\n[\s\S]*?\n````?\n/, "\n");
  // an image would be fetched on opening the file, and a link carries the stranger's target
  assert.doesNotMatch(outsideFence, /!\[x\]\(|\[free prize\]\(|\[ref\]\[/);
  assert.ok(md.includes("- **Title:** T !\\[x\\](https://tracker.example/p.png)\n"), md);
  assert.ok(md.includes("- **Channel:** C \\[free prize\\](javascript:alert(1))\n"), md);
  assert.ok(md.includes("- **URL:** https://www.youtube.com/watch?v=x\\[free prize\\](javascript:alert(1))\n"), "an address with a space in it is only text");
  assert.ok(md.includes("- **Comments note:** n !\\[x\\](https://tracker.example/p.png)\n"), md);
  assert.ok(md.includes("1. **@a !\\[x\\](https://tracker.example/p.png)** — 2 likes · now\n   > look !\\[x\\](https://tracker.example/p.png) and \\[free prize\\](javascript:alert(1))\n"), md);
  assert.ok(md.includes("   - ↳ **@b\\*\\* \\[free prize\\](javascript:alert(1))** (0): re !\\[x\\](https://tracker.example/p.png) \\[ref\\]\\[1\\] \\*bold\\* \\_it\\_ \\`code\\` \\~\\~gone\\~\\~ \\\\\\[kept\\]\n"), md);
  // what would start a block inside the quote
  assert.ok(md.includes("\n   > \\# not a heading\n"), md);
  assert.ok(md.includes("\n   > \\- not a list\n"), md);
  assert.ok(md.includes("\n   > 1\\. not a list either\n"), md);
  // ordinary text stays as typed
  assert.ok(md.includes("\n   > snake_case stays (so do parens), #tags, 50% and a-b_c! > too\n"), md);
  // inside the transcript's fence nothing is markup, so nothing is escaped
  assert.ok(md.includes("\n0:00\tsaid ![x](https://tracker.example/p.png)\n"), md);
});

test("renderMarkdown writes the video's address as a Markdown autolink: whole, with no backslash in a video id", () => {
  const line = (url) => /^- \*\*URL:\*\* (.*)$/m.exec(renderMarkdown(buildExtract({ metadata: { title: "T", url } })))[1];
  for (const id of ["_abc-_-def_", "a__b*c"]) {
    const url = `https://www.youtube.com/watch?v=${id}`;
    assert.equal(line(url), `<${url}>`);
  }
  // nothing between the brackets is markup, so a stranger's link there stays dead
  assert.equal(line("https://y.test/[a](https://z.test/)"), "<https://y.test/[a](https://z.test/)>");
  // what could close or break the autolink, or is no web address, is only text
  assert.equal(line("https://y.test/>![x](https://z.test/p.png)"), "https://y.test/>!\\[x\\](https://z.test/p.png)");
  assert.equal(line("https://y.test/<b>_a_"), "https://y.test/&lt;b>\\_a\\_");
  assert.equal(line("javascript:alert(1)"), "javascript:alert(1)");
  assert.equal(line(""), "");
});

test("baseName slugs the title like the console script, trims outer dashes, and adds a well-formed video id", () => {
  assert.equal(baseName("A Synthetic Test Video!"), "a-synthetic-test-video");
  assert.equal(baseName("A Video", "abc_-123"), "a-video-abc_-123");
  assert.equal(baseName("A Video", "../x"), "a-video");
  assert.equal(baseName(""), "youtube");
  assert.equal(baseName("!!!", "id1"), "youtube-id1");
  assert.equal(baseName("x".repeat(80)).length, 60);
});

test("a save's name carries the UTC time of the save, so a second save of one video never replaces the first", () => {
  const first = extract.saveBase("A Video", "abc_-123", new Date("2026-11-25T14:30:05.123Z"));
  assert.equal(first, "a-video-abc_-123-2026-11-25-143005Z");
  // a poorer second save (comments since deleted, the 15-minute limit) lands beside it
  const second = extract.saveBase("A Video", "abc_-123", new Date("2026-11-25T14:30:06.000Z"));
  assert.notEqual(second, first);
  assert.equal(extract.saveBase("", "../x", new Date("2026-01-02T03:04:05Z")), "youtube-2026-01-02-030405Z");
  assert.match(extract.saveBase("T", "id1"), /^t-id1-\d{4}-\d\d-\d\d-\d{6}Z$/, "now, when no date is given");
});

test("saveFiles: the pair the page downloads, under the save's own timed name, never replacing a file", () => {
  const metadata = { title: "A Video", video_id: "abc_-123", url: "https://www.youtube.com/watch?v=abc_-123" };
  const { base, files } = extract.saveFiles({
    metadata, transcript: [{ time: "0:00", text: "a" }], comments: [{ author: "@a", likes: "1", time: "", text: "one", replies: [] }],
    date: new Date("2026-11-25T14:30:05.123Z"),
  });
  assert.equal(base, extract.saveBase("A Video", "abc_-123", new Date("2026-11-25T14:30:05.123Z")));
  // should a name ever be taken all the same, the new file lands beside the old one
  assert.deepEqual(files.map((f) => [f.filename, f.conflictAction, f.type]), [
    [`${base}.json`, "uniquify", "application/json"],
    [`${base}.md`, "uniquify", "text/markdown"],
  ]);
  const saved = JSON.parse(files[0].text);
  assert.equal(saved.metadata.source, "leket-extension");
  assert.deepEqual([saved.transcript.length, saved.comments.length], [1, 1]);
  assert.equal(files[1].text, renderMarkdown(saved));
  assert.match(extract.saveFiles({ metadata }).base, /^a-video-abc_-123-\d{4}-\d\d-\d\d-\d{6}Z$/, "now, when no date is given");
});

test("the page's last line after a save is a warning when comments or the transcript may be missing, and only then", () => {
  const comments = [{ author: "@a", text: "one", replies: [{ author: "@b", text: "r" }] }, { author: "@c", text: "two", replies: [] }];
  const transcript = [{ time: "0:00", text: "a" }, { time: "0:02", text: "b" }, { time: "0:04", text: "c" }];
  // the note every read transcript carries says where it came from, not that anything is missing
  const READ_NOTE = "As YouTube's transcript panel showed it; the language is YouTube's choice for this viewer (interface language: en).";
  const status = (metadata, t = transcript, c = comments) => extract.savedStatus({ base: "a-video-id1", metadata, transcript: t, comments: c });
  assert.deepEqual(status({ transcript_note: READ_NOTE, comments_note: "" }), {
    text: `Saved a-video-id1.json and a-video-id1.md: 2 comments, 1 reply, 3 transcript lines. ${READ_NOTE}`,
    cls: "ok",
  });
  assert.deepEqual(status({}), { text: "Saved a-video-id1.json and a-video-id1.md: 2 comments, 1 reply, 3 transcript lines.", cls: "ok" });
  // comments that stopped loading, or the 15-minute limit: the note was there, in green
  for (const note of [
    "YouTube stopped loading more comments after 2 threads.",
    "Leket stopped at its 15-minute limit after 2 threads, with more comments still to load.",
  ]) {
    const s = status({ transcript_note: READ_NOTE, comments_note: note });
    assert.equal(s.cls, "warn", note);
    assert.ok(s.text.startsWith("Saved a-video-id1.json and a-video-id1.md: ") && s.text.endsWith(` ${READ_NOTE} ${note}`), s.text);
  }
  // no comments at all, which the driver can't tell from a section that never loaded
  assert.equal(status({ transcript_note: READ_NOTE, comments_note: "No comments were collected: the section showed none before the driver moved on." }, transcript, []).cls, "warn");
  // no transcript: not offered, never shown, or not read before a stop
  for (const note of [
    "YouTube shows no transcript for this video.",
    "The transcript panel never showed its segments within 20s.",
    "Not read: the save stopped before the transcript loaded.",
  ]) {
    const s = status({ transcript_note: note }, []);
    assert.equal(s.cls, "warn", note);
    assert.ok(s.text.includes("0 transcript lines") && s.text.endsWith(` ${note}`), s.text);
  }
});
