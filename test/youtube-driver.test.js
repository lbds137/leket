// src/modules/youtube/driver.js: the driver is injected into the YouTube tab through
// chrome.scripting.executeScript({ func: driveYouTube }), which serializes it with
// toString() — so it must stand entirely on its own, with none of this module's (or
// this file's) context around it. The smoke's youtube scenario runs it for real against
// a synthetic watch page; the stub-DOM runs below pin timing edges a real page can't
// hit on cue, on a fake clock.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as driver from "../src/modules/youtube/driver.js";

test("the driver module exports only driveYouTube", () => {
  assert.deepEqual(Object.keys(driver).sort(), ["driveYouTube"]);
  assert.equal(typeof driver.driveYouTube, "function");
});

test("driveYouTube parses alone, outside its module", () => {
  // a fresh Function scope has no module bindings around it: if the source leaned on
  // any, this parse-and-eval would throw
  const alone = new Function(`return ${driver.driveYouTube.toString()}`)();
  assert.equal(typeof alone, "function");
});

test("driveYouTube's source references none of its module's other top-level names", () => {
  const moduleSource = readFileSync(new URL("../src/modules/youtube/driver.js", import.meta.url), "utf8");
  // an import could never ride along through toString()
  assert.doesNotMatch(moduleSource, /^\s*import\s/m, "driver.js imports something the injected copy can't have");
  // the names driver.js declares at its top level (the function itself aside): one of
  // them appearing in the serialized source would be a free reference in the injected
  // tab, where no such binding exists
  const names = new Set();
  for (const m of moduleSource.matchAll(/^(?:export\s+)?(?:async\s+)?(?:const|let|var|class|function\*?)\s+([A-Za-z_$][\w$]*)/g)) {
    names.add(m[1]);
  }
  const src = driver.driveYouTube.toString();
  for (const name of names) {
    if (name === "driveYouTube") continue;
    assert.doesNotMatch(src, new RegExp(`\\b${name}\\b`), `the driver references ${name}`);
  }
});

// Runs the driver against a stub watch page on a fake clock that a sleep advances at once.
// `now(clock)` may move the clock (a hook for the deadline race); `href(clock)` is the
// address bar at each read; `segments(clock)` returns how many transcript segments show
// (a boolean counts as 0 or 1); `threads` is an array of `{ replies }` counts; `topCont`
// keeps a top-level continuation on the page; `replyButtons` sets unopened reply-continuation
// buttons; `overlay` receives the panel's status lines.
async function stubRun(opts, {
  now = () => {},
  href,
  button = false,
  segments = () => false,
  threads = [],
  topCont = false,
  replyButtons = 0,
  overlay = null,
}) {
  let clock = 0;
  const makeEl = () => {
    const node = {
      style: {},
      attrs: {},
      children: [],
      textContent: "",
      setAttribute(k, v) { this.attrs[k] = v; },
      appendChild(c) { this.children.push(c); return c; },
      replaceChildren() { this.children.length = 0; },
      querySelector(sel) {
        return sel === '[role="status"]' ? this.children.find((c) => c.attrs.role === "status") || null : null;
      },
    };
    return node;
  };
  let panel = null;
  const makeVm = (author, text, inReplies) => ({
    closest: (sel) => (inReplies && sel === "ytd-comment-replies-renderer" ? {} : null),
    querySelector: (sel) => {
      if (sel === "#author-text") return { textContent: author };
      if (sel === "#vote-count-middle") return { textContent: "0" };
      if (sel === "#published-time-text") return { textContent: "1 day ago" };
      if (sel === "#content-text") return { childNodes: [{ nodeType: 3, data: text }] };
      return null;
    },
  });
  const threadEls = threads.map((t, i) => {
    const top = makeVm(`Author ${i + 1}`, `Comment ${i + 1}`, false);
    const replies = Array.from({ length: t.replies || 0 }, (_, j) => makeVm(`Replier ${i + 1}-${j + 1}`, `Reply ${i + 1}-${j + 1}`, true));
    return {
      querySelector: () => null,
      querySelectorAll: (sel) => {
        if (sel === "ytd-comment-view-model") return [top, ...replies];
        if (sel === "ytd-comment-replies-renderer ytd-comment-view-model") return replies;
        return [];
      },
    };
  });
  const allReplies = threadEls.flatMap((t) => t.querySelectorAll("ytd-comment-replies-renderer ytd-comment-view-model"));
  const contEl = { closest: () => null, scrollIntoView() {} };
  const unopenedButtons = Array.from({ length: replyButtons }, () => ({ isConnected: false, disabled: true, click() {} }));
  const segCount = () => {
    const n = segments(clock);
    return typeof n === "number" ? n : n ? 1 : 0;
  };
  const commentsBox = threads.length || topCont ? { scrollIntoView() {} } : null;
  const document = {
    title: "Fake - YouTube",
    documentElement: { appendChild(el) { panel = el; }, lang: "en", scrollHeight: 0 },
    getElementById: () => null,
    createElement: makeEl,
    querySelector: (sel) => {
      if (button && /transcript-section-renderer button$/.test(sel)) return { click() {} };
      if (sel === "ytd-comments") return commentsBox;
      return null;
    },
    querySelectorAll: (sel) => {
      if (sel === "transcript-segment-view-model") {
        return Array.from({ length: segCount() }, (_, i) => ({
          querySelector: (s) => ({ textContent: s.includes("Timestamp") ? `0:0${i}` : `line ${i + 1}` }),
        }));
      }
      if (sel === "ytd-comments ytd-comment-thread-renderer") return threadEls;
      if (sel === "ytd-comment-replies-renderer ytd-comment-view-model") return allReplies;
      if (sel === "ytd-comments ytd-continuation-item-renderer") return topCont ? [contEl] : [];
      if (sel === "ytd-comment-replies-renderer ytd-continuation-item-renderer button") return unopenedButtons;
      return [];
    },
  };
  const location = { get href() { return href(clock); } };
  const FakeDate = { now() { const t = clock; clock = now(t) ?? clock; return t; } };
  const fakeTimeout = (fn, ms) => { clock += ms; setImmediate(fn); };
  const drive = new Function("document", "window", "location", "Date", "setTimeout",
    `return ${driver.driveYouTube.toString()}`)(document, { scrollTo() {} }, location, FakeDate, fakeTimeout);
  const result = await drive(opts);
  if (overlay && panel) {
    const log = panel.querySelector('[role="status"]');
    if (log) overlay.push(...log.children.map((c) => c.textContent));
  }
  return result;
}

const WATCH = "https://www.youtube.com/watch?v=vid";

test("a stop that comes after the transcript wait ended on its own doesn't mark the transcript unread", async () => {
  // the button wait runs to its own end at 1000; the tab moves to another video right
  // after the wait's last check, so the comments phase stops on it, not the transcript
  let readsAtEnd = 0;
  const r = await stubRun({ stepMs: 200, transcriptWaitMs: 1000 }, {
    href: (clock) => (clock >= 1000 && readsAtEnd++ >= 1 ? "https://www.youtube.com/watch?v=other" : WATCH),
  });
  assert.equal(r.aborted, "video-changed");
  assert.equal(r.metadata.transcript_note, "YouTube shows no transcript for this video.");
});

test("a transcript wait whose end was the run's deadline is a stop, even when the clock crossed it after the wait's last check", async () => {
  // the wait's bound is the deadline (1000). The wait's check at 999 passes, and the
  // clock reaches 1000 before the loop's own time test: the wait ended on the deadline
  const r = await stubRun({ stepMs: 666, transcriptWaitMs: 1000, maxMs: 1000 }, {
    now: (t) => (t === 999 ? 1000 : undefined),
    href: () => WATCH,
  });
  assert.equal(r.aborted, "time");
  assert.equal(r.metadata.transcript_note, "Not read: the save stopped before the transcript loaded.");
});

test("the segments wait, too, is a stop when its end was the deadline the clock crossed after its last check", async () => {
  // the button is there at once, so the segments wait starts at 0 with the deadline
  // (1000) as its bound, well inside transcriptWaitMs
  const r = await stubRun({ stepMs: 666, transcriptWaitMs: 5000, maxMs: 1000 }, {
    now: (t) => (t === 999 ? 1000 : undefined),
    href: () => WATCH,
    button: true,
  });
  assert.equal(r.aborted, "time");
  assert.equal(r.metadata.transcript_note, "Not read: the save stopped before the transcript loaded.");
});

test("a wait never sleeps past its own end, so a stop just after it doesn't mark it unread", async () => {
  // the button wait ends at 1000, the run's deadline at 1200; sleeps of 333 would carry
  // the last one to 1332, past the deadline, before the wait's last check
  const r = await stubRun({ stepMs: 666, transcriptWaitMs: 1000, maxMs: 1200 }, { href: () => WATCH });
  assert.equal(r.aborted, "time");
  assert.equal(r.metadata.transcript_note, "YouTube shows no transcript for this video.");
});

test("segments that show up as the tab moves to another video are not read as this video's", async () => {
  const moved = (clock) => clock >= 400;
  const r = await stubRun({ stepMs: 400, transcriptWaitMs: 5000 }, {
    href: (clock) => (moved(clock) ? "https://www.youtube.com/watch?v=other" : WATCH),
    button: true,
    segments: moved,
  });
  assert.equal(r.aborted, "video-changed");
  assert.equal(r.metadata.transcript_note, "Not read: the save stopped before the transcript loaded.");
});

test("overlay lines and notes use singular nouns for counts of 1 and plural otherwise", async () => {
  const singleLines = [];
  const single = await stubRun({ stepMs: 10, stallSteps: 1 }, {
    href: () => WATCH,
    segments: () => 1,
    threads: [{ replies: 1 }],
    topCont: true,
    overlay: singleLines,
  });
  assert.equal(single.aborted, "");
  assert.equal(singleLines[0], "Transcript: 1 line.");
  assert.equal(single.metadata.comments_note, "YouTube stopped loading more comments after 1 thread.");
  assert.equal(singleLines.at(-1), "Done: 1 comment, 1 reply, 1 transcript line. Leket is saving the files.");

  const pluralLines = [];
  const multi = await stubRun({ stepMs: 10, stallSteps: 1 }, {
    href: () => WATCH,
    segments: () => 2,
    threads: [{ replies: 1 }, { replies: 1 }],
    topCont: true,
    overlay: pluralLines,
  });
  assert.equal(multi.aborted, "");
  assert.equal(pluralLines[0], "Transcript: 2 lines.");
  assert.equal(multi.metadata.comments_note, "YouTube stopped loading more comments after 2 threads.");
  assert.equal(pluralLines.at(-1), "Done: 2 comments, 2 replies, 2 transcript lines. Leket is saving the files.");
});

test("time-limit note uses singular and plural nouns for threads and unopened reply buttons", async () => {
  const singleLines = [];
  const single = await stubRun({ stepMs: 25000, maxMs: 60000 }, {
    href: () => WATCH,
    segments: () => 1,
    threads: [{ replies: 0 }],
    replyButtons: 1,
    overlay: singleLines,
  });
  assert.equal(single.aborted, "time");
  assert.equal(single.metadata.comments_note, "Leket stopped at its 1-minute limit after 1 thread, 1 reply button left unopened.");
  assert.equal(singleLines.at(-1), "Done: 1 comment, 0 replies, 1 transcript line. Leket is saving the files.");

  const multi = await stubRun({ stepMs: 25000, maxMs: 60000 }, {
    href: () => WATCH,
    segments: () => 2,
    threads: [{ replies: 0 }, { replies: 0 }],
    replyButtons: 2,
  });
  assert.equal(multi.aborted, "time");
  assert.equal(multi.metadata.comments_note, "Leket stopped at its 1-minute limit after 2 threads, 2 reply buttons left unopened.");
});
