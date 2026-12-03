// TASK-75's inbox checklist, pinned one invariant at a time: the initial_data extractor
// (the marker, every occurrence walked, the backward brace walk, string-awareness), the
// /messages/?page=N pager (cross-page dedupe, the 0-new stop, the cap that is never
// silent, the split read-failure messages: transport vs a page that isn't the inbox),
// and the checklist row label (missing-field fallbacks, the unread marker as text).
// Everything runs against an injected fetch stand-in, like etsy.test.js: no test may
// open a socket. The em-dash the row label carries is built from its code point, so a
// mis-escaped source reddens here rather than passing.
import { test } from "node:test";
import assert from "node:assert/strict";

// a red line under every test, like etsy.test.js: an un-injected fetch is a bug
globalThis.fetch = async () => { throw new Error("no network in tests: inject a fetch stand-in"); };

const { extractConversationsData, listInboxConversations, rowText, withoutPickerId, DEFAULT_MAX_PAGES } = await import("../src/modules/etsy/messages.js");

const DASH = String.fromCharCode(0x2014);
const INBOX = "https://www.etsy.com/messages/";

// one conversation as the listing pages embed them: the id numeric and unquoted, the
// timestamp Etsy's preformatted display string (probed 12-03 — no epoch exists), names
// invented
const convo = (id, over = {}) => ({ conversation_id: id, title: "a widget", display_name: "Betsy Fakeperson",
  timestamp: "Nov 2, 2024", is_unread: false, conversation_url: `https://www.etsy.com/messages/${id}`, ...over });
const DATA = (conversations) => ({ hasConversationsData: true, conversations });
const docWith = (payload) => `<!doctype html><html><body><p>an inbox</p><script>${payload}</script></body></html>`;
const dataDoc = (rows) => docWith(`window.initial_data = ${JSON.stringify(DATA(rows))};`);

// the per-file copy of etsy.test.js's standIn, answering HTML text: routes keyed by the
// queryless URL (the endpoint's own query moves per page), a route a function of the
// page index this URL has already answered. A route returning an Error throws at the
// fetch; a `status` outside 200-299 answers !ok.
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
    if (out instanceof Error) throw out;
    const status = out.status;
    if (status && (status < 200 || status >= 300)) return { ok: false, status, text: async () => out.body };
    return { ok: true, status: 200, text: async () => out.body };
  };
  fetch.calls = calls;
  return fetch;
};

// ---- extractConversationsData ----

test("extractor: the window.initial_data = {...} form parses, ids numeric and unquoted", () => {
  const data = extractConversationsData(dataDoc([convo(424242), convo(424243)]));
  assert.ok(data, "the object came out");
  assert.equal(Array.isArray(data.conversations), true);
  // numeric ids parse natively: JSON.parse keeps them numbers; the row mapper String()s them
  assert.strictEqual(data.conversations[0].conversation_id, 424242);
  assert.strictEqual(data.conversations[1].conversation_id, 424243);
});

test("extractor: the var initial_data = {...} form parses too", () => {
  const data = extractConversationsData(docWith(`var initial_data = ${JSON.stringify(DATA([convo(7)]))};`));
  assert.deepEqual(data.conversations.map((c) => c.conversation_id), [7]);
});

test("extractor: the initial_data = JSON.parse(\"escaped\") form parses through its escapes", () => {
  // the whole object rides inside a JSON string literal, its quotes backslash-escaped
  const escaped = `initial_data = JSON.parse(${JSON.stringify(JSON.stringify(DATA([convo(9)])))})`;
  const data = extractConversationsData(docWith(escaped));
  assert.deepEqual(data.conversations.map((c) => c.conversation_id), [9]);
});

test("extractor: walks back past nested braces to the object that holds the marker", () => {
  // conversations sit before the marker, so nested row objects stand between the outer
  // object's brace and the marker: each inner candidate parses but holds no
  // conversations array, and the walk keeps going back
  const swapped = { conversations: [{ title: "a widget" }, convo(5)], hasConversationsData: true };
  const data = extractConversationsData(docWith(`window.initial_data = ${JSON.stringify(swapped)};`));
  assert.ok(Array.isArray(data.conversations));
  assert.equal(data.conversations.length, 2);
});

test("extractor: a marker inside an unrelated script finds no conversations object", () => {
  const html = docWith(`if (state.hasConversationsData) { renderInbox(); }`);
  assert.equal(extractConversationsData(html), null);
});

test("extractor: an unrelated mention before the real embed doesn't hide the embed", () => {
  const html = `<!doctype html><html><body><script>if (state.hasConversationsData) { renderInbox(); }</script>`
    + `<script>window.initial_data = ${JSON.stringify(DATA([convo(3)]))};</script></body></html>`;
  const data = extractConversationsData(html);
  assert.deepEqual(data.conversations.map((c) => c.conversation_id), [3]);
});

test("extractor: a real embed first wins over a later unrelated mention", () => {
  const html = `<!doctype html><html><body><script>window.initial_data = ${JSON.stringify(DATA([convo(3)]))};</script>`
    + `<script>if (state.hasConversationsData) { renderInbox(); }</script></body></html>`;
  const data = extractConversationsData(html);
  assert.deepEqual(data.conversations.map((c) => c.conversation_id), [3]);
});

test("extractor: an escaped form whose title value holds a stray brace still parses", () => {
  // a brace inside a string VALUE desynced the depth-counting walk in the escaped form
  // (every quote there rides as \", so the walk never saw a string and the stray brace
  // ended the span early) — the round-3 finding
  const escaped = `initial_data = JSON.parse(${JSON.stringify(JSON.stringify(DATA([convo(9, { title: "price :}" })])))})`;
  const data = extractConversationsData(docWith(escaped));
  assert.deepEqual(data.conversations.map((c) => c.conversation_id), [9]);
});

test("extractor: the same stray-brace title in the plain window form parses too", () => {
  // the fix must not break the plain path: quotes there toggle strings natively
  const data = extractConversationsData(dataDoc([convo(9, { title: "price :}" })]));
  assert.deepEqual(data.conversations.map((c) => c.conversation_id), [9]);
});

test("extractor: an escaped form with a backslash and balanced quotes in a value still parses", () => {
  const title = `back\\slash and "quoted" text`;
  const escaped = `initial_data = JSON.parse(${JSON.stringify(JSON.stringify(DATA([convo(9, { title })])))})`;
  const data = extractConversationsData(docWith(escaped));
  assert.deepEqual(data.conversations.map((c) => c.conversation_id), [9]);
});

test("extractor: an escaped form with ONE embedded quote in a title parses", () => {
  // the embedded quote rides as the 4-char \\\" unit; a parity flip there ended the
  // span early and the whole listing failed — the round-4 finding
  const escaped = `initial_data = JSON.parse(${JSON.stringify(JSON.stringify(DATA([convo(9, { title: `8" frame` })])))})`;
  const data = extractConversationsData(docWith(escaped));
  assert.deepEqual(data.conversations.map((c) => c.conversation_id), [9]);
});

test("extractor: an embedded quote right before a brace in a value parses (escaped form)", () => {
  // parity flip plus a brace the miscounted walk would treat as the object's close
  const escaped = `initial_data = JSON.parse(${JSON.stringify(JSON.stringify(DATA([convo(9, { title: `8" }` })])))})`;
  const data = extractConversationsData(docWith(escaped));
  assert.deepEqual(data.conversations.map((c) => c.conversation_id), [9]);
});

test("extractor: a value ending in a literal backslash closes on the true delimiter (escaped form)", () => {
  // the value's backslash rides as \\\\, the delimiter after it as \" — six chars; the
  // 4-char value-unit consume must not eat the delimiter
  const escaped = `initial_data = JSON.parse(${JSON.stringify(JSON.stringify(DATA([convo(9, { title: `end\\` })])))})`;
  const data = extractConversationsData(docWith(escaped));
  assert.deepEqual(data.conversations.map((c) => c.conversation_id), [9]);
});

test("extractor: an escaped blob past the old 64 KB scan bound still parses", () => {
  // a real listing page runs ~250 KB and the escaped form doubles its quotes: the
  // forward scan must outlive a 64 KB payload
  const big = convo(9, { title: "x".repeat(70000) });
  const escaped = `initial_data = JSON.parse(${JSON.stringify(JSON.stringify(DATA([big])))})`;
  const data = extractConversationsData(docWith(escaped));
  assert.equal(data.conversations[0].title.length, 70000);
});

test("extractor: a non-JSON brace candidate before a real embed is skipped and the embed still parses", () => {
  // the unrelated mention's { not json at all never closes: a JSON object opens with a
  // quote in both regimes, so the candidate is refused without a scan, and the later
  // real embed wins
  const html = `<!doctype html><html><body><script>if (state.hasConversationsData) { not json at all, no close`
    + `<script>window.initial_data = ${JSON.stringify(DATA([convo(4)]))};</script></body></html>`;
  const data = extractConversationsData(html);
  assert.deepEqual(data.conversations.map((c) => c.conversation_id), [4]);
});

test("extractor: junk quote-led candidates earlier in the page never hide the real embed", () => {
  // the cap tries at most the nearest 3 quote-led candidates per marker occurrence; junk
  // objects that sit EARLIER in the text than the real object's opener are farther from
  // the marker, so the real opener is tried first and wins
  const junk = `{"renderHints": 1} {"tracking": 2} {"otherWidget": 3}`;
  const html = `<!doctype html><html><body><script>${junk}; renderInbox();</script>`
    + `<script>window.initial_data = ${JSON.stringify(DATA([convo(4)]))};</script></body></html>`;
  const data = extractConversationsData(html);
  assert.deepEqual(data.conversations.map((c) => c.conversation_id), [4]);
});

test("extractor: three unbalanced quote-led candidates exhaust the cap — null, even with a real embed behind them", () => {
  // the junk braces sit INSIDE the real object's first string value (raw {\" units), so
  // the backward walk — not string-aware, deliberately — meets them before the real
  // opener, and each scan runs to the end of the document without balancing. Before the
  // -2 sentinel those scans never counted against the cap, so the embed was still found
  // after three full-page scans; now each unbalanced scan is a try and three exhaust
  // the cap: the honest answer is null, not a page half-read
  const embed = 'window.initial_data = {"j": "x {\\"a \\"b {\\"c \\"d {\\"e \\"f \\"g ", "hasConversationsData": true, "conversations": []};';
  assert.equal(extractConversationsData(docWith(embed)), null);
});

test("extractor: two unbalanced quote-led candidates are under the cap — the embed is still found", () => {
  // the count property of the cap: two unbalanced scans leave one try to spare, and the
  // real opener behind them still wins
  const embed = 'window.initial_data = {"j": "x {\\"a \\"b {\\"c \\"d ", "hasConversationsData": true, "conversations": []};';
  const data = extractConversationsData(docWith(embed));
  assert.ok(data && Array.isArray(data.conversations), "the real embed is still found under the cap");
});

test("extractor: mixed budget — a shape refusal is free, two unbalanced scans plus one failed parse exhaust the cap", () => {
  // in ONE backward window: { not json is refused by braceSpan without a scan (-1, free),
  // {"p":} balances and costs a failed parse (try 1), then the two in-string {\" braces
  // each scan to the document's end (-2, tries 2 and 3) — the cap is hit by the counted
  // tries alone, and the embed behind them is never reached: null
  const embed = 'window.initial_data = {"j": "x {\\"a \\"b {\\"c ", "k": {"p":}, "note": { not json, "hasConversationsData": true};';
  assert.equal(extractConversationsData(docWith(embed)), null);
});

test("extractor: mixed budget — one unbalanced scan and one failed parse leave a try to spare, the refusal stays free, the embed is found", () => {
  // the same window under the cap: the {\"a... brace's odd \" units leave it open at the
  // object's close, so its scan runs to the end (-2, try 1); {\"p\": \"q\"} balances and
  // costs a parse to a row-less object (try 2); { not json is refused without a scan and
  // — the point — consumes nothing, or tries would hit 3 right here and the walk would
  // break before the real opener. It parses, and the embed is found
  const embed = 'window.initial_data = {"j": "{ not json {\\"p\\": \\"q\\"} {\\"a \\"b \\"c ", "hasConversationsData": true, "conversations": [{"conversation_id": 4}]};';
  const data = extractConversationsData(docWith(embed));
  assert.deepEqual(data.conversations.map((c) => c.conversation_id), [4]);
});

test("extractor: a conversations array over 2000 chars before its marker is outside the backward window — null, not a wrong inner object", () => {
  // the walk looks back at most 2000 chars from the marker (the real payload's marker
  // sits near its object's outer brace); here the rows stretch further than that, so
  // the outer brace is never a candidate and no inner row object may be mistaken for it
  const farRows = Array.from({ length: 12 }, (_, i) => convo(30 + i, { title: "t".repeat(200) }));
  const swapped = { conversations: farRows, hasConversationsData: true };
  assert.equal(extractConversationsData(docWith(`window.initial_data = ${JSON.stringify(swapped)};`)), null);
});

test("extractor: no marker at all returns null, never throws", () => {
  assert.equal(extractConversationsData(docWith("window.something_else = {};")), null);
  assert.equal(extractConversationsData("<!doctype html><html><body>sign in</body></html>"), null);
  assert.equal(extractConversationsData(""), null);
});

test("extractor: corrupt JSON returns null — truncated, and JS-object-but-not-JSON", () => {
  // truncated mid-object: no balanced span, nothing parses
  assert.equal(extractConversationsData(docWith(`window.initial_data = {"hasConversationsData": true, "conversations": [{"conversation_`)), null);
  // balanced braces but unquoted keys: valid JS, not JSON
  assert.equal(extractConversationsData(docWith("window.initial_data = {hasConversationsData: true, conversations: [];}")), null);
});

// ---- listInboxConversations ----

const rows20 = Array.from({ length: 20 }, (_, i) => convo(100 + i));
const rows20b = Array.from({ length: 20 }, (_, i) => convo(300 + i));
const rows17 = Array.from({ length: 17 }, (_, i) => convo(200 + i));
const pageDoc = (rows) => ({ body: dataDoc(rows) });
const pager = (pages) => standIn({ [INBOX]: (n) => pages[n] });

test("pager: a page shorter than page 1 ends the walk without fetching past it", async () => {
  // page 2's 17 rows are fewer than page 1's 20 — a fixed-size pagination never returns
  // a short non-final page, so the walk ends on it and page 3 is never fetched
  const fetch = pager([pageDoc(rows20), pageDoc(rows17), pageDoc(rows17)]);
  const out = await listInboxConversations({ fetch, sleep: async () => {} });
  assert.equal(out.rows.length, 37);
  assert.equal(out.pages, 2, "the short page contributed its rows and counts as a page");
  assert.equal(out.stoppedAtCap, false);
  assert.equal(fetch.calls.length, 2);
});

test("pager: an empty page past the end stops the walk uncounted", async () => {
  // page 1 is exactly full (20 rows); the empty page 2 adds nothing — it is not a page
  const fetch = pager([pageDoc(rows20), pageDoc([])]);
  const out = await listInboxConversations({ fetch, sleep: async () => {} });
  assert.equal(out.rows.length, 20);
  assert.equal(out.pages, 1);
  assert.equal(fetch.calls.length, 2);
});

test("pager: the result carries the cap actually used", async () => {
  const repeat = pager([pageDoc([convo(1)]), pageDoc([convo(1)])]);
  const out = await listInboxConversations({ fetch: repeat, sleep: async () => {} });
  assert.equal(out.maxPages, 50, "a maxPages-less call reports the default it ran with");
  let n = 0;
  const capped = standIn({ [INBOX]: () => pageDoc([convo(1000 + ++n)]) });
  const cappedOut = await listInboxConversations({ fetch: capped, sleep: async () => {}, maxPages: 3 });
  assert.equal(cappedOut.maxPages, 3, "a capped call reports the cap it stopped at");
});

test("pager: a repeated id across pages is never listed twice", async () => {
  // page 3 repeats page 2 in full (the backup stop), so the walk ends on it
  const fetch = pager([pageDoc([convo(1), convo(2)]), pageDoc([convo(2), convo(3)]), pageDoc([convo(2), convo(3)])]);
  const out = await listInboxConversations({ fetch, sleep: async () => {} });
  assert.deepEqual(out.rows.map((r) => r.id), ["1", "2", "3"]);
  assert.equal(out.pages, 2);
});

test("pager: null rows and rows without a conversation_id are skipped, not listed or fatal", async () => {
  // page 2 repeats page 1 exactly (full length, nothing new): the backup stop
  const fetch = pager([
    pageDoc([null, { title: "an id-less row" }, convo(1), convo(2)]),
    pageDoc([null, { title: "an id-less row" }, convo(1), convo(2)]),
  ]);
  const out = await listInboxConversations({ fetch, sleep: async () => {} });
  assert.deepEqual(out.rows.map((r) => r.id), ["1", "2"]);
  assert.equal(out.pages, 1);
});

test("pager: rows whose id isn't digits are skipped — only ids the save flow could use", async () => {
  const odd = [{ conversation_id: "abc" }, { conversation_id: { nested: 1 } }, { conversation_id: [1, 2] }, convo(5), convo(6)];
  // page 2 repeats page 1 (full length, nothing new): the backup stop
  const fetch = pager([pageDoc(odd), pageDoc(odd)]);
  const out = await listInboxConversations({ fetch, sleep: async () => {} });
  assert.deepEqual(out.rows.map((r) => r.id), ["5", "6"]);
  assert.equal(out.pages, 1);
});

test("pager: rows carry the mapped shape, numeric ids String()d, no url (the picker needs none)", async () => {
  const named = convo(424242, { title: "a widget", display_name: "Betsy Fakeperson", is_unread: true });
  const bare = { conversation_id: 424243 }; // no title, name, timestamp, is_unread
  const fetch = pager([pageDoc([named, bare]), pageDoc([])]);
  const { rows } = await listInboxConversations({ fetch, sleep: async () => {} });
  assert.strictEqual(rows[0].id, "424242");
  assert.equal(typeof rows[0].id, "string", "a numeric id comes back as a string");
  assert.deepEqual(rows[0], { id: "424242", title: "a widget", displayName: "Betsy Fakeperson",
    timestamp: "Nov 2, 2024", isUnread: true });
  assert.deepEqual(rows[1], { id: "424243", title: "", displayName: "", timestamp: undefined,
    isUnread: false });
});

test("pager: a failed fetch throws the transport message", async () => {
  const fetch = pager([new Error("network gone")]);
  await assert.rejects(listInboxConversations({ fetch, sleep: async () => {} }),
    { message: `Couldn't load your inbox pages ${DASH} check your connection and try again.` });
});

test("pager: a !ok page throws the transport message too (an interstitial, a redirect, a sign-in wall)", async () => {
  const fetch = pager([{ status: 302, body: "<!doctype html><html>sign in</html>" }]);
  await assert.rejects(listInboxConversations({ fetch, sleep: async () => {} }), /check your connection and try again/);
});

test("pager: a mid-walk transport failure carries the rows so far and the page it stopped at", async () => {
  // page 1 listed 20 rows, page 2's fetch died: the error rides with what was gathered,
  // so the page can show a partial list without passing it off as the whole inbox
  const fetch = pager([pageDoc(rows20), new Error("network gone")]);
  await assert.rejects(listInboxConversations({ fetch, sleep: async () => {} }),
    (err) => err.message === `Couldn't load your inbox pages ${DASH} check your connection and try again.`
      && Array.isArray(err.rows) && err.rows.length === 20 && err.rows[0].id === "100"
      && err.stoppedAt === 2);
});

test("pager: a page-1 transport failure attaches no rows — nothing was collected", async () => {
  const fetch = pager([new Error("network gone")]);
  await assert.rejects(listInboxConversations({ fetch, sleep: async () => {} }),
    (err) => err.message === `Couldn't load your inbox pages ${DASH} check your connection and try again.`
      && err.rows === undefined && err.stoppedAt === undefined);
});

test("pager: a page with no conversations data throws the same honest message, mid-walk too", async () => {
  // page 1 fine, page 2 an out-of-range answer that is not the inbox
  const fetch = pager([pageDoc(rows20), { body: "<!doctype html><html><body>sorry, moved</body></html>" }]);
  await assert.rejects(listInboxConversations({ fetch, sleep: async () => {} }), /signed out of Etsy, or Etsy changed its pages/);
});

test("pager: an embed whose < rides as a \\u003c escape parses (the serializer-common case)", async () => {
  // JSON-shared escapes decode through the parse: serializers escape < to \\u003c to
  // keep </script> from closing the tag, and the row comes out with the real character
  const html = 'window.initial_data = {"hasConversationsData": true, "conversations": [{"conversation_id": 11, "title": "a \\u003cwidget\\u003e"}]};';
  const fetch = standIn({ [INBOX]: () => ({ body: docWith(html) }) });
  const out = await listInboxConversations({ fetch, sleep: async () => {} });
  assert.deepEqual(out.rows, [{ id: "11", title: "a <widget>", displayName: "", timestamp: undefined, isUnread: false }]);
});

test("pager: an embed using a JS-only \\x3c escape fails the read and throws the honest read error", async () => {
  // \\x3c is not a JSON escape: both parses fail and the page says so by name — the
  // known, accepted failure mode, not a silent skip
  const html = 'window.initial_data = {"hasConversationsData": true, "conversations": [{"conversation_id": 11, "title": "a \\x3cwidget\\x3e"}]};';
  const fetch = standIn({ [INBOX]: () => ({ body: docWith(html) }) });
  await assert.rejects(listInboxConversations({ fetch, sleep: async () => {} }), /signed out of Etsy, or Etsy changed its pages/);
});

test("pager: the cap stops the walk and says so; a walk that ends on its own is never capped", async () => {
  let n = 0;
  const fetch = standIn({ [INBOX]: () => pageDoc([convo(1000 + ++n)]) }); // every page adds something new
  const capped = await listInboxConversations({ fetch, sleep: async () => {}, maxPages: 3 });
  assert.equal(capped.pages, 3);
  assert.equal(fetch.calls.length, 3);
  assert.equal(capped.stoppedAtCap, true);
  // the backup stop on full-length pages: page 2 repeats page 1's 20 rows, adds nothing
  const naturalFetch = pager([pageDoc(rows20), pageDoc(rows20)]);
  const natural = await listInboxConversations({ fetch: naturalFetch, sleep: async () => {}, maxPages: 3 });
  assert.equal(naturalFetch.calls.length, 2, "the repeated full-length page was walked");
  assert.equal(natural.pages, 1, "but it contributed nothing, so it is not counted");
  assert.equal(natural.stoppedAtCap, false);
});

test("pager: a maxPages-less call caps at the exported default", async () => {
  let n = 0;
  const fetch = standIn({ [INBOX]: () => pageDoc([convo(1000 + ++n)]) }); // every page adds something new
  const out = await listInboxConversations({ fetch, sleep: async () => {} });
  assert.equal(DEFAULT_MAX_PAGES, 50);
  assert.equal(out.pages, 50);
  assert.equal(out.stoppedAtCap, true);
});

test("pager: a cap below one page is refused before any fetch", async () => {
  for (const maxPages of [0, -1, 0.5, NaN, "3"]) {
    const fetch = pager([pageDoc([convo(1)])]);
    await assert.rejects(listInboxConversations({ fetch, sleep: async () => {}, maxPages }), RangeError, String(maxPages));
    assert.equal(fetch.calls.length, 0);
  }
});

test("pager: onProgress hears every page walked, with the rows so far", async () => {
  const seen = [];
  // the short second page ends the walk, so progress hears two pages
  const fetch = pager([pageDoc(rows20), pageDoc(rows17), pageDoc(rows17)]);
  await listInboxConversations({ fetch, sleep: async () => {}, onProgress: (n, found) => seen.push([n, found]) });
  assert.deepEqual(seen, [[1, 20], [2, 37]]);
});

test("pager: each page is fetched on the exact URL, on the page's session, asking for HTML, with its own timeout", async () => {
  // three full-length pages (the third repeats the second: the backup stop), so the
  // walk makes three fetches to pin
  const fetch = pager([pageDoc(rows20), pageDoc(rows20b), pageDoc(rows20b)]);
  await listInboxConversations({ fetch, sleep: async () => {} });
  assert.deepEqual(fetch.calls.map((c) => c.url), [
    `${INBOX}?page=1`, `${INBOX}?page=2`, `${INBOX}?page=3`,
  ]);
  assert.ok(fetch.calls[0].opts.signal instanceof AbortSignal, "the fetch carries an abort timeout");
  assert.notEqual(fetch.calls[0].opts.signal, fetch.calls[1].opts.signal, "a fresh timeout signal per page");
  assert.deepEqual(fetch.calls[0].opts, {
    credentials: "include",
    headers: { accept: "text/html" },
    signal: fetch.calls[0].opts.signal,
  });
});

test("pager: one sleep per continuing page, none after the page that ends the walk", async () => {
  const sleeps = [];
  // the short second page ends the walk: one sleep, after page 1 only
  const fetch = pager([pageDoc(rows20), pageDoc(rows17), pageDoc(rows17)]);
  await listInboxConversations({ fetch, sleep: async (ms) => { sleeps.push(ms); }, pauseMs: 400 });
  assert.deepEqual(sleeps, [400]);
});

test("pager: a walk the cap stops sleeps only between pages, never after the last one", async () => {
  const sleeps = [];
  let n = 0;
  const fetch = standIn({ [INBOX]: () => pageDoc([convo(1000 + ++n)]) }); // every page adds something new
  await listInboxConversations({ fetch, sleep: async (ms) => { sleeps.push(ms); }, pauseMs: 400, maxPages: 3 });
  assert.equal(fetch.calls.length, 3);
  assert.deepEqual(sleeps, [400, 400], "no wasted pause after the page that hits the cap");
});

// ---- rowText ----

test("rowText: name, title and the timestamp string joined by em-dashes, all three verbatim", () => {
  const row = { displayName: "Betsy Fakeperson", title: "a widget", timestamp: "Nov 2, 2024", isUnread: false };
  assert.equal(rowText(row), `Betsy Fakeperson ${DASH} a widget ${DASH} Nov 2, 2024`);
});

test("rowText: a relative timestamp like Today renders Today, never Invalid Date", () => {
  // the listing's timestamp is Etsy's own preformatted display string (probed 12-03:
  // "Nov 2, 2024"-style — no per-conversation epoch exists), so it rides verbatim like
  // the name and title; pushing it through Date would print Invalid Date for "Today"
  const row = { displayName: "Betsy Fakeperson", title: "a widget", timestamp: "Today", isUnread: false };
  assert.equal(rowText(row), `Betsy Fakeperson ${DASH} a widget ${DASH} Today`);
});

test("rowText: the unread marker rides as text, after the timestamp", () => {
  const row = { displayName: "Betsy Fakeperson", title: "a widget", timestamp: "Nov 2, 2024", isUnread: true };
  assert.equal(rowText(row), `Betsy Fakeperson ${DASH} a widget ${DASH} Nov 2, 2024 ${DASH} unread`);
  assert.equal(rowText({ ...row, isUnread: false }).endsWith(`${DASH} unread`), false);
});

test("rowText: missing fields fall back to (no name), (no subject), (no date)", () => {
  assert.equal(rowText({}), `(no name) ${DASH} (no subject) ${DASH} (no date)`);
  assert.equal(rowText({ displayName: "", title: "", timestamp: "" }),
    `(no name) ${DASH} (no subject) ${DASH} (no date)`);
  assert.equal(rowText({ displayName: "A", title: "B", timestamp: "3w" }),
    `A ${DASH} B ${DASH} 3w`, "any non-empty timestamp string rides verbatim");
});

// ---- withoutPickerId ----

test("withoutPickerId: removes one whole token equal to the id, with its separator run", () => {
  assert.equal(withoutPickerId("111, 222", "111"), "222");
  assert.equal(withoutPickerId("111, 222", "222"), "111");
});

test("withoutPickerId: tidies the trailing separator the dropped token leaves behind", () => {
  assert.equal(withoutPickerId("111, 222, 333", "222"), "111, 333");
  assert.equal(withoutPickerId("111 , 222", "222"), "111");
});

test("withoutPickerId: an absent id leaves the text byte-identical", () => {
  assert.equal(withoutPickerId("111, 222", "999"), "111, 222");
});

test("withoutPickerId: an absent id still tidies a trailing separator run", () => {
  // the trailing-run tidy is unconditional — nothing matched here, yet the run goes
  assert.equal(withoutPickerId("111, 222,  ", "999"), "111, 222");
});

test("withoutPickerId: a token merely containing the id is not a match", () => {
  assert.equal(withoutPickerId("1111, 222", "111"), "1111, 222");
  assert.equal(withoutPickerId("1111, 222", "1111"), "222");
});

test("withoutPickerId: interior whitespace between kept tokens survives", () => {
  assert.equal(withoutPickerId("111  222   333", "111"), "222   333");
});
