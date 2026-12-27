// Runs src/modules/messenger/read.js and src/modules/messenger/collector.js against a
// synthetic Messenger page in node:vm and prints the resulting state as JSON on stdout.
// Usage: node test/fixtures/messenger_page.cjs <scenario> [tabTitle] [tabTitleAfterStart]
// Synthetic data only: Ada Example, Bo Example, Cy Example.
const fs = require("fs");
const path = require("path");
const vm = require("vm");

// cdn-full-reject: cdn-full, except that the stuck decode fails when released, after its deadline
// cdn-full-restart: cdn-full, then Start again in the same panel once the sweep is done
// cdn-full-hint-states: cdn-full, checking counts-line retry hint during Save, moved, and return (TASK-90)
const scenarioArg = process.argv[2] || "full";
const lateDecodeRejects = scenarioArg === "cdn-full-reject";
const restartAfterSweep = scenarioArg === "cdn-full-restart";
const hintStatesCheck = scenarioArg === "cdn-full-hint-states";
const scenario = lateDecodeRejects || restartAfterSweep || hintStatesCheck ? "cdn-full" : scenarioArg;
const isReadPhotoInterrupt = /^(close|move)-readphoto-(full|full-fail|decode)$/.test(scenario) || scenario === "move-back-mid-read";
const customTitle = process.argv[3];
const lateTitle = process.argv[4];

const THREAD_ID = "789012345";
const pathname = scenario === "off-thread" ? "/t/abc" : `/e2ee/t/${THREAD_ID}`;
const origin = "https://www.messenger.com";
const href = `${origin}${pathname}`;

// Synthetic JPEG (starts with FF D8 FF) and MP4 (....ftypmp42) payloads >= 80 bytes so
// first-64 and last-64 byte signatures cover multi-word ranges.
const makeJpegBytes = (tagByte = 1) => {
  const b = new Uint8Array(96);
  b[0] = 0xff;
  b[1] = 0xd8;
  b[2] = 0xff;
  b[3] = 0xe0;
  for (let i = 4; i < 94; i++) b[i] = (i + tagByte) & 0xff;
  b[94] = 0xff;
  b[95] = 0xd9;
  return b;
};

const makeMp4Bytes = (tagByte = 1) => {
  const b = new Uint8Array(96);
  // 00 00 00 18 'f' 't' 'y' 'p' 'm' 'p' '4' '2'
  const head = [0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32];
  for (let i = 0; i < head.length; i++) b[i] = head[i];
  for (let i = head.length; i < b.length; i++) b[i] = (i * 3 + tagByte) & 0xff;
  return b;
};

const toDataUrl = (mime, bytes) => {
  const b64 = Buffer.from(bytes).toString("base64");
  return `data:${mime};base64,${b64}`;
};

const JPEG_DATA_LATE = toDataUrl("image/jpeg", makeJpegBytes(10));
const JPEG_DATA_FILTERED_OK = toDataUrl("image/jpeg", makeJpegBytes(20));
const JPEG_DATA_COLLIDE_1 = toDataUrl("image/jpeg", makeJpegBytes(30));
const JPEG_DATA_COLLIDE_2 = toDataUrl("image/jpeg", makeJpegBytes(40));
const MP4_BYTES = makeMp4Bytes(50);
const REMINT_MP4_BYTES = makeMp4Bytes(60);

const blobStore = new Map([
  ["blob:https://www.messenger.com/video-ok", { bytes: MP4_BYTES, type: "" }],
  ["blob:https://www.messenger.com/video-throw", { error: "MediaSource blob is not readable" }],
  ["blob:https://www.messenger.com/link-thumb", { bytes: makeJpegBytes(70), type: "image/jpeg" }],
  ["blob:https://www.messenger.com/remint-1", { bytes: REMINT_MP4_BYTES, type: "video/mp4" }],
  ["blob:https://www.messenger.com/remint-2", { bytes: REMINT_MP4_BYTES, type: "video/mp4" }],
  ["blob:https://www.messenger.com/remint-3", { bytes: REMINT_MP4_BYTES, type: "video/mp4" }],
  ["blob:https://www.messenger.com/photo-remount-1", { bytes: makeJpegBytes(80), type: "image/jpeg" }],
  ["blob:https://www.messenger.com/photo-remount-2", { bytes: makeJpegBytes(85), type: "image/jpeg" }],
]);

const cdnStore = new Map([
  ["https://scontent-abc1-1.xx.fbcdn.net/v/t1/photo_1.jpg", { bytes: makeJpegBytes(110), type: "image/jpeg" }],
  ["https://video-abc1-1.xx.fbcdn.net/v/t2/clip_1.mp4", { bytes: makeMp4Bytes(111), type: "video/mp4" }],
  ["https://scontent.xx.fbcdn.net/v/t1/photo_gone.jpg", { status: 403 }],
  // busy answers, not refusals: read again on a later visit
  ["https://scontent.xx.fbcdn.net/v/t1/photo_busy.jpg", { status: 429 }],
  ["https://scontent.xx.fbcdn.net/v/t1/photo_slow_gate.jpg", { status: 408 }],
  ["https://scontent.xx.fbcdn.net/v/t1/error_page.jpg", { bytes: Buffer.from("<html>error</html>"), type: "text/html" }],
  ["https://scontent.xx.fbcdn.net/v/t1/moved.jpg", { bytes: makeJpegBytes(112), type: "image/jpeg", url: "https://images.example.org/moved.jpg" }],
  ["https://scontent.xx.fbcdn.net/v/t1/partial.jpg", { status: 206 }],
  ["https://scontent.xx.fbcdn.net/v/t1/stalled.jpg", { stall: true }],
  // cdn-abort-keeps-source: a fetch that ignores its signal and never settles — the shape
  // only a deadline abort may blacklist; see the fakeFetch hardStall branch. The bytes
  // answer once the external abort has been observed (a later save reads it again)
  ["https://scontent.xx.fbcdn.net/v/t1/aborted_stall.jpg", { hardStall: true, bytes: makeJpegBytes(160), type: "image/jpeg" }],
  ["https://scontent.xx.fbcdn.net/v/t1/labelled_html.jpg", { bytes: makeJpegBytes(113), type: "text/html" }],
  ["https://scontent.xx.fbcdn.net/v/t1/octet.jpg", { bytes: makeJpegBytes(114), type: "application/octet-stream" }],
  ["https://scontent.xx.fbcdn.net/v/t1/fake_jpeg.jpg", { bytes: Buffer.from("\n<!doctype html><p>error</p>"), type: "image/jpeg" }],
  ["https://scontent.xx.fbcdn.net/v/t1/bom_json.jpg", { bytes: Buffer.from("\ufeff [{\"error\":1}]"), type: "image/jpeg" }],
  // cdn-full (TASK-62): a row preview and its full-size copy share a path and differ in the
  // query, so these are looked up by the whole address first
  ["https://scontent.xx.fbcdn.net/v/t1/big.jpg?stp=dst-jpg_s480x480&oh=prev", { bytes: makeJpegBytes(120), type: "image/jpeg" }],
  ["https://scontent.xx.fbcdn.net/v/t1/big.jpg?oh=full", { bytes: makeJpegBytes(121), type: "image/jpeg" }],
  ["https://scontent.xx.fbcdn.net/v/t1/slow.jpg?stp=dst-jpg_s480x480&oh=prev", { bytes: makeJpegBytes(122), type: "image/jpeg" }],
  ["https://scontent.xx.fbcdn.net/v/t1/slow.jpg?oh=full", { stall: true }],
  ["https://scontent.xx.fbcdn.net/v/t1/bare.jpg", { bytes: makeJpegBytes(123), type: "image/jpeg" }],
  ["https://scontent.xx.fbcdn.net/v/t1/mine.jpg", { bytes: makeJpegBytes(124), type: "image/jpeg" }],
  ["https://scontent.xx.fbcdn.net/v/t1/small.jpg?stp=dst-jpg_s480x480&oh=prev", { bytes: makeJpegBytes(126), type: "image/jpeg" }],
  ["https://scontent.xx.fbcdn.net/v/t1/small.jpg?oh=full", { bytes: makeJpegBytes(127), type: "image/jpeg" }],
  ["https://scontent.xx.fbcdn.net/v/t1/odd.jpg?stp=dst-jpg_s480x480&oh=prev", { bytes: makeJpegBytes(128), type: "image/jpeg" }],
  ["https://scontent.xx.fbcdn.net/v/t1/odd.jpg?oh=full", { bytes: makeJpegBytes(129), type: "image/jpeg" }],
  ["https://scontent.xx.fbcdn.net/v/t1/same.jpg?stp=dst-jpg_s480x480&oh=prev", { bytes: makeJpegBytes(130), type: "image/jpeg" }],
  ["https://scontent.xx.fbcdn.net/v/t1/late.jpg?stp=dst-jpg_s480x480&oh=prev", { bytes: makeJpegBytes(131), type: "image/jpeg" }],
  ["https://scontent.xx.fbcdn.net/v/t1/nested.jpg?stp=dst-jpg_s480x480&oh=prev", { bytes: makeJpegBytes(132), type: "image/jpeg" }],
  ["https://scontent.xx.fbcdn.net/v/t1/nested.jpg?oh=full", { bytes: makeJpegBytes(133), type: "image/jpeg" }],
  ["https://scontent.xx.fbcdn.net/v/t1/fresh.jpg?stp=dst-jpg_s480x480&oh=prev", { bytes: makeJpegBytes(134), type: "image/jpeg" }],
  ["https://scontent.xx.fbcdn.net/v/t1/fresh.jpg?oh=full", { bytes: makeJpegBytes(135), type: "image/jpeg" }],
  ["https://scontent.xx.fbcdn.net/v/t1/skew.jpg?stp=dst-jpg_s480x480&oh=prev", { bytes: makeJpegBytes(136), type: "image/jpeg" }],
  // the full copy's address carries an oe= made when it is read, so it is found by its path
  ["https://scontent.xx.fbcdn.net/v/t1/skew.jpg", { bytes: makeJpegBytes(137), type: "image/jpeg" }],
  ["https://scontent.xx.fbcdn.net/v/t1/stale.jpg?stp=dst-jpg_s480x480&oh=prev", { bytes: makeJpegBytes(138), type: "image/jpeg" }],
  ["https://scontent.xx.fbcdn.net/v/t1/hang.jpg?stp=dst-jpg_s480x480&oh=prev", { bytes: makeJpegBytes(139), type: "image/jpeg" }],
  ["https://scontent.xx.fbcdn.net/v/t1/hang.jpg?oh=full", { bytes: makeJpegBytes(140), type: "image/jpeg" }],
  ["https://scontent.xx.fbcdn.net/v/t1/after.jpg?stp=dst-jpg_s480x480&oh=prev", { bytes: makeJpegBytes(141), type: "image/jpeg" }],
  ["https://scontent.xx.fbcdn.net/v/t1/after.jpg?oh=full", { bytes: makeJpegBytes(142), type: "image/jpeg" }],
  ["https://scontent.xx.fbcdn.net/v/t1/gone.jpg?stp=dst-jpg_s480x480&oh=prev", { bytes: makeJpegBytes(143), type: "image/jpeg" }],
  // the full copy's address carries an oe= made when it is read, so it is found by its path
  ["https://scontent.xx.fbcdn.net/v/t1/gone.jpg", { status: 403 }],
  ["https://scontent.xx.fbcdn.net/v/t1/again.jpg?stp=dst-jpg_s480x480&oh=prev", { bytes: makeJpegBytes(144), type: "image/jpeg" }],
  ["https://scontent.xx.fbcdn.net/v/t1/again.jpg?oh=full", { bytes: makeJpegBytes(145), type: "image/jpeg" }],
  ["https://scontent.xx.fbcdn.net/v/t1/drift.jpg?stp=dst-jpg_s480x480&oh=prev", { bytes: makeJpegBytes(146), type: "image/jpeg" }],
  // found by its path, as gone's; refused only after a minute's wait
  ["https://scontent.xx.fbcdn.net/v/t1/drift.jpg", { status: 403, delayMs: 60000 }],
  ["https://scontent.xx.fbcdn.net/v/t1/busy.jpg?stp=dst-jpg_s480x480&oh=prev", { bytes: makeJpegBytes(147), type: "image/jpeg" }],
  ["https://scontent.xx.fbcdn.net/v/t1/busy.jpg", { status: 429 }],
  ["https://scontent.xx.fbcdn.net/v/t1/plain_error.jpg", { bytes: Buffer.from("URL signature expired"), type: "image/jpeg" }],
  ["https://scontent.xx.fbcdn.net/v/t1/blank_text.jpg", { bytes: Buffer.from("   \n\t  "), type: "image/jpeg" }],
  ["https://scontent.xx.fbcdn.net/v/t1/bom_blank.jpg", { bytes: Buffer.from("\ufeff \r\n "), type: "image/jpeg" }],
  ["https://scontent.xx.fbcdn.net/v/t1/avif.jpg", { bytes: Buffer.from([0, 0, 0, 0x1c, 0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66, 1, 2, 3, 4]), type: "image/avif" }],
  // TASK-89: remounted CDN photos on incomplete rows whose full-size outcome flips between visits
  ["https://scontent.xx.fbcdn.net/v/t1/remount_pf.jpg?stp=dst-jpg_s480x480&oh=v1", { bytes: makeJpegBytes(148), type: "image/jpeg" }],
  ["https://scontent.xx.fbcdn.net/v/t1/remount_pf.jpg?oh=full1", { status: 429 }],
  ["https://scontent.xx.fbcdn.net/v/t1/remount_pf.jpg?oh=full2", { bytes: makeJpegBytes(149), type: "image/jpeg" }],
  ["https://scontent.xx.fbcdn.net/v/t1/remount_fp.jpg?stp=dst-jpg_s480x480&oh=v1", { bytes: makeJpegBytes(150), type: "image/jpeg" }],
  ["https://scontent.xx.fbcdn.net/v/t1/remount_fp.jpg?oh=full1", { bytes: makeJpegBytes(151), type: "image/jpeg" }],
  ["https://scontent.xx.fbcdn.net/v/t1/remount_fp.jpg?oh=full2", { status: 429 }],
  // TASK-90: Close or thread move interrupting readPhoto mid-fetch or mid-decode
  ["https://scontent.xx.fbcdn.net/v/t1/interrupt.jpg?stp=dst-jpg_s480x480&oh=prev", { bytes: makeJpegBytes(152), type: "image/jpeg" }],
  ["https://scontent.xx.fbcdn.net/v/t1/interrupt.jpg?oh=full", { bytes: makeJpegBytes(153), type: "image/jpeg" }],
  // carried-low pins: a captured CDN video remounting with a rotated query (same host+path)
  // must dedupe to one save, and a busy answer on the first mount's slot makes room for a
  // slot-shift capture on the later one
  ["https://video-abc1-1.xx.fbcdn.net/v/t2/clip_9.mp4", { bytes: makeMp4Bytes(160), type: "video/mp4" }],
  ["https://scontent.xx.fbcdn.net/v/t1/shift.jpg?oh=v1", { status: 500 }],
  ["https://scontent.xx.fbcdn.net/v/t1/shift.jpg?oh=v2", { bytes: makeJpegBytes(161), type: "image/jpeg" }],
]);

const msPair = (ms) => [Math.floor(ms / 2 ** 32), ms | 0];
const baseMs = Date.UTC(2026, 10, 15, 10, 0, 0);

// Builds a React fiber chain where depth 24 has the matching message, depth 40 has outgoing,
// depth 56 has value.contact.name, and depths 10 and 30 hold decoy messages with other ids.
function buildFiberChain(message, outgoing, contactName, renderedText = undefined) {
  const nodes = [];
  for (let d = 0; d <= 64; d++) {
    let memoizedProps = {};
    if (d === 10) {
      memoizedProps = {
        message: {
          messageId: "decoy-below-id",
          timestampMs: msPair(baseMs - 999000),
          senderId: [0, 999],
          text: "decoy below text",
          displayedContentTypes: [0, 1],
        },
        outgoing: !outgoing,
        value: { contact: { name: "Decoy Below" } },
      };
    } else if (d === 24) {
      memoizedProps = { message };
    } else if (d === 30) {
      memoizedProps = {
        message: {
          messageId: "decoy-above-id",
          timestampMs: msPair(baseMs - 888000),
          senderId: [0, 998],
          text: "decoy above text",
          displayedContentTypes: [0, 1],
        },
      };
    } else if (d === 40) {
      if (typeof outgoing === "boolean") memoizedProps = { outgoing };
    } else if (d === 56) {
      if (contactName) memoizedProps = { value: { contact: { name: contactName } } };
    }
    nodes.push({ memoizedProps, return: null });
  }
  for (let d = 0; d < nodes.length - 1; d++) {
    nodes[d].return = nodes[d + 1];
  }
  if (renderedText !== undefined) {
    // { late: text } = loading on this mount's first walk; rendered only on the very next
    // harvest (fiberReads is the row's harvest clock), as when a text decrypts just before
    // the row scrolls away, so a harvest skipped there never sees it
    const late = renderedText !== null && typeof renderedText === "object" && "late" in renderedText;
    const subtree = buildTextSubtree(message, late ? null : renderedText);
    const lateSubtree = late ? buildTextSubtree(message, renderedText.late) : null;
    let firstWalkAt = null;
    // Counts reads of the row fiber's child. Only readRenderedText reads it today, so each
    // read is one descendant walk; another reader of `.child` would shift test 36's counts.
    Object.defineProperty(nodes[0], "child", {
      get() {
        const id = message.messageId;
        textWalks[id] = (textWalks[id] || 0) + 1;
        if (!late) return subtree;
        if (firstWalkAt === null) firstWalkAt = fiberReads[id] || 0;
        return (fiberReads[id] || 0) === firstWalkAt + 1 ? lateSubtree : subtree;
      },
    });
  }
  return nodes[0];
}

// Synthetic stand-in for an e2ee store's ciphertext: base64 between two copies of one
// `<digits>##<digits>` tag, with or without `=` padding (both forms were seen live).
const cipherOf = (i, pad) => {
  const tag = `${1000 + i}##${2000 + i}`;
  const body = Buffer.from(`synthetic-${i}`).toString("base64").replace(/=+$/, "");
  return `${tag}AQ${body}${pad ? "=" : ""}${tag}`;
};

// The row's descendants, as seen live: a reply-quote component carrying this message with
// its ciphertext first, a foreign message's text component, then this row's text
// component (message + ranges + plain text) a few levels down. renderedText null = the
// text component is still loading: an empty-text text component beside a same-id
// component without ranges, neither of which is the message's text. renderedText false =
// no text component at all (an event row).
function buildTextSubtree(message, renderedText) {
  const quote = { memoizedProps: { message, text: message.text, outgoing: false } };
  const foreign = {
    memoizedProps: { message: { messageId: "decoy-foreign-id" }, text: "decoy foreign text", ranges: [] },
  };
  const wrapper = { memoizedProps: { className: "bubble" } };
  if (renderedText !== null && typeof renderedText === "object" && ("emoji" in renderedText || "admin" in renderedText)) {
    // the live shapes of an emoji-only text and an admin notice: a same-id host whose text
    // components below carry no message; beside it, a same-id header whose ranges-bearing
    // descendant is not the message's text. Inside the host, a quoted preview of another
    // message (skipped). { second } adds another body under the host (ambiguous, no
    // reading); { direct } puts a direct text component after the host, which wins.
    const words = renderedText.emoji ?? renderedText.admin;
    const hostProps = "emoji" in renderedText
      ? { hasEmphasisRing: false, isSecureMessage: true, message }
      : { cta: {}, message };
    const base = { memoizedProps: { ranges: [], text: words, transforms: [] } };
    if (renderedText.second) base.sibling = { memoizedProps: { ranges: [], text: renderedText.second } };
    const quoted = {
      memoizedProps: { message: { messageId: "decoy-quoted-id" } },
      child: { memoizedProps: { ranges: [], text: "decoy quoted text" } },
    };
    // { deep } puts the body below 210 plain fibers (past the host walk's 200), so the host
    // is cut short: no reading
    const padChain = (n, tail) => {
      let head = tail;
      for (let i = 0; i < n; i++) head = { memoizedProps: { className: "pad" }, child: head };
      return head;
    };
    const classNode = { memoizedProps: { className: "x" }, child: quoted };
    const outer = {
      memoizedProps: { text: words, transforms: [], withLineBreaks: true },
      child: renderedText.deep ? padChain(210, classNode) : classNode,
    };
    quoted.sibling = base;
    const inner = { memoizedProps: hostProps, child: outer };
    // { nested } draws the host as two fibers with the same props (a memo wrapper and its
    // inner fiber): still one body, read
    const host = renderedText.nested ? { memoizedProps: { ...hostProps }, child: inner } : inner;
    const header = {
      memoizedProps: { message, isFirstMessageInGroup: true, outgoing: false },
      child: { memoizedProps: { ranges: [], text: "decoy header text" } },
    };
    header.sibling = host;
    if (renderedText.otherHost) {
      // a second same-id host after this one: "ambiguous" holds two bodies, "pending" an
      // empty one; either way the first host's body is no reading for the row
      const kids = renderedText.otherHost === "ambiguous"
        ? [{ ranges: [], text: "decoy other body a" }, { ranges: [], text: "decoy other body b" }]
        : [{ ranges: [], text: "" }];
      const first = { memoizedProps: kids[0] };
      if (kids[1]) first.sibling = { memoizedProps: kids[1] };
      host.sibling = { memoizedProps: { ...hostProps }, child: first };
    }
    if (renderedText.direct) {
      host.sibling = { memoizedProps: { message, outgoing: false, ranges: [], renderers: {}, text: renderedText.direct } };
    }
    if (renderedText.directPastLimit) {
      // a direct text component beyond the row walk's 5000 fibers: the walk is cut short
      // before it, so the host's body (which it would beat) is no reading
      host.sibling = padChain(5000, {
        memoizedProps: { message, outgoing: false, ranges: [], renderers: {}, text: renderedText.directPastLimit },
      });
    }
    wrapper.child = header;
  } else if (renderedText === false) {
    // nothing under the bubble
  } else if (renderedText === null) {
    const loading = { memoizedProps: { message, ranges: [], renderers: {}, text: "" } };
    loading.sibling = { memoizedProps: { message, text: "decoy no-ranges text" } };
    wrapper.child = loading;
  } else {
    const textNode = { memoizedProps: { message, outgoing: false, ranges: [], renderers: {}, text: renderedText } };
    const inner = { memoizedProps: { message, text: renderedText }, child: null };
    textNode.child = inner;
    wrapper.child = { memoizedProps: {}, child: textNode };
  }
  quote.sibling = foreign;
  foreign.sibling = wrapper;
  return quote;
}

const nonPanelClicks = [];
// how many times the collector's counts line element had its text set (renderCounts calls
// it once per call; the element is flagged at its creation below, so the panel-build sets
// before that are not counted)
let countsLineSets = 0;
// message id -> how many times a harvest read the row's React fiber
const fiberReads = {};
// message id -> how many descendant walks read the row's text subtree
const textWalks = {};
const statusAnnouncements = [];
const makeEl = (tag, props = {}) => {
  const node = {
    tag: String(tag).toLowerCase(),
    tagName: String(tag).toUpperCase(),
    style: {},
    dataset: {},
    attrs: {},
    children: [],
    parentElement: null,
    _text: "",
    get textContent() { return this._text; },
    set textContent(v) {
      this._text = String(v);
      if (this.id === "leket-messenger-status-live" && this._text !== "") statusAnnouncements.push(this._text);
      if (this._countsLine) countsLineSets++;
    },
    appendChild(child) {
      child.parentElement = this;
      this.children.push(child);
      return child;
    },
    remove() {
      if (this.parentElement) {
        const idx = this.parentElement.children.indexOf(this);
        if (idx >= 0) this.parentElement.children.splice(idx, 1);
        this.parentElement = null;
      }
    },
    getAttribute(attr) {
      if (attr === "data-message-id") return this.dataset.messageId || null;
      if (attr === "data-scope") return this.dataset.scope || null;
      if (attr === "href") return this.href || null;
      if (attr === "role") return this.role || null;
      return Object.prototype.hasOwnProperty.call(this.attrs, attr) ? this.attrs[attr] : null;
    },
    setAttribute(attr, value) {
      const s = String(value);
      this.attrs[attr] = s;
      if (attr === "role") this.role = s;
    },
    // element listeners are never fired in the fake
    addEventListener() {},
    querySelectorAll(sel) {
      const out = [];
      const walk = (n) => {
        for (const c of n.children || []) {
          if (matchesSelector(c, sel)) out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    },
    querySelector(sel) {
      return this.querySelectorAll(sel)[0] || null;
    },
    click() {
      if (!this._isPanelButton && this.tag !== "a") nonPanelClicks.push(this.id || this.tag);
      // a disabled button ignores clicks, as a browser's does
      if (this.disabled) return;
      if (typeof this.onclick === "function") return this.onclick();
    },
  };
  for (const [k, v] of Object.entries(props)) {
    if (k === "textContent") node._text = String(v);
    else node[k] = v;
  }
  return node;
};

function matchesSelector(el, sel) {
  if (sel === "*") return true;
  if (sel === '[role="main"]') return el.role === "main";
  if (sel === 'div[data-message-id][data-scope="messages_table"]') {
    return el.tag === "div" && Boolean(el.dataset && el.dataset.messageId) && el.dataset.scope === "messages_table";
  }
  if (sel === "div[data-message-id]") {
    return el.tag === "div" && Boolean(el.dataset && el.dataset.messageId);
  }
  if (sel === "img") return el.tag === "img";
  if (sel === "video") return el.tag === "video";
  if (sel === 'a[href^="http"], a' || sel === 'a[href^="http"]' || sel === "a") {
    return el.tag === "a" && (sel === "a" || sel.includes(", a") || String(el.href || "").startsWith("http"));
  }
  return false;
}

const isE2ee = ["e2ee-cipher", "e2ee-cipher-weakref-cleared", "e2ee-cipher-noack", "e2ee-cipher-admin-timed", "e2ee-cipher-admin-hostless", "e2ee-cipher-admin-noid", "e2ee-cipher-group"].includes(scenario);
const TOTAL_ROWS = scenario === "short" || scenario === "short-no-header" ? 5 : scenario === "one" ? 1 : scenario === "pin" ? 0 : 60;
const rowSpecs = [];

for (let i = 0; i < TOTAL_ROWS; i++) {
  const isAda = i % 2 === 0;
  let senderIdNum = isAda ? 101 : 102;
  let senderName = isAda ? "Ada Example" : "Bo Example";
  let outgoing = isAda;
  if ((scenario === "group" || scenario === "e2ee-cipher-group") && i % 3 === 2) {
    senderIdNum = 103;
    senderName = "Cy Example";
    outgoing = false;
  }
  // e2ee-cipher: row 18 is an admin notice, shaped as seen live (11-29): a sender id of its
  // own, no time and no sender name. Each -admin-* variant keeps one of its two marks:
  // -admin-timed has a time (its { cta, message } layout is the only mark), -admin-hostless
  // draws its text through a direct text component (no time and no name are the only marks),
  // -admin-noid keeps the layout but its id field never loads (sender_id null; L004c).
  const isAdminRow = isE2ee && i === 18;
  if (isAdminRow) {
    senderIdNum = scenario === "e2ee-cipher-admin-noid" ? null : 1;
    senderName = null;
    outgoing = false;
  }

  let id = `msg-${String(i + 1).padStart(3, "0")}`;
  if (i === 42) id = "MsgCollide";
  if (i === 43) id = "msgcollide";

  const ts = isAdminRow && scenario !== "e2ee-cipher-admin-timed" ? null : i === 43 ? baseMs + 42 * 60000 : baseMs + i * 60000;
  let bits = 1; // text
  let text = `synthetic message ${i + 1}`;
  let isUnsent = false;
  let editCount = i === 5 ? 1 : 0;
  let replyText = i === 10 ? "earlier synthetic line" : undefined;

  if (i === 25) {
    // Photo late: completes only on its second mount
    bits = 3; // text | media
    text = "late photo row";
  } else if (i === 28 && (scenario === "video" || scenario === "remount-no-double" || scenario === "large" || scenario === "move-fetch" || scenario === "move-fetch-throw" || scenario === "hidden-during-harvest")) {
    bits = 3;
    text = "video row";
  } else if (i === 29 && scenario === "broken-img") {
    bits = 3;
    text = "broken image row";
  } else if (i === 30) {
    bits = 1 | 2 | 1024; // text | media | link
    text = "check out https://example.com/shared";
  } else if (i === 32 && scenario === "remint") {
    bits = 3;
    text = "reminted video row";
  } else if (i === 34 && (scenario === "remount-no-double" || scenario === "move-fetch-photo" || scenario === "move-fetch-photo-throw")) {
    bits = 3;
    text = "remounted photo row";
  } else if (i === 35) {
    isUnsent = true;
    text = "";
    bits = 0;
  } else if (i === 40) {
    bits = 3;
    text = "media row with small icons and one real photo";
  } else if ((i >= 44 && i <= 48 && (scenario === "settled" || scenario === "cdn" || scenario === "cdn-full")) || (((i >= 49 && i <= 59) || i === 36 || i === 37) && scenario === "cdn-full") || (i === 48 && (scenario === "cdn-stall" || scenario === "cdn-mime" || scenario === "cdn-close-abort" || scenario === "cdn-abort-keeps-source")) || ((i === 44 || i === 45) && scenario === "cdn-remount-outcome") || (i === 44 && isReadPhotoInterrupt) || (i === 44 && scenario === "cdn-slot-shift") || (i === 45 && scenario === "cdn-video-remount")) {
    bits = 3;
    text = `https media row ${i}`;
  } else if (i === 42 || i === 43) {
    bits = 3;
    text = `collision photo ${i}`;
  }

  rowSpecs.push({
    index: i,
    id,
    ts,
    senderIdNum,
    senderName,
    outgoing,
    bits,
    text,
    isUnsent,
    editCount,
    replyText,
    mountCount: 0,
    currentlyMounted: false,
    visits: 0,
  });
}

function buildRowDom(spec) {
  spec.visits++;
  const isLateFieldRow = spec.index === 20;
  // On Mount 1, row 20 is missing contact.name, outgoing, and replyMessageText; on Mount 2 they are present.
  // Also in remint scenario (row 32) and remount-no-double scenario (rows 28 and 34), contact.name is missing on Mount 1 so the row is re-harvested on Mount 2.
  const omitMetaOnFirstMount = (
    isLateFieldRow
    || (scenario === "remint" && spec.index === 32)
    || (scenario === "remount-no-double" && (spec.index === 28 || spec.index === 34))
    || (scenario === "cdn-remount-outcome" && (spec.index === 44 || spec.index === 45))
    || (scenario === "raw-fields-orders" && (spec.index === 20 || spec.index === 21))
  ) && spec.mountCount === 1;
  // Row 15 never carries contact.name on its own fiber chain, testing resolution from `senders` map at Save time.
  const neverHasOwnContact = spec.index === 15;

  const message = {
    messageId: spec.id,
    timestampMs: spec.ts === null ? undefined : msPair(spec.ts),
    senderId: spec.senderIdNum === null ? undefined : [0, spec.senderIdNum],
    text: spec.text || undefined,
    isUnsent: spec.isUnsent,
    editCount: spec.editCount,
    replyMessageText: isLateFieldRow ? (spec.mountCount >= 2 ? "reply filled on second mount" : undefined) : spec.replyText,
    displayedContentTypes: [0, spec.bits],
  };
  // raw-fields-orders: row 20 reads partial (no time) -> whole; row 21 reads whole -> partial (unknown bit 4);
  // row 18 is a store-marked timeless admin notice (senderId 0, timestampMs [0, 0], plain text)
  if (scenario === "raw-fields-orders") {
    if (spec.index === 20 && spec.mountCount === 1) {
      message.timestampMs = undefined;
      message.partialKey = "SECRET-A";
    } else if (spec.index === 21 && spec.mountCount >= 2) {
      message.displayedContentTypes = [0, 4];
      message.lateKey = "SECRET-B";
    } else if (spec.index === 18) {
      message.senderId = [0, 0];
      message.timestampMs = [0, 0];
      message.isAdminMessage = true;
      message.adminMsgCtaId = "cta-1";
    }
  }

  // e2ee-cipher: every text is stored encrypted and only the text component holds it.
  // Row 22's text component loads only from its second mount; row 7 has none at all (an
  // event row). Row 8's text component is loading on its first walk and rendered from
  // its second, on one mount. Row 10's quote has an encrypted replyMessageText beside a
  // plain replySnippet; rows 12 and 14 have only encrypted quotes, row 12's source
  // (msg-011) is collected and row 14's never is. Row 5's ciphertext has no `=` padding.
  // Row 24's text component never stops loading, and its second mount lacks the stored
  // text too. Row 16 is an emoji-only text and row 18 an admin notice, both drawn through
  // a text component that carries no message; row 26's emoji host holds two bodies, and
  // row 28's emoji host comes before a direct text component; rows 36 and 38 each have a
  // readable host beside a second host that is ambiguous (36) or still loading (38). Row
  // 50's host is two same-props fibers; row 52's body is past the host walk's limit; row
  // 54's direct text component is past the row walk's limit.
  let renderedText;
  if (isE2ee && spec.text) {
    message.text = spec.index === 24 && spec.mountCount >= 2 ? undefined : cipherOf(spec.index, spec.index !== 5);
    renderedText = spec.index === 7 ? false
      : spec.index === 8 ? { late: spec.text }
      : spec.index === 16 ? { emoji: "❤️" }
      : spec.index === 18 ? (scenario === "e2ee-cipher-admin-hostless" ? spec.text : { admin: "synthetic admin notice" })
      : spec.index === 26 ? { emoji: "decoy first body", second: "decoy second body" }
      : spec.index === 28 ? { emoji: "decoy host body", direct: spec.text }
      : spec.index === 36 ? { emoji: "decoy beside ambiguous", otherHost: "ambiguous" }
      : spec.index === 38 ? { emoji: "decoy beside pending", otherHost: "pending" }
      : spec.index === 50 ? { emoji: "synthetic nested emoji", nested: true }
      : spec.index === 52 ? { emoji: "decoy deep body", deep: true }
      : spec.index === 54 ? { emoji: "decoy host before cut", directPastLimit: spec.text }
      : spec.index === 24 || (spec.index === 22 && spec.mountCount < 2) ? null : spec.text;
    if (spec.index === 10) {
      message.replyMessageText = cipherOf(110, true);
      message.replySnippet = spec.replyText;
    } else if (spec.index === 12 || spec.index === 14) {
      message.replyMessageText = cipherOf(100 + spec.index, true);
      message.replySnippet = cipherOf(200 + spec.index, false);
      message.replySourceId = spec.index === 12 ? "msg-011" : "msg-never-collected";
    }
  }

  const outgoing = omitMetaOnFirstMount ? null : (scenario === "raw-fields-orders" && spec.index === 18 ? false : spec.outgoing);
  const contactName = (omitMetaOnFirstMount || neverHasOwnContact || (scenario === "raw-fields-orders" && spec.index === 18)) ? null : spec.senderName;

  const row = makeEl("div", {
    dataset: { messageId: spec.id, scope: "messages_table" },
  });
  if (scenario === "throw-row" && spec.index === 17) {
    Object.defineProperty(row, "__reactFiber$throw", {
      enumerable: true,
      get() {
        throw new Error("corrupt fiber");
      },
    });
  } else {
    // a getter, so each read of the row's fiber (one per harvest read of the row) is counted
    const chain = buildFiberChain(message, outgoing, contactName, renderedText);
    Object.defineProperty(row, `__reactFiber$r${spec.index}`, {
      enumerable: true,
      get() {
        fiberReads[spec.id] = (fiberReads[spec.id] || 0) + 1;
        return chain;
      },
    });
  }

  if (spec.index === 25) {
    // Late photo: incomplete on Mount 1 (with 200x200 bounding rect), complete on Mount 2+
    const complete = spec.mountCount >= 2;
    row.appendChild(makeEl("img", {
      src: JPEG_DATA_LATE,
      complete,
      naturalWidth: complete ? 240 : 0,
      naturalHeight: complete ? 180 : 0,
      getBoundingClientRect: () => ({ width: 240, height: 180 }),
    }));
  } else if (spec.index === 28 && scenario === "video") {
    // First video uses currentSrc (with empty src) to exercise video.currentSrc
    row.appendChild(makeEl("video", {
      src: "",
      currentSrc: "blob:https://www.messenger.com/video-ok",
      videoWidth: 640,
      videoHeight: 360,
      duration: 13.5,
    }));
    row.appendChild(makeEl("video", {
      src: "blob:https://www.messenger.com/video-throw",
      videoWidth: 640,
      videoHeight: 360,
      duration: 8.0,
    }));
  } else if (spec.index === 28 && scenario === "remount-no-double") {
    // Mount 1: valid video source; Mount 2+: no video source on remount
    const hasSrc = spec.mountCount === 1;
    row.appendChild(makeEl("video", {
      src: "",
      currentSrc: hasSrc ? "blob:https://www.messenger.com/video-ok" : "",
      videoWidth: 640,
      videoHeight: 360,
      duration: 13.5,
    }));
  } else if (spec.index === 29 && scenario === "broken-img") {
    // Broken img: complete === true, naturalWidth === 0 -> treated as never loaded and reported
    row.appendChild(makeEl("img", {
      src: "blob:https://www.messenger.com/broken-img",
      complete: true,
      naturalWidth: 0,
      naturalHeight: 0,
      getBoundingClientRect: () => ({ width: 200, height: 150 }),
    }));
  } else if (spec.index === 30) {
    // Link row (bits 1|2|1024) with thumbnail img (>=150) inside <a href="https://...">
    const linkA = makeEl("a", { href: "https://example.com/shared-card" });
    linkA.appendChild(makeEl("img", {
      src: "blob:https://www.messenger.com/link-thumb",
      complete: true,
      naturalWidth: 300,
      naturalHeight: 200,
      getBoundingClientRect: () => ({ width: 300, height: 200 }),
    }));
    row.appendChild(linkA);
    row.appendChild(makeEl("a", { href: "https://example.com/second-link" }));
  } else if (spec.index === 32 && scenario === "remint") {
    const urlIdx = Math.min(spec.mountCount, 3);
    row.appendChild(makeEl("video", {
      src: `blob:https://www.messenger.com/remint-${urlIdx}`,
      videoWidth: 320,
      videoHeight: 240,
      duration: 5.0,
    }));
  } else if (spec.index === 34 && (scenario === "remount-no-double" || scenario === "move-fetch-photo" || scenario === "move-fetch-photo-throw")) {
    // Mount 1: complete blob: photo; Mount 2+: new blob: URL and incomplete
    const firstMount = spec.mountCount === 1;
    row.appendChild(makeEl("img", {
      src: firstMount
        ? "blob:https://www.messenger.com/photo-remount-1"
        : "blob:https://www.messenger.com/photo-remount-2",
      complete: firstMount,
      naturalWidth: firstMount ? 200 : 0,
      naturalHeight: firstMount ? 200 : 0,
      getBoundingClientRect: () => ({ width: 200, height: 200 }),
    }));
  } else if (spec.index === 40) {
    // Filtered imgs: 16x16 receipt, 100x100 https avatar, 24x24 emoji (complete and incomplete), plus one valid 180x180 photo
    row.appendChild(makeEl("img", {
      src: "blob:https://www.messenger.com/receipt",
      complete: true,
      naturalWidth: 16,
      naturalHeight: 16,
      getBoundingClientRect: () => ({ width: 16, height: 16 }),
    }));
    row.appendChild(makeEl("img", {
      src: "https://scontent.xx.fbcdn.net/v/avatar_100x100.jpg",
      complete: true,
      naturalWidth: 100,
      naturalHeight: 100,
      getBoundingClientRect: () => ({ width: 100, height: 100 }),
    }));
    row.appendChild(makeEl("img", {
      src: "https://static.xx.fbcdn.net/images/emoji.png",
      alt: "❤️",
      complete: true,
      naturalWidth: 24,
      naturalHeight: 24,
      getBoundingClientRect: () => ({ width: 24, height: 24 }),
    }));
    row.appendChild(makeEl("img", {
      src: "",
      alt: "👍",
      complete: false,
      naturalWidth: 0,
      naturalHeight: 0,
      getBoundingClientRect: () => ({ width: 24, height: 24 }),
    }));
    row.appendChild(makeEl("img", {
      src: JPEG_DATA_FILTERED_OK,
      complete: true,
      naturalWidth: 180,
      naturalHeight: 180,
      getBoundingClientRect: () => ({ width: 180, height: 180 }),
    }));
  } else if (spec.index === 44 && scenario === "settled") {
    // a 100x100 https avatar (filtered) and a large https preview on a host that is not
    // Facebook's CDN: nothing here is ever capturable
    row.appendChild(makeEl("img", {
      src: "https://scontent.xx.fbcdn.net/v/avatar_100x100.jpg",
      complete: true,
      naturalWidth: 100,
      naturalHeight: 100,
      getBoundingClientRect: () => ({ width: 100, height: 100 }),
    }));
    row.appendChild(makeEl("img", {
      src: "https://media.example.org/v/preview_1032.jpg",
      complete: true,
      naturalWidth: 1032,
      naturalHeight: 540,
      getBoundingClientRect: () => ({ width: 1032, height: 540 }),
    }));
  } else if (spec.index === 45 && scenario === "settled") {
    row.appendChild(makeEl("video", {
      src: "https://media.example.org/v/clip.mp4",
      videoWidth: 640,
      videoHeight: 360,
      duration: 4.0,
    }));
  } else if (spec.index === 46 && scenario === "settled") {
    // an https preview plus a tiny still-loading emoji: the emoji is filtered, so the row settles
    row.appendChild(makeEl("img", {
      src: "https://media.example.org/v/preview_800.jpg",
      complete: true,
      naturalWidth: 800,
      naturalHeight: 600,
      getBoundingClientRect: () => ({ width: 800, height: 600 }),
    }));
    row.appendChild(makeEl("img", {
      src: "",
      alt: "👍",
      complete: false,
      naturalWidth: 0,
      naturalHeight: 0,
      getBoundingClientRect: () => ({ width: 24, height: 24 }),
    }));
  } else if (spec.index === 44 && scenario === "cdn") {
    // a photo on Facebook's CDN whose signed query changes on every mount (same bytes)
    row.appendChild(makeEl("img", {
      src: `https://scontent-abc1-1.xx.fbcdn.net/v/t1/photo_1.jpg?oh=sig${spec.mountCount}`,
      complete: true,
      naturalWidth: 960,
      naturalHeight: 720,
      getBoundingClientRect: () => ({ width: 480, height: 360 }),
    }));
  } else if (((spec.index >= 44 && spec.index <= 59) || spec.index === 36 || spec.index === 37) && scenario === "cdn-full") {
    // TASK-62: each row photo is a capped preview; its img's fiber chain carries the
    // attachment (13 fibers up, as seen live) whose playableUrl names the full-size copy
    const base = "https://scontent.xx.fbcdn.net/v/t1/";
    const cases = {
      44: { name: "big", full: `${base}big.jpg?oh=full` }, // read at full size
      45: { name: "slow", full: `${base}slow.jpg?oh=full` }, // the full copy never answers
      46: { name: "bare", full: undefined }, // no attachment in the chain
      47: { name: "mine", full: `${base}theirs.jpg?oh=full` }, // a neighbour's attachment
      48: { name: "small", full: `${base}small.jpg?oh=full` }, // the full copy decodes shorter than the preview
      49: { name: "odd", full: `${base}odd.jpg?oh=full` }, // the full copy's bytes don't decode
      50: { name: "same", full: "" }, // the attachment names the preview itself
      51: { name: "late", full: `${base}late.jpg?oe=00000001&oh=full` }, // its signed expiry is long past
      // a nearer attachment names another path; the photo's own sits further up
      52: { name: "nested", full: `${base}nested.jpg?oh=full`, nearer: `${base}theirs.jpg?oh=full` },
      // a nearer attachment names this path with an expired signature; a fresh one sits further up
      53: { name: "fresh", full: `${base}fresh.jpg?oh=full`, nearer: `${base}fresh.jpg?oe=00000001&oh=old` },
      // its signed expiry passed a minute before it is read, by this computer's clock: inside
      // the skew margin, so still read (TASK-67); the address is made when it is read
      54: { name: "skew", full: "skew" },
      // an expired same-path attachment, then only a neighbour's further up
      55: { name: "stale", full: `${base}theirs.jpg?oh=full`, nearer: `${base}stale.jpg?oe=00000001&oh=old` },
      // like skew, a minute past its expiry by this computer's clock, but the CDN refuses it
      56: { name: "gone", full: "gone" },
      // the full copy's decode outruns its deadline (its bitmap arrives once the next row's
      // preview is read)
      57: { name: "hang", full: `${base}hang.jpg?oh=full` },
      // a full copy that would decode, met while the stuck decode still runs (rows are read
      // top down): skipped, not read
      58: { name: "after", full: `${base}after.jpg?oh=full` },
      // met after the stuck decode's bitmap arrived: the decoder is free, so read at full size
      59: { name: "again", full: `${base}again.jpg?oh=full` },
      // its signed expiry is 30 s ahead when its read starts, and the CDN refuses it a minute
      // later: the read was not made because of the skew margin, so the refusal is not expiry
      36: { name: "drift", full: "drift" },
      // a minute past its expiry by this computer's clock, like gone, but the CDN answers 429:
      // a retryable answer is no expiry, and keeps its HTTP text
      37: { name: "busy", full: "busy" },
    };
    const c = cases[spec.index];
    const src = c.name === "bare" || c.name === "mine" ? `${base}${c.name}.jpg` : `${base}${c.name}.jpg?stp=dst-jpg_s480x480&oh=prev`;
    const img = makeEl("img", {
      src,
      complete: true,
      naturalWidth: 480,
      naturalHeight: 360,
      getBoundingClientRect: () => ({ width: 480, height: 360 }),
    });
    if (c.full !== undefined) {
      const attachment = { playableUrl: c.full || src, previewUrl: src };
      if (c.name === "skew" || c.name === "gone" || c.name === "busy" || c.name === "drift") {
        const offsetMs = c.name === "drift" ? 30000 : -60000;
        Object.defineProperty(attachment, "playableUrl", {
          get: () => `${base}${c.name}.jpg?oe=${Math.floor((vnow + offsetMs) / 1000).toString(16)}&oh=full`,
        });
      }
      let fiber = { memoizedProps: { attachment }, return: null };
      for (let d = 0; d < 13; d++) {
        const props = d === 0 ? { src } : d === 8 && c.nearer ? { attachment: { playableUrl: c.nearer } } : {};
        fiber = { memoizedProps: props, return: fiber };
      }
      img.__reactFiber$img = fiber;
    }
    row.appendChild(img);
  } else if ((spec.index === 44 || spec.index === 45) && scenario === "cdn-remount-outcome") {
    // TASK-89: incomplete CDN photo rows remount with a rotated signed query (and uppercase host
    // on row 44) while full-size outcome flips between preview->full (44) and full->preview (45)
    const name = spec.index === 44 ? "remount_pf" : "remount_fp";
    const v = spec.mountCount === 1 ? 1 : 2;
    const host = spec.index === 44 && v === 2 ? "SCONTENT.XX.FBCDN.NET" : "scontent.xx.fbcdn.net";
    const src = `https://${host}/v/t1/${name}.jpg?stp=dst-jpg_s480x480&oh=v${v}`;
    const full = `https://scontent.xx.fbcdn.net/v/t1/${name}.jpg?oh=full${v}`;
    const img = makeEl("img", {
      src,
      complete: true,
      naturalWidth: 480,
      naturalHeight: 360,
      getBoundingClientRect: () => ({ width: 480, height: 360 }),
    });
    img.__reactFiber$img = { memoizedProps: { src }, return: { memoizedProps: { attachment: { playableUrl: full, previewUrl: src } }, return: null } };
    row.appendChild(img);
  } else if (spec.index === 44 && isReadPhotoInterrupt) {
    const src = "https://scontent.xx.fbcdn.net/v/t1/interrupt.jpg?stp=dst-jpg_s480x480&oh=prev";
    const full = "https://scontent.xx.fbcdn.net/v/t1/interrupt.jpg?oh=full";
    const img = makeEl("img", {
      src,
      complete: true,
      naturalWidth: 480,
      naturalHeight: 360,
      getBoundingClientRect: () => ({ width: 480, height: 360 }),
    });
    img.__reactFiber$img = { memoizedProps: { src }, return: { memoizedProps: { attachment: { playableUrl: full, previewUrl: src } }, return: null } };
    row.appendChild(img);
  } else if (spec.index === 45 && scenario === "cdn") {
    row.appendChild(makeEl("video", {
      src: "https://video-abc1-1.xx.fbcdn.net/v/t2/clip_1.mp4?oh=sig",
      videoWidth: 640,
      videoHeight: 360,
      duration: 4.0,
    }));
  } else if (spec.index === 46 && scenario === "cdn") {
    // look-alike hosts and plain http are not Facebook's CDN: never fetched, settled
    for (const src of [
      "https://scontent.fbcdn.net.example.org/v/photo_2.jpg",
      "https://notfbcdn.net/v/photo_3.jpg",
      "http://scontent.xx.fbcdn.net/v/photo_4.jpg",
    ]) {
      row.appendChild(makeEl("img", {
        src,
        complete: true,
        naturalWidth: 400,
        naturalHeight: 400,
        getBoundingClientRect: () => ({ width: 400, height: 400 }),
      }));
    }
  } else if (spec.index === 47 && scenario === "cdn") {
    // a CDN photo whose link has expired (403): a failed fetch, tried again on a later visit;
    // beside it, two busy answers (429, 408) that are not remembered as refusals
    for (const name of ["photo_gone", "photo_busy", "photo_slow_gate"]) {
      row.appendChild(makeEl("img", {
        src: `https://scontent.xx.fbcdn.net/v/t1/${name}.jpg?oh=old`,
        complete: true,
        naturalWidth: 300,
        naturalHeight: 300,
        getBoundingClientRect: () => ({ width: 300, height: 300 }),
      }));
    }
  } else if (spec.index === 44 && scenario === "cdn-slot-shift") {
    // carried-low pin: the row's slots shift between mounts (a filtered receipt icon mounts
    // in front), and the photo's rotated signed query keeps the same normalized key — the
    // captured item's clearNotCaptured must sweep the stale slot's not-captured entry by key
    if (spec.mountCount >= 2) {
      row.appendChild(makeEl("img", {
        src: "blob:https://www.messenger.com/receipt",
        complete: true,
        naturalWidth: 16,
        naturalHeight: 16,
        getBoundingClientRect: () => ({ width: 16, height: 16 }),
      }));
    }
    row.appendChild(makeEl("img", {
      src: `https://scontent.xx.fbcdn.net/v/t1/shift.jpg?oh=v${spec.mountCount}`,
      complete: true,
      naturalWidth: 300,
      naturalHeight: 300,
      getBoundingClientRect: () => ({ width: 300, height: 300 }),
    }));
  } else if (spec.index === 45 && scenario === "cdn-video-remount") {
    // carried-low pin: a captured CDN video remounts with a rotated query (same host+path)
    // and must dedupe to one save; the img beside it only completes on the later mount, so
    // the row stays incomplete past the first and the video loop runs again
    row.appendChild(makeEl("video", {
      src: `https://video-abc1-1.xx.fbcdn.net/v/t2/clip_9.mp4?oh=sig${spec.mountCount}`,
      videoWidth: 640,
      videoHeight: 360,
      duration: 6.0,
    }));
    const late = spec.mountCount >= 2;
    row.appendChild(makeEl("img", {
      src: toDataUrl("image/jpeg", makeJpegBytes(160)),
      complete: late,
      naturalWidth: late ? 200 : 0,
      naturalHeight: late ? 200 : 0,
      getBoundingClientRect: () => ({ width: 200, height: 200 }),
    }));
  } else if (spec.index === 48 && (scenario === "cdn" || scenario === "cdn-stall" || scenario === "cdn-mime" || scenario === "cdn-close-abort" || scenario === "cdn-abort-keeps-source")) {
    // CDN answers that are not a usable photo: an error page with 200, a redirect off the
    // CDN and a partial 206; cdn-stall: a read that never finishes; cdn-mime: labels that
    // disagree with the bytes; cdn-close-abort: the same stall, with Close confirmed mid-read;
    // cdn-abort-keeps-source: a signal-ignoring stall whose source must survive a move's abort
    const names = {
      cdn: ["error_page", "moved", "partial"],
      "cdn-stall": ["stalled"],
      "cdn-close-abort": ["stalled"],
      "cdn-abort-keeps-source": ["aborted_stall"],
      "cdn-mime": ["labelled_html", "octet", "fake_jpeg", "bom_json", "plain_error", "blank_text", "bom_blank", "avif"],
    }[scenario];
    for (const name of names) {
      row.appendChild(makeEl("img", {
        src: `https://scontent.xx.fbcdn.net/v/t1/${name}.jpg?oh=sig`,
        complete: true,
        naturalWidth: 300,
        naturalHeight: 300,
        getBoundingClientRect: () => ({ width: 300, height: 300 }),
      }));
    }
  } else if (spec.index === 47 && scenario === "settled") {
    // a blob: video whose first read fails and a later one works
    row.appendChild(makeEl("video", {
      src: "blob:https://www.messenger.com/video-flaky",
      videoWidth: 320,
      videoHeight: 240,
      duration: 3.0,
    }));
  } else if (spec.index === 48 && scenario === "settled") {
    // one captured photo and a second qualifying img still loading on the first mounts
    row.appendChild(makeEl("img", {
      src: toDataUrl("image/jpeg", makeJpegBytes(90)),
      complete: true,
      naturalWidth: 200,
      naturalHeight: 200,
      getBoundingClientRect: () => ({ width: 200, height: 200 }),
    }));
    const lateOk = spec.mountCount >= 2;
    row.appendChild(makeEl("img", {
      src: toDataUrl("image/jpeg", makeJpegBytes(91)),
      complete: lateOk,
      naturalWidth: lateOk ? 200 : 0,
      naturalHeight: lateOk ? 200 : 0,
      getBoundingClientRect: () => ({ width: 200, height: 200 }),
    }));
  } else if (spec.index === 28 && (scenario === "large" || scenario === "move-fetch" || scenario === "move-fetch-throw" || scenario === "hidden-during-harvest")) {
    // one video whose Blob reports more than 1 GiB
    row.appendChild(makeEl("video", {
      src: "",
      currentSrc: scenario === "large" ? "blob:https://www.messenger.com/video-huge" : "blob:https://www.messenger.com/video-ok",
      videoWidth: 640,
      videoHeight: 360,
      duration: 90.0,
    }));
  } else if (spec.index === 42) {
    row.appendChild(makeEl("img", {
      src: JPEG_DATA_COLLIDE_1,
      complete: true,
      naturalWidth: 160,
      naturalHeight: 160,
      getBoundingClientRect: () => ({ width: 160, height: 160 }),
    }));
  } else if (spec.index === 43) {
    row.appendChild(makeEl("img", {
      src: JPEG_DATA_COLLIDE_2,
      complete: true,
      naturalWidth: 160,
      naturalHeight: 160,
      getBoundingClientRect: () => ({ width: 160, height: 160 }),
    }));
  }

  return row;
}

const mainEl = makeEl("div", { role: "main" });
// short-no-header: the same five rows with no scroller, and no thread header above them
const isShort = scenario === "short" || scenario === "short-no-header";
const scrollerEl = makeEl("div", {
  clientHeight: 500,
  scrollHeight: isShort ? 250 : 3000,
});

let currentScrollTop = isShort ? 0 : scenario === "fractional" ? 2499.6 : 2500;
let reachedTopOnce = false;
let scrollWrites = 0;
const scrollHistory = [];
const mountedDomByIndex = new Map();
let asyncMountTimer = null;

// The tab has moved to another conversation (an SPA navigation): the same scroller now holds that thread's rows.
let onForeign = false;
const FOREIGN_IDS = ["foreign-1", "foreign-2", "foreign-3"];
const buildForeignRow = (id, n) => {
  const row = makeEl("div", { dataset: { messageId: id, scope: "messages_table" } });
  const message = {
    messageId: id,
    timestampMs: msPair(baseMs + (100 + n) * 60000),
    senderId: [0, 201],
    text: `foreign thread message ${n}`,
    isUnsent: false,
    editCount: 0,
    displayedContentTypes: [0, 1],
  };
  row[`__reactFiber$f${n}`] = buildFiberChain(message, false, "Dee Example");
  return row;
};

// scroll writes made once the tab is on the foreign path: a collector that has moved must make none
let scrollsAtMove = null;
let released = scenario !== "move-wait" && scenario !== "move-wait-empty" && scenario !== "hidden-rows-wait";
let moveAtVnow = null;
const doMove = () => {
  sandbox.location.pathname = "/e2ee/t/555000111";
  sandbox.location.href = `${origin}/e2ee/t/555000111`;
  document.title = "(1) Dee Example | Messenger";
  scrollsAtMove = scrollHistory.length;
  moveAtVnow = vnow;
  onForeign = true;
  syncMountedRows();
};
const comeBack = () => {
  sandbox.location.pathname = `/e2ee/t/${THREAD_ID}`;
  sandbox.location.href = href;
  onForeign = false;
  released = true;
  syncMountedRows();
};

function syncMountedRows() {
  scrollerEl.children = [];
  if (scenario === "pin" || ((scenario === "move-wait" || scenario === "move-wait-empty" || scenario === "hidden-rows-wait") && !released && !onForeign)) return;
  if (onForeign && scenario === "move-wait-empty") return;
  if (onForeign) {
    FOREIGN_IDS.forEach((id, n) => scrollerEl.appendChild(buildForeignRow(id, n + 1)));
    return;
  }

  const firstIdx = isShort ? 0 : Math.max(0, Math.min(TOTAL_ROWS - 20, Math.floor(currentScrollTop / 50)));
  const lastIdx = isShort ? TOTAL_ROWS : Math.min(TOTAL_ROWS, firstIdx + 20);

  for (let i = 0; i < TOTAL_ROWS; i++) {
    const inWindow = i >= firstIdx && i < lastIdx;
    const spec = rowSpecs[i];
    if (inWindow && !spec.currentlyMounted) {
      spec.currentlyMounted = true;
      spec.mountCount++;
      mountedDomByIndex.set(i, buildRowDom(spec));
    } else if (!inWindow && spec.currentlyMounted) {
      spec.currentlyMounted = false;
      mountedDomByIndex.delete(i);
    }
  }

  // Mount the 60x60 thread header img before the first row only when top rows are mounted (unless stalled)
  if (firstIdx === 0 && scenario !== "stalled" && scenario !== "short-no-header") {
    const headerImg = makeEl("img", {
      width: 60,
      height: 60,
      naturalWidth: 60,
      naturalHeight: 60,
      complete: true,
      getBoundingClientRect: () => ({ width: 60, height: 60 }),
    });
    scrollerEl.appendChild(headerImg);
  }

  for (let i = firstIdx; i < lastIdx; i++) {
    const rowDom = mountedDomByIndex.get(i);
    if (rowDom) scrollerEl.appendChild(rowDom);
  }
}

Object.defineProperty(scrollerEl, "scrollTop", {
  get() {
    return currentScrollTop;
  },
  set(v) {
    scrollWrites++;
    if (scenario === "sweep-throw" && scrollWrites >= 4) {
      throw new Error("scroller detached");
    }
    const raw = Number(v) || 0;
    const minScroll = scenario === "fractional" ? 0.4 : scenario === "scroll-stuck-up" && scrollWrites > 1 ? 1000 : 0;
    const maxScroll = scenario === "fractional"
      ? scrollerEl.scrollHeight - scrollerEl.clientHeight - 0.4
      : scenario === "scroll-stuck-down" && reachedTopOnce
        ? 1800
        : Math.max(0, scrollerEl.scrollHeight - scrollerEl.clientHeight);
    currentScrollTop = Math.max(minScroll, Math.min(maxScroll, raw));
    if (currentScrollTop <= 2) reachedTopOnce = true;
    scrollHistory.push(currentScrollTop);
    if (scenario === "async-mount") {
      scrollerEl.children = [];
      if (asyncMountTimer) virtualClearTimeout(asyncMountTimer);
      asyncMountTimer = virtualSetTimeout(() => {
        asyncMountTimer = null;
        syncMountedRows();
      }, 50);
    } else {
      syncMountedRows();
    }
  },
});

syncMountedRows();
mainEl.appendChild(scrollerEl);

// Decoy interactive element on the page to assert the collector never clicks outside its panel
const decoyPageButton = makeEl("button", { id: "page-pin-submit", textContent: "Submit PIN" });
mainEl.appendChild(decoyPageButton);

const bodyEl = makeEl("body");
bodyEl.appendChild(mainEl);

const createdElements = [];
let downloadedFile = null;
let downloadedJson = null;
const revokedUrls = [];

const hasBridgeMark = scenario !== "handoff-no-bridge";
const ACK_MODES = {
  "handoff-too-soon": "too-soon",
  "handoff-not-a-thread": "not-a-thread",
  "handoff-pending-late": "pending-late",
  "handoff-pending-never": "pending-never",
  "handoff-no-ack": "none",
  "e2ee-cipher-noack": "none",
  "move-save-noack": "none",
  "save-close": "none",
  "save-close-ack": "none",
  "handoff-nack": "nack",
};
const bridgeAckMode = ACK_MODES[scenario] || "ok";

const docListeners = { visibilitychange: [] };
const fireVisibility = (hidden) => {
  document.hidden = hidden;
  document.visibilityState = hidden ? "hidden" : "visible";
  for (const fn of [...docListeners.visibilitychange]) fn({ type: "visibilitychange" });
};
// window-level listeners live in their own registry: the sandbox global is the collector's
// `window` (sandbox.window = sandbox below), so its add/removeEventListener take the
// non-message types. fireWinEvent calls ONLY the window registry — a fall-through to
// document's listeners would hide a wrong registration target again
const winListeners = {};
const fireWinEvent = (type) => {
  for (const fn of [...(winListeners[type] || [])]) fn({ type });
};

const document = {
  title: customTitle !== undefined ? customTitle : "(2) Ada Example | Messenger",
  body: bodyEl,
  hidden: false,
  visibilityState: "visible",
  addEventListener(type, fn) {
    (docListeners[type] ||= []).push(fn);
  },
  removeEventListener(type, fn) {
    const arr = docListeners[type];
    if (!arr) return;
    const i = arr.indexOf(fn);
    if (i >= 0) arr.splice(i, 1);
  },
  documentElement: {
    dataset: hasBridgeMark ? { leketMessengerBridge: "1" } : {},
  },
  getElementById(id) {
    const all = bodyEl.querySelectorAll("*");
    return all.find((el) => el.id === id) || null;
  },
  querySelectorAll(sel) {
    return bodyEl.querySelectorAll(sel);
  },
  querySelector(sel) {
    return bodyEl.querySelector(sel);
  },
  createElement(tag) {
    const el = makeEl(tag);
    if (String(tag).toLowerCase() === "button") {
      el._isPanelButton = true;
    }
    // the collector builds its panel divs in a fixed order: heading, counts line, status
    // line, close ask, live region. The second div is the counts line — flag it so its
    // textContent sets (one per renderCounts call) are counted
    if (String(tag).toLowerCase() === "div" && createdElements.filter((e) => e.tag === "div").length === 1) {
      el._countsLine = true;
    }
    if (String(tag).toLowerCase() === "a") {
      el.click = function () {
        downloadedFile = this.download;
        downloadedJson = this.href && this.href._blobText ? this.href._blobText : null;
      };
    }
    createdElements.push(el);
    return el;
  },
};

let vnow = Date.UTC(2026, 10, 15, 12, 0, 0);
const startVnow = vnow;
// counts lines read while the default sweep still runs (TASK-70)
const countsDuringSweep = new Set();
const timers = new Map();
let nextTimerId = 1;
let pumpScheduled = false;

const pumpTimers = () => {
  pumpScheduled = false;
  if (timers.size === 0) return;
  let earliest = null;
  for (const item of timers.values()) {
    if (!earliest || item.dueAt < earliest.dueAt || (item.dueAt === earliest.dueAt && item.id < earliest.id)) {
      earliest = item;
    }
  }
  if (!earliest) return;
  timers.delete(earliest.id);
  if (earliest.dueAt > vnow) vnow = earliest.dueAt;
  earliest.fn(...earliest.args);
  if (timers.size > 0 && !pumpScheduled) {
    pumpScheduled = true;
    setImmediate(pumpTimers);
  }
};

const virtualSetTimeout = (fn, ms = 0, ...args) => {
  const id = nextTimerId++;
  const delay = Math.max(0, Number(ms) || 0);
  timers.set(id, { id, dueAt: vnow + delay, fn, args });
  if (!pumpScheduled) {
    pumpScheduled = true;
    setImmediate(pumpTimers);
  }
  return id;
};

const virtualClearTimeout = (id) => {
  timers.delete(id);
};

class VirtualDate extends Date {
  constructor(...args) {
    if (args.length === 0) super(vnow);
    else super(...args);
  }
  static now() {
    return vnow;
  }
}

let flakyReads = 0;
let hidDuringHarvest = false;
let statusAtHarvestHide = null;
let scrollsAtHarvestHide = null;
const fetchCalls = [];
let fullBlobArrayBufferCalls = 0;
const blobSlices = [];
const fetchedBlobs = new Set();

const cdnFetchOpts = [];
let cdnAborts = 0;
let lateBitmaps = 0;
let lateBitmapCloses = 0;
let bitmapCalls = 0;
let releaseHang = null;
let interruptDone = false;
// cdn-abort-keeps-source: flips once the stalled fetch's signal observes the external abort;
// the same source then answers 200 so a second read can prove it was not blacklisted
let hardStallAborted = false;
let startDisabledAtClose = null;
const triggerConfirmedClose = () => {
  const cb = findButton("Close");
  if (!cb) return;
  cb.click();
  if (document.getElementById("leket-messenger-panel")) cb.click();
  const sb = findButton("Start");
  startDisabledAtClose = sb ? sb.disabled : null;
};
const fakeFetch = async (url, opts) => {
  const s = String(url);
  fetchCalls.push(s);
  if (s.startsWith("https://")) {
    // Facebook's CDN (scenario "cdn"): the signed query is ignored, as a remount changes it
    const path = s.split("?")[0];
    const cdn = cdnStore.get(s) || cdnStore.get(path);
    if (!cdn) throw new Error(`unexpected https fetch: ${path}`);
    cdnFetchOpts.push(opts);
    if (!interruptDone && s === "https://scontent.xx.fbcdn.net/v/t1/interrupt.jpg?oh=full") {
      if (scenario === "close-readphoto-full" || scenario === "close-readphoto-full-fail") {
        interruptDone = true;
        triggerConfirmedClose();
        if (scenario === "close-readphoto-full-fail") throw new Error("network drop after close");
      } else if (scenario === "move-readphoto-full") {
        interruptDone = true;
        doMove();
      } else if (scenario === "move-back-mid-read") {
        // Move away and come back before readPhoto's catch runs: abortCdnReads fires
        // externally while away, then movedAway() is false again by the time the catch runs.
        interruptDone = true;
        const signal = opts && opts.signal;
        if (signal) signal.addEventListener("abort", () => { cdnAborts++; });
        fireVisibility(true);
        doMove();
        fireVisibility(false);
        comeBack();
        return new Promise(() => {});
      }
    }
    // a stall answers nothing until its signal aborts (as a real fetch does)
    if (cdn.stall) {
      return new Promise((_, reject) => {
        const signal = opts && opts.signal;
        if (signal) signal.addEventListener("abort", () => { cdnAborts++; reject(new Error("aborted")); });
        // cdn-close-abort: the panel closes while this read is in flight — armed after the
        // signal listener is registered so the Close-triggered abort is observable
        if (scenario === "cdn-close-abort" && !interruptDone) {
          interruptDone = true;
          triggerConfirmedClose();
        }
      });
    }
    // cdn-abort-keeps-source: the first read is a fetch that ignores its signal and NEVER
    // settles (the shape only a real deadline may blacklist). The move is observed through
    // the hidden-pause resume path — the only move check that can run while this read is
    // parked: hide, move, come back, synchronously, exactly as cdn-close-abort arms its
    // Close mid-fetch, before the virtual pump can advance to the read's deadline (a real
    // browser would not advance five minutes in a tick either). The signal listener only
    // records the external abort's arrival. Once aborted, the same source answers from its
    // bytes, so a later save's second read proves the source was not blacklisted
    if (cdn.hardStall && !hardStallAborted) {
      const signal = opts && opts.signal;
      if (signal) signal.addEventListener("abort", () => { cdnAborts++; hardStallAborted = true; });
      fireVisibility(true);
      doMove();
      fireVisibility(false);
      return new Promise(() => {});
    }
    // the stuck decode's bitmap arrives as the next row's preview is read (cdn-full)
    if (releaseHang && s.includes("/after.jpg?stp=")) {
      releaseHang();
      releaseHang = null;
    }
    if (cdn.delayMs) await new Promise((resolve) => virtualSetTimeout(resolve, cdn.delayMs));
    if (cdn.status) return { ok: cdn.status < 300, status: cdn.status, url: s, blob: async () => new Blob([]) };
    return { ok: true, status: 200, url: cdn.url || s, blob: async () => new Blob([cdn.bytes], { type: cdn.type }) };
  }
  if (!s.startsWith("blob:")) throw new Error(`unexpected non-blob fetch: ${s}`);
  if (s === "blob:https://www.messenger.com/video-flaky") {
    flakyReads++;
    if (flakyReads === 1) throw new Error("transient read failure");
    return { ok: true, status: 200, blob: async () => new Blob([makeMp4Bytes(95)], { type: "video/mp4" }) };
  }
  if ((scenario === "move-fetch" || scenario === "move-fetch-throw") && s === "blob:https://www.messenger.com/video-ok") {
    // the tab navigates away while this read is in flight
    doMove();
    if (scenario === "move-fetch-throw") throw new Error("read failed after the move");
  }
  if (scenario === "hidden-during-harvest" && !hidDuringHarvest && s === "blob:https://www.messenger.com/video-ok") {
    hidDuringHarvest = true;
    fireVisibility(true);
    statusAtHarvestHide = getStatusText();
    scrollsAtHarvestHide = scrollHistory.length;
  }
  if (scenario.startsWith("move-fetch-photo") && s === "blob:https://www.messenger.com/photo-remount-1") {
    doMove();
    if (scenario === "move-fetch-photo-throw") throw new Error("read failed after the move");
  }
  if (s === "blob:https://www.messenger.com/video-huge") {
    // a Blob stand-in that reports 1.2 GiB but holds only the bytes the collector slices
    const real = new Blob([MP4_BYTES], { type: "video/mp4" });
    const huge = {
      size: Math.round(1.2 * 1024 * 1024 * 1024),
      type: "video/mp4",
      slice: (start, end) => real.slice(start === undefined ? 0 : Math.min(start, 32), end === undefined || end === null ? undefined : end),
      arrayBuffer: async () => { throw new Error("full blob.arrayBuffer() must not be called"); },
    };
    return { ok: true, status: 200, blob: async () => huge };
  }
  const entry = blobStore.get(s);
  if (!entry) throw new Error(`unknown blob URL: ${s}`);
  if (entry.error) throw new Error(entry.error);
  const blob = new Blob([entry.bytes], { type: entry.type || "" });
  const origSlice = blob.slice.bind(blob);
  blob.arrayBuffer = async () => {
    fullBlobArrayBufferCalls++;
    throw new Error("full blob.arrayBuffer() must not be called");
  };
  blob.slice = (start, end, contentType) => {
    blobSlices.push([start, end === undefined ? null : end]);
    return origSlice(start, end, contentType);
  };
  fetchedBlobs.add(blob);
  return {
    ok: true,
    status: 200,
    blob: async () => blob,
  };
};

let posted = null;
let postCount = 0;
let countsDuringSave = null;
const messageListeners = [];

const sandbox = {
  location: {
    hostname: "www.messenger.com",
    pathname,
    origin,
    href,
  },
  document,
  console,
  Blob,
  Uint8Array,
  ArrayBuffer,
  BigInt,
  Date: VirtualDate,
  Intl,
  JSON,
  Map,
  Set,
  Object,
  Array,
  Number,
  String,
  Boolean,
  RegExp,
  Promise,
  Error,
  Math,
  atob: (b64) => Buffer.from(b64, "base64").toString("binary"),
  btoa: (bin) => Buffer.from(bin, "binary").toString("base64"),
  fetch: fakeFetch,
  // decodes a synthetic JPEG by its tag byte (makeJpegBytes puts 4 + tag at offset 4)
  async createImageBitmap(blob) {
    bitmapCalls++;
    const [b] = new Uint8Array(await blob.slice(4, 5).arrayBuffer());
    // 127: more pixels than its 480x360 preview, but shorter
    const tag = (b - 4) & 0xff;
    if (tag === 153 && !interruptDone) {
      if (scenario === "close-readphoto-decode") {
        interruptDone = true;
        triggerConfirmedClose();
        throw new Error("undecodable");
      }
      if (scenario === "move-readphoto-decode") {
        interruptDone = true;
        doMove();
        throw new Error("undecodable");
      }
    }
    // 140: a decode that outruns the collector's 1-minute deadline; its bitmap still arrives
    // later (when the fetch stub releases it), and must be closed; cdn-full-reject: it fails then
    if (tag === 140) {
      return new Promise((resolve, reject) => {
        releaseHang = () => {
          if (lateDecodeRejects) return reject(new Error("undecodable"));
          lateBitmaps++;
          resolve({ width: 1600, height: 1200, close() { lateBitmapCloses++; } });
        };
      });
    }
    const dims = { 121: [2048, 1536], 127: [2048, 300], 133: [1600, 1200], 135: [1600, 1200], 137: [1600, 1200], 142: [1600, 1200], 145: [1600, 1200], 149: [2048, 1536], 151: [2048, 1536], 153: [2048, 1536] }[tag];
    if (!dims) throw new Error("undecodable");
    return { width: dims[0], height: dims[1], close() {} };
  },
  AbortController,
  // the real URL class (the collector parses hosts with it), with the object-URL statics stubbed
  URL: class extends URL {
    static createObjectURL(blob) {
      return { _blob: blob, _blobText: blob ? null : null };
    }
    static revokeObjectURL(u) {
      revokedUrls.push(Boolean(u));
    }
  },
  getComputedStyle(el) {
    if (el === scrollerEl && !isShort) return { overflowY: "auto" };
    return { overflowY: "visible" };
  },
  setTimeout: virtualSetTimeout,
  clearTimeout: virtualClearTimeout,
  addEventListener(type, fn) {
    if (type === "message") messageListeners.push(fn);
    else (winListeners[type] ||= []).push(fn);
  },
  removeEventListener(type, fn) {
    if (type === "message") {
      const i = messageListeners.indexOf(fn);
      if (i >= 0) messageListeners.splice(i, 1);
      return;
    }
    const arr = winListeners[type];
    if (!arr) return;
    const i = arr.indexOf(fn);
    if (i >= 0) arr.splice(i, 1);
  },
  postMessage(data, targetOrigin) {
    if (data && data.type === "leket:messenger-export") {
      postCount++;
      posted = { data, origin: targetOrigin };
      if (hintStatesCheck && countsDuringSave === null) countsDuringSave = getCountsText();
      if (scenario === "save-close-ack") {
        // nothing is saved yet: the first press asks, the second discards
        const closeBtn = findButton("Close");
        if (closeBtn) {
          closeBtn.click();
          closeBtn.click();
        }
      }
      if (bridgeAckMode !== "none") {
        const winProxy = vm.runInContext("window", sandbox);
        const send = (payload, ms) => virtualSetTimeout(() => {
          for (const fn of [...messageListeners]) {
            fn({ source: winProxy, origin, data: payload });
          }
        }, ms);
        const finalAck = bridgeAckMode === "too-soon"
          ? { type: "leket:ack", id: data.id, ok: false, reason: "too-soon" }
          : bridgeAckMode === "not-a-thread"
            ? { type: "leket:ack", id: data.id, ok: false, reason: "not-a-thread" }
            : bridgeAckMode === "nack"
              ? { type: "leket:ack", id: data.id, ok: false }
              : { type: "leket:ack", id: data.id, ok: true };
        if (bridgeAckMode === "pending-late" || bridgeAckMode === "pending-never") {
          // the bridge accepted the post at once; the worker takes 30 virtual seconds to open the export tab (or never answers)
          send({ type: "leket:ack", id: data.id, pending: true }, 5);
          if (bridgeAckMode === "pending-late") send(finalAck, 30000);
          // a repeated pending ack must not restart the wait
          if (bridgeAckMode === "pending-never") send({ type: "leket:ack", id: data.id, pending: true }, 60000);
        } else {
          send(finalAck, 5);
        }
      }
    }
  },
};
// every held fiber reads as already collected: the walk backoff can never show a row is
// the same mount, so it must walk again rather than skip
if (scenario === "e2ee-cipher-weakref-cleared") sandbox.WeakRef = class { deref() { return undefined; } };
sandbox.window = sandbox;
sandbox.globalThis = sandbox;

const readSrc = fs.readFileSync(path.join(__dirname, "../../src/modules/messenger/read.js"), "utf8");
const collectorSrc = fs.readFileSync(path.join(__dirname, "../../src/modules/messenger/collector.js"), "utf8");

vm.runInNewContext(readSrc, sandbox);
vm.runInNewContext(collectorSrc, sandbox);
if (scenario === "second-launch") {
  vm.runInNewContext(collectorSrc, sandbox);
}

const panel = document.getElementById("leket-messenger-panel");
const panelCount = bodyEl.querySelectorAll("*").filter((el) => el.id === "leket-messenger-panel").length;
const getButtons = () => (panel ? panel.children.filter((c) => c.tag === "button") : []);
const findButton = (label) => getButtons().find((b) => b.textContent === label) || null;
// the panel's visible lines; the screen-reader regions (role status) are apart
const getPanelDivs = () => (panel ? panel.children.filter((c) => c.tag === "div" && c.role !== "status") : []);
const getSpokenAsk = () => (panel ? panel.children.find((c) => c.id === "leket-messenger-close-ask") : null);
const getStatusEl = () => (panel ? panel.children.find((c) => c.id === "leket-messenger-status") : null);
const getStatusLive = () => (panel ? panel.children.find((c) => c.id === "leket-messenger-status-live") : null);
const liveReport = () => {
  const st = getStatusEl();
  const live = getStatusLive();
  const ask = getSpokenAsk();
  return {
    statusAttrs: st ? { ...st.attrs } : null,
    statusLiveAttrs: live ? { ...live.attrs } : null,
    closeAskAttrs: ask ? { ...ask.attrs } : null,
    statusAnnouncements: [...statusAnnouncements],
  };
};

const getStatusText = () => {
  const divs = getPanelDivs();
  return divs.length ? divs[divs.length - 1].textContent : "";
};

const getCountsText = () => {
  const divs = getPanelDivs();
  return divs.length >= 2 ? divs[1].textContent : "";
};

const waitUntil = (pred, maxTicks = 5000) => new Promise((resolve, reject) => {
  let ticks = 0;
  const check = () => {
    if (pred()) return resolve();
    if (++ticks > maxTicks) return reject(new Error(`waitUntil timed out; status="${getStatusText()}"`));
    setImmediate(check);
  };
  check();
});

const isSweepTerminal = (s) =>
  s.startsWith("Done:")
  || s.startsWith("STALLED,")
  || s.startsWith("No messages are showing.")
  || s.startsWith("ERROR:");

// let pending microtasks and virtual timers drain (the move-* branch shadows this with an
// identical local)
const settleTicks = async () => { for (let i = 0; i < 80; i++) await new Promise((r) => setImmediate(r)); };

(async () => {
  if (scenario === "off-thread") {
    process.stdout.write(JSON.stringify({
      panelMounted: Boolean(panel),
      status: getStatusText(),
      buttons: getButtons().map((b) => b.textContent),
    }));
    return;
  }

  const startBtn = findButton("Start");
  const stopBtn = findButton("Stop");
  const saveBtn = findButton("Save");
  const closeBtn = findButton("Close");
  // which panel buttons are off, and what Close says
  const controls = () => ({
    start: startBtn.disabled === true,
    stop: stopBtn.disabled === true,
    save: saveBtn.disabled === true,
    close: closeBtn.textContent,
    // the cursor backs the dimmed look: not-allowed on an off button
    cursors: [startBtn, stopBtn, saveBtn].map((b) => b.style.cursor),
  });
  const controlsAtLaunch = controls();
  startBtn.click();
  const controlsAfterStart = controls();
  // the tab's own title changing after the panel opened (Facebook fixing a generic title)
  if (lateTitle !== undefined) document.title = lateTitle;

  let statusAfterStop = null;
  let scrollStepsAfterSave = 0;

  if (scenario === "control-stop-save") {
    await waitUntil(() => getStatusText().startsWith("Going up:") && currentScrollTop < 2000 && currentScrollTop > 0);
    stopBtn.click();
    await waitUntil(() => getStatusText().startsWith("Stopped:"));
    statusAfterStop = getStatusText();
  } else if (scenario === "control-stop-start") {
    await waitUntil(() => getStatusText().startsWith("Going up:") && currentScrollTop < 2000 && currentScrollTop > 0);
    stopBtn.click();
    await waitUntil(() => getStatusText().startsWith("Stopped:"));
    statusAfterStop = getStatusText();
    startBtn.click();
    await waitUntil(() => isSweepTerminal(getStatusText()));
  } else if (scenario === "control-stop-down") {
    // Stop on the way back down: this sweep has already seen the start of the conversation
    await waitUntil(() => getStatusText().startsWith("Going down:"));
    stopBtn.click();
    await waitUntil(() => getStatusText().startsWith("Stopped:"));
    statusAfterStop = getStatusText();
  } else if (scenario === "control-done-start-stop") {
    // a sweep that finished, then Start again and Stop on the way up
    await waitUntil(() => isSweepTerminal(getStatusText()));
    startBtn.click();
    await waitUntil(() => getStatusText().startsWith("Going up:") && currentScrollTop < 2000 && currentScrollTop > 0);
    stopBtn.click();
    await waitUntil(() => getStatusText().startsWith("Stopped:"));
    statusAfterStop = getStatusText();
  } else if (scenario === "control-start-while-sweeping") {
    await waitUntil(() => getStatusText().startsWith("Going up:") && currentScrollTop < 2000 && currentScrollTop > 0);
    startBtn.click();
    await waitUntil(() => isSweepTerminal(getStatusText()));
  } else if (scenario === "control-save-mid-sweep") {
    await waitUntil(() => getStatusText().startsWith("Going up:") && currentScrollTop < 2000 && currentScrollTop > 0);
    const statusMidSweep = getStatusText();
    await saveBtn.click();
    const lenAtSave = scrollHistory.length;
    await new Promise((r) => setImmediate(r));
    scrollStepsAfterSave = scrollHistory.length - lenAtSave;
    const exp = posted ? JSON.parse(posted.data.json) : null;
    process.stdout.write(JSON.stringify({
      statusMidSweep,
      statusAfterSave: getStatusText(),
      postCount,
      scrollStepsAfterSave,
      export: exp,
    }));
    return;
  } else if (scenario === "move-thread") {
    const MOVED = "This tab moved to another conversation. Go back to the conversation this panel was opened on, or close this panel.";
    await waitUntil(() => getStatusText().startsWith("Going up:") && currentScrollTop < 2000 && currentScrollTop > 0);
    const countsBeforeMove = getCountsText();
    // an SPA navigation to another thread: the path, the tab title and the mounted rows all change
    sandbox.location.pathname = "/e2ee/t/555000111";
    sandbox.location.href = `${origin}/e2ee/t/555000111`;
    document.title = "(1) Dee Example | Messenger";
    onForeign = true;
    syncMountedRows();
    await waitUntil(() => getStatusText() === MOVED);
    // let the stopped sweep settle, then try to save from the wrong conversation
    for (let i = 0; i < 50; i++) await new Promise((r) => setImmediate(r));
    const statusAfterMove = getStatusText();
    const postsBeforeSave = postCount;
    await saveBtn.click();
    const statusAfterSaveMoved = getStatusText();
    const postsAfterSaveMoved = postCount;
    const downloadedWhileMoved = Boolean(downloadedFile);
    // back on the launch path: Save works again and holds only that conversation
    sandbox.location.pathname = `/e2ee/t/${THREAD_ID}/`;
    sandbox.location.href = href;
    onForeign = false;
    syncMountedRows();
    await saveBtn.click();
    const statusAfterReturnSave = getStatusText();
    const savedAfterReturn = posted ? JSON.parse(posted.data.json) : null;
    const fileAfterReturn = posted ? posted.data.file : null;
    // and Start works again
    startBtn.click();
    await waitUntil(() => isSweepTerminal(getStatusText()));
    const statusAfterRestart = getStatusText();
    process.stdout.write(JSON.stringify({
      countsBeforeMove,
      statusAfterMove,
      statusAfterSaveMoved,
      postsBeforeSave,
      postsAfterSaveMoved,
      downloadedWhileMoved,
      statusAfterReturnSave,
      export: savedAfterReturn,
      file: fileAfterReturn,
      postCount,
      statusAfterRestart,
      heading: getPanelDivs()[0].textContent,
      ...liveReport(),
    }));
    return;
  } else if (["move-fetch", "move-fetch-throw", "move-fetch-photo", "move-fetch-photo-throw", "move-wait", "move-wait-empty", "move-save-noack", "move-save-midsweep", "move-start", "move-stop"].includes(scenario)) {
    const MOVED = "This tab moved to another conversation. Go back to the conversation this panel was opened on, or close this panel.";
    const settleTicks = async () => { for (let i = 0; i < 80; i++) await new Promise((r) => setImmediate(r)); };
    let scrollsAfterStart = null;
    let skipFinalSave = false;
    let movedLatencyMs = null;
    if (scenario.startsWith("move-fetch")) {
      await waitUntil(() => getStatusText() === MOVED);
    } else if (scenario === "move-wait") {
      virtualSetTimeout(doMove, 3000);
      await waitUntil(() => getStatusText() === MOVED);
    } else if (scenario === "move-wait-empty") {
      // the tab moves to a page with no rows at all, 3 virtual s into the wait for rows
      virtualSetTimeout(doMove, 3000);
      await waitUntil(() => getStatusText() === MOVED || isSweepTerminal(getStatusText()));
      movedLatencyMs = vnow - moveAtVnow;
    } else if (scenario === "move-save-noack") {
      await waitUntil(() => isSweepTerminal(getStatusText()));
      const sp = saveBtn.click();
      await waitUntil(() => postCount >= 1);
      doMove();
      await sp;
      skipFinalSave = true;
    } else if (scenario === "move-save-midsweep") {
      await waitUntil(() => getStatusText().startsWith("Going up:") && currentScrollTop < 2000 && currentScrollTop > 0);
      const sp = saveBtn.click();
      doMove();
      await sp;
      skipFinalSave = true;
    } else if (scenario === "move-stop") {
      await waitUntil(() => getStatusText().startsWith("Going up:") && currentScrollTop < 2000 && currentScrollTop > 0);
      // Stop, and the tab moves before the stopped sweep gets to report
      stopBtn.click();
      doMove();
      await settleTicks();
    } else if (scenario === "move-start") {
      await waitUntil(() => getStatusText().startsWith("Going up:") && currentScrollTop < 2000 && currentScrollTop > 0);
      doMove();
      await waitUntil(() => getStatusText() === MOVED);
      await settleTicks();
      const before = scrollHistory.length;
      startBtn.click();
      await settleTicks();
      scrollsAfterStart = scrollHistory.length - before;
    }
    await settleTicks();
    const statusWhileMoved = getStatusText();
    const scrollsAfterMove = scrollHistory.length - (scrollsAtMove === null ? scrollHistory.length : scrollsAtMove);
    const postsWhileMoved = postCount;
    const downloadedWhileMoved = Boolean(downloadedFile);
    comeBack();
    let statusAfterReturnSave = null;
    const saveOffOnReturn = saveBtn.disabled === true;
    if (!skipFinalSave) {
      await saveBtn.click();
      statusAfterReturnSave = getStatusText();
    }
    process.stdout.write(JSON.stringify({
      saveOffOnReturn,
      statusWhileMoved,
      scrollsAfterMove,
      scrollsAfterStart,
      movedLatencyMs,
      postsWhileMoved,
      downloadedWhileMoved,
      statusAfterReturnSave,
      postCount,
      export: posted ? JSON.parse(posted.data.json) : null,
    }));
    return;
  } else if (scenario === "close-confirm") {
    await waitUntil(() => getStatusText().startsWith("Going up:") && currentScrollTop < 2000 && currentScrollTop > 0);
    const controlsMidSweep = controls();
    stopBtn.click();
    await waitUntil(() => getStatusText().startsWith("Stopped:"));
    const controlsStopped = controls();
    const collected = getCountsText();
    const spokenBefore = getSpokenAsk() ? getSpokenAsk().textContent : null;
    closeBtn.click();
    const asking = { ...controls(), mounted: Boolean(document.getElementById("leket-messenger-panel")), background: closeBtn.style.background,
      spokenBefore, spoken: getSpokenAsk() ? getSpokenAsk().textContent : null };
    // Start again while Close asks: the run collects more, and the button's count grows with it
    startBtn.click();
    await waitUntil(() => getCountsText() !== collected);
    stopBtn.click();
    await waitUntil(() => getStatusText().startsWith("Stopped:"));
    const grown = { collected: getCountsText(), close: closeBtn.textContent, spoken: getSpokenAsk() ? getSpokenAsk().textContent : null };
    const panelStyle = panel.children.find((c) => c.tag === "style").textContent;
    closeBtn.click();
    process.stdout.write(JSON.stringify({
      controlsAtLaunch,
      controlsAfterStart,
      controlsMidSweep,
      controlsStopped,
      collected,
      asking,
      grown,
      panelStyle,
      mountedAfterSecondClose: Boolean(document.getElementById("leket-messenger-panel")),
      posted: Boolean(posted),
      downloaded: Boolean(downloadedFile),
      ...liveReport(),
    }));
    return;
  } else if (scenario === "save-close") {
    await waitUntil(() => getStatusText().startsWith("Going up:") && currentScrollTop < 2000 && currentScrollTop > 0);
    const savePromise = saveBtn.click();
    // nothing is saved yet: the first press asks, the second discards
    closeBtn.click();
    const mountedAfterFirstClose = Boolean(document.getElementById("leket-messenger-panel"));
    closeBtn.click();
    await savePromise;
    await new Promise((r) => setImmediate(r));
    process.stdout.write(JSON.stringify({
      mountedAfterFirstClose,
      posted: posted ? { type: posted.data.type } : null,
      downloaded: Boolean(downloadedFile),
      panelMountedAfterClose: Boolean(document.getElementById("leket-messenger-panel")),
    }));
    return;
  } else if (scenario === "hidden-mid-sweep") {
    await waitUntil(() => getStatusText().startsWith("Going up:") && currentScrollTop < 2000 && currentScrollTop > 0);
    const statusBeforeHide = getStatusText();
    fireVisibility(true);
    const statusWhileHidden = getStatusText();
    const scrollsAtHide = scrollHistory.length;
    // advance 10 virtual minutes while hidden: no scrolls may occur and no stall
    vnow += 600000;
    for (let i = 0; i < 40; i++) await new Promise((r) => setImmediate(r));
    const scrollsAfterHiddenWait = scrollHistory.length;
    const statusStillHidden = getStatusText();
    fireVisibility(false);
    const statusOnReturn = getStatusText();
    // repeated hide/show cycle: hide a second time after making progress, then resume to Done
    await waitUntil(() => scrollHistory.length > scrollsAfterHiddenWait);
    fireVisibility(true);
    const statusSecondHide = getStatusText();
    fireVisibility(false);
    await waitUntil(() => isSweepTerminal(getStatusText()));
    process.stdout.write(JSON.stringify({
      statusBeforeHide,
      statusWhileHidden,
      statusStillHidden,
      statusOnReturn,
      statusSecondHide,
      scrollsAtHide,
      scrollsAfterHiddenWait,
      statusAfterSweep: getStatusText(),
      countsAfterSweep: getCountsText(),
      ...liveReport(),
    }));
    return;
  } else if (scenario === "hidden-save") {
    await waitUntil(() => getStatusText().startsWith("Going up:") && currentScrollTop < 2000 && currentScrollTop > 0);
    fireVisibility(true);
    const statusWhileHidden = getStatusText();
    await saveBtn.click();
    const scrollsAtSave = scrollHistory.length;
    fireVisibility(false);
    for (let i = 0; i < 40; i++) await new Promise((r) => setImmediate(r));
    process.stdout.write(JSON.stringify({
      statusWhileHidden,
      statusAfterSave: getStatusText(),
      postCount,
      scrollsAfterUnhide: scrollHistory.length - scrollsAtSave,
    }));
    return;
  } else if (scenario === "hidden-moved") {
    await waitUntil(() => getStatusText().startsWith("Going up:") && currentScrollTop < 2000 && currentScrollTop > 0);
    fireVisibility(true);
    const statusWhileHidden = getStatusText();
    doMove();
    fireVisibility(false);
    const statusOnReturn = getStatusText();
    for (let i = 0; i < 40; i++) await new Promise((r) => setImmediate(r));
    process.stdout.write(JSON.stringify({
      statusWhileHidden,
      statusOnReturn,
      statusSettled: getStatusText(),
      scrollsAfterMove: scrollHistory.length - scrollsAtMove,
    }));
    return;
  } else if (scenario === "hidden-rows-wait") {
    // let 2 virtual seconds pass with no rows, then hide for 30 virtual seconds (> ROWS_WAIT_MS = 10 s)
    await waitUntil(() => vnow - startVnow >= 1800);
    fireVisibility(true);
    const statusWhileHidden = getStatusText();
    vnow += 30000;
    for (let i = 0; i < 40; i++) await new Promise((r) => setImmediate(r));
    const statusAfterLongHide = getStatusText();
    released = true;
    syncMountedRows();
    fireVisibility(false);
    await waitUntil(() => isSweepTerminal(getStatusText()));
    process.stdout.write(JSON.stringify({
      statusWhileHidden,
      statusAfterLongHide,
      statusAfterSweep: getStatusText(),
    }));
    return;
  } else if (scenario === "hidden-stop-close") {
    await waitUntil(() => getStatusText().startsWith("Going up:") && currentScrollTop < 2000 && currentScrollTop > 0);
    fireVisibility(true);
    const statusWhileHidden = getStatusText();
    const scrollsAtHide = scrollHistory.length;
    stopBtn.click();
    await waitUntil(() => getStatusText().startsWith("Stopped:"));
    const statusAfterStop = getStatusText();
    fireVisibility(false);
    for (let i = 0; i < 40; i++) await new Promise((r) => setImmediate(r));
    const scrollsAfterUnhide = scrollHistory.length;
    // hiding while idle (stopped) leaves the status alone
    fireVisibility(true);
    const statusHiddenIdle = getStatusText();
    fireVisibility(false);
    const visListenersBeforeClose = docListeners.visibilitychange.length;
    closeBtn.click();
    closeBtn.click();
    const visListenersAfterClose = docListeners.visibilitychange.length;
    process.stdout.write(JSON.stringify({
      statusWhileHidden,
      statusAfterStop,
      scrollsAtHide,
      scrollsAfterUnhide,
      statusHiddenIdle,
      visListenersBeforeClose,
      visListenersAfterClose,
      mountedAfterClose: Boolean(document.getElementById("leket-messenger-panel")),
    }));
    return;
  } else if (scenario === "hidden-during-harvest") {
    await waitUntil(() => hidDuringHarvest);
    // let harvest finish while still hidden: runSweep must pause before overwriting status or scrolling again
    for (let i = 0; i < 40; i++) await new Promise((r) => setImmediate(r));
    const statusAfterHarvestWhileHidden = getStatusText();
    const scrollsAfterHarvestWhileHidden = scrollHistory.length;
    fireVisibility(false);
    await waitUntil(() => isSweepTerminal(getStatusText()));
    process.stdout.write(JSON.stringify({
      statusAtHarvestHide,
      statusAfterHarvestWhileHidden,
      scrollsAtHarvestHide,
      scrollsAfterHarvestWhileHidden,
      statusAfterSweep: getStatusText(),
    }));
    return;
  } else if (scenario === "idle-focus-move") {
    // carried low: a conversation moved while the tab sat idle is re-checked when the window
    // regains focus (or on popstate) — no run is active to notice it otherwise. focus and
    // popstate are dispatched at WINDOW (a real browser never delivers them to document)
    await waitUntil(() => isSweepTerminal(getStatusText()));
    const statusIdle = getStatusText();
    const countsBeforeFocus = countsLineSets;
    doMove();
    fireWinEvent("focus");
    await settleTicks();
    const statusAfterFocus = getStatusText();
    const countsAfterFocus = countsLineSets;
    const announcedAfterFocus = [...statusAnnouncements];
    // Repeated idle focus while already moved must stay quiet (even if the live region was cleared)
    const liveEl = document.getElementById("leket-messenger-status-live");
    if (liveEl) liveEl.textContent = "";
    fireWinEvent("focus");
    await settleTicks();
    const statusAfterSecondFocus = getStatusText();
    const announcedAfterSecondFocus = [...statusAnnouncements];
    comeBack();
    fireWinEvent("popstate");
    await settleTicks();
    const statusAfterPopstate = getStatusText();
    const countsDeltaPopstate = countsLineSets - countsAfterFocus;
    // Returning then moving away a second time re-announces once
    doMove();
    fireWinEvent("focus");
    await settleTicks();
    const announcedAfterReturnAndMove = [...statusAnnouncements];
    process.stdout.write(JSON.stringify({
      statusIdle,
      statusAfterFocus,
      statusAfterSecondFocus,
      countsDeltaFocus: countsAfterFocus - countsBeforeFocus,
      announcedAfterFocus,
      announcedAfterSecondFocus,
      announcedAfterReturnAndMove,
      statusAfterPopstate,
      countsDeltaPopstate,
      ...liveReport(),
    }));
    return;
  } else if (scenario === "move-twice") {
    // carried low: renderCounts runs once per move, on the false→true transition, and the
    // MOVED status is set only while the panel stands
    const MOVED = "This tab moved to another conversation. Go back to the conversation this panel was opened on, or close this panel.";
    await waitUntil(() => getStatusText().startsWith("Going up:") && currentScrollTop < 2000 && currentScrollTop > 0);
    doMove();
    await waitUntil(() => getStatusText() === MOVED);
    await settleTicks();
    const countsAtMoved = countsLineSets;
    await saveBtn.click();
    const countsAfterSaveWhileMoved = countsLineSets;
    process.stdout.write(JSON.stringify({
      statusWhileMoved: getStatusText(),
      countsDeltaSaveWhileMoved: countsAfterSaveWhileMoved - countsAtMoved,
      ...liveReport(),
    }));
    return;
  } else if (scenario === "cdn-close-abort") {
    // carried low: Close aborts the stalled CDN read in flight; the run ends clean with no
    // late error, well before the read's own 5-minute deadline
    await waitUntil(() => interruptDone);
    for (let i = 0; i < 100 && cdnAborts === 0; i++) await new Promise((r) => setImmediate(r));
    await settleTicks();
    process.stdout.write(JSON.stringify({
      cdnAborts,
      elapsedMs: vnow - startVnow,
      mountedAfterClose: Boolean(document.getElementById("leket-messenger-panel")),
      announcedError: [...statusAnnouncements].some((a) => a.startsWith("ERROR")),
      statusAnnouncements: [...statusAnnouncements],
      fetchCalls,
      postCount,
      downloaded: Boolean(downloadedFile),
    }));
    return;
  } else if (scenario === "cdn-abort-keeps-source") {
    // fix 2: the move's external abort (seen through the hidden-pause resume's checkMoved)
    // must not blacklist the source — its deadline never fired, so the panel's next sweep
    // reads the same source again successfully
    await waitUntil(() => hardStallAborted);
    await settleTicks();
    // the timer map going quiet is the honest wait: at base the externally aborted read's
    // deadline is still armed and its firing (the blacklisting) empties the map; a fixed
    // build cleared the timer at the abort, so the map is already empty
    await waitUntil(() => timers.size === 0);
    comeBack();
    startBtn.click();
    await waitUntil(() => isSweepTerminal(getStatusText()));
    await settleTicks();
    await saveBtn.click();
    await settleTicks();
    process.stdout.write(JSON.stringify({
      cdnAborts,
      hardStallAborted,
      elapsedMs: vnow - startVnow,
      fetchCalls,
      export: posted ? JSON.parse(posted.data.json) : null,
    }));
    return;
  } else if (scenario === "move-back-mid-read") {
    await waitUntil(() => interruptDone);
    for (let i = 0; i < 40; i++) await new Promise((r) => setImmediate(r));
    const fetchCallsAfterMoveBack = [...fetchCalls];
    const previewFetchedBeforeRestart = fetchCallsAfterMoveBack.some((u) => u.includes("interrupt.jpg?stp="));
    // Re-running Start after returning must capture the photo at full size (not pinned at preview)
    startBtn.click();
    await waitUntil(() => isSweepTerminal(getStatusText()));
    await settleTicks();
    await saveBtn.click();
    await settleTicks();
    process.stdout.write(JSON.stringify({
      cdnAborts,
      previewFetchedBeforeRestart,
      fetchCalls,
      export: posted ? JSON.parse(posted.data.json) : null,
    }));
    return;
  } else if (isReadPhotoInterrupt) {
    await waitUntil(() => interruptDone);
    for (let i = 0; i < 40; i++) await new Promise((r) => setImmediate(r));
    if (scenario.startsWith("close-")) {
      process.stdout.write(JSON.stringify({
        mountedAfterClose: Boolean(document.getElementById("leket-messenger-panel")),
        startDisabledAtClose,
        startDisabledAfterClose: startBtn.disabled,
        bitmapCalls,
        fetchCalls,
        posted: Boolean(posted),
      }));
      return;
    }
    const statusWhileMoved = getStatusText();
    const bitmapCallsAfterMove = bitmapCalls;
    const fetchCallsAfterMove = [...fetchCalls];
    comeBack();
    await saveBtn.click();
    const exp = posted ? JSON.parse(posted.data.json) : null;
    process.stdout.write(JSON.stringify({
      statusWhileMoved,
      bitmapCalls: bitmapCallsAfterMove,
      fetchCalls: fetchCallsAfterMove,
      scrollsAfterMove: scrollHistory.length - scrollsAtMove,
      export: exp,
    }));
    return;
  } else {
    // Wait for sweep to finish, or cap at 60 virtual seconds so a termination bug fails the test's virtual-time bound assertion cleanly
    // (cdn-stall and cdn-full: one CDN read waits out its 5-minute deadline first, and
    // cdn-full a photo decode its 1-minute one)
    const capMs = scenario === "cdn-stall" || scenario === "cdn-full" ? 15 * 60000 : 60000;
    await waitUntil(() => {
      const terminal = isSweepTerminal(getStatusText());
      // TASK-70: each counts line seen while the sweep still runs
      if (!terminal) countsDuringSweep.add(getCountsText());
      return terminal || vnow - startVnow >= capMs;
    });
  }

  const statusAfterSweep = getStatusText();
  const countsAfterSweep = getCountsText();
  const controlsAfterSweep = controls();
  const elapsedMs = vnow - startVnow;
  if (!isSweepTerminal(statusAfterSweep) && !statusAfterSweep.startsWith("Stopped:")) {
    stopBtn.click();
    await waitUntil(() => isSweepTerminal(getStatusText()) || getStatusText().startsWith("Stopped:"));
  }

  // TASK-70: Start again in the same panel; the counts line read the moment Start is pressed,
  // then once that second sweep has ended (Stop is disabled again)
  let countsAtRestart = null;
  let countsAfterRestart = null;
  if (restartAfterSweep) {
    startBtn.click();
    countsAtRestart = getCountsText();
    await waitUntil(() => stopBtn.disabled === true);
    countsAfterRestart = getCountsText();
  }

  if (hintStatesCheck) {
    await saveBtn.click();
    const countsAfterSave = getCountsText();
    doMove();
    await saveBtn.click();
    const countsWhileMoved = getCountsText();
    const statusWhileMoved = getStatusText();
    comeBack();
    await saveBtn.click();
    const countsAfterReturnSave = getCountsText();
    process.stdout.write(JSON.stringify({
      countsAfterSweep,
      countsDuringSave,
      countsAfterSave,
      countsWhileMoved,
      statusWhileMoved,
      countsAfterReturnSave,
    }));
    return;
  }

  if (scenario === "pin") {
    await saveBtn.click();
    const statusAfterSave = getStatusText();
    // nothing collected, so nothing to discard: one press closes
    closeBtn.click();
    process.stdout.write(JSON.stringify({
      controlsAfterSweep,
      closedAtOnce: !document.getElementById("leket-messenger-panel"),
      statusAfterSweep,
      statusAfterSave,
      elapsedMs,
      nonPanelClicks,
      posted: Boolean(posted),
      downloaded: Boolean(downloadedFile),
      ...liveReport(),
    }));
    return;
  }

  const saveStartedAt = vnow;
  await saveBtn.click();
  const saveElapsedMs = vnow - saveStartedAt;
  const collectorBlobSlices = [...blobSlices];

  let fallbackExport = null;
  if (downloadedFile) {
    const linkEl = createdElements.find((e) => e.tag === "a" && e.download === downloadedFile);
    if (linkEl && linkEl.href && linkEl.href._blob) {
      const text = await linkEl.href._blob.text();
      fallbackExport = JSON.parse(text);
    }
  }

  let postedOut = null;
  if (posted) {
    const filesMeta = [];
    for (const f of posted.data.files || []) {
      const buf = await f.blob.slice(0, 12).arrayBuffer();
      const bytes = new Uint8Array(buf);
      filesMeta.push({
        name: f.name,
        size: f.blob.size,
        type: f.blob.type,
        isBlob: f.blob instanceof Blob,
        sameBlobInstance: fetchedBlobs.has(f.blob),
        head: [...bytes.subarray(0, 12)],
      });
    }
    postedOut = {
      type: posted.data.type,
      file: posted.data.file,
      origin: posted.origin,
      files: filesMeta,
    };
  }

  // let timers still pending after Save (the fallback's delayed object-URL revoke) run
  for (let i = 0; i < 100 && timers.size > 0; i++) await new Promise((r) => setImmediate(r));

  const exp = fallbackExport || (posted ? JSON.parse(posted.data.json) : null);
  const file = downloadedFile || (posted ? posted.data.file : null);
  const statusAfterSave = getStatusText();
  const heading = getPanelDivs()[0].textContent;
  // after the Save: Close's words, then whether one press closed the panel
  const closeAfterSave = closeBtn.textContent;
  closeBtn.click();
  const closedAtOnceAfterSave = !document.getElementById("leket-messenger-panel");

  process.stdout.write(JSON.stringify({
    file,
    export: exp,
    posted: postedOut,
    postCount,
    downloaded: Boolean(downloadedFile),
    revokedUrlsCount: revokedUrls.length,
    statusAfterSweep,
    statusAfterStop,
    statusAfterSave,
    controlsAtLaunch,
    controlsAfterStart,
    controlsAfterSweep,
    closeAfterSave,
    closedAtOnceAfterSave,
    countsAfterSweep,
    countsDuringSweep: [...countsDuringSweep],
    countsAtRestart,
    countsAfterRestart,
    elapsedMs,
    scrollHistory,
    panelCount,
    fetchCalls,
    cdnFetchOpts,
    cdnAborts,
    lateBitmaps,
    lateBitmapCloses,
    fullBlobArrayBufferCalls,
    blobSlices: collectorBlobSlices,
    nonPanelClicks,
    saveElapsedMs,
    heading,
    fiberReads,
    textWalks,
    rowVisits: Object.fromEntries(rowSpecs.map((r) => [r.id, r.visits])),
    ...liveReport(),
  }));
})();
