// Leket Messenger collector: runs in the page's MAIN world after read.js.
// Sweeps the thread scroller up to the start and back down, harvests messages and
// data:/blob: photos and videos from React fibers and the DOM, and hands the save
// and its media Blobs to src/modules/messenger/bridge.js (or downloads JSON alone).
(() => {
  // a page can hint a faster sweep than the default — the smoke harness serves its
  // thread page with the hint; a real Messenger page never carries it, and the hint
  // can only hurry the sweep, never slow it past the default
  const STEP_MS = Math.min(Number(document.querySelector('meta[name="leket-poll-ms"]')?.content) || Infinity, 900);
  const STEP_FRACTION = 0.85;
  const ROWS_WAIT_MS = 10000;
  const STILL_STEPS = 3;
  const STALL_STEPS = 10;
  const ACK_WAIT_MS = 10000;
  // after the bridge says it accepted the post, how long the worker may take to open the export tab
  const ACK_FINAL_MS = 120000;
  const LARGE_BYTES = 1024 * 1024 * 1024;

  if (document.getElementById("leket-messenger-panel")) return;

  const ok = (location.hostname === "www.messenger.com" && /^\/(e2ee\/)?t\/\d+\/?$/.test(location.pathname))
    || (location.hostname === "www.facebook.com" && /^\/messages\/(e2ee\/)?t\/\d+\/?$/.test(location.pathname));

  const panel = document.createElement("div");
  panel.id = "leket-messenger-panel";
  // the panel's words are English: left to right even on a page an RTL locale mirrors
  panel.dir = "ltr";
  panel.style.cssText =
    "position:fixed;top:64px;right:12px;z-index:2147483647;background:#1e1f22;color:#fff;color-scheme:dark;" +
    "box-sizing:border-box;max-width:min(420px,calc(100vw - 24px));max-height:calc(100vh - 76px);overflow:auto;" +
    "font:13px/1.5 system-ui,-apple-system,'Segoe UI',sans-serif;text-align:left;padding:8px 12px;border-radius:8px;" +
    "border:1px solid #9499a3;border-top:3px solid #F3C969;box-shadow:0 2px 8px rgba(0,0,0,.5)";

  // the rules inline styles can't carry, scoped to the panel: a hover look for its buttons,
  // a brightness lift (a border colour would lose to the inline borders, and Save's border
  // is already the accent), and the keyboard focus ring
  const panelStyle = document.createElement("style");
  panelStyle.textContent = "#leket-messenger-panel button:hover:not(:disabled){filter:brightness(1.15)}"
    + "#leket-messenger-panel button:focus-visible{outline:2px solid #b6beff;outline-offset:2px}";
  panel.appendChild(panelStyle);

  const btn = (label, fn, primary = false) => {
    const b = document.createElement("button");
    b.textContent = label;
    b.style.cssText = "margin:6px 6px 0 0;cursor:pointer;box-sizing:border-box;min-height:28px;padding:4px 10px;"
      + "font:inherit;border-radius:6px;"
      + (primary ? "background:#b6beff;color:#1e1f22;border:1px solid #b6beff;font-weight:600"
        : "background:#3f4147;color:#dbdee1;border:1px solid #9499a3");
    b.onclick = fn;
    panel.appendChild(b);
    return b;
  };

  if (!ok) {
    const status = document.createElement("div");
    status.textContent = "Open a one-to-one conversation on messenger.com or facebook.com/messages, then click Leket's button again.";
    panel.appendChild(status);
    btn("Close", () => panel.remove());
    document.body.appendChild(panel);
    return;
  }

  const { normalize, isCipherText, isSenderlessAdmin, mediaName, validMediaName, unreadParts, unreadPhrase, plural, sweepNote, groupNote } = globalThis.LeketMessengerRead;

  const cleanTitle = (raw) => {
    let t = String(raw ?? "").replace(/^\(\d+\)\s*/, "");
    const cut = t.indexOf(" | Messenger");
    if (cut >= 0) t = t.slice(0, cut);
    return t.trim();
  };

  // the file-name stem of a title already resolved (threadTitle), so it is not cleaned again
  const nameOf = (title) => {
    const t = String(title ?? "").trim() || "messenger";
    return [...t.replace(/[^\p{L}\p{N}._-]+/gu, "_")].slice(0, 50).join("") || "messenger";
  };

  const threadId = (location.pathname.match(/\/t\/(\d+)\/?$/) || [])[1] || "0";

  // The panel belongs to the conversation it was opened on: Messenger is a single-page app,
  // so the tab can move to another thread while this script stays.
  const pathOf = () => String(location.pathname).replace(/\/+$/, "");
  const launchPath = pathOf();
  const launchTitle = document.title;
  const MOVED_TEXT = "This tab moved to another conversation. Go back to the conversation this panel was opened on, or close this panel.";
  const movedAway = () => pathOf() !== launchPath;

  // Facebook sometimes shows its own generic tab title instead of the conversation's. Only
  // the English forms seen live are known; a generic title in another locale is kept as if
  // it named the conversation.
  const GENERIC_TITLE = /^(messenger|facebook)( \| (messenger|facebook))?$/i;
  const specific = (t) => (t && !GENERIC_TITLE.test(t) ? t : null);
  // fixed for the panel's life, so read once
  const titleAtLaunch = specific(cleanTitle(launchTitle));

  const heading = document.createElement("div");
  // nothing is collected yet, so only a specific launch title names the panel
  heading.textContent = `Leket: ${nameOf(titleAtLaunch)}`;
  heading.style.cssText = "font-weight:bold;margin-bottom:4px";
  panel.appendChild(heading);

  const countsLine = document.createElement("div");
  panel.appendChild(countsLine);

  const statusLine = document.createElement("div");
  statusLine.id = "leket-messenger-status";
  statusLine.style.cssText = "margin-top:4px";
  panel.appendChild(statusLine);

  const srOnly = "position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);clip-path:inset(50%);white-space:nowrap";
  // polite live region for meaningful state transitions only (Done, STALLED, Stopped,
  // ERROR, Save results, hidden pause/resume, moved away, PIN prompt); statusLine also
  // updates on every Going up/down scroll step, so putting aria-live on it would spam
  // screen readers (TASK-88).
  const statusLive = document.createElement("div");
  statusLive.id = "leket-messenger-status-live";
  statusLive.setAttribute("role", "status");
  statusLive.setAttribute("aria-live", "polite");
  statusLive.setAttribute("aria-atomic", "true");
  statusLive.style.cssText = srOnly;
  const announceStatus = (text) => {
    if (statusLive.textContent !== text) statusLive.textContent = text;
  };

  // messageId -> { msg, capturedKeys, capturedSigs, capturedSlots, notCaptured, everSawMedia, captureSeq }
  const seen = new Map();
  // sender_id -> first contact.name seen for that sender
  const senders = new Map();
  // folded media file names already assigned in this save
  const takenNames = new Set();
  // rowIds (or row elements) whose harvest threw and did not later succeed
  const unreadableRows = new Set();
  // [{ name, blob }] in capture order
  const capturedFiles = [];
  let totalPhotos = 0;
  // photos kept at preview size because the full-size copy was missing or failed
  let totalPreviewPhotos = 0;
  // of those, the ones kept at preview size because a full-size decode outran its deadline
  // (that photo's own and those skipped while it was stuck): a later save may get them
  let totalStalledPhotos = 0;
  let totalVideos = 0;
  let totalBytes = 0;

  // An admin notice (the encryption one, seen live 11-29) carries a sender id of its own but
  // no time and no sender name; its same-id layout has exactly { cta, message }
  // (isAdminNoticeHost), noticed when its text is walked, unless a same-id direct text
  // component comes first in the walk. Neither kind of row is a person. Known limit: a real
  // person whose rows so far all lack both a time and a name is left out of the group count
  // too, so a group warning can come late or not at all; nothing is lost from the save.
  const isNotice = (entry) => entry.adminNotice
    || isSenderlessAdmin(entry.msg)
    || (entry.msg.time === null && entry.msg.sender === null);

  const isGroup = () => {
    const ids = new Set();
    for (const entry of seen.values()) {
      if (entry.msg.sender_id !== null && !isNotice(entry)) ids.add(entry.msg.sender_id);
    }
    return ids.size > 2;
  };

  // The conversation's title. A generic launch title falls back to the tab title read again,
  // which only counts while the tab is still on this thread, then to the one other person who
  // wrote in it (collected rows only, so always this thread's). The tab title goes first: a
  // group where one person has written so far must not be named after that person. Known
  // limit: a group seen while only one other person has written in it (a short thread, or
  // a narrow window) is named after that person, as a 1:1 would be; nothing collected tells
  // them apart.
  const threadTitle = () => {
    if (titleAtLaunch) return titleAtLaunch;
    const now = movedAway() ? null : specific(cleanTitle(document.title));
    if (now) return now;
    // by sender id, so one person whose name is read on only some rows still counts once; a
    // row whose sender id was not read gives no name here, even when its name was read
    const others = new Map();
    for (const entry of seen.values()) {
      const { msg } = entry;
      if (msg.outgoing !== false || msg.sender_id === null || isNotice(entry)) continue;
      if (!others.has(msg.sender_id)) others.set(msg.sender_id, null);
      if (others.get(msg.sender_id) === null) {
        // each trimmed before the fallback, so a blank recorded name never hides the row's
        const name = String(senders.get(msg.sender_id) ?? "").trim() || String(msg.sender ?? "").trim();
        if (name) others.set(msg.sender_id, name);
      }
    }
    return others.size === 1 ? ([...others.values()][0] ?? "") : "";
  };

  // read.js's sentence, so the panel and the saved files (group_warning) say the same thing
  const GROUP_WARN_TEXT = groupNote({ group_warning: true });

  const setStatus = (text, { withGroup = true, announce = false } = {}) => {
    const warn = withGroup && isGroup() && !text.includes(GROUP_WARN_TEXT) ? ` ${GROUP_WARN_TEXT}` : "";
    const full = `${text}${warn}`;
    statusLine.textContent = full;
    if (announce) announceStatus(full);
    syncButtons();
  };

  const oldestDay = () => {
    let oldest = null;
    for (const { msg } of seen.values()) {
      if (msg.time) {
        const d = msg.time.slice(0, 10);
        if (!oldest || d < oldest) oldest = d;
      }
    }
    return oldest || "-";
  };

  const LARGE_NOTE = " — large save: keep this tab and the export tab open until it finishes";

  const renderCounts = () => {
    heading.textContent = `Leket: ${nameOf(threadTitle())}`;
    const mb = (totalBytes / 1048576).toFixed(1);
    const large = totalBytes > LARGE_BYTES ? LARGE_NOTE : "";
    // Start again in this panel keeps the photos it has; a new panel reads them afresh. The
    // retry hint waits until idle on this thread: Closing mid-sweep or mid-save would discard
    // work, and a moved tab can't save again from here (TASK-70, TASK-90)
    const stalled = totalStalledPhotos && !sweeping && !saving && !moved
      ? `, ${totalStalledPhotos} after a slow decode: Close and save again to retry them`
      : "";
    const preview = totalPreviewPhotos ? ` (${totalPreviewPhotos} at preview size${stalled})` : "";
    countsLine.textContent = `${plural(seen.size, "message")}, oldest ${oldestDay()}, photos ${totalPhotos}${preview}, videos ${totalVideos}, ${mb} MB${large}`;
    syncButtons();
  };

  const ROW_SEL = 'div[data-message-id][data-scope="messages_table"]';
  const getRows = () => {
    const list = document.querySelectorAll(ROW_SEL);
    if (list && list.length) return [...list];
    return [...document.querySelectorAll("div[data-message-id]")].filter(
      (el) => !el.dataset || !el.dataset.scope || el.dataset.scope === "messages_table",
    );
  };

  const findScroller = () => {
    const main = document.querySelector('[role="main"]');
    if (!main) return null;
    const candidates = [main, ...(main.querySelectorAll ? [...main.querySelectorAll("*")] : [])];
    let best = null;
    for (const el of candidates) {
      const style = typeof getComputedStyle === "function" ? getComputedStyle(el) : null;
      const oy = style ? style.overflowY : "";
      if ((oy === "auto" || oy === "scroll") && el.scrollHeight > el.clientHeight + 50) {
        if (!best || el.clientHeight > best.clientHeight) best = el;
      }
    }
    return best;
  };

  const hasHeaderImg = (root) => {
    if (!root) return false;
    let foundRow = false;
    let foundImg = false;
    const walk = (node) => {
      if (!node || foundRow || foundImg) return;
      const tag = String(node.tagName || node.tag || "").toLowerCase();
      const msgId = (node.dataset && node.dataset.messageId)
        || (typeof node.getAttribute === "function" && node.getAttribute("data-message-id"));
      if (tag === "div" && msgId) {
        foundRow = true;
        return;
      }
      if (tag === "img") {
        const rectW = typeof node.getBoundingClientRect === "function" ? (node.getBoundingClientRect() || {}).width || 0 : 0;
        const w = node.naturalWidth || node.width || rectW || 0;
        if (w >= 48) {
          foundImg = true;
          return;
        }
      }
      const kids = node.children || [];
      for (let i = 0; i < kids.length; i++) {
        walk(kids[i]);
        if (foundRow || foundImg) return;
      }
    };
    walk(root);
    return foundImg;
  };

  const cdnPath = (src) => {
    try {
      const u = new URL(src);
      return `${u.hostname}${u.pathname}`;
    } catch {
      return null;
    }
  };

  // A CDN URL's signed query (?oh=..., ?stp=...) rotates across virtualization remounts;
  // keying by normalized hostname + pathname (matching samePath) keeps a remounted photo or
  // video from being saved twice if its full-size outcome changes (TASK-89).
  const sourceKey = (src) => {
    if (src.startsWith("data:")) {
      const head = [...src.slice(0, 64)].join("");
      const tail = [...src.slice(-64)].join("");
      return `${src.length}:${head}${tail}`;
    }
    if (isCdnSource(src)) {
      const p = cdnPath(src);
      if (p !== null) return `https://${p}`;
    }
    return src;
  };

  const hexOf = (bytes) => {
    let s = "";
    for (let i = 0; i < bytes.length; i++) s += bytes[i].toString(16).padStart(2, "0");
    return s;
  };

  const byteSig = (kind, size, first, last) =>
    `${kind}:${size}:${hexOf(first)}:${hexOf(last)}`;

  const sniffMime = (b) => {
    if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
    if (b.length >= 4 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
    if (b.length >= 4 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) return "image/gif";
    if (
      b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46
      && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50
    ) return "image/webp";
    if (b.length >= 8 && b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) return "video/mp4";
    if (b.length >= 4 && b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return "video/webm";
    return "";
  };

  // Facebook's CDN serves the photos and videos of plain (and pre-encryption) threads over
  // https. The page itself may read them (seen live 11-29: 200 with or without cookies), so
  // they are fetched like blob: sources; every other https host stays not captured.
  const isCdnSource = (src) => {
    if (!src.startsWith("https://")) return false;
    try {
      const host = new URL(src).hostname.toLowerCase();
      return host === "fbcdn.net" || host.endsWith(".fbcdn.net");
    } catch {
      return false;
    }
  };
  const isReadableSource = (src) => src.startsWith("data:") || src.startsWith("blob:") || isCdnSource(src);
  const UNREADABLE_SOURCE = "not a data:, blob: or Facebook CDN source";
  // a stalled CDN read must not hold the sweep: the whole read (headers and body) has a deadline
  const CDN_READ_MS = 5 * 60 * 1000;
  // → the CDN item's Blob: no cookies (none are needed), only a full 200 answer, never one
  // that a redirect brought from another host, and never an empty body
  // a source that timed out once is not waited on again in this save (a row is visited many
  // times). The key is the full URL: a remount with a fresh signed URL is a new source and is
  // read, and the query can also pick the variant (fbcdn's stp= size), so it is not dropped
  const timedOutSources = new Set();
  // a source the CDN refused for good (a 4xx other than 408 or 429: an expired or missing
  // link) answers the same on every visit, so its answer is kept for the save; a remount
  // with a fresh signed link is a new source and is read
  const refusedSources = new Map();
  // an HTTP answer's error carries its numeric status, so a caller tells refusals apart by
  // number rather than by reading the message
  const httpError = (status) => Object.assign(new Error(`HTTP ${status}`), { status });
  // only a numeric status counts: a timeout or network error carries none
  const refusedForGood = (status) => Number.isInteger(status) && status >= 400 && status < 500 && status !== 408 && status !== 429;
  // Reads in flight, each with its own abort: Close and a move to another conversation abort
  // them all at once (a deadline abort stays per-read). An external abort marks its rejection
  // with externalAbort so callers distinguish it from a real deadline (a fast move-away and
  // move-back mid-read bails cleanly instead of falling back to preview with a bogus "timed out")
  // and does not blacklist the source: the stall was the panel's, not the link's, so a later
  // save may read it. The external abort also clears the read's deadline timer first, so a fetch
  // that ignores the signal is never blacklisted by a deadline that no longer runs; only a
  // deadline that actually fires blacklists its source.
  const cdnReads = new Set();
  const abortCdnReads = () => {
    for (const read of cdnReads) read.abort(true);
  };
  const readCdnBlob = (src) => new Promise((resolve, reject) => {
    if (timedOutSources.has(src)) return reject(new Error("timed out"));
    if (refusedSources.has(src)) return reject(httpError(refusedSources.get(src)));
    // the abort ends the request and any unread body, so a stalled read does not keep holding
    // one of the browser's few connections to that CDN host after its deadline; the deadline
    // rejects on its own too, so a fetch that ignores the signal still cannot hold the sweep
    const ctl = new AbortController();
    const read = {
      // the abort clears the deadline timer first: on the external path (abortCdnReads —
      // Close, a move) a fetch that ignores the signal must not be blacklisted later by a
      // deadline that no longer runs; on the deadline path the timer has already fired and
      // blacklisted, so this clear is a no-op. Reject runs before ctl.abort() so a synchronous
      // abort handler cannot settle the promise with an unmarked error first. `timer` is
      // declared below; call-time only
      abort(external = false) {
        clearTimeout(timer);
        cdnReads.delete(read);
        reject(Object.assign(new Error(external ? "aborted" : "timed out"), external ? { externalAbort: true } : {}));
        ctl.abort();
      },
    };
    cdnReads.add(read);
    const timer = setTimeout(() => {
      timedOutSources.add(src);
      read.abort();
    }, CDN_READ_MS);
    (async () => {
      const res = await fetch(src, { credentials: "omit", signal: ctl.signal });
      if (!res) throw new Error("HTTP no answer");
      if (res.status !== 200) {
        if (refusedForGood(res.status)) refusedSources.set(src, res.status);
        throw httpError(res.status);
      }
      if (res.url && !isCdnSource(String(res.url))) throw new Error("redirected off Facebook's CDN");
      const blob = await res.blob();
      if (!blob.size) throw new Error("empty answer");
      return blob;
    })().then(
      (blob) => { clearTimeout(timer); cdnReads.delete(read); resolve(blob); },
      // a refused answer's unread body is cancelled too
      (err) => { clearTimeout(timer); cdnReads.delete(read); ctl.abort(); reject(err); },
    );
  });
  // an error page starts with markup or JSON (after any UTF-8 byte-order mark and blank
  // space), is all blank space, or is plain ASCII text throughout its first bytes, whatever
  // type it is labelled with; a heuristic, not a media validator (no photo or video format
  // starts with 64 printable bytes; a non-ASCII plain-text error is not caught)
  // (sniffed: sniffMime(head), which the caller has already read)
  const looksLikeText = (head, sniffed) => {
    const start = head[0] === 0xef && head[1] === 0xbb && head[2] === 0xbf ? 3 : 0;
    const blank = (b) => b === 0x20 || b === 0x09 || b === 0x0a || b === 0x0d;
    let i = start;
    while (i < head.length && blank(head[i])) i++;
    if (i === head.length) return true;
    if (head[i] === 0x3c || head[i] === 0x7b || head[i] === 0x5b) return true;
    for (let j = start; j < head.length; j++) {
      if (!blank(head[j]) && (head[j] < 0x20 || head[j] > 0x7e)) return false;
    }
    return !sniffed;
  };

  const readMediaSource = async (src) => {
    if (src.startsWith("data:")) {
      const comma = src.indexOf(",");
      if (comma < 0) throw new Error("malformed data URL");
      const header = src.slice(5, comma);
      const body = src.slice(comma + 1);
      const rawMime = (header.split(";")[0] || "").trim().toLowerCase();
      const bin = atob(body);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const size = bytes.byteLength;
      const head = bytes.subarray(0, 64);
      const tail = bytes.subarray(Math.max(0, size - 64));
      const mime = rawMime || sniffMime(head);
      const blob = new Blob([bytes], { type: mime });
      return { size, head, tail, blob, mime };
    }
    const cdn = isCdnSource(src);
    const blob = cdn ? await readCdnBlob(src) : await (async () => {
      const res = await fetch(src);
      if (res && res.ok === false) throw new Error(`HTTP ${res.status}`);
      return res.blob();
    })();
    const size = blob.size;
    // Guard (blob slice memory): hash/sniff with blob.slice(0, 64) and blob.slice(Math.max(0, size - 64)) and blob.size; never arrayBuffer() the whole blob
    const head = new Uint8Array(await blob.slice(0, 64).arrayBuffer());
    const tail = new Uint8Array(await blob.slice(Math.max(0, size - 64)).arrayBuffer());
    const rawMime = String(blob.type || "").split(";")[0].trim().toLowerCase();
    const sniffed = sniffMime(head);
    let mime = rawMime || sniffed;
    // a CDN answer can be an error page served with 200. A photo or video label is kept (the
    // sniffer reads any ftyp box as mp4, so it would mislabel a real avif or heic photo) unless
    // the body is text; any other label is replaced by sniffed photo or video bytes, or refused
    if (cdn) {
      const mediaLabel = /^(image|video)\/[a-z0-9]/.test(rawMime);
      if (mediaLabel ? looksLikeText(head, sniffed) : !sniffed) {
        throw new Error(`not a photo or video (${rawMime || "no type"})`);
      }
      if (!mediaLabel) mime = sniffed;
    }
    // the saved file carries the type its name says (slice re-labels without copying)
    const out = cdn && blob.type !== mime ? blob.slice(0, size, mime) : blob;
    return { size, head, tail, blob: out, mime };
  };

  // A CDN photo's row img is a size-capped preview (fbcdn's stp=). The attachment in the
  // img's own fiber chain names the uncapped copy the media viewer shows: playableUrl (seen
  // live 11-29: 13 fibers up, the same path with its own signature, 2048x1542 against the
  // row's 480x361). Only a CDN address on the preview's path counts, so a neighbour's
  // attachment never stands in (the walk passes it and goes on up, as it passes an expired
  // one of its own); the signature covers the query, so stp is never edited.
  // → { url, expired }: the first usable address (null if none), and whether an expired
  // one was passed on the way
  const ATTACHMENT_DEPTH = 30;
  const fullSizeSource = (img, src) => {
    const fKey = Object.keys(img).find((k) => k.startsWith("__reactFiber$"));
    let expired = false;
    for (let f = fKey ? img[fKey] : null, depth = 0; f && depth <= ATTACHMENT_DEPTH; f = f.return, depth++) {
      const att = f.memoizedProps && f.memoizedProps.attachment;
      if (!att || typeof att !== "object") continue;
      const url = typeof att.playableUrl === "string" ? att.playableUrl : "";
      if (!isCdnSource(url) || !samePath(url, src)) continue;
      // the row's own address is read as the preview is, whatever its expiry
      if (url !== src && linkExpired(url)) {
        expired = true;
        continue;
      }
      return { url, expired };
    }
    return { url: null, expired };
  };
  // fbcdn signs an expiry into its links: oe= is unix seconds in hex. A full-size link
  // already past it is refused, so no separate read is made of it (a refused read can still
  // cost the full deadline). The expiry is the server's clock and the check is this
  // computer's, so only a link past it by a clear margin counts: a clock running a few
  // minutes fast still tries a valid link rather than call it expired in the export
  const EXPIRY_MARGIN_MS = 5 * 60 * 1000;
  // marginMs 0 asks only whether this computer's clock has passed the expiry: a link read
  // inside the margin that the CDN then refuses is reported as expired, not as the bare refusal
  const linkExpired = (url, marginMs = EXPIRY_MARGIN_MS) => {
    try {
      const oe = new URL(url).searchParams.get("oe");
      return /^[0-9a-f]{1,12}$/i.test(oe || "") && parseInt(oe, 16) * 1000 + marginMs <= Date.now();
    } catch {
      return false;
    }
  };
  const samePath = (a, b) => {
    const pa = cdnPath(a);
    return pa !== null && pa === cdnPath(b);
  };
  // the kept photo's pixel size, read from its own bytes → { dims, late }: dims null when
  // they don't decode here, late when the decode outran its deadline (a stuck decode must
  // not hold the sweep, as a stuck read must not). A page always has createImageBitmap, so
  // its absence is a test stub, read as no decode
  const DECODE_MS = 60 * 1000;
  // while a decode that outran its deadline is still running, later full-size copies are
  // neither read nor decoded: each would queue behind it and cost the full minute again, one
  // photo after another. When its bitmap (or its failure) finally arrives the decoder is
  // free, and later photos get full size again
  let stuckDecodes = 0;
  const decodeStalled = () => stuckDecodes > 0;
  const decodedSize = (blob) => new Promise((resolve) => {
    if (typeof createImageBitmap !== "function") return resolve({ dims: null, late: false });
    let stuck = false;
    const timer = setTimeout(() => {
      stuck = true;
      stuckDecodes++;
      resolve({ dims: null, late: true });
    }, DECODE_MS);
    (async () => {
      let bm = null;
      try {
        bm = await createImageBitmap(blob);
        const dims = [bm.width, bm.height];
        resolve({ dims: dims[0] > 0 && dims[1] > 0 ? dims : null, late: false });
      } catch {
        resolve({ dims: null, late: false });
      } finally {
        clearTimeout(timer);
        if (stuck) stuckDecodes--;
        // a bitmap that arrives after the deadline is closed too; a failed close changes nothing
        try {
          if (bm && typeof bm.close === "function") bm.close();
        } catch {}
      }
    })();
  });
  // → the photo to keep, or null if the panel closed or moved away mid-read (TASK-90):
  // the full-size copy when the page names one and it reads, else the preview with why
  // (fullSize null: a data: or blob: photo, which has no size variants)
  // (full size here means the copy the media viewer shows, not a claim about the upload;
  // stalled: kept at preview size because of a stuck decode, so a later save may get it)
  const readPhoto = async (img, src) => {
    // the row's size is read before any await: a virtualized row can be recycled meanwhile
    const rowWidth = img.naturalWidth;
    const rowHeight = img.naturalHeight;
    const preview = async (fullSize, why, stalled = false) => {
      if (closed || movedAway()) return null;
      const media = await readMediaSource(src);
      if (closed || movedAway()) return null;
      return {
        ...media,
        width: rowWidth,
        height: rowHeight,
        fullSize,
        why,
        stalled,
      };
    };
    if (closed || movedAway()) return null;
    if (!isCdnSource(src)) return preview(null, null);
    const { url: fullSrc, expired } = fullSizeSource(img, src);
    if (!fullSrc) {
      return preview(false, expired ? "the full-size copy's link had expired" : "the page named no full-size copy");
    }
    if (fullSrc === src) return preview(true, null);
    if (decodeStalled()) {
      return preview(false, "the full-size copy was skipped while an earlier one was still decoding", true);
    }
    // sampled before the read: a link that expires while its read is in flight was not read
    // because of the skew margin
    const readPastExpiry = linkExpired(fullSrc, 0);
    let full;
    try {
      full = await readMediaSource(fullSrc);
    } catch (err) {
      if (closed || movedAway() || (err && err.externalAbort)) return null;
      // the CDN refusing a link this computer's clock had passed (read only because of the
      // skew margin) is the expiry, not some other refusal
      if (err && refusedForGood(err.status) && readPastExpiry) {
        return preview(false, "the full-size copy's link had expired");
      }
      return preview(false, `the full-size copy failed: ${(err && err.message) || String(err)}`);
    }
    if (closed || movedAway()) return null;
    const { dims, late } = await decodedSize(full.blob);
    if (closed || movedAway()) return null;
    if (late) return preview(false, "the full-size copy did not decode in time", true);
    // bytes that don't decode can't be shown to be the bigger copy (or a photo at all). Not
    // a codec this browser lacks: the page's own media viewer shows this copy in this same
    // browser, so a failed decode is bad bytes or memory pressure, and the preview is kept
    if (!dims) return preview(false, "the full-size copy did not decode");
    // smaller on either side loses detail there, so the preview is kept
    if (dims[0] < rowWidth || dims[1] < rowHeight) {
      return preview(false, `the full-size copy was smaller (${dims[0]}x${dims[1]})`);
    }
    return { ...full, width: dims[0], height: dims[1], fullSize: true, why: null, stalled: false };
  };

  const withCollisionSuffix = (base, k) => {
    const dot = base.lastIndexOf(".");
    const stem = dot > 0 ? base.slice(0, dot) : base;
    const ext = dot > 0 ? base.slice(dot) : "";
    const tail = `-${k}${ext}`;
    const cut = [...stem].slice(0, Math.max(1, 120 - tail.length)).join("");
    const candidate = `${cut}${tail}`;
    return validMediaName(candidate) ? candidate : mediaName("x", "x", k, "");
  };

  const uniqueMediaName = (day, messageId, n, mime) => {
    const base = mediaName(day, messageId, n, mime);
    let name = base;
    let suffix = 1;
    // Guard (name collision): if already taken case-insensitively, insert -2, -3, ... before the extension
    while (takenNames.has(name.toLowerCase())) name = withCollisionSuffix(base, ++suffix);
    takenNames.add(name.toLowerCase());
    return name;
  };

  const insideHttpLink = (el, stopAt) => {
    for (let p = el && el.parentElement; p && p !== stopAt; p = p.parentElement) {
      const tag = String(p.tagName || p.tag || "").toLowerCase();
      if (tag === "a") {
        const href = String((typeof p.getAttribute === "function" && p.getAttribute("href")) || p.href || "");
        if (href.startsWith("http")) return true;
      }
    }
    return false;
  };

  const firstHttpLink = (row) => {
    const links = row.querySelectorAll ? [...row.querySelectorAll('a[href^="http"], a')] : [];
    for (const a of links) {
      const href = String((typeof a.getAttribute === "function" && a.getAttribute("href")) || a.href || "");
      if (href.startsWith("http")) return href;
    }
    return null;
  };

  const NEVER_LOADED = "the photo never finished loading";

  const isComplete = (entry) => {
    const m = entry.msg;
    // a confirmed admin notice (its { cta, message } layout was seen) has no time or name
    // to wait for, so once its text is read it is not read again on every visit; a row with
    // only the notice's shape (no time, no name) may be a person's row still loading, and is
    // read again. Known limit: a notice that carries a time (the -admin-timed shape) keeps
    // the time it had when its text was read; a time that hydrated only later would stay
    // null (not seen live: the store's message object had its time from first sight)
    const noticeRead = (entry.adminNotice || isSenderlessAdmin(m)) && m.text !== null;
    if (!noticeRead && (m.time === null || m.sender_id === null || typeof m.outgoing !== "boolean" || m.sender === null)) return false;
    // Guard (photo-late): a media row is complete only once at least one item was captured and every seen item is captured
    // Guard (settled row): or once every seen item is accounted for (captured, or not capturable for a reason that a later visit cannot change)
    if (m.kinds.includes("media") && !entry.settled) return false;
    // Guard (ciphertext): a row whose text or reply quote is still unread is read again on a later visit
    if (entry.textUnread || replyStillUnread(entry)) return false;
    return true;
  };

  const isSlotOrKeyCaptured = (entry, slot, key) =>
    entry.capturedSlots.has(slot) || Boolean(key && entry.capturedKeys.has(key));

  const setNotCaptured = (entry, slot, key, kind, reason) => {
    if (isSlotOrKeyCaptured(entry, slot, key)) return;
    entry.notCaptured.set(slot, { kind, reason, key: key || null, slot });
  };

  const clearNotCaptured = (entry, slot, key) => {
    // Guard (photo-late): an item captured on a later visit removes its earlier not-captured state
    entry.notCaptured.delete(slot);
    if (key) {
      for (const [k, v] of entry.notCaptured) {
        if (v.key === key) entry.notCaptured.delete(k);
      }
    }
    entry.capturedSlots.add(slot);
  };

  const readRowFiber = (row, rowId) => {
    const fKey = Object.keys(row).find((k) => k.startsWith("__reactFiber$"));
    let msgObj = null;
    let outgoing = null;
    let senderName = null;
    const fiber = fKey ? row[fKey] : null;
    for (let f = fiber, depth = 0; f && depth <= 80; f = f.return, depth++) {
      const p = f.memoizedProps;
      if (!p || typeof p !== "object") continue;
      if (!msgObj && p.message && typeof p.message === "object" && String(p.message.messageId) === String(rowId)) {
        msgObj = p.message;
      }
      if (msgObj) {
        if (outgoing === null && typeof p.outgoing === "boolean") outgoing = p.outgoing;
        if (senderName === null && p.value && p.value.contact && typeof p.value.contact.name === "string" && p.value.contact.name) {
          senderName = p.value.contact.name;
        }
        if (outgoing !== null && senderName !== null) break;
      }
    }
    return { msgObj, outgoing, senderName, fiber };
  };

  // When the store holds ciphertext, the words on screen come from the row's own text
  // component further down the tree: a fiber whose props carry this message (same id)
  // and a plain `text` string. Its sibling reply-quote component carries the same
  // message with ciphertext, so a ciphertext `text` never counts.
  // (the Messenger fixture pads 5000 fibers to pass this limit: a change here moves it too)
  const RENDERED_WALK_LIMIT = 5000;
  // Two row kinds draw their words through a text component that carries no message (seen
  // live 11-29): an emoji-only text, whose same-id host has exactly the props
  // { hasEmphasisRing, isSecureMessage, message }, and an admin notice such as the
  // encryption one, whose same-id layout has exactly { cta, message }. The ordinary bubble
  // container also carries a boolean hasEmphasisRing, with other keys, and is no host. A
  // host's body is its one descendant with ranges and a string text, outside any branch
  // owned by another message; several, or a cut-short walk, is no reading, since a read
  // text sticks.
  const ADMIN_NOTICE_KEYS = ["cta", "message"];
  const HOST_KEYS = [
    ["hasEmphasisRing", "isSecureMessage", "message"],
    ADMIN_NOTICE_KEYS,
  ];
  const hasExactly = (p, want) => {
    const keys = Object.keys(p).filter((k) => k !== "children").sort();
    return want.length === keys.length && want.every((k, i) => k === keys[i]);
  };
  const isWrappedTextHost = (p) => HOST_KEYS.some((want) => hasExactly(p, want));
  const isAdminNoticeHost = (p) => hasExactly(p, ADMIN_NOTICE_KEYS);
  // (the Messenger fixture pads 210 fibers to pass this limit: a change here moves it too)
  const WRAPPED_WALK_LIMIT = 200;
  // → { kind: "none" } (walked whole, no body), { kind: "single", text } (the body's text,
  // possibly empty or ciphertext) or { kind: "blocked" } (two or more bodies, or cut short)
  const readWrappedText = (host, rowId) => {
    const stack = [host.child];
    let visited = 0;
    const bodies = [];
    while (stack.length) {
      if (visited >= WRAPPED_WALK_LIMIT) return { kind: "blocked" };
      const f = stack.pop();
      if (!f) continue;
      visited++;
      const p = f.memoizedProps;
      if (p && typeof p === "object") {
        // a branch that names another message (a quoted preview) is not this host's body
        if (p.message && typeof p.message === "object" && String(p.message.messageId) !== String(rowId)) {
          if (f.sibling) stack.push(f.sibling);
          continue;
        }
        if (Object.hasOwn(p, "ranges") && typeof p.text === "string") bodies.push(p.text);
      }
      if (f.sibling) stack.push(f.sibling);
      if (f.child) stack.push(f.child);
    }
    if (bodies.length === 0) return { kind: "none" };
    return bodies.length === 1 ? { kind: "single", text: bodies[0] } : { kind: "blocked" };
  };
  // → { text, loading, adminNotice }: text is the plain text or null; loading says the text
  // component is there but holds no plain text yet (empty, or still the ciphertext);
  // adminNotice says the row holds an admin notice's same-id layout. A direct text
  // component outside any host beats a host's body; one inside a host's subtree is read as
  // that host's body (the row walk does not enter a read host). A host's body is taken only as the
  // row's one reading: a second readable host, a host whose body is still loading, or a
  // host that could not be read leaves the row unread this time.
  const readRenderedText = (rowFiber, rowId) => {
    let loading = false;
    let adminNotice = false;
    if (!rowFiber) return { text: null, loading, adminNotice };
    const stack = [rowFiber.child];
    let visited = 0;
    const wrappedTexts = [];
    let wrappedBlocked = false;
    while (stack.length && visited < RENDERED_WALK_LIMIT) {
      const f = stack.pop();
      if (!f) continue;
      visited++;
      const p = f.memoizedProps;
      // only the text component itself: it also takes the entity ranges it styles. A
      // weaker match would stick (a read text is never replaced), so none is taken; an
      // empty text is a component still loading, read again on a later visit
      const sameId = p && typeof p === "object" && p.message && typeof p.message === "object"
        && String(p.message.messageId) === String(rowId);
      if (sameId && Object.hasOwn(p, "ranges") && typeof p.text === "string") {
        if (p.text !== "" && !isCipherText(p.text)) return { text: p.text, loading: false, adminNotice };
        loading = true;
      } else if (sameId && isWrappedTextHost(p)) {
        if (isAdminNoticeHost(p)) adminNotice = true;
        const wrapped = readWrappedText(f, rowId);
        if (wrapped.kind === "blocked") wrappedBlocked = true;
        else if (wrapped.kind === "single") {
          if (wrapped.text !== "" && !isCipherText(wrapped.text)) wrappedTexts.push(wrapped.text);
          else loading = true;
        }
        // its subtree was just read: a nested fiber of the same host (a memo wrapper's
        // inner fiber shares its props) must not count the same body a second time
        if (f.sibling) stack.push(f.sibling);
        continue;
      }
      if (f.sibling) stack.push(f.sibling);
      if (f.child) stack.push(f.child);
    }
    // a cut-short walk may have missed a direct text component, which would win
    if (wrappedTexts.length === 1 && !wrappedBlocked && !loading && !stack.length) {
      return { text: wrappedTexts[0], loading: false, adminNotice };
    }
    return { text: null, loading, adminNotice };
  };

  // Walk backoff for a row that stays mounted with no text component at all (an event
  // row): after k misses on one mount, skip min(2^k - 1, 8) harvests. A row whose text
  // component is still loading is walked every harvest, since a pass sees a row for only
  // a harvest or two and a skipped one can lose the text. A fiber that is neither the one
  // last walked nor its alternate is a new mount, walked at once. The fiber is held
  // weakly, so an unmounted row's tree is not kept alive by its entry.
  const WALK_SKIP_MAX = 8;
  // a cleared reference resets the backoff (mount identity can't be shown), never skips
  const holdFiber = (f) => new WeakRef(f);
  const sameMount = (w, fiber) => {
    const last = w.fiber.deref();
    return Boolean(last) && (fiber === last || fiber === last.alternate);
  };
  const walkDue = (entry, fiber) => {
    const w = entry && entry.walk;
    if (!w || !sameMount(w, fiber)) return true;
    if (w.skip > 0) { w.skip--; return false; }
    return true;
  };
  const recordWalk = (entry, fiber, rendered, loading) => {
    if (rendered !== null || loading) { entry.walk = null; return; }
    const misses = entry.walk && sameMount(entry.walk, fiber) ? entry.walk.misses + 1 : 1;
    entry.walk = { fiber: holdFiber(fiber), misses, skip: Math.min(2 ** misses - 1, WALK_SKIP_MAX) };
  };

  // An encrypted quote counts as read once its source message's text was collected.
  const replyFromSource = (entry) => {
    if (entry.replySourceId === null) return null;
    const source = seen.get(entry.replySourceId);
    return source && source.msg.text !== null ? source.msg.text : null;
  };
  const replyStillUnread = (entry) => entry.replyUnread && replyFromSource(entry) === null;

  let sweeping = false;
  let stopRequested = false;
  // What the save records about the collection (reached_start, sweep_ended), so a save that
  // stopped short never reads as the whole conversation.
  // reachedStart: a sweep saw the start of the conversation (the thread's header, at the top
  // of the scroller or on a page with nothing to scroll). It stays true for the panel's
  // life: collected messages are never dropped, so a later sweep that stops short takes
  // nothing back. Set only where the code saw the header, never from a status line.
  let reachedStart = false;
  // sweepEnded: how the last sweep ended. null before any sweep; "stopped" from the moment
  // one starts, so every way out that names no ending of its own (Stop, Save pressed
  // mid-sweep, the tab moving to another conversation) is a stop; then "done", "stalled",
  // "error" or "no-messages" where the sweep says so.
  let sweepEnded = null;
  let closed = false;
  let sweepPromise = null;
  let cancelSleep = null;
  let wakeOnHide = null;
  let resumeVisible = null;
  let pausedHidden = false;
  let statusBeforePause = null;
  let cancelHandOver = null;

  // True once the tab has left the launch conversation: the sweep stops and nothing more is collected.
  let moved = false;

  // In a hidden tab Chromium stops firing scroll events (so Messenger's lazy loader stops
  // fetching older rows and the sweep stalls within seconds), and throttles timers. Pause
  // while hidden so hidden time never counts against ROWS_WAIT_MS or stall counters, and
  // continue automatically when the tab becomes visible again (TASK-73).
  const PAUSED_HIDDEN_TEXT = "Paused while this tab is in the background: switch back to continue.";
  const isHidden = () => Boolean(document.hidden || document.visibilityState === "hidden");

  // Sets the paused line immediately on hide even if an in-flight harvest() is still
  // finishing its current row/media read; harvest() only calls renderCounts(), and the
  // next pauseIfHidden() suspends the sweep before any further scroll or status change.
  const enterHiddenPause = () => {
    if (!sweeping || stopRequested || closed || moved || pausedHidden) return;
    pausedHidden = true;
    statusBeforePause = statusLine.textContent;
    setStatus(PAUSED_HIDDEN_TEXT, { announce: true });
  };

  const leaveHiddenPause = (restore = true) => {
    if (!pausedHidden) return;
    pausedHidden = false;
    const prev = statusBeforePause;
    statusBeforePause = null;
    if (restore && !closed && !stopRequested && !moved && prev !== null) {
      setStatus(prev);
      announceStatus("Sweep resumed.");
    }
    if (resumeVisible) resumeVisible();
  };

  const cancelWait = () => {
    if (cancelSleep) cancelSleep();
    wakeOnHide = null;
    pausedHidden = false;
    statusBeforePause = null;
    if (resumeVisible) resumeVisible();
  };

  const pauseIfHidden = async () => {
    while (sweeping && !stopRequested && !closed && !moved && isHidden()) {
      enterHiddenPause();
      await new Promise((resolve) => {
        resumeVisible = () => {
          resumeVisible = null;
          resolve();
        };
      });
    }
  };

  const onVisibilityChange = () => {
    if (closed) return;
    if (isHidden()) {
      if (sweeping && !stopRequested && !moved) {
        enterHiddenPause();
        if (wakeOnHide) wakeOnHide();
      }
    } else if (pausedHidden) {
      if (checkMoved()) return;
      leaveHiddenPause(true);
    }
  };
  // An idle return re-checks the move: the conversation can change while the tab sat idle
  // (or the user navigated away and back) with no sweep running to notice it. It is the same
  // guarded path the hidden-pause resume branch uses, and it acts only when no run is
  // active — a running sweep's own steps, or its hidden pause (handled by
  // onVisibilityChange above), own the check. In-tab pushState navigation fires neither focus
  // nor popstate and is not caught while idle (Start, Save, or the next focus/popstate still
  // catches it).
  const onIdleReturn = () => {
    if (closed || sweeping || pausedHidden) return;
    checkMoved();
  };
  if (typeof document.addEventListener === "function") {
    document.addEventListener("visibilitychange", onVisibilityChange);
  }
  // popstate is dispatched at window and never reaches document, and a tab-regain focus
  // fires on window (element focus does not bubble): the idle-return pair listens there
  if (typeof window.addEventListener === "function") {
    window.addEventListener("focus", onIdleReturn);
    window.addEventListener("popstate", onIdleReturn);
  }

  const checkMoved = ({ announceAgain = false } = {}) => {
    const wasMoved = moved;
    moved = movedAway();
    if (!moved) {
      if (wasMoved && !closed) renderCounts();
      return false;
    }
    // on the false→true transition the in-flight CDN reads have lost their page: abort them
    // (each rejects with externalAbort; callers discard on the move or external abort)
    if (!wasMoved) abortCdnReads();
    stopRequested = true;
    cancelWait();
    // the counts redraw and the screen-reader announcement fire once on the false→true
    // transition (repeated idle focus/popstate stays quiet; explicit Save asks announceAgain)
    if (!closed && !wasMoved) renderCounts();
    // a confirmed Close has taken the panel away: no status, no announcement after it
    if (!closed) setStatus(MOVED_TEXT, { withGroup: false, announce: !wasMoved || announceAgain });
    return true;
  };

  const harvestImpl = async () => {
    if (checkMoved()) return;
    for (const row of getRows()) {
      if (closed) return;
      if (checkMoved()) return;
      let rowKey = row;
      try {
        const rowId = (row.dataset && row.dataset.messageId)
          || (typeof row.getAttribute === "function" && row.getAttribute("data-message-id"));
        if (!rowId) continue;
        rowKey = String(rowId);
        const existing = seen.get(rowKey);
        if (existing && isComplete(existing)) continue;

        const { msgObj, outgoing, senderName, fiber } = readRowFiber(row, rowId);
        if (!msgObj) continue;
        const storeCipher = isCipherText(msgObj.text);
        // walk down only while this message's text is still unread, with a backoff
        let rendered = null;
        const walked = storeCipher && fiber && !(existing && existing.msg.text !== null) && walkDue(existing, fiber);
        let loading = false;
        let adminNotice = false;
        if (walked) ({ text: rendered, loading, adminNotice } = readRenderedText(fiber, rowId));
        const norm = normalize(msgObj, senderName, outgoing, rendered);
        if (!norm || !norm.id) continue;

        if (norm.sender_id && senderName && !senders.has(norm.sender_id)) {
          senders.set(norm.sender_id, senderName);
        }

        let entry = existing;
        if (!entry) {
          entry = {
            msg: norm,
            capturedKeys: new Set(),
            capturedSigs: new Set(),
            capturedSlots: new Set(),
            notCaptured: new Map(),
            everSawMedia: false,
            settled: false,
            captureSeq: 0,
            textUnread: false,
            replyUnread: false,
            replySourceId: null,
            adminNotice: false,
          };
          seen.set(norm.id, entry);
        } else {
          const m = entry.msg;
          for (const k of ["time", "sender_id", "sender", "outgoing", "text", "reply_to"]) {
            if (m[k] === null && norm[k] !== null) m[k] = norm[k];
          }
          // an unreadable reply quote ({ text: null }) takes the words from a later read
          if (m.reply_to && m.reply_to.text === null && norm.reply_to && norm.reply_to.text !== null) {
            m.reply_to = norm.reply_to;
          }
          m.unsent = m.unsent || norm.unsent;
          m.edited = m.edited || norm.edited;
          m.admin = m.admin || norm.admin;
          for (const kind of norm.kinds) {
            if (!m.kinds.includes(kind)) m.kinds.push(kind);
          }
          if (norm.raw_fields) m.raw_fields = [...new Set([...(m.raw_fields || []), ...norm.raw_fields])].sort();
        }

        // sticky: a later read without the ciphertext (props still loading) is not a reading
        entry.textUnread = entry.msg.text === null && (entry.textUnread || storeCipher);
        // recorded on the stored entry, so a miss on first sight counts too
        if (walked) recordWalk(entry, fiber, rendered, loading);
        // sticky: once seen, the row stays a notice
        if (adminNotice) {
          entry.adminNotice = true;
          entry.msg.admin = true;
        }
        entry.replyUnread = Boolean(entry.msg.reply_to && entry.msg.reply_to.text === null);
        if (entry.replySourceId === null && msgObj.replySourceId != null) entry.replySourceId = String(msgObj.replySourceId);

        const href = firstHttpLink(row);
        if (entry.msg.link === null && href) entry.msg.link = href;

        if (entry.msg.kinds.includes("media") && !entry.msg.unsent) {
          const allImgs = row.querySelectorAll ? [...row.querySelectorAll("img")] : [];
          const imgs = allImgs.filter((img) => !insideHttpLink(img, row));
          for (let i = 0; i < imgs.length; i++) {
            const img = imgs[i];
            const slot = `img:${i}`;
            const isComp = Boolean(img.complete && img.naturalWidth > 0);
            if (isComp) {
              if (!(img.naturalWidth >= 150 && img.naturalHeight >= 150)) continue;
              entry.everSawMedia = true;
              const src = String(img.currentSrc || img.src || "");
              if (!isReadableSource(src)) {
                const key = src ? sourceKey(src) : null;
                if (isSlotOrKeyCaptured(entry, slot, key)) continue;
                const scheme = (src.match(/^([a-zA-Z][a-zA-Z0-9+.-]*):/) || [null, "none"])[1].toLowerCase();
                setNotCaptured(entry, slot, key, "photo", `${UNREADABLE_SOURCE} (${scheme})`);
                continue;
              }
              const key = sourceKey(src);
              if (entry.capturedKeys.has(key)) {
                clearNotCaptured(entry, slot, key);
                continue;
              }
              try {
                const photo = await readPhoto(img, src);
                // the panel closed mid-read: nothing left to record
                if (closed) return;
                // the tab moved to another conversation mid-read (TASK-90)
                if (checkMoved()) return;
                // readPhoto bailed — itself a close or move, or nothing readable
                if (!photo) return;
                const { size, head, tail, blob, mime, width, height, fullSize, why, stalled } = photo;
                clearNotCaptured(entry, slot, key);
                entry.capturedKeys.add(key);
                const sig = byteSig("photo", size, head, tail);
                // Guard (remint): drop an item whose kind, size, and first/last 64 bytes match one already captured in this message
                if (entry.capturedSigs.has(sig)) continue;
                entry.capturedSigs.add(sig);
                const day = entry.msg.time ? entry.msg.time.slice(0, 10) : "no-date";
                const file = uniqueMediaName(day, entry.msg.id, ++entry.captureSeq, mime);
                entry.msg.media.push({
                  file,
                  kind: "photo",
                  mime,
                  width,
                  height,
                  bytes: size,
                  duration_s: null,
                  full_size: fullSize,
                  full_size_missing: why,
                  full_size_stalled: stalled,
                });
                if (fullSize === false) totalPreviewPhotos++;
                if (stalled) totalStalledPhotos++;
                capturedFiles.push({ name: file, blob });
                totalBytes += size;
                totalPhotos++;
              } catch (err) {
                // the panel closed mid-read: nothing left to record
                if (closed) return;
                // the tab moved to another conversation mid-read (TASK-90)
                if (checkMoved()) return;
                if (err && err.externalAbort) return;
                if (isSlotOrKeyCaptured(entry, slot, key)) continue;
                setNotCaptured(entry, slot, key, "photo", `fetch failed: ${(err && err.message) || String(err)}`);
              }
            } else {
              const rect = typeof img.getBoundingClientRect === "function" ? img.getBoundingClientRect() : null;
              if (!(rect && rect.width >= 100 && rect.height >= 100)) continue;
              entry.everSawMedia = true;
              const src = String(img.currentSrc || img.src || "");
              const key = src ? sourceKey(src) : null;
              if (isSlotOrKeyCaptured(entry, slot, key)) continue;
              setNotCaptured(entry, slot, key, "photo", NEVER_LOADED);
            }
          }

          const allVideos = row.querySelectorAll ? [...row.querySelectorAll("video")] : [];
          const videos = allVideos.filter((v) => !insideHttpLink(v, row));
          for (let i = 0; i < videos.length; i++) {
            const video = videos[i];
            const slot = `video:${i}`;
            entry.everSawMedia = true;
            // Guard (video kind): a seen video adds "video" to the message's kinds
            if (!entry.msg.kinds.includes("video")) entry.msg.kinds.push("video");
            const src = String(video.currentSrc || video.src || "");
            if (!src) {
              if (isSlotOrKeyCaptured(entry, slot, null)) continue;
              setNotCaptured(entry, slot, null, "video", "no video source");
              continue;
            }
            if (!isReadableSource(src)) {
              const key = sourceKey(src);
              if (isSlotOrKeyCaptured(entry, slot, key)) continue;
              const scheme = (src.match(/^([a-zA-Z][a-zA-Z0-9+.-]*):/) || [null, "none"])[1].toLowerCase();
              setNotCaptured(entry, slot, key, "video", `${UNREADABLE_SOURCE} (${scheme})`);
              continue;
            }
            const key = sourceKey(src);
            if (entry.capturedKeys.has(key)) {
              clearNotCaptured(entry, slot, key);
              continue;
            }
            try {
              const { size, head, tail, blob, mime } = await readMediaSource(src);
              if (closed || checkMoved()) return;
              clearNotCaptured(entry, slot, key);
              entry.capturedKeys.add(key);
              const sig = byteSig("video", size, head, tail);
              // Guard (remint): drop an item whose kind, size, and first/last 64 bytes match one already captured in this message
              if (entry.capturedSigs.has(sig)) continue;
              entry.capturedSigs.add(sig);
              const day = entry.msg.time ? entry.msg.time.slice(0, 10) : "no-date";
              const file = uniqueMediaName(day, entry.msg.id, ++entry.captureSeq, mime);
              const vw = Number(video.videoWidth) > 0 ? Number(video.videoWidth) : null;
              const vh = Number(video.videoHeight) > 0 ? Number(video.videoHeight) : null;
              const dur = Number.isFinite(video.duration) ? video.duration : null;
              entry.msg.media.push({
                file,
                kind: "video",
                mime,
                width: vw,
                height: vh,
                bytes: size,
                duration_s: dur,
              });
              capturedFiles.push({ name: file, blob });
              totalBytes += size;
              totalVideos++;
            } catch (err) {
              if (closed || checkMoved() || (err && err.externalAbort)) return;
              if (isSlotOrKeyCaptured(entry, slot, key)) continue;
              // Guard (video fetch failure): record a failed video fetch in media_not_captured
              setNotCaptured(entry, slot, key, "video", `fetch failed: ${(err && err.message) || String(err)}`);
            }
          }

          // Guard (settled row): an item was seen, and every item not
          // captured failed for a reason a later visit cannot change (its source scheme); a
          // failed fetch, a missing video source or a photo still loading is tried again
          entry.settled = (entry.msg.media.length > 0 || entry.notCaptured.size > 0)
            && [...entry.notCaptured.values()].every((v) => v.reason.startsWith(UNREADABLE_SOURCE));
        }
        unreadableRows.delete(rowKey);
      } catch {
        unreadableRows.add(rowKey);
      }
    }
    if (closed || checkMoved()) return;
    renderCounts();
  };

  let inFlightHarvest = null;
  const harvest = () => {
    const p = harvestImpl().finally(() => {
      if (inFlightHarvest === p) inFlightHarvest = null;
    });
    inFlightHarvest = p;
    return p;
  };

  // Waits ms while the tab stays visible. If the tab is hidden before or during the wait,
  // pauses until it becomes visible again and then gives the page a full visible ms to
  // render and fire scroll events before returning.
  const sleep = async (ms) => {
    while (!stopRequested && !closed && !moved) {
      if (isHidden()) {
        await pauseIfHidden();
        if (stopRequested || closed || moved) return;
      }
      const hidDuring = await new Promise((resolve) => {
        const t = setTimeout(() => {
          cancelSleep = null;
          wakeOnHide = null;
          resolve(false);
        }, ms);
        cancelSleep = () => {
          clearTimeout(t);
          cancelSleep = null;
          wakeOnHide = null;
          resolve(false);
        };
        wakeOnHide = () => {
          clearTimeout(t);
          cancelSleep = null;
          wakeOnHide = null;
          resolve(true);
        };
      });
      if (!hidDuring || stopRequested || closed || moved) return;
    }
  };

  const UNREAD_REASON = "the page held only the encrypted form";
  // counts by part, so a quote that stayed encrypted isn't called a text (TASK-50)
  const unreadNote = (parts) => {
    const phrase = unreadPhrase(parts, true);
    return phrase ? ` ${phrase} still encrypted and saved as "could not be read".` : "";
  };
  const unreadSoFar = () => {
    const parts = { texts: 0, quotes: 0 };
    for (const e of seen.values()) {
      if (e.textUnread) parts.texts++;
      if (replyStillUnread(e)) parts.quotes++;
    }
    return parts;
  };
  const skipNote = () => {
    const rows = unreadableRows.size > 0 ? ` (${plural(unreadableRows.size, "row")} could not be read)` : "";
    return `${rows}${unreadNote(unreadSoFar())}`;
  };

  const finishStopped = () => {
    sweeping = false;
    sweepEnded = "stopped";
    if (!closed && !checkMoved()) {
      setStatus(`Stopped: press Save to keep what was collected, or Start to go on.${skipNote()}`, { announce: true });
    }
  };

  const atTop = (s) => s.scrollTop <= 2;
  const atBottom = (s) => s.scrollHeight - s.clientHeight - s.scrollTop <= 2;

  const runSweep = async () => {
    try {
      // until this sweep names its own ending, it was stopped: the returns below that set
      // nothing (the tab moved away, the panel closed) leave it so
      sweepEnded = "stopped";
      if (checkMoved()) return;
      await pauseIfHidden();
      if (stopRequested) return finishStopped();
      if (closed || checkMoved()) return;
      let waited = 0;
      while (getRows().length === 0 && waited < ROWS_WAIT_MS && !stopRequested) {
        const chunk = Math.min(STEP_MS, ROWS_WAIT_MS - waited);
        await sleep(chunk);
        if (checkMoved()) return;
        if (stopRequested) break;
        waited += chunk;
      }
      if (stopRequested) return finishStopped();
      if (getRows().length === 0) {
        sweepEnded = "no-messages";
        setStatus("No messages are showing. If Messenger is asking for your PIN to restore chats, enter it there, then press Start again.", { withGroup: false, announce: true });
        return;
      }

      const s0 = findScroller();
      if (!s0) {
        await sleep(STEP_MS);
        if (stopRequested) return finishStopped();
        await harvest();
        if (stopRequested) return finishStopped();
        await pauseIfHidden();
        if (stopRequested) return finishStopped();
        if (closed || checkMoved()) return;
        const root = document.querySelector('[role="main"]') || document.body;
        if (hasHeaderImg(root)) {
          // nothing to scroll, and the thread's header is showing: this is the start
          reachedStart = true;
          sweepEnded = "done";
          setStatus(`Done: ${plural(seen.size, "message")} from the start of the conversation. Press Save.${skipNote()}`, { announce: true });
        } else {
          sweepEnded = "stalled";
          setStatus(`STALLED, not at the start: ${plural(seen.size, "message")} collected. Press Save to keep them, or Start to try again.${skipNote()}`, { announce: true });
        }
        return;
      }

      s0.scrollTop = s0.scrollHeight;
      await sleep(STEP_MS);
      if (stopRequested) return finishStopped();
      await harvest();
      if (stopRequested) return finishStopped();
      await pauseIfHidden();
      if (stopRequested) return finishStopped();
      if (closed || checkMoved()) return;
      setStatus(`Going up: ${plural(seen.size, "message")}…`);

      let stillSteps = 0;
      let noHeaderSteps = 0;
      let upUnchangedSteps = 0;
      let stalled = false;

      while (!stopRequested) {
        await pauseIfHidden();
        if (stopRequested) return finishStopped();
        if (closed || checkMoved()) return;
        const s = findScroller() || s0;
        const before = seen.size;
        const prevTop = s.scrollTop;
        const delta = Math.max(1, Math.round(s.clientHeight * STEP_FRACTION));
        s.scrollTop = Math.max(0, s.scrollTop - delta);
        await sleep(STEP_MS);
        if (stopRequested) return finishStopped();
        const sc = findScroller() || s0;
        await harvest();
        if (stopRequested) return finishStopped();
        await pauseIfHidden();
        if (stopRequested) return finishStopped();
        if (closed || checkMoved()) return;
        setStatus(`Going up: ${plural(seen.size, "message")}…`);

        const unmoved = sc.scrollTop === prevTop;
        upUnchangedSteps = unmoved ? upUnchangedSteps + 1 : 0;

        if (atTop(sc)) {
          stillSteps = seen.size === before ? stillSteps + 1 : 0;
          if (hasHeaderImg(sc)) {
            noHeaderSteps = 0;
            if (stillSteps >= STILL_STEPS) {
              // at the top, under the thread's header, with nothing new for STILL_STEPS
              // steps: the start, seen here whatever happens on the way back down
              reachedStart = true;
              break;
            }
          } else {
            noHeaderSteps++;
            if (noHeaderSteps >= STALL_STEPS) {
              stalled = true;
              break;
            }
          }
        } else if (unmoved) {
          stillSteps = 0;
          noHeaderSteps++;
          if (upUnchangedSteps >= STILL_STEPS || noHeaderSteps >= STALL_STEPS) {
            stalled = true;
            break;
          }
        } else {
          stillSteps = 0;
          noHeaderSteps = 0;
        }
      }

      await sleep(STEP_MS);
      if (stopRequested) return finishStopped();
      await harvest();
      if (stopRequested) return finishStopped();
      await pauseIfHidden();
      if (stopRequested) return finishStopped();
      if (closed || checkMoved()) return;

      let downStillSteps = 0;
      while (!stopRequested) {
        await pauseIfHidden();
        if (stopRequested) return finishStopped();
        if (closed || checkMoved()) return;
        const s = findScroller() || s0;
        if (atBottom(s)) break;
        const prevTop = s.scrollTop;
        const delta = Math.max(1, Math.round(s.clientHeight * STEP_FRACTION));
        s.scrollTop = Math.min(Math.max(0, s.scrollHeight - s.clientHeight), s.scrollTop + delta);
        await sleep(STEP_MS);
        if (stopRequested) return finishStopped();
        const sc = findScroller() || s0;
        await harvest();
        if (stopRequested) return finishStopped();
        await pauseIfHidden();
        if (stopRequested) return finishStopped();
        if (closed || checkMoved()) return;
        setStatus(`Going down: ${plural(seen.size, "message")}…`);
        if (atBottom(sc)) break;
        if (sc.scrollTop === prevTop) {
          downStillSteps++;
          if (downStillSteps >= STILL_STEPS) break;
        } else {
          downStillSteps = 0;
        }
      }

      await sleep(STEP_MS);
      if (stopRequested) return finishStopped();
      await harvest();
      if (stopRequested) return finishStopped();
      await pauseIfHidden();
      if (stopRequested) return finishStopped();
      if (closed || checkMoved()) return;

      if (stalled) {
        sweepEnded = "stalled";
        setStatus(`STALLED, not at the start: ${plural(seen.size, "message")} collected. Press Save to keep them, or Start to try again.${skipNote()}`, { announce: true });
      } else {
        sweepEnded = "done";
        setStatus(`Done: ${plural(seen.size, "message")} from the start of the conversation. Press Save.${skipNote()}`, { announce: true });
      }
    } catch (err) {
      sweepEnded = "error";
      if (!closed) {
        const msg = (err && err.message) || String(err);
        setStatus(`ERROR: ${msg}. Press Save to keep what was collected.`, { announce: true });
      }
      throw err;
    } finally {
      sweeping = false;
      leaveHiddenPause(false);
      // redrawn, not only re-enabled: the counts line's retry hint shows from here on
      if (!closed) renderCounts();
    }
  };

  const startBtn = btn("Start", () => {
    if (sweeping || closed) return;
    sweeping = true;
    stopRequested = false;
    moved = false;
    announceStatus("");
    // redrawn, not only disabled: Start again hides the last sweep's retry hint at once
    renderCounts();
    const p = runSweep();
    p.catch(() => {}).finally(() => {
      if (sweepPromise === p) sweepPromise = null;
    });
    sweepPromise = p;
  }, true);

  const stopBtn = btn("Stop", () => {
    if (!sweeping) return;
    stopRequested = true;
    cancelWait();
  });

  const handOver = (file, json, files) => new Promise((resolve) => {
    if (closed || !document.documentElement || document.documentElement.dataset?.leketMessengerBridge !== "1") {
      return resolve({ bridged: false, ok: false });
    }
    const id = `${Date.now()}-${Math.random()}`;
    const done = (res) => {
      clearTimeout(timeout);
      cancelHandOver = null;
      window.removeEventListener("message", onAck);
      resolve(res);
    };
    const giveUp = () => done({ bridged: true, ok: false, reason: "timeout" });
    let pendingSeen = false;
    const onAck = (e) => {
      const d = e.data;
      if (e.source === window && d && d.type === "leket:ack" && d.id === id) {
        if (d.pending === true) {
          // the bridge accepted the post and its handoff is under way: wait longer for the final ack
          if (!pendingSeen) {
            pendingSeen = true;
            clearTimeout(timeout);
            timeout = setTimeout(giveUp, ACK_FINAL_MS);
          }
          return;
        }
        done({ bridged: true, ok: Boolean(d.ok), reason: d.reason || null });
      }
    };
    let timeout = setTimeout(giveUp, ACK_WAIT_MS);
    cancelHandOver = () => done({ bridged: true, ok: false, reason: "closed" });
    window.addEventListener("message", onAck);
    window.postMessage({ type: "leket:messenger-export", id, file, json, files }, location.origin);
  });

  let saving = false;
  // messages in the last successful Save (handed to the export tab, or downloaded): the
  // rest of what is collected is unsaved, and Close asks before discarding it. A count, not
  // a set of ids, is enough because seen only grows: no collected message is ever dropped
  let savedCount = 0;
  const unsaved = () => Math.max(0, seen.size - savedCount);
  const saveBtn = btn("Save", async () => {
    if (saving || closed) return;
    saving = true;
    announceStatus("");
    // redrawn, not only disabled: Save hides the retry hint while the handoff runs (TASK-90)
    renderCounts();
    try {
      // Guard (thread pin): a tab that has moved to another conversation saves nothing
      if (checkMoved({ announceAgain: true })) return;
      if (sweeping || inFlightHarvest || sweepPromise) {
        stopRequested = true;
        cancelWait();
        if (inFlightHarvest) {
          try { await inFlightHarvest; } catch {}
          if (closed) return;
        }
        if (sweepPromise) {
          try { await sweepPromise; } catch {}
          if (closed) return;
        }
      }
      if (closed) return;
      if (checkMoved()) return;
      if (seen.size === 0) {
        setStatus("Nothing collected yet: press Start.", { withGroup: false, announce: true });
        return;
      }

      const entries = [...seen.values()];
      entries.sort((a, b) => {
        const ta = a.msg.time;
        const tb = b.msg.time;
        if (ta !== null && tb !== null) {
          const cmp = Date.parse(ta) - Date.parse(tb) || ta.localeCompare(tb);
          if (cmp !== 0) return cmp;
        } else if (ta !== null) {
          return -1;
        } else if (tb !== null) {
          return 1;
        }
        return String(a.msg.id).localeCompare(String(b.msg.id));
      });

      const mediaNotCaptured = [];
      const textNotRead = [];
      const messages = entries.map((entry) => {
        const m = entry.msg;
        const resolvedSender = (m.sender_id && senders.get(m.sender_id)) || m.sender || null;
        let replyTo = m.reply_to ? { ...m.reply_to } : null;
        // the quoted message's current text stands in for an encrypted quote
        if (replyTo && replyTo.text === null && replyFromSource(entry) !== null) replyTo = { text: replyFromSource(entry) };
        if (entry.textUnread) textNotRead.push({ message_id: m.id, part: "text", reason: UNREAD_REASON });
        if (replyTo && replyTo.text === null) textNotRead.push({ message_id: m.id, part: "reply", reason: UNREAD_REASON });
        if (m.kinds.includes("media") && !m.unsent) {
          if (!entry.everSawMedia && m.media.length === 0 && !m.link) {
            mediaNotCaptured.push({ message_id: m.id, kind: "photo", reason: "no media element" });
          } else {
            for (const item of entry.notCaptured.values()) {
              mediaNotCaptured.push({ message_id: m.id, kind: item.kind, reason: item.reason });
            }
          }
        }
        return {
          ...m,
          sender: resolvedSender,
          reply_to: replyTo,
          kinds: [...m.kinds],
          media: m.media.map((med) => ({ ...med })),
        };
      });

      const sendersObj = {};
      for (const [sid, sname] of senders) sendersObj[sid] = sname;

      const rawTitle = threadTitle();
      const name = nameOf(rawTitle);
      const file = `messenger-${name}-${threadId}.json`;
      let tz = "UTC";
      try {
        tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
      } catch {
        tz = "UTC";
      }

      const exp = {
        leket: "messenger",
        version: 1,
        host: location.hostname,
        thread_id: threadId,
        url: location.href,
        title: rawTitle || null,
        saved_at: new Date().toISOString(),
        time_zone: tz,
        count: messages.length,
        // false: no sweep saw the start of the conversation (the thread's header), so older
        // messages may be missing. sweep_ended is how the last sweep ended: "done" (at the
        // start, and back down), "stalled", "stopped" (Stop, Save pressed mid-sweep, or the
        // tab moved to another conversation), "error" or "no-messages"
        reached_start: reachedStart,
        sweep_ended: sweepEnded,
        senders: sendersObj,
        group_warning: isGroup(),
        media_not_captured: mediaNotCaptured,
        text_not_read: textNotRead,
        messages,
      };
      // Save's own line replaces the sweep's (STALLED, Stopped, ERROR), so it repeats what
      // the save may lack; the same words go into the Markdown and the export tab
      const note = sweepNote(exp);
      const lacks = note ? ` ${note}` : "";

      const hasBridge = Boolean(document.documentElement && document.documentElement.dataset?.leketMessengerBridge === "1");
      if (hasBridge) {
        const json = JSON.stringify(exp, null, 1);
        const ack = await handOver(file, json, capturedFiles.map((f) => ({ name: f.name, blob: f.blob })));
        if (closed) return;
        // Guard (thread pin, after the handoff): a refused or unanswered handoff on a tab that has since moved neither downloads nor reports
        if (!ack.ok && checkMoved()) return;
        if (ack.ok) {
          savedCount = messages.length;
          const big = totalBytes > LARGE_BYTES
            ? ` This is a large save (${(totalBytes / 1073741824).toFixed(1)} GB): keep this tab and the export tab open until the export tab finishes.`
            : "";
          setStatus(`Handed to the export tab (it opens next to this one): ${plural(messages.length, "message")}, ${plural(totalPhotos, "photo")}, ${plural(totalVideos, "video")}.${unreadNote(unreadParts(textNotRead))}${big}${lacks}`, { announce: true });
          return;
        }
        // Guard (handoff not-a-thread): the worker refused because this tab left the conversation's page; do not download
        if (ack.reason === "not-a-thread") {
          setStatus("This tab is no longer on the conversation's page. Go back to the conversation and press Save again.", { announce: true });
          return;
        }
        // Guard (handoff too-soon): wait and do not download when the bridge throttles a repeat save
        if (ack.reason === "too-soon") {
          setStatus("Saved less than 10 seconds ago: wait a moment and press Save again.", { announce: true });
          return;
        }
      }
      if (closed) return;

      // Guard (handoff fallback media): move every media entry into media_not_captured and empty each media list
      for (const m of exp.messages) {
        for (const med of m.media) {
          exp.media_not_captured.push({
            message_id: m.id,
            kind: med.kind,
            reason: "saved without the extension, so media files were not kept",
          });
        }
        m.media = [];
      }

      const fallbackJson = JSON.stringify(exp, null, 1);
      const objUrl = URL.createObjectURL(new Blob([fallbackJson], { type: "application/json" }));
      const a = document.createElement("a");
      a.href = objUrl;
      a.download = file;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(objUrl), 1000);
      savedCount = messages.length;

      if (hasBridge) {
        setStatus(`The extension didn't answer (reload this tab and click Leket's button again for photos and videos); saved ${plural(messages.length, "message")} to Downloads/${file}.${unreadNote(unreadParts(textNotRead))}${lacks}`, { announce: true });
      } else {
        setStatus(`Saved ${plural(messages.length, "message")} to Downloads/${file}.${unreadNote(unreadParts(textNotRead))}${lacks}`, { announce: true });
      }
    } finally {
      saving = false;
      // a confirmed Close has removed the panel: nothing left to sync
      if (!closed) renderCounts();
    }
  }, true);

  // Close with unsaved messages turns red and asks in place; a second press discards them
  let closeArmed = false;
  const closeBtn = btn("Close", () => {
    if (!closeArmed && unsaved() > 0) {
      closeArmed = true;
      syncButtons();
      return;
    }
    closed = true;
    stopRequested = true;
    // nothing may keep a CDN connection open for a panel that is going away
    abortCdnReads();
    cancelWait();
    if (typeof document.removeEventListener === "function") {
      document.removeEventListener("visibilitychange", onVisibilityChange);
    }
    if (typeof window.removeEventListener === "function") {
      window.removeEventListener("focus", onIdleReturn);
      window.removeEventListener("popstate", onIdleReturn);
    }
    if (cancelHandOver) cancelHandOver();
    panel.remove();
  });
  // the ask in words for a screen reader, which needn't announce a focused button's new text
  const closeAsk = document.createElement("div");
  closeAsk.id = "leket-messenger-close-ask";
  closeAsk.setAttribute("role", "status");
  // role=status implies both; they are set explicitly so the region keeps its semantics on
  // the implicit-role variance some engines show (the Discord collector has the same)
  closeAsk.setAttribute("aria-live", "polite");
  closeAsk.setAttribute("aria-atomic", "true");
  closeAsk.style.cssText = srOnly;
  panel.appendChild(closeAsk);
  panel.appendChild(statusLive);

  // The buttons carry the run state: Start is off during a run, Stop off when idle, Save off
  // until something is collected (and during a save). Native disabled carries it to assistive
  // tech; the dimmed look is set inline, as the panel has no stylesheet.
  const CLOSE_IDLE = { background: "#3f4147", color: "#dbdee1", borderColor: "#9499a3", fontWeight: "" };
  // #1e1f22 on #f28b82: 6.9:1; the wording carries the ask as well as the colour
  const CLOSE_ASKING = { background: "#f28b82", color: "#1e1f22", borderColor: "#f28b82", fontWeight: "600" };
  const CLOSE_ASK_SPOKEN = "Close and discard the unsaved messages? Press Close again to discard.";
  function syncButtons() {
    startBtn.disabled = sweeping || saving;
    stopBtn.disabled = !sweeping;
    saveBtn.disabled = saving || seen.size === 0;
    for (const b of [startBtn, stopBtn, saveBtn]) {
      b.style.opacity = b.disabled ? "0.5" : "";
      b.style.cursor = b.disabled ? "not-allowed" : "pointer";
    }
    const n = unsaved();
    if (n === 0) closeArmed = false;
    closeBtn.textContent = closeArmed ? `Close and discard ${n} ${n === 1 ? "message" : "messages"}?` : "Close";
    Object.assign(closeBtn.style, closeArmed ? CLOSE_ASKING : CLOSE_IDLE);
    // spoken once as Close arms, without a count: the button's name carries the live count,
    // and a count here would go stale as it grows, or be announced again on every change
    // (the other collector has the same)
    const ask = closeArmed ? CLOSE_ASK_SPOKEN : "";
    if (closeAsk.textContent !== ask) closeAsk.textContent = ask;
  }

  renderCounts();
  setStatus("Press Start to collect this conversation.", { withGroup: false });
  document.body.appendChild(panel);
})();
