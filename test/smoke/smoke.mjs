// The extension smoke: loads this unpacked extension into a headless Chromium, opens the
// real popup (chrome.action.openPopup on the reddit or Discord tab) and presses its
// buttons, then checks what lands on disk. The unit tests stub the chrome.* APIs, so a
// wiring break (an offscreen document reaching for an API it doesn't get, a click
// listener that vanished, a re-save Chrome renames) passes them; this runs the popup,
// worker, offscreen and export-tab code a person's click runs. Not covered: the toolbar
// button itself, user-gesture checks (the presses are script clicks), and the Discord
// collector's panel — the smoke posts the collector's hand-off message to the bridge
// itself, so the Discord flow is covered from the bridge onward. The claude.ai pages
// (sessions, chat outputs) open from the popup too; the sessions export runs for real
// against a synthetic API, with two test-side levers set on its page: the 15-minute
// no-word wait shrunk to 0 ms and the download call's answer held until released, so
// the page hears nothing first and the part's late end after, on cue (the file itself
// is on disk at once; what's covered is the stop and the late-end narration). The chat
// page runs for real too: its org probe reads the chat tab's resource timeline, then it
// lists and downloads a synthetic chat's outputs and names two chats that fail (one by name, one by id),
// then runs again and must replace that day's file, not add a renamed copy.
// The Etsy page, prefilled from the tab, pages a synthetic message-list endpoint and
// saves four times over one file: twice from the prefilled box, then from an emptied
// box (the tab's conversation), then with a second id that fails. The YouTube page
// opens from the popup too, inactive so the video tab stays in front (Chrome throttles
// a background tab's timers, and the comment loading is scroll-driven): the page
// injects driveYouTube into the watch tab, which opens the transcript panel, scrolls
// the comments open and the replies out, and the page saves the Markdown with its JSON
// alongside. The Replika page
// probes the matched tab's localStorage, pages a scripted history socket (the harness's
// interception can't cover a WebSocket handshake, so the page's WebSocket is swapped for
// a fake that answers three batches), walks the diary and memories on both Replika hosts,
// must save both pictures through the S3 permission, and must leave a voice clip whose host
// the manifest has no permission for as not captured — a served-but-forbidden fetch is
// exactly what's tested. Each scenario runs on
// its own: a throw fails it and the next one starts.
// Every page is synthetic and served from this file; no request leaves the machine:
// each target's requests are intercepted, DNS resolves nothing and no proxy is used.
//
//   npm run smoke            (LEKET_CHROME=/path/to/chrome to pick the browser;
//                             LEKET_SMOKE_KEEP=1 keeps the profile and downloads;
//                             LEKET_EXTENSION=/path/to/folder loads that folder instead
//                             of this checkout, such as an unzipped release)
//
// The browser: a Chromium build that still honors --load-extension (branded Google
// Chrome dropped it). Without LEKET_CHROME it takes the newest Playwright Chromium in
// ~/.cache/ms-playwright (Linux only); none found exits 2 and says so, never a skipped
// pass. CI runs it on every pull request (.github/workflows/ci.yml), against the
// unzipped release zip (tools/release.js), so a file the release leaves out fails here.
import { spawn, execFileSync } from "node:child_process";
import http from "node:http";
import zlib from "node:zlib";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { postPage } from "../fixtures/reddit.js";
import { MESSENGER_HANG_URL, messengerCollectorPage } from "../smoke-page.mjs";
import { NO_WORD_MS } from "../../src/lib/download.js";
import { baseName } from "../../src/modules/youtube/extract.js";
import { acsmUrl } from "../../src/modules/playbooks/urls.js";

// the extension folder the browser loads (the harness's own imports stay in this checkout)
const ROOT = process.env.LEKET_EXTENSION ? resolve(process.env.LEKET_EXTENSION) : join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// auto-discovery is Linux-only: Playwright's Linux cache and its two Linux layouts (the
// current chrome-linux64, the older chrome-linux); elsewhere LEKET_CHROME names the browser
function findChrome() {
  if (process.env.LEKET_CHROME) return process.env.LEKET_CHROME;
  // "0" is Playwright's "under node_modules" setting: this repo has none, so the default cache
  const set = process.env.PLAYWRIGHT_BROWSERS_PATH;
  const cache = set && set !== "0" ? set : join(homedir(), ".cache", "ms-playwright");
  const builds = existsSync(cache)
    ? readdirSync(cache).filter((d) => /^chromium-\d+$/.test(d)).sort((a, b) => Number(b.slice(9)) - Number(a.slice(9)))
    : [];
  for (const d of builds) {
    for (const layout of ["chrome-linux64", "chrome-linux"]) {
      const bin = join(cache, d, layout, "chrome");
      if (existsSync(bin)) return bin;
    }
  }
  return null;
}

// ---- the synthetic web: every URL the flows may fetch, and nothing else ----
const REDDIT_POST = "https://www.reddit.com/r/x/comments/abc123/a_post/";
const REDDIT_JSON = "https://www.reddit.com/comments/abc123.json?raw_json=1&limit=500";
const REDDIT_BRANCH_C1 = "https://www.reddit.com/r/x/comments/abc123/a_post/c1.json?raw_json=1&limit=500";
const REDDIT_BRANCH_C9 = "https://www.reddit.com/r/x/comments/abc123/a_post/c9.json?raw_json=1&limit=500";
const redditBody = JSON.stringify(postPage({}, [
  {
    kind: "t1",
    data: {
      id: "c1",
      parent_id: "t3_abc123",
      author: "someone_else",
      body: "a comment",
      score: 3,
      created_utc: 1699000100,
      replies: {
        kind: "Listing",
        data: { children: [{ kind: "more", data: { count: 2, parent_id: "t1_c1", children: ["c2", "c3"] } }] },
      },
    },
  },
  { kind: "more", data: { count: 2, parent_id: "t3_abc123", children: ["c9", "c10"] } },
]));
const redditBranchC1Body = JSON.stringify(postPage({}, [
  {
    kind: "t1",
    data: {
      id: "c1",
      parent_id: "t3_abc123",
      author: "someone_else",
      body: "a comment",
      score: 3,
      created_utc: 1699000100,
      replies: {
        kind: "Listing",
        data: {
          children: [
            { kind: "t1", data: { id: "c2", parent_id: "t1_c1", author: "replier_two", body: "followed reply one", score: 4, created_utc: 1699000200, replies: "" } },
            { kind: "t1", data: { id: "c3", parent_id: "t1_c1", author: "replier_three", body: "followed reply two", score: 5, created_utc: 1699000300, replies: "" } },
          ],
        },
      },
    },
  },
]));
const REDDIT_GALLERY = "https://www.reddit.com/r/x/comments/def456/a_gallery/";
const REDDIT_GALLERY_JSON = "https://www.reddit.com/comments/def456.json?raw_json=1&limit=500";
const SMOKE_PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const SMOKE_IMG_A = "https://i.redd.it/smokea.png";
const SMOKE_IMG_B = "https://preview.redd.it/smokeb.jpg";
const SMOKE_IMG_C = "https://images.example.org/smokec.png";
// served, but the save must never ask for them: a non-https one and a loopback one
const SMOKE_IMG_D = "http://images.example.org/smoked.png";
const SMOKE_IMG_E = "https://127.0.0.1/smokee.png";
// named over http on reddit's own host: the save upgrades it and fetches the https URL
const SMOKE_IMG_F = "http://i.redd.it/smokef.png";
const SMOKE_IMG_F_HTTPS = "https://i.redd.it/smokef.png";
const redditGalleryBody = JSON.stringify(postPage({
  id: "def456",
  permalink: "/r/x/comments/def456/a_gallery/",
  is_gallery: true,
  is_self: false,
  selftext: "",
  gallery_data: { items: [{ media_id: "a" }, { media_id: "b" }, { media_id: "c" }, { media_id: "d" }, { media_id: "e" }, { media_id: "f" }] },
  media_metadata: {
    a: { status: "valid", m: "image/png", s: { u: SMOKE_IMG_A } },
    b: { status: "valid", m: "image/jpg", s: { u: SMOKE_IMG_B } },
    c: { status: "valid", m: "image/png", s: { u: SMOKE_IMG_C } },
    d: { status: "valid", m: "image/png", s: { u: SMOKE_IMG_D } },
    e: { status: "valid", m: "image/png", s: { u: SMOKE_IMG_E } },
    f: { status: "valid", m: "image/png", s: { u: SMOKE_IMG_F } },
  },
}, []));
// a post whose one image never arrives: the save is cut off while it waits for it
const REDDIT_CUT = "https://www.reddit.com/r/x/comments/ghi789/a_cut_off_save/";
const REDDIT_CUT_JSON = "https://www.reddit.com/comments/ghi789.json?raw_json=1&limit=500";
const SMOKE_IMG_HANG = "https://i.redd.it/smokehang.png";
const redditCutBody = JSON.stringify(postPage({
  id: "ghi789",
  permalink: "/r/x/comments/ghi789/a_cut_off_save/",
  is_self: false,
  selftext: "",
  post_hint: "image",
  url_overridden_by_dest: SMOKE_IMG_HANG,
}, []));
const DISCORD_DM = "https://discord.com/channels/@me/111";
const ATTACHMENT = "https://cdn.discordapp.com/attachments/1/2/note.txt";
const ATTACHMENT_BODY = "hello";
const discordExport = {
  channel: "smoke", guild_name: null,
  participants: [{ id: "1", username: "alice_u", global_name: "Alice", nick: null, webhook: false, avatar: "a1b2" }],
  messages: [{ id: "10", datetime: "2021-01-01T10:00:00.000Z", author: "Alice", author_username: "alice_u", author_id: "1", nick: null,
    text: "a message with a file <:hi:81>", reply_to: null, embeds: [],
    attachments: [{ filename: "note.txt", url: ATTACHMENT, size: ATTACHMENT_BODY.length }],
    stickers: [{ id: "71", name: "Hi", format_type: 1 }] }],
};
// the sticker's picture: Discord gives no size for it, which must not stream the save
const STICKER = "https://media.discordapp.net/stickers/71.png";
// the custom emoji's, the same
const EMOJI = "https://cdn.discordapp.com/emojis/81.webp?size=96&animated=true";
// and the author's profile picture's
const AVATAR = "https://cdn.discordapp.com/avatars/1/a1b2.webp?size=80";
const html = (title) => `<!doctype html><html><head><title>${title}</title></head><body><p>${title}</p></body></html>`;
// claude.ai: a /code page and a chat page for the popup to match, the session listing
// (one new session, one the pasted known map marks unchanged) and the new one's events
const CLAUDE_CODE = "https://claude.ai/code";
const CLAUDE_CHAT = "https://claude.ai/chat/00000000-0000-4000-8000-000000000000";
const SESSIONS_API = "https://claude.ai/v1/code/sessions";
const NEW_SESSION = "cse_smokenew";
const KNOWN_SESSION = "cse_smokeknown";
const EARLIER_SESSION = "cse_smokeearlier"; // in the pasted resume line only: never listed
const listing = (data) => JSON.stringify({ data, next_cursor: null });
// sessions writes (TASK-71): claude.ai refuses a session write whose Origin isn't its
// own (401 "Credential is invalid."), and reads pass from anywhere. One session to
// rename, one to delete; the doomed one is listed (paused) only while the writes
// scenario runs, so the export scenario's listing stays its two sessions
const RENAME_SESSION = "cse_smokerename";
const DOOMED_SESSION = "cse_smokedoomed";
const writes = { title: "an old title", gone: false, listDoomed: false, failList: false, origins: [] };
// TASK-76's Delete list: a pair sharing a prefix, listed only from the point the scenario
// turns it on, so the checks before it keep their counts. The second title carries
// markup, which the list must show as text
const PAIR = [["cse_smokepairone", "a pair · one"], ["cse_smokepairtwo", "a pair · <b>two</b>"]];
const pair = { listed: false, gone: new Set() };
// TASK-96's Archive section: one finished cloud-test run (the preset's title form; the
// middle dot is built from its codepoint so no literal non-ASCII rides in this file),
// listed only from the point the scenario turns it on; its archive flips it into the
// archived listing, status "archived"
const DOT = String.fromCharCode(183);
const ARCHIVE_SESSION = "cse_smokearchive";
const ARCHIVE_TITLE = `leket ${DOT} cloud test`;
const arch = { listed: false, done: false };
const sessionUrl = (id) => `${SESSIONS_API}/${id.replace(/^cse_/, "session_")}`;
const originOf = (request) => Object.entries(request.headers || {}).find(([k]) => k.toLowerCase() === "origin")?.[1] ?? null;
const jsonOut = (status, body) => ({ type: "application/json", status, body: JSON.stringify(body) });
// a write from anywhere but claude.ai is refused as the live server refused it; one from
// the tab is applied by `apply`. Every write's Origin is kept for the scenario's checks
const write = (request, apply) => {
  const origin = originOf(request);
  writes.origins.push(`${request.method} ${origin}`);
  if (origin !== "https://claude.ai") return jsonOut(401, { type: "error", error: { type: "authentication_error", message: "Credential is invalid." } });
  apply();
  return jsonOut(200, {});
};
// claude chat: the chat page's own script calls an org-scoped API, so the org probe finds
// the org in the tab's resource timeline; one chat lists an upload and an output (only
// the output is fetched), the other two's listings answer 404 (one listed with a name,
// one with a null name, so the failure list shows both forms)
const ORG = "00000000-0000-4000-8000-0000000000aa";
const ORG_API = `https://claude.ai/api/organizations/${ORG}/`;
const CHAT_OK = "00000000-0000-4000-8000-000000000001";
const CHAT_GONE = "00000000-0000-4000-8000-000000000002";
const CHAT_NAMELESS = "00000000-0000-4000-8000-000000000003";
const wiggle = (chat) => `${ORG_API}conversations/${chat}/wiggle/`;
const REPORT_PATH = "/mnt/user-data/outputs/report.md";
const REPORT = "# a report\n\nan output's text\n";
const chatPage = `<!doctype html><html><head><title>a claude chat</title></head><body><p>a claude chat</p>`
  + `<script>fetch(${JSON.stringify(`/api/organizations/${ORG}/ping`)})</script></body></html>`;
// etsy: a conversation page for the popup to match and prefill from, and its
// message-list pages
const ETSY_ID = "424242";
const ETSY_CONVO = `https://www.etsy.com/messages/${ETSY_ID}`;
const ETSY_INBOX = "https://www.etsy.com/messages";
const ETSY_GONE = "999999";
const etsyPage = (offset, id = ETSY_ID) => `https://www.etsy.com/api/v3/ajax/member/conversations/detail/${id}/message-list?offset=${offset}&fetch_older=true&load_shop_convos=false`;
// TASK-75's inbox checklist: the /messages/?page=N listing pages, each an HTML document
// whose embedded initial_data carries the page's conversations (ids numeric and unquoted,
// as the real pages embed them). Page 1 holds 20 rows, page 2 seventeen more, page 3
// repeats page 2 (nothing new, so the walk stops). Two rows are servable conversations
// the scenario picks: 424242 (the message-list stub above) and 434344 (its own below).
// Every name and title is invented.
const ETSY_PICK2 = "434344";
const etsyInboxRow = (id, name, title, isUnread = false) => ({
  // timestamp as the real listing embeds it (probed 12-03): Etsy's preformatted display
  // string, never an epoch
  conversation_id: id, title, display_name: name, timestamp: "Nov 2, 2024", is_unread: isUnread,
  conversation_url: `https://www.etsy.com/messages/${id}`,
});
const etsyInboxPage1 = [
  etsyInboxRow(424242, "Betsy Fakeperson", "a smoke widget order", true),
  // one title carries literal markup: the row label must show it as text, never as elements
  ...Array.from({ length: 19 }, (_, i) => etsyInboxRow(500000 + i, `Smoke Person ${i}`,
    i === 0 ? "smoke thread <b>bold</b>" : `smoke thread ${i}`)),
];
const etsyInboxPage2 = [
  etsyInboxRow(434344, "Dee Fakeperson", "a smoke custom order"),
  ...Array.from({ length: 16 }, (_, i) => etsyInboxRow(600000 + i, `Smoke Stranger ${i}`, `smoke reply ${i}`, i % 3 === 0)),
];
const etsyInboxDoc = (rows) => `<!doctype html><html><head><title>etsy inbox smoke</title></head><body>
<p>etsy inbox smoke</p><script>window.initial_data = ${JSON.stringify({ hasConversationsData: true, conversations: rows })};</script>
</body></html>`;
// flipped by the partial-list flow at the end of the etsy-inbox scenario: page 2's fetch
// then fails mid-walk, so the walk throws the transport error that carries its rows
let inboxPage2Fails = false;
const MESSENGER_COLLECTOR_URL = "https://www.messenger.com/e2ee/t/456";
// youtube: a watch page for the popup to match, with the panel DOM the driver reads.
// The description's transcript button appends a panel of transcript-segment-view-model
// segments — an a11y duration beside every stamp, a chapter heading between two of
// them — and ytd-comments holds a header count, three threads and a top-level
// continuation that loads two more threads once it scrolls into view. One thread's
// "2 replies" (bidi-wrapped like count on its top comment) adds one reply plus a nested
// continuation button that adds the second. Every name is invented. The same page at
// YOUTUBE_WATCH_OLD serves the older A/B instead: ytd-transcript-segment-renderer
// segments, and replies with no lc= link whose continuation re-renders the first reply
// beside the second, so the reply dedup falls back to author+text. At YOUTUBE_WATCH_MOVES
// the page has no transcript section, and the scenario moves the tab to another video
// while the driver waits for one. At YOUTUBE_WATCH_SUPERSEDED the transcript section is
// held back until a second save supersedes the first, then restored so run 2 finishes.
const YOUTUBE_WATCH = "https://www.youtube.com/watch?v=SmokeVid001";
const YOUTUBE_WATCH_OLD = "https://www.youtube.com/watch?v=SmokeVid002";
const YOUTUBE_WATCH_MOVES = "https://www.youtube.com/watch?v=SmokeVid003";
const YOUTUBE_WATCH_SUPERSEDED = "https://www.youtube.com/watch?v=SmokeVid005";
const youtubePage = `<!doctype html><html lang="en"><head><title>Smoke test video - YouTube</title>
<meta name="leket-poll-ms" content="40"></head><body>
<ytd-watch-metadata><h1>Smoke test video</h1><ytd-channel-name><a href="/@example">Example Channel</a></ytd-channel-name></ytd-watch-metadata>
<div id="description-inline-expander"><button id="expand">...more</button>
<ytd-video-description-transcript-section-renderer><button>Show transcript</button></ytd-video-description-transcript-section-renderer></div>
<ytd-comments>
<ytd-comments-header-renderer><span id="count">7 Comments</span></ytd-comments-header-renderer>
<ytd-comment-thread-renderer><ytd-comment-view-model>
<a id="author-text" href="/@ada">@Ada Example</a>
<span id="content-text">the top comment, with its replies folded in</span>
<span id="published-time-text"><a href="/watch?v=SmokeVid001&amp;lc=ugxT1">2 days ago</a></span>
<span id="vote-count-middle">&#x202B;1.2K&#x202C;</span>
</ytd-comment-view-model>
<ytd-comment-replies-renderer><div id="more-replies"><button>2 replies</button></div></ytd-comment-replies-renderer>
</ytd-comment-thread-renderer>
<ytd-comment-thread-renderer><ytd-comment-view-model>
<a id="author-text" href="/@bo">@Bo Example</a>
<span id="content-text">a comment without replies
on two lines</span>
<span id="published-time-text"><a href="/watch?v=SmokeVid001&amp;lc=ugxT2">1 day ago</a></span>
<span id="vote-count-middle">7</span>
</ytd-comment-view-model></ytd-comment-thread-renderer>
<ytd-comment-thread-renderer><ytd-comment-view-model>
<a id="author-text" href="/@cyd">@Cyd Example</a>
<span id="content-text">another comment<br>without replies</span>
<span id="published-time-text"><a href="/watch?v=SmokeVid001&amp;lc=ugxT3">3 days ago</a></span>
<span id="vote-count-middle"></span>
</ytd-comment-view-model></ytd-comment-thread-renderer>
<ytd-continuation-item-renderer></ytd-continuation-item-renderer>
</ytd-comments>
<script>
(() => {
  const vid = new URLSearchParams(location.search).get("v");
  const OLD = vid === "SmokeVid002";
  const el = (name, attrs, text) => {
    const e = document.createElement(name);
    if (attrs) for (const k in attrs) e.setAttribute(k, attrs[k]);
    if (text != null) e.textContent = text;
    return e;
  };
  const commentView = (lc, handle, name, text, time, likes) => {
    const vm = el("ytd-comment-view-model");
    const t = el("span", { id: "published-time-text" });
    // the older A/B's replies: no link, so no lc= id to dedup on
    if (OLD && lc.includes(".")) t.textContent = time;
    else t.appendChild(el("a", { href: "/watch?v=SmokeVid001&lc=" + lc }, time));
    vm.appendChild(el("a", { id: "author-text", href: "/" + handle }, name));
    vm.appendChild(el("span", { id: "content-text" }, text));
    vm.appendChild(t);
    vm.appendChild(el("span", { id: "vote-count-middle" }, likes));
    return vm;
  };
  const thread = (lc, handle, name, text, time, likes) => {
    const tr = el("ytd-comment-thread-renderer");
    tr.appendChild(commentView(lc, handle, name, text, time, likes));
    return tr;
  };

  // the transcript: the button appends the panel, chapter heading and all
  document.querySelector("ytd-video-description-transcript-section-renderer button").addEventListener("click", () => {
    const panel = el("div", { id: "leket-smoke-transcript-panel" });
    const seg = (t, text) => {
      if (OLD) {
        const s = el("ytd-transcript-segment-renderer");
        s.appendChild(el("div", { "class": "segment-timestamp" }, t));
        s.appendChild(el("yt-formatted-string", { "class": "segment-text" }, text));
        return s;
      }
      const s = el("transcript-segment-view-model");
      s.appendChild(el("div", { "class": "ytwTranscriptSegmentViewModelTimestamp" }, t));
      s.appendChild(el("div", { "class": "ytwTranscriptSegmentViewModelTimestampA11yLabel" }, "0 seconds"));
      s.appendChild(el("span", { "class": "ytAttributedStringHost" }, text));
      return s;
    };
    panel.appendChild(seg("0:00", "first synthetic transcript line"));
    panel.appendChild(el("div", { "class": "chapter-heading" }, "Chapter: Introduction"));
    panel.appendChild(seg("0:04", "second line after the chapter heading"));
    panel.appendChild(seg("0:09", "third line"));
    document.body.appendChild(panel);
  });

  // comments: the top-level continuation loads two more threads once on screen
  const cont = document.querySelector("ytd-comments > ytd-continuation-item-renderer");
  new IntersectionObserver((entries, io) => {
    if (!entries.some((e) => e.isIntersecting)) return;
    io.disconnect();
    // lands in 20ms, inside one poll step of the page's leket-poll-ms hint (40ms) and
    // far inside the driver's stallSteps margin — real YouTube's batch is slower, and
    // the driver waits for it the same way
    setTimeout(() => {
      cont.before(thread("ugxT4", "@dee", "@Dee Example", "fourth comment, loaded by the continuation", "5 hours ago", "0"));
      cont.before(thread("ugxT5", "@eve", "@Eve Example", "fifth comment, loaded by the continuation", "4 hours ago", "2"));
      cont.remove();
    }, 20);
  }).observe(cont);

  // replies: "2 replies" adds one reply and a nested continuation for the second
  document.querySelector("ytd-comment-replies-renderer #more-replies button").addEventListener("click", () => {
    const box = document.querySelector("ytd-comment-replies-renderer");
    box.appendChild(commentView("ugxT1.1", "@bo", "@Bo Example", "the first reply", "1 day ago", "3"));
    const nested = el("ytd-continuation-item-renderer");
    const b = el("button", null, "Show more replies");
    b.addEventListener("click", () => {
      if (OLD) box.appendChild(commentView("ugxT1.1", "@bo", "@Bo Example", "the first reply", "1 day ago", "3"));
      box.appendChild(commentView("ugxT1.2", "@cyd", "@Cyd Example", "the second reply", "22 hours ago", "0"));
      nested.remove();
    });
    nested.appendChild(b);
    box.appendChild(nested);
  });
  // YOUTUBE_WATCH_MOVES: a video with no transcript section, so the driver waits for one.
  // YOUTUBE_WATCH_SUPERSEDED: detaches the section while run 1 waits so run 2 can take over
  // mid-wait, then exposes __restoreTranscript() so run 2 completes with a full transcript.
  if (vid === "SmokeVid003" || vid === "SmokeVid005") {
    const sec = document.querySelector("ytd-video-description-transcript-section-renderer");
    const parent = sec.parentNode;
    sec.remove();
    if (vid === "SmokeVid005") window.__restoreTranscript = () => { parent.appendChild(sec); return true; };
  }
})();
</script>
</body></html>`;
// replika: the signed-in page (its inline script plants the localStorage keys the probe
// reads), the diary and memories endpoints on both hosts, the sign call — and the signed
// picture itself, from the bucket the manifest allows; a voice clip on a host it doesn't allow
const REPLIKA_HOME = "https://my.replika.com/";
const REPLIKA_MEM_14 = "https://my.replika.ai/api/mobile/1.4/memory";
const SMOKE_REPLIKA_IMG = "https://s3-us-west-1.amazonaws.com/replika-content-images/smoke-signed.png?sig=smoke-sig";
const SMOKE_REPLIKA_STRAY = "https://s3-us-west-1.amazonaws.com/someone-elses-bucket/stray.png?sig=smoke-sig";
const SMOKE_REPLIKA_MOVED = "https://s3-us-west-1.amazonaws.com/replika-content-images/moved.png?sig=smoke-sig";
const SMOKE_REPLIKA_MOVED_TO = "https://s3-us-west-1.amazonaws.com/replika-content-images/moved-to.png?sig=smoke-sig";
const SMOKE_REPLIKA_STRAY_RAW = "https://images.example.org/stray-raw.png";
const SMOKE_REPLIKA_MOVED_RAW = "https://images.example.org/moved-raw.png";
const SMOKE_REPLIKA_BIG = "https://s3-us-west-1.amazonaws.com/replika-content-images/big.png?sig=smoke-sig";
const SMOKE_REPLIKA_BIG_RAW = "https://images.example.org/big-raw.png";
const SMOKE_REPLIKA_SIGNS = new Map([[SMOKE_REPLIKA_STRAY_RAW, SMOKE_REPLIKA_STRAY], [SMOKE_REPLIKA_MOVED_RAW, SMOKE_REPLIKA_MOVED],
  [SMOKE_REPLIKA_BIG_RAW, SMOKE_REPLIKA_BIG]]);
const REPLIKA_MEM_15 = "https://my.replika.com/api/mobile/1.5/memory/v3/";
const replikaPage = `<!doctype html><html><head><title>my replika</title></head><body><p>my replika</p>`
  + `<script>localStorage.setItem("auth", JSON.stringify({ userId: "smoke-user", deviceId: "smoke-device", authToken: "smoke-token" }));`
  + `localStorage.setItem("ws", JSON.stringify({ chatId: "smoke-chat" }));`
  + `localStorage.setItem("profile", JSON.stringify({ userProfile: { first_name: "Ada" }, bot: { name: "Echo" } }));</script></body></html>`;
// the Messenger collector stall act's page and its parked CDN source come from
// test/smoke-page.mjs (the page-builder canary imports that module; its import is
// side-effect-free, this suite's is not)
const MESSENGER_STALL_URL = "https://www.messenger.com/e2ee/t/789";
// a 160x160 solid PNG for the stall row's img element to finish loading (the collector's
// read guard wants naturalWidth >= 150; its own fetch of the same URL is what parks)
const smokePhotoPng = (() => {
  const W = 160, H = 160, stride = W * 3 + 1;
  const raw = Buffer.alloc(stride * H);
  for (let y = 0; y < H; y++) {
    const o = y * stride;
    for (let x = 0; x < W; x++) { raw[o + 1 + x * 3] = 0x33; raw[o + 2 + x * 3] = 0x66; raw[o + 3 + x * 3] = 0x99; }
  }
  const chunk = (type, data) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4, "ascii");
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(Buffer.concat([head.subarray(4), data])), 0);
    return Buffer.concat([head, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0);
  ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type: truecolour RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0)),
  ]);
})();

// playbooks: a synthetic Play Books library, its cards, menu and Export dialog built to
// the shape a probed signed-in library showed: div.card holding an empty
// div#title-<id>, a.title, div.author and button.overflow; the menu an overlay of
// [role=menuitem]s; the dialog an overlay whose actions are button[mat-flat-button]
// [color=primary]. Every title and id is made up. Traps: a menu item or dialog action
// Leket must never press asks for a SMOKE_PB_TRAP URL, so the request log shows it.
const PB_HOME = "https://play.google.com/books";
const PB_PURCHASES = "https://play.google.com/books?source=purchases";
const PB_UPLOADS = "https://play.google.com/books?source=uploads";
const PB_FAMILY = "https://play.google.com/books?source=family-shared";
const SMOKE_PB_TRAP = "https://play.google.com/smoke/pressed-what-it-must-not";
// an upload's Export link: the content host, one per upload
const SMOKE_PB_UPLOAD_BASE = "https://books.googleusercontent.com/books/content?req=smoke-";
// a DRM-free purchase's Export link on books.google.com
const SMOKE_PB_PLAIN_BASE = "https://books.google.com/books/download/plain-";
// a purchase whose direct ACSM URLs 404 yet whose Export dialog serves an ADEPT ACSM
const SMOKE_PB_EXPORT_ACSM_BASE = "https://books.google.com/books/download/export-";
// a real download that started and never finishes: its bytes trickle from a local
// server (headers arrive, the body crawls), so a chrome.downloads entry sits
// in_progress and the playbooks deadline scenario's cancel has something real to
// cancel — a parked Fetch request never becomes a download at all. The download's
// URL masquerades as a books.google.com one because the watcher's claim gate
// (fromBookHost) only claims book-host downloads, and a real stalled export is a
// book-host download; the interceptor rewrites the request to the local socket
const stallServer = http.createServer((req, res) => {
  console.log(`smoke: stall server got ${req.url} from ${req.socket.remoteAddress}`);
  res.writeHead(200, {
    "content-type": "application/epub+zip",
    "content-disposition": `attachment; filename="Smoke Deadline Stall.epub"`,
    "content-length": String(64 * 1024 * 1024),
  });
  let timer;
  const write = () => {
    if (res.writableEnded || res.destroyed) return;
    res.write("PK");
    timer = setTimeout(write, 100);
  };
  timer = setTimeout(write, 20);
  req.on("close", () => clearTimeout(timer));
});
await new Promise((resolve) => stallServer.listen(0, "127.0.0.1", resolve));
const PB_STALL_ORIGIN = `http://127.0.0.1:${stallServer.address().port}`;
const PB_STALL_LOCAL = `${PB_STALL_ORIGIN}/smoke-stall.epub?id=spX`;
// the anchor target and downloads.search key: what the page and the watcher see
const PB_STALL_URL = "https://books.google.com/books/download/stall-spX.epub?id=spX";
const pbCard = (id, title) => `<div class="card ebook"><div id="title-${id}"></div><a class="card-link" href="/books/reader?id=${id}"></a>`
  + `<div class="below-cover"><div class="bottompanel"><div class="metadata"><a class="title">${title}</a><div class="author">Smoke Author</div>`
  + `<button class="overflow" aria-label="More options" aria-describedby="title-${id}"><span>more_vert</span></button></div></div></div></div>`;
// menus: id -> [label, what pressing it does]; dialogs: id -> [label, what pressing it does]
// (the charset is declared: the route sends none, and the Hebrew labels would otherwise
// be read as windows-1252, as the real UTF-8 page never is)
const pbLibrary = (title, cards, { menus = {}, dialogs = {}, more = [], pollMs = 40 } = {}) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title>
${pollMs != null ? `<meta name="leket-poll-ms" content="${pollMs}">` : ""}</head><body>
<div class="grid">${cards.map(([id, t]) => pbCard(id, t)).join("")}</div>
<div class="filter-row-buttons"></div>
<div class="page-controls">${more.length ? '<button class="pagination-toggle-button pagination-button" mat-stroked-button>Show all</button>' : ""}</div>
<div class="cdk-overlay-container"></div>
<script>
const menus = ${JSON.stringify(menus)};
const dialogs = ${JSON.stringify(dialogs)};
const moreHtml = ${JSON.stringify(more.map(([id, t]) => pbCard(id, t)).join("")).replace(/</g, "\\u003c")};
const overlay = document.querySelector(".cdk-overlay-container");
// keepalive: a trap pressed just before Leket moves the tab on still reaches the log
const trap = () => fetch(${JSON.stringify(SMOKE_PB_TRAP)}, { keepalive: true }).catch(() => {});
const close = () => overlay.replaceChildren();
// the real overlay listens for Escape on the body, so this one does too
document.body.addEventListener("keydown", (e) => { if (e.key === "Escape") close(); });
const act = (what) => {
  close();
  if (what === "trap") trap();
  else if (what === "dialog") openDialog(current);
  else if (what === "download") { const a = document.createElement("a"); a.href = ${JSON.stringify(SMOKE_PB_UPLOAD_BASE)} + current; document.body.appendChild(a); a.click(); a.remove(); }
  else if (what === "download-stall") { const a = document.createElement("a"); a.href = ${JSON.stringify(PB_STALL_URL)}; document.body.appendChild(a); a.click(); a.remove(); }
  else if (what === "download-books") { const a = document.createElement("a"); a.href = ${JSON.stringify(SMOKE_PB_PLAIN_BASE)} + current + ".epub?id=" + current; document.body.appendChild(a); a.click(); a.remove(); }
  else if (what === "download-acsm") { const a = document.createElement("a"); a.href = ${JSON.stringify(SMOKE_PB_EXPORT_ACSM_BASE)} + current + "-epub.acsm?id=" + current; document.body.appendChild(a); a.click(); a.remove(); }
  else if (what === "navigate") { location.href = "https://books.googleusercontent.com/smoke-nav-page?secret=1"; }
  else if (what === "navigate-grace") { location.href = "https://books.googleusercontent.com/smoke-grace-page"; }
  else if (what === "download-mismatch") {
    const bad = document.createElement("a"); bad.href = ${JSON.stringify(SMOKE_PB_PLAIN_BASE)} + "wrong.epub?id=wrongBook"; document.body.appendChild(bad); bad.click(); bad.remove();
    setTimeout(() => { const ok = document.createElement("a"); ok.href = ${JSON.stringify(SMOKE_PB_PLAIN_BASE)} + current + ".epub?id=" + current; document.body.appendChild(ok); ok.click(); ok.remove(); }, 250);
  }
};
let current = null;
const openDialog = (id) => {
  const pane = document.createElement("div");
  pane.className = "cdk-overlay-pane";
  pane.innerHTML = "<h2>Export this book</h2>";
  // a "plain" action is a non-primary button placed before Cancel: the first plain
  // button in the dialog, so a driver that leaves by pressing one presses it
  for (const [label, what, style] of dialogs[id] || []) {
    if (style !== "plain") continue;
    const b = document.createElement("button");
    b.setAttribute("mat-button", ""); b.textContent = label; b.onclick = () => act(what);
    pane.appendChild(b);
  }
  const cancel = document.createElement("button");
  cancel.setAttribute("mat-button", ""); cancel.textContent = "Cancel"; cancel.onclick = close;
  pane.appendChild(cancel);
  for (const [label, what, style] of dialogs[id] || []) {
    if (style === "plain") continue;
    const b = document.createElement("button");
    b.setAttribute("mat-flat-button", ""); b.setAttribute("color", "primary"); b.textContent = label;
    b.onclick = () => act(what);
    pane.appendChild(b);
  }
  overlay.appendChild(pane);
};
document.addEventListener("click", (e) => {
  const trigger = e.target.closest("button.overflow");
  if (trigger) {
    current = trigger.getAttribute("aria-describedby").slice("title-".length);
    const menu = document.createElement("div");
    menu.setAttribute("role", "menu");
    for (const [label, what] of menus[current] || []) {
      const item = document.createElement("button");
      item.setAttribute("role", "menuitem"); item.setAttribute("mat-menu-item", ""); item.textContent = label;
      item.onclick = () => act(what);
      menu.appendChild(item);
    }
    close();
    overlay.appendChild(menu);
    return;
  }
  if (e.target.closest("button.pagination-toggle-button")) {
    e.target.closest("button.pagination-toggle-button").remove();
    setTimeout(() => { document.querySelector(".grid").insertAdjacentHTML("beforeend", moreHtml); }, 100);
  }
});
</script></body></html>`;
// the purchases page shows its first hundred (all saved by an earlier run, seeded by the
// scenario) and five more behind "show all": one saves as an EPUB ACSM, one's EPUB
// answers with a page and its PDF saves, one has neither ACSM nor Export, one's ACSM URL
// 404s (DRM-free) and falls back to its Export dialog to save a plain EPUB, and one's
// direct ACSM URLs 404 yet its Export dialog serves an ADEPT ACSM; spP's ACSM endpoint
// answers with the DRM-free EPUB itself (TASK-102) while its card has no Export item,
// so only the direct save can land it
const PB_FIRST_100 = Array.from({ length: 100 }, (_, i) => [`spd${String(i).padStart(3, "0")}`, `Smoke Done ${i}`]);
const PB_MORE = [
  ["spA", "Smoke Purchase A"],
  ["spB", "Smoke Purchase B"],
  ["spC", "Smoke Purchase C"],
  ["spF", "Smoke Purchase Nav"],
  ["spG", "Smoke Purchase Grace"],
  ["spM", "Smoke Purchase Mismatch"],
  ["spD", "Smoke Purchase Plain"],
  ["spE", "Smoke Purchase Export ACSM"],
  ["spP", "Smoke Purchase ACSM Plain"],
];
const pbPurchases = pbLibrary("Smoke library purchases", PB_FIRST_100, {
  more: PB_MORE,
  menus: {
    spC: [["Read", "trap"]],
    spF: [["Read", "trap"], ["Export", "dialog"]],
    spG: [["Read", "trap"], ["Export", "dialog"]],
    spM: [["Read", "trap"], ["Export", "dialog"]],
    spD: [["Read", "trap"], ["Export", "dialog"]],
    spE: [["Read", "trap"], ["Export", "dialog"]],
    spP: [["Read", "trap"], ["Add to shelves", "trap"]],
  },
  dialogs: {
    spF: [["Export as EPUB", "navigate"], ["Export as PDF", "trap"]],
    spG: [["Export as EPUB", "navigate-grace"], ["Export as PDF", "trap"]],
    spM: [["Export as EPUB", "download-mismatch"], ["Export as PDF", "trap"]],
    spD: [["Export as EPUB", "download-books"], ["Export as PDF", "trap"]],
    spE: [["Export as EPUB", "download-acsm"], ["Export as PDF", "trap"]],
  },
});
// uncapped purchases fixture (no leket-poll-ms) for real wall-clock ACSM pacing + Stop probes
let pbUncapped = false;
const pbPurchasesUncapped = pbLibrary("Smoke library purchases uncapped", [["spA", "Smoke Purchase A"], ["spB", "Smoke Purchase B"]], { pollMs: null });
// deadline fixture: two DRM-free purchases (their ACSMs 404, so both fall back to
// Export); the first's Export download never answers, so the page's per-book deadline
// has to fire, cancel and erase it, and let the second (id-verified) export
let pbDeadline = false;
const pbPurchasesDeadline = pbLibrary("Smoke library purchases", [["spX", "Smoke Deadline Stall"], ["spY", "Smoke Deadline Next"]], {
  menus: {
    spX: [["Read", "trap"], ["Export", "dialog"]],
    spY: [["Read", "trap"], ["Export", "dialog"]],
  },
  dialogs: {
    spX: [["Export as EPUB", "download-stall"], ["Export as PDF", "trap"]],
    spY: [["Export as EPUB", "download-books"], ["Export as PDF", "trap"]],
  },
});
// uploads: su1 exports (Delete sits in its menu too); su2's menu is in a language Leket
// doesn't know, its last item a trap; su3's "Export" opens a dialog with no PDF or EPUB
// action — a primary trap, and a plain trap before its Cancel; su4 is a Hebrew menu and
// dialog that exports an EPUB
const pbUploads = pbLibrary("Smoke library uploads", [["su1", "Smoke Upload One"], ["su2", "Smoke Upload Two"], ["su3", "Smoke Upload Three"], ["su4", "Smoke Upload Four"]], {
  menus: {
    su1: [["Read", "trap"], ["Delete upload", "trap"], ["Add to shelves", "trap"], ["Export", "dialog"]],
    su2: [["Lire", "trap"], ["Supprimer", "trap"], ["Exporter", "trap"]],
    su3: [["Read", "trap"], ["Export", "dialog"]],
    su4: [["קריאה", "trap"], ["מחיקה", "trap"], ["ייצוא", "dialog"]],
  },
  dialogs: {
    su1: [["Export as PDF", "download"]],
    su3: [["Delete forever", "trap", "plain"], ["Delete", "trap"]],
    su4: [["ייצוא כקובץ EPUB", "download"]],
  },
});
// family includes spA (already in purchases) to exercise same-run deduplication & kind preservation
const pbFamily = pbLibrary("Smoke library family", [["spA", "Smoke Purchase A"], ["sf1", "Smoke Family One"]]);
const ACSM_EXPIRES = "2099-01-01T00:00:00.000Z";
const ACSM_BODY = `<?xml version="1.0"?><fulfillmentToken xmlns="http://ns.adobe.com/adept"><expiration>${ACSM_EXPIRES}</expiration>smoke</fulfillmentToken>`;
const pbAcsm = (id, format, title) => acsmUrl(id, format, title, "0");

const WEB = new Map([
  [REDDIT_POST, { type: "text/html", body: html("a reddit post") }],
  [REDDIT_JSON, { type: "application/json", body: redditBody }],
  [REDDIT_BRANCH_C1, { type: "application/json", body: redditBranchC1Body }],
  [REDDIT_BRANCH_C9, { type: "text/plain", body: "rate limited", status: 429 }],
  [REDDIT_GALLERY, { type: "text/html", body: html("a reddit gallery") }],
  [REDDIT_GALLERY_JSON, { type: "application/json", body: redditGalleryBody }],
  [REDDIT_CUT, { type: "text/html", body: html("a reddit image post") }],
  [REDDIT_CUT_JSON, { type: "application/json", body: redditCutBody }],
  [SMOKE_IMG_HANG, { type: "image/png", body: SMOKE_PNG }],
  [SMOKE_IMG_A, { type: "image/png", body: SMOKE_PNG }],
  [SMOKE_IMG_B, { type: "text/html", body: html("removed") }],
  [SMOKE_IMG_C, { type: "image/png", body: SMOKE_PNG }],
  [SMOKE_IMG_D, { type: "image/png", body: SMOKE_PNG }],
  [SMOKE_IMG_E, { type: "image/png", body: SMOKE_PNG }],
  [SMOKE_IMG_F_HTTPS, { type: "image/png", body: SMOKE_PNG }],
  [DISCORD_DM, { type: "text/html", body: html("a discord dm") }],
  [ATTACHMENT, { type: "text/plain", body: ATTACHMENT_BODY }],
  [STICKER, { type: "image/png", body: "sticker" }],
  [EMOJI, { type: "image/webp", body: "emoji" }],
  [AVATAR, { type: "image/webp", body: "avatar" }],
  [CLAUDE_CODE, { type: "text/html", body: html("a claude code page") }],
  [CLAUDE_CHAT, { type: "text/html", body: chatPage }],
  [`${ORG_API}ping`, { type: "application/json", body: "{}" }],
  [`${wiggle(CHAT_OK)}list-files?prefix=`, { type: "application/json", body: JSON.stringify({ files_metadata: [
    { path: "/mnt/user-data/uploads/input.txt", size: 5, created_at: "2021-01-04T00:00:00Z", content_type: "text/plain" },
    { path: REPORT_PATH, size: Buffer.byteLength(REPORT), created_at: "2021-01-04T00:01:00Z", content_type: "text/markdown" },
  ] }) }],
  [`${wiggle(CHAT_OK)}download-file?path=${encodeURIComponent(REPORT_PATH)}`, { type: "text/markdown", body: REPORT }],
  [`${wiggle(CHAT_GONE)}list-files?prefix=`, { type: "application/json", body: "{}", status: 404 }],
  [`${wiggle(CHAT_NAMELESS)}list-files?prefix=`, { type: "application/json", body: "{}", status: 404 }],
  [`${SESSIONS_API}?statuses=active&limit=50`, { type: "application/json", body: listing([
    { id: NEW_SESSION, title: "a new session", last_event_at: "2021-01-03T00:00:00Z" },
    { id: KNOWN_SESSION, title: "an archived session", last_event_at: "2021-01-01T00:00:00Z" },
  ]) }],
  [`${SESSIONS_API}?statuses=paused&limit=50`, () => (writes.failList ? jsonOut(500, { error: "relist boom" }) : { type: "application/json",
    body: listing(writes.listDoomed ? [
      // the session to rename is listed too while the writes run, for the Rename list
      { id: RENAME_SESSION, title: writes.title, last_event_at: "2021-01-04T00:00:00Z" },
      ...(writes.gone ? [] : [{ id: DOOMED_SESSION, title: "a doomed session", last_event_at: "2021-01-05T00:00:00Z" }]),
      ...(pair.listed ? PAIR.filter(([id]) => !pair.gone.has(id)).map(([id, title], i) => ({ id, title, last_event_at: `2021-01-0${6 + i}T00:00:00Z` })) : []),
      ...(arch.listed && !arch.done ? [{ id: ARCHIVE_SESSION, title: ARCHIVE_TITLE, last_event_at: "2021-01-08T00:00:00Z", status: "active", status_bucket: "completed", worker_status: "idle" }] : []),
    ] : []) })],
  ...PAIR.map(([id, title]) => [sessionUrl(id), (request) => (request.method === "DELETE"
    ? write(request, () => { pair.gone.add(id); })
    : jsonOut(pair.gone.has(id) ? 404 : 200, pair.gone.has(id) ? {} : { response_shape: { title } }))]),
  [sessionUrl(RENAME_SESSION), (request) => (request.method === "PUT"
    ? write(request, () => { writes.title = JSON.parse(request.postData).title; })
    : jsonOut(200, { response_shape: { title: writes.title } }))],
  [sessionUrl(DOOMED_SESSION), (request) => (request.method === "DELETE"
    ? write(request, () => { writes.gone = true; })
    : jsonOut(writes.gone ? 404 : 200, writes.gone ? {} : { response_shape: { title: "a doomed session" } }))],
  [`${sessionUrl(ARCHIVE_SESSION)}/archive`, (request) => (request.method === "POST"
    ? write(request, () => { arch.done = true; })
    : jsonOut(405, {}))],
  [`${SESSIONS_API}?statuses=archived&limit=50`, () => ({ type: "application/json",
    body: listing(arch.done ? [{ id: ARCHIVE_SESSION, title: ARCHIVE_TITLE, last_event_at: "2021-01-08T00:00:00Z", status: "archived", status_bucket: "completed" }] : []) })],
  [`${SESSIONS_API}/${NEW_SESSION}/events?limit=500`, { type: "application/json", body: listing([
    { event_type: "user", created_at: "2021-01-03T00:00:00Z", sequence_num: 1, payload: { text: "an event" } },
  ]) }],
  [ETSY_CONVO, { type: "text/html", body: html("an etsy conversation") }],
  [ETSY_INBOX, { type: "text/html", body: html("an etsy inbox") }],
  // the walk: one page of two messages, then an empty page that ends it
  [etsyPage(0), { type: "application/json", body: JSON.stringify({ messages: [
    { conversation_message_id: 1, create_date: 1609495200, message_order: 1, message: "hello from betsy" },
    { conversation_message_id: 2, create_date: 1609495260, message_order: 2, message: "hi Betsy, thanks" },
  ] }) }],
  [etsyPage(2), { type: "application/json", body: JSON.stringify({ messages: [] }) }],
  // a second conversation whose first page fails: the failure list's one line
  [etsyPage(0, ETSY_GONE), { type: "application/json", body: "{}", status: 500 }],
  // TASK-75: the inbox listing pages the picker walks. Page 2 is short (17 < 20), so the
  // walk ends on it; page 3 stays routed as the never-fetched guard the scenario pins
  [`${ETSY_INBOX}/?page=1`, { type: "text/html", body: etsyInboxDoc(etsyInboxPage1) }],
  [`${ETSY_INBOX}/?page=2`, () => (inboxPage2Fails
    ? { type: "text/plain", body: "", status: 503 }
    : { type: "text/html", body: etsyInboxDoc(etsyInboxPage2) })],
  [`${ETSY_INBOX}/?page=3`, { type: "text/html", body: etsyInboxDoc(etsyInboxPage2) }],
  // the picked second conversation's walk: one message, then an empty page that ends it
  [etsyPage(0, ETSY_PICK2), { type: "application/json", body: JSON.stringify({ messages: [
    { conversation_message_id: 11, create_date: 1609495300, message_order: 1, message: "hello again from dee" },
  ] }) }],
  [etsyPage(1, ETSY_PICK2), { type: "application/json", body: JSON.stringify({ messages: [] }) }],
  ["https://www.messenger.com/e2ee/t/123", { type: "text/html", body: html("a messenger thread") }],
  [MESSENGER_COLLECTOR_URL, { type: "text/html", body: messengerCollectorPage(false) }],
  [MESSENGER_STALL_URL, { type: "text/html", body: messengerCollectorPage(true) }],
  // the stall row's img element loads this (its own fetch of the same URL is the parked one)
  [MESSENGER_HANG_URL, { type: "image/png", body: smokePhotoPng }],
  [YOUTUBE_WATCH, { type: "text/html", body: youtubePage }],
  [YOUTUBE_WATCH_OLD, { type: "text/html", body: youtubePage }],
  [YOUTUBE_WATCH_MOVES, { type: "text/html", body: youtubePage }],
  [YOUTUBE_WATCH_SUPERSEDED, { type: "text/html", body: youtubePage }],
  [PB_HOME, { type: "text/html", body: html("Smoke library") }],
  [PB_PURCHASES, () => ({ type: "text/html", body: pbDeadline ? pbPurchasesDeadline : pbUncapped ? pbPurchasesUncapped : pbPurchases })],
  [PB_UPLOADS, { type: "text/html", body: pbUploads }],
  [PB_FAMILY, { type: "text/html", body: pbFamily }],
  [pbAcsm("spA", "epub", "Smoke Purchase A"), { type: "application/vnd.adobe.adept+xml", body: ACSM_BODY }],
  [pbAcsm("spB", "epub", "Smoke Purchase B"), { type: "text/html", body: html("no EPUB for this book") }],
  [pbAcsm("spB", "pdf", "Smoke Purchase B"), { type: "application/vnd.adobe.adept+xml", body: ACSM_BODY.replace("smoke", "smoke-pdf") }],
  [pbAcsm("spC", "epub", "Smoke Purchase C"), { type: "text/html", body: html("no EPUB for this book") }],
  [pbAcsm("spC", "pdf", "Smoke Purchase C"), { type: "text/html", body: html("no PDF for this book") }],
  [pbAcsm("spF", "epub", "Smoke Purchase Nav"), { status: 404, type: "text/html", body: html("not found") }],
  [pbAcsm("spF", "pdf", "Smoke Purchase Nav"), { status: 404, type: "text/html", body: html("not found") }],
  ["https://books.googleusercontent.com/smoke-nav-page?secret=1", { type: "text/html", body: html("not a download") }],
  [pbAcsm("spG", "epub", "Smoke Purchase Grace"), { status: 404, type: "text/html", body: html("not found") }],
  [pbAcsm("spG", "pdf", "Smoke Purchase Grace"), { status: 404, type: "text/html", body: html("not found") }],
  ["https://books.googleusercontent.com/smoke-grace-page", { type: "text/html", body: `<!doctype html><script>setTimeout(() => { location.href = ${JSON.stringify(`${SMOKE_PB_PLAIN_BASE}spG.epub?id=spG`)}; }, 250);</script>` }],
  [`${SMOKE_PB_PLAIN_BASE}spG.epub?id=spG`, { type: "application/epub+zip", disposition: 'attachment; filename="Smoke Purchase Grace.epub"', body: "PK smoke grace epub" }],
  [pbAcsm("spM", "epub", "Smoke Purchase Mismatch"), { status: 404, type: "text/html", body: html("not found") }],
  [pbAcsm("spM", "pdf", "Smoke Purchase Mismatch"), { status: 404, type: "text/html", body: html("not found") }],
  [`${SMOKE_PB_PLAIN_BASE}wrong.epub?id=wrongBook`, { type: "application/epub+zip", disposition: 'attachment; filename="Wrong.epub"', body: "PK wrong book content" }],
  [`${SMOKE_PB_PLAIN_BASE}spM.epub?id=spM`, { type: "application/epub+zip", disposition: 'attachment; filename="Smoke Purchase Mismatch.epub"', body: "PK right spM content" }],
  [pbAcsm("spD", "epub", "Smoke Purchase Plain"), { status: 404, type: "text/html", body: html("not found") }],
  [pbAcsm("spD", "pdf", "Smoke Purchase Plain"), { status: 404, type: "text/html", body: html("not found") }],
  [`${SMOKE_PB_PLAIN_BASE}spD.epub?id=spD`, { type: "application/epub+zip", disposition: 'attachment; filename="Smoke Purchase Plain.epub"', body: "PK smoke plain epub" }],
  [pbAcsm("spP", "epub", "Smoke Purchase ACSM Plain"), { type: "application/epub+zip", body: "PK smoke acsm-plain epub" }],
  [pbAcsm("spP", "pdf", "Smoke Purchase ACSM Plain"), { status: 404, type: "text/html", body: html("not found") }],
  // the deadline fixture's books (plain-spX's request is parked in HANGS, never routed)
  [pbAcsm("spX", "epub", "Smoke Deadline Stall"), { status: 404, type: "text/html", body: html("not found") }],
  [pbAcsm("spX", "pdf", "Smoke Deadline Stall"), { status: 404, type: "text/html", body: html("not found") }],
  [pbAcsm("spY", "epub", "Smoke Deadline Next"), { status: 404, type: "text/html", body: html("not found") }],
  [pbAcsm("spY", "pdf", "Smoke Deadline Next"), { status: 404, type: "text/html", body: html("not found") }],
  [`${SMOKE_PB_PLAIN_BASE}spY.epub?id=spY`, { type: "application/epub+zip", disposition: 'attachment; filename="Smoke Deadline Next.epub"', body: "PK smoke deadline epub" }],
  [pbAcsm("spE", "epub", "Smoke Purchase Export ACSM"), { status: 404, type: "text/html", body: html("not found") }],
  [pbAcsm("spE", "pdf", "Smoke Purchase Export ACSM"), { status: 404, type: "text/html", body: html("not found") }],
  [`${SMOKE_PB_EXPORT_ACSM_BASE}spE-epub.acsm?id=spE`, { type: "application/vnd.adobe.adept+xml", disposition: 'attachment; filename="Smoke Purchase Export ACSM-epub.acsm"', body: ACSM_BODY.replace("smoke", "smoke-export-acsm") }],
  [pbAcsm("sf1", "epub", "Smoke Family One"), { type: "application/vnd.adobe.adept+xml", body: ACSM_BODY }],
  [`${SMOKE_PB_UPLOAD_BASE}su1`, { type: "application/pdf", disposition: 'attachment; filename="Smoke Upload One.pdf"', body: "%PDF-1.4 smoke" }],
  [`${SMOKE_PB_UPLOAD_BASE}su4`, { type: "application/epub+zip", disposition: 'attachment; filename="Smoke Upload Four.epub"', body: "PK smoke epub" }],
  [SMOKE_PB_TRAP, { type: "text/plain", body: "" }],
  [REPLIKA_HOME, { type: "text/html", body: replikaPage }],
  // the diary: the list (newest first), the empty page after the oldest date, then each
  // day; the older day carries one picture, whose sign call is the fake below
  ["https://my.replika.com/api/mobile/1.5/diaries?limit=100",
    { type: "application/json", body: JSON.stringify([
      { date: "2026-02-02", diary_entry_id: "sx2", image_count: 0, read: true, title: "Another day" },
      { date: "2026-02-01", diary_entry_id: "sx1", image_count: 1, read: true, title: null },
    ]) }],
  ["https://my.replika.com/api/mobile/1.5/diaries?limit=100&until=2026-02-01",
    { type: "application/json", body: "[]" }],
  ["https://my.replika.com/api/mobile/1.5/diaries/2026-02-01", { type: "application/json", body: JSON.stringify({ date: "2026-02-01", entries: [
    { id: "se1", diary_id: "sd1", text: "a diary day", timestamp: "2026-02-01T09:00:00Z", read: true, image_count: 1,
      images: [{ url: "https://images.example.org/diary-raw.png", blurred: false, is_romantic: false }] },
  ] }) }],
  ["https://my.replika.com/api/mobile/1.5/diaries/2026-02-02", { type: "application/json", body: JSON.stringify({ date: "2026-02-02", entries: [
    { id: "se2", diary_id: "sd2", text: "another day", timestamp: "2026-02-02T09:00:00Z", read: true, image_count: 0, images: [] },
  ] }) }],
  [REPLIKA_MEM_14, { type: "application/json", body: JSON.stringify({ facts: [
    { text: "likes tea", creation_timestamp: "2026-01-05T00:00:00Z" },
  ] }) }],
  ["https://my.replika.com/api/mobile/1.5/memory/v3/", { type: "application/json", body: JSON.stringify({
    customer_facts: [{ text: "has a sister", creation_timestamp: "2026-01-06T00:00:00Z" }],
    robot_facts: [{ text: "Echo remembers walks", creation_timestamp: "2026-01-07T00:00:00Z" }],
  }) }],
  // the sign call answers by the exact raw link it was given: sm5's signs into another
  // bucket on the permitted S3 host (Leket's own check refuses it, unfetched), sm6's into
  // the bucket at a link that redirects (a picture's fetch may not follow it), sm7's at a
  // picture over the size cap; any other link signs the picture that is served
  ["https://my.replika.ai/api/mobile/1.5/images/signed/actions/get_url", (request) => {
    let raw = "";
    try { raw = String(JSON.parse(request.postData || "{}").image_url || ""); } catch { /* an unreadable body signs the default */ }
    const image_url = SMOKE_REPLIKA_SIGNS.get(raw) || SMOKE_REPLIKA_IMG;
    return { type: "application/json", body: JSON.stringify({ image_url }) };
  }],
  // the picture bucket the manifest allows: both pictures (chat and diary) land in
  // media/; without that host permission the read is refused and they come out not captured
  [SMOKE_REPLIKA_IMG, { type: "image/png", body: SMOKE_PNG }],
  // a redirect to a picture of its own that is served: followed, the moved picture would land
  // and its target would show in the request log
  [SMOKE_REPLIKA_MOVED, { status: 302, location: SMOKE_REPLIKA_MOVED_TO, type: "text/plain", body: "" }],
  [SMOKE_REPLIKA_MOVED_TO, { type: "image/png", body: SMOKE_PNG }],
  // a picture that declares more than the 50 MB cap: refused on its length, body unread
  [SMOKE_REPLIKA_BIG, { type: "image/png", body: SMOKE_PNG, length: 50 * 1048576 + 1 }],
  // served, but from a host the manifest has no permission for: the read is refused and
  // the clip comes out not captured, its link unwritten
  ["https://images.example.org/voice-raw.mp3", { type: "audio/mpeg", body: "not audio" }],
]);

// ---- a small CDP client over Node's own WebSocket ----
// far above any real call: every scenario took under 8.2 s in total (#254's runs);
// single calls were never timed
const SEND_MS = 60_000;
class Cdp {
  constructor(ws) {
    this.ws = ws; this.id = 0; this.pending = new Map(); this.handlers = [];
    ws.addEventListener("message", (e) => {
      const m = JSON.parse(e.data);
      if (m.id && this.pending.has(m.id)) {
        const { ok, fail } = this.pending.get(m.id);
        this.pending.delete(m.id);
        m.error ? fail(new Error(`${m.error.message} (${m.error.code})`)) : ok(m.result);
      } else if (m.method) {
        // a target that goes away mid-call (a popup closing as its save launches) never
        // answers the calls sent into its session: fail them now (TASK-55's stalls)
        if (m.method === "Target.detachedFromTarget") {
          // named before the handlers below forget the session
          const where = this.nameSession(m.params.sessionId);
          for (const [id, p] of this.pending) {
            if (p.sessionId !== m.params.sessionId) continue;
            this.pending.delete(id);
            p.fail(new Error(`${p.what}${where ? ` in ${where}` : ""}: its session detached before answering`));
          }
        }
        for (const h of this.handlers) h(m);
      }
    });
    // a dead browser answers nothing: every waiting call fails instead of hanging
    this.closed = null;
    ws.addEventListener("close", () => {
      this.closed = Object.assign(new Error("the browser's DevTools connection closed (did the browser crash?)"), { fatal: true });
      for (const { fail } of this.pending.values()) fail(this.closed);
      this.pending.clear();
    });
  }
  // a call the browser never answers (seen under heavy load, TASK-55) fails after ms,
  // naming the call, so its scenario fails and says where; not fatal, so the run moves on
  send(method, params = {}, sessionId, ms = SEND_MS) {
    return new Promise((ok, fail) => {
      if (this.closed) return fail(this.closed);
      const id = ++this.id;
      const what = method === "Runtime.evaluate" ? `${method} of ${JSON.stringify(String(params.expression).slice(0, 80))}` : method;
      const timer = setTimeout(() => {
        if (this.pending.delete(id)) fail(new Error(`${what} got no answer in ${ms / 1000}s`));
      }, ms);
      const settle = (f) => (v) => { clearTimeout(timer); f(v); };
      this.pending.set(id, { ok: settle(ok), fail: settle(fail), sessionId, what });
      try {
        this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
      } catch (e) {
        this.pending.delete(id);
        settle(fail)(e);
      }
    });
  }
  on(h) { this.handlers.push(h); }
  // which target a session is on ("page about:blank"), for errors; the harness sets it
  nameSession() { return ""; }
}

const failures = [];
const blocked = [];
// every URL the browser asked for, served or not: proves a request was never made
const requested = [];
const requestedAt = [];
// URLs parked forever: the paused request gets no answer and no fail, so the page's
// fetch stays pending like a real CDN stall (Close-mid-flight smoke, #300 low). Only the
// page's own fetch()/XHR calls park — the img element's load of the same URL is served
// by its route, so the img completes (a not-yet-loaded img is never read by the collector)
const HANGS = new Set();
const hungRequests = [];
const releaseHungRequests = async (cdp) => {
  HANGS.clear();
  for (const h of hungRequests.splice(0)) {
    await cdp.send("Fetch.failRequest", { requestId: h.requestId, errorReason: "BlockedByClient" }, h.sessionId).catch(() => {});
  }
};
const check = (ok, what) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures.push(what);
  return ok;
};
// a wait's catch that turns its timeout into an answer for the check after it — but
// never a dead browser's (fatal) error, which ends the run with its own message
const soft = (answer) => (e) => { if (e && e.fatal) throw e; return answer(e); };
const NO_ANSWER = Symbol("no answer");
// no poll starts past the deadline, but one still out there gets until this long after
// it: one that lands just late (under load) still counts, as it did before the deadline
// was raced. The cutoff is fixed, so a late timer doesn't stretch it
const LATE_GRACE_MS = 500;
const told = (v) => (v instanceof Error ? `error: ${v.message}` : `answer: ${JSON.stringify(v)}`);
async function waitFor(fn, what, ms = 15000) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    // a poll that never settles can't outlast the wait: the cutoff is raced, not only
    // checked between polls. A dead browser won't come back: say so now, not after the
    // wait's whole timeout
    let timer;
    const cutoff = new Promise((r) => { timer = setTimeout(() => r(NO_ANSWER), Math.max(0, end + LATE_GRACE_MS - Date.now())); });
    try {
      const got = await Promise.race([fn(), cutoff]);
      // the poll before the hung one often says what the wait was looking at: keep it
      // the wait may run past its own timeout by up to the grace: the message says so
      if (got === NO_ANSWER) { last = new Error(`its last poll did not answer before the cutoff (${LATE_GRACE_MS / 1000}s grace after the deadline)${last === undefined ? "" : ` (before that, ${told(last)})`}`); break; }
      last = got;
      if (last) return last;
    } catch (e) { if (e && e.fatal) throw e; last = e; } finally { clearTimeout(timer); }
    await sleep(40);
  }
  throw new Error(`timed out after ${ms / 1000}s waiting for ${what} (last ${told(last)})`);
}

async function main() {
  const bin = findChrome();
  if (!bin || !existsSync(bin)) {
    console.error("smoke: no Chromium found. Set LEKET_CHROME to a Chromium binary that honors --load-extension "
      + "(a Playwright Chromium works: npx playwright install chromium), then run npm run smoke again. "
      + "Without LEKET_CHROME the smoke looks only in Playwright's Linux cache (~/.cache/ms-playwright or PLAYWRIGHT_BROWSERS_PATH).");
    return 2;
  }
  // a wrong folder would load no extension and fail every scenario with a timeout instead
  if (!existsSync(join(ROOT, "manifest.json"))) {
    console.error(`smoke: ${ROOT} holds no manifest.json; LEKET_EXTENSION must name the folder that does`);
    return 1;
  }
  console.log(`smoke: loading the extension in ${ROOT}`);
  const work = mkdtempSync(join(tmpdir(), "leket-smoke-"));
  const profile = join(work, "profile");
  const downloads = join(work, "downloads");
  mkdirSync(join(profile, "Default"), { recursive: true });
  mkdirSync(downloads);
  // chrome.downloads keeps the extension's file names only with a profile download
  // folder; CDP's Browser.setDownloadBehavior renames every file to its own choice
  // automatic downloads allowed: the answer the playbooks page asks the user to give when
  // Chrome stops a page's second download (headless has no one to ask); the run's stop
  // when a download never starts is pinned by test/playbooks-run.test.js
  writeFileSync(join(profile, "Default", "Preferences"),
    JSON.stringify({
      download: { default_directory: downloads, prompt_for_download: false },
      profile: { default_content_setting_values: { automatic_downloads: 1 } },
    }));

  const browser = spawn(bin, [
    "--headless=new", "--no-first-run", "--no-default-browser-check", "--disable-sync",
    `--user-data-dir=${profile}`, "--remote-debugging-port=0",
    `--disable-extensions-except=${ROOT}`, `--load-extension=${ROOT}`,
    // no proxy: a proxy would take the hostnames the resolver rule refuses. EXCLUDE
    // 127.0.0.1 because the MAP catches IP literals too (runtime-verified: without it
    // the deadline scenario's stall server is unreachable, ERR_NAME_NOT_RESOLVED)
    "--host-resolver-rules=MAP * ~NOTFOUND,EXCLUDE 127.0.0.1", "--no-proxy-server", "about:blank",
  ], { stdio: ["ignore", "ignore", "pipe"], detached: true });
  // the browser's own process group, killed whole: killing the main process alone leaves
  // its zygotes and renderers running. On every way out — a finish, a throw, Ctrl-C, a
  // closed pipe — since a smoke cut short once left a browser behind
  let stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    try { process.kill(-browser.pid, "SIGKILL"); } catch { /* already gone */ }
    if (process.env.LEKET_SMOKE_KEEP) console.log(`smoke: kept ${work}`);
    else {
      // a dying browser may still write a file: retry, and never let cleanup change the result
      try { rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
      catch (e) { console.error(`smoke: couldn't remove ${work}: ${e.message}`); }
    }
  };
  process.on("exit", stop);
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(sig, () => { stop(); process.exit(1); });
  let stderr = "";
  // what the browser said: its FATAL and ERROR lines first (a crash's stack trace runs
  // long and would push the line naming the cause out of the tail), then the tail
  const said = () => {
    // FATAL first: a runner prints many unrelated early ERROR lines (dbus, gpu)
    const lines = stderr.split("\n");
    const causes = [...lines.filter((l) => l.includes(":FATAL:")), ...lines.filter((l) => l.includes(":ERROR:"))].slice(0, 10);
    return `${causes.length ? `${causes.join("\n")}\n  ...\n` : ""}${stderr.slice(-2000)}`;
  };
  try {
    const wsUrl = await new Promise((ok, fail) => {
      const t = setTimeout(() => fail(new Error(`the browser printed no DevTools address in 20s:\n${said()}`)), 20000);
      browser.on("exit", (code) => fail(new Error(`the browser exited (${code}) before it was ready:\n${said()}`)));
      browser.stderr.on("data", (d) => {
        stderr += d;
        const m = /DevTools listening on (ws:\S+)/.exec(stderr);
        if (m) { clearTimeout(t); ok(m[1]); }
      });
    });
    const ws = new WebSocket(wsUrl);
    await new Promise((ok, fail) => { ws.addEventListener("open", ok); ws.addEventListener("error", fail); });
    const cdp = new Cdp(ws);
    console.log(`smoke: ${(await cdp.send("Browser.getVersion")).product} (${bin})`);
    browser.on("exit", (code, sig) => console.error(`smoke: the browser exited mid-run (${code ?? sig})`));
    // a whole run takes seconds; a call that never answers fails the run, never hangs it
    let watchdog;
    const limit = new Promise((_, fail) => { watchdog = setTimeout(() => fail(new Error("the run took over 5 minutes")), 300_000); });
    try { return await Promise.race([scenarios(cdp, downloads), limit]); } finally { clearTimeout(watchdog); }
  } finally {
    stop();
  }
}

async function scenarios(cdp, downloads) {
  // every target, as it appears: intercept its requests before it runs a line
  const sessions = new Map(); // targetId -> { sessionId, type, url }
  cdp.nameSession = (sessionId) => {
    for (const s of sessions.values()) if (s.sessionId === sessionId) return `${s.type} ${s.url}`;
    return "";
  };
  // interception on a target that fetches: a failure is said, not swallowed (the DNS wall
  // still keeps such a target offline, but "every request is served" would no longer hold).
  // It is a log line, not a FAIL. A dead browser's error is rethrown, which ends the run
  // from target(); in the attach handler below it is dropped, since the next call fails
  // the same way
  const intercept = (sessionId, type, url) => cdp.send("Fetch.enable", { patterns: [{ urlPattern: "*" }] }, sessionId).catch((e) => {
    if (e && e.fatal) throw e;
    if (type === "page" || type === "service_worker") console.log(`smoke: no interception on ${type} ${url}: ${e.message}`);
  });
  cdp.on(async (m) => {
    if (m.method === "Target.attachedToTarget") {
      const { sessionId, targetInfo } = m.params;
      sessions.set(targetInfo.targetId, { sessionId, type: targetInfo.type, url: targetInfo.url });
      await intercept(sessionId, targetInfo.type, targetInfo.url).catch(() => {});
      await cdp.send("Runtime.runIfWaitingForDebugger", {}, sessionId).catch(() => {});
    } else if (m.method === "Target.targetInfoChanged") {
      const s = sessions.get(m.params.targetInfo.targetId);
      if (s) s.url = m.params.targetInfo.url;
    } else if (m.method === "Target.detachedFromTarget") {
      for (const [id, s] of sessions) if (s.sessionId === m.params.sessionId) sessions.delete(id);
    } else if (m.method === "Fetch.requestPaused") {
      const { requestId, request } = m.params;
      requested.push(request.url);
      requestedAt.push({ url: request.url, at: Date.now() });
      if (request.url === PB_STALL_URL || request.url.startsWith(PB_STALL_ORIGIN)) {
        // the stall is real: the book-host request continues with its URL rewritten to
        // the local socket, so the download stays a book-host download to the page and
        // the watcher (fromBookHost claims it) while its bytes trickle from here
        console.log(`smoke: stall request intercepted (${request.resourceType})`);
        const url = request.url === PB_STALL_URL ? PB_STALL_LOCAL : undefined;
        await cdp.send("Fetch.continueRequest", { requestId, ...(url ? { url } : {}) }, m.sessionId)
          .catch((e) => console.log(`smoke: stall continue failed: ${e.message}`));
      }
      // a parked hang: no answer and no fail, so the page's fetch stays pending.
      // fetch()/XHR parks for pages that fetch; Document/Other parks too so a DOWNLOAD
      // request (an anchor with a content-disposition) can hang in_progress for the
      // playbooks deadline scenario — an img element's load of a hung URL still takes
      // its route below
      else if (HANGS.has(request.url) && (m.params.resourceType === "Fetch" || m.params.resourceType === "XHR"
        || m.params.resourceType === "Document" || m.params.resourceType === "Other")) {
        hungRequests.push({ requestId, sessionId: m.sessionId });
      }
      // a route is a fixed response, or a function of the request that returns one;
      // a response with a location is served as that redirect, one with a length declares
      // that length in place of its body's
      else {
      const route = WEB.get(request.url);
      const page = typeof route === "function" ? route(request) : route;
      if (page) {
        await cdp.send("Fetch.fulfillRequest", { requestId, responseCode: page.status || 200,
          responseHeaders: [{ name: "content-type", value: page.type }, { name: "content-length", value: String(page.length ?? Buffer.byteLength(page.body)) },
            ...(page.location ? [{ name: "location", value: page.location }] : []),
            ...(page.disposition ? [{ name: "content-disposition", value: page.disposition }] : [])],
          body: Buffer.from(page.body).toString("base64") }, m.sessionId).catch(() => {});
      } else if (/^(https?|wss?|ftp):/.test(request.url)) {
        blocked.push(request.url);
        await cdp.send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" }, m.sessionId).catch(() => {});
      } else {
        await cdp.send("Fetch.continueRequest", { requestId }, m.sessionId).catch(() => {});
      }
      }
    }
  });
  await cdp.send("Target.setDiscoverTargets", { discover: true });
  await cdp.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true,
    filter: [{ type: "browser", exclude: true }, { type: "tab", exclude: true }, {}] });

  // the target matching pred, with a session of our own on it: auto-attach doesn't reach
  // every target (a popup hangs off its tab), so one it missed is attached here — and
  // one that never shows says which ones did
  const target = (pred, what, ms) => waitFor(async () => {
    const info = (await cdp.send("Target.getTargets")).targetInfos.find(pred);
    if (!info) return false;
    if (!sessions.has(info.targetId)) {
      const { sessionId } = await cdp.send("Target.attachToTarget", { targetId: info.targetId, flatten: true });
      if (!sessions.has(info.targetId)) sessions.set(info.targetId, { sessionId, type: info.type, url: info.url });
      await intercept(sessionId, info.type, info.url);
      await cdp.send("Runtime.runIfWaitingForDebugger", {}, sessionId).catch(() => {});
    }
    return { ...sessions.get(info.targetId), targetId: info.targetId, type: info.type, url: info.url };
  }, what, ms).catch(async (e) => {
    const all = (await cdp.send("Target.getTargets")).targetInfos.map((t) => `${t.type} ${t.url}${t.attached ? "" : " (not attached)"}`);
    throw new Error(`${e.message}\n  targets now:\n    ${all.join("\n    ")}`);
  });
  const evalIn = async (sessionId, expression, ms) => {
    const r = await cdp.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sessionId, ms);
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  // the harness's own hands inside the extension: an extension page it holds open for the
  // whole run. Not the worker — Chrome stops an idle worker and starts a new one, which
  // took a listener with it and once answered an evaluate with no chrome.* at all
  const sw = await target((s) => s.type === "service_worker" && s.url.endsWith("/src/background.js"), "the extension's service worker");
  // protocol + host: Node's URL gives a chrome-extension: url the origin "null"
  const ext = new URL(sw.url);
  const helperUrl = `${ext.protocol}//${ext.host}/src/popup/popup.html?smoke-helper`;
  const { targetId: helperId } = await cdp.send("Target.createTarget", { url: "about:blank" });
  const helper = await target((x) => x.targetId === helperId, "the helper page");
  await cdp.send("Page.navigate", { url: helperUrl }, helper.sessionId);
  await waitFor(() => evalIn(helper.sessionId, `location.href === ${JSON.stringify(helperUrl)} && typeof chrome.action?.openPopup === "function" && typeof chrome.downloads === "object"`), "the helper page's chrome.* APIs");
  const extEval = (expression) => evalIn(helper.sessionId, expression);

  // the harness's own deadlines (TASK-55): an evaluate that never settles, and a poll that
  // never answers, each fail fast and name themselves instead of eating the run's 5 minutes.
  // Each has a guard of its own, so a missing deadline FAILs here rather than hanging
  const guard = (p, ms) => Promise.race([p, sleep(ms).then(() => { throw new Error(`still waiting after ${ms / 1000}s`); })]);
  const stuck = await guard(waitFor(() => new Promise(() => {}), "a poll that never answers", 300), 5000).then(() => "it resolved", (e) => e.message);
  check(stuck === "timed out after 0.3s waiting for a poll that never answers (last error: its last poll did not answer before the cutoff (0.5s grace after the deadline))",
    `harness: a wait whose poll never answers ends at its cutoff (${stuck})`);
  let polls = 0;
  const hidden = await guard(waitFor(() => (polls++ ? new Promise(() => {}) : false), "a poll that hangs after a false one", 300), 5000)
    .then(() => "it resolved", (e) => e.message);
  check(hidden === "timed out after 0.3s waiting for a poll that hangs after a false one (last error: its last poll did not answer before the cutoff (0.5s grace after the deadline) (before that, answer: false))",
    `harness: a hung poll keeps the answer before it (${hidden})`);
  // nominally lands midway through the grace: 250 ms after the 0.3 s deadline and 250 ms
  // before the cutoff (a margin under load, not a guarantee)
  const marginal = await guard(waitFor(() => sleep(550).then(() => "late"), "a poll that lands just late", 300), 5000)
    .then((v) => v, (e) => e.message);
  check(marginal === "late", `harness: a poll that answers just past the deadline still counts (${marginal})`);
  {
    // a throwaway page, so the evaluates left hanging in Chrome go with it
    const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" });
    const t = await target((x) => x.targetId === targetId, "the closing page");
    const hung = await guard(evalIn(t.sessionId, "new Promise(() => {})", 300), 5000).then(() => "it answered", (e) => e.message);
    check(hung === `Runtime.evaluate of "new Promise(() => {})" got no answer in 0.3s`, `harness: an evaluate that never settles fails, naming itself (${hung})`);
    const call = guard(evalIn(t.sessionId, "new Promise(() => {})"), 5000).then(() => "it answered", (e) => e.message);
    await cdp.send("Target.closeTarget", { targetId });
    const gone = await call;
    // this Chromium sends only the detach for a call in flight; one that first answered it
    // with a closed-target CDP error ("Target closed (-32000)"; "No target with given id
    // found (-32000)" is one too) would be right, and is let through. Any other CDP
    // error (bad params, unknown method) is not
    const detached = gone === `Runtime.evaluate of "new Promise(() => {})" in page about:blank: its session detached before answering`;
    // only the detach form names its page, so the check says which form it saw
    const closedError = /No target with given id found \(-32000\)$/.test(gone)
      || (/\(-32000\)$/.test(gone) && /closed|detached|not found/i.test(gone));
    const form = detached ? "detach" : closedError ? "closed-target error" : "neither form";
    check(detached || closedError, `harness: an evaluate in a page that closes fails at once (${form}: ${gone})`);
  }

  const open = async (url) => {
    // blank first, then navigate: the tab's requests are intercepted only once a session
    // is on it, and a page that loaded before that is Chrome's error page
    const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" });
    const s = await target((x) => x.targetId === targetId, `the tab for ${url}`);
    await cdp.send("Page.navigate", { url }, s.sessionId);
    const title = await waitFor(() => evalIn(s.sessionId, `location.href === ${JSON.stringify(url)} && document.readyState === "complete" && document.title`), `${url} to load`);
    const route = WEB.get(url);
    const routed = typeof route === "function" ? route({ url }) : route;
    if (!check(routed.body.includes(`<title>${title}</title>`), `${url} is the synthetic page (title: ${title})`)) throw new Error(`${url} didn't load from the synthetic web`);
    await cdp.send("Target.activateTarget", { targetId });
    return s;
  };
  // the toolbar click: the real popup, on the active tab, and its button for this command
  const clickPopup = async (label) => {
    await extEval("chrome.action.openPopup()");
    const popup = await target((s) => s.type === "page" && s.url.endsWith("/src/popup/popup.html"), "the popup");
    await waitFor(() => evalIn(popup.sessionId,
      `(() => { const b = [...document.querySelectorAll("button")].find((x) => x.textContent === ${JSON.stringify(label)}); if (!b) return false; b.click(); return true; })()`),
    `the popup button "${label}"`);
    return popup;
  };
  const landed = () => readdirSync(downloads).filter((f) => !f.endsWith(".crdownload")).sort();
  // a youtube save's pair: <base>-<UTC date>-<time>Z.json and the .md of the same name
  // (saveBase in the module's extract.js), and nothing else. `base` is a slug and a video
  // id, so it needs no escaping in the pattern.
  const youtubePair = (base, files) => {
    const stamped = files.length === 2 && new RegExp(`^(${base}-\\d{4}-\\d\\d-\\d\\d-\\d{6}Z)\\.json$`).exec(files[0]);
    return Boolean(stamped) && files[1] === `${stamped[1]}.md`;
  };
  // a module page's script ran, its whole import graph with it: its run button has a
  // click listener. The HTML is static, so any element shows up even when page.js fails
  // to load. A readyState "complete" wait once let a click land with no listener yet —
  // unexplained (a module script normally holds up load; the first evaluate may have
  // reached a document mid-navigation), and this poll doesn't depend on the cause
  const wired = async (sessionId, button, what) => {
    const ok = await waitFor(async () => {
      const r = await cdp.send("Runtime.evaluate", { includeCommandLineAPI: true, returnByValue: true,
        expression: `(() => { const b = document.getElementById(${JSON.stringify(button)}); return !!b && (getEventListeners(b).click || []).length > 0; })()` }, sessionId);
      return r.result.value === true;
    }, `${what}: page.js to wire #${button}`).catch(soft(() => false));
    if (!check(ok, `${what}: the page's script and its imports loaded (#${button} has its click listener)`)) throw new Error(`${what}: page.js never ran`);
  };

  // one module's scenario: a throw inside it (a page that never wired, a target that never
  // showed) fails that scenario and the run moves on to the next one; its cleanup, and the
  // closing of every page it opened (tabs, module pages, popups — all but the helper), run
  // either way, and a failed cleanup fails the scenario. A dead browser (fatal) ends the run
  const scenario = async (name, body, cleanup) => {
    // development filter: LEKET_SMOKE_ONLY=substring runs only the matching scenarios
    if (process.env.LEKET_SMOKE_ONLY && !name.includes(process.env.LEKET_SMOKE_ONLY)) return;
    const t0 = Date.now();
    try {
      await body();
    } catch (e) {
      if (e && e.fatal) throw e;
      check(false, `${name}: the scenario stopped: ${(e && e.message) || e}`);
    } finally {
      console.log(`smoke: ${name} took ${((Date.now() - t0) / 1000).toFixed(1)}s`);
      if (cleanup) await cleanup().catch(soft((e) => check(false, `${name}: its cleanup failed: ${e.message}`)));
      const { targetInfos } = await cdp.send("Target.getTargets").catch(soft(() => ({ targetInfos: [] })));
      for (const t of targetInfos) {
        if (t.type === "page" && t.targetId !== helperId) await cdp.send("Target.closeTarget", { targetId: t.targetId }).catch(() => {});
      }
    }
  };

  // ---- reddit: popup -> worker -> offscreen document -> worker downloads, twice ----
  await scenario("reddit", async () => {
    console.log("smoke: reddit save");
    await open(REDDIT_POST);
    for (const round of [1, 2]) {
      const popup = await clickPopup("Save this post as Markdown");
      const line = await waitFor(() => evalIn(popup.sessionId,
        `(() => { const p = document.getElementById("card").lastElementChild; const t = p && !p.hidden ? p.textContent : ""; return t && t !== "Working…" ? { t, warn: p.classList.contains("warn") } : false; })()`),
      "the popup's result line", 30000);
      check(!line.warn, `reddit save ${round}: the popup reports success (it said: ${line.t})`);
      check(line.t.includes("2 more comments weren't fetched"), `reddit save ${round}: the popup notes unfetched comments (it said: ${line.t})`);
      // Chrome's own count of finished reddit saves: three per round (the .md is written twice, first
      // with the note that the save isn't finished, then without). The files on disk can't
      // show a second round happened — the first left the very same bytes
      const done = await waitFor(() => extEval(`chrome.downloads.search({ filenameRegex: "reddit-abc123", state: "complete" }).then((d) => d.length)`)
        .then((n) => n >= 3 * round && n), `round ${round}'s three finished downloads`).catch(soft((e) => e.message));
      check(done === 3 * round, `reddit save ${round}: Chrome finished ${3 * round} reddit downloads so far (${done})`);
      await sleep(200); // a duplicate save would have a moment to land: Chrome's count, read again, still matches
      const settled = await extEval(`chrome.downloads.search({ filenameRegex: "reddit-abc123" }).then((d) => d.length)`);
      check(settled === 3 * round, `reddit save ${round}: no further reddit download started (${settled} in Chrome's list)`);
      // its own files only: no scenario's position in the run depends on another's downloads
      const mine = landed().filter((f) => f.startsWith("reddit-abc123"));
      check(JSON.stringify(mine) === JSON.stringify(["reddit-abc123.json", "reddit-abc123.md"]),
        `reddit save ${round}: exactly reddit-abc123.json + .md on disk, no renamed copy (found: ${mine.join(", ")})`);
      if (existsSync(join(downloads, "reddit-abc123.json"))) {
        const saved = JSON.parse(readFileSync(join(downloads, "reddit-abc123.json"), "utf8"));
        const c1Replies = saved?.[1]?.data?.children?.[0]?.data?.replies?.data?.children || [];
        check(JSON.stringify(c1Replies.map((c) => c.data && c.data.id)) === JSON.stringify(["c2", "c3"]),
          `reddit save ${round}: the json merges followed branch c1 replies c2 and c3`);
        const remaining = saved?.[1]?.data?.children?.[1];
        check(remaining && remaining.kind === "more" && remaining.data
            && remaining.data.parent_id === "t3_abc123"
            && JSON.stringify(remaining.data.children) === JSON.stringify(["c9", "c10"]),
          `reddit save ${round}: the json keeps the failed c9 more node`);
      }
      if (existsSync(join(downloads, "reddit-abc123.md"))) {
        const md = readFileSync(join(downloads, "reddit-abc123.md"), "utf8");
        check(md.startsWith("# ") && !md.includes("not finished"), `reddit save ${round}: the md on disk is the finished one, without the note`);
        check(md.includes("followed reply one") && md.includes("followed reply two"),
          `reddit save ${round}: the md includes the followed branch replies`);
        check(md.includes("2 more comments were not fetched"),
          `reddit save ${round}: the md notes the 2 remaining unfetched comments`);
      }
      await evalIn(popup.sessionId, "window.close()").catch(() => {});
      await waitFor(async () => !(await cdp.send("Target.getTargets")).targetInfos.some((t) => t.url.endsWith("/src/popup/popup.html")), "the popup to close");
    }
  });

  // ---- reddit images: gallery post with one good image, one HTML placeholder, one CORS-blocked host, one http and one loopback image never requested, one http reddit image upgraded to https ----
  await scenario("reddit images", async () => {
    console.log("smoke: reddit images save");
    await open(REDDIT_GALLERY);
    const popup = await clickPopup("Save this post as Markdown");
    const line = await waitFor(() => evalIn(popup.sessionId,
      `(() => { const p = document.getElementById("card").lastElementChild; const t = p && !p.hidden ? p.textContent : ""; return t && t !== "Working…" ? { t, warn: p.classList.contains("warn") } : false; })()`),
    "the popup's result line", 30000);
    check(!line.warn, `reddit images: the popup reports success (it said: ${line.t})`);
    check(line.t.includes("2 of 6 images saved in reddit-def456-images"), `reddit images: the popup reports 2 of 6 images saved (it said: ${line.t})`);
    check(requested.includes(SMOKE_IMG_F_HTTPS) && !requested.includes(SMOKE_IMG_F),
      "reddit images: the http i.redd.it image was fetched over https, never http");
    check(!requested.includes(SMOKE_IMG_D) && !requested.includes(SMOKE_IMG_E),
      `reddit images: the http and loopback images were never requested (asked for: ${requested.filter((u) => u === SMOKE_IMG_D || u === SMOKE_IMG_E).join(", ") || "neither"})`);
    const mine = landed().filter((f) => f.startsWith("reddit-def456"));
    check(JSON.stringify(mine) === JSON.stringify(["reddit-def456-images", "reddit-def456.json", "reddit-def456.md"]),
      `reddit images: folder, json and md on disk (found: ${mine.join(", ")})`);
    const imgDir = join(downloads, "reddit-def456-images");
    const imgs = existsSync(imgDir) ? readdirSync(imgDir).filter((f) => !f.endsWith(".crdownload")).sort() : [];
    check(JSON.stringify(imgs) === JSON.stringify(["01.png", "06.png"]),
      `reddit images: only 01.png and 06.png landed in reddit-def456-images, no 02.* to 05.* (found: ${imgs.join(", ") || "none"})`);
    for (const name of ["01.png", "06.png"]) {
      if (existsSync(join(imgDir, name))) {
        check(readFileSync(join(imgDir, name)).equals(SMOKE_PNG), `reddit images: ${name} has the exact served bytes`);
      } else {
        check(false, `reddit images: ${name} has the exact served bytes (missing)`);
      }
    }
    if (existsSync(join(downloads, "reddit-def456.md"))) {
      const md = readFileSync(join(downloads, "reddit-def456.md"), "utf8");
      check(md.includes("](<reddit-def456-images/01.png>)") && md.includes("](<reddit-def456-images/06.png>)"),
        "reddit images: the .md links 01.png and 06.png relatively");
      check([SMOKE_IMG_B, SMOKE_IMG_C, SMOKE_IMG_D, SMOKE_IMG_E].every((u) => md.includes(u)),
        "reddit images: the .md keeps remote links for the failed images");
    } else {
      check(false, "reddit images: reddit-def456.md exists on disk (missing)");
    }
  });

  // ---- reddit cut off: the worker stopped between the save's files, as Chrome may stop it;
  // the .md left in Downloads must say so, and saving again must take the note away ----
  await scenario("reddit cut off", async () => {
    console.log("smoke: reddit save cut off between its files");
    const mdPath = join(downloads, "reddit-ghi789.md");
    HANGS.add(SMOKE_IMG_HANG);
    await open(REDDIT_CUT);
    const popup = await clickPopup("Save this post as Markdown");
    await waitFor(() => requested.includes(SMOKE_IMG_HANG), "the save to wait for the image", 30000);
    await evalIn(popup.sessionId, "window.close()").catch(() => {});
    const worker = await target((s) => s.type === "service_worker" && s.url.endsWith("/src/background.js"), "the running worker");
    await cdp.send("Target.closeTarget", { targetId: worker.targetId });
    await waitFor(async () => !(await cdp.send("Target.getTargets")).targetInfos.some((t) => t.targetId === worker.targetId), "the worker to stop");
    // what the save had still to do would now run, if anything were left to run it
    await releaseHungRequests(cdp);
    await sleep(500);
    const mine = landed().filter((f) => f.startsWith("reddit-ghi789"));
    check(JSON.stringify(mine) === JSON.stringify(["reddit-ghi789.json", "reddit-ghi789.md"]),
      `reddit cut off: the json and the md are on disk, no image (found: ${mine.join(", ")})`);
    const cut = existsSync(mdPath) ? readFileSync(mdPath, "utf8") : "";
    check(cut.startsWith("> **This save is not finished.**") && cut.includes("\n# A post\n"),
      `reddit cut off: the md opens on the not-finished note, above the post (it starts: ${JSON.stringify(cut.slice(0, 60))})`);

    const again = await clickPopup("Save this post as Markdown");
    const line = await waitFor(() => evalIn(again.sessionId,
      `(() => { const p = document.getElementById("card").lastElementChild; const t = p && !p.hidden ? p.textContent : ""; return t && t !== "Working…" ? { t, warn: p.classList.contains("warn") } : false; })()`),
    "the popup's result line", 30000);
    check(!line.warn && line.t.includes("The post's image is in reddit-ghi789-images"), `reddit cut off: saving again works, on a new worker (it said: ${line.t})`);
    const whole = existsSync(mdPath) ? readFileSync(mdPath, "utf8") : "";
    check(whole.startsWith("# A post\n") && !whole.includes("not finished") && whole.includes("](<reddit-ghi789-images/01.png>)"),
      `reddit cut off: the finished md has no note and links the image (it starts: ${JSON.stringify(whole.slice(0, 60))})`);
  }, () => releaseHungRequests(cdp));

  // ---- discord: popup -> worker injects -> bridge -> export tab; the zip's first try is
  // cancelled, so the part's link must take a click to save it (the export tab's listener) ----
  await scenario("discord", async () => {
    console.log("smoke: discord save");
    // the cancel comes while Chrome is still asking for the file's name: a download can't
    // finish before that, so the cancel can't lose to a fast local blob (an onCreated
    // cancel could). Unarmed, the listener returns without suggesting and Chrome keeps
    // the extension's own name; the cleanup takes it off again
    await extEval(`(() => {
      self.smokeCancelArmed = true;
      self.smokeCancelled = null;
      self.smokeNaming = (d) => {
        if (!self.smokeCancelArmed) return;
        self.smokeCancelArmed = false;
        chrome.downloads.cancel(d.id).then(() => { self.smokeCancelled = d.id; }, (e) => { self.smokeCancelled = "failed: " + e.message; });
      };
      // live for the whole scenario: if a future Chrome treats this silent return as a
      // suggestion, a rename regression shows up here first
      chrome.downloads.onDeterminingFilename.addListener(self.smokeNaming);
      return true; })()`);
    const dm = await open(DISCORD_DM);
    const launcher = await clickPopup("Save this conversation");
    // a launch closes the popup; a refusal keeps it open with a warning that says why
    const launched = await waitFor(async () => {
      if (!(await cdp.send("Target.getTargets")).targetInfos.some((t) => t.targetId === launcher.targetId)) return "closed";
      const warn = await evalIn(launcher.sessionId, `document.querySelector("#card p.warn")?.textContent || ""`).catch(() => "");
      return warn && `warned: ${warn}`;
    }, "the popup to close (launched) or warn", 30000).catch(soft((e) => e.message));
    check(launched === "closed", `discord: the popup launches the save (${launched})`);
    await waitFor(() => evalIn(dm.sessionId, `document.documentElement.dataset.leketBridge === "1"`), "the bridge on the Discord tab");
    // what the collector posts when its Save is pressed (its panel needs Discord's own app)
    await evalIn(dm.sessionId, `window.postMessage({ type: "leket:export", id: 1, file: "discord-smoke-111.json",
      attachments: true, json: ${JSON.stringify(JSON.stringify(discordExport))} }, location.origin), true`);
    const tab = await target((s) => s.type === "page" && s.url.includes("/src/modules/discord/export.html"), "the export tab");
    const link = `document.querySelector("#downloads a")`;
    const first = await waitFor(() => evalIn(tab.sessionId, `${link}?.textContent.includes("didn't finish") && ${link}.textContent`),
      "the cancelled part's link to say it didn't finish", 30000);
    console.log(`     the cancelled first try shows on its link: ${first}`);
    // the cancel's promise may settle a moment after the link says so
    const cancelled = await waitFor(() => extEval("self.smokeCancelled"), "the smoke's cancel to settle", 5000).catch(soft(() => null));
    check(typeof cancelled === "number", `discord: the smoke cancelled the zip's first try (${cancelled})`);
    await evalIn(tab.sessionId, `${link}.click(), true`);
    // saved: the link says so, or the summary closed the tab — it closes only once every
    // part's saved() hook ran, which only the page's click listener can bring about here
    // (a bare a[download] click saves a file but never tells the page). Either way Chrome
    // holds a finished zip that isn't the cancelled try
    const after = await waitFor(async () => {
      if (!sessions.get(tab.targetId)) return { saved: true, how: "the export tab closed itself: every part saved" };
      const t = await evalIn(tab.sessionId, `${link}?.textContent || ""`);
      return t.endsWith("— saved") && { saved: true, how: t };
    }, "the clicked part to save", 30000).catch(soft((e) => ({ saved: false, how: e.message })));
    check(after.saved, `discord: a click on the part's link saves it (${after.how})`);
    // the cancelled try, by id (cancelled before it was named, its filename is empty, so a
    // name search can't find it), stays interrupted; and every zip Chrome knows, in any
    // state, is one other download — the retry — which completed
    // only a numeric id is searched: a soft-failed cancel (null, a "failed: …" string)
    // would make Chrome throw a schema error and end the scenario before the zip checks
    const [gone] = typeof cancelled === "number"
      ? await extEval(`chrome.downloads.search({ id: ${cancelled} }).then((d) => d.map((x) => [x.state, x.filename]))`)
      : [];
    const zipsSeen = await extEval(`chrome.downloads.search({ filenameRegex: "\\\\.zip$" }).then((d) => d.map((x) => [x.id, x.state]))`);
    const seen = zipsSeen.map(([id, state]) => `${id} ${state}`).join(", ") || "none";
    check(gone?.[0] === "interrupted", `discord: the cancelled try stays interrupted (${gone ? `${gone[0]}, filename "${gone[1]}"` : "not in Chrome's list"})`);
    check(zipsSeen.length === 1 && zipsSeen[0][0] !== cancelled && zipsSeen[0][1] === "complete",
      `discord: Chrome holds one other zip, the retry, complete (${seen}; cancelled: ${cancelled})`);
    const zips = landed().filter((f) => f.endsWith(".zip"));
    if (check(zips.length === 1, `discord: one zip on disk (found: ${zips.join(", ") || "none"})`)) {
      const names = JSON.parse(execFileSync("python3", ["-I", "-c",
        "import json,sys,zipfile; print(json.dumps(zipfile.ZipFile(sys.argv[1]).namelist()))", join(downloads, zips[0])], { encoding: "utf8" }));
      check(names.includes("discord-smoke-111.json"), "discord: the zip holds the messages json");
      check(names.some((n) => n.endsWith("note.txt")), `discord: the zip holds the attachment (names: ${names.join(", ")})`);
      // reddened by dropping the sticker's cap from needsParts: the save then streams
      check(names.includes("discord-attachments/sticker_71.png"), `discord: the same zip holds the sticker's picture (names: ${names.join(", ")})`);
      // reddened by leaving the emoji out of attachmentList
      check(names.includes("discord-attachments/emoji_81.webp"), `discord: the same zip holds the custom emoji's picture (names: ${names.join(", ")})`);
      // reddened by leaving the profile pictures out of attachmentList
      check(names.includes("discord-attachments/avatar_1_a1b2.webp"), `discord: the same zip holds the author's profile picture (names: ${names.join(", ")})`);
      // the name the page gave its link: on disk this browser names files by id
      check(first.startsWith("discord-smoke-111.zip"), `discord: a sticker of unknown size leaves a small save in one zip (${first})`);
    }
  },
  // the cleanup: disarmed and unhooked whatever happened above — a discord block that
  // failed before its first download must not leave the cancel waiting for a later
  // scenario's, nor the naming listener on every later download
  () => extEval(`(() => { self.smokeCancelArmed = false;
    if (self.smokeNaming) chrome.downloads.onDeterminingFilename.removeListener(self.smokeNaming);
    return true; })()`));

  // ---- discord-save-stop: the export page's Stop button ends a long pack cleanly.
  // A streamed save (records whose claimed sizes stream) hangs forever on one
  // attachment fetch; Stop must end the build, keep whatever parts already downloaded,
  // list the attachments the stop kept out as unsaved in the manifest, and hold the
  // save for a retry (the export tab stays open; the Discord tab keeps holding it).
  // Reddened by unwiring the signal: the build then never stops and the end line
  // never lands. ----
  await scenario("discord-save-stop", async () => {
    console.log("smoke: discord save stop");
    const HANG_URL = "https://cdn.discordapp.com/attachments/9/9/hang.bin";
    const SERVED = (i) => `https://cdn.discordapp.com/attachments/3/4/f${i}.bin`;
    HANGS.add(HANG_URL);
    for (let i = 1; i < 8; i++) {
      WEB.set(SERVED(i), { type: "application/octet-stream", body: `part${i}` });
    }
    // eight attachments claiming 300 MB each: the projection streams, the bodies are tiny
    const stopExport = { channel: "smoke", guild_name: null,
      messages: Array.from({ length: 8 }, (_, i) => ({
        id: String(20 + i), datetime: "2021-01-02T10:00:00.000Z", author: "Alice", author_id: "1", nick: null,
        text: `message ${i}`, reply_to: null, embeds: [],
        attachments: [{ filename: i === 0 ? "hang.bin" : `f${i}.bin`, url: i === 0 ? HANG_URL : SERVED(i),
          size: 300 * 1024 * 1024 }] })) };
    const dm = await open(DISCORD_DM);
    const launcher = await clickPopup("Save this conversation");
    const launched = await waitFor(async () => {
      if (!(await cdp.send("Target.getTargets")).targetInfos.some((t) => t.targetId === launcher.targetId)) return "closed";
      const warn = await evalIn(launcher.sessionId, `document.querySelector("#card p.warn")?.textContent || ""`).catch(() => "");
      return warn && `warned: ${warn}`;
    }, "the popup to close (launched) or warn", 30000).catch(soft((e) => e.message));
    check(launched === "closed", `discord-save-stop: the popup launches the save (${launched})`);
    await waitFor(() => evalIn(dm.sessionId, `document.documentElement.dataset.leketBridge === "1"`), "the bridge on the Discord tab");
    await evalIn(dm.sessionId, `window.postMessage({ type: "leket:export", id: 1, file: "discord-smoke-stop-42.json",
      attachments: true, json: ${JSON.stringify(JSON.stringify(stopExport))} }, location.origin), true`);
    const tab = await target((s) => s.type === "page" && s.url.includes("/src/modules/discord/export.html"), "the stop scenario's export tab");
    const stopBtn = `[...document.querySelectorAll("button")].find((b) => b.textContent.startsWith("Stop"))`;
    // the premise the rest stands on: streaming really began — at least one attachment
    // fetched and packed, the button present, and the hang holding the rest
    const ready = await waitFor(() => evalIn(tab.sessionId, `(() => {
      const d = document.getElementById("detail").textContent || "";
      const b = ${stopBtn};
      return /Attachment [1-7] of 8/.test(d) && b && b.textContent === "Stop saving" ? "ready" : false;
    })()`), "the streamed save to sit mid-pack with its stop button", 30000);
    if (!check(ready === "ready", `discord-save-stop: the save is streaming before the stop (${ready})`)) {
      throw new Error("the streamed save never sat mid-pack");
    }
    await evalIn(tab.sessionId, `${stopBtn}.click(), true`);
    const stopping = await evalIn(tab.sessionId, `document.getElementById("status").textContent`);
    check(stopping === "Stopping — the part being saved finishes; the rest is listed as unsaved.",
      `discord-save-stop: the press says what a stop does (${stopping})`);
    const end = await waitFor(() => evalIn(tab.sessionId, `(() => {
      const s = document.getElementById("status");
      const b = ${stopBtn};
      // the stop with no failed part lands in the summary's user-stop branch: the status
      // names the stop as the choice it was, the count, and the retry path (and the tab
      // stays open to show it) — review #363 r3's wording split
      const t = s.textContent || "";
      return t.includes("You stopped the save") && t.includes("left out")
        && t.includes("Reload this tab to save again")
        && t + " | button " + (b.hidden ? "hidden" : "visible");
    })()`), "the stopped summary", 60000);
    check(end.includes("button hidden"), `discord-save-stop: the build ended with the stopped summary (${end})`);
    // the lost box words a user stop apart from a failure: it names the stop without the
    // expiry note, and the count reads without "these" ("so 8 attachments were left
    // out") — review #369 r2's lost-box findings
    const box = await evalIn(tab.sessionId, `(() => {
      const ps = [...document.querySelectorAll("#problems p.warn")].map((p) => p.textContent).join(" | ");
      return ps || "no warn paragraphs";
    })()`);
    check(box.includes("You stopped the save, so 8 attachments were left out")
      && !box.includes("expire"),
      `discord-save-stop: the lost box names the stop without the expiry note (${box})`);
    // whatever landed: the readable part always (it downloads before the workers start),
    // possibly an attachment part the stop let finish; the manifest part is always last.
    // the parts download through chrome.downloads asynchronously, so wait for Chrome to
    // finish them before reading the disk (the reddit scenario waits the same way)
    const done = await waitFor(() => evalIn(tab.sessionId,
      `chrome.downloads.search({ filenameRegex: "discord-smoke-stop", state: "complete" }).then((d) => d.length)`)
      .then((n) => (n >= 2 ? n : false)), "the readable and manifest parts to finish downloading", 30000).catch(soft((e) => e.message));
    check(done >= 2, `discord-save-stop: Chrome finished the readable and manifest parts (${done})`);
    const zips = landed().filter((f) => f.startsWith("discord-smoke-stop"));
    // parts by their own number, not disk order: the manifest is the highest part and
    // part 1 is the readable one (review round 2: the old last-element pick leaned on
    // name sorting, and its includes("part") matched every file the scenario makes)
    const parts = zips.filter((f) => /-part\d+\.zip$/.test(f))
      .toSorted((a, b) => Number(a.match(/part(\d+)\.zip$/)[1]) - Number(b.match(/part(\d+)\.zip$/)[1]));
    check(zips.length >= 2 && parts.length === zips.length && parts[0].endsWith("-part1.zip"),
      `discord-save-stop: the readable part and the manifest part landed (parts: ${parts.join(", ") || "none"})`);
    const manifestZip = join(downloads, parts.at(-1));
    const manifest = JSON.parse(execFileSync("python3", ["-I", "-c",
      "import json,sys,zipfile; print(zipfile.ZipFile(sys.argv[1]).read(sys.argv[2]).decode())",
      manifestZip, "discord-attachments.json"], { encoding: "utf8" }));
    const stoppedCount = manifest.filter((r) => r.error === "not saved — the save stopped early").length;
    // all 8, always: no attachment part can seal before the hung fetch (the bodies are
    // nowhere near the part limit), so the stop keeps every one of them out of the save
    // (review #363 r3: the range let a wrong unsaved-list regression through)
    check(stoppedCount === 8,
      `discord-save-stop: the manifest lists every attachment unsaved (${stoppedCount} of 8)`);
    const firstZip = join(downloads, parts[0]);
    const names = JSON.parse(execFileSync("python3", ["-I", "-c",
      "import json,sys,zipfile; print(json.dumps(zipfile.ZipFile(sys.argv[1]).namelist()))", firstZip], { encoding: "utf8" }));
    check(names.includes("discord-smoke-stop-42.json"), `discord-save-stop: the readable part holds the messages json (names: ${names.join(", ")})`);
    // the save is held for a retry: the export tab stays open (it closes only once
    // everything is saved and nothing was kept out)
    check(!!sessions.get(tab.targetId), "discord-save-stop: the export tab stays open (the save is held)");
  }, async () => {
    HANGS.delete("https://cdn.discordapp.com/attachments/9/9/hang.bin");
    for (let i = 1; i < 8; i++) WEB.delete(`https://cdn.discordapp.com/attachments/3/4/f${i}.bin`);
    for (const f of landed().filter((f) => f.startsWith("discord-smoke-stop"))) {
      rmSync(join(downloads, f));
    }
  });

  // ---- claude sessions: popup -> the module's page -> a real export whose one part gets
  // no word from Chrome, stops the run, then lands late and rebuilds the resume line ----
  await scenario("sessions", async () => {
    console.log("smoke: claude sessions export");
    await open(CLAUDE_CODE);
    await clickPopup("Export sessions");
    const sp = (await target((s) => s.type === "page" && /\/src\/modules\/claude-sessions\/page\.html\?tab=\d+#export$/.test(s.url), "the sessions page (with its tab id)")).sessionId;
    await wired(sp, "export-run", "sessions");
    // two test-side levers, set after load (page.js looks both up at call time): the
    // 15-minute no-word wait (NO_WORD_MS) becomes 0 ms, and the download call's answer is
    // held until released — Chrome saves the file at once, but the page hears of it only
    // after release, so it is silent first and its late end narrated after, every run.
    // Both live on this page's own window and chrome object, so no undo is needed: the
    // page closes with the scenario, and that is what keeps them out of later ones
    const levers = await evalIn(sp, `(() => {
      const st = window.setTimeout;
      window.smokeNoWord = true; // the resume below turns it off, so its rerun can finish
      window.setTimeout = (f, ms, ...a) => st(f, ms === ${NO_WORD_MS} && window.smokeNoWord ? 0 : ms, ...a);
      const dl = chrome.downloads.download.bind(chrome.downloads);
      const held = new Promise((r) => { window.smokeRelease = r; });
      const hold = (req) => { const p = dl(req); return held.then(() => p); };
      chrome.downloads.download = hold;
      return chrome.downloads.download === hold; })()`);
    if (!check(levers, "sessions: the smoke holds the page's download call (chrome.downloads.download is writable)")) throw new Error("no hold on the sessions page's download");
    // TASK-86: loading a plain-JSON claude-sessions-known.json file fills #known and
    // summarizes the count; loading a wrong JSON file (like -done.json) warns and refuses
    // Export; Clear resets the box and note back to empty.
    const loadFile = (name, body) => `(() => {
      const dt = new DataTransfer();
      dt.items.add(new File([${JSON.stringify(body)}], ${JSON.stringify(name)}, { type: "application/json" }));
      const inp = document.getElementById("known-file");
      inp.files = dt.files;
      inp.dispatchEvent(new Event("change"));
      return true;
    })()`;
    const knownState = `(() => { const p = document.getElementById("known-note"); return { t: p.textContent, cls: p.className, clearDisabled: document.getElementById("known-clear").disabled, val: document.getElementById("known").value }; })()`;
    await evalIn(sp, loadFile("claude-sessions-known.json", JSON.stringify({ [KNOWN_SESSION]: "2021-01-02T00:00:00Z" })));
    const loadedKnown = await waitFor(() => evalIn(sp, knownState).then((s) => s.cls === "ok" && s), "the known file to load", 10000).catch(soft((e) => ({ t: e.message })));
    check(loadedKnown.t === "Loaded 1 archived session from claude-sessions-known.json — Export will skip unchanged ones." && !loadedKnown.clearDisabled,
      `sessions: loading claude-sessions-known.json populates #known and shows the count (it said: ${loadedKnown.t})`);
    await evalIn(sp, loadFile("claude-sessions-2026-12-01-done.json", JSON.stringify({ parts: 5, sessions: 763, events: 10000, failed: 0 })));
    const badKnown = await waitFor(() => evalIn(sp, knownState).then((s) => s.cls === "warn" && s), "the wrong JSON file to warn", 10000).catch(soft((e) => ({ t: e.message })));
    check(badKnown.t.startsWith("claude-sessions-2026-12-01-done.json:") && /ISO timestamp/.test(badKnown.t),
      `sessions: loading a wrong JSON file warns immediately (it said: ${badKnown.t})`);
    await evalIn(sp, `document.getElementById("export-run").click(), true`);
    const refusedBad = await waitFor(() => evalIn(sp, `(() => { const p = document.getElementById("export-status"); return !p.hidden && p.className === "warn" && p.textContent; })()`),
      "Export to refuse the wrong known file", 10000).catch(soft((e) => e.message));
    check(/ISO timestamp/.test(refusedBad) && landed().filter((f) => f.startsWith("claude-sessions-")).length === 0,
      `sessions: Export refuses the wrong known file and saves nothing (it said: ${refusedBad})`);
    // Oversized file (> 10 MiB): warns via knownFileError without overwriting #known, and
    // Export refuses instead of silently falling through to a full export.
    await evalIn(sp, `(() => {
      document.getElementById("known-clear").click();
      document.getElementById("export-status").textContent = "";
      document.getElementById("export-status").hidden = true;
      const dt = new DataTransfer();
      dt.items.add(new File([new Uint8Array(10 * 1024 * 1024 + 1)], "claude-sessions-part01.jsonl", { type: "text/plain" }));
      const inp = document.getElementById("known-file");
      inp.files = dt.files;
      inp.dispatchEvent(new Event("change"));
      return true;
    })()`);
    const bigKnown = await waitFor(() => evalIn(sp, knownState).then((s) => s.cls === "warn" && s.t.includes("is too large") && s),
      "the oversized file to warn", 10000).catch(soft((e) => ({ t: e.message })));
    check(bigKnown.t.startsWith("claude-sessions-part01.jsonl is too large") && bigKnown.val === "" && !bigKnown.clearDisabled,
      `sessions: loading an oversized file warns without dumping it into #known (it said: ${bigKnown.t})`);
    await evalIn(sp, `document.getElementById("export-run").click(), true`);
    const refusedBig = await waitFor(() => evalIn(sp, `(() => { const p = document.getElementById("export-status"); return !p.hidden && p.className === "warn" && p.textContent; })()`),
      "Export to refuse after an oversized file error", 10000).catch(soft((e) => e.message));
    check(refusedBig.includes("is too large") && landed().filter((f) => f.startsWith("claude-sessions-")).length === 0,
      `sessions: Export refuses when knownFileError is set and saves nothing (it said: ${refusedBig})`);
    await evalIn(sp, `document.getElementById("known-clear").click(); document.getElementById("export-status").textContent = ""; document.getElementById("export-status").hidden = true; true`);
    const clearedKnown = await evalIn(sp, knownState);
    check(clearedKnown.val === "" && clearedKnown.clearDisabled && clearedKnown.cls === "advice" && clearedKnown.t.startsWith("Empty — Export will fetch every session"),
      `sessions: Clear resets #known and its note (it said: ${clearedKnown.t})`);

    // the generator's whole file, script tail included: only paste.js's strip parses it.
    // And a resume line from an earlier run, so the stop's recorded state (its pasted skip
    // and part numbering) shows in both resume lines below, apart from the landed ids
    await evalIn(sp, `document.getElementById("known").value = ${JSON.stringify(
      `window.CLAUDE_EXPORT_KNOWN = ${JSON.stringify({ [KNOWN_SESSION]: "2021-01-02T00:00:00Z" })};\n(() => { console.log("the console script"); })();\n`)};
      document.getElementById("known").dispatchEvent(new Event("input"));
      document.getElementById("resume").value = ${JSON.stringify(`window.CLAUDE_EXPORT_SKIP = ["${EARLIER_SESSION}"]; window.CLAUDE_EXPORT_PART_START = 2;`)};
      document.getElementById("export-run").click(), true`);
    const status = `(() => { const p = document.getElementById("export-status"); return { t: p.hidden ? "" : p.textContent, cls: p.className }; })()`;
    const resume = `document.getElementById("export-resume").textContent`;
    const silent = await waitFor(() => evalIn(sp, status).then((s) => s.t.includes("got no word from Chrome") && s), "the part to go silent and stop the run", 15000)
      .catch(soft((e) => ({ t: e.message })));
    check(/^Part claude-sessions-\S+-part03\.jsonl got no word from Chrome/.test(silent.t), `sessions: the silent part stops the run (it said: ${silent.t})`);
    check(await evalIn(sp, resume) === `window.CLAUDE_EXPORT_SKIP = ["${EARLIER_SESSION}"]; window.CLAUDE_EXPORT_PART_START = 2;`,
      `sessions: the stop's resume line names only what the earlier run saved (${await evalIn(sp, resume)})`);
    await evalIn(sp, "window.smokeRelease(), true");
    const late = await waitFor(() => evalIn(sp, status).then((s) => s.t.endsWith("landed — the resume line below is updated.") && s), "the silent part to land late", 15000)
      .catch(soft((e) => ({ t: e.message, cls: "" })));
    // every field the stop recorded shows here: message (the text's start), name (this
    // branch, not the other-part one), cls, and state + ids (the rebuilt line)
    check(late.t.startsWith(silent.t) && /The silent part \(claude-sessions-\S+-part03\.jsonl\) landed — /.test(late.t),
      `sessions: the late landing appends to the stop message (it said: ${late.t})`);
    check(late.cls === "warn", `sessions: the late line keeps the stop's warn class (${late.cls})`);
    check(await evalIn(sp, resume) === `window.CLAUDE_EXPORT_SKIP = ["${EARLIER_SESSION}","${NEW_SESSION}"]; window.CLAUDE_EXPORT_PART_START = 3;`,
      `sessions: the resume line is rebuilt with the landed part (${await evalIn(sp, resume)})`);
    check(await evalIn(sp, `document.getElementById("export-failures").children.length`) === 0, "sessions: no session failed (the known one was skipped, not fetched)");
    const parts = landed().filter((f) => f.startsWith("claude-sessions-"));
    if (check(parts.length === 1 && /-part03\.jsonl$/.test(parts[0]), `sessions: one part on disk, no done marker (found: ${parts.join(", ") || "none"})`)) {
      const [titles, ...events] = readFileSync(join(downloads, parts[0]), "utf8").trim().split("\n").map((l) => JSON.parse(l));
      check(Object.keys(titles._titles || {}).length === 2, "sessions: the part opens with both sessions' titles");
      check(events.length === 1 && events[0]._session === NEW_SESSION, `sessions: the part holds the new session's one event (${events.length})`);
    }
    // TASK-76: Resume this run shows beside the rebuilt line, puts it in the box and runs
    // again with the stopped run's own incremental box: emptied here after the stop, which
    // would make the rerun fetch the known session if the button didn't put the text back
    const rebuilt = await evalIn(sp, resume);
    const knownText = await evalIn(sp, `document.getElementById("known").value`);
    check(await evalIn(sp, `!document.getElementById("export-resume-run").hidden`), "sessions: Resume this run shows beside the resume line");
    await evalIn(sp, `window.smokeNoWord = false, document.getElementById("known").value = "", document.getElementById("export-resume-run").click(), true`);
    check(await evalIn(sp, `document.getElementById("resume").value`) === rebuilt, "sessions: Resume this run puts the line in the resume box");
    check(await evalIn(sp, `document.getElementById("known").value`) === knownText, "sessions: Resume this run puts the stopped run's incremental box back");
    // the emptied box was an edit, and the note under the button says it was replaced
    const knownNote = await evalIn(sp, `(() => { const p = document.getElementById("export-note"); return p.hidden ? "" : p.textContent; })()`);
    check(knownNote.startsWith("Resume this run put the incremental box back"), `sessions: Resume this run says it replaced the edited incremental box (it said: ${knownNote || "nothing"})`);
    // the rerun is waited out to its end line, so its done marker lands inside this
    // scenario, and what it did is checked. Both listed sessions are skipped (the new one
    // by the resume line, the known one by the restored box: emptied, it would be fetched
    // and fail, its events URL unserved), so the rerun fetches nothing. It still writes
    // its titles-only part (export.js: an all-skipped run does) numbered after the
    // stopped run's part03, then its done marker (the Done count is the chain's: parts 1-4)
    const rerun = await waitFor(() => evalIn(sp, status).then((s) => s.t.startsWith("Done:") && s), "the resumed run to finish", 15000)
      .catch(soft((e) => ({ t: e.message })));
    check(/^Done: 2 sessions, 0 events, 4 part files, /.test(rerun.t), `sessions: the resumed run skips what the stopped run saved (it said: ${rerun.t})`);
    check(await evalIn(sp, `document.getElementById("export-failures").children.length`) === 0, "sessions: the resumed run fetched nothing that failed");
    // the rerun's own files: those that weren't on disk at the stop (a count of all
    // sessions files would pass on any two extra files, the stopped run's included)
    const rerunFiles = () => landed().filter((n) => n.startsWith("claude-sessions-") && !parts.includes(n));
    const after = await waitFor(() => { const f = rerunFiles(); return f.length === 2 && f; }, "the resumed run's part and done marker to land", 15000)
      .catch(soft(rerunFiles));
    const part04 = after.find((n) => /-part04\.jsonl$/.test(n));
    check(after.length === 2 && part04 && after.some((n) => /-done\.json$/.test(n)),
      `sessions: the resumed run numbers its part after the stopped run's and writes its done marker (found: ${after.join(", ")})`);
    if (part04) check(readFileSync(join(downloads, part04), "utf8").trim().split("\n").length === 1, "sessions: the resumed run's part holds only the titles line");
  });

  // ---- claude sessions writes (TASK-71): popup -> the module's page, whose rename and
  // delete must go out from the claude.ai tab — the stub refuses a write from any other
  // Origin, as claude.ai does. Then the same page opened bare refuses before sending ----
  await scenario("sessions-writes", async () => {
    console.log("smoke: claude sessions rename + delete");
    writes.listDoomed = true;
    await open(CLAUDE_CODE);
    await clickPopup("Rename sessions");
    // the predicate takes a bare page too, so a missing tab id fails the check below by
    // name instead of a target wait
    const page = await target((s) => s.type === "page" && /\/src\/modules\/claude-sessions\/page\.html(\?tab=\d+)?#rename$/.test(s.url), "the sessions page at #rename");
    check(/\?tab=\d+#rename$/.test(page.url), `sessions-writes: the page opens with the claude.ai tab's id (${page.url})`);
    const sp = page.sessionId;
    await wired(sp, "rename-run", "sessions-writes");
    await wired(sp, "archive-preset", "sessions-writes");
    await wired(sp, "archive-run", "sessions-writes");
    const line = (id) => `(() => { const p = document.getElementById(${JSON.stringify(id)}); const t = p.hidden ? "" : p.textContent;
      return (t.startsWith("Done:") || (p.className === "warn" && t !== "")) && { t, cls: p.className }; })()`;
    await evalIn(sp, `document.getElementById("renames").value = ${JSON.stringify(JSON.stringify([[RENAME_SESSION, "a new title"]]))};
      document.getElementById("rename-run").click(), true`);
    const renamed = await waitFor(() => evalIn(sp, line("rename-status")), "the rename's end line", 15000).catch(soft((e) => ({ t: e.message })));
    check(renamed.t === "Done: 1/1 renamed, every one read back." && writes.title === "a new title",
      `sessions-writes: the rename goes out from the claude.ai tab and reads back (it said: ${renamed.t}; title now: ${writes.title})`);

    await evalIn(sp, `document.getElementById("prefix").value = "a doomed"; document.getElementById("dry-run").click(), true`);
    const dry = await waitFor(() => evalIn(sp, `(() => { const p = document.getElementById("delete-status"); return !p.hidden && /To delete, type|Nothing to delete|warn/.test(p.textContent + " " + p.className) && p.textContent; })()`),
      "the dry run's line", 15000).catch(soft((e) => e.message));
    check(/ 1 titled with this prefix\. .*To delete, type 1 /.test(dry), `sessions-writes: the dry run finds the one doomed session (it said: ${dry})`);
    await evalIn(sp, `document.getElementById("delete-confirm").value = "1"; document.getElementById("delete-run").click(), true`);
    const deleted = await waitFor(() => evalIn(sp, line("delete-status")), "the delete's end line", 15000).catch(soft((e) => ({ t: e.message })));
    check(deleted.t === "Done: 1 deleted (the first read back as gone; the rest on the server's OK)." && writes.gone,
      `sessions-writes: the delete goes out from the claude.ai tab and reads back as gone (it said: ${deleted.t})`);
    check(JSON.stringify(writes.origins) === JSON.stringify(["PUT https://claude.ai", "DELETE https://claude.ai"]),
      `sessions-writes: both writes carried claude.ai's Origin, none any other (${JSON.stringify(writes.origins)})`);

    // TASK-76: the Rename list. Load lists, an edit made, then a search that hides the
    // edited row: Rename edited still sends it (the edits, not the visible rows, are the
    // set), from the claude.ai tab, and the re-list after the run shows the new title
    await evalIn(sp, `document.getElementById("rename-load").click(), true`);
    const noteText = `(() => { const p = document.getElementById("rename-list-note"); return p.hidden ? "" : p.textContent; })()`;
    const listed = await waitFor(() => evalIn(sp, `${noteText} || (document.getElementById("rename-status").className === "warn" && document.getElementById("rename-status").textContent)`),
      "the Rename list to load", 15000).catch(soft((e) => e.message));
    check(/^3 sessions listed, 3 shown; 0 edited\.$/.test(listed), `sessions-writes: Load sessions lists every session (it said: ${listed})`);
    const edited = await evalIn(sp, `(() => { const i = document.querySelector('#rename-rows input[data-id=${JSON.stringify(RENAME_SESSION)}]');
      if (!i) return "no row for the session";
      i.value = "a listed title"; i.dispatchEvent(new Event("input"));
      const s = document.getElementById("rename-search"); s.value = "archived"; s.dispatchEvent(new Event("input"));
      return document.getElementById("rename-list-note").textContent + " | " + document.getElementById("rename-list-run").textContent; })()`);
    check(edited === "3 sessions listed, 1 shown; 1 edited. 1 edited one isn't shown, and will be sent too. | Rename 1 edited session",
      `sessions-writes: the search hides the edited row and the note says it will still be sent (${edited})`);
    // the re-list at the run's end redraws the rows while the run still owns the section:
    // an observer notes, at each redraw, whether every input and button was still asleep
    // (its callback runs before the run's finally wakes them)
    await evalIn(sp, `(() => { window.smokeRedraws = [];
      new MutationObserver(() => { const q = (id) => document.getElementById(id);
        window.smokeRedraws.push([...q("rename-rows").querySelectorAll("input")].every((i) => i.disabled)
          && q("rename-load").disabled && q("rename-run").disabled && q("rename-list-run").disabled); })
        .observe(document.getElementById("rename-rows"), { childList: true });
      document.getElementById("rename-list-run").click(); return true; })()`);
    const listRenamed = await waitFor(() => evalIn(sp, line("rename-status")), "the list rename's end line", 15000).catch(soft((e) => ({ t: e.message })));
    check(listRenamed.t === "Done: 1/1 renamed, every one read back." && writes.title === "a listed title" && writes.origins.at(-1) === "PUT https://claude.ai",
      `sessions-writes: Rename edited sends the hidden row's edit from the claude.ai tab (it said: ${listRenamed.t}; title now: ${writes.title})`);
    const relisted = await waitFor(() => evalIn(sp, `(() => { const n = document.getElementById("rename-list-note").textContent;
      return /; 0 edited\\.$/.test(n) && document.getElementById("rename-list-run").disabled && n; })()`), "the list to re-list after the run", 15000).catch(soft((e) => e.message));
    check(/^3 sessions listed, 1 shown; 0 edited\.$/.test(relisted), `sessions-writes: the re-list after the run drops the edit that took (${relisted})`);
    const redraws = await evalIn(sp, `JSON.stringify(window.smokeRedraws)`);
    check(/^\[true(,true)*\]$/.test(redraws), `sessions-writes: the redraw inside the run wakes no input or button (${redraws})`);
    check(await evalIn(sp, `[...document.querySelectorAll("#rename-rows input")].every((i) => !i.disabled) && !document.getElementById("rename-load").disabled`),
      "sessions-writes: the run's end wakes the inputs and Load sessions");

    // TASK-85: a failed re-list after a rename puts the Rename list to sleep (inputs +
    // Rename edited disabled, and forcing a click still refuses in the handler) until Load
    // sessions succeeds again
    writes.failList = true;
    await evalIn(sp, `(() => {
      const s = document.getElementById("rename-search"); s.value = ""; s.dispatchEvent(new Event("input"));
      const i = document.querySelector('#rename-rows input[data-id=${JSON.stringify(RENAME_SESSION)}]');
      i.value = "a stale title"; i.dispatchEvent(new Event("input"));
      const p = document.getElementById("rename-status"); p.textContent = ""; p.className = "";
      document.getElementById("rename-list-run").click(); return true; })()`);
    const staleEnd = await waitFor(() => evalIn(sp, `(() => { const p = document.getElementById("rename-status");
      return !p.hidden && p.textContent.includes("The list couldn't refresh:") && p.textContent; })()`),
    "the rename refresh failure", 15000).catch(soft((e) => e.message));
    check(staleEnd.includes("Done: 1/1 renamed") && staleEnd.includes("Click Load sessions again."),
      `sessions-writes: a failed refresh appends to the rename end line (it said: ${staleEnd})`);
    const staleUi = await evalIn(sp, `({
      inputsDisabled: [...document.querySelectorAll("#rename-rows input")].every((i) => i.disabled),
      runDisabled: document.getElementById("rename-list-run").disabled,
      loadDisabled: document.getElementById("rename-load").disabled,
      note: document.getElementById("rename-list-note").textContent,
    })`);
    check(staleUi.inputsDisabled && staleUi.runDisabled && !staleUi.loadDisabled && staleUi.note.includes("click Load sessions to edit again"),
      `sessions-writes: stale Rename list sleeps its inputs and button while Load stays awake (${JSON.stringify(staleUi)})`);
    const originsBeforeStaleClick = writes.origins.length;
    await evalIn(sp, `(() => {
      const p = document.getElementById("rename-status"); p.textContent = ""; p.className = "";
      const b = document.getElementById("rename-list-run"); b.disabled = false; b.click(); return true; })()`);
    const staleRefused = await waitFor(() => evalIn(sp, line("rename-status")), "the stale Rename handler refusal", 15000).catch(soft((e) => ({ t: e.message })));
    check(staleRefused.t.startsWith("The list couldn't refresh after the last run") && writes.origins.length === originsBeforeStaleClick,
      `sessions-writes: stale Rename handler refuses even if forced enabled (it said: ${staleRefused.t})`);
    writes.failList = false;
    await evalIn(sp, `document.getElementById("rename-load").click(), true`);
    const woke = await waitFor(() => evalIn(sp, `document.getElementById("rename-status").textContent.startsWith("Listed.") && [...document.querySelectorAll("#rename-rows input")].every((i) => !i.disabled)`),
      "Load sessions to wake the stale Rename list", 15000).catch(soft(() => false));
    check(woke === true, "sessions-writes: Load sessions wakes the stale Rename list");

    // TASK-76: the Delete list. The dry run lists the pair; a search showing one of them
    // leaves the delete set at two, so typing the shown count refuses and sends nothing,
    // and typing the full count deletes both, from the claude.ai tab
    pair.listed = true;
    const clearDelete = `(() => { const p = document.getElementById("delete-status"); p.textContent = ""; p.className = ""; return true; })()`;
    const matchText = `(() => { const p = document.getElementById("delete-list-note"); return p.hidden ? "" : p.textContent; })()`;
    await evalIn(sp, clearDelete);
    await evalIn(sp, `document.getElementById("prefix").value = "a pair"; document.getElementById("dry-run").click(), true`);
    const pairNote = await waitFor(() => evalIn(sp, `(() => { const t = ${matchText}; return t.includes('titled with "a pair"') && t; })()
      || (document.getElementById("delete-status").className === "warn" && document.getElementById("delete-status").textContent)`),
    "the Delete list to load", 15000).catch(soft((e) => e.message));
    check(pairNote === '5 sessions listed; 2 titled with "a pair", and Delete deletes all 2, whether the search shows them or not. 2 shown.',
      `sessions-writes: the dry run lists the pair and says Delete takes both (${pairNote})`);
    const rows = await evalIn(sp, `JSON.stringify([...document.querySelectorAll("#delete-rows li")].map((li) => li.textContent))
      + "|" + document.querySelectorAll("#delete-rows b").length`);
    check(rows === JSON.stringify([`a pair · <b>two</b> (${PAIR[1][0]})`, `a pair · one (${PAIR[0][0]})`]) + "|0",
      `sessions-writes: the list draws both matches, newest first, markup as text (${rows})`);
    const searched = await evalIn(sp, `(() => { const s = document.getElementById("delete-search"); s.value = "one"; s.dispatchEvent(new Event("input"));
      return document.querySelectorAll("#delete-rows li").length + "|" + ${matchText}; })()`);
    check(searched === '1|5 sessions listed; 2 titled with "a pair", and Delete deletes all 2, whether the search shows them or not. 1 shown.',
      `sessions-writes: the search narrows what's shown, not the delete set (${searched})`);
    const sentBefore = writes.origins.length;
    await evalIn(sp, clearDelete);
    await evalIn(sp, `document.getElementById("delete-confirm").value = "1"; document.getElementById("delete-run").click(), true`);
    const shownCount = await waitFor(() => evalIn(sp, line("delete-status")), "the shown count's refusal", 15000).catch(soft((e) => ({ t: e.message })));
    check(shownCount.t.startsWith('The confirm count reads "1" but 2 sessions match now: nothing deleted.') && pair.gone.size === 0 && writes.origins.length === sentBefore,
      `sessions-writes: typing the shown count deletes nothing (it said: ${shownCount.t})`);
    // a Dry run that fails clears the one before it: the prefix put back and the right
    // count typed, Delete still refuses until a dry run succeeds
    await evalIn(sp, clearDelete);
    await evalIn(sp, `document.getElementById("prefix").value = ""; document.getElementById("dry-run").click(), true`);
    await waitFor(() => evalIn(sp, line("delete-status")), "the empty prefix's refusal", 15000).catch(soft((e) => ({ t: e.message })));
    await evalIn(sp, clearDelete);
    await evalIn(sp, `document.getElementById("prefix").value = "a pair"; document.getElementById("delete-confirm").value = "2"; document.getElementById("delete-run").click(), true`);
    const unarmed = await waitFor(() => evalIn(sp, line("delete-status")), "the unarmed delete's refusal", 15000).catch(soft((e) => ({ t: e.message })));
    check(unarmed.t === "Run the dry run first — it prints the count to type." && pair.gone.size === 0 && writes.origins.length === sentBefore
      && await evalIn(sp, `document.querySelectorAll("#delete-rows li").length`) === 0,
    `sessions-writes: a failed dry run leaves no list and nothing a Delete click can use (it said: ${unarmed.t})`);
    await evalIn(sp, clearDelete);
    // TASK-85: leave a query in #delete-search before the new Dry run — setDryRun must clear it
    await evalIn(sp, `document.getElementById("delete-search").value = "one"; document.getElementById("dry-run").click(), true`);
    const rearmed = await waitFor(() => evalIn(sp, `(() => { const t = ${matchText}; return t.includes('titled with "a pair"') && t; })()`), "the pair's second dry run", 15000).catch(soft((e) => e.message));
    check(/ 2 titled with "a pair".*2 shown\.$/.test(rearmed) && await evalIn(sp, `document.getElementById("delete-confirm").value === "" && document.getElementById("delete-search").value === ""`),
      `sessions-writes: a new dry run clears #delete-search and lists both matches with confirm empty (${rearmed})`);
    await evalIn(sp, clearDelete);
    // the search hides one of the pair again, so the delete below runs with a row unshown
    await evalIn(sp, `(() => { const s = document.getElementById("delete-search"); s.value = "one"; s.dispatchEvent(new Event("input"));
      document.getElementById("delete-confirm").value = "2"; document.getElementById("delete-run").click(); return true; })()`);
    const pairDeleted = await waitFor(() => evalIn(sp, line("delete-status")), "the pair's delete", 15000).catch(soft((e) => ({ t: e.message })));
    check(pairDeleted.t === "Done: 2 deleted (the first read back as gone; the rest on the server's OK)." && pair.gone.size === 2
      && JSON.stringify(writes.origins.slice(sentBefore)) === JSON.stringify(["DELETE https://claude.ai", "DELETE https://claude.ai"]),
    `sessions-writes: the full count deletes both, the hidden one included, from the claude.ai tab (it said: ${pairDeleted.t})`);
    const cleared = await evalIn(sp, `document.querySelectorAll("#delete-rows li").length + "|" + ${matchText} + "|" + document.getElementById("delete-search").disabled`);
    check(cleared === "0|Delete took this dry run, so its list is cleared: click Dry run to list what matches now.|true",
      `sessions-writes: the delete clears the dry run's list (${cleared})`);

    // TASK-96: the Archive section. The preset fills the boxes for finished cloud runs —
    // the fixture session carries the "· cloud test" title (status_bucket completed,
    // worker_status idle) — lists it, and the typed count archives it from the claude.ai
    // tab; a re-run then skips it as already archived
    arch.listed = true;
    const clearArchive = `(() => { const p = document.getElementById("archive-status"); p.textContent = ""; p.className = ""; return true; })()`;
    const archiveNoteText = `(() => { const p = document.getElementById("archive-list-note"); return p.hidden ? "" : p.textContent; })()`;
    await evalIn(sp, clearArchive);
    await evalIn(sp, `document.getElementById("archive-preset").click(), true`);
    const presetNote = await waitFor(() => evalIn(sp, `(() => { const t = ${archiveNoteText}; return t.includes("match") && t; })()
      || (document.getElementById("archive-status").className === "warn" && document.getElementById("archive-status").textContent)`),
    "the preset's dry run to list", 15000).catch(soft((e) => e.message));
    const presetExpected = `4 sessions listed; 1 match whose title matches /${DOT} cloud test$|^[A-Za-z0-9._-]{1,40}-[0-9a-f]{10}-\\d{8}T\\d{6}Z$/ and finished runs only (status_bucket completed) and running ones left (worker_status isn't running), and Archive archives it, whether the search shows it or not. 1 shown.`;
    check(presetNote === presetExpected, `sessions-writes: the preset fills the boxes and lists the finished cloud run (${presetNote})`);
    check(await evalIn(sp, `document.getElementById("archive-regex").value.includes("cloud test") && document.getElementById("archive-completed").checked
      && document.getElementById("archive-not-running").checked && document.getElementById("archive-prefix").value === "" && document.getElementById("archive-confirm").value === ""`),
      "sessions-writes: the preset fills the regex box and both checkboxes, leaving prefix and confirm empty");
    // the wrong count refuses and sends nothing; the dry run stays armed
    const sentBeforeArchive = writes.origins.length;
    await evalIn(sp, `document.getElementById("archive-confirm").value = "2"; document.getElementById("archive-run").click(), true`);
    const wrongCount = await waitFor(() => evalIn(sp, line("archive-status")), "the archive count's refusal", 15000).catch(soft((e) => ({ t: e.message })));
    check(wrongCount.t.startsWith('The confirm count reads "2" but 1 session match now') && writes.origins.length === sentBeforeArchive,
      `sessions-writes: the wrong confirm count archives nothing (it said: ${wrongCount.t})`);
    await evalIn(sp, clearArchive);
    await evalIn(sp, `document.getElementById("archive-confirm").value = "1"; document.getElementById("archive-run").click(), true`);
    const archivedLine = await waitFor(() => evalIn(sp, line("archive-status")), "the archive's end line", 15000).catch(soft((e) => ({ t: e.message })));
    check(archivedLine.t === "Done: 1 archived (the first proven in a fresh listing)." && arch.done
      && writes.origins.slice(sentBeforeArchive).includes("POST https://claude.ai"),
      `sessions-writes: the archive POSTs from the claude.ai tab and proves the first in the list (it said: ${archivedLine.t})`);
    // the re-run finds nothing left to send: the session is still listed (status
    // archived) but skipped, which is also how the list shows the archive took
    await evalIn(sp, clearArchive);
    await evalIn(sp, `document.getElementById("archive-preset").click(), true`);
    const skippedNote = await waitFor(() => evalIn(sp, `(() => { const t = ${archiveNoteText}; return t.includes("already archived") && t; })()`), "the re-run's skip note", 15000).catch(soft((e) => e.message));
    check(/^4 sessions listed; 0 match whose title matches/.test(skippedNote) && /: nothing to archive\. 1 already archived: skipped\.$/.test(skippedNote),
      `sessions-writes: the re-run skips the archived run and says so (${skippedNote})`);
    // an empty selector refuses before listing
    await evalIn(sp, clearArchive);
    await evalIn(sp, `document.getElementById("archive-regex").value = ""; document.getElementById("archive-completed").checked = false; document.getElementById("archive-not-running").checked = false;
      document.getElementById("archive-dry-run").click(), true`);
    const emptySelector = await waitFor(() => evalIn(sp, line("archive-status")), "the empty selector's refusal", 15000).catch(soft((e) => ({ t: e.message })));
    check(emptySelector.t.startsWith("Type a prefix or a regex first"),
      `sessions-writes: an empty selector refuses before listing (it said: ${emptySelector.t})`);

    // the bare page (no tab id): rename refuses before sending anything
    const before = writes.origins.length;
    const titleBeforeBare = writes.title;
    await extEval(`chrome.tabs.create({ url: chrome.runtime.getURL("src/modules/claude-sessions/page.html#rename") }), true`);
    const bare = (await target((s) => s.type === "page" && s.url.endsWith("/src/modules/claude-sessions/page.html#rename"), "the bare sessions page")).sessionId;
    await wired(bare, "rename-run", "sessions-writes (bare)");
    await evalIn(bare, `document.getElementById("renames").value = ${JSON.stringify(JSON.stringify([[RENAME_SESSION, "another title"]]))};
      document.getElementById("rename-run").click(), true`);
    const refused = await waitFor(() => evalIn(bare, line("rename-status")), "the bare page's refusal", 15000).catch(soft((e) => ({ t: e.message })));
    check(refused.t.startsWith("Renames, archives and deletes go out from a claude.ai tab") && writes.origins.length === before && writes.title === titleBeforeBare,
      `sessions-writes: the bare page refuses the rename and sends nothing (it said: ${refused.t})`);
    // and its Load sessions refuses too, before listing: no list to edit that can't send
    await evalIn(bare, `(() => { const p = document.getElementById("rename-status"); p.textContent = ""; p.className = "";
      document.getElementById("rename-load").click(); return true; })()`);
    const loadRefused = await waitFor(() => evalIn(bare, line("rename-status")), "the bare page's Load refusal", 15000).catch(soft((e) => ({ t: e.message })));
    check(loadRefused.t.startsWith("Renames, archives and deletes go out from a claude.ai tab")
      && await evalIn(bare, `document.getElementById("rename-list-note").hidden && document.getElementById("rename-rows").children.length === 0`),
    `sessions-writes: the bare page refuses Load sessions and lists nothing (it said: ${loadRefused.t})`);
    // and its Delete dry run refuses before listing: no list of sessions it can't delete
    await evalIn(bare, `document.getElementById("prefix").value = "a"; document.getElementById("dry-run").click(), true`);
    const dryRefused = await waitFor(() => evalIn(bare, line("delete-status")), "the bare page's dry run refusal", 15000).catch(soft((e) => ({ t: e.message })));
    check(dryRefused.t.startsWith("Renames, archives and deletes go out from a claude.ai tab")
      && await evalIn(bare, `document.getElementById("delete-list-note").hidden && document.getElementById("delete-rows").children.length === 0`),
    `sessions-writes: the bare page refuses the dry run and lists nothing (it said: ${dryRefused.t})`);
    // and its Archive dry run refuses before listing too
    await evalIn(bare, `document.getElementById("archive-prefix").value = "x"; document.getElementById("archive-dry-run").click(), true`);
    const bareArchRefused = await waitFor(() => evalIn(bare, line("archive-status")), "the bare page's archive dry-run refusal", 15000).catch(soft((e) => ({ t: e.message })));
    check(bareArchRefused.t.startsWith("Renames, archives and deletes go out from a claude.ai tab")
      && await evalIn(bare, `document.getElementById("archive-list-note").hidden && document.getElementById("archive-rows").children.length === 0`),
    `sessions-writes: the bare page refuses the archive dry run and lists nothing (it said: ${bareArchRefused.t})`);
  }, async () => { writes.listDoomed = false; writes.failList = false; pair.listed = false; arch.listed = false; arch.done = false; });

  // ---- claude chat: popup -> the module's page, which parses a pasted whole file, then
  // runs a real list: org probe on the tab, list, download, two failed chats, the file ----
  await scenario("chat", async () => {
    console.log("smoke: claude chat outputs");
    const chatTab = await open(CLAUDE_CHAT);
    await clickPopup("Save chat outputs");
    const cpTarget = await target((s) => s.type === "page" && /\/src\/modules\/claude-chat\/page\.html\?tab=\d+$/.test(s.url), "the chat outputs page (with its tab id)");
    const cp = cpTarget.sessionId;
    const chatTabId = new URL(cpTarget.url).searchParams.get("tab");
    await wired(cp, "outputs-run", "chat");
    // TASK-76: opened from a claude.ai/chat/<uuid> tab, the box pre-fills with that chat
    // and shows the prefill note; editing/pasting hides the note.
    const prefilled = await waitFor(() => evalIn(cp, `(() => {
      const v = document.getElementById("chats").value;
      const n = document.getElementById("outputs-prefill");
      return v && { v, note: n.hidden ? "" : n.textContent };
    })()`), "the chats box to prefill from the open chat tab", 10000).catch(soft((e) => ({ v: e.message, note: "" })));
    check(prefilled.v === JSON.stringify([["00000000-0000-4000-8000-000000000000", "a claude chat", "open-tab"]])
      && prefilled.note.startsWith("Pre-filled from the open chat tab"),
      `chat: the chats box prefills from the open chat tab (${JSON.stringify(prefilled)})`);
    // an empty list in the generator's whole-file form: past the strip it parses and is
    // refused as empty; without page.js or its imports the click says nothing at all
    await evalIn(cp, `(() => { const box = document.getElementById("chats");
      box.value = ${JSON.stringify(`window.CLAUDE_OUTPUT_CHATS = [];\n(() => { console.log("the console script"); })();\n`)};
      box.dispatchEvent(new Event("input"));
      document.getElementById("outputs-run").click(); return true; })()`);
    check(await evalIn(cp, `document.getElementById("outputs-prefill").hidden`), "chat: editing #chats hides the prefill note");
    const said = await waitFor(() => evalIn(cp, `(() => { const p = document.getElementById("outputs-status"); return !p.hidden && p.textContent; })()`),
      "the chat page's status line", 15000).catch(soft((e) => e.message));
    check(said.startsWith("The chat list is empty."), `chat: the page parses the pasted file and refuses the empty list (it said: ${said})`);

    // the real run: the probe needs the tab's org call in its timeline first
    const seen = await waitFor(() => evalIn(chatTab.sessionId, `performance.getEntriesByType("resource").some((e) => e.name.includes("/api/organizations/"))`),
      "the chat tab's org call in its resource timeline").catch(soft(() => false));
    check(seen === true, "chat: the chat tab's own org call is in its resource timeline");
    // the empty list's line is blanked with the click, so the wait reads this run's end
    await evalIn(cp, `(() => { const p = document.getElementById("outputs-status"); p.textContent = ""; p.className = "";
      document.getElementById("chats").value = ${JSON.stringify(JSON.stringify([[CHAT_OK, "a chat", "smoke"], [CHAT_GONE, "a gone chat", "smoke"], [CHAT_NAMELESS, null, "smoke"]]))};
      document.getElementById("outputs-run").click(); return true; })()`);
    const end = await waitFor(() => evalIn(cp, `(() => { const p = document.getElementById("outputs-status");
      const t = p.hidden ? "" : p.textContent;
      return (t.startsWith("Done:") || p.className === "warn") && { t, cls: p.className,
        fails: [...document.getElementById("outputs-failures").children].map((li) => li.textContent) }; })()`),
    "the chat page's end line", 15000).catch(soft((e) => ({ t: e.message, fails: [] })));
    const name = landed().find((f) => f.startsWith("claude-chat-outputs-"));
    check(end.t === `Done: 3 chats, 1 file saved to ${name}. 2 chats failed — their entries carry an "error".` && end.cls === "warn",
      `chat: the run probes the org, saves one output and names the failed chats (it said: ${end.t} [${end.cls}])`);
    check(JSON.stringify(end.fails) === JSON.stringify([`a gone chat (${CHAT_GONE}): 404 list-files?prefix=`, `${CHAT_NAMELESS}: 404 list-files?prefix=`]),
      `chat: the failure list names the gone chat by its name and id, the nameless one by its id (${JSON.stringify(end.fails)})`);
    const chatFileRe = /^claude-chat-outputs-\d{4}-\d{2}-\d{2}-\d{6}Z\.json$/;
    if (check(chatFileRe.test(name || ""), `chat: the timestamped file is on disk (${name})`)) {
      const saved = JSON.parse(readFileSync(join(downloads, name), "utf8"));
      const [ok, gone, nameless] = saved;
      check(saved.length === 3, `chat: the file holds all three chats (${saved.length})`);
      check(nameless?.chat === CHAT_NAMELESS && nameless.name === null && nameless.error === "404 list-files?prefix=",
        `chat: the nameless chat's entry carries its error and its null name (${JSON.stringify(nameless)})`);
      check(ok?.chat === CHAT_OK && ok.files.length === 1 && ok.files[0].path === REPORT_PATH && ok.files[0].text === REPORT && !ok.files[0].size_mismatch,
        "chat: the file holds the one output, as text, at its size (the upload was not fetched)");
      check(gone?.chat === CHAT_GONE && gone.error === "404 list-files?prefix=" && gone.files.length === 0, `chat: the gone chat's entry carries its error (${gone?.error})`);
    }

    // TASK-15: a same-day re-save in a later UTC second lands in a second timestamped file
    // rather than overwriting the first (and never creates a "(1)" copy)
    const firstChatSec = Math.floor(Date.now() / 1000);
    await waitFor(() => Math.floor(Date.now() / 1000) > firstChatSec && true, "the next UTC second", 3000);
    await evalIn(cp, `(() => { const p = document.getElementById("outputs-status"); p.textContent = ""; p.className = "";
      document.getElementById("outputs-run").click(); return true; })()`);
    const again = await waitFor(() => evalIn(cp, `(() => { const p = document.getElementById("outputs-status"); const t = p.hidden ? "" : p.textContent;
      return (t.startsWith("Done:") || (p.className === "warn" && t !== "")) && t; })()`), "the chat page's second end line", 15000).catch(soft((e) => e.message));
    const twice = await waitFor(() => extEval(`chrome.downloads.search({ filenameRegex: "claude-chat-outputs-", state: "complete" }).then((d) => d.length)`)
      .then((n) => n >= 2 && n), "the second chat save to finish").catch(soft((e) => e.message));
    check(twice === 2 && again.startsWith("Done: 3 chats, 1 file saved to"), `chat: a second run saves again (${twice} finished; it said: ${again})`);
    await sleep(200); // a stray third save would have a moment to land: Chrome's count, read again, still matches
    const settled = await extEval(`chrome.downloads.search({ filenameRegex: "claude-chat-outputs-" }).then((d) => d.length)`);
    check(settled === 2, `chat: no further chat download started (${settled} in Chrome's list)`);
    const files = landed().filter((f) => f.startsWith("claude-chat-outputs-"));
    check(files.length === 2 && files.every((f) => chatFileRe.test(f)) && files[1] > files[0],
      `chat: the second run landed beside the first in a newer timestamped file, no renamed copy (found: ${files.join(", ")})`);

    // #290 lows: (1) a late chrome.tabs.get resolution must not overwrite an edited #chats
    // box; (2) clicking #outputs-run before tabs.get resolves blocks the late prefill;
    // (3) clicking #outputs-run without editing #chats hides #outputs-prefill
    await extEval(`chrome.tabs.create({ url: chrome.runtime.getURL("src/modules/claude-chat/page.html") }), true`);
    const lateTarget = await target((s) => s.type === "page" && s.targetId !== cpTarget.targetId && /\/src\/modules\/claude-chat\/page\.html$/.test(s.url), "the bare chat outputs page");
    const lp = lateTarget.sessionId;
    await wired(lp, "outputs-run", "chat-late");
    await cdp.send("Page.enable", {}, lp);
    const { identifier: lateScriptId } = await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
      source: `if (location.search.includes("tab=") && typeof chrome !== "undefined" && chrome.tabs) {
        const origGet = chrome.tabs.get.bind(chrome.tabs);
        chrome.tabs.get = (id) => new Promise((resolve, reject) => {
          window.__releaseTabsGet = () => origGet(id).then(
            (t) => { resolve(t); return true; },
            (e) => { reject(e); throw e; },
          );
        });
      }`,
    }, lp);
    await evalIn(lp, `location.replace(location.pathname + "?tab=${chatTabId}"), true`);
    await waitFor(() => evalIn(lp, `typeof window.__releaseTabsGet === "function" && window.__chatPrefill !== undefined`), "delayed chrome.tabs.get in prefill", 10000);
    const editedValue = JSON.stringify([[CHAT_OK, "edited before prefill", "smoke"]]);
    await evalIn(lp, `(() => { const box = document.getElementById("chats");
      box.value = ${JSON.stringify(editedValue)};
      box.dispatchEvent(new Event("input")); return true; })()`);
    const afterLate = await evalIn(lp, `(async () => { const released = await window.__releaseTabsGet(); await window.__chatPrefill;
      return { released, value: document.getElementById("chats").value, hidden: document.getElementById("outputs-prefill").hidden }; })()`);
    // the page's prefill promise settles on the skip path too, so this read-back runs only
    // after prefill has fully decided; hidden is initially true, so checking it guards
    // against the late prefill unhiding #outputs-prefill alongside overwriting #chats.
    // released pins that the real tabs.get answered: a swallowed rejection must not let
    // these checks pass on a page that never raced at all (#379 r1)
    check(afterLate.released === true && afterLate.value === editedValue && afterLate.hidden === true,
      `chat: a late tabs.get resolution does not overwrite edited #chats (${JSON.stringify(afterLate)})`);

    // click before prefill resolves: runSeq > 0 blocks the late fill and keeps the note hidden
    // the outgoing document may already carry both the release hook and a wired button, so it
    // is marked stale in the same eval that navigates; the wait then resolves only on a
    // replacement whose own prefill has called the wrapped tabs.get (parse done, module ran
    // that far) — page.js adds the listener and wired() merely confirms it is attached, and
    // the click rechecks both, so a lost race throws here instead of reddening as a
    // five-second status timeout
    await evalIn(lp, `window.__chatStale = true, location.replace(location.pathname + "?tab=${chatTabId}"), true`);
    await waitFor(() => evalIn(lp, `!window.__chatStale && typeof window.__releaseTabsGet === "function" && window.__chatPrefill !== undefined`), "replacement document reached delayed chrome.tabs.get before click", 10000);
    await wired(lp, "outputs-run", "chat-late-click");
    await evalIn(lp, `(() => { if (window.__chatStale || typeof window.__releaseTabsGet !== "function") throw new Error("the click's document went stale (__chatStale set — a newer navigation began) or lost its __releaseTabsGet hook");
      document.getElementById("outputs-run").click(); return true; })()`);
    await waitFor(() => evalIn(lp, `!document.getElementById("outputs-status").hidden`), "click-before-prefill status line", 5000);
    const afterClickRace = await evalIn(lp, `(async () => { const released = await window.__releaseTabsGet(); await window.__chatPrefill;
      return { released, value: document.getElementById("chats").value, hidden: document.getElementById("outputs-prefill").hidden }; })()`);
    check(afterClickRace.released === true && afterClickRace.value === "" && afterClickRace.hidden === true,
      `chat: clicking #outputs-run before tabs.get resolves blocks late prefill (${JSON.stringify(afterClickRace)})`);

    await cdp.send("Page.removeScriptToEvaluateOnNewDocument", { identifier: lateScriptId }, lp);
    await evalIn(lp, `location.replace(location.pathname + "?tab=${chatTabId}"), true`);
    await waitFor(() => evalIn(lp, `!document.getElementById("outputs-prefill").hidden && !!document.getElementById("chats").value`),
      "the second chat page to prefill", 10000);
    await evalIn(lp, `(() => { chrome.tabs.get = () => Promise.reject(new Error("gone"));
      document.getElementById("outputs-run").click(); return true; })()`);
    // wait for the rejected tabs.get warn line and re-enabled button so the click's run
    // settles before the scenario tears down (not just the synchronous "Checking…" line)
    const hidOnClick = await waitFor(() => evalIn(lp, `(() => {
      const s = document.getElementById("outputs-status");
      return document.getElementById("outputs-prefill").hidden
        && !s.hidden && s.className === "warn" && s.textContent.startsWith("The claude.ai tab is gone")
        && !document.getElementById("outputs-run").disabled; })()`),
    "prefill note to hide and rejected run to settle on outputs-run click", 5000).catch(soft(() => false));
    check(hidOnClick === true, "chat: clicking #outputs-run without editing #chats hides #outputs-prefill");
  });

  // ---- etsy: popup -> the module's page, prefilled from the tab, which pages the synthetic
  // message-list endpoint and saves timestamped files: twice from the prefilled box across
  // distinct seconds, then from an emptied box, then with a second id that fails ----
  await scenario("etsy", async () => {
    console.log("smoke: etsy save");
    await open(ETSY_CONVO);
    await clickPopup("Save conversations");
    const etsyPageTarget = await target((s) => s.type === "page" && /\/src\/modules\/etsy\/page\.html\?tab=\d+$/.test(s.url), "the Etsy page (with its tab id)");
    const ep = etsyPageTarget.sessionId;
    await wired(ep, "etsy-run", "etsy");
    const prefilled = await waitFor(() => evalIn(ep, `document.getElementById("ids").value`), "the ids box to prefill from the tab")
      .catch(soft((e) => e.message));
    check(prefilled === ETSY_ID, `etsy: the ids box prefills from the tab's address (${prefilled})`);
    const convoLead = await evalIn(ep, `(() => {
      const m = document.getElementById("etsy-more"), n = document.getElementById("etsy-prefill");
      return { open: m.open, note: n.textContent, role: n.getAttribute("role"),
        hasLabel: !!m.querySelector('label[for="ids"]'), hasBox: !!m.querySelector('textarea#ids') };
    })()`);
    check(convoLead.open === false && convoLead.role === "status" && convoLead.hasLabel && convoLead.hasBox
      && convoLead.note === `Ready to save conversation ${ETSY_ID} from your open Etsy tab.`,
      `etsy: conversation tab keeps More options closed with status role and tucked paste box (${JSON.stringify(convoLead)})`);
    // keyboard focus on More options summary shows the :focus-visible ring
    await evalIn(ep, `document.querySelector("#etsy-more > summary").focus(), true`);
    await cdp.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Shift", code: "ShiftLeft", windowsVirtualKeyCode: 16 }, ep);
    await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Shift", code: "ShiftLeft", windowsVirtualKeyCode: 16 }, ep);
    const etsyRing = await evalIn(ep, `(() => { const s = document.querySelector("#etsy-more > summary");
      const c = s && getComputedStyle(s); const r = c && [c.outlineStyle, c.outlineWidth, c.outlineOffset].join(" "); s?.blur(); return r; })()`);
    check(etsyRing === "solid 2px 2px", `etsy: keyboard focus on More options shows the focus ring (${etsyRing})`);
    const etsyState = `(() => { const s = document.getElementById("etsy-status"), b = document.getElementById("etsy-bar");
      return { t: s.hidden ? "" : s.textContent, cls: s.className,
        bar: b.hidden ? null : [b.value, b.max], fails: [...document.getElementById("etsy-fails").children].map((li) => li.textContent) }; })()`;
    // one save: the box set to ids (null leaves it as it is), the lines blanked with the
    // click — a round's "Saved" stays up until the next run's first progress line, and
    // each round must read its own end — then its end line, Chrome's finished count and
    // the file on disk
    const etsyFileRe = /^etsy-conversations-\d{4}-\d{2}-\d{2}-\d{6}Z\.json$/;
    const prev = { count: 0, name: "", at: "" }; // previous round's file count, latest name and extracted_at
    const save = async (round, ids, { distinctSecond = false, sameSecondAs = null } = {}) => {
      if (distinctSecond) {
        const curSec = Math.floor(Date.now() / 1000);
        await waitFor(() => Math.floor(Date.now() / 1000) > curSec && true, "the next UTC second", 3000);
      }
      if (sameSecondAs) {
        // pin Date.prototype.toISOString to the target file's UTC second so outputName()
        // deterministically collides with it and proves conflictAction: "overwrite". This
        // also pins extracted_at in the saved JSON, so the check below skips the
        // extracted_at delta and round 4 proves replacement via its 2-conversation payload
        const m = /^etsy-conversations-(\d{4}-\d{2}-\d{2})-(\d{2})(\d{2})(\d{2})Z\.json$/.exec(sameSecondAs);
        const pinnedIso = `${m[1]}T${m[2]}:${m[3]}:${m[4]}.999Z`;
        await evalIn(ep, `(() => { window.__origToISO = Date.prototype.toISOString;
          Date.prototype.toISOString = () => ${JSON.stringify(pinnedIso)}; return true; })()`);
      }
      try {
        await evalIn(ep, `(() => { const p = document.getElementById("etsy-status"); p.textContent = ""; p.className = "";
          ${ids === null ? "" : `document.getElementById("ids").value = ${JSON.stringify(ids)};`}
          document.getElementById("etsy-run").click(); return true; })()`);
        // progress lines ("Conversation 1/1 …", "Saving…") carry no class, so any warn line is an end
        const end = await waitFor(() => evalIn(ep, etsyState).then((s) => (s.t.startsWith("Saved") || s.t.startsWith("The download") || s.cls === "warn") && s),
          `etsy save ${round}'s end line`, 20000).catch(soft((e) => ({ t: e.message, fails: [] })));
        const done = await waitFor(() => extEval(`chrome.downloads.search({ filenameRegex: "etsy-conversations-", state: "complete" }).then((d) => d.length)`)
          .then((n) => n >= round && n), `etsy round ${round}'s finished download`).catch(soft((e) => e.message));
        check(done === round, `etsy save ${round}: Chrome finished ${round} Etsy download(s) so far (${done})`);
        await sleep(200); // a renamed copy would have a moment to land: Chrome's count, read again, still matches
        const settled = await extEval(`chrome.downloads.search({ filenameRegex: "etsy-conversations-" }).then((d) => d.length)`);
        check(settled === round, `etsy save ${round}: no further Etsy download started (${settled} in Chrome's list)`);
        // timestamped UTC files: distinct seconds land beside earlier saves; same-second
        // reruns overwrite cleanly without a "(1)" copy
        const files = landed().filter((f) => f.startsWith("etsy-"));
        const name = files[files.length - 1];
        const countOk = round === 1 ? files.length === 1
          : sameSecondAs ? files.length === prev.count && name === sameSecondAs
          : distinctSecond ? files.length === prev.count + 1 && name > prev.name
          : files.length >= prev.count && files.length <= prev.count + 1 && name >= prev.name;
        let saved = null, text = "";
        if (check(countOk && files.every((f) => etsyFileRe.test(f)),
          `etsy save ${round}: timestamped file(s) on disk, no renamed copy (found: ${files.join(", ") || "none"})`)) {
          text = readFileSync(join(downloads, name), "utf8");
          saved = JSON.parse(text);
          if (round > 1 && !sameSecondAs) {
            check(typeof saved.extracted_at === "string" && saved.extracted_at !== prev.at,
              `etsy save ${round}: the newest file is this save's (extracted_at ${prev.at} -> ${saved.extracted_at})`);
          }
          Object.assign(prev, { count: files.length, name, at: saved.extracted_at });
        }
        if (round === 1 && !prev.name) throw new Error("etsy save 1 landed no file, so later rounds have nothing to compare against");
        return { end, saved, text };
      } finally {
        if (sameSecondAs) {
          await evalIn(ep, `(() => { if (window.__origToISO) { Date.prototype.toISOString = window.__origToISO; delete window.__origToISO; } return true; })()`);
        }
      }
    };

    // the page reads this as its collectConversations pauseMs: Etsy's synthetic web
    // answers instantly, so the save paces at 20ms a page instead of 400ms
    await evalIn(ep, `globalThis.__leketSmokePauseMs = 20, true`);

    // a token that is neither an id nor a conversation link stops the run before any
    // fetch: dropped silently, the real id would save under a green line
    await evalIn(ep, `(() => { document.getElementById("ids").value = ${JSON.stringify(`${ETSY_ID}, 12a`)};
      document.getElementById("etsy-run").click(); return true; })()`);
    const refused = await waitFor(() => evalIn(ep, etsyState).then((s) => s.cls === "warn" && s), "the junk token's refusal", 15000)
      .catch(soft((e) => ({ t: e.message })));
    const none = await extEval(`chrome.downloads.search({ filenameRegex: "etsy-conversations-" }).then((d) => d.length)`);
    check(refused.t === `Not a conversation id or link: "12a". Give ids (123456789) or etsy.com/messages/<id> links, then save again.` && none === 0,
      `etsy: a junk token is refused by name and nothing downloads (it said: ${refused.t}; ${none} download(s))`);
    const afterRefusal = await evalIn(ep, `({ open: document.getElementById("etsy-more").open, noteCleared: document.getElementById("etsy-prefill").textContent === "" })`);
    check(afterRefusal.open === true && afterRefusal.noteCleared === true,
      `etsy: a refused run opens More options and clears the prefill note (${JSON.stringify(afterRefusal)})`);
    await evalIn(ep, `(() => { const s = document.getElementById("etsy-status"); s.textContent = ""; s.className = "";
      document.getElementById("ids").value = ${JSON.stringify(ETSY_ID)}; return true; })()`);

    // rounds 1 and 2: the prefilled box, a clean save, round 2 in a later UTC second so
    // it lands beside round 1 instead of overwriting it
    for (const round of [1, 2]) {
      const { end, saved } = await save(round, null, { distinctSecond: round === 2 });
      check(end.t === "Saved 1 conversation, 2 messages." && end.cls === "ok",
        `etsy save ${round}: the page reports a clean save (it said: ${end.t} [${end.cls}])`);
      check(JSON.stringify(end.bar) === "[1,1]" && end.fails.length === 0, `etsy save ${round}: the bar is full and nothing failed (bar ${JSON.stringify(end.bar)}, ${end.fails.length} failures)`);
      if (saved) {
        check(saved.conversations?.[0]?.messages?.length === 2 && saved.conversations[0].messages[0].message === "hello from betsy",
          `etsy save ${round}: the file holds the conversation's 2 messages, text as Etsy returned it`);
        check(!("redact" in saved), `etsy save ${round}: the file carries no redact field (keys: ${Object.keys(saved).join(", ")})`);
      }
    }

    // round 3: an emptied box — the click falls back to the tab's conversation
    {
      const { end, saved } = await save(3, "");
      check(end.t === "Saved 1 conversation, 2 messages." && end.cls === "ok",
        `etsy save 3: an emptied box saves the tab's conversation (it said: ${end.t} [${end.cls}])`);
      if (saved) check(saved.conversations?.[0]?.id === ETSY_ID, `etsy save 3: the file is the tab's conversation (${saved.conversations?.[0]?.id})`);
    }

    // round 4: a second id whose first page fails — pinned to round 3's UTC second so it
    // deterministically proves same-second overwrite replaces round 3's 1-convo file with
    // round 4's 2-convo payload (no "(1)" copy)
    {
      const { end, saved } = await save(4, `${ETSY_ID}, ${ETSY_GONE}`, { sameSecondAs: prev.name });
      check(end.t === "Saved 2 conversations, 2 messages, 1 with errors (listed in the file)." && end.cls === "warn",
        `etsy save 4: the failed conversation reaches the end line (it said: ${end.t} [${end.cls}])`);
      check(JSON.stringify(end.fails) === JSON.stringify([`${ETSY_GONE}: HTTP 500 at offset 0`]), `etsy save 4: the failure list names it (${JSON.stringify(end.fails)})`);
      if (saved) check(saved.conversations?.length === 2 && saved.conversations[1].id === ETSY_GONE && saved.conversations[1].error === "HTTP 500 at offset 0",
        `etsy save 4: same-second overwrite replaced the file with 2 conversations and the error (${saved.conversations?.length}, ${saved.conversations?.[1]?.error})`);
    }

    // rounds 5 and 6: Chrome refuses the download, by a throw at the call (as its schema
    // check does) and by a rejected promise. The page's own downloads.download is
    // replaced for these rounds; the tab closes with the scenario. Nothing will ever read
    // the blob, so the page must free its URL: the browser's fetch of it then fails.
    const refusals = [
      [5, "() => { throw new Error('smoke: refused at the call'); }", "smoke: refused at the call"],
      [6, "() => Promise.reject(new Error('smoke: refused by Chrome'))",
        "The download didn't finish — Chrome interrupted or refused it, and "],
    ];
    for (const [round, stub, said] of refusals) {
      await evalIn(ep, `(() => {
        if (!window.smokeBlobs) {
          window.smokeBlobs = [];
          const make = URL.createObjectURL;
          URL.createObjectURL = (b) => { const u = make.call(URL, b); window.smokeBlobs.push(u); return u; };
        }
        window.smokeBlobs.length = 0;
        chrome.downloads.download = ${stub};
        const p = document.getElementById("etsy-status"); p.textContent = ""; p.className = "";
        document.getElementById("ids").value = ${JSON.stringify(ETSY_ID)};
        document.getElementById("etsy-run").click(); return true; })()`);
      const end = await waitFor(() => evalIn(ep, etsyState).then((s) => s.cls === "warn" && s),
        `etsy save ${round}'s end line`, 20000).catch(soft((e) => ({ t: e.message, fails: [] })));
      check(end.t.startsWith(said), `etsy save ${round}: the refusal reaches the end line (it said: ${end.t})`);
      check(end.fails.length === 0, `etsy save ${round}: nothing is listed as failed (${end.fails.length} failures)`);
      const blobs = await evalIn(ep, `Promise.all(window.smokeBlobs.map((u) => fetch(u).then(() => "readable", () => "freed")))`);
      check(JSON.stringify(blobs) === '["freed"]', `etsy save ${round}: the page made one blob and freed its URL (${JSON.stringify(blobs)})`);
    }

    // opening Leket from a non-conversation Etsy page (the inbox) opens More options and
    // shows guidance for opening a conversation or pasting ids
    await open(ETSY_INBOX);
    await clickPopup("Save conversations");
    const inboxPage = await target((s) => s.type === "page" && s.targetId !== etsyPageTarget.targetId && /\/src\/modules\/etsy\/page\.html\?tab=\d+$/.test(s.url), "the Etsy page from the inbox tab");
    const ip = inboxPage.sessionId;
    await wired(ip, "etsy-run", "etsy");
    const inboxLead = await waitFor(() => evalIn(ip, `(() => {
      const m = document.getElementById("etsy-more"), n = document.getElementById("etsy-prefill");
      return n.textContent && { open: m.open, note: n.textContent, ids: document.getElementById("ids").value };
    })()`), "the inbox tab's Etsy prefill note").catch(soft((e) => ({ note: e.message })));
    check(inboxLead.open === true && inboxLead.ids === "" && /No Etsy conversation was open in that tab/.test(inboxLead.note),
      `etsy: non-conversation Etsy tab opens More options with guidance (${JSON.stringify(inboxLead)})`);

    // opening the Etsy page bare (no ?tab=) opens More options with tabless wording
    await extEval(`chrome.tabs.create({ url: chrome.runtime.getURL("src/modules/etsy/page.html") }), true`);
    const bareEtsyPage = await target((s) => s.type === "page" && /\/src\/modules\/etsy\/page\.html$/.test(s.url), "the bare Etsy page");
    const bp = bareEtsyPage.sessionId;
    await wired(bp, "etsy-run", "etsy-bare");
    const bareLead = await waitFor(() => evalIn(bp, `(() => {
      const m = document.getElementById("etsy-more"), n = document.getElementById("etsy-prefill");
      return n.textContent && { open: m.open, note: n.textContent, ids: document.getElementById("ids").value };
    })()`), "the bare Etsy page's prefill note").catch(soft((e) => ({ note: e.message })));
    check(bareLead.open === true && bareLead.ids === "" && /This page isn't linked to an Etsy tab/.test(bareLead.note),
      `etsy: tabless open opens More options with tabless guidance (${JSON.stringify(bareLead)})`);

    // opening the Etsy page with a non-Etsy tab whose pathname still looks like /messages/<id>
    // must NOT prefill that id (validates tab origin against registry.match)
    const foreignTabId = await extEval(`chrome.tabs.create({ url: "https://example.com/messages/777777" }).then((t) => t.id)`);
    await extEval(`chrome.tabs.create({ url: chrome.runtime.getURL("src/modules/etsy/page.html?tab=${foreignTabId}") }), true`);
    const foreignEtsyPage = await target((s) => s.type === "page" && s.url.endsWith(`/src/modules/etsy/page.html?tab=${foreignTabId}`), "the Etsy page for a non-Etsy tab");
    const fp = foreignEtsyPage.sessionId;
    await wired(fp, "etsy-run", "etsy-foreign");
    const foreignLead = await waitFor(() => evalIn(fp, `(() => {
      const m = document.getElementById("etsy-more"), n = document.getElementById("etsy-prefill");
      return n.textContent && { open: m.open, note: n.textContent, ids: document.getElementById("ids").value };
    })()`), "the non-Etsy tab's Etsy prefill note").catch(soft((e) => ({ note: e.message })));
    check(foreignLead.open === true && foreignLead.ids === "" && /This page isn't linked to an Etsy tab/.test(foreignLead.note),
      `etsy: non-Etsy tab with /messages/<id> path is rejected and does not prefill (${JSON.stringify(foreignLead)})`);
  });

  // ---- etsy-inbox (TASK-75): the page's own picker — #etsy-list pages the synthetic
  // /messages/?page=N inbox, renders a checkbox per conversation (names invented), the
  // count line names the find, checking rows fills #ids for the existing save flow, and
  // that flow completes over the picked ids against the stubbed message-list API ----
  await scenario("etsy-inbox", async () => {
    console.log("smoke: etsy inbox checklist");
    await extEval(`chrome.tabs.create({ url: chrome.runtime.getURL("src/modules/etsy/page.html") }), true`);
    const pickerPage = await target((s) => s.type === "page" && /\/src\/modules\/etsy\/page\.html$/.test(s.url), "the bare Etsy page for the inbox picker");
    const kp = pickerPage.sessionId;
    await wired(kp, "etsy-list", "etsy-inbox");
    await wired(kp, "etsy-run", "etsy-inbox");
    await waitFor(() => evalIn(kp, `document.getElementById("etsy-prefill").textContent !== ""`), "the picker page's prefill note", 10000);
    // the same fast pause the save flow reads: the listing paces at 20ms a page
    await evalIn(kp, `globalThis.__leketSmokePauseMs = 20, true`);
    // the click handler runs synchronously inside click(), so both buttons are already
    // asleep in the same tick that started the walk (the save side pins the same below)
    const listBusy = await evalIn(kp, `(() => { document.getElementById("etsy-list").click();
      return { list: document.getElementById("etsy-list").disabled, run: document.getElementById("etsy-run").disabled }; })()`);
    check(listBusy.list === true && listBusy.run === true,
      `etsy inbox: both buttons sleep while the list walk runs (${JSON.stringify(listBusy)})`);
    const listed = await waitFor(() => evalIn(kp, `(() => {
      const s = document.getElementById("etsy-list-status");
      if (s.hidden || !s.textContent.startsWith("Found ")) return false;
      return { count: s.textContent, rows: document.querySelectorAll("#etsy-pick label").length,
        ids: [...document.querySelectorAll("#etsy-pick input[type=checkbox]")].map((b) => b.value),
        labels: [...document.querySelectorAll("#etsy-pick label")].map((l) => l.textContent) };
    })()`), "the inbox checklist to list", 20000);
    check(listed.count === "Found 37 conversations across 2 pages.",
      `etsy inbox: the count line names the find (${listed.count})`);
    check(listed.rows === 37 && listed.ids.includes(ETSY_ID) && listed.ids.includes(ETSY_PICK2),
      `etsy inbox: 37 checkbox rows render, both servable conversations among them (${listed.rows} rows)`);
    // the labels carry the other party's name and the unread marker as text, never colour alone
    check(listed.labels.some((t) => t.includes("Betsy Fakeperson")) && listed.labels.some((t) => t.includes("unread"))
      && listed.labels.every((t) => !t.includes("undefined")),
      `etsy inbox: row labels show names and the unread marker as text (first: ${listed.labels[0]})`);
    // the listing paged pages 1 and 2, and the short second page ended the walk: page 3
    // is routed but must never be asked for
    check(["1", "2"].every((n) => requested.includes(`https://www.etsy.com/messages/?page=${n}`))
      && !requested.includes("https://www.etsy.com/messages/?page=3"),
      "etsy inbox: the picker fetched pages 1 and 2, and the short page 2 ended the walk (page 3 never fetched)");
    // read after the listed wait above, not merely after the fetches: the terminal
    // "Found" line means the walk's try block finished, so the busy finally has woken
    // the pair (a page request merely being observed would be too early)
    const listAwake = await evalIn(kp, `(() => ({ list: document.getElementById("etsy-list").disabled,
      run: document.getElementById("etsy-run").disabled }))()`);
    check(listAwake.list === false && listAwake.run === false,
      `etsy inbox: both buttons wake when the list walk ends (${JSON.stringify(listAwake)})`);
    // checking two rows puts both ids in the box, comma-space joined, and clears the note
    await evalIn(kp, `(() => { for (const id of ${JSON.stringify([ETSY_ID, ETSY_PICK2])}) {
      document.querySelector('#etsy-pick input[value="' + id + '"]').click(); } return true; })()`);
    const picked = await evalIn(kp, `(() => ({ ids: document.getElementById("ids").value,
      note: document.getElementById("etsy-prefill").textContent }))()`);
    check(picked.ids === `${ETSY_ID}, ${ETSY_PICK2}`,
      `etsy inbox: checking rows fills the ids box, comma-space joined (${picked.ids})`);
    check(picked.note === "", `etsy inbox: a checked row clears the prefill note (${JSON.stringify(picked.note)})`);
    // unchecking takes back only what the picker appended while it still owns the box;
    // re-checking appends it again
    await evalIn(kp, `document.querySelector('#etsy-pick input[value="${ETSY_PICK2}"]').click(), true`);
    const unchecked = await evalIn(kp, `document.getElementById("ids").value`);
    check(unchecked === ETSY_ID, `etsy inbox: unchecking removes only the picker's id (${unchecked})`);
    await evalIn(kp, `document.querySelector('#etsy-pick input[value="${ETSY_PICK2}"]').click(), true`);
    const rechecked = await evalIn(kp, `document.getElementById("ids").value`);
    check(rechecked === `${ETSY_ID}, ${ETSY_PICK2}`, `etsy inbox: re-checking appends the id again (${rechecked})`);
    // a title's markup rides as literal text in the label, never as elements
    const bold = await evalIn(kp, `(() => ({ inText: [...document.querySelectorAll("#etsy-pick label")]
      .some((l) => l.textContent.includes("<b>bold</b>")), asHtml: !!document.querySelector("#etsy-pick b") }))()`);
    check(bold.inText && !bold.asHtml, `etsy inbox: a title's markup stays text, never elements (${JSON.stringify(bold)})`);
    // re-listing resyncs the checkboxes with what the box already holds, and the picker's
    // ownership of its appended ids survives the re-list
    await evalIn(kp, `document.getElementById("etsy-list").click(), true`);
    await waitFor(() => evalIn(kp, `(() => { const s = document.getElementById("etsy-list-status");
      return !s.hidden && s.textContent.startsWith("Found ") && document.querySelectorAll("#etsy-pick label").length === 37; })()`),
    "the re-listed inbox checklist", 20000);
    const resynced = await evalIn(kp, `(() => { const ids = ${JSON.stringify([ETSY_ID, ETSY_PICK2])};
      const boxes = [...document.querySelectorAll("#etsy-pick input[type=checkbox]")];
      return { checked: ids.map((id) => boxes.find((b) => b.value === id).checked),
        othersUnchecked: boxes.filter((b) => !ids.includes(b.value)).every((b) => !b.checked) }; })()`);
    check(resynced.checked.every(Boolean) && resynced.othersUnchecked,
      `etsy inbox: a re-list renders the box's ids checked and the rest unchecked (${JSON.stringify(resynced)})`);
    await evalIn(kp, `document.querySelector('#etsy-pick input[value="${ETSY_PICK2}"]').click(), true`);
    const afterRelist = await evalIn(kp, `document.getElementById("ids").value`);
    check(afterRelist === ETSY_ID, `etsy inbox: unchecking after the re-list still removes the picker's id (${afterRelist})`);
    await evalIn(kp, `document.querySelector('#etsy-pick input[value="${ETSY_PICK2}"]').click(), true`);
    const readded = await evalIn(kp, `document.getElementById("ids").value`);
    check(readded === `${ETSY_ID}, ${ETSY_PICK2}`, `etsy inbox: re-ticking after the re-list appends it again (${readded})`);
    // a hand edit resyncs the checkboxes (the removed id's row unchecks) and revokes the
    // picker's claims
    await evalIn(kp, `(() => { const box = document.getElementById("ids"); box.value = ${JSON.stringify(ETSY_ID)};
      box.dispatchEvent(new Event("input")); return true; })()`);
    const afterHandEdit = await evalIn(kp, `(() => { const boxes = [...document.querySelectorAll("#etsy-pick input[type=checkbox]")];
      const by = (id) => boxes.find((b) => b.value === id).checked;
      return { kept: by(${JSON.stringify(ETSY_ID)}), dropped: by(${JSON.stringify(ETSY_PICK2)}) }; })()`);
    check(afterHandEdit.kept === true && afterHandEdit.dropped === false,
      `etsy inbox: a hand edit unchecks the removed id's row and keeps the rest (${JSON.stringify(afterHandEdit)})`);
    // the refused uncheck: the box holds an id the picker no longer owns — the id stays
    // in the box and the checkbox tells the truth again, so the UI never claims a
    // removal that didn't happen
    await evalIn(kp, `document.querySelector('#etsy-pick input[value="${ETSY_ID}"]').click(), true`);
    const refused = await evalIn(kp, `(() => ({ ids: document.getElementById("ids").value,
      checked: document.querySelector('#etsy-pick input[value="${ETSY_ID}"]').checked }))()`);
    check(refused.ids === ETSY_ID && refused.checked === true,
      `etsy inbox: a refused uncheck keeps the id and re-checks its row (${JSON.stringify(refused)})`);
    // the refusal names the box in the picker's own status element, in exactly the
    // const's words — and the listing line keeps what it said
    const warned = await evalIn(kp, `(() => ({ w: document.getElementById("etsy-pick-status").textContent,
      found: document.getElementById("etsy-list-status").textContent }))()`);
    check(warned.w === "That conversation is already in the box — remove it there."
      && warned.found === "Found 37 conversations across 2 pages.",
      `etsy inbox: a refused uncheck names the box in the picker status, leaving the find line up (${JSON.stringify(warned)})`);
    // the box is the user's now: hand-add the second id back for the save flow
    await evalIn(kp, `(() => { const box = document.getElementById("ids"); box.value = ${JSON.stringify(`${ETSY_ID}, ${ETSY_PICK2}`)};
      box.dispatchEvent(new Event("input")); return true; })()`);
    const handRestored = await evalIn(kp, `(() => { const boxes = [...document.querySelectorAll("#etsy-pick input[type=checkbox]")];
      return boxes.filter((b) => b.checked).length; })()`);
    check(handRestored === 2, `etsy inbox: the hand-added id's row renders checked too (${handRestored} checked)`);
    // that hand edit also cleared the refused-uncheck warning — in the picker's own
    // element, so the listing line's find was never in danger either way
    const warningCleared = await evalIn(kp, `(() => { const s = document.getElementById("etsy-pick-status");
      return { hidden: s.hidden, text: s.textContent }; })()`);
    check(warningCleared.hidden === true && warningCleared.text === "",
      `etsy inbox: a hand edit clears the refused-uncheck warning (${JSON.stringify(warningCleared)})`);
    // the old checklist stays interactive while a re-list walk runs. The warning has its
    // own element now, so a refusal + hand edit mid-walk cannot touch the listing line at
    // all — the progress line stays visible the whole time and the find lands on it (the
    // old single-element design had the clear hide the status line mid-walk, and the
    // walk's own writes had to un-hide it)
    await evalIn(kp, `globalThis.__leketSmokePauseMs = 3000, true`);
    await evalIn(kp, `document.getElementById("etsy-list").click(), true`);
    // the walk answers page 1, then sleeps before page 2: that sleep is the window, and
    // the wide pause makes it wide enough to read from reliably. A NUMBERED page line is
    // required: the handler's pre-fetch placeholder ("Reading your inbox — keep this tab
    // open.") matches no numbered line, and the previous list's "Found…" line matches
    // nothing at all, so the wait can only land inside the sleep (\\d: the matcher runs
    // inside evalIn, where the template literal would eat a single backslash)
    await waitFor(() => evalIn(kp, `(() => { const s = document.getElementById("etsy-list-status");
      return !s.hidden && /^Reading your inbox, page \\d+ /.test(s.textContent); })()`),
      "the mid-flight re-list's progress line", 10000);
    // mid-pause, with the box hand-edited (the picker owns nothing): unchecking the
    // second row is refused — the warning shows in the picker status, the progress line
    // stays up — and the hand edit that follows clears the warning without touching it
    await evalIn(kp, `document.querySelector('#etsy-pick input[value="${ETSY_PICK2}"]').click(), true`);
    const midWarned = await evalIn(kp, `(() => ({ w: document.getElementById("etsy-pick-status").textContent,
      foundHidden: document.getElementById("etsy-list-status").hidden }))()`);
    check(midWarned.w === "That conversation is already in the box — remove it there." && midWarned.foundHidden === false,
      `etsy inbox: the mid-walk refusal shows the warning and leaves the progress line up (${JSON.stringify(midWarned)})`);
    await evalIn(kp, `(() => { const box = document.getElementById("ids"); box.value = ${JSON.stringify(`${ETSY_ID}, ${ETSY_PICK2}`)};
      box.dispatchEvent(new Event("input")); return true; })()`);
    const midWalk = await evalIn(kp, `(() => ({ wHidden: document.getElementById("etsy-pick-status").hidden,
      found: document.getElementById("etsy-list-status").textContent, foundHidden: document.getElementById("etsy-list-status").hidden,
      list: document.getElementById("etsy-list").disabled,
      box: document.getElementById("ids").value }))()`);
    // a numbered page line only exists after a page landed, inside the sleep — the
    // pre-fetch placeholder and a finished walk both fail it; the still-disabled List
    // button pins the read landed mid-walk, not after the walk finished
    check(midWalk.wHidden === true && midWalk.foundHidden === false && midWalk.list === true && /^Reading your inbox, page \d+ /.test(midWalk.found) && midWalk.box === `${ETSY_ID}, ${ETSY_PICK2}`,
      `etsy inbox: the mid-walk hand edit clears the warning while the progress line stays (${JSON.stringify(midWalk)})`);
    const relisted = await waitFor(() => evalIn(kp, `(() => { const s = document.getElementById("etsy-list-status");
      return s.hidden === false && s.textContent.startsWith("Found") && s.textContent; })()`),
      "the find to land on the listing line after the mid-walk refusal + hand edit", 20000);
    check(relisted === "Found 37 conversations across 2 pages.",
      `etsy inbox: the result lands on the listing line the mid-walk refusal + hand edit could not touch (${relisted})`);
    await evalIn(kp, `globalThis.__leketSmokePauseMs = 20, true`);
    // the existing save flow completes over the picked ids against the stubbed API; the
    // click handler runs synchronously inside click(), so both buttons are already
    // asleep in the same tick that started the save
    const saveBusy = await evalIn(kp, `(() => { const p = document.getElementById("etsy-status"); p.textContent = ""; p.className = "";
      document.getElementById("etsy-run").click();
      return { list: document.getElementById("etsy-list").disabled, run: document.getElementById("etsy-run").disabled }; })()`);
    check(saveBusy.list === true && saveBusy.run === true,
      `etsy inbox: both buttons sleep while the save runs (${JSON.stringify(saveBusy)})`);
    const pickEnd = `(() => { const s = document.getElementById("etsy-status");
      return { t: s.hidden ? "" : s.textContent, cls: s.className }; })()`;
    const end = await waitFor(() => evalIn(kp, pickEnd).then((s) => (s.t.startsWith("Saved") || s.cls === "warn") && s),
      "the picker page's save end line", 20000).catch(soft((e) => ({ t: e.message, cls: "" })));
    check(end.t === "Saved 2 conversations, 3 messages." && end.cls === "ok",
      `etsy inbox: the picked conversations save through the existing flow (it said: ${end.t} [${end.cls}])`);
    const awake = await evalIn(kp, `(() => ({ list: document.getElementById("etsy-list").disabled,
      run: document.getElementById("etsy-run").disabled }))()`);
    check(awake.list === false && awake.run === false,
      `etsy inbox: both buttons wake when the save ends (${JSON.stringify(awake)})`);
    // ---- the partial list: page 2's fetch fails mid-walk, so the gathered rows render
    // as the partial list they are, the line names what it found and where it stopped —
    // and the notice survives a refused uncheck + hand edit, which the old single-
    // element design erased (the structural reason the warning has its own element)
    inboxPage2Fails = true;
    await evalIn(kp, `document.getElementById("etsy-list").click(), true`);
    const partial = await waitFor(() => evalIn(kp, `(() => { const s = document.getElementById("etsy-list-status");
      return s.className.includes("warn") && s.textContent.includes("failed to load") && {
        t: s.textContent, rows: document.querySelectorAll("#etsy-pick label").length,
        ids: [...document.querySelectorAll("#etsy-pick input[type=checkbox]")].map((b) => b.value) }; })()`),
      "the partial list's render", 20000);
    check(partial.t === "Found 20 conversations on page 1 — page 2 failed to load; re-list to try again.",
      `etsy inbox: the partial line names the find and the failed page, singular for one page (${partial.t})`);
    // the swap is the gathered rows themselves: a page-1 id present, a page-2-only id gone
    check(partial.rows === 20 && partial.ids.includes(ETSY_ID) && !partial.ids.includes(ETSY_PICK2),
      `etsy inbox: the partial list renders exactly the gathered page-1 rows (${partial.rows}, page-2 id present: ${partial.ids.includes(ETSY_PICK2)})`);
    // the box still holds both hand-added ids; the picker owns nothing, so unchecking the
    // first row is refused — the warning shows beside the notice, never over it: both
    // elements' visibility and the notice's FULL text are asserted, so a regression back
    // to the shared element (hide the listing line, overwrite its text) fails here
    await evalIn(kp, `document.querySelector('#etsy-pick input[value="${ETSY_ID}"]').click(), true`);
    const refusedPartial = await evalIn(kp, `(() => ({ w: document.getElementById("etsy-pick-status").textContent,
      wHidden: document.getElementById("etsy-pick-status").hidden,
      partial: document.getElementById("etsy-list-status").textContent,
      partialHidden: document.getElementById("etsy-list-status").hidden }))()`);
    check(refusedPartial.wHidden === false && refusedPartial.w === "That conversation is already in the box — remove it there."
      && refusedPartial.partialHidden === false && refusedPartial.partial === partial.t,
      `etsy inbox: a refused uncheck shows the warning without touching the partial notice (${JSON.stringify(refusedPartial)})`);
    // the clearing hand edit empties the box; the partial notice is still standing
    await evalIn(kp, `(() => { const box = document.getElementById("ids"); box.value = "";
      box.dispatchEvent(new Event("input")); return true; })()`);
    const clearedPartial = await evalIn(kp, `(() => ({ w: document.getElementById("etsy-pick-status").textContent,
      wHidden: document.getElementById("etsy-pick-status").hidden,
      partial: document.getElementById("etsy-list-status").textContent,
      partialHidden: document.getElementById("etsy-list-status").hidden }))()`);
    check(clearedPartial.wHidden === true && clearedPartial.w === ""
      && clearedPartial.partialHidden === false && clearedPartial.partial === partial.t,
      `etsy inbox: the clearing hand edit leaves the partial notice standing (${JSON.stringify(clearedPartial)})`);
    inboxPage2Fails = false;
  }, async () => { inboxPage2Fails = false; });

  // ---- youtube: popup -> the module's page (opened inactive, so the video tab stays
  // in front) -> driveYouTube injected into the watch tab opens the transcript panel,
  // scrolls the comments open and the replies out, and the page saves the Markdown
  // with its JSON alongside ----
  // the driver's corner panel on the video tab, watched from the start of the run: its
  // lines as soon as the last one is the run's end (Done, or the stop's line passed as
  // `last`; the panel fades 6 s later, possibly before the page's end line), or null
  const overlayDone = (sessionId, last = "^Done: ") => {
    const lines = waitFor(() => evalIn(sessionId, `(() => {
      // the phase lines are the live region's; the panel's other child is its Move button
      const p = document.querySelector('#leket-youtube-panel [role="status"]');
      const lines = p ? [...p.children].map((c) => c.textContent) : [];
      return new RegExp(${JSON.stringify(last)}).test(lines[lines.length - 1] || "") && lines; })()`),
    "the overlay's end line", 30000).catch(soft(() => null));
    // handled here too: a fatal error while the scenario awaits something else first
    // would otherwise be an unhandled rejection; the scenario's own await still sees it
    lines.catch(() => {});
    return lines;
  };
  await scenario("youtube", async () => {
    console.log("smoke: youtube save");
    const video = await open(YOUTUBE_WATCH);
    const popup = await clickPopup("Save transcript and comments");
    const overlay = overlayDone(video.sessionId);
    const yp = (await target((s) => s.type === "page" && /\/src\/modules\/youtube\/page\.html\?tab=\d+$/.test(s.url), "the youtube page (with its tab id)")).sessionId;
    await wired(yp, "run", "youtube");
    // the popup stays open with a clear background-tab notice (auto-start skips windows.update when already active)
    const ytPopupLine = await waitFor(() => evalIn(popup.sessionId,
      `(() => { const p = document.querySelector("#card p:last-child"); return p && !p.hidden && p.textContent && p.textContent !== "Working…" && { t: p.textContent, role: p.getAttribute("role"), warn: p.className === "warn" }; })()`),
    "youtube popup background-tab notice", 10000).catch(soft((e) => ({ t: e.message, warn: true })));
    check(!ytPopupLine.warn && ytPopupLine.role === "status"
      && /background tab/i.test(ytPopupLine.t) && /keep this YouTube tab in front/i.test(ytPopupLine.t),
    `youtube: popup stays open with background-tab notice (${JSON.stringify(ytPopupLine)})`);
    // L012: an opener's button sleeps for good after its success — a repeat click would
    // open a duplicate page driving the same video; a fresh popup wakes it
    const ytBtnAsleep = await evalIn(popup.sessionId, `document.querySelector("#card button").disabled`);
    check(ytBtnAsleep === true, `youtube: the popup's save button sleeps after opening the page (${ytBtnAsleep})`);
    const ytBgNote = await evalIn(yp, `document.getElementById("bg-tab-note")?.textContent || ""`);
    check(/opened behind your YouTube tab on purpose/i.test(ytBgNote) && /throttles background tabs/i.test(ytBgNote),
      `youtube: page header explains background-tab open (${ytBgNote})`);
    // close the popup before testing keyboard :focus-visible on the video tab
    await evalIn(popup.sessionId, "window.close()").catch(() => {});
    await waitFor(async () => !(await cdp.send("Target.getTargets")).targetInfos.some((t) => t.targetId === popup.targetId),
      "the youtube popup to close", 10000);
    await cdp.send("Target.activateTarget", { targetId: video.targetId });
    // the mover rode in ahead of the driver: the click-through panel's Move button takes clicks
    const grip = await waitFor(() => evalIn(video.sessionId, `(() => { const g = document.querySelector("#leket-youtube-panel [data-leket-move]");
      return g && [g.getAttribute("aria-label"), getComputedStyle(g).pointerEvents].join(", "); })()`),
    "the overlay's Move button", 15000).catch(soft((e) => e.message));
    check(grip === "Move panel, auto", `youtube: the overlay has its Move button, taking clicks (${grip})`);
    // keyboard focus on Move shows the ring; this panel has no button rule of its own, so the
    // ring can only come from the one panel-move.js adds (a lone Shift press moves nothing)
    await evalIn(video.sessionId, `document.querySelector("#leket-youtube-panel [data-leket-move]").focus(), true`);
    await cdp.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Shift", code: "ShiftLeft", windowsVirtualKeyCode: 16 }, video.sessionId);
    await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Shift", code: "ShiftLeft", windowsVirtualKeyCode: 16 }, video.sessionId);
    const ytRing = await evalIn(video.sessionId, `(() => { const g = document.querySelector("#leket-youtube-panel [data-leket-move]");
      const c = g && getComputedStyle(g); const r = c && [c.outlineStyle, c.outlineWidth, c.outlineColor, c.outlineOffset].join(" "); g?.blur(); return r; })()`);
    check(ytRing === "solid 2px rgb(182, 190, 255) 2px", `youtube: keyboard focus on Move shows the focus ring (${ytRing})`);
    // the page starts its run on its own; the driver's own overlay narrates on the video tab
    const end = await waitFor(() => evalIn(yp, `(() => { const p = document.getElementById("status");
      return !p.hidden && (p.textContent.startsWith("Saved ") || p.className === "warn") && p.textContent; })()`),
    "the youtube page's end line", 30000).catch(soft((e) => e.message));
    check(end.startsWith("Saved "), `youtube: the page saves both files (it said: ${end})`);
    check(end.includes(": 5 comments, 2 replies, 3 transcript lines."), `youtube: the end line counts what was saved (it said: ${end})`);
    // the overlay's transcript line ends on the result, and the panel fades out once the
    // run is done
    const lines = await overlay;
    check(!!lines && lines[0] === "Transcript: 3 lines.",
      `youtube: the overlay's transcript line reports its result and the run ends on Done (${JSON.stringify(lines)})`);
    const gone = await waitFor(() => evalIn(video.sessionId, `!document.getElementById("leket-youtube-panel")`),
      "the overlay to fade out", 15000).catch(soft(() => false));
    check(gone === true, "youtube: the overlay fades out after the run");
    const base = baseName("Smoke test video", "SmokeVid001");
    const mine = landed().filter((f) => f.startsWith(base));
    check(youtubePair(base, mine),
      `youtube: ${base}-<date>-<time>Z.json and .md on disk, no renamed copy (found: ${mine.join(", ")})`);
    const firstJson = mine.find((f) => f.endsWith(".json"));
    if (!firstJson) {
      check(false, "youtube: the json is on disk (missing)");
      return;
    }
    const firstJsonText = readFileSync(join(downloads, firstJson), "utf8");
    const saved = JSON.parse(firstJsonText);
    check(saved.transcript.length === 3
      && saved.transcript.every((r) => !r.text.includes("0 seconds") && !r.text.includes("Chapter")),
      `youtube: 3 transcript rows, the chapter heading and the a11y label left out (${saved.transcript.length} rows: ${saved.transcript.map((r) => r.text).join(" / ")})`);
    check(saved.comments.length === 5, `youtube: 5 comments captured (${saved.comments.length})`);
    const twoLines = saved.comments.find((c) => c.author === "@Bo Example");
    check(!!twoLines && twoLines.text === "a comment without replies\non two lines",
      `youtube: a comment keeps its line break (${twoLines ? JSON.stringify(twoLines.text) : "comment not found"})`);
    const brLines = saved.comments.find((c) => c.author === "@Cyd Example");
    check(!!brLines && brLines.text === "another comment\nwithout replies",
      `youtube: a <br> in a comment reads as a line break (${brLines ? JSON.stringify(brLines.text) : "comment not found"})`);
    const bidi = saved.comments.find((c) => c.likes_numeric === 1200);
    check(!!bidi && bidi.replies.length === 2 && bidi.replies[0].text === "the first reply" && bidi.replies[1].text === "the second reply",
      `youtube: the bidi-likes thread parses 1200 likes and keeps its 2 replies (${bidi ? `${bidi.likes_numeric} likes, ${bidi.replies.length} replies` : "thread not found"})`);
    // Save again from the module page brings the video tab back to the front
    const firstJsonAt = statSync(join(downloads, firstJson)).mtimeMs;
    // the save's name holds its time to the second: let the clock leave the first
    // save's second, so the second pair's name is its own whatever the run's speed
    await sleep(1100);
    await evalIn(yp, `chrome.tabs.getCurrent().then((t) => chrome.tabs.update(t.id, { active: true })).then(() => true)`);
    await evalIn(yp, `(() => { document.getElementById("status").textContent = ""; document.getElementById("run").click(); return true; })()`);
    const refocused = await waitFor(() => evalIn(yp,
      `chrome.tabs.getCurrent().then((t) => t && t.active === false)`),
    "Save again to refocus the YouTube tab", 10000).catch(soft(() => false));
    check(refocused === true, `youtube: Save again brings the video tab back to the front (refocused=${refocused})`);
    const endAgain = await waitFor(() => evalIn(yp, `(() => { const p = document.getElementById("status");
      return !p.hidden && (p.textContent.startsWith("Saved ") || p.className === "warn") && p.textContent; })()`),
    "the youtube Save again end line", 30000).catch(soft((e) => e.message));
    check(endAgain.startsWith("Saved "), `youtube: Save again completes cleanly (it said: ${endAgain})`);
    // the second save of the same video lands beside the first: each pair is named for
    // the time of its save (saveBase), so the earlier one, which may hold comments that
    // are gone by now, is kept. The names sort by time, so the first pair comes first;
    // no " (1)" copy appears. The files leave with the work dir at run end.
    const mineAgain = landed().filter((f) => f.startsWith(base));
    check(mineAgain.length === 4 && JSON.stringify(mineAgain.slice(0, 2)) === JSON.stringify(mine)
      && youtubePair(base, mineAgain.slice(2)),
    `youtube: Save again adds a second pair beside the first, no dedupe copies (found: ${mineAgain.join(", ")})`);
    // the name pins alone would pass if the second save had also rewritten the first
    // pair: the first json is byte for byte what it was, and was not written again
    const againJsonAt = statSync(join(downloads, firstJson)).mtimeMs;
    check(againJsonAt === firstJsonAt && readFileSync(join(downloads, firstJson), "utf8") === firstJsonText,
      `youtube: Save again left the first json untouched (mtime ${firstJsonAt} -> ${againJsonAt})`);
  });

  // ---- youtube, the older A/B: ytd-transcript-segment-renderer segments, and replies
  // without an lc= link, one re-rendered, deduped on author+text — with the tab asking
  // for reduced motion, so the overlay goes without a fade ----
  await scenario("youtube-old", async () => {
    console.log("smoke: youtube save, older page");
    const video = await open(YOUTUBE_WATCH_OLD);
    await cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] }, video.sessionId);
    // any opacity the panel is given is a fade: record it
    await evalIn(video.sessionId, `(() => { window.smokeFaded = false;
      new MutationObserver((ms) => { for (const m of ms) if (m.target.id === "leket-youtube-panel" && m.target.style.opacity === "0") window.smokeFaded = true; })
        .observe(document.documentElement, { subtree: true, attributes: true, attributeFilter: ["style"] }); })()`);
    await clickPopup("Save transcript and comments");
    const overlay = overlayDone(video.sessionId);
    const yp = (await target((s) => s.type === "page" && /\/src\/modules\/youtube\/page\.html\?tab=\d+$/.test(s.url), "the youtube page (with its tab id)")).sessionId;
    await wired(yp, "run", "youtube-old");
    const end = await waitFor(() => evalIn(yp, `(() => { const p = document.getElementById("status");
      return !p.hidden && (p.textContent.startsWith("Saved ") || p.className === "warn") && p.textContent; })()`),
    "the youtube page's end line", 30000).catch(soft((e) => e.message));
    check(end.startsWith("Saved "), `youtube-old: the page saves both files (it said: ${end})`);
    const lines = await overlay;
    check(!!lines && lines[0] === "Transcript: 3 lines.",
      `youtube-old: the overlay's transcript line reports its result and the run ends on Done (${JSON.stringify(lines)})`);
    const gone = await waitFor(() => evalIn(video.sessionId, `!document.getElementById("leket-youtube-panel")`),
      "the overlay to go", 15000).catch(soft(() => false));
    const faded = await evalIn(video.sessionId, "window.smokeFaded");
    check(gone === true && faded === false, `youtube-old: under reduced motion the overlay goes without a fade (gone: ${gone}, faded: ${faded})`);
    const oldPair = landed().filter((f) => f.startsWith(baseName("Smoke test video", "SmokeVid002")));
    const file = youtubePair(baseName("Smoke test video", "SmokeVid002"), oldPair) ? join(downloads, oldPair[0]) : null;
    if (!file) {
      check(false, `youtube-old: the json is on disk (found: ${oldPair.join(", ")})`);
      return;
    }
    const saved = JSON.parse(readFileSync(file, "utf8"));
    check(saved.transcript.length === 3 && saved.transcript[1].time === "0:04" && saved.transcript[1].text === "second line after the chapter heading",
      `youtube-old: the older renderer's 3 transcript rows, stamps kept (${JSON.stringify(saved.transcript)})`);
    const thread = saved.comments.find((c) => c.likes_numeric === 1200);
    check(!!thread && JSON.stringify(thread.replies.map((r) => r.text)) === JSON.stringify(["the first reply", "the second reply"]),
      `youtube-old: a re-rendered reply without an lc= id is kept once (${thread ? JSON.stringify(thread.replies.map((r) => r.text)) : "thread not found"})`);
  });

  // ---- playbooks-deadline: the page's per-book deadline fires for real. The page opens
  // with a smoke-only bookTimeoutMs (4 s), a purchase's Export download trickles forever
  // from the local stall server, and the deadline must cancel and erase it through the
  // page's abortBook -> armUploadWatch.cancel wiring, record the phase, and let the next
  // book still export (id-verified, the guard the deadline's unsure turns on) ----
  await scenario("playbooks-deadline", async () => {
    console.log("smoke: playbooks deadline");
    pbDeadline = true;
    await open(PB_PURCHASES);
    const dlTabId = await extEval(`chrome.tabs.query({ url: ${JSON.stringify(PB_PURCHASES)} }).then((ts) => ts[0].id)`);
    const pageUrl = `${ext.protocol}//${ext.host}/src/modules/playbooks/page.html?tab=${dlTabId}&bookTimeoutMs=4000`;
    const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" });
    const pp = await target((x) => x.targetId === targetId, "the deadline scenario's playbooks page");
    await cdp.send("Page.navigate", { url: pageUrl }, pp.sessionId);
    await wired(pp.sessionId, "run", "playbooks-deadline");
    await evalIn(pp.sessionId, `(() => {
      for (const id of ["kind-upload", "kind-family"]) document.getElementById(id).checked = false;
      document.getElementById("acsm-pace").value = "0";
      document.getElementById("run").click();
      return true;
    })()`);
    // the premise the rest of the scenario stands on: the Export download really started
    // and sits in_progress — without this, a silently-never-started download would make
    // every later check pass vacuously
    // falsy until the entry really sits in_progress: any truthy string (like a
    // diagnostic "absent:0") would resolve the wait on its first poll
    const stallState = await waitFor(() => extEval(`chrome.downloads.search({ url: ${JSON.stringify(PB_STALL_URL)} }).then((items) => (items.length === 1 && items[0].state === "in_progress" ? "in_progress" : false))`),
      "the stall download to sit in_progress", 15000).catch(() => "never appeared");
    if (!check(stallState === "in_progress", `playbooks-deadline: the stall download started and sat in_progress (${stallState})`)) {
      const all = await extEval(`chrome.downloads.search({}).then((items) => items.slice(0, 12).map((i) => [i.url, i.state]))`);
      console.log(`smoke: stall absent — the download manager holds: ${JSON.stringify(all)}`);
      throw new Error("the stall download never started");
    }
    const end = await waitFor(() => evalIn(pp.sessionId, `(() => { const p = document.getElementById("status");
      return !p.hidden && /^(Finished|Stopped)/.test(p.textContent) && [p.className, p.textContent].join(" | "); })()`),
      "the deadline run's end line", 60000);
    check(/^ok \| Finished/.test(end), `playbooks-deadline: the run finishes past the deadline (it said: ${end})`);
    const stalledLeft = await extEval(`chrome.downloads.search({ url: ${JSON.stringify(PB_STALL_URL)} }).then((items) => items.length)`);
    check(stalledLeft === 0, `playbooks-deadline: the stalled download's history entry was erased (search found ${stalledLeft})`);
    const stallFiles = existsSync(join(downloads, "Play Books"))
      ? readdirSync(join(downloads, "Play Books")).filter((f) => !f.endsWith(".crdownload") && f.includes("Deadline Stall")) : [];
    check(stallFiles.length === 0, `playbooks-deadline: no file left behind for the stalled download (${stallFiles.join(", ")})`);
    const spYPath = join(downloads, "Play Books", "Smoke Deadline Next (spY).epub");
    check(existsSync(spYPath) && readFileSync(spYPath, "utf8").includes("smoke deadline epub"),
      "playbooks-deadline: the next book still exports after the stalled one");
    const m = JSON.parse(readFileSync(join(downloads, "Play Books", "playbooks-manifest.json"), "utf8"));
    const spX = m.books.find((b) => b.id === "spX") || {};
    check(spX.status === "failed"
      && /didn't finish within 1 minute \(waiting for the Export download\) — its download was cancelled and the run moved on/.test(spX.error || ""),
      `playbooks-deadline: the record carries the deadline's phase and the real cancellation (status=${spX.status}, error=${spX.error})`);
  }, async () => {
    pbDeadline = false;
    // the deadline run's files must not pollute the playbooks scenario's exact file list
    const folder = join(downloads, "Play Books");
    for (const f of ["Smoke Deadline Next (spY).epub", "playbooks-manifest.json"]) {
      const p = join(folder, f);
      if (existsSync(p)) rmSync(p);
    }
  });

  // ---- playbooks: popup -> the module's page (opened inactive) -> per filter, the tab
  // navigates there and listLibrary lists it ("show all" pressed on the full first page);
  // purchases and family books download their ACSM by URL (EPUB, else PDF; a page in
  // place of an ACSM is discarded), uploads press their own Export — and only an Export
  // labelled in a known language, and only a PDF/EPUB action. A seeded earlier run's
  // hundred books are skipped ----
  await scenario("playbooks", async () => {
    console.log("smoke: playbooks export");
    await open(PB_HOME);
    const seeded = Object.fromEntries(PB_FIRST_100.map(([id, title]) => [id,
      { id, title, author: "Smoke Author", kind: "purchase", format: "acsm-epub", status: "downloaded", at: "2020-01-01T00:00:00.000Z", expiresAt: "2020-01-01T01:00:00.000Z" }]));
    await extEval(`chrome.storage.local.set({ "playbooks.books": ${JSON.stringify(seeded)} }).then(() => true)`);
    const pbPopup = await clickPopup("Export the library");
    const pp = (await target((s) => s.type === "page" && /\/src\/modules\/playbooks\/page\.html\?tab=\d+$/.test(s.url), "the playbooks page (with its tab id)")).sessionId;
    await wired(pp, "run", "playbooks");
    const pbPopupLine = await waitFor(() => evalIn(pbPopup.sessionId,
      `(() => { const p = document.querySelector("#card p:last-child"); return p && !p.hidden && p.textContent && p.textContent !== "Working…" && { t: p.textContent, role: p.getAttribute("role"), warn: p.className === "warn" }; })()`),
    "playbooks popup background-tab notice", 10000).catch(soft((e) => ({ t: e.message, warn: true })));
    check(!pbPopupLine.warn && pbPopupLine.role === "status"
      && /background tab/i.test(pbPopupLine.t) && /switch to it/i.test(pbPopupLine.t) && /keep this Play Books tab in front/i.test(pbPopupLine.t),
    `playbooks: popup stays open with background-tab notice (${JSON.stringify(pbPopupLine)})`);
    // #381 r1: the second opener's button sleeps too — the youtube check alone could not
    // catch the flag being dropped from this module's command
    const pbBtnAsleep = await evalIn(pbPopup.sessionId, `document.querySelector("#card button").disabled`);
    check(pbBtnAsleep === true, `playbooks: the popup's export button sleeps after opening the page (${pbBtnAsleep})`);
    await evalIn(pbPopup.sessionId, "window.close()").catch(() => {});
    await waitFor(async () => !(await cdp.send("Target.getTargets")).targetInfos.some((t) => t.targetId === pbPopup.targetId),
      "the playbooks popup to close", 10000);
    const pbBgNote = await evalIn(pp, `document.getElementById("bg-tab-note")?.textContent || ""`);
    check(/opened behind your Play Books tab on purpose/i.test(pbBgNote) && /throttles background tabs/i.test(pbBgNote),
      `playbooks: page header explains background-tab open (${pbBgNote})`);
    const pageActive = await evalIn(pp, `chrome.tabs.getCurrent().then((t) => String(t && t.active))`);
    check(pageActive === "false", `playbooks: the page opens in the background, leaving the Books tab in front (active: ${pageActive})`);
    const initial = await waitFor(() => evalIn(pp, `(() => { const p = document.getElementById("status"); return !p.hidden && p.textContent; })()`), "playbooks initial status", 5000).catch(() => "");
    check(/100 expired ACSMs/.test(initial || ""), `playbooks: startup status counts expired ACSMs (${initial})`);
    const preRunUi = await evalIn(pp, `(() => {
      const c = document.getElementById("multi-download-callout");
      const pace = document.getElementById("acsm-pace");
      return {
        callout: c && c.getClientRects().length > 0 ? c.textContent : "",
        paceDefault: pace ? pace.value : null,
      };
    })()`);
    check(/Automatic downloads/.test(preRunUi.callout) && /multiple downloads/i.test(preRunUi.callout),
      `playbooks: upfront multi-download callout is visible (${preRunUi.callout.slice(0, 80)})`);
    check(preRunUi.paceDefault === "12", `playbooks: ACSM pace defaults to 12s (${preRunUi.paceDefault})`);
    await evalIn(pp, `(() => {
      document.getElementById("acsm-pace").value = "-1";
      document.getElementById("run").click();
      return true;
    })()`);
    const badPaceStatus = await waitFor(() => evalIn(pp, `(() => { const p = document.getElementById("status");
      return !p.hidden && p.className === "warn" && /Pause .* after each \.acsm download/.test(p.textContent) && [p.className, p.textContent].join(" | "); })()`),
    "playbooks invalid pace warning", 5000).catch(soft((e) => e.message));
    check(/^warn \| .*Pause … seconds after each \.acsm download/.test(badPaceStatus || ""),
      `playbooks: invalid ACSM pace warns instead of starting (${badPaceStatus})`);
    await evalIn(pp, `(() => {
      document.getElementById("acsm-pace").value = "12";
      document.getElementById("status").textContent = "";
      document.getElementById("run").click();
      return true;
    })()`);
    const end = await waitFor(() => evalIn(pp, `(() => { const p = document.getElementById("status");
      return !p.hidden && /^(Finished|Stopped)/.test(p.textContent) && [p.className, p.textContent].join(" | "); })()`),
    "the playbooks page's end line", 90000).catch(soft((e) => e.message));
    check(/^ok \| Finished\./.test(end), `playbooks: the run finishes (it said: ${end})`);
    const folder = join(downloads, "Play Books");
    const files = existsSync(folder) ? readdirSync(folder).filter((f) => !f.endsWith(".crdownload")).sort() : [];
    const want = ["Smoke Family One (sf1).acsm", "Smoke Purchase A (spA).acsm", "Smoke Purchase ACSM Plain (spP).epub", "Smoke Purchase B (spB).acsm",
      "Smoke Purchase Export ACSM (spE).acsm", "Smoke Purchase Grace (spG).epub", "Smoke Purchase Mismatch (spM).epub",
      "Smoke Purchase Plain (spD).epub",
      "Smoke Upload Four (su4).epub", "Smoke Upload One (su1).pdf", "playbooks-manifest.json"];
    check(JSON.stringify(files) === JSON.stringify(want),
      `playbooks: one file per saved book plus the manifest, the pages in place of an ACSM gone (found: ${files.join(", ")})`);
    const spB = join(folder, "Smoke Purchase B (spB).acsm");
    check(existsSync(spB) && readFileSync(spB, "utf8").includes("smoke-pdf"), "playbooks: a book whose EPUB answers with a page saves its PDF ACSM");
    const spG = join(folder, "Smoke Purchase Grace (spG).epub");
    check(existsSync(spG) && readFileSync(spG, "utf8").includes("smoke grace epub"), "playbooks: a download starting during the post-navigation grace window is captured and the tab recovers");
    const spM = join(folder, "Smoke Purchase Mismatch (spM).epub");
    check(existsSync(spM) && readFileSync(spM, "utf8").includes("right spM content") && !readFileSync(spM, "utf8").includes("wrong book"),
      "playbooks: a mismatched ?id= download is refused and the matching ?id= download is claimed");
    const spD = join(folder, "Smoke Purchase Plain (spD).epub");
    check(existsSync(spD) && readFileSync(spD, "utf8").includes("smoke plain epub"), "playbooks: a DRM-free purchase (404 ACSM) falls back to Export UI and saves a plain EPUB");
    const spE = join(folder, "Smoke Purchase Export ACSM (spE).acsm");
    check(existsSync(spE) && readFileSync(spE, "utf8").includes("smoke-export-acsm"),
      "playbooks: a purchase whose direct ACSM URLs 404 yet Export dialog serves ADEPT XML saves as .acsm");
    check(!requested.includes(SMOKE_PB_TRAP), "playbooks: nothing outside Export was pressed (no Delete, no unknown-language item, no non-PDF action, no plain dialog button)");
    check(requested.includes(pbAcsm("spC", "epub", "Smoke Purchase C")) && requested.includes(pbAcsm("spC", "pdf", "Smoke Purchase C")),
      "playbooks: a book whose EPUB answers with a page is asked for its PDF too");
    check(!requested.some((u) => /books\/download\/.*[?&]id=spd/.test(u)), "playbooks: the earlier run's hundred books are skipped");
    check([PB_PURCHASES, PB_UPLOADS, PB_FAMILY].every((u) => requested.includes(u)), "playbooks: the run visits each filter");
    const mfile = join(folder, "playbooks-manifest.json");
    if (!existsSync(mfile)) {
      check(false, "playbooks: the manifest is on disk (missing)");
      return;
    }
    const m = JSON.parse(readFileSync(mfile, "utf8"));
    const extVer = JSON.parse(readFileSync(join(ROOT, "manifest.json"), "utf8")).version;
    check(m.version === extVer && m.last_run_settings && m.last_run_settings.acsm_pause_ms === 12000 && m.last_run_settings.redownload_expired === false && m.last_run_settings.pause_fallbacks === 0,
      `playbooks: manifest records extension version and last run settings (v=${m.version}, last_run_settings=${JSON.stringify(m.last_run_settings)})`);
    const row = (id) => m.books.find((b) => b.id === id) || {};
    // a failed row carries its error, so an unexpected failure says why in the log
    const spP = join(folder, "Smoke Purchase ACSM Plain (spP).epub");
    check(existsSync(spP) && readFileSync(spP, "utf8").includes("PK smoke acsm-plain epub"), "playbooks: an ACSM slot that answers with the DRM-free EPUB itself saves it directly (TASK-102)");
    const got = ["spA", "spB", "spC", "spF", "spG", "spM", "spD", "spE", "spP", "su1", "su2", "su3", "su4", "sf1"].map((id) => `${id}:${row(id).status}/${row(id).format}`).join(" ");
    const why = ["su1", "su4", "spA", "spB", "spG", "spM", "spD", "spE", "spP", "sf1"].filter((id) => row(id).status === "failed").map((id) => `${id}: ${row(id).error}`).join("; ");
    check(got === "spA:downloaded/acsm-epub spB:downloaded/acsm-pdf spC:no-export/null spF:failed/null spG:downloaded/epub spM:downloaded/epub spD:downloaded/epub spE:downloaded/acsm-epub spP:downloaded/epub su1:downloaded/pdf su2:failed/null su3:failed/null su4:downloaded/epub sf1:downloaded/acsm-epub",
      `playbooks: the manifest records each book's outcome (${got})${why ? ` — ${why}` : ""}`);
    check(m.counts.total === 114 && row("spA").title === "Smoke Purchase A" && row("spA").author === "Smoke Author" && row("spA").kind === "purchase" && row("spD").kind === "plain" && row("spP").kind === "plain" && row("spE").kind === "purchase" && row("su1").kind === "upload" && row("sf1").kind === "family",
      `playbooks: the manifest has every book with its title, author and kind (${m.counts.total} books, spA.kind=${row("spA").kind})`);
    check(/Export opened another page \(outside Play Books\) instead of starting a download/.test(row("spF").error || "") && !/secret/.test(row("spF").error || ""),
      `playbooks: Export tab navigation to non-permitted host is detected, reported cleanly without query, and recovered so spD/spE/uploads succeed (${row("spF").error})`);
    check(requested.filter((u) => u === pbAcsm("spA", "epub", "Smoke Purchase A")).length === 1,
      "playbooks: shared purchase spA listed under family is deduplicated and not re-downloaded");
    check(/language Leket knows/.test(row("su2").error || "") && /no PDF or EPUB/.test(row("su3").error || ""),
      `playbooks: the refused uploads say why (${row("su2").error} / ${row("su3").error})`);
    check(/^epub: Play Books answered with no ACSM \(text\/html.*; pdf: Play Books answered with no ACSM \(text\/html/.test(row("spC").error || ""),
      `playbooks: a book with neither ACSM says what came back instead (${row("spC").error})`);
    check(/Listed 109 purchases, 4 uploads, 2 family-shared books \(1 also in an earlier filter\)\./.test(end || ""), `playbooks: the end line says how many books each filter listed and notes overlap (${end})`);
    check(row("spA").expiresAt === ACSM_EXPIRES && row("spB").expiresAt === ACSM_EXPIRES && row("sf1").expiresAt === ACSM_EXPIRES && row("spD").expiresAt === undefined && row("spP").expiresAt === undefined && row("spE").expiresAt === undefined && row("su1").expiresAt === undefined,
      `playbooks: expiresAt is recorded on direct acsm-* rows only (spA=${row("spA").expiresAt}, spE=${row("spE").expiresAt}, spD=${row("spD").expiresAt})`);

    // opt-in re-download of expired ACSMs: mark only spA expired (keep spB, spd* fresh and spD plain)
    const rerunState = Object.fromEntries(m.books.map((b) => [b.id, { ...b }]));
    for (const [id] of PB_FIRST_100) rerunState[id].expiresAt = ACSM_EXPIRES;
    rerunState.spA.expiresAt = "2020-01-01T00:00:00.000Z";
    rerunState.spC = { id: "spC", title: "Smoke Purchase C", author: "Smoke Author", kind: "plain", source: "purchase", format: "epub", status: "downloaded", at: "2020-01-01T00:00:00.000Z" };
    rerunState.spF = { id: "spF", title: "Smoke Purchase Nav", author: "Smoke Author", kind: "plain", source: "purchase", format: "epub", status: "downloaded", at: "2020-01-01T00:00:00.000Z" };
    await extEval(`chrome.storage.local.set({ "playbooks.books": ${JSON.stringify(rerunState)} }).then(() => true)`);
    const reqMark = requested.length;
    await evalIn(pp, `(() => {
      document.getElementById("kind-upload").checked = false;
      document.getElementById("kind-family").checked = false;
      document.getElementById("redownload-expired").checked = true;
      document.getElementById("status").textContent = "";
      document.getElementById("run").click();
      return true;
    })()`);
    const end2 = await waitFor(() => evalIn(pp, `(() => { const p = document.getElementById("status");
      return !p.hidden && /^(Finished|Stopped)/.test(p.textContent) && [p.className, p.textContent].join(" | "); })()`),
    "the playbooks re-download end line", 60000).catch(soft((e) => e.message));
    const rerunReqs = requested.slice(reqMark);
    check(/^ok \| Finished\. This run: 1 book saved, 108 already done\./.test(end2 || ""),
      `playbooks: opt-in re-download refreshes only the expired ACSM (it said: ${end2})`);
    check(rerunReqs.includes(pbAcsm("spA", "epub", "Smoke Purchase A"))
      && !rerunReqs.some((u) => /[?&]id=(spB|spD|spE|spP|spd)/.test(u)),
      "playbooks: opt-in re-download fetched spA and skipped unexpired/plain/recent-export books");
    const m2 = JSON.parse(readFileSync(mfile, "utf8"));
    const spA2 = m2.books.find((b) => b.id === "spA") || {};
    check(spA2.expiresAt === ACSM_EXPIRES, `playbooks: refreshed manifest carries new expiresAt (${spA2.expiresAt})`);
    check(m2.version === extVer && m2.last_run_settings && m2.last_run_settings.redownload_expired === true,
      `playbooks: rerun manifest records redownload_expired=true (${JSON.stringify(m2.last_run_settings)})`);

    // real wall-clock ACSM pacing probe (no leket-poll-ms cap): 2 s pace between spA and spB
    pbUncapped = true;
    await extEval(`chrome.storage.local.remove("playbooks.books").then(() => true)`);
    const paceMark = requestedAt.length;
    await evalIn(pp, `(() => {
      document.getElementById("kind-upload").checked = false;
      document.getElementById("kind-family").checked = false;
      document.getElementById("redownload-expired").checked = false;
      document.getElementById("acsm-pace").value = "2";
      document.getElementById("status").textContent = "";
      document.getElementById("run").click();
      return true;
    })()`);
    const endPace = await waitFor(() => evalIn(pp, `(() => { const p = document.getElementById("status");
      return !p.hidden && /^(Finished|Stopped)/.test(p.textContent) && [p.className, p.textContent].join(" | "); })()`),
    "the playbooks paced run end line", 30000).catch(soft((e) => e.message));
    const paceReqs = requestedAt.slice(paceMark);
    const tA = (paceReqs.find((r) => r.url === pbAcsm("spA", "epub", "Smoke Purchase A")) || {}).at;
    const tB = (paceReqs.find((r) => r.url === pbAcsm("spB", "epub", "Smoke Purchase B")) || {}).at;
    const gapMs = tA && tB ? tB - tA : -1;
    check(/^ok \| Finished\./.test(endPace || "") && gapMs >= 1800,
      `playbooks: real uncapped ACSM run enforces configured 2s wall-clock gap between consecutive ACSMs (gap=${gapMs}ms, end=${endPace})`);

    // injected-pause fallback probe: force chrome.scripting.executeScript to reject for
    // pauseInTab and verify page.js falls back to the local wall-clock timer and records
    // pause_fallbacks >= 1 in playbooks-manifest.json
    await extEval(`chrome.storage.local.remove("playbooks.books").then(() => true)`);
    const fbMark = requestedAt.length;
    const hooked = await evalIn(pp, `(() => {
      window.__origExec = chrome.scripting.executeScript.bind(chrome.scripting);
      window.__pauseInjectFails = 0;
      chrome.scripting.executeScript = (opts) => {
        if (opts && opts.func && opts.func.name === "pauseInTab") {
          window.__pauseInjectFails += 1;
          return Promise.reject(new Error("smoke: simulated pauseInTab inject failure"));
        }
        return window.__origExec(opts);
      };
      document.getElementById("acsm-pace").value = "2";
      document.getElementById("status").textContent = "";
      document.getElementById("run").click();
      return chrome.scripting.executeScript !== window.__origExec;
    })()`);
    const endFb = await waitFor(() => evalIn(pp, `(() => { const p = document.getElementById("status");
      return !p.hidden && /^(Finished|Stopped)/.test(p.textContent) && [p.className, p.textContent].join(" | "); })()`),
    "the playbooks fallback-paced run end line", 30000).catch(soft((e) => e.message));
    const fbFails = await evalIn(pp, `(() => {
      if (window.__origExec) chrome.scripting.executeScript = window.__origExec;
      return window.__pauseInjectFails || 0;
    })()`);
    const fbReqs = requestedAt.slice(fbMark);
    const fbA = (fbReqs.find((r) => r.url === pbAcsm("spA", "epub", "Smoke Purchase A")) || {}).at;
    const fbB = (fbReqs.find((r) => r.url === pbAcsm("spB", "epub", "Smoke Purchase B")) || {}).at;
    const fbGapMs = fbA && fbB ? fbB - fbA : -1;
    const mFb = existsSync(mfile) ? JSON.parse(readFileSync(mfile, "utf8")) : {};
    check(hooked && fbFails >= 1 && /^ok \| Finished\./.test(endFb || "") && fbGapMs >= 1800
      && mFb.last_run_settings && mFb.last_run_settings.pause_fallbacks >= 1,
    `playbooks: rejected pauseInTab falls back to local 2s wall-clock timer and records pause_fallbacks (hooked=${hooked}, fails=${fbFails}, gap=${fbGapMs}ms, pause_fallbacks=${mFb.last_run_settings?.pause_fallbacks}, end=${endFb})`);

    // Stop interrupts an active 60s ACSM pause instead of waiting out the full pace
    await extEval(`chrome.storage.local.remove("playbooks.books").then(() => true)`);
    await evalIn(pp, `(() => {
      document.getElementById("acsm-pace").value = "60";
      document.getElementById("status").textContent = "";
      document.getElementById("run").click();
      return true;
    })()`);
    const waitingLine = await waitFor(() => evalIn(pp, `(() => { const p = document.getElementById("status");
      return !p.hidden && /waiting 60s before the next book/.test(p.textContent) && p.textContent; })()`),
    "playbooks waiting 60s status", 15000).catch(soft((e) => e.message));
    check(/— saved; 1 saved this run — waiting 60s before the next book/.test(waitingLine || ""),
      `playbooks: status line reports running tally and active 60s ACSM pause (${waitingLine})`);
    const stopClickedAt = Date.now();
    await evalIn(pp, `document.getElementById("stop").click(), true`);
    const endStop = await waitFor(() => evalIn(pp, `(() => { const p = document.getElementById("status");
      return !p.hidden && /^Stopped\./.test(p.textContent) && [p.className, p.textContent].join(" | "); })()`),
    "playbooks stopped end line", 10000).catch(soft((e) => e.message));
    const stopElapsed = Date.now() - stopClickedAt;
    check(/Stopped\. This run: 1 book saved\./.test(endStop || "") && stopElapsed < 5000,
      `playbooks: Stop cuts an active 60s ACSM pause short (elapsed=${stopElapsed}ms, end=${endStop})`);
  }, async () => {
    pbUncapped = false;
    await extEval(`chrome.storage.local.remove("playbooks.books").then(() => true)`);
  });

  // ---- youtube, the tab moves to another video while the driver waits for a
  // transcript section: the overlay says the transcript was not read (not that the
  // video has none), the run stops, and nothing is saved ----
  await scenario("youtube-moves", async () => {
    console.log("smoke: youtube save, the tab moves mid-run");
    const video = await open(YOUTUBE_WATCH_MOVES);
    await clickPopup("Save transcript and comments");
    const overlay = overlayDone(video.sessionId, "^Stopped: ");
    const yp = (await target((s) => s.type === "page" && /\/src\/modules\/youtube\/page\.html\?tab=\d+$/.test(s.url), "the youtube page (with its tab id)")).sessionId;
    await wired(yp, "run", "youtube-moves");
    // an in-site navigation, as autoplay or a clicked recommendation makes it
    await waitFor(() => evalIn(video.sessionId, `(() => { const p = document.getElementById("leket-youtube-panel");
      return !!p && p.textContent.includes("Opening the transcript"); })()`), "the overlay's transcript line", 15000);
    await evalIn(video.sessionId, `history.pushState(null, "", "/watch?v=SmokeVid004")`);
    const end = await waitFor(() => evalIn(yp, `(() => { const p = document.getElementById("status");
      return !p.hidden && (p.textContent.startsWith("Saved ") || p.className === "warn") && p.textContent; })()`),
    "the youtube page's end line", 30000).catch(soft((e) => e.message));
    check(end.startsWith("The YouTube tab moved to another video"), `youtube-moves: the page says the tab moved and saved nothing (it said: ${end})`);
    const lines = await overlay;
    check(JSON.stringify(lines) === JSON.stringify(["Transcript: not read (the save stopped).", "Stopped: the tab moved to another video."]),
      `youtube-moves: the overlay says the transcript was not read, then why the run stopped, and narrates no phase it skipped (${JSON.stringify(lines)})`);
    const mine = landed().filter((f) => f.startsWith(baseName("Smoke test video", "SmokeVid003")));
    check(mine.length === 0, `youtube-moves: no file saved (found: ${mine.join(", ")})`);
  });

  // ---- youtube, a second save starts on the same watch tab while the first is still
  // waiting for the transcript section: run 1 stops as superseded without touching run 2's
  // overlay or saving anything, and run 2 completes cleanly once the section arrives ----
  await scenario("youtube-superseded", async () => {
    console.log("smoke: youtube save, superseded mid-run");
    const video = await open(YOUTUBE_WATCH_SUPERSEDED);
    const p1 = await clickPopup("Save transcript and comments");
    const yp1Target = await target((s) => s.type === "page" && /\/src\/modules\/youtube\/page\.html\?tab=\d+$/.test(s.url), "the first youtube page (with its tab id)");
    const yp1 = yp1Target.sessionId;
    await wired(yp1, "run", "youtube-superseded (run 1)");
    await waitFor(() => evalIn(video.sessionId, `(() => { const p = document.getElementById("leket-youtube-panel");
      return !!p && p.textContent.includes("Opening the transcript"); })()`), "run 1's overlay transcript line", 15000);
    // the first popup stays open with its background-tab notice; close it so a second
    // popup launch matches the same video tab and starts run 2
    const p1Notice = await waitFor(() => evalIn(p1.sessionId,
      `(() => { const p = document.querySelector("#card p:last-child"); return p && !p.hidden && p.textContent && p.textContent !== "Working…" && p.textContent; })()`),
    "first youtube popup notice", 10000).catch(soft((e) => e.message));
    check(/background tab/i.test(p1Notice || ""), `youtube-superseded: first popup stays open with notice (${p1Notice})`);
    await evalIn(p1.sessionId, "window.close()").catch(() => {});
    await waitFor(async () => !(await cdp.send("Target.getTargets")).targetInfos.some((t) => t.targetId === p1.targetId),
      "the first popup to close", 10000);
    // defensive: open() has already activated the watch tab — no launch requires this.
    // The call itself only throws if the target is gone; it re-asserts the precondition,
    // and a real activation problem shows later (clickPopup, the second-page wait)
    await cdp.send("Target.activateTarget", { targetId: video.targetId });
    await clickPopup("Save transcript and comments");
    const yp2Target = await target((s) => s.type === "page" && s.targetId !== yp1Target.targetId
      && s.url === yp1Target.url, "the second youtube page (for the same tab)");
    const yp2 = yp2Target.sessionId;
    await wired(yp2, "run", "youtube-superseded (run 2)");
    const ytEnd = (sessionId, what) => waitFor(() => evalIn(sessionId, `(() => { const p = document.getElementById("status");
      return !p.hidden && (p.textContent.startsWith("Saved ") || p.className === "warn") && { t: p.textContent, cls: p.className }; })()`),
    what, 30000).catch(soft((e) => ({ t: e.message, cls: "" })));
    const end1 = await ytEnd(yp1, "the first youtube page's superseded end line");
    check(end1.t.startsWith("A newer save took over the YouTube tab") && end1.cls === "warn",
      `youtube-superseded: run 1 reports it was superseded and saved nothing (it said: ${end1.t} [${end1.cls}])`);
    // a real regression guard for run 2's log reset on takeover: run 1's transcript line
    // gets its final text on the aborted path (driver.js) with no owned() check on that
    // write, so only run 2's replaceChildren() keeps the stale line out of run 2's overlay —
    // that is what the lines assertion pins. The opacity/transition halves are documentary
    // only: the superseded path skips every later say() and returns before fadeOut(), so
    // run 1 never touches the panel's inline styles and a fade-reset regression would not
    // fail here (the owned() checks in say()/fadeOut() are not exercised either)
    const midPanel = await evalIn(video.sessionId, `(() => {
      const panel = document.getElementById("leket-youtube-panel");
      const log = panel && panel.querySelector('[role="status"]');
      return panel && log ? { lines: [...log.children].map((c) => c.textContent), opacity: panel.style.opacity, transition: panel.style.transition } : null; })()`);
    check(!!midPanel && JSON.stringify(midPanel.lines) === JSON.stringify(["Opening the transcript…"])
      && midPanel.opacity === "" && midPanel.transition === "",
      `youtube-superseded: superseded run 1 left run 2's overlay clean and unfading (${JSON.stringify(midPanel)})`);
    const base = baseName("Smoke test video", "SmokeVid005");
    // a single instant snapshot by design: a save that slipped through asynchronously is
    // still caught by the later aggregate checks (run 2's download count and the landed list)
    const run1Downloads = await extEval(`chrome.downloads.search({ filenameRegex: ${JSON.stringify(base)} }).then((d) => d.length)`);
    check(run1Downloads === 0 && landed().filter((f) => f.startsWith(base)).length === 0,
      `youtube-superseded: run 1 started no downloads and landed no files (${run1Downloads} in Chrome's list)`);
    // now restore the transcript section so run 2 finishes cleanly and saves both files
    const overlay2 = overlayDone(video.sessionId);
    await evalIn(video.sessionId, "window.__restoreTranscript()");
    const end2 = await ytEnd(yp2, "the second youtube page's end line");
    check(end2.t.startsWith("Saved ") && end2.cls === "ok",
      `youtube-superseded: run 2 finishes and saves both files (it said: ${end2.t} [${end2.cls}])`);
    const lines2 = await overlay2;
    check(!!lines2 && lines2[0] === "Transcript: 3 lines." && lines2.every((l) => !l.includes("Stopped") && !l.includes("not read")),
      `youtube-superseded: run 2's overlay ends cleanly with no leaked run-1 lines (${JSON.stringify(lines2)})`);
    const run2Downloads = await extEval(`chrome.downloads.search({ filenameRegex: ${JSON.stringify(base)} }).then((d) => d.length)`);
    const mine = landed().filter((f) => f.startsWith(base));
    check(run2Downloads === 2 && youtubePair(base, mine),
      `youtube-superseded: run 2 landed ${base}-<date>-<time>Z.json and .md cleanly (${run2Downloads} downloads; found: ${mine.join(", ")})`);
    if (youtubePair(base, mine)) {
      const saved = JSON.parse(readFileSync(join(downloads, mine[0]), "utf8"));
      check(saved.transcript.length === 3 && saved.comments.length === 5,
        `youtube-superseded: run 2's json holds 3 transcript rows and 5 comments (${saved.transcript.length} / ${saved.comments.length})`);
    }
  });

  // ---- replika: popup -> the module's page -> the localStorage probe on the matched tab,
  // a scripted history socket (three batches, the picture's raw link inside), the diary
  // and memories on both hosts, both pictures saved through the S3 permission, and one
  // voice clip whose host the manifest has no permission for: served, but refused, so it
  // must come out not captured ----
  await scenario("replika", async () => {
    console.log("smoke: replika save");
    await open(REPLIKA_HOME);
    await clickPopup("Save everything");
    const rp = (await target((s) => s.type === "page" && /\/src\/modules\/replika\/page\.html\?tab=\d+$/.test(s.url), "the replika page (with its tab id)")).sessionId;
    await wired(rp, "replika-run", "replika");
    // the harness's CDP interception covers HTTP but not a WebSocket handshake, so the
    // page's WebSocket is swapped for a fake before the click (page.js reads the global
    // at click time): batch 1 newest-first with the picture message, batch 2 one older
    // message, batch 3 empty to end it
    const swapped = await evalIn(rp, `(() => {
      const batches = [
        [
          { id: "sm1", content: { type: "text", text: "hello from Echo" }, meta: { nature: "Robot", timestamp: "2026-03-03T10:00:00Z" } },
          { id: "sm2", content: { type: "text", text: "hello from Ada" }, meta: { nature: "Customer", timestamp: "2026-03-02T10:00:00Z" } },
          { id: "sm3", content: { type: "images", text: "https://images.example.org/raw.png" }, meta: { nature: "Robot", timestamp: "2026-03-01T10:00:00Z" } },
          { id: "sm4", content: { type: "voice_message", text: "", voice_message_url: "https://images.example.org/voice-raw.mp3" }, meta: { nature: "Robot", timestamp: "2026-03-01T09:00:00Z" } },
          { id: "sm5", content: { type: "images", text: ${JSON.stringify(SMOKE_REPLIKA_STRAY_RAW)} }, meta: { nature: "Robot", timestamp: "2026-03-01T08:00:00Z" } },
          { id: "sm6", content: { type: "images", text: ${JSON.stringify(SMOKE_REPLIKA_MOVED_RAW)} }, meta: { nature: "Robot", timestamp: "2026-03-01T07:00:00Z" } },
          { id: "sm7", content: { type: "images", text: ${JSON.stringify(SMOKE_REPLIKA_BIG_RAW)} }, meta: { nature: "Robot", timestamp: "2026-03-01T06:00:00Z" } },
        ],
        [
          { id: "sm0", content: { type: "text", text: "oldest" }, meta: { nature: "Customer", timestamp: "2026-02-28T10:00:00Z" } },
        ],
        [],
      ];
      class FakeSocket {
        constructor(url) { globalThis.smokeReplikaSocketUrl = url; this.listeners = {}; }
        send(text) {
          const n = (globalThis.smokeReplikaSends = (globalThis.smokeReplikaSends || 0) + 1);
          const batch = batches[Math.min(n - 1, batches.length - 1)];
          setTimeout(() => {
            const frame = { data: JSON.stringify({ event_name: "history", payload: { messages: batch } }) };
            if (this.onmessage) this.onmessage(frame);
            for (const f of this.listeners.message || []) f(frame);
          }, 0);
        }
        addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
        close() {}
      }
      globalThis.WebSocket = FakeSocket;
      return true; })()`);
    check(swapped === true, "replika: the page's WebSocket is swapped for the scripted fake");
    // the page reads this as its between-media pause and its refused-file retry gap:
    // the synthetic hosts answer instantly, so both pace at 20ms instead of ~1s
    await evalIn(rp, `globalThis.__leketSmokePauseMs = 20, true`);
    await evalIn(rp, `document.getElementById("replika-run").click(), true`);
    const end = await waitFor(() => evalIn(rp, `(() => { const p = document.getElementById("replika-status"); const t = p.hidden ? "" : p.textContent;
      return (t.startsWith("Saved replika-") || p.className === "warn") && { t, cls: p.className,
        fails: [...document.getElementById("replika-problems").children].map((li) => li.textContent) }; })()`),
    "the replika page's end line", 90000).catch(soft((e) => ({ t: e.message, fails: [] })));
    check(/^Saved replika-\d{4}-\d{2}-\d{2}-\d{6}\.zip: 8 messages, 2 diary entries, 3 memories, 2 pictures and voice clips \(4 items not saved\)$/.test(end.t) && end.cls === "warn",
      `replika: the end line names the file and the counts, both pictures (chat and diary) saved, the refused voice clip, the stray, the moved and the oversized picture not (it said: ${end.t} [${end.cls}])`);
    // reasons in the order they first appear, the oldest message first
    check(JSON.stringify(end.fails) === JSON.stringify([
      "1 item not saved: the file is over 50 MB",
      "2 items not saved: the file host refused or failed",
      "1 item not saved: the picture's link points outside Replika's picture storage",
      "Fields Leket didn't save (diary list): diary_entry_id, image_count, read",
      "Fields Leket didn't save (diary): entries[].diary_id, entries[].read, entries[].image_count"]),
      `replika: the problems list names the oversized picture, the refused voice clip and moved picture, the stray picture, then the unsaved-field lines (${JSON.stringify(end.fails)})`);
    const zipName = landed().find((f) => /^replika-\d{4}-\d{2}-\d{2}-\d{6}\.zip$/.test(f));
    if (check(zipName, `replika: a replika-….zip landed (${landed().filter((f) => f.startsWith("replika-")).join(", ") || "none"})`)) {
      const info = JSON.parse(execFileSync("python3", ["-I", "-c",
        "import json,sys,zipfile\nz = zipfile.ZipFile(sys.argv[1])\nprint(json.dumps({n: z.read(n).decode('utf-8', 'replace') for n in z.namelist()}))",
        join(downloads, zipName)], { encoding: "utf8" }));
      const data = JSON.parse(info["data.json"]);
      check(data.counts.messages === 8 && data.counts.diary === 2 && data.counts.memories === 3,
        `replika: the zip's data.json counts 8 messages, 2 diary entries, 3 memories (${JSON.stringify(data.counts)})`);
      const clip = data.messages.find((m) => m.kind === "voice_message");
      check(clip && clip.not_captured === "the file host refused or failed" && !clip.media,
        `replika: the voice clip on an unpermitted host is marked not captured, its link unwritten (${JSON.stringify(clip)})`);
      check(data.status.chat === "complete" && data.status.diary === "complete" && data.status.memories === "complete",
        `replika: chat, diary and memories are complete (${JSON.stringify(data.status)})`);
      // a signed link on the permitted S3 host but outside Replika's bucket is refused by
      // Leket's own check and never requested; a picture link that redirects is not followed
      const stray = data.messages.find((m) => m.id === "sm5");
      check(stray && stray.not_captured === "the picture's link points outside Replika's picture storage" && !stray.media
        && !requested.some((u) => u.includes("someone-elses-bucket")),
        `replika: the picture signed into another bucket is marked not captured and never requested (${JSON.stringify(stray)})`);
      const moved = data.messages.find((m) => m.id === "sm6");
      check(moved && moved.not_captured === "the file host refused or failed" && !moved.media
        && requested.includes(SMOKE_REPLIKA_MOVED) && !requested.includes(SMOKE_REPLIKA_MOVED_TO),
        `replika: the picture whose link redirects is requested, not followed, and marked not captured (${JSON.stringify(moved)})`);
      // a picture that declares more than 50 MB is refused on its length, asked for once
      const big = data.messages.find((m) => m.id === "sm7");
      check(big && big.not_captured === "the file is over 50 MB" && !big.media
        && requested.filter((u) => u === SMOKE_REPLIKA_BIG).length === 1,
        `replika: the picture over the size cap is asked for once and marked not captured (${JSON.stringify(big)}, asked ${requested.filter((u) => u === SMOKE_REPLIKA_BIG).length}x)`);
      const pic = data.messages.find((m) => m.id === "sm3");
      const pngIn = (path) => typeof path === "string" && path.startsWith("media/") && info[path] !== undefined && info[path].includes("PNG");
      check(pic && !pic.not_captured && pngIn(pic.media) && !pic.text,
        `replika: the chat picture landed in media/ as a PNG, its raw link unwritten (${JSON.stringify(pic)})`);
      const diaryPic = data.diary.flatMap((d) => d.entries.flatMap((e) => e.images))[0];
      check(diaryPic && !diaryPic.not_captured && pngIn(diaryPic.media) && !diaryPic.url
        && data.diary.map((d) => d.date).join() === "2026-02-01,2026-02-02" && data.diary[1].title === "Another day",
        `replika: the diary's two days are read by date, and its picture landed in media/ as a PNG, its raw link unwritten (${JSON.stringify(data.diary)})`);
      check(info["index.html"].includes("Ada") && info["index.html"].includes("Echo"),
        "replika: index.html names Ada and Echo");
      const blob = JSON.stringify(info);
      for (const secret of ["smoke-token", "smoke-device", "smoke-user", "replika-content-images", "smoke-sig", "raw.png", "diary-raw.png", "voice-raw", "someone-elses-bucket", "stray.png", "stray-raw", "moved.png", "moved-to", "moved-raw", "big.png", "big-raw"]) {
        check(!blob.includes(secret), `replika: no file in the zip contains ${secret}`);
      }
      const socketUrl = await evalIn(rp, "globalThis.smokeReplikaSocketUrl");
      check(socketUrl === "wss://ws.replika.com/v17", `replika: the fake socket was opened on the history URL (${socketUrl})`);
      check(requested.includes(REPLIKA_MEM_14),
        "replika: the my.replika.ai memory endpoint was requested (the second host's permission works)");
      check(requested.includes(REPLIKA_MEM_15) && requested.includes("https://my.replika.com/api/mobile/1.5/diaries/2026-02-01"),
        "replika: the v1.5 memory and a diary day were requested on my.replika.com");
    }
  });

  // ---- messenger: popup -> worker injects bridge (isolated) + read.js & collector.js (MAIN) ->
  // panel mounts -> bridge -> export tab builds zip (json, md, messenger-media/*.jpg) ----
  await scenario("messenger", async () => {
    console.log("smoke: messenger save");
    const thread = await open("https://www.messenger.com/e2ee/t/123");
    const launcher = await clickPopup("Save this conversation");
    const launched = await waitFor(async () => {
      if (!(await cdp.send("Target.getTargets")).targetInfos.some((t) => t.targetId === launcher.targetId)) return "closed";
      const warn = await evalIn(launcher.sessionId, `document.querySelector("#card p.warn")?.textContent || ""`).catch(() => "");
      return warn && `warned: ${warn}`;
    }, "the popup to close (launched) or warn", 30000).catch(soft((e) => e.message));
    check(launched === "closed", `messenger: the popup launches the save (${launched})`);

    const mounted = await waitFor(
      () => evalIn(thread.sessionId, `Boolean(document.getElementById("leket-messenger-panel") && window.LeketMessengerRead)`),
      "the collector's #leket-messenger-panel on the Messenger tab",
    ).catch(soft(() => false));
    check(mounted === true, "messenger: #leket-messenger-panel mounted (MAIN-world read.js + collector.js injected)");

    await waitFor(
      () => evalIn(thread.sessionId, `document.documentElement.dataset.leketMessengerBridge === "1"`),
      "the bridge mark on the Messenger tab",
    );

    const mediaFile = "2026-11-15_m1_1.jpg";
    const jpegBytes = [0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0xff, 0xd9];
    const messengerExport = {
      leket: "messenger",
      version: 1,
      host: "www.messenger.com",
      thread_id: "123",
      url: "https://www.messenger.com/e2ee/t/123",
      title: "Synthetic Thread",
      saved_at: "2026-11-15T12:00:00.000Z",
      time_zone: "UTC",
      count: 2,
      senders: { "1": "Sender A", "2": "Sender B" },
      group_warning: false,
      media_not_captured: [],
      messages: [
        {
          id: "m1",
          time: "2026-11-15T10:00:00.000Z",
          sender_id: "1",
          sender: "Sender A",
          outgoing: true,
          text: "first synthetic message",
          unsent: false,
          edited: false,
          reply_to: null,
          kinds: ["text", "media"],
          link: null,
          media: [{ file: mediaFile, kind: "photo", mime: "image/jpeg", width: 200, height: 200, bytes: jpegBytes.length, duration_s: null }],
        },
        {
          id: "m2",
          time: "2026-11-15T10:01:00.000Z",
          sender_id: "2",
          sender: "Sender B",
          outgoing: false,
          text: "second synthetic message",
          unsent: false,
          edited: false,
          reply_to: null,
          // the video is listed but never handed to the bridge: the zip must not claim it;
          // the photo repeats m1's file name in another case: one file on macOS/Windows
          kinds: ["text", "media", "video"],
          link: null,
          media: [
            { file: "2026-11-15_m2_1.mp4", kind: "video", mime: "video/mp4", width: 320, height: 240, bytes: 99, duration_s: 3 },
            { file: mediaFile.toUpperCase(), kind: "photo", mime: "image/jpeg", width: 200, height: 200, bytes: jpegBytes.length, duration_s: null },
          ],
        },
      ],
    };

    const acked = await evalIn(thread.sessionId, `new Promise((resolve) => {
      const onAck = (e) => {
        if (e.source === window && e.data && e.data.type === "leket:ack" && e.data.id === "m-smoke-1" && !e.data.pending) {
          window.removeEventListener("message", onAck);
          resolve(Boolean(e.data.ok));
        }
      };
      window.addEventListener("message", onAck);
      const blob = new Blob([new Uint8Array(${JSON.stringify(jpegBytes)})], { type: "image/jpeg" });
      window.postMessage({
        type: "leket:messenger-export",
        id: "m-smoke-1",
        file: "messenger-smoke-123.json",
        json: ${JSON.stringify(JSON.stringify(messengerExport))},
        // both case forms are handed over: only one may reach the zip
        files: [{ name: ${JSON.stringify(mediaFile)}, blob }, { name: ${JSON.stringify(mediaFile.toUpperCase())}, blob }],
      }, location.origin);
    })`);
    check(acked === true, `messenger: the bridge acknowledged the export (${acked})`);

    const tab = await target((s) => s.type === "page" && s.url.includes("/src/modules/messenger/export.html"), "the Messenger export tab");
    const end = await waitFor(
      () => evalIn(tab.sessionId, `(() => { const s = document.getElementById("status"); return s && s.textContent.startsWith("Saved ") && s.textContent; })()`),
      "the Messenger export tab to finish saving",
      30000,
    ).catch(soft((e) => e.message));
    check(typeof end === "string" && end.includes("2 messages, 1 photo and 0 videos saved, 2 media items seen but not captured"), `messenger: the export tab reports the saved counts (${end})`);
    // the harness's export says nothing of its start: the last line must
    check(typeof end === "string" && end.includes("This save does not say whether the start of the conversation was reached"), `messenger: the export tab's last line ends on the save's own notes (${end})`);

    const done = await waitFor(
      () => extEval(`chrome.downloads.search({ filenameRegex: "messenger-smoke-123\\\\.zip$", state: "complete" }).then((d) => d.length)`).then((n) => n >= 1 && n),
      "the Messenger zip download to complete",
      15000,
    ).catch(soft((e) => e.message));
    check(done === 1, `messenger: Chrome finished the zip download (${done})`);

    const zips = landed().filter((f) => f.startsWith("messenger-") && f.endsWith(".zip"));
    if (check(zips.length === 1 && zips[0] === "messenger-smoke-123.zip", `messenger: one zip on disk (found: ${zips.join(", ") || "none"})`)) {
      const info = JSON.parse(execFileSync("python3", ["-I", "-c",
        "import json,sys,zipfile\nwith zipfile.ZipFile(sys.argv[1]) as z:\n print(json.dumps({'names': z.namelist(), 'json': z.read('messenger-smoke-123.json').decode('utf-8'), 'md': z.read('messenger-smoke-123.md').decode('utf-8'), 'jpg': list(z.read('messenger-media/' + sys.argv[2]))}))",
        join(downloads, zips[0]), mediaFile], { encoding: "utf8" }));
      check(
        JSON.stringify([...info.names].sort()) === JSON.stringify([`messenger-media/${mediaFile}`, "messenger-smoke-123.json", "messenger-smoke-123.md"]),
        `messenger: the zip holds the json, the md and messenger-media/${mediaFile} only (names: ${info.names.join(", ")})`,
      );
      const saved = JSON.parse(info.json);
      check(saved.count === 2, "messenger: the zip's json holds the two messages");
      const lost = saved.media_not_captured.map((x) => `${x.message_id}:${x.kind}`).sort();
      check(
        saved.messages[0].media.length === 1 && saved.messages[1].media.length === 0
          && JSON.stringify(lost) === JSON.stringify(["m2:photo", "m2:video"])
          && saved.media_not_captured.some((x) => x.kind === "photo" && /repeated media file name/.test(x.reason)),
        `messenger: the unread video and the case-repeated photo are each not captured once, on m2 (${JSON.stringify(saved.media_not_captured)})`,
      );
      const count = (s, sub) => s.split(sub).length - 1;
      check(
        info.md.includes("# Synthetic Thread") && count(info.md, `![photo](messenger-media/${mediaFile})`) === 1
          && count(info.md, "[video, not captured]") === 1 && count(info.md, "[photo, not captured]") === 1
          && !info.md.includes("2026-11-15_m2_1.mp4") && !info.md.includes(mediaFile.toUpperCase()),
        "messenger: the zip's md links the photo once and marks each missing item once, without a dead link",
      );
      check(
        JSON.stringify(info.jpg) === JSON.stringify(jpegBytes),
        `messenger: messenger-media/${mediaFile} has the exact JPEG bytes (${JSON.stringify(info.jpg)})`,
      );
    }
  });

  // ---- messenger-collector: popup -> real collector sweeps scroller, harvests data: JPEG
  // and blob: MP4 video, and Save posts through the bridge to build the zip ----
  await scenario("messenger-collector", async () => {
    console.log("smoke: messenger-collector save");
    const thread = await open(MESSENGER_COLLECTOR_URL);
    await waitFor(
      () => evalIn(thread.sessionId, `(() => { const img = document.querySelector('div[data-message-id="mc-03"] img'); return Boolean(img && img.complete && img.naturalWidth >= 160); })()`),
      "the synthetic data:image/jpeg on mc-03 to finish decoding",
    );
    const launcher = await clickPopup("Save this conversation");
    const launched = await waitFor(async () => {
      if (!(await cdp.send("Target.getTargets")).targetInfos.some((t) => t.targetId === launcher.targetId)) return "closed";
      const warn = await evalIn(launcher.sessionId, `document.querySelector("#card p.warn")?.textContent || ""`).catch(() => "");
      return warn && `warned: ${warn}`;
    }, "the popup to close (launched) or warn", 30000).catch(soft((e) => e.message));
    check(launched === "closed", `messenger-collector: the popup launches the save (${launched})`);

    const mounted = await waitFor(
      () => evalIn(thread.sessionId, `Boolean(document.getElementById("leket-messenger-panel") && document.documentElement.dataset.leketMessengerBridge === "1")`),
      "the collector panel and bridge mark on the Messenger tab",
    ).catch(soft(() => false));
    check(mounted === true, "messenger-collector: #leket-messenger-panel and bridge mark mounted");
    const direction = await evalIn(thread.sessionId, `(() => { const p = document.getElementById("leket-messenger-panel");
      return p && [document.documentElement.dir, getComputedStyle(p).direction, getComputedStyle(p.querySelector("div") || p).direction].join(","); })()`);
    check(direction === "rtl,ltr,ltr", `messenger-collector: the panel and its lines read left to right on an RTL page (page,panel,line = ${direction})`);

    // the panel moves (TASK-58), by real input: a mouse drag by its heading settles on the
    // nearest corner, an arrow key on Move picks the corner that way, and the corner is
    // stored in the extension's storage for the relaunch at the end of this scenario
    const PANEL = `document.getElementById("leket-messenger-panel")`;
    const placed = () => evalIn(thread.sessionId, `(() => { const p = ${PANEL}; const s = p.style;
      return [p.dataset.leketCorner, s.top, s.right, s.bottom, s.left, p.querySelector("[data-leket-move]")?.getAttribute("aria-label")].join(" | "); })()`);
    check(await placed() === "top-right | 64px | 12px | auto | auto | Move panel",
      `messenger-collector: the panel opens top right with its Move button (${await placed()})`);
    const [hx, hy, vh] = await evalIn(thread.sessionId, `(() => { const r = ${PANEL}.querySelector(":scope > div").getBoundingClientRect();
      return [r.left + r.width / 2, r.top + r.height / 2, innerHeight]; })()`);
    const mouse = (type, x, y) => cdp.send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1 }, thread.sessionId);
    await mouse("mousePressed", hx, hy);
    for (let i = 1; i <= 5; i++) await mouse("mouseMoved", hx + (60 - hx) * i / 5, hy + (vh - 60 - hy) * i / 5);
    await mouse("mouseReleased", 60, vh - 60);
    check(await placed() === "bottom-left | auto | auto | 12px | 12px | Move panel",
      `messenger-collector: a drag by the heading settles bottom left (${await placed()})`);
    await evalIn(thread.sessionId, `${PANEL}.querySelector("[data-leket-move]").focus(), true`);
    await cdp.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "ArrowUp", code: "ArrowUp", windowsVirtualKeyCode: 38 }, thread.sessionId);
    await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "ArrowUp", code: "ArrowUp", windowsVirtualKeyCode: 38 }, thread.sessionId);
    check(await placed() === "top-left | 64px | auto | auto | 12px | Move panel",
      `messenger-collector: ArrowUp on Move goes top left (${await placed()})`);
    // keyboard focus on Move shows the ring: a :focus-visible rule panel-move.js scopes to it
    const ring = await evalIn(thread.sessionId, `(() => { const c = getComputedStyle(${PANEL}.querySelector("[data-leket-move]"));
      return [c.outlineStyle, c.outlineWidth, c.outlineColor].join(" "); })()`);
    check(ring === "solid 2px rgb(182, 190, 255)", `messenger-collector: keyboard focus on Move shows the focus ring (${ring})`);
    const storedCorner = await waitFor(() => extEval(`chrome.storage.local.get("panelCorner:leket-messenger-panel").then((g) => g["panelCorner:leket-messenger-panel"] === "top-left" && "top-left")`),
      "the corner to be stored", 5000).catch(soft((e) => e.message));
    check(storedCorner === "top-left", `messenger-collector: the corner is stored (${storedCorner})`);

    await evalIn(thread.sessionId, `[...document.querySelectorAll("#leket-messenger-panel button")].find((b) => b.textContent === "Start").click(), true`);
    // the status is the last visible line: the Close ask's screen-reader region (role status) is apart
    const swept = await waitFor(
      () => evalIn(thread.sessionId, `(() => { const divs = [...document.querySelectorAll("#leket-messenger-panel > div:not([role])")]; const s = divs.at(-1)?.textContent || ""; return s.startsWith("Done: 12 messages from the start of the conversation. Press Save.") && s; })()`),
      "the collector sweep to finish all 12 messages",
      30000,
    ).catch(soft((e) => e.message));
    check(typeof swept === "string" && swept.startsWith("Done: 12 messages"), `messenger-collector: sweep finished (${swept})`);

    await evalIn(thread.sessionId, `[...document.querySelectorAll("#leket-messenger-panel button")].find((b) => b.textContent === "Save").click(), true`);

    const tab = await target((s) => s.type === "page" && s.url.includes("/src/modules/messenger/export.html"), "the Messenger export tab");
    const end = await waitFor(
      () => evalIn(tab.sessionId, `(() => { const s = document.getElementById("status"); return s && s.textContent.startsWith("Saved ") && s.textContent; })()`),
      "the Messenger export tab to finish saving",
      30000,
    ).catch(soft((e) => e.message));
    check(
      typeof end === "string" && end.includes("12 messages, 1 photo and 1 video saved, 0 media items seen"),
      `messenger-collector: export tab saved 12 messages, 1 photo, and 1 video (${end})`,
    );

    const zipName = "messenger-Ada_Example-456.zip";
    const done = await waitFor(
      () => extEval(`chrome.downloads.search({ filenameRegex: "messenger-Ada_Example-456\\\\.zip$", state: "complete" }).then((d) => d.length)`).then((n) => n >= 1 && n),
      "the messenger-Ada_Example-456.zip download to complete",
      15000,
    ).catch(soft((e) => e.message));
    check(done === 1, `messenger-collector: Chrome finished the zip download (${done})`);

    const zips = landed().filter((f) => f === zipName);
    if (check(zips.length === 1, `messenger-collector: ${zipName} on disk (found: ${zips.join(", ") || "none"})`)) {
      const photoEntry = "messenger-media/2026-11-15_mc-03_1.jpg";
      const videoEntry = "messenger-media/2026-11-15_mc-06_1.mp4";
      const info = JSON.parse(execFileSync("python3", ["-I", "-c",
        "import json,sys,zipfile\nwith zipfile.ZipFile(sys.argv[1]) as z:\n names = z.namelist()\n print(json.dumps({'names': names, 'json': z.read('messenger-Ada_Example-456.json').decode('utf-8'), 'md': z.read('messenger-Ada_Example-456.md').decode('utf-8'), 'jpgHead': list(z.read(sys.argv[2])[:3]) if sys.argv[2] in names else [], 'mp4Len': len(z.read(sys.argv[3])) if sys.argv[3] in names else 0}))",
        join(downloads, zipName), photoEntry, videoEntry], { encoding: "utf8" }));
      check(
        JSON.stringify([...info.names].sort()) === JSON.stringify(["messenger-Ada_Example-456.json", "messenger-Ada_Example-456.md", photoEntry, videoEntry]),
        `messenger-collector: the zip holds the json, md, photo, and video under messenger-media/ (names: ${info.names.join(", ")})`,
      );
      const saved = JSON.parse(info.json);
      check(
        saved.count === 12 && Array.isArray(saved.media_not_captured) && saved.media_not_captured.length === 0,
        `messenger-collector: json count is 12 and media_not_captured is empty (${JSON.stringify(saved.media_not_captured)})`,
      );
      check(
        JSON.stringify(info.jpgHead) === JSON.stringify([0xff, 0xd8, 0xff]),
        `messenger-collector: the photo's first bytes are FF D8 FF (${JSON.stringify(info.jpgHead)})`,
      );
      check(info.mp4Len === 16, `messenger-collector: the video holds the 16 synthetic MP4 bytes (${info.mp4Len})`);
    }

    // a fresh panel on the reloaded thread opens where the last one was left (TASK-58)
    await cdp.send("Page.reload", {}, thread.sessionId);
    await waitFor(() => evalIn(thread.sessionId, `document.readyState === "complete" && !document.getElementById("leket-messenger-panel")`), "the thread to reload");
    await cdp.send("Target.activateTarget", { targetId: thread.targetId });
    await clickPopup("Save this conversation");
    const reopened = await waitFor(() => evalIn(thread.sessionId, `(() => { const p = document.getElementById("leket-messenger-panel");
      return p && p.dataset.leketCorner === "top-left" && [p.style.top, p.style.left].join(" "); })()`),
    "the relaunched panel to open top left", 15000).catch(soft((e) => e.message));
    check(reopened === "64px 12px", `messenger-collector: a relaunched panel opens at the stored corner (${reopened})`);

    // Close-mid-flight (#300 low): a parked fbcdn.net fetch holds the collector's CDN read
    // in flight; Close must end the run clean — the panel goes away, no late error, the
    // status never corrupts into an error line, and no export is produced. Two requests for
    // the source prove the read is in flight: the img element's own load (served by its
    // route, so the img completes), then the collector's readCdnBlob fetch (the parked one).
    HANGS.add(MESSENGER_HANG_URL);
    const stallThread = await open(MESSENGER_STALL_URL);
    await cdp.send("Target.activateTarget", { targetId: stallThread.targetId });
    await clickPopup("Save this conversation");
    await waitFor(
      () => evalIn(stallThread.sessionId, `Boolean(document.getElementById("leket-messenger-panel"))`),
      "the stall act's panel to mount",
    ).catch(soft(() => false));
    await evalIn(stallThread.sessionId, `[...document.querySelectorAll("#leket-messenger-panel button")].find((b) => b.textContent === "Start").click(), true`);
    const hangSeen = await waitFor(
      () => requested.filter((u) => u === MESSENGER_HANG_URL).length >= 2,
      "the sweep's readCdnBlob fetch to park behind the img element's own load",
      30000,
    ).catch(soft(() => false));
    check(hangSeen === true, `messenger-collector: the sweep's CDN read is parked in flight (requested: ${requested.filter((u) => u === MESSENGER_HANG_URL).length}x)`);
    const statusAtHang = await evalIn(stallThread.sessionId, `(() => { const divs = [...document.querySelectorAll("#leket-messenger-panel > div:not([role])")]; return divs.at(-1)?.textContent || ""; })()`).catch(() => "");
    check(
      statusAtHang.length > 0 && !statusAtHang.includes("ERROR"),
      `messenger-collector: mid-read status is not an error (${statusAtHang.slice(0, 60)})`,
    );
    const zipsBefore = Number(await extEval(`chrome.downloads.search({ filenameRegex: "messenger-.*\\\\.zip$", state: "complete" }).then((d) => d.length)`));
    await evalIn(stallThread.sessionId, `(() => { const close = [...document.querySelectorAll("#leket-messenger-panel button")].find((b) => b.textContent === "Close"); close.click(); if (document.getElementById("leket-messenger-panel")) close.click(); return true; })()`);
    await waitFor(
      () => evalIn(stallThread.sessionId, `!document.getElementById("leket-messenger-panel")`),
      "the panel to close mid-read",
    );
    await new Promise((r) => setTimeout(r, 2000));
    const clean = await evalIn(stallThread.sessionId, `(() => ({ mounted: Boolean(document.getElementById("leket-messenger-panel")), errors: window.__leketErrors || [] }))()`);
    check(clean.mounted === false, "messenger-collector: the panel stays closed after the mid-flight Close");
    check(
      Array.isArray(clean.errors) && clean.errors.length === 0,
      `messenger-collector: no late error after closing mid-read (${JSON.stringify(clean.errors)})`,
    );
    const stallZips = await extEval(`chrome.downloads.search({ filenameRegex: "messenger-.*\\\\.zip$", state: "complete" }).then((d) => d.length)`);
    check(stallZips === zipsBefore, `messenger-collector: closing mid-read produced no export (complete messenger zips: ${zipsBefore} -> ${stallZips})`);
    await releaseHungRequests(cdp);
  },
  async () => {
    await releaseHungRequests(cdp);
    return extEval(`chrome.storage.local.remove("panelCorner:leket-messenger-panel").then(() => true)`);
  });

  // ---- collector-visibility: real Chromium tab-switch pause/resume for Messenger and
  // Discord collectors (TASK-73), plus Discord Save button vertical stability across
  // rest/paused notes (#284 low / TASK-83) ----
  await scenario("collector-visibility", async () => {
    console.log("smoke: collector-visibility");
    const other = await open("https://www.messenger.com/e2ee/t/123");

    // 1. Messenger: slow the synthetic page's step hint so we can hide mid-sweep, switch to
    // another tab so visibilityState becomes "hidden", verify paused note and zero progress
    // while hidden, then switch back and verify it finishes cleanly.
    const thread = await open(MESSENGER_COLLECTOR_URL);
    await evalIn(thread.sessionId, `(() => {
      const m = document.querySelector('meta[name="leket-poll-ms"]');
      if (m) m.content = "350";
      const s = document.querySelector('[role="main"] div[style*="overflow"]');
      window.__visScrolls = 0;
      if (s) s.addEventListener("scroll", () => { window.__visScrolls++; });
      return true;
    })()`);
    await cdp.send("Target.activateTarget", { targetId: thread.targetId });
    await clickPopup("Save this conversation");
    await waitFor(() => evalIn(thread.sessionId, `Boolean(document.getElementById("leket-messenger-panel"))`),
      "the Messenger panel to mount", 15000);
    await evalIn(thread.sessionId, `[...document.querySelectorAll("#leket-messenger-panel button")].find((b) => b.textContent === "Start").click(), true`);
    await waitFor(
      () => evalIn(thread.sessionId, `(() => (document.getElementById("leket-messenger-status")?.textContent || "").startsWith("Going up:"))()`),
      "Messenger sweep to enter Going up", 10000,
    );
    const mLiveGoingUp = await evalIn(thread.sessionId, `(() => {
      const st = document.getElementById("leket-messenger-status");
      const live = document.getElementById("leket-messenger-status-live");
      return { statusLiveAttr: st?.getAttribute("aria-live"), role: live?.getAttribute("role"), ariaLive: live?.getAttribute("aria-live"), text: live?.textContent ?? null };
    })()`);
    check(mLiveGoingUp.statusLiveAttr === null && mLiveGoingUp.role === "status" && mLiveGoingUp.ariaLive === "polite" && mLiveGoingUp.text === "",
      `collector-visibility: Messenger live region silent during Going up (${JSON.stringify(mLiveGoingUp)})`);
    await cdp.send("Target.activateTarget", { targetId: other.targetId });
    const mPaused = await waitFor(
      () => evalIn(thread.sessionId, `(() => { const s = document.getElementById("leket-messenger-status")?.textContent || ""; return document.visibilityState === "hidden" && s.includes("Paused while this tab is in the background") && s; })()`),
      "Messenger panel to show paused-while-hidden note", 5000,
    ).catch(soft((e) => e.message));
    check(typeof mPaused === "string" && mPaused.includes("Paused while this tab is in the background: switch back to continue."),
      `collector-visibility: Messenger pauses on tab switch (${mPaused})`);
    const mLivePaused = await evalIn(thread.sessionId, `document.getElementById("leket-messenger-status-live")?.textContent || ""`);
    check(mLivePaused.includes("Paused while this tab is in the background: switch back to continue."),
      `collector-visibility: Messenger live region announces pause (${mLivePaused})`);
    const mTopAtHide = await evalIn(thread.sessionId, `(() => { const s = document.querySelector('[role="main"] div[style*="overflow"]'); return s ? s.scrollTop : -1; })()`);
    await sleep(1100);
    const mTopAfterWait = await evalIn(thread.sessionId, `(() => { const s = document.querySelector('[role="main"] div[style*="overflow"]'); return s ? s.scrollTop : -1; })()`);
    check(mTopAfterWait === mTopAtHide, `collector-visibility: Messenger does not scroll while hidden (${mTopAtHide} -> ${mTopAfterWait})`);
    await cdp.send("Target.activateTarget", { targetId: thread.targetId });
    const mDone = await waitFor(
      () => evalIn(thread.sessionId, `(() => { const s = document.getElementById("leket-messenger-status")?.textContent || ""; return s.startsWith("Done: 12 messages from the start of the conversation. Press Save.") && s; })()`),
      "Messenger sweep to resume and finish after tab returns", 25000,
    ).catch(soft((e) => e.message));
    check(typeof mDone === "string" && mDone.startsWith("Done: 12 messages"),
      `collector-visibility: Messenger resumes and finishes on return (${mDone})`);
    const mLiveDone = await evalIn(thread.sessionId, `document.getElementById("leket-messenger-status-live")?.textContent || ""`);
    check(mLiveDone.startsWith("Done: 12 messages from the start of the conversation. Press Save."),
      `collector-visibility: Messenger live region announces Done (${mLiveDone})`);

    // 2. Discord: mount collector on a synthetic scrollable DM, verify Save button's top
    // stays put across rest and paused notes (TASK-83 / #284 low), then start Auto-scroll,
    // hide the tab, verify paused note and zero wheels while hidden, and verify resume.
    const dm = await open(DISCORD_DM);
    await evalIn(dm.sessionId, `(() => {
      const box = document.createElement("div");
      box.id = "smoke-scroller";
      box.style.cssText = "height:200px;overflow-y:auto";
      const ol = document.createElement("ol");
      let seq = 100n;
      const makeLi = (n) => {
        const id = String((BigInt(Date.UTC(2023, 0, 1) - 1420070400000) + n * 1000n) << 22n);
        const li = document.createElement("li");
        li.id = "chat-messages-111-" + id;
        li.style.height = "40px";
        li.textContent = "msg " + n;
        li["__reactFiber$smoke"] = { memoizedProps: { message: { id, content: "msg " + n, author: { id: "1", username: "a", globalName: "Ada" }, attachments: [], embeds: [], type: 0 } }, return: null };
        return li;
      };
      for (let i = 0; i < 12; i++) ol.appendChild(makeLi(seq++));
      let oldest = 100n;
      window.__smokeWheels = 0;
      box.appendChild(ol);
      box.addEventListener("wheel", () => {
        window.__smokeWheels++;
        oldest -= 1n;
        ol.prepend(makeLi(oldest));
      });
      document.body.appendChild(box);
      box.scrollTop = box.scrollHeight;
      return true;
    })()`);
    await cdp.send("Target.activateTarget", { targetId: dm.targetId });
    await clickPopup("Save this conversation");
    await waitFor(() => evalIn(dm.sessionId, `Boolean(document.getElementById("leket-panel"))`),
      "the Discord panel to mount", 15000);

    // #284 low: Save button's top stays put across short count, rest note, and real paused render
    const tops = await evalIn(dm.sessionId, `(() => {
      const p = document.getElementById("leket-panel");
      const st = document.getElementById("leket-status");
      const save = [...p.querySelectorAll("button")].find((b) => b.textContent === "Save");
      const prev = st.textContent;
      const tShort = save.getBoundingClientRect().top;
      st.textContent = "1234 messages, oldest 2021-01-01, \\u2248 1.2 GB in 345 attachment files \\u2014 resting for up to a minute so the history loads at a person's pace";
      const tRest = save.getBoundingClientRect().top;
      st.textContent = prev;
      return { tShort, tRest };
    })()`);
    check(Math.abs(tops.tShort - tops.tRest) < 0.5,
      `collector-visibility: Discord Save button top stays put across rest note (${JSON.stringify(tops)})`);

    const dLiveInit = await evalIn(dm.sessionId, `(() => {
      const st = document.getElementById("leket-status");
      const live = document.getElementById("leket-status-live");
      return { statusLiveAttr: st?.getAttribute("aria-live"), role: live?.getAttribute("role"), ariaLive: live?.getAttribute("aria-live"), text: live?.textContent ?? null };
    })()`);
    check(dLiveInit.statusLiveAttr === null && dLiveInit.role === "status" && dLiveInit.ariaLive === "polite" && dLiveInit.text === "",
      `collector-visibility: Discord live region mounted and silent initially (${JSON.stringify(dLiveInit)})`);

    // Start Auto-scroll, then switch to another tab immediately so it hides while running
    await evalIn(dm.sessionId, `[...document.querySelectorAll("#leket-panel button")].find((b) => b.textContent === "Auto-scroll").click(), true`);
    await waitFor(() => evalIn(dm.sessionId, `[...document.querySelectorAll("#leket-panel button")].some((b) => b.textContent === "Stop")`),
      "Discord Auto-scroll to start", 5000);
    await cdp.send("Target.activateTarget", { targetId: other.targetId });
    const dPaused = await waitFor(
      () => evalIn(dm.sessionId, `(() => { const st = document.getElementById("leket-status")?.textContent || ""; return document.visibilityState === "hidden" && st.includes("paused while this tab is in the background: switch back to continue") && st; })()`),
      "Discord panel to show paused-while-hidden note", 5000,
    ).catch(soft((e) => e.message));
    check(typeof dPaused === "string" && dPaused.includes("paused while this tab is in the background: switch back to continue"),
      `collector-visibility: Discord pauses on tab switch (${dPaused})`);
    const dLivePaused = await evalIn(dm.sessionId, `document.getElementById("leket-status-live")?.textContent || ""`);
    check(dLivePaused.includes("paused while this tab is in the background: switch back to continue"),
      `collector-visibility: Discord live region announces pause (${dLivePaused})`);
    const tPausedLive = await evalIn(dm.sessionId, `[...document.querySelectorAll("#leket-panel button")].find((b) => b.textContent === "Save").getBoundingClientRect().top`);
    check(Math.abs(tops.tShort - tPausedLive) < 0.5,
      `collector-visibility: Discord Save button top stays put during live paused render (${tops.tShort} -> ${tPausedLive})`);
    const wheelsAtHide = await evalIn(dm.sessionId, `window.__smokeWheels`);
    await sleep(1500);
    const wheelsAfterWait = await evalIn(dm.sessionId, `window.__smokeWheels`);
    check(wheelsAfterWait === wheelsAtHide,
      `collector-visibility: Discord fires zero wheel events while hidden (${wheelsAtHide} -> ${wheelsAfterWait})`);

    // Switch back: paused note clears and Auto-scroll resumes wheeling
    await cdp.send("Target.activateTarget", { targetId: dm.targetId });
    const dResumed = await waitFor(
      () => evalIn(dm.sessionId, `(() => { const st = document.getElementById("leket-status")?.textContent || ""; return !st.includes("paused while this tab") && window.__smokeWheels > ${wheelsAtHide} && st; })()`),
      "Discord Auto-scroll to resume wheeling on tab return", 10000,
    ).catch(soft((e) => e.message));
    check(typeof dResumed === "string" && !dResumed.includes("paused while this tab"),
      `collector-visibility: Discord resumes on return (${dResumed})`);
    const dLiveResumed = await evalIn(dm.sessionId, `document.getElementById("leket-status-live")?.textContent || ""`);
    check(dLiveResumed === "Auto-scroll resumed.",
      `collector-visibility: Discord live region announces resume (${dLiveResumed})`);
    await evalIn(dm.sessionId, `[...document.querySelectorAll("#leket-panel button")].find((b) => b.textContent === "Stop")?.click(), true`);

    // TASK-87 / TASK-88: terminal Auto-scroll status ("reached <day>") announces via live region
    // and survives both an explicit #leket-panel childList mutation (>300 ms debounce) and an
    // external document.body DOM mutation
    await evalIn(dm.sessionId, `(() => {
      const stop = document.querySelector('#leket-panel input[name="stop-at"]');
      stop.value = "2024-01-01";
      [...document.querySelectorAll("#leket-panel button")].find((b) => b.textContent === "Auto-scroll").click();
      return true;
    })()`);
    const dReached = await waitFor(
      () => evalIn(dm.sessionId, `(() => { const st = document.getElementById("leket-status")?.textContent || ""; return st.includes("reached 2024-01-01") && st; })()`),
      "Discord Auto-scroll to stop with reached 2024-01-01", 10000,
    ).catch(soft((e) => e.message));
    check(typeof dReached === "string" && dReached.includes(" — reached 2024-01-01"),
      `collector-visibility: Discord stops at stop-at date (${dReached})`);
    const dLiveReached = await evalIn(dm.sessionId, `document.getElementById("leket-status-live")?.textContent || ""`);
    check(dLiveReached.includes(" — reached 2024-01-01"),
      `collector-visibility: Discord live region announces terminal reached date (${dLiveReached})`);
    // Trigger an explicit #leket-panel childList mutation and wait past the 300 ms debounce
    await evalIn(dm.sessionId, `(() => { const p = document.getElementById("leket-panel"); const s = document.createElement("span"); p.appendChild(s); s.remove(); return true; })()`);
    await sleep(600);
    const dAfterPanelMut = await evalIn(dm.sessionId, `document.getElementById("leket-status")?.textContent || ""`);
    check(dAfterPanelMut.includes(" — reached 2024-01-01"),
      `collector-visibility: Discord terminal status survives 600 ms after explicit panel mutation (${dAfterPanelMut})`);
    // Trigger an external document.body childList mutation (tooltip/typing/download <a>) and wait >300 ms
    await evalIn(dm.sessionId, `(() => { const d = document.createElement("div"); document.body.appendChild(d); d.remove(); return true; })()`);
    await sleep(600);
    const dAfterExtMut = await evalIn(dm.sessionId, `document.getElementById("leket-status")?.textContent || ""`);
    check(dAfterExtMut.includes(" — reached 2024-01-01"),
      `collector-visibility: Discord terminal status survives 600 ms after external DOM mutation (${dAfterExtMut})`);
  });

  if (blocked.length) console.log(`smoke: blocked ${blocked.length} request(s) the synthetic web doesn't serve:\n  ${[...new Set(blocked)].join("\n  ")}`);
  console.log(failures.length ? `smoke: ${failures.length} FAILED` : "smoke: all passed");
  return failures.length ? 1 : 0;
}

main().then((code) => process.exit(code), (e) => {
  console.error(`smoke: FAIL ${e && e.stack || e}`);
  process.exit(1);
});
