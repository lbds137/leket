// src/modules/registry.js: what the popup offers for a tab's URL.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { MODULES, match, POST_PATHNAME, MESSENGER_PATHNAME, FACEBOOK_MESSAGES_PATHNAME } from "../src/modules/registry.js";
import { COMMANDS } from "../src/popup/commands.js";

test("a DM, a server channel and a thread each match the Discord module", () => {
  for (const url of [
    "https://discord.com/channels/@me/1234567890",
    "https://discord.com/channels/9876543210987654321/1234567890",
    // a thread adds a third id after its parent channel
    "https://discord.com/channels/9876543210987654321/1234567890/2468135790",
  ]) {
    const m = match(url);
    assert.ok(m, `no match for ${url}`);
    assert.equal(m.id, "discord");
  }
});

test("all eight Messenger thread URL forms match the messenger module (a query or fragment is not part of the path), and non-thread URLs do not", () => {
  assert.ok(MESSENGER_PATHNAME instanceof RegExp);
  assert.ok(FACEBOOK_MESSAGES_PATHNAME instanceof RegExp);
  for (const url of [
    "https://www.messenger.com/t/1234567890",
    "https://www.messenger.com/t/1234567890/",
    "https://www.messenger.com/e2ee/t/1234567890",
    "https://www.messenger.com/e2ee/t/1234567890/",
    "https://www.facebook.com/messages/t/1234567890",
    "https://www.facebook.com/messages/t/1234567890/",
    "https://www.facebook.com/messages/e2ee/t/1234567890",
    "https://www.facebook.com/messages/e2ee/t/1234567890/",
    "https://www.messenger.com/t/1234567890?q=1",
    "https://www.facebook.com/messages/t/1234567890#x",
  ]) {
    const m = match(url);
    assert.ok(m, `no match for ${url}`);
    assert.equal(m.id, "messenger");
  }
  for (const url of [
    "https://www.messenger.com/t/",
    "https://messenger.com/t/1234567890",
    "https://m.facebook.com/messages/t/1234567890",
    "https://www.facebook.com/messages/",
    "https://www.messenger.com/e2ee/t/abc",
    "https://www.facebook.com/messages/e2ee/t/abc",
    "http://www.messenger.com/t/1234567890",
    "http://www.facebook.com/messages/t/1234567890",
    "https://www.messenger.com/t/1234567890/extra",
    "https://www.facebook.com/messages/t/1234567890/extra",
    "https://www.messenger.com/t?q=1234567890",
    "https://www.messenger.com/",
    "https://www.facebook.com/",
    "https://www.facebook.com/messages/t/1234567890.evil.example/",
  ]) {
    assert.equal(match(url), null, `unexpected match for ${url}`);
  }
});

test("a reddit post page on www or old matches the reddit module", () => {
  for (const url of [
    "https://www.reddit.com/r/AskReddit/comments/abc123/whats_the_best_thing/",
    "https://old.reddit.com/r/AskReddit/comments/abc123/",
    "https://www.reddit.com/comments/abc123/",
    // profile posts, a profile comment permalink (its first id is the post's), and
    // reddit's own /u/ alias for /user/
    "https://www.reddit.com/user/someone/comments/abc123/my_post/",
    "https://old.reddit.com/user/someone/comments/abc123/_def456/",
    "https://www.reddit.com/u/someone/comments/abc123/my_post/",
    // a subreddit literally named "comments": the extraction must skip past it
    "https://www.reddit.com/r/comments/comments/abc123/t/",
  ]) {
    const m = match(url);
    assert.ok(m, `no match for ${url}`);
    assert.equal(m.id, "reddit");
  }
});

test("every reddit url the registry matches yields the same post id for the fetch", () => {
  // gate and extraction are built from one POST_PATHNAME; pin that they agree on the
  // id itself, not merely that both match — a future literal gate would drift silently
  for (const url of [
    "https://www.reddit.com/r/AskReddit/comments/abc123/whats_the_best_thing/",
    "https://old.reddit.com/r/AskReddit/comments/abc123/",
    "https://www.reddit.com/comments/abc123/",
    "https://www.reddit.com/user/someone/comments/abc123/my_post/",
    "https://old.reddit.com/user/someone/comments/abc123/_def456/",
    "https://www.reddit.com/u/someone/comments/abc123/my_post/",
    "https://www.reddit.com/r/comments/comments/abc123/t/",
  ]) {
    const m = match(url);
    assert.ok(m && m.id === "reddit", `no reddit match for ${url}`);
    const extracted = new URL(url).pathname.match(POST_PATHNAME);
    assert.equal(extracted && extracted[1], "abc123", `${url}: gate and extraction disagree on the post id`);
  }
});

test("reddit pages that are not posts, or hosts the manifest doesn't cover, do not match", () => {
  for (const url of [
    "https://www.reddit.com/r/AskReddit/", // the subreddit, not a post
    "https://www.reddit.com/r/AskReddit/comments/", // /comments/ with no post id
    "https://www.reddit.com/user/someone/comments/", // same, on a profile
    "https://www.reddit.com/gallery/abc123", // a gallery is not a post page
    "https://np.reddit.com/r/x/comments/abc123/", // a mirror host the manifest doesn't list
    "https://reddit.com/r/x/comments/abc123/", // the bare host; www and old are what's covered
    "https://www.reddit.com/r/x/s/abc123/", // a share short link: redirects to a canonical post page
  ]) {
    assert.equal(match(url), null, `unexpected match for ${url}`);
  }
});

test("a claude.ai/code page matches the claude-sessions module", () => {
  for (const url of [
    "https://claude.ai/code", // the page itself
    "https://claude.ai/code/", // trailing slash
    "https://claude.ai/code?foo=bar", // query
    "https://claude.ai/code#settings", // fragment
  ]) {
    const m = match(url);
    assert.ok(m, `no match for ${url}`);
    assert.equal(m.id, "claude-sessions");
  }
});

test("a claude.ai chat page matches the claude-chat module", () => {
  for (const url of [
    "https://claude.ai/chat", // the chat app itself
    "https://claude.ai/chat/1234e567-89ab-4cde-8f01-234556789abc", // a chat page
    "https://claude.ai/chat?x=1", // query
    "https://claude.ai/chat#f", // fragment
  ]) {
    const m = match(url);
    assert.ok(m, `no match for ${url}`);
    assert.equal(m.id, "claude-chat");
  }
});

test("claude.ai pages that are not /chat do not match the claude-chat module, and /chatX is not /chat", () => {
  // /code stays the claude-sessions module's — it must match, just never this one
  const code = match("https://claude.ai/code");
  assert.ok(code && code.id === "claude-sessions", "/code belongs to claude-sessions");
  for (const url of [
    "https://claude.ai/", // the bare host
    "https://claude.ai/chatX", // /chat must end at the pathname: /chatX is something else
    "https://example.com/chat", // another host entirely
  ]) {
    assert.equal(match(url), null, `unexpected match for ${url}`);
  }
});

test("claude.ai pages that are not /code do not match, and /codeX is not /code", () => {
  for (const url of [
    "https://claude.ai/", // the bare host
    "https://claude.ai/codeX", // /code must end at the pathname: /codeX is something else
    "https://claude.ai/settings/code", // /code not at the start of the pathname
    "https://example.com/code", // another host entirely
  ]) {
    assert.equal(match(url), null, `unexpected match for ${url}`);
  }
});

test("any page on my.replika.com or my.replika.ai matches the replika module", () => {
  for (const url of [
    "https://my.replika.com/", // the app itself
    "https://my.replika.com/chat", // any path
    "https://my.replika.com/deep/path?q=1#x", // query and fragment are not part of the match
    "https://my.replika.ai/", // the other signed-in host
    "https://my.replika.ai/some/deep/path",
  ]) {
    const m = match(url);
    assert.ok(m, `no match for ${url}`);
    assert.equal(m.id, "replika");
  }
});

test("hosts that only look like Replika's, and http, do not match the replika module", () => {
  for (const url of [
    "http://my.replika.com/", // https only: the host permissions are https
    "https://replika.com/", // a different host entirely
    "https://www.replika.com/", // the bare www host is nobody's territory
    "https://my.replika.com.evil.example/", // a suffix of another host
    "https://evil.example/my.replika.com", // a path on another host
    "https://ws.replika.com/v17", // the socket host is not a page host
  ]) {
    assert.equal(match(url), null, `unexpected match for ${url}`);
  }
});

test("a www.youtube.com watch page with a video id matches the youtube module", () => {
  const m = match("https://www.youtube.com/watch?v=abc");
  assert.ok(m, "no match for a watch page");
  assert.equal(m.id, "youtube");
});

test("youtube pages without a video id, and other hosts or schemes, do not match the youtube module", () => {
  for (const url of [
    "https://www.youtube.com/", // the home page
    "https://www.youtube.com/watch", // /watch with no v
    "https://www.youtube.com/watch?v=", // an empty v is no v
    "http://www.youtube.com/watch?v=abc", // https only: the host permission is https
    "https://m.youtube.com/watch?v=abc", // the mobile host is nobody's territory here
    "https://www.youtube.com/shorts/abc", // a short is not a watch page
  ]) {
    assert.equal(match(url), null, `unexpected match for ${url}`);
  }
});

test("the youtube save command opens the module's own page inactive, with the tab id, and stays open to say so", async () => {
  // like the chat outputs page, the page runs against the tab the popup matched
  // (driveYouTube is injected there via chrome.scripting), so the open carries its id
  // as a query — but the new tab is inactive: the YouTube tab must stay in front,
  // because Chrome throttles timers in a background tab and the comment loading is
  // scroll-driven. `stay: true` keeps the popup open so the user sees the notice.
  const created = [];
  globalThis.chrome = {
    runtime: { getURL: (p) => `chrome-extension://test-extension-id/${p}` },
  };
  const tabs = { create: async (o) => { created.push(o); return { id: 9 }; } };
  try {
    const m = match("https://www.youtube.com/watch?v=abc");
    assert.ok(m && m.id === "youtube");
    assert.deepEqual(m.commands.map((c) => c.id), ["save"]);
    assert.equal(m.commands[0].label, "Save transcript and comments");
    assert.equal(m.commands[0].stay, true);
    assert.equal(m.commands[0].opensPage, true);
    const said = await COMMANDS.youtube.save({ id: 7 }, { tabs });
    assert.equal(said, "Opened the YouTube save page in a background tab — the save is starting now. Keep this YouTube tab in front while it runs so Chrome doesn't throttle it.");
    assert.deepEqual(created, [
      { url: "chrome-extension://test-extension-id/src/modules/youtube/page.html?tab=7", active: false },
    ]);
  } finally {
    delete globalThis.chrome; // the stub never leaks past this test
  }
});

test("the youtube save command without a tab opens the bare page and says so", async () => {
  // a tabless open (the tests — the popup always passes its matched tab) still opens
  // the page — it explains itself there — with no ?tab= query at all, and inactive all
  // the same. The message says what the bare open really is: the page has no video tab
  // and refuses there (L012: it must not claim a save is starting).
  const created = [];
  globalThis.chrome = {
    runtime: { getURL: (p) => `chrome-extension://test-extension-id/${p}` },
  };
  const tabs = { create: async (o) => { created.push(o); return { id: 9 }; } };
  try {
    const said = await COMMANDS.youtube.save(undefined, { tabs });
    assert.equal(said, "Opened the YouTube save page without a video tab — the page explains how to start from one.");
    assert.deepEqual(created, [
      { url: "chrome-extension://test-extension-id/src/modules/youtube/page.html", active: false },
    ]);
  } finally {
    delete globalThis.chrome; // the stub never leaks past this test
  }
});

test("the reddit save command re-runs by design: it opens no page, so the popup keeps its button awake", () => {
  // opensPage marks an opener whose repeat click would open a duplicate page driving
  // the same tab. The reddit save runs in place (a re-save picks up a thread's new
  // comments), so it must NOT carry the flag: the popup's stay branch re-enables its
  // button after every success.
  const m = match("https://www.reddit.com/r/x/comments/def456/a_gallery/");
  assert.ok(m && m.id === "reddit", `no reddit match for the gallery post`);
  assert.equal(m.commands[0].stay, true);
  assert.ok(!m.commands[0].opensPage);
});

test("opensPage is stay-only, and exactly the two page openers carry it", () => {
  // #381 r1: the popup's sleep only takes effect inside the `stay` branch, so an
  // opensPage without stay would be silently ignored — walk every module's commands
  // and pin both facts: the flag never rides alone, and the set of carriers is exactly
  // the two openers. What this catches: one of those two dropping the flag (reddened in
  // #381's r2), or a third command adding it. It cannot catch a new opener MISSING the
  // flag — the walk collects commands by the flag itself — that is each opener's own
  // popup smoke check's job (the sleeps assertion, written when the opener lands).
  const carriers = [];
  for (const m of MODULES) {
    for (const c of m.commands) {
      if (c.opensPage) {
        assert.equal(c.stay, true, `${m.id}.${c.id}: opensPage without stay is silently ignored by the popup`);
        carriers.push(`${m.id}.${c.id}`);
      }
    }
  }
  assert.deepEqual(carriers.sort(), ["playbooks.export", "youtube.save"]);
});

test("the Play Books library matches the playbooks module, with or without a filter", () => {
  for (const url of [
    "https://play.google.com/books",
    "https://play.google.com/books/",
    "https://play.google.com/books?source=purchases",
    "https://play.google.com/books?source=uploads&hl=iw",
  ]) {
    const m = match(url);
    assert.ok(m, `no match for ${url}`);
    assert.equal(m.id, "playbooks");
  }
});

test("the Play Books store, other paths, hosts and schemes do not match the playbooks module", () => {
  for (const url of [
    "https://play.google.com/store/books", // the store is not the library
    "https://play.google.com/store/books/details?id=abc",
    "https://play.google.com/booksX",
    "https://play.google.com/",
    "http://play.google.com/books", // https only: the host permission is https
    "https://books.google.com/books",
  ]) {
    const m = match(url);
    assert.ok(!m || m.id !== "playbooks", `${url} matched playbooks`);
  }
});

test("the playbooks export command opens the module's own page inactive, with the tab id, and stays open to say so", async () => {
  const created = [];
  globalThis.chrome = {
    runtime: { getURL: (p) => `chrome-extension://test-extension-id/${p}` },
  };
  const tabs = { create: async (o) => { created.push(o); return { id: 9 }; } };
  try {
    const m = match("https://play.google.com/books");
    assert.ok(m && m.id === "playbooks");
    assert.equal(m.commands[0].stay, true);
    assert.equal(m.commands[0].opensPage, true);
    const want = "Opened the Play Books export page in a background tab — switch to it to pick options and start the export. Keep this Play Books tab in front while it runs so Chrome doesn't throttle it.";
    assert.equal(await COMMANDS.playbooks.export({ id: 7 }, { tabs }), want);
    // a tabless open opens the bare page and says what it really is (L012: no export
    // is starting — the page has no library tab and refuses there)
    assert.equal(await COMMANDS.playbooks.export(undefined, { tabs }),
      "Opened the Play Books export page without a library tab — the page explains how to start from one.");
    assert.deepEqual(created, [
      { url: "chrome-extension://test-extension-id/src/modules/playbooks/page.html?tab=7", active: false },
      { url: "chrome-extension://test-extension-id/src/modules/playbooks/page.html", active: false },
    ]);
  } finally {
    delete globalThis.chrome; // the stub never leaks past this test
  }
});

test("anything else is no match at all", () => {
  for (const url of [
    "https://discord.com/",
    "https://discord.com/channels/@me",
    "https://discord.com/channels/not-a-snowflake/1234567890",
    "https://example.com/channels/@me/1234567890",
    "https://discord.com/channels/@me/not-a-number",
    "",
  ]) {
    assert.equal(match(url), null, `unexpected match for ${url}`);
  }
});

test("every module is renderable: an id, a title, a blurb, at least one command", () => {
  assert.ok(MODULES.length, "the registry is empty");
  for (const m of MODULES) {
    assert.equal(typeof m.id, "string", "id");
    assert.ok(m.id, `${m.id}: empty id`);
    assert.ok(m.title, `${m.id}: empty title`);
    assert.ok(m.blurb, `${m.id}: empty blurb`);
    assert.ok(Array.isArray(m.commands) && m.commands.length, `${m.id}: no commands`);
    for (const c of m.commands) {
      assert.ok(c.id && c.label, `${m.id}/${c && c.id}: command needs an id and a label`);
    }
  }
});

test("every registry command has an implementation in the popup", () => {
  for (const m of MODULES) {
    assert.ok(COMMANDS[m.id], `${m.id}: the popup has no implementations for it at all`);
    for (const c of m.commands) {
      assert.equal(typeof COMMANDS[m.id][c.id], "function", `${m.id}/${c.id}: no implementation`);
    }
  }
});

test("all four claude-sessions commands open the module's own page with the claude.ai tab id, and say so", async () => {
  // the command is a plain tab open — pinned here against an injected tabs stand-in, no
  // real chrome. The open carries the matched tab's id as a query BEFORE the hash
  // (archive, rename and delete send through that tab, TASK-71; the hash must stay
  // last, or the page's section lookup reads "?tab=…" as part of it). Each command
  // lands on its own section: #export, then #rename, then #archive, then #delete, in
  // the commands' order. A tabless call opens the page bare.
  const created = [];
  globalThis.chrome = {
    runtime: { getURL: (p) => `chrome-extension://test-extension-id/${p}` },
  };
  const tabs = { create: async (o) => { created.push(o); return { id: 9 }; } };
  try {
    const m = match("https://claude.ai/code");
    assert.ok(m && m.id === "claude-sessions");
    assert.deepEqual(m.commands.map((c) => c.id), ["export", "rename", "archive", "delete"]);
    for (const c of m.commands) {
      const said = await COMMANDS["claude-sessions"][c.id]({ id: 7 }, { tabs });
      assert.equal(said, "Opened the sessions page.");
    }
    await COMMANDS["claude-sessions"].rename(undefined, { tabs });
    assert.deepEqual(created, [
      { url: "chrome-extension://test-extension-id/src/modules/claude-sessions/page.html?tab=7#export" },
      { url: "chrome-extension://test-extension-id/src/modules/claude-sessions/page.html?tab=7#rename" },
      { url: "chrome-extension://test-extension-id/src/modules/claude-sessions/page.html?tab=7#archive" },
      { url: "chrome-extension://test-extension-id/src/modules/claude-sessions/page.html?tab=7#delete" },
      { url: "chrome-extension://test-extension-id/src/modules/claude-sessions/page.html#rename" },
    ]);
  } finally {
    delete globalThis.chrome; // the stub never leaks past this test
  }
});

test("the chat outputs command opens the module's own page with the claude.ai tab id, and says so", async () => {
  // like the sessions commands, the command is a plain tab open — but the page runs
  // against the claude.ai tab the popup matched, so the open carries its id as a
  // query (the page's probe reads that tab's resource timeline).
  const created = [];
  globalThis.chrome = {
    runtime: { getURL: (p) => `chrome-extension://test-extension-id/${p}` },
  };
  const tabs = { create: async (o) => { created.push(o); return { id: 9 }; } };
  try {
    const m = match("https://claude.ai/chat");
    assert.ok(m && m.id === "claude-chat");
    const said = await COMMANDS["claude-chat"].outputs({ id: 7 }, { tabs });
    assert.equal(said, "Opened the chat outputs page.");
    assert.deepEqual(created, [
      { url: "chrome-extension://test-extension-id/src/modules/claude-chat/page.html?tab=7" },
    ]);
  } finally {
    delete globalThis.chrome; // the stub never leaks past this test
  }
});

test("the chat outputs command without a tab opens the bare page and says so", async () => {
  // a tabless open (the tests — the popup always passes its matched tab)
  // still opens the page — it explains itself there — with no ?tab= query at all.
  const created = [];
  globalThis.chrome = {
    runtime: { getURL: (p) => `chrome-extension://test-extension-id/${p}` },
  };
  const tabs = { create: async (o) => { created.push(o); return { id: 9 }; } };
  try {
    const said = await COMMANDS["claude-chat"].outputs(undefined, { tabs });
    assert.equal(said, "Opened the chat outputs page.");
    assert.deepEqual(created, [
      { url: "chrome-extension://test-extension-id/src/modules/claude-chat/page.html" },
    ]);
  } finally {
    delete globalThis.chrome; // the stub never leaks past this test
  }
});

test("the replika save command opens the module's own page with the tab id, and says so", async () => {
  // like the chat outputs page, the page runs against the tab the popup matched: its
  // probe reads that tab's localStorage, so the open carries its id as a query.
  const created = [];
  globalThis.chrome = {
    runtime: { getURL: (p) => `chrome-extension://test-extension-id/${p}` },
  };
  const tabs = { create: async (o) => { created.push(o); return { id: 9 }; } };
  try {
    const m = match("https://my.replika.com/");
    assert.ok(m && m.id === "replika");
    assert.deepEqual(m.commands.map((c) => c.id), ["save"]);
    assert.equal(m.commands[0].label, "Save everything");
    const said = await COMMANDS.replika.save({ id: 7 }, { tabs });
    assert.equal(said, "Opened the Replika page.");
    assert.deepEqual(created, [
      { url: "chrome-extension://test-extension-id/src/modules/replika/page.html?tab=7" },
    ]);
  } finally {
    delete globalThis.chrome; // the stub never leaks past this test
  }
});

test("the replika save command without a tab opens the bare page and says so", async () => {
  const created = [];
  globalThis.chrome = {
    runtime: { getURL: (p) => `chrome-extension://test-extension-id/${p}` },
  };
  const tabs = { create: async (o) => { created.push(o); return { id: 9 }; } };
  try {
    const said = await COMMANDS.replika.save(undefined, { tabs });
    assert.equal(said, "Opened the Replika page.");
    assert.deepEqual(created, [
      { url: "chrome-extension://test-extension-id/src/modules/replika/page.html" },
    ]);
  } finally {
    delete globalThis.chrome; // the stub never leaks past this test
  }
});

test("CLAUDE.md lists the exact modules in the registry", () => {
  const claude = readFileSync(new URL("../CLAUDE.md", import.meta.url), "utf8");
  // stop at a sentence-ending period (whitespace or EOL) so dotted names like claude.ai don't truncate it
  const m = claude.match(/\(`src\/modules\/registry\.js`\):\s*([\s\S]*?)\.(?=\s|$)/);
  assert.ok(m, "CLAUDE.md module list line not found");
  const listed = m[1].replace(/\s+/g, " ").trim().split(/,\s*|\s+and\s+/);
  assert.deepEqual(listed, MODULES.map((mod) => mod.title));
});
