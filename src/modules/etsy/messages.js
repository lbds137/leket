// The Etsy module's pure half, ported from the console script in docs/design/etsy-script-spec.md
// — the script is the spec. No chrome, no document, no Blob: the page (page.js) is the
// seam, everything here runs under node; fetch and sleep are injectable opts.
// Leket saves the conversations as Etsy returned them: hiding a name is the job of
// whoever reads the file, not of the export.

const messagesIn = (node, out = []) => {
  if (Array.isArray(node)) node.forEach((x) => messagesIn(x, out));
  else if (node && typeof node === "object") {
    if (node.conversation_message_id != null) out.push(node);
    else Object.values(node).forEach((x) => messagesIn(x, out));
  }
  return out;
};

// A token is a bare id or a conversation link (an etsy.com host, or none, then
// /messages/<id>, any query or fragment). Tokens split on whitespace; commas split a
// token unless the whole token is one link, so a comma in a link's query can't split off
// a stray id. A pasted sentence's wrapping punctuation — (link). <link> "77"; and curly
// quotes — is trimmed first, so a box of punctuation alone holds no tokens.
const unwrap = (t) => t.replace(/^[(<"'“‘[]+/, "").replace(/[.,;:)>"'”’\]]+$/, "");
const idOf = (token) => /^\d+$/.test(token) ? token
  : (token.match(/^(?:(?:https?:\/\/)?(?:[\w-]+\.)*etsy\.com)?\/messages\/(\d+)(?:[/?#]|$)/i) || [])[1] || null;
const tokensOf = (text) => (text || "").split(/\s+/).map(unwrap)
  .flatMap((t) => t.includes("/") && idOf(t) ? [t] : t.split(",").map(unwrap)).filter(Boolean);
// ids from the box, else the open conversation's address (etsy.com/messages/<id>), else
// nothing — the caller narrates the stop (the console's prompt, then alert). The first
// of each id is kept, so a repeat is not exported twice. Only a box with no tokens
// (empty, whitespace, bare commas or punctuation) falls back to the tab: a box of junk
// alone never exports the open tab (the page refuses the junk by name before this runs).
const parseIds = (text, pathname = "") => {
  const tokens = tokensOf(text);
  if (tokens.length) return [...new Set(tokens.map(idOf).filter(Boolean))];
  const m = pathname.match(/\/messages\/(\d+)/);
  return m ? [m[1]] : [];
};
// the tokens parseIds drops: the page refuses to run on them rather than export a
// partial set under a green line
const ignoredTokens = (text) => tokensOf(text).filter((t) => !idOf(t));
const ignoredLine = (ignored) => "Not a conversation id or link: "
  + ignored.slice(0, 5).map((t) => `"${t}"`).join(", ") + (ignored.length > 5 ? `, and ${ignored.length - 5} more` : "")
  + ". Give ids (123456789) or etsy.com/messages/<id> links, then save again.";

// whole tokens equal to the id — every one of them, duplicates included — out of the
// box's text, each with its surrounding separator run; the trailing separator run is
// tidied away even when nothing matched (withoutPickerId("111, 222,  ", "999") → "111, 222")
const withoutPickerId = (text, id) =>
  [...text.matchAll(/([\s,]*)([^\s,]+)([\s,]*)/g)]
    .filter((m) => m[2] !== id)
    .map((m) => m[0])
    .join("")
    .replace(/[\s,]+$/, "");

const collectConversations = async (ids, {
  fetch = (...args) => globalThis.fetch(...args),
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  pauseMs = 400,
  maxPages = 400,
  timeoutMs = 60_000,
  onProgress,
} = {}) => {
  // a cap below one page would mark every conversation both empty and truncated
  if (!(Number.isInteger(maxPages) && maxPages >= 1)) throw new RangeError(`maxPages must be a whole number of at least 1, got ${maxPages}`);
  const conversations = [];
  for (const [i, id] of ids.entries()) {
    const seen = new Map();
    const convo = { id, url: `https://www.etsy.com/messages/${id}`, pages: 0, messages: [] };
    let offset = 0;
    let stale = 0;
    let signal;
    try {
      for (;;) {
        // the cap ends the walk without an error, but never silently: the file and the
        // page both say older messages may be missing. A conversation whose last page is
        // exactly the cap's is marked too, on purpose: telling the two apart takes one
        // more fetch, and the wording only says "may be missing"
        if (convo.pages >= maxPages) {
          convo.truncated = true;
          break;
        }
        if (onProgress) onProgress(i + 1, ids.length, id, seen.size);
        signal = AbortSignal.timeout(timeoutMs);
        const r = await fetch(
          `https://www.etsy.com/api/v3/ajax/member/conversations/detail/${id}/message-list` +
            `?offset=${offset}&fetch_older=true&load_shop_convos=false`,
          { credentials: "include", headers: { accept: "application/json" }, signal },
        );
        if (!r.ok) throw new Error(`HTTP ${r.status} at offset ${offset}`);
        let data;
        try {
          data = await r.json();
        } catch (e) {
          // the timeout signal also aborts a stalled body read: that is a timeout, not a sign-out
          if (e && (e.name === "TimeoutError" || e.name === "AbortError")) throw e;
          throw new Error(`not JSON (signed out of Etsy?) at offset ${offset}`);
        }
        const page = messagesIn(data);
        convo.pages++;
        if (!page.length) break;
        let added = 0;
        for (const m of page) {
          if (!seen.has(m.conversation_message_id)) {
            seen.set(m.conversation_message_id, m);
            added++;
          }
        }
        // Pages overlap, so stop only after two pages in a row bring nothing new.
        stale = added ? 0 : stale + 1;
        if (stale >= 2) break;
        offset += page.length;
        await sleep(pauseMs);
      }
    } catch (e) {
      // only the page's own timeout reads as timed out: a TimeoutError, or an AbortError
      // from a read the timeout signal ended. Any other abort is a stop, not a slow Etsy
      const timedOut = e && (e.name === "TimeoutError" || (e.name === "AbortError" && signal?.reason?.name === "TimeoutError"));
      if (timedOut) {
        convo.error = `timed out after ${timeoutMs / 1000} s at offset ${offset}`;
      } else if (e && e.name === "AbortError") {
        convo.error = `stopped at offset ${offset}`;
      } else {
        convo.error = String((e && e.message) || e);
      }
    }
    convo.messages = [...seen.values()].sort(
      (a, b) => (a.create_date || 0) - (b.create_date || 0) || (a.message_order || 0) - (b.message_order || 0),
    );
    // an answer with no messages and no error says so in the file too, not only on the
    // page; absent otherwise, so a normal conversation keeps the script's shape
    if (!convo.error && !convo.messages.length) convo.empty = true;
    conversations.push(convo);
    await sleep(pauseMs);
  }
  return conversations;
};

const serializePayload = (conversations, { extractedAt = new Date().toISOString() } = {}) =>
  JSON.stringify(
    {
      source: "etsy",
      extracted_at: extractedAt,
      method:
        "Collected with Leket's Etsy module on etsy.com. " +
        "Each conversation was paged through /api/v3/ajax/member/conversations/detail/<id>/message-list " +
        "(offset, fetch_older=true) and deduped on conversation_message_id; message objects are as Etsy returned them.",
      conversations,
    },
    null,
    1,
  );

// ---- the inbox checklist: the /messages/?page=N listing pages, whose rows are
// client-rendered out of an initial_data blob embedded in the page's own HTML ----

// the span of the balanced-brace object starting at html[start] === "{": the index just
// past its closing brace, -1 when the candidate isn't JSON-shaped (refused without a
// scan), or -2 when the scan ran to the maxScan bound or the end of the document and the
// span never closed. The two failures cost different amounts, so they count differently
// in the caller: -1 is free, -2 was a full bounded scan (a real listing page runs
// ~250 KB and the escaped form doubles its quotes, so the bound is 1 MiB — a linear scan
// that costs milliseconds because the shape refusal below keeps the candidate count
// low). A JSON object's first key opens with a quote in both embed regimes, so a
// candidate whose next non-space character is neither `"` nor `\` is refused without a
// scan. The regime is read off the candidate itself: a plain window.initial_data = {...}
// opens with a quote, a JSON.parse("…") payload with an escaped one. Plain: a backslash
// skips the next character and quotes toggle strings. Escaped: a \" unit toggles, a \\
// unit skips itself, and a \\ unit followed by \" or \\ is a four-char VALUE unit (an
// embedded quote or backslash, escaped once more) consumed whole with no toggle — a
// true delimiter right after a value backslash would ride as six chars (\\\\\"), never
// four, so the consume is unambiguous — and braces count only outside strings
const braceSpan = (html, start, maxScan = 1_048_576) => {
  let probe = start + 1;
  while (probe < html.length && /\s/.test(html[probe])) probe++;
  const escaped = html[probe] === "\\";
  if (!escaped && html[probe] !== '"') return -1;
  const end = Math.min(html.length, start + maxScan);
  let depth = 1;
  let inString = false;
  for (let i = start + 1; i < end; i++) {
    const c = html[i];
    if (escaped) {
      if (c !== "\\") {
        if (!inString) {
          if (c === "{") depth++;
          else if (c === "}") {
            depth--;
            if (!depth) return i + 1;
          }
        }
        continue;
      }
      if (html[i + 1] === '"') {
        inString = !inString; // \" toggles
        i++;
      } else if (html[i + 1] === "\\") {
        const two = html.slice(i + 2, i + 4);
        i += two === '\\"' || two === "\\\\" ? 3 : 1; // a 4-char value unit, or the \\ alone
      } else {
        i++; // a stray backslash skips itself and the next char
      }
    } else if (c === "\\") i++;
    else if (inString) {
      if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === "{") depth++;
    else if (c === "}") {
      depth--;
      if (!depth) return i + 1;
    }
  }
  return -2; // the bound or the document's end came first: an unbalanced scan, the caller's costliest miss
};

// a candidate span as JSON: plain, or — when the blob rides inside a JSON.parse("…")
// string literal, its quotes backslash-escaped — unwrapped through one string parse.
// Neither parse throws out: a candidate that is neither returns null for the caller to
// try an earlier brace
const parseSpan = (text) => {
  try {
    return JSON.parse(text);
  } catch { /* not plain JSON; the escaped-string form gets its turn */ }
  try {
    return JSON.parse(JSON.parse(`"${text}"`));
  } catch { /* not escaped-string JSON either */ }
  return null;
};

// the conversations data embedded in an inbox page's HTML, or null when the page holds
// none. The marker is hasConversationsData — seen in Deck's 12-02 field-probe container
// dump (initial_data -> {"hasConversationsData":true,"conversations":[...]}), relayed
// through the driver; it is the parser's only anchor. It is searched unquoted so both
// embed forms match — a plain window.initial_data = {...} and an initial_data =
// JSON.parse("…") whose quotes ride escaped — and every occurrence is walked (an inline
// mention in unrelated script can sit before the real embed). From each marker the walk
// goes back over { candidates within a bounded 2000-char window and takes the first span
// that parses to an object with a conversations array — an inner candidate (a row object
// between the outer brace and the marker) parses but holds no array, so the walk keeps
// going back, then on to the next occurrence; at most the nearest 3 quote-led candidates
// are tried per occurrence (in the real blob the outer brace sits right before the
// marker, so the first candidate wins — the cap only bounds a pathological page). A try
// is any candidate that cost a parse or an unbalanced braceSpan scan (-2, the scan ran
// to the bound or the document's end); a shape refusal (-1) was free and doesn't count.
// The
// window holds because the probe showed the marker first in the blob, near its object's
// opening brace; a marker placed after a large rows array would fall outside it
const extractConversationsData = (html) => {
  const text = html || "";
  let at = text.indexOf("hasConversationsData");
  while (at !== -1) {
    const from = Math.max(0, at - 2000);
    let tried = 0;
    for (let open = at; open >= from; open--) {
      if (text[open] !== "{") continue;
      const end = braceSpan(text, open);
      if (end === -1) continue; // not JSON-shaped: refused by braceSpan without a scan, not a try
      if (end === -2) { // an unbounded-feeling scan to the bound or EOF: it cost real work, it counts
        if (++tried >= 3) break;
        continue;
      }
      const obj = parseSpan(text.slice(open, end));
      if (obj && Array.isArray(obj.conversations)) return obj;
      if (++tried >= 3) break;
    }
    at = text.indexOf("hasConversationsData", at + 1);
  }
  return null;
};

// the two honest things to say when a listing page doesn't read: a transport failure
// (the fetch itself, a !ok answer) vs a page that arrived but isn't the inbox — a
// sign-out, a redirect, an interstitial, a changed page
const INBOX_TRANSPORT_ERROR = "Couldn't load your inbox pages — check your connection and try again.";
const INBOX_READ_ERROR = "Couldn't read your inbox list — you may be signed out of Etsy, or Etsy changed its pages.";

// the walk's own ceiling when no caller names one; the page's capped line quotes it
const DEFAULT_MAX_PAGES = 50;

// every conversation in the signed-in inbox: /messages/?page=N from page 1, each page's
// embedded data extracted and mapped to checklist rows, ids deduped across pages (a
// null row, one without a conversation_id, or one whose id isn't digits is skipped, not
// listed — only ids the save flow could use). A page that adds nothing new — a
// full-length repeat, or an empty page past the end — ends the walk and never counts as
// a page; a fixed-size pagination never returns a short non-final page (probe: 20 rows a
// page), so a contributing page shorter than page 1's raw count is the last one, counts
// as a page, and ends the walk on itself. The maxPages cap ends the walk too, never
// silently and never past one last useless sleep, and the result carries the cap it ran
// with. A transport failure throws INBOX_TRANSPORT_ERROR — with the rows gathered so
// far riding on the error as `rows`, and `stoppedAt` naming the page that failed, so a
// failure at page n ≥ 2 can be shown as the partial list it is; a page-1 failure
// attaches nothing, because nothing was collected. A page with no conversations data
// throws INBOX_READ_ERROR — so the loop can neither spin nor pass a half-read inbox off
// as the whole thing
const listInboxConversations = async ({
  fetch = (...args) => globalThis.fetch(...args),
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  pauseMs = 400,
  maxPages = DEFAULT_MAX_PAGES,
  timeoutMs = 60_000,
  onProgress,
} = {}) => {
  // a cap below one page would stop before anything is listed, and silently
  if (!(Number.isInteger(maxPages) && maxPages >= 1)) throw new RangeError(`maxPages must be a whole number of at least 1, got ${maxPages}`);
  const rows = [];
  const seen = new Set();
  let pages = 0;
  let pageSize = null;
  for (;;) {
    const n = pages + 1;
    let text;
    try {
      const r = await fetch(`https://www.etsy.com/messages/?page=${n}`,
        { credentials: "include", headers: { accept: "text/html" }, signal: AbortSignal.timeout(timeoutMs) });
      if (!r.ok) throw new Error(`HTTP ${r.status} at page ${n}`);
      text = await r.text();
    } catch {
      const err = new Error(INBOX_TRANSPORT_ERROR);
      // the rows listed before this page ride on the error (the message stays the whole
      // inbox's honest refusal — the page decides to show the partial list or not); at
      // page 1 nothing was collected, so the error carries nothing
      if (pages >= 1) {
        err.rows = rows;
        err.stoppedAt = n;
      }
      throw err;
    }
    const data = extractConversationsData(text);
    // deliberate: no rows ride a read error — the page drops whatever the walk gathered
    // and shows this whole-inbox refusal, where a transport failure above rides err.rows
    // so the page can show the partial list it gathered
    if (!data) throw new Error(INBOX_READ_ERROR);
    if (pageSize == null) pageSize = data.conversations.length;
    let added = 0;
    for (const c of data.conversations) {
      // a row without a digits-only id has nothing to check or save (and the page's
      // removal helper only ever sees digits): skip it, keep its neighbors
      if (c == null || !/^\d+$/.test(String(c.conversation_id))) continue;
      const id = String(c.conversation_id);
      if (seen.has(id)) continue;
      seen.add(id);
      added++;
      rows.push({
        id,
        title: c.title || "",
        displayName: c.display_name || "",
        // the probe (12-03): c.timestamp is Etsy's preformatted display string — carried
        // verbatim, never parsed to a Date
        timestamp: c.timestamp,
        isUnread: !!c.is_unread,
      });
    }
    if (onProgress) onProgress(n, rows.length);
    // a page that adds nothing new is past the end — a full-length repeat or an empty
    // answer — and never counts as a page. The past-end shape is probed (12-03): a page
    // past the end answers 200 with an empty conversations array, not a 404
    if (!added) break;
    pages++;
    // the cap ends the walk without an error, but never silently — and without a final
    // sleep nobody waits on
    if (pages >= maxPages) return { rows, pages, stoppedAtCap: true, maxPages };
    // a short page is the last one: it contributed its rows and counts as a page, but
    // the walk ends on it, without a sleep after
    if (data.conversations.length < pageSize) break;
    await sleep(pauseMs);
  }
  return { rows, pages, stoppedAtCap: false, maxPages };
};

// the checklist label for one row: who, what, when — and "unread" as text, never a
// colour alone. The timestamp is Etsy's own preformatted display string (probed 12-03:
// "Nov 2, 2024"-style; no per-conversation epoch exists in the listing), so it rides
// verbatim like the name and title — no Date, no re-formatting, and a relative form
// like "Today" stays "Today" instead of becoming Invalid Date
const rowText = (row) =>
  `${row.displayName || "(no name)"} — ${row.title || "(no subject)"} — ${row.timestamp || "(no date)"}`
  + (row.isUnread ? " — unread" : "");

// UTC date and time to the second (YYYY-MM-DD-HHMMSSZ), so same-day runs land beside
// each other instead of overwriting; only a same-second rerun collides
const outputName = (date = new Date()) => {
  const iso = date.toISOString();
  return `etsy-conversations-${iso.slice(0, 10)}-${iso.slice(11, 19).replaceAll(":", "")}Z.json`;
};

// an id that answered with nothing, and no error to say why: almost always a wrong id
const isEmpty = (c) => !c.error && !(c.messages && c.messages.length);

// the page's per-conversation list: every conversation that isn't a clean full walk,
// one line each — an error, an empty answer, or a walk the page cap stopped
const failureLines = (conversations = []) => conversations.flatMap((c) => [
  ...(c.error ? [`${c.id}: ${c.error}`] : []),
  ...(isEmpty(c) ? [`${c.id}: no messages — check the id`] : []),
  ...(c.truncated ? [`${c.id}: stopped at the page cap — older messages may be missing`] : []),
]);
const counted = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
// what the page says when a download settles (in time or late): a download Chrome
// interrupted or refused is not a Saved, however green the collection was; the ok
// class needs no conversation errors, empty answers or capped walks. When seq and
// runSeq are given (the late-finish path), a stale run's end returns null so a later
// run keeps the status line.
const finishMessage = ({ saved, conversations = [], filename, seq, runSeq }) => {
  if (seq !== undefined && runSeq !== undefined && seq !== runSeq) return null;
  const failed = conversations.filter((c) => c.error).length;
  const empty = conversations.filter(isEmpty).length;
  const truncated = conversations.filter((c) => c.truncated).length;
  const total = conversations.reduce((s, c) => s + (c.messages ? c.messages.length : 0), 0);
  if (saved === true) {
    return {
      text: `Saved ${counted(conversations.length, "conversation")}, ${counted(total, "message")}`
        + (failed ? `, ${failed} with errors (listed in the file)` : "")
        + (empty ? `, ${empty} with no messages (wrong id?)` : "")
        + (truncated ? `, ${truncated} stopped at the page cap (older messages may be missing)` : "")
        + ".",
      cls: failed || empty || truncated ? "warn" : "ok",
    };
  }
  if (saved === false) {
    return {
      text: `The download didn't finish — Chrome interrupted or refused it, and ${filename} was not saved. See Chrome's downloads.`,
      cls: "warn",
    };
  }
  return {
    text: "No word from Chrome in 15 minutes — the save may still be running; keep this tab open and this line will say how it ends.",
    cls: "warn",
  };
};

// what the page shows once it checks the tab the popup was opened on: a matched
// conversation id leads cleanly with Save (leaving "More options" closed); any other Etsy
// page or a tabless/gone open explains the open-tab path and opens "More options" so the
// paste box is ready
const prefillState = (pathname = "", { hasTab = true } = {}) => {
  const ids = hasTab ? parseIds("", pathname) : [];
  if (ids.length) {
    return {
      ids,
      openMore: false,
      note: `Ready to save conversation ${ids[0]} from your open Etsy tab.`,
    };
  }
  return {
    ids: [],
    openMore: true,
    note: hasTab
      ? "No Etsy conversation was open in that tab — open one at etsy.com/messages/<id> and click the Leket toolbar button again, or paste conversation links or numbers below."
      : "This page isn't linked to an Etsy tab — open a conversation at etsy.com/messages/<id> and click the Leket toolbar button again, or paste conversation links or numbers below.",
  };
};

export { messagesIn, parseIds, ignoredTokens, ignoredLine, withoutPickerId, prefillState, collectConversations, serializePayload, outputName, finishMessage, failureLines, counted, extractConversationsData, listInboxConversations, rowText, DEFAULT_MAX_PAGES };
