// The Etsy module's pure half, ported from the console script in docs/design/etsy-script-spec.md
// — the script is the spec. Everything runs against an injected fetch stand-in: no test
// may open a socket, and the invariants the unit spec names (the stale >= 2 stop rule,
// the cumulative offset paging, the payload's shape, the timestamped filename) are pinned here
// one by one.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// a red line under every test, like claude-sessions-export.test.js: an un-injected fetch
// is a bug
globalThis.fetch = async () => { throw new Error("no network in tests: inject a fetch stand-in"); };

const { messagesIn, parseIds, ignoredTokens, ignoredLine, prefillState, collectConversations, serializePayload, outputName, finishMessage, failureLines, counted }
  = await import("../src/modules/etsy/messages.js");
const { match } = await import("../src/modules/registry.js");
const { COMMANDS } = await import("../src/popup/commands.js");

// the per-file copy of the stand-in pattern in test/claude-sessions-export.test.js (its
// `standIn`): routes keyed by the queryless URL (the endpoint's own query moves per page),
// a route is a function of the page index this URL has already answered, returning the
// JSON body. A `status` outside 200-299 answers !ok.
const standIn = (routes) => {
  const calls = [];
  const counts = new Map();
  const fetch = async (url, opts = {}) => {
    calls.push({ url, opts });
    const base = url.split("?")[0];
    const route = routes[base];
    if (!route) throw new Error(`no stand-in for ${url}`);
    const n = counts.get(base) || 0;
    counts.set(base, n + 1);
    const out = route(n);
    const status = out && out.status;
    if (status && (status < 200 || status >= 300)) return { ok: false, status, json: async () => out };
    return { ok: true, status: 200, json: async () => out };
  };
  fetch.calls = calls;
  return fetch;
};

// one message as the endpoint carries it
const msg = (id, create_date = 0, message_order = 0) => ({ conversation_message_id: id, create_date, message_order });
const url = (id) => `https://www.etsy.com/api/v3/ajax/member/conversations/detail/${id}/message-list`;

test("messagesIn finds every conversation_message_id carrier, wherever it is nested", () => {
  const carrier = { conversation_message_id: 7 };
  // several levels deep, through arrays and through objects without the key
  const deep = { a: [1, { b: [{ c: { d: carrier } }] }] };
  assert.deepEqual(messagesIn(deep), [carrier]);
  assert.deepEqual(messagesIn({ x: 1, y: "text", z: [carrier] }), [carrier]);
  assert.deepEqual(messagesIn([carrier, [carrier]]), [carrier, carrier]);
  // non-carrier leaves are excluded, not collected
  assert.deepEqual(messagesIn({ leaf: 3, nested: { deeper: null } }), []);
});

test("parseIds splits on spaces, commas and newlines, and drops junk tokens", () => {
  assert.deepEqual(parseIds("1, 2,3 4"), ["1", "2", "3", "4"]);
  assert.deepEqual(parseIds("1\n2\t3"), ["1", "2", "3"]);
  assert.deepEqual(parseIds("12a, 34, x"), ["34"]);
  assert.deepEqual(parseIds(""), []);
  assert.deepEqual(parseIds("junk"), []);
});

test("parseIds falls back to the /messages/ pathname, and text beats pathname", () => {
  assert.deepEqual(parseIds("", "/messages/123"), ["123"]);
  assert.deepEqual(parseIds("", "/shop/thing"), []);
  assert.deepEqual(parseIds("", ""), []);
  assert.deepEqual(parseIds("9", "/messages/123"), ["9"]);
  // only a box with no tokens falls back: junk alone never exports the open tab's
  // conversation (whitespace, bare commas and punctuation alone hold no tokens, and the
  // page refuses none of them)
  assert.deepEqual(parseIds("junk", "/messages/123"), []);
  assert.deepEqual(parseIds("12a, x", "/messages/123"), []);
  for (const box of [" \n ", ", ,", "...", "();", '""']) {
    assert.deepEqual(parseIds(box, "/messages/123"), ["123"], JSON.stringify(box));
    assert.deepEqual(ignoredTokens(box), [], JSON.stringify(box));
  }
});

test("parseIds takes the id out of a pasted conversation link, in any of its forms", () => {
  assert.deepEqual(parseIds("https://www.etsy.com/messages/222"), ["222"]);
  assert.deepEqual(parseIds("111, etsy.com/messages/333?ref=hdr_user_menu-messages, /messages/444/"), ["111", "333", "444"]);
  assert.deepEqual(parseIds("https://www.etsy.com/messages/555#x"), ["555"]);
  // a link elsewhere on etsy is not a conversation
  assert.deepEqual(parseIds("https://www.etsy.com/listing/666/thing"), []);
});

test("parseIds keeps the first of each id: a repeat (bare or linked) is not exported twice", () => {
  assert.deepEqual(parseIds("111, 222, 111 https://www.etsy.com/messages/222"), ["111", "222"]);
});

test("ignoredTokens names every token that is neither an id nor a conversation link", () => {
  assert.deepEqual(ignoredTokens("12a, 34, x https://www.etsy.com/messages/5 https://www.etsy.com/listing/6"),
    ["12a", "x", "https://www.etsy.com/listing/6"]);
  assert.deepEqual(ignoredTokens("1, 2\n3"), []);
  assert.deepEqual(ignoredTokens(""), []);
});

test("a pasted sentence's wrapping punctuation doesn't hide an id or a link", () => {
  assert.deepEqual(parseIds("(https://www.etsy.com/messages/123). <https://etsy.com/messages/9> \"77\"; 88."),
    ["123", "9", "77", "88"]);
  assert.deepEqual(ignoredTokens("(https://www.etsy.com/messages/123). <https://etsy.com/messages/9> \"77\"; 88."), []);
  // curly quotes, as an email or a document pastes them, built from code points so the
  // source carries no escape to mis-transcribe
  const [ldq, rdq, lsq, rsq] = [0x201c, 0x201d, 0x2018, 0x2019].map((c) => String.fromCharCode(c));
  const curly = `${ldq}77${rdq}, ${lsq}88${rsq}. ${ldq}https://www.etsy.com/messages/5${rdq}`;
  assert.deepEqual(parseIds(curly), ["77", "88", "5"]);
  assert.deepEqual(ignoredTokens(curly), []);
});

test("a comma inside a link doesn't split off a stray id", () => {
  assert.deepEqual(parseIds("https://www.etsy.com/messages/9?x=1,2"), ["9"]);
  assert.deepEqual(parseIds("1,2, https://www.etsy.com/messages/9?x=1,2,3"), ["1", "2", "9"]);
});

test("a comma-joined run holding a link still splits when the whole isn't one link", () => {
  assert.deepEqual(parseIds("1,2,https://etsy.com/messages/3"), ["1", "2", "3"]);
  assert.deepEqual(parseIds("https://www.etsy.com/messages/9,10"), ["9", "10"]);
  assert.deepEqual(ignoredTokens("1,2/3"), ["2/3"]);
});

test("only an etsy.com link (or a bare /messages/ path) counts; the host is case-blind", () => {
  assert.deepEqual(ignoredTokens("https://example.com/messages/9 https://etsy.com.evil.example/messages/8"),
    ["https://example.com/messages/9", "https://etsy.com.evil.example/messages/8"]);
  assert.deepEqual(parseIds("HTTPS://WWW.ETSY.COM/messages/7 https://www.etsy.com/Messages/6"), ["7", "6"]);
});

test("ignoredLine names up to five tokens, then counts the rest", () => {
  assert.equal(ignoredLine(["a"]), 'Not a conversation id or link: "a". Give ids (123456789) or etsy.com/messages/<id> links, then save again.');
  assert.equal(ignoredLine(["a", "b", "c", "d", "e", "f", "g"]),
    'Not a conversation id or link: "a", "b", "c", "d", "e", and 2 more. Give ids (123456789) or etsy.com/messages/<id> links, then save again.');
});

test("two consecutive pages adding nothing stop the walk, and pages counts every page", async () => {
  const same = [msg(1), msg(2)];
  const fetch = standIn({ [url("111")]: () => same });
  const convos = await collectConversations(["111"], { fetch, sleep: async () => {} });
  // the walk stopped by itself (the route never empties); the upper bound stays loose so
  // a one-page-earlier stop keeps THIS pin green and reddens only the
  // one-stale-continues pin below
  assert.ok(fetch.calls.length <= 3, `the walk stopped (fetches: ${fetch.calls.length})`);
  assert.equal(convos[0].pages, fetch.calls.length, "pages counts the stale pages too");
  assert.deepEqual(convos[0].messages.map((m) => m.conversation_message_id), [1, 2]);
  assert.equal(convos[0].error, undefined);
});

test("ONE stale page followed by a page with new ids keeps the walk going", async () => {
  const pages = [[msg(1), msg(2)], [msg(1), msg(2)], [msg(3), msg(4)], []];
  const fetch = standIn({ [url("111")]: (n) => pages[n] });
  const convos = await collectConversations(["111"], { fetch, sleep: async () => {} });
  assert.equal(fetch.calls.length, 4, "the walk continued past the single stale page");
  assert.deepEqual(convos[0].messages.map((m) => m.conversation_message_id), [1, 2, 3, 4]);
  assert.equal(convos[0].pages, 4);
  assert.equal(convos[0].error, undefined);
});

test("an empty page breaks immediately, even right after a fresh one", async () => {
  const pages = [[msg(1)], []];
  const fetch = standIn({ [url("111")]: (n) => pages[n] });
  const convos = await collectConversations(["111"], { fetch, sleep: async () => {} });
  assert.equal(fetch.calls.length, 2);
  assert.equal(convos[0].pages, 2);
  assert.deepEqual(convos[0].messages.map((m) => m.conversation_message_id), [1]);
  assert.equal(convos[0].error, undefined);
});

test("page overlap is real: an id repeated across pages is never duplicated", async () => {
  const pages = [[msg(1), msg(2)], [msg(2), msg(3)], []];
  const fetch = standIn({ [url("111")]: (n) => pages[n] });
  const convos = await collectConversations(["111"], { fetch, sleep: async () => {} });
  assert.deepEqual(convos[0].messages.map((m) => m.conversation_message_id), [1, 2, 3]);
  assert.equal(convos[0].pages, 3);
});

test("each page attempt carries the cumulative offset on the exact path and query", async () => {
  const pages = [[msg(1), msg(2)], [msg(3)], [msg(4)], []];
  const fetch = standIn({ [url("111")]: (n) => pages[n] });
  await collectConversations(["111"], { fetch, sleep: async () => {} });
  assert.deepEqual(fetch.calls.map((c) => c.url), [
    `${url("111")}?offset=0&fetch_older=true&load_shop_convos=false`,
    `${url("111")}?offset=2&fetch_older=true&load_shop_convos=false`,
    `${url("111")}?offset=3&fetch_older=true&load_shop_convos=false`,
    `${url("111")}?offset=4&fetch_older=true&load_shop_convos=false`,
  ]);
  // the fetch rides the page's session, asking Etsy for JSON, with a per-page timeout signal
  assert.ok(fetch.calls[0].opts.signal instanceof AbortSignal, "the fetch carries an abort timeout");
  assert.notEqual(fetch.calls[0].opts.signal, fetch.calls[1].opts.signal, "a fresh timeout signal per page");
  assert.deepEqual(fetch.calls[0].opts, {
    credentials: "include",
    headers: { accept: "application/json" },
    signal: fetch.calls[0].opts.signal,
  });
});

test("a fetch that times out records the error on its conversation; the next id still runs", async () => {
  const fetch = async (u) => {
    if (u.includes("/111/")) throw new DOMException("The operation timed out.", "TimeoutError");
    return { ok: true, status: 200, json: async () => [msg(9)] };
  };
  const convos = await collectConversations(["111", "222"], { fetch, sleep: async () => {} });
  assert.equal(convos[0].error, "timed out after 60 s at offset 0");
  assert.deepEqual(convos[1].messages.map((m) => m.conversation_message_id), [9]);
  assert.equal(convos[1].error, undefined);
});

test("timeoutMs reaches the abort signal: a fetch that never answers ends as a timeout", async () => {
  const fetch = (u, opts) => new Promise((_, reject) => {
    opts.signal.addEventListener("abort", () => reject(opts.signal.reason));
  });
  const convos = await collectConversations(["111"], { fetch, sleep: async () => {}, timeoutMs: 1 });
  assert.equal(convos[0].error, "timed out after 0.001 s at offset 0");
});

test("a timeout on a later page names that page's offset", async () => {
  const fetch = async (u) => {
    if (!u.includes("offset=0&")) throw new DOMException("The operation timed out.", "TimeoutError");
    return { ok: true, status: 200, json: async () => [msg(1), msg(2), msg(3)] };
  };
  const convos = await collectConversations(["111"], { fetch, sleep: async () => {} });
  assert.equal(convos[0].error, "timed out after 60 s at offset 3");
  assert.equal(convos[0].messages.length, 3);
});

test("a body read the timeout aborts is a timeout, not a sign-out", async () => {
  const fetch = async (u, opts) => ({
    ok: true,
    status: 200,
    json: () => new Promise((_, reject) => {
      opts.signal.addEventListener("abort", () => reject(opts.signal.reason));
    }),
  });
  const convos = await collectConversations(["111"], { fetch, sleep: async () => {}, timeoutMs: 1 });
  assert.doesNotMatch(convos[0].error, /signed out/);
  assert.equal(convos[0].error, "timed out after 0.001 s at offset 0");
});

test("an AbortError the page's timeout caused reads as timed out; any other abort reads as stopped", async () => {
  // a read the timeout signal ended, surfacing as a plain AbortError (older engines)
  const late = (u, opts) => new Promise((_, reject) => {
    opts.signal.addEventListener("abort", () => reject(new DOMException("The operation was aborted.", "AbortError")));
  });
  let convos = await collectConversations(["111"], { fetch: late, sleep: async () => {}, timeoutMs: 1 });
  assert.equal(convos[0].error, "timed out after 0.001 s at offset 0");
  // an abort while the page's own signal is still live is not a timeout: it says stopped
  const stopped = async (u) => {
    if (!u.includes("offset=0&")) throw new DOMException("The operation was aborted.", "AbortError");
    return { ok: true, status: 200, json: async () => [msg(1), msg(2)] };
  };
  convos = await collectConversations(["111"], { fetch: stopped, sleep: async () => {} });
  assert.equal(convos[0].error, "stopped at offset 2");
  assert.equal(convos[0].messages.length, 2);
  // the same in the body read: a live signal, an AbortError, a stop and not a sign-out
  const body = async () => ({ ok: true, status: 200, json: async () => { throw new DOMException("aborted", "AbortError"); } });
  convos = await collectConversations(["111"], { fetch: body, sleep: async () => {} });
  assert.equal(convos[0].error, "stopped at offset 0");
});

test("a !ok page marks its conversation with the HTTP error; the next id still runs", async () => {
  const fetch = async (u) => {
    if (u.includes("/111/")) return { ok: false, status: 403, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => [msg(9)] };
  };
  const convos = await collectConversations(["111", "222"], { fetch, sleep: async () => {} });
  assert.deepEqual(convos.map((c) => c.id), ["111", "222"]);
  assert.equal(convos[0].error, "HTTP 403 at offset 0");
  assert.deepEqual(convos[1].messages.map((m) => m.conversation_message_id), [9]);
  assert.equal(convos[1].error, undefined);
});

test("a 200 whose json() throws is the signed-out error; the next id still runs", async () => {
  // Etsy's login page answers 200 with HTML, not JSON: json() throws. The walk says
  // signed out instead of leaking the parser's message, and the next id still runs.
  const fetch = async (u) => {
    if (u.includes("/111/")) {
      return {
        ok: true,
        status: 200,
        json: async () => { throw new SyntaxError("Unexpected token '<', \"<html>...\" is not valid JSON"); },
      };
    }
    return { ok: true, status: 200, json: async () => [msg(9)] };
  };
  const convos = await collectConversations(["111", "222"], { fetch, sleep: async () => {} });
  assert.equal(convos[0].error, "not JSON (signed out of Etsy?) at offset 0");
  assert.deepEqual(convos[1].messages.map((m) => m.conversation_message_id), [9]);
  assert.equal(convos[1].error, undefined);
});

test("messages sort by create_date asc, ties by message_order asc, missing create_date as 0", async () => {
  const pages = [[msg(1, 100, 2), msg(2, 100, 1), msg(3, 50, 0), msg(4)], []];
  const fetch = standIn({ [url("111")]: (n) => pages[n] });
  const convos = await collectConversations(["111"], { fetch, sleep: async () => {} });
  assert.deepEqual(convos[0].messages.map((m) => m.conversation_message_id), [4, 3, 2, 1]);
});

test("the page cap stops the walk with no error, and marks it truncated", async () => {
  let n = 0;
  const fetch = standIn({ [url("111")]: () => [msg(++n)] }); // every page brings something new
  const convos = await collectConversations(["111"], { fetch, sleep: async () => {}, maxPages: 5 });
  assert.equal(convos[0].pages, 5);
  assert.equal(fetch.calls.length, 5);
  assert.equal(convos[0].error, undefined);
  assert.equal(convos[0].truncated, true);
});

test("a walk that ends on its own is never truncated, even on the cap's last page", async () => {
  // the third page is empty: the walk breaks on it, the same page that reaches maxPages
  const pages = [[msg(1)], [msg(2)], []];
  const fetch = standIn({ [url("111")]: (k) => pages[k] });
  const convos = await collectConversations(["111"], { fetch, sleep: async () => {}, maxPages: 3 });
  assert.equal(convos[0].pages, 3);
  assert.equal(convos[0].truncated, undefined);
  assert.ok(!("truncated" in convos[0]), "the field is absent, so an uncapped file keeps the script's shape");
});

test("a cap below one page is refused before any fetch", async () => {
  for (const maxPages of [0, -1, 0.5, NaN, "3"]) {
    const fetch = standIn({ [url("111")]: () => [msg(1)] });
    await assert.rejects(collectConversations(["111"], { fetch, sleep: async () => {}, maxPages }), RangeError, String(maxPages));
    assert.equal(fetch.calls.length, 0);
  }
});

test("an answer with no messages and no error is marked empty in the file; others carry no empty field", async () => {
  const fetch = async (u) => {
    if (u.includes("/111/")) return { ok: true, status: 200, json: async () => [] };
    if (u.includes("/222/")) return { ok: false, status: 404, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => (u.includes("offset=0&") ? [msg(9)] : []) };
  };
  const convos = await collectConversations(["111", "222", "333"], { fetch, sleep: async () => {} });
  assert.equal(convos[0].empty, true);
  assert.ok(!("empty" in convos[1]), "an error explains the missing messages: no empty marker");
  assert.ok(!("empty" in convos[2]), "a conversation with messages keeps the script's shape");
  assert.equal(JSON.parse(serializePayload(convos)).conversations[0].empty, true);
});

test("sleeps: one per continuing page attempt, none on the break, one trailing per conversation", async () => {
  const sleeps = [];
  const sleep = async (ms) => { sleeps.push(ms); };
  const pages = [[msg(1), msg(2)], [msg(3)], []];
  const fetch = standIn({ [url("111")]: (n) => pages[n] });
  await collectConversations(["111"], { fetch, sleep, pauseMs: 400 });
  assert.deepEqual(sleeps, [400, 400, 400]);
});

test("the trailing sleep fires after every conversation, including the last", async () => {
  const sleeps = [];
  const sleep = async (ms) => { sleeps.push(ms); };
  const fetch = async () => ({ ok: true, status: 200, json: async () => [] }); // empty: no inter-page sleep
  await collectConversations(["111", "222"], { fetch, sleep, pauseMs: 7 });
  assert.deepEqual(sleeps, [7, 7]);
});

// the payload: the script's shape. Leket hides no name (whoever reads the file does),
// so the file carries no redact field and its text is the plain serialization
const METHOD =
  "Collected with Leket's Etsy module on etsy.com. " +
  "Each conversation was paged through /api/v3/ajax/member/conversations/detail/<id>/message-list " +
  "(offset, fetch_older=true) and deduped on conversation_message_id; message objects are as Etsy returned them.";

test("serializePayload: the script's payload shape, as Etsy returned the messages", () => {
  const convo = { id: "111", url: "https://www.etsy.com/messages/111", pages: 1, messages: [msg(1)] };
  const out = serializePayload([convo], { extractedAt: "2026-11-05T00:00:00.000Z" });
  const expected = {
    source: "etsy",
    extracted_at: "2026-11-05T00:00:00.000Z",
    method: METHOD,
    conversations: [convo],
  };
  assert.deepEqual(JSON.parse(out), expected);
  // the field order is pinned too: source, extracted_at, method, conversations
  assert.deepEqual(Object.keys(JSON.parse(out)), Object.keys(expected));
  assert.equal(out, JSON.stringify(expected, null, 1), "indent is one space");
});

test("serializePayload: the default extracted_at is a real ISO instant", () => {
  const extractedAt = JSON.parse(serializePayload([])).extracted_at;
  assert.ok(!Number.isNaN(Date.parse(extractedAt)));
  assert.match(extractedAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
});

test("outputName carries UTC date and time to the second (YYYY-MM-DD-HHMMSSZ)", () => {
  assert.equal(outputName(new Date("2026-11-05T14:12:00Z")), "etsy-conversations-2026-11-05-141200Z.json");
  // negative offset rolling over UTC midnight + single-digit seconds + ms truncated
  assert.equal(outputName(new Date("2026-01-30T19:30:05.987-05:00")), "etsy-conversations-2026-01-31-003005Z.json");
  // two saves a second apart on the same day land in separate, ascending names
  const a = outputName(new Date("2026-11-05T14:12:00Z"));
  const b = outputName(new Date("2026-11-05T14:12:01Z"));
  assert.notEqual(a, b);
  assert.ok(b > a, `${b} sorts after ${a}`);
});

test("the registry matches www.etsy.com on any path, and nothing else", () => {
  assert.equal(match("https://www.etsy.com/messages/123").id, "etsy");
  assert.equal(match("https://www.etsy.com/").id, "etsy");
  assert.equal(match("https://ebay.com/"), null);
});

test("the etsy command is wired in the popup", () => {
  assert.equal(typeof COMMANDS.etsy.messages, "function");
});

// the storage permission is pinned to its one user in panel-move.test.js
test("the manifest carries the etsy host permission", () => {
  const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8"));
  assert.ok(manifest.host_permissions.includes("https://www.etsy.com/*"));
});

// etsy.com only redirects to www.etsy.com, so it is neither granted nor matched
test("the bare etsy.com host is not granted, and the registry does not match it", () => {
  const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8"));
  assert.ok(!manifest.host_permissions.includes("https://etsy.com/*"));
  assert.equal(match("https://etsy.com/messages/1"), null);
});

test("the etsy open carries the matched tab's id as a query; a tabless call opens the page bare", async () => {
  const created = [];
  globalThis.chrome = {
    runtime: { getURL: (p) => `chrome-extension://test-extension-id/${p}` },
  };
  const fake = { create: async (o) => { created.push(o.url); return { id: 99 }; } };
  assert.equal(await COMMANDS.etsy.messages({ id: 5 }, { tabs: fake }), "Opened the Etsy page.");
  assert.equal(created.length, 1);
  assert.ok(created[0].endsWith("/src/modules/etsy/page.html?tab=5"), created[0]);
  assert.equal(await COMMANDS.etsy.messages(undefined, { tabs: fake }), "Opened the Etsy page.");
  assert.equal(created.length, 2);
  assert.ok(created[1].endsWith("/src/modules/etsy/page.html"), created[1]);
  assert.ok(!created[1].includes("?"), created[1]);
});

test("finishMessage: ok class only when saved with no errors, empty answers or capped walks; warn otherwise", () => {
  const cleanConvo = { id: "111", messages: [msg(1), msg(2)] };
  const errConvo = { id: "222", messages: [msg(3)], error: "HTTP 500 at offset 0" };
  const filename = "etsy-conversations-2026-11-05-141200Z.json";

  assert.deepEqual(
    finishMessage({ saved: true, conversations: [cleanConvo], filename }),
    { text: "Saved 1 conversation, 2 messages.", cls: "ok" },
  );

  // conversation errors force warn and name the error count
  assert.deepEqual(
    finishMessage({ saved: true, conversations: [cleanConvo, errConvo], filename }),
    { text: "Saved 2 conversations, 3 messages, 1 with errors (listed in the file).", cls: "warn" },
  );

  // interrupted/refused (false) and no-word (null) saves always warn
  assert.deepEqual(
    finishMessage({ saved: false, conversations: [cleanConvo], filename }),
    {
      text: `The download didn't finish — Chrome interrupted or refused it, and ${filename} was not saved. See Chrome's downloads.`,
      cls: "warn",
    },
  );
  assert.deepEqual(
    finishMessage({ saved: null, conversations: [cleanConvo], filename }),
    {
      text: "No word from Chrome in 15 minutes — the save may still be running; keep this tab open and this line will say how it ends.",
      cls: "warn",
    },
  );
});

test("finishMessage: the seq === runSeq guard drops a stale run's late finish and keeps the current run's", () => {
  const cleanConvo = { id: "111", messages: [msg(1)] };
  const filename = "etsy-conversations-2026-11-05-141200Z.json";
  assert.equal(
    finishMessage({ saved: true, conversations: [cleanConvo], filename, seq: 1, runSeq: 2 }),
    null,
  );
  assert.deepEqual(
    finishMessage({ saved: true, conversations: [cleanConvo], filename, seq: 2, runSeq: 2 }),
    { text: "Saved 1 conversation, 1 message.", cls: "ok" },
  );
});

test("page.js wires the pure decisions, and no redact remnant is left on the page", () => {
  const src = readFileSync(new URL("../src/modules/etsy/page.js", import.meta.url), "utf8");
  // overwrite avoids a "(1)" copy on a same-second rerun; distinct seconds land separately
  assert.match(src, /conflictAction: "overwrite"/);
  // onLate no longer checks the run itself: finish handing seq and runSeq to
  // finishMessage is what drops a stale run's late end, so both names are pinned
  assert.match(src, /finishMessage\(\{[^}]*\bseq\b[^}]*\}\)/);
  assert.match(src, /finishMessage\(\{[^}]*\brunSeq\b[^}]*\}\)/);
  // the click reads the ids box once, and both checks see that one reading
  assert.equal([...src.matchAll(/\$\("ids"\)\.value(?!\s*=[^=])/g)].length, 1, "one read of the ids box");
  assert.match(src, /ignoredTokens\(box\)/);
  assert.match(src, /parseIds\(box, tabPathname\)/);
  // the failure list comes from the pure helper, not an inline copy
  assert.match(src, /failures\(failureLines\(conversations\)\)/);
  // the picker's removal helper is the pure half's, imported — not a page copy
  assert.match(src, /import \{[^}]*\bwithoutPickerId\b[^}]*\} from "\.\/messages\.js"/);
  // the page serializes plainly and reads no config: whoever reads the file hides names
  assert.match(src, /serializePayload\(conversations\)/);
  const html = readFileSync(new URL("../src/modules/etsy/page.html", import.meta.url), "utf8");
  for (const [name, text] of [["page.js", src], ["page.html", html]]) {
    assert.doesNotMatch(text, /redact|chrome\.storage/i, `${name} still mentions redaction or storage`);
  }
  // the progress line counts through the same plural as the finish line
  assert.match(src, /\$\{counted\(seenSize, "message"\)\} — keep this tab open/);
  assert.equal(counted(1, "message"), "1 message");
  assert.equal(counted(0, "message"), "0 messages");
  assert.equal(counted(2, "conversation"), "2 conversations");
  // the refused-uncheck warning is one const, set once — in the picker's own element,
  // never in the listing line, whose "Found" and partial notices must survive every
  // picker clear. The sleep/wake and clear behaviours themselves are the smoke's
  // per-side probes; this pins the separation
  assert.match(src, /const boxWarning = "That conversation is already in the box/);
  assert.match(src, /pickStatus\.textContent = boxWarning/);
  // the negative half of the separation, so a revert to the shared element fails here
  // without Chromium too — any listStatus property assignment of the warning counts
  assert.doesNotMatch(src, /listStatus\.\w+\s*=\s*boxWarning/);
  assert.match(html, /id="etsy-pick-status"/);
  // both buttons sleep together: a Save leaves List clickable and a click there would
  // blank the save's status line and start a second walk (and symmetric), so either
  // handler passes the whole pair to busy
  assert.match(src, /busy\(\[e\.currentTarget, \$\("etsy-run"\)\]/);
  assert.match(src, /busy\(\[e\.currentTarget, \$\("etsy-list"\)\]/);
  // the partial list's line composes "warn" onto the element's at-rest advice class —
  // "warn" alone would strip .advice{color:var(--muted)} and the line loses its muted look
  assert.match(src, /className = "advice warn"/);
  // a download Chrome refuses outright frees its blob URL before the run's catch narrates it
  const code = src.split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n");
  assert.match(code, /saved = await trackDownload\([\s\S]*?\} catch \(err\) \{\s*URL\.revokeObjectURL\(blobUrl\);\s*throw err;\s*\}/);
});

test("finishMessage + failureLines: an empty answer and a capped walk warn and are listed", () => {
  const clean = { id: "111", messages: [msg(1)] };
  const empty = { id: "222", messages: [] };
  const capped = { id: "333", messages: [msg(2), msg(3)], truncated: true };
  const errored = { id: "444", messages: [], error: "HTTP 500 at offset 0" };
  const filename = "etsy-conversations-2026-11-05-141200Z.json";
  assert.deepEqual(
    finishMessage({ saved: true, conversations: [clean, empty], filename }),
    { text: "Saved 2 conversations, 1 message, 1 with no messages (wrong id?).", cls: "warn" },
  );
  assert.deepEqual(
    finishMessage({ saved: true, conversations: [clean, capped], filename }),
    { text: "Saved 2 conversations, 3 messages, 1 stopped at the page cap (older messages may be missing).", cls: "warn" },
  );
  // an errored conversation with no messages counts once, as an error, not also as empty
  assert.deepEqual(
    finishMessage({ saved: true, conversations: [clean, errored], filename }),
    { text: "Saved 2 conversations, 1 message, 1 with errors (listed in the file).", cls: "warn" },
  );
  assert.deepEqual(failureLines([clean, empty, capped, errored]), [
    "222: no messages — check the id",
    "333: stopped at the page cap — older messages may be missing",
    "444: HTTP 500 at offset 0",
  ]);
  assert.deepEqual(failureLines([clean]), []);
});

test("prefillState: conversation tab keeps More options closed; non-conversation vs tabless split wording", () => {
  assert.deepEqual(prefillState("/messages/12345"), {
    ids: ["12345"],
    openMore: false,
    note: "Ready to save conversation 12345 from your open Etsy tab.",
  });
  for (const pathname of ["", "/messages", "/messages/", "/shop/example"]) {
    const state = prefillState(pathname, { hasTab: true });
    assert.deepEqual(state.ids, [], JSON.stringify(pathname));
    assert.equal(state.openMore, true, JSON.stringify(pathname));
    assert.match(state.note, /No Etsy conversation was open in that tab/, JSON.stringify(pathname));
  }
  for (const pathname of ["", "/messages/12345"]) {
    const tabless = prefillState(pathname, { hasTab: false });
    assert.deepEqual(tabless.ids, [], JSON.stringify(pathname));
    assert.equal(tabless.openMore, true, JSON.stringify(pathname));
    assert.match(tabless.note, /This page isn't linked to an Etsy tab/, JSON.stringify(pathname));
    assert.doesNotMatch(tabless.note, /in that tab/, JSON.stringify(pathname));
  }
});
