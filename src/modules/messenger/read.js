// Pure helpers for Leket's Messenger module: 64-bit integer and timestamp decoding,
// message normalization, media file naming, and Markdown rendering.
// Runs unchanged as a classic script in the page's MAIN world (before collector.js),
// in the Messenger export tab via <script>, and under node:vm in tests.
(() => {
  const KIND_BITS = new Map([
    [1n, "text"],
    [2n, "media"],
    [128n, "emoji"],
    [1024n, "link"],
    [4096n, "sticker"],
    [16384n, "sticker"],
  ]);

  const MIME_EXT = {
    "image/jpeg": "jpg",
    "image/jpg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
    "image/gif": "gif",
    "image/avif": "avif",
    "image/heic": "heic",
    "image/heif": "heif",
    "video/mp4": "mp4",
    "video/webm": "webm",
    "video/quicktime": "mov",
    "video/mov": "mov",
  };

  const NBSP = String.fromCharCode(0xa0);

  function i64(x) {
    try {
      if (Array.isArray(x) && x.length === 2 && typeof x[0] === "number" && typeof x[1] === "number") {
        return (BigInt(x[0]) << 32n) + BigInt(x[1] >>> 0);
      }
      if (typeof x === "bigint") return x;
      if (typeof x === "number" || (typeof x === "string" && x.trim() !== "")) {
        return BigInt(x);
      }
    } catch {
      return null;
    }
    return null;
  }

  // A zero or negative timestamp means the field was missing, not 1970.
  function toIso(ts) {
    const n = i64(ts);
    if (n === null || n <= 0n) return null;
    const d = new Date(Number(n));
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }

  function contentKinds(bits) {
    const raw = i64(bits);
    if (raw === null || raw === 0n) return [];
    const out = [];
    // A negative plain number is a signed 32-bit word (bit 31 set), as `[0, n]` is unsigned.
    let rem = raw < 0n ? BigInt.asUintN(32, raw) : raw;
    let bit = 1n;
    while (rem > 0n) {
      if (rem & 1n) {
        const label = KIND_BITS.get(bit) || `other:${bit}`;
        if (!out.includes(label)) out.push(label);
      }
      rem >>= 1n;
      bit <<= 1n;
    }
    return out;
  }

  // A thread migrated to end-to-end encryption can keep each text in the message store as
  // ciphertext wrapped in two copies of one `<digits>##<digits>` tag; only the page's text
  // component holds the words the screen shows. The base64 body may or may not end in `=`.
  const CIPHER_RE = /^(\d+##\d+)AQ[A-Za-z0-9+/]+={0,2}\1$/;
  // judged on the string a save would write, so nothing that prints as ciphertext gets through
  function isCipherText(s) {
    return s != null && CIPHER_RE.test(String(s));
  }

  // renderedText: the text the row's own text component was given, read by the collector
  // when the store's text is ciphertext. Ciphertext itself is never kept: an unreadable
  // text or reply quote is null (a reply quote stays as { text: null } so the reply shows).
  function normalize(message, senderName = null, outgoing = null, renderedText = null) {
    if (!message || typeof message !== "object") return null;
    const sid = i64(message.senderId);
    const fields = [message.replyMessageText, message.replySnippet].filter((r) => r != null);
    const replies = fields.filter((r) => !isCipherText(r)).map(String);
    // a non-empty plain field beats an empty one, whichever field holds it; beside an
    // encrypted field an empty plain one says nothing, so the quote stays unread (null)
    const sealed = replies.length < fields.length;
    const replyText = fields.length ? (replies.find((r) => r.trim() !== "") ?? (sealed ? null : replies[0])) : undefined;
    const edits = Array.isArray(message.editCount) ? i64(message.editCount) : message.editCount;
    const stored = message.text != null ? String(message.text) : null;
    const text = isCipherText(message.text)
      ? (typeof renderedText === "string" && !isCipherText(renderedText) ? renderedText : null)
      : stored;
    const time = toIso(message.timestampMs);
    const kinds = contentKinds(message.displayedContentTypes);
    // the id types the store uses: a plain string, or the [hi, lo] word pair (a [0, 0]
    // pair is zero, not a CTA), numbers and bigints. Anything undecodable counts as no CTA
    const hasAdminCta = (v) => (typeof v === "string" ? v.trim() !== "" : (i64(v) ?? 0n) > 0n);
    const admin = message.isAdminMessage === true || hasAdminCta(message.adminMsgCtaId) || hasAdminCta(message.adminMsgCtaType);
    const out = {
      id: message.messageId != null ? String(message.messageId) : null,
      time,
      sender_id: sid !== null ? sid.toString() : null,
      sender: senderName ?? null,
      outgoing: typeof outgoing === "boolean" ? outgoing : null,
      text,
      unsent: Boolean(message.isUnsent),
      edited: Boolean(edits && Number(edits) > 0),
      admin,
      reply_to: replyText !== undefined ? { text: replyText } : null,
      kinds,
      link: null,
      media: [],
    };
    // TASK-78: a message Leket can't explain (a kind it doesn't know, no kind at all, or a
    // row with no time other than a senderless admin notice) keeps the NAMES of the store
    // fields that held a value, never the values, so a later save shows where the missing
    // part lives. Every key is kept, not an allowlist: finding fields Leket doesn't know is
    // the point, and the save already holds the text. The collector unions the names over
    // every such read of the row (a read history, not a snapshot), so a row later read whole
    // keeps the names from its partial reads.
    if ((!time && !isSenderlessAdmin(out)) || !kinds.length || kinds.some((k) => k.startsWith("other:"))) {
      out.raw_fields = Object.keys(message).filter((k) => message[k] != null).sort();
    }
    return out;
  }

  function safePart(s, max = 40) {
    const cleaned = [...String(s ?? "")
      .replace(/[^\p{L}\p{N}._-]+/gu, "_")
      .replace(/_+/g, "_")
      .replace(/^\.+/, "")]
      .slice(0, max)
      .join("");
    return cleaned || "x";
  }

  // Always passes validMediaName below.
  function mediaName(day, messageId, n, mime) {
    const baseMime = String(mime ?? "").split(";")[0].trim().toLowerCase();
    const ext = Object.hasOwn(MIME_EXT, baseMime) ? MIME_EXT[baseMime] : "bin";
    const idx = Number.isSafeInteger(n) && n >= 0 ? n : 0;
    return safePart(`${safePart(day, 10)}_${safePart(messageId)}_${idx}.${ext}`, 120);
  }

  // The export page's checks on names that come from the page world: a media file name
  // becomes a zip entry under messenger-media/, so no separator, no leading dot, no "..".
  const MEDIA_NAME_RE = /^[\p{L}\p{N}._-]{1,120}$/u;
  function validMediaName(name) {
    return typeof name === "string" && !name.startsWith(".") && MEDIA_NAME_RE.test(name);
  }

  const SAVE_NAME_RE = /^messenger-[\p{L}\p{N}._-]{1,60}-\d{1,25}\.json$/u;
  function validSaveName(file) {
    return typeof file === "string" && SAVE_NAME_RE.test(file) ? file : "messenger-export.json";
  }

  // Inline: every character CommonMark could read as markup is backslash-escaped,
  // so the rendered text matches what was sent.
  function escapeInline(s) {
    return String(s).replace(/[\\`*_[\]<>~|&]/g, "\\$&");
  }

  // Block: leading spaces become no-break spaces (4+ spaces would open a code block),
  // then a line-start marker gets a backslash. CommonMark escapes only ASCII punctuation,
  // so an ordered-list marker is broken before its "." or ")".
  function escapeLine(line) {
    const [, indent, rest] = /^([ \t]*)(.*)$/s.exec(escapeInline(line));
    const lead = indent.replace(/\t/g, "    ").replace(/ /g, NBSP);
    if (/^[#>\-+=:]/.test(rest)) return `${lead}\\${rest}`;
    return lead + rest.replace(/^(\d+)([.)])/, "$1\\$2");
  }

  // Consecutive lines in one paragraph, joined with backslash hard breaks; a blank line
  // in the source starts a new paragraph.
  function paragraphs(text, prefix = "") {
    const blocks = [];
    let cur = [];
    // a lone \r ends a line too, as it does for a CommonMark reader
    for (const ln of String(text).split(/\r\n|\r|\n/)) {
      if (ln.trim() === "") {
        if (cur.length) blocks.push(cur);
        cur = [];
      } else {
        cur.push(prefix + escapeLine(ln));
      }
    }
    if (cur.length) blocks.push(cur);
    return blocks.map((b) => b.join("\\\n")).join(prefix ? `\n${prefix.trimEnd()}\n` : "\n\n");
  }

  function oneLine(s) {
    return String(s ?? "").replace(/\s+/g, " ").trim();
  }

  // A system/encryption notice carries admin: true, no sender name, and no participant id
  // (null or "0"). An admin-flagged participant row whose name and id have not hydrated
  // yet also reads as senderless here; if its text was read before the id arrived, the
  // collector treats it as read and it saves with a null id and a null name. The
  // collector's isNotice reads this predicate too, so such a row sits out of the group
  // count as well — for a null id that exclusion happens anyway; for a "0" id this is
  // what excludes it (review #374).
  function isSenderlessAdmin(m) {
    const sid = m && m.sender_id != null ? String(m.sender_id) : null;
    return Boolean(m && m.admin === true && !oneLine(m.sender) && (sid === null || sid === "0"));
  }

  // An angle-bracket link destination ends at a space or `>`, and a `\` in it escapes.
  function safeHref(href) {
    return String(href).replace(/[\s<>\\]/g, (c) => encodeURIComponent(c));
  }

  function makeFormatter(tz) {
    const opts = {
      year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    };
    try {
      return new Intl.DateTimeFormat("en-US", { ...opts, timeZone: tz });
    } catch {
      return new Intl.DateTimeFormat("en-US", { ...opts, timeZone: "UTC" });
    }
  }

  // How the save's last sweep ended (sweep_ended), in words. "done" has none: it is the
  // one ending that isn't a problem.
  const SWEEP_ENDED = {
    stalled: "The collection stalled.",
    stopped: "The collection was stopped.",
    error: "The collection ended in an error.",
    "no-messages": "The last collection run found no messages showing.",
  };
  // What a save may lack because of how its collection went, as one line for the panel, the
  // Markdown header and the export tab; null only when the save says both that the start of
  // the conversation was seen (reached_start true) and that its last sweep finished
  // (sweep_ended "done"). A save from before these fields has neither, so it can't be
  // called whole: it gets the line that says so. A save from anywhere is untrusted: only a
  // real true or false counts for reached_start, and only the words above for sweep_ended.
  function sweepNote(exp) {
    const save = exp && typeof exp === "object" ? exp : {};
    const reached = save.reached_start;
    if (reached !== true && reached !== false) {
      return "This save does not say whether the start of the conversation was reached: older messages may be missing.";
    }
    const ended = typeof save.sweep_ended === "string" ? save.sweep_ended : null;
    const how = ended !== null && Object.prototype.hasOwnProperty.call(SWEEP_ENDED, ended) ? SWEEP_ENDED[ended] : null;
    if (!reached) return `${how ? `${how} ` : ""}The start of the conversation was not reached: older messages may be missing.`;
    if (ended === "done") return null;
    return `${how || "The collection did not finish."} The start of the conversation was reached, but some messages may be missing.`;
  }

  // The group warning in words, for a save the collector marked group_warning: true (more
  // than two people wrote in it); null for any other value. The panel, the Markdown header
  // and the export tab all use this one sentence.
  function groupNote(exp) {
    return exp && typeof exp === "object" && exp.group_warning === true
      ? "This looks like a group conversation; groups aren't checked yet."
      : null;
  }

  // Both, as the Markdown's header and the export tab's last line show them: the start not
  // reached or a sweep cut short first, then the group; an empty list when there is neither.
  // Fixed words, so nothing in them needs escaping.
  function saveNotes(exp) {
    return [sweepNote(exp), groupNote(exp)].filter(Boolean);
  }

  function renderMarkdown(exp, { timeZone } = {}) {
    const fmt = makeFormatter(timeZone || (exp && exp.time_zone) || "UTC");
    const stampOf = (iso) => {
      if (iso == null) return null;
      const d = new Date(iso);
      if (Number.isNaN(d.getTime())) return null;
      const parts = {};
      for (const p of fmt.formatToParts(d)) parts[p.type] = p.value;
      return { ms: d.getTime(), day: `${parts.year}-${parts.month}-${parts.day}`, hhmm: `${parts.hour}:${parts.minute}` };
    };

    // a save from anywhere is untrusted: only an array's object entries are messages
    const messages = (exp && Array.isArray(exp.messages) ? exp.messages : []).filter((m) => m && typeof m === "object");
    const missing = new Map();
    for (const x of (exp && exp.media_not_captured) || []) {
      if (!x || x.message_id == null) continue;
      const list = missing.get(x.message_id) || [];
      list.push(x);
      missing.set(x.message_id, list);
    }
    // message id -> the parts ("text", "reply") whose words the save could not read
    const unread = new Map();
    for (const x of (exp && Array.isArray(exp.text_not_read) ? exp.text_not_read : [])) {
      if (!x || x.message_id == null) continue;
      const parts = unread.get(x.message_id) || new Set();
      parts.add(x.part);
      unread.set(x.message_id, parts);
    }
    const dated = [];
    const undated = [];
    for (const m of messages) {
      const st = stampOf(m.time);
      if (st) dated.push({ m, ...st });
      else undated.push(m);
    }
    dated.sort((a, b) => a.ms - b.ms || String(a.m.id).localeCompare(String(b.m.id)));

    const firstDate = dated.length ? dated[0].day : "(no date)";
    const lastDate = dated.length ? dated[dated.length - 1].day : "(no date)";
    const count = exp && exp.count != null ? exp.count : messages.length;
    const title = oneLine(exp && exp.title) || "Messenger conversation";
    const meta = [
      exp && exp.host ? exp.host : "messenger",
      exp && exp.thread_id != null ? `thread ${exp.thread_id}` : null,
      plural(count, "message"),
      `${firstDate} – ${lastDate}`,
      exp && exp.saved_at ? `saved ${exp.saved_at}` : null,
    ].filter(Boolean).map(oneLine).join(" · ");

    const out = [`# ${escapeInline(title).replace(/#/g, "\\#")}`, escapeLine(meta)];
    // a save that stopped short of the start, or whose last sweep did not finish, says so
    // before anything else; so does a group, which is saved but unchecked
    out.push(...saveNotes(exp));
    // photos kept at preview size because a full-size decode stalled (counted among the
    // photos shown, so an unsent message's are not): a later save may get them at full size
    const stalledPhotos = messages
      .filter((m) => !m.unsent && Array.isArray(m.media))
      .reduce((n, m) => n + m.media.filter((med) => med && med.kind !== "video" && med.full_size_stalled === true).length, 0);
    if (stalledPhotos) {
      out.push(`${plural(stalledPhotos, "photo")} kept at preview size after a slow decode: saving the conversation again may get them at full size.`);
    }

    const renderMessage = (m, hhmm) => {
      const systemNotice = isSenderlessAdmin(m);
      const name = systemNotice ? "Messenger" : oneLine(m.sender) || oneLine(m.sender_id) || "unknown";
      const label = `${escapeInline(name)}${m.outgoing === true && !systemNotice ? " (you)" : ""}`;
      const blocks = [`**${label}**${hhmm ? ` ${hhmm}` : ""}`];
      const unreadParts = unread.get(m.id) || new Set();
      if (m.reply_to && m.reply_to.text != null && String(m.reply_to.text).trim() !== "") {
        blocks.push(paragraphs(m.reply_to.text, "> "));
      } else if (unreadParts.has("reply")) {
        blocks.push("> [quoted message, could not be read]");
      }
      if (m.text != null && String(m.text).trim() !== "") blocks.push(paragraphs(m.text));
      else if (unreadParts.has("text")) blocks.push("[text, could not be read]");

      const notes = [];
      if (m.unsent) notes.push("[unsent]");
      else {
        const media = m.media || [];
        for (const med of media) {
          if (med.kind === "video") {
            const secs = Number.isFinite(med.duration_s) ? `, ${Math.round(med.duration_s)} s` : "";
            notes.push(`[video${secs}](messenger-media/${med.file})`);
          } else {
            // a photo kept at preview size says so, and why the full-size copy is missing
            const preview = med.full_size === false
              ? ` (preview size: ${escapeInline(oneLine(med.full_size_missing) || "no reason recorded")})`
              : "";
            notes.push(`![photo](messenger-media/${med.file})${preview}`);
          }
        }
        const kinds = m.kinds || [];
        const lost = missing.get(m.id) || [];
        for (const x of lost) notes.push(`[${x.kind === "video" ? "video" : "photo"}, not captured]`);
        if (!lost.length && !media.length && kinds.includes("media")) {
          notes.push(`[${kinds.includes("video") ? "video" : "photo"}, not captured]`);
        }
        if (kinds.includes("sticker")) notes.push("[sticker]");
        // only a web link renders as one: javascript:, data: and the like are dropped
        if (typeof m.link === "string" && /^https?:\/\//i.test(m.link)) notes.push(`[link preview](<${safeHref(m.link)}>)`);
        // TASK-78: a message with nothing left to show still says it was there, and what
        // Leket knows of it, instead of a bare name and time. A whitespace-only text is text
        // the sender sent, so it gets no placeholder (it renders as nothing, on purpose).
        if (blocks.length === 1 && !notes.length && (m.text == null || m.text === "")) {
          const unknown = kinds.filter((k) => /^other:\d+$/.test(k)).map((k) => k.slice(6));
          if (typeof m.link === "string" && m.link !== "") notes.push("[link, not shown]");
          else if (kinds.includes("link")) notes.push("[link, not captured]");
          else notes.push(`[an item Leket can't show yet${unknown.length ? ` (kind ${unknown.join(", ")})` : ""}]`);
        }
      }
      if (notes.length) blocks.push(notes.join("\\\n"));
      out.push(blocks.join("\n\n"));
    };

    let lastDay = null;
    for (const { m, day, hhmm } of dated) {
      if (day !== lastDay) {
        out.push(`## ${day}`);
        lastDay = day;
      }
      renderMessage(m, hhmm);
    }

    if (undated.length) {
      out.push("## (no date)");
      for (const m of undated) renderMessage(m, "");
    }

    return `${out.join("\n\n")}\n`;
  }

  // What stayed encrypted, by part: a message's own text, or the quote of the message it
  // replies to (TASK-50). The collector always writes a part; any entry without "reply"
  // counts as a text, as every entry did before. A null or non-object entry is no message
  // and isn't counted.
  function unreadParts(list) {
    let texts = 0;
    let quotes = 0;
    for (const x of Array.isArray(list) ? list : []) {
      if (!x || typeof x !== "object") continue;
      if (x.part === "reply") quotes++;
      else texts++;
    }
    return { texts, quotes };
  }
  // "1 photo", "3 photos": a numeric count with its noun in the right number (TASK-63).
  // The plural is the noun plus "s"; pass `many` for any other ("child", "children"). A
  // page script can't import, so this copies src/lib/plural.js (a test pins the two alike).
  function plural(n, one, many = `${one}s`) {
    return `${n} ${Number(n) === 1 ? one : many}`;
  }
  // "7 texts and 1 quoted message", "" for none; `verb` adds "was"/"were" for the total.
  // null reads as no counts, like undefined.
  function unreadPhrase(counts, verb = false) {
    const { texts = 0, quotes = 0 } = counts || {};
    const parts = [];
    if (texts) parts.push(plural(texts, "text"));
    if (quotes) parts.push(plural(quotes, "quoted message"));
    if (!parts.length) return "";
    return verb ? `${parts.join(" and ")} ${texts + quotes === 1 ? "was" : "were"}` : parts.join(" and ");
  }

  // The export page's count of texts saved as "could not be read" (an older save has no list).
  function unreadCountText(exp) {
    const phrase = unreadPhrase(unreadParts(exp && exp.text_not_read));
    return phrase ? `, ${phrase} still encrypted (marked "could not be read")` : "";
  }

  const api = { i64, toIso, contentKinds, isCipherText, isSenderlessAdmin, unreadParts, plural, unreadPhrase, unreadCountText, normalize, sweepNote, groupNote, saveNotes, renderMarkdown, safePart, mediaName, validMediaName, validSaveName };
  globalThis.LeketMessengerRead = api;
  if (typeof module === "object" && module) module.exports = api;
})();
