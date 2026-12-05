// `leket convert claude-code`: Claude Code session transcripts (one JSONL file per session,
// as Claude Code keeps them under ~/.claude/projects/<folder>/) → one Markdown file per
// session holding what the person typed and what they were shown:
//
//   - their prompts (records with turnOrigin "human"; other prompts, such as a scheduled
//     task's, a headless run's or a background task's notice, end the reply before them but
//     aren't shown), with <system-reminder> blocks taken out; not a compaction's summary
//     (isCompactSummary), though it is recorded as theirs
//   - each reply's text, except text written before a tool call, which was never shown as
//     a reply (the next text replaces it)
//   - each AskUserQuestion: the question and its options, then their answers
//   - not tool calls, their output, or subagents' records (isSidechain)
//
//   # Title
//
//   Claude Code session `id`, YYYY-MM-DD HH:MM to …; N messages. Source: `file.jsonl`.
//
//   ## User · YYYY-MM-DD HH:MM
//
//   the text
//
// A port of a private converter's turns(), as it was; the deliberate differences:
//   - every line is parsed (the original skipped lines on raw-text tests that assume
//     compact JSON), and a record of an unexpected shape is passed over, not fatal
//   - an answer recorded as a list of blocks is its text blocks joined (the original
//     printed Python's repr of the list); a string assistant content counts as one text block
//   - a question answered with several choices (multiSelect) lists them joined by ", "
//     (the original printed Python's repr of the list)
//
// Also: planSegments() writes only the stretches a segments list names (--segments),
// redact() replaces listed names, given only as hashes (--redact), and renderIndex() writes
// the header an index builder reads (--index-header).
//
// Pure: no file access. Feed a session's lines to turns() one at a time (a transcript can
// be larger than one string can hold); bin/leket.js reads the files and writes what plan()
// returns.
import { codeSpan, oneLineText } from "../lib/html-md.js";
import { shown } from "../lib/shown.js";
import { NOT_A_FOLDER, PYSPACE, badFolder, pyStrip, safeTitle, word } from "./common.js";

const REMINDER = new RegExp(`<system-reminder>[^]*?</system-reminder>[${PYSPACE}]*`, "g");
// a word, for --redact: letters, digits and the combining marks on them (so a decomposed
// accent doesn't split a name, while underscores split path and identifier parts as hyphens
// do); two words make a pair across whitespace, one hyphen (ASCII, U+2010 or U+2011) or one
// underscore. FULL_WORD keeps underscores inside a token so existing redact entries hashed
// with underscores (e.g. a handle like "a_b_c") still match too.
const WORD = /[\p{L}\p{N}][\p{L}\p{M}\p{N}]*/gu;
const FULL_WORD = /[\p{L}\p{N}_][\p{L}\p{M}\p{N}_]*/gu;
const GAP = new RegExp(`^(?:[${PYSPACE}]+|[-_${String.fromCharCode(0x2010, 0x2011)}])$`);
const nameKey = (w) => w.normalize("NFC").toLowerCase();
const obj = (x) => (x && typeof x === "object" && !Array.isArray(x) ? x : null);
const str = (x) => (typeof x === "string" ? x : "");
// a session's id and source as the header lists them: one for a session, several (a
// --segments chat's) as they were listed
const idsOf = (s) => s.ids ?? [s.id];
const sourcesOf = (s) => s.sources ?? [s.source];
// a --segments bound → its epoch ms, or NaN unless it is an ISO date and time with a Z or an
// offset (a bare time would be read in the machine's own zone), at most milliseconds (finer
// digits would be cut off unseen) and a real date and time (Date.parse would roll 02-30 over
// to 03-01, and take 24:00)
const BOUND = /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/i;
const instant = (x) => {
  const m = BOUND.exec(str(x));
  const day = m ? Date.parse(`${m[1]}T00:00:00Z`) : NaN;
  if (Number.isNaN(day) || new Date(day).toISOString().slice(0, 10) !== m[1]) return NaN;
  return Date.parse(x);
};

// A session's turns, from its lines in order: feed(line) each, then end() →
// { turns: [{ at, role: "user" | "assistant", answer?, text }], title, sessionId, unparsed,
// origins }. at is the record's own timestamp, as written (UTC ISO 8601); answer is true on
// the person's answer to a question; text is Markdown as the original wrote it. title: the session's last custom-title record (its name in
// Claude Code), "" if none. unparsed: lines that aren't JSON (a live transcript's last line
// can be half-written). origins: how many prompt records had a turnOrigin field at all (an
// older transcript has none, so none of its prompts can be told to be the person's).
export function turns() {
  const out = [];
  let pending = []; // [at, text]: reply text not yet followed by a tool call
  const asked = new Map(); // AskUserQuestion call id → its questions' text (a Set)
  let title = "", sessionId = "", unparsed = 0, origins = 0;
  const flush = () => {
    if (pending.length) out.push({ at: pending[0][0], role: "assistant", text: pending.map(([, t]) => t).join("\n\n") });
    pending = [];
  };
  const feed = (line) => {
    if (!pyStrip(line)) return;
    let d;
    try { d = JSON.parse(line); } catch { unparsed++; return; }
    if (!obj(d)) return;
    if (d.type === "custom-title" && typeof d.customTitle === "string") title = d.customTitle;
    if (!sessionId && typeof d.sessionId === "string") sessionId = pyStrip(d.sessionId);
    if (d.isSidechain || (d.type !== "user" && d.type !== "assistant")) return;
    const when = str(d.timestamp);
    let content = obj(d.message)?.content;
    if (d.type === "assistant") {
      if (typeof content === "string") content = [{ type: "text", text: content }];
      if (!Array.isArray(content)) return;
      for (const b of content.filter(obj)) {
        if (b.type === "text" && pyStrip(str(b.text))) pending.push([when, pyStrip(b.text)]);
        else if (b.type === "tool_use" && b.name === "AskUserQuestion") {
          const qs = Array.isArray(obj(b.input)?.questions) ? b.input.questions.filter(obj) : [];
          for (const q of qs) {
            const opts = (Array.isArray(q.options) ? q.options.filter(obj) : [])
              .map((o) => `- ${str(o.label)}: ${str(o.description)}`).join("\n");
            pending.push([when, `**Question:** ${str(q.question)}\n\n${opts}`]);
          }
          flush();
          if (typeof b.id === "string") asked.set(b.id, new Set(qs.map((q) => str(q.question))));
        } else if (b.type === "tool_use") pending = [];
      }
      return;
    }
    if (Array.isArray(content) && content.some((b) => obj(b)?.type === "tool_result")) {
      // the record's toolUseResult answers one question call: the call that asked a question
      // its answers name (they are keyed by the question's text), else the record's first
      // asked call; any other asked call's result in the record is its own text
      const answers = obj(obj(d.toolUseResult)?.answers);
      const keys = answers ? Object.keys(answers) : [];
      const results = content.filter((b) => obj(b) && asked.has(b.tool_use_id));
      const owner = results.find((b) => keys.some((k) => asked.get(b.tool_use_id).has(k))) || results[0];
      for (const b of results) {
        const own = b === owner && keys.length;
        const text = own
          ? Object.entries(answers).map(([q, a]) => `${q} → **${Array.isArray(a) ? a.map(String).join(", ") : String(a)}**`).join("\n")
          : typeof b.content === "string" ? b.content
            : Array.isArray(b.content) ? b.content.filter((x) => obj(x)?.type === "text").map((x) => str(x.text)).join("\n\n")
              : String(b.content ?? "None");
        out.push({ at: when, role: "user", answer: true, text: `*(answering the question)*\n\n${text}` });
      }
      return; // a tool's output neither ends the reply nor is shown
    }
    flush(); // a new prompt, theirs or not, ends the reply before it
    if ("turnOrigin" in d) origins++;
    // a compaction's summary of the session so far is written as a prompt of the person's
    // (turnOrigin "human"), but nobody typed it
    if (d.turnOrigin !== "human" || d.isCompactSummary === true) return;
    if (Array.isArray(content)) content = content.filter((b) => obj(b)?.type === "text").map((b) => str(b.text)).join("\n\n");
    const text = pyStrip(str(content).replace(REMINDER, ""));
    if (text) out.push({ at: when, role: "user", text });
  };
  const end = () => { flush(); return { turns: out, title, sessionId, unparsed, origins }; };
  return { feed, end };
}

// An ISO 8601 time → "YYYY-MM-DD HH:MM" in timeZone; "" for none
export function minute(at, timeZone = "UTC") {
  const t = Date.parse(str(at));
  if (Number.isNaN(t)) return "";
  const f = new Intl.DateTimeFormat("en-US", {
    timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
  });
  const p = Object.fromEntries(f.formatToParts(new Date(t)).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
}

const SPACES = new RegExp(`[${PYSPACE}]+`, "g");

// one line, at most 60 characters (code points, so an emoji is never cut in half), cut at a
// word where it can be
function firstLine(text) {
  const s = pyStrip(text.replace(SPACES, " "));
  const cps = [...s];
  if (cps.length <= 60) return s;
  const cut = cps.slice(0, 60).join("");
  const space = cut.lastIndexOf(" ");
  return `${space > 30 ? cut.slice(0, space) : cut}…`;
}

// A session's title: its name in Claude Code, else the start of the first prompt
export function titleOf(session) {
  const named = pyStrip(session.title.replace(/[\r\n]+/g, " "));
  if (named) return named;
  const first = session.turns.find((t) => t.role === "user" && !t.answer);
  return (first && firstLine(first.text)) || "Untitled session";
}

// One session ({ id, source, ...end()'s result }) → Markdown. A chat from several sessions
// (--segments) carries ids and sources instead, each listed in code, joined by ", ".
export function render(session, { user = "User", assistant = "Claude", timeZone = "UTC" } = {}) {
  const ts = session.turns;
  const first = minute(ts[0]?.at, timeZone), last = minute(ts.at(-1)?.at, timeZone);
  const span = first || last ? `${first || "undated"} to ${last || "undated"}` : "undated";
  const ids = idsOf(session), sources = sourcesOf(session);
  const lines = [
    `# ${oneLineText(titleOf(session))}`,
    "",
    `Claude Code ${ids.length > 1 ? "sessions" : "session"} ${ids.map((i) => codeSpan(i) || "(no id)").join(", ")}, ${span}; ${word(ts.length, "message")}. Source: ${sources.map((x) => codeSpan(x) || "(unnamed)").join(", ")}.`,
    "",
  ];
  for (const t of ts) lines.push(`## ${oneLineText(t.role === "user" ? user : assistant)} · ${minute(t.at, timeZone) || "undated"}`, "", t.text, "");
  return lines.join("\n");
}

// One session (or segments chat) → the Markdown an index builder reads (--index-header): a
// "Source: Claude Code" line, Created and Updated as the turns' own UTC times as written,
// Messages, then each turn as "### label · time" and its text. Times are not zoned.
export function renderIndex(session, { user = "User", assistant = "Claude" } = {}) {
  const ts = session.turns;
  const ids = idsOf(session), sources = sourcesOf(session);
  const header = [
    `# ${oneLineText(titleOf(session))}`,
    "",
    `Source: Claude Code ${ids.length > 1 ? "sessions" : "session"} ${ids.map((i) => codeSpan(i) || "(no id)").join(", ")}, from ${sources.map((x) => codeSpan(x) || "(unnamed)").join(", ")}`,
    `Created: ${ts[0]?.at ?? ""}`,
    `Updated: ${ts.at(-1)?.at ?? ""}`,
    `Messages: ${ts.length}`,
  ].join("\n");
  const blocks = ts.map((t) => `### ${oneLineText(t.role === "user" ? user : assistant)} · ${t.at ?? ""}\n${t.text}`);
  return [header, ...blocks].join("\n\n") + "\n";
}

// Redacts names (--redact) from a text: each word (WORD) is hashed (NFC, lowercased) and a
// listed one becomes "[old name]", as is a listed two-word name whose words are
// separated by whitespace, one hyphen (ASCII, U+2010 or U+2011) or one underscore;
// underscore-joined runs (FULL_WORD) are also checked so existing entries hashed with
// underscores still match.
//
// hashes: a Map or Set of the SHA-256 hex digests of the lowercased names and phrases
// (one ASCII space between two words); digest(string) → their hex. A pair takes
// precedence over its first word alone.
// Ported from a private converter's redact(), with deliberate differences, each closing a
// leak: overlapping matches merge into one "[old name]" (in "A B C" with "A B" and "B C"
// both listed, all three words go; the original left "C" showing), a decomposed accent stays
// inside its word, and a hyphen or underscore joins a pair.
export function redact(text, hashes, digest) {
  const spans = [];
  const scan = (re, onlyWith) => {
    const words = [...text.matchAll(re)];
    for (let i = 0; i < words.length; i++) {
      const m = words[i], next = words[i + 1];
      if (next && GAP.test(text.slice(m.index + m[0].length, next.index))) {
        if ((!onlyWith || m[0].includes(onlyWith) || next[0].includes(onlyWith))
          && hashes.has(digest(`${nameKey(m[0])} ${nameKey(next[0])}`))) {
          spans.push([m.index, next.index + next[0].length]);
          continue;
        }
      }
      if ((!onlyWith || m[0].includes(onlyWith)) && hashes.has(digest(nameKey(m[0])))) {
        spans.push([m.index, m.index + m[0].length]);
      }
    }
  };
  scan(WORD);
  if (text.includes("_")) scan(FULL_WORD, "_");
  spans.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const kept = [];
  for (const s of spans) {
    const last = kept.at(-1);
    if (last && s[0] < last[1]) last[1] = Math.max(last[1], s[1]); else kept.push([...s]);
  }
  let out = text;
  for (const [start, end] of kept.reverse()) out = `${out.slice(0, start)}[old name]${out.slice(end)}`;
  return out;
}

// A session's displayed id under --redact: a transcript's own sessionId stays untouched (and
// --segments rows match the raw id), while a filename-derived fallback id (when no record
// carried a sessionId) is redacted like the source path it came from.
const redactId = (s, redaction) => (redaction && !pyStrip(str(s.sessionId)) ? redact(str(s.id), redaction.hashes, redaction.digest) : s.id);

// A session with its title, turns, source path and any filename-derived id redacted (names
// are replaced before anything is named or rendered from it; a folder named "first-last" or
// "first_last" matches as a pair).
const redactSession = (s, redaction) => ({
  ...s,
  id: redactId(s, redaction),
  title: redact(s.title, redaction.hashes, redaction.digest),
  source: redact(str(s.source), redaction.hashes, redaction.digest),
  turns: s.turns.map((t) => ({ ...t, text: redact(t.text, redaction.hashes, redaction.digest) })),
});

// Sessions → { files: [{ name, text, id }], stats }. A session with no prompt or answer from
// the person is left out, its replies too (counted apart: no prompt typed by a person, such
// as a scheduled run's, or a transcript too old to tell whose its prompts are). File names:
// "YYYY-MM-DD Title.md" (the first turn's day); two that would share one (on a case-blind
// disk too) are told apart by the first 8 characters of the session id, then a number.
// Sessions are taken oldest first (then by id), so which one gets the suffix doesn't depend
// on the order given. json: write each session's turns as JSON instead (for a script that
// picks stretches out of a session or rewrites names before rendering).
export function plan(sessions, { json = false, index = false, redaction, ...opts } = {}) {
  const files = [], taken = new Set();
  const stats = { sessions: 0, turns: 0, noPrompt: 0, noOrigin: 0, unparsed: 0 };
  const at = (s) => { const t = Date.parse(str(s.turns[0]?.at)); return Number.isNaN(t) ? Infinity : t; };
  const ordered = sessions.filter((s) => {
    stats.unparsed += s.unparsed;
    if (s.turns.some((t) => t.role === "user")) return true;
    if (s.origins) stats.noPrompt++; else stats.noOrigin++;
    return false;
  }).sort((a, b) => at(a) - at(b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const ext = json ? ".json" : ".md";
  for (const raw of ordered) {
    const s = redaction ? redactSession(raw, redaction) : raw;
    const day = minute(s.turns[0].at, opts.timeZone).slice(0, 10) || "undated";
    const base = `${day} ${safeTitle(titleOf(s))}`;
    // when a filename-derived id was redacted, slicing it to 8 chars would cut "[old name]"
    // mid-token; tell colliding files apart with a plain counter instead
    const tag = s.id === raw.id ? safeTitle(s.id.slice(0, 8)) : "";
    let name = `${base}${ext}`;
    if (taken.has(name.toLowerCase())) {
      if (tag) {
        name = `${base} (${tag})${ext}`;
        for (let k = 2; taken.has(name.toLowerCase()); k++) name = `${base} (${tag} ${k})${ext}`;
      } else {
        for (let k = 2; taken.has(name.toLowerCase()); k++) name = `${base} (${k})${ext}`;
      }
    }
    taken.add(name.toLowerCase());
    const text = json
      ? `${JSON.stringify({ id: s.id, source: s.source, title: titleOf(s), turns: s.turns }, null, 1)}\n`
      : index ? renderIndex(s, opts) : render(s, opts);
    files.push({ name, text, id: s.id });
    stats.sessions++;
    stats.turns += s.turns.length;
  }
  return { files, stats };
}

// --segments: rows ({ row, file, title, session, from, to }; row is its line number, for
// errors) → the chats they list, { files: [{ folder, name, text, id }], stats: { chats,
// turns, unparsed } }. A row keeps the turns of the one session read whose id starts with
// its session, from ≤ at ≤ to (both ends kept; from and to are ISO times with a Z or an offset,
// compared as instants, so 14:00:00Z keeps a turn at 14:00:00.123Z). Rows
// with the same file are one chat: their turns in row order, its title the last row's (""
// falls back to that row's session's name, then the chat's first prompt). Redacted, as are
// its sources' paths and any filename-derived session ids (rows still match the raw id).
// file: a relative path ending in .md whose folder passes badFolder; its name is made safe
// on Windows as safeTitle makes any title (a ":" becomes "-"; stats.renamed counts the chats
// so renamed), and no two may land on one file, compared without case. Sessions no row names
// are not written. Any error throws, naming the row, before anything is returned.
export function planSegments(sessions, rows, { index = false, redaction, ...opts } = {}) {
  const q = (x) => shown(JSON.stringify(x));
  const red = (x) => (redaction ? redact(x, redaction.hashes, redaction.digest) : x);
  const chats = new Map(), lower = new Map(); // file → chat; lowercased file → file as first given
  let turns = 0;
  for (const r of rows) {
    const { file } = r;
    if (!file.endsWith(".md") || file.startsWith("/")) throw new Error(`row ${r.row} has file ${q(file)}, which must be a relative path ending in .md`);
    const cut = file.lastIndexOf("/");
    const folder = cut < 0 ? "" : file.slice(0, cut), stem = file.slice(cut + 1, -3);
    if (cut >= 0 && badFolder(folder)) throw new Error(`row ${r.row} has file ${q(file)}, whose folder part is ${NOT_A_FOLDER.replace(/^which /, "")}`);
    if (!pyStrip(stem)) throw new Error(`row ${r.row} has file ${q(file)}, which has no name before .md`);
    const name = `${safeTitle(stem)}.md`;
    const key = `${folder}/${name}`.toLowerCase();
    if (lower.has(key) && lower.get(key) !== file) throw new Error(`row ${r.row} has file ${q(file)}, which would be written as the same file as ${q(lower.get(key))} (names are made safe on Windows and compared without case)`);
    if (!r.session) throw new Error(`row ${r.row} has no session`);
    const hits = sessions.filter((s) => s.id.startsWith(r.session));
    if (hits.length !== 1) throw new Error(`row ${r.row}: session ${q(r.session)} matches ${hits.length} transcripts`);
    const [hit] = hits;
    const from = instant(r.from), to = instant(r.to);
    for (const [k, v] of [["from", from], ["to", to]]) {
      if (Number.isNaN(v)) throw new Error(`row ${r.row} has ${k} ${q(r[k])}, which isn't a valid time: a real date and time with a Z or an offset, and at most 3 digits after the seconds, like 2024-03-05T14:00:00Z or 2024-03-05T14:00:00.250+01:00`);
    }
    if (from > to) throw new Error(`row ${r.row} has from ${q(r.from)} after to ${q(r.to)}`);
    const kept = hit.turns.filter((t) => { const a = Date.parse(str(t.at)); return from <= a && a <= to; });
    if (!kept.length) throw new Error(`row ${r.row} (${shown(file)}): no turns in session ${shown(r.session)} from ${shown(r.from)} to ${shown(r.to)}`);
    let chat = chats.get(file);
    if (!chat) {
      chat = { folder, name, renamed: name !== `${stem}.md`, seen: new Set(), ids: [], sources: [], turns: [], title: "" };
      chats.set(file, chat);
      lower.set(key, file);
    }
    chat.title = red(pyStrip(str(r.title)) ? r.title : str(hit.title));
    if (!chat.seen.has(hit.id)) { chat.seen.add(hit.id); chat.ids.push(redactId(hit, redaction)); chat.sources.push(red(str(hit.source))); }
    for (const t of kept) chat.turns.push(redaction ? { ...t, text: red(t.text) } : t);
    turns += kept.length;
  }
  const files = [...chats.values()].map((chat) => ({
    folder: chat.folder,
    name: chat.name,
    text: index ? renderIndex(chat, opts) : render(chat, opts),
    id: chat.ids[0],
  }));
  const renamed = [...chats.values()].filter((c) => c.renamed).length;
  return { files, stats: { chats: files.length, turns, renamed, unparsed: sessions.reduce((n, s) => n + s.unparsed, 0) } };
}
