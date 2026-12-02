// `leket convert gemini`: Google Takeout's Gemini activity ("My Activity" JSON: one row per
// prompt, Gemini's replies as HTML) → one Markdown file per chat, rebuilt from the
// gemini.google.com/app/<id> link each row carries. Several Takeout snapshots are merged:
// a row is the same row when its chat, time and title match, and the first snapshot given
// keeps it, so a later Takeout made after chats were deleted at the source loses nothing.
//
//   # Title (the start of the first prompt: Takeout has no chat titles; --titles gives them)
//
//   Conversation: https://gemini.google.com/app/<id>
//   First: …   Last: …   Prompts: N   Gem: … (when one was used)
//
//   ### User · YYYY-MM-DDTHH:MM:SSZ
//   the prompt
//
//   ### Gemini · …
//   the reply, as Markdown
//
// Rows that belong to no chat (a Canvas, feedback, phone Assistant actions) go to
// other-activity.md, and each Canvas document's text to canvases/.
//
// Takeout leaves some turns out (a prompt with no text, a repeated prompt, now and then a
// whole chat). A site copy is one conversation as gemini.google.com itself returns it (the
// text of its hNvQHb batchexecute call): turns there that no Takeout prompt row of that chat
// lies within 5 seconds of are added, marked as read from the site. A chat's file name comes
// from its Takeout rows when it has any, so adding site copies later never renames a chat
// Takeout has a prompt of; chats named from the site can still trade names among themselves
// when a later run adds an earlier one of the same name. A linked conversation with no prompt
// in Takeout moves from other-activity.md to a chat file once a site copy gives it one.
// Pure: no file access. bin/leket.js reads the exports and writes what plan() returns.
import { codeSpan, decode, escapeHeading, escapeLineStart, escapeText, htmlToMarkdown, oneLineText } from "../lib/html-md.js";
import { safeTitle, stamp } from "./common.js";

const CONV = /^https?:\/\/gemini\.google\.com\/app\/([0-9a-f]+)/;
const PROMPTED = "Prompted ", ADDED = "Added chat from link: ", CANVAS = "Created Gemini Canvas titled ";
// a reply element Takeout left empty or as bare dots: text it removed
const EMPTIED = /<(li|p|h[1-6]|td)>(?:\s|\.|<br>|\*)*(?=<\/\1>|<ul>|<ol>)/g;
// Python's \w (the original's file names keep letters and digits in any script)
const NOT_NAME = /[^\p{L}\p{N}_\s,'()-]/gu;

const isRow = (e) => e && typeof e === "object" && typeof e.time === "string" && typeof e.title === "string";
const list = (x) => (Array.isArray(x) ? x : []);
const str = (x) => (typeof x === "string" ? x : "");

export function convId(e) {
  for (const d of list(e.details)) {
    const m = CONV.exec(str(d?.url) || str(d?.name));
    if (m) return m[1];
  }
  return null;
}

const isGemini = (e) => /Gemini/.test(str(e.header)) || list(e.products).some((p) => /Gemini/.test(str(p))) || !!convId(e);
const isPrompt = (e) => e.title.startsWith(PROMPTED) || e.title.startsWith(ADDED);
const secs = (e) => { const t = Date.parse(e.time); return Number.isNaN(t) ? Infinity : t / 1000; };

const SITE_ONLY_PROMPT = "*(no text in this prompt)*";
// a turn's time on the site is [seconds, nanoseconds]; a Takeout row this close is the same turn
const SAME_TURN_SECS = 5;

// One site copy (the text gemini.google.com returns for chat `id`) → the turns in it that no
// prompt row in `rows` of the same chat covers, shaped like Takeout rows: the prompt in the title,
// the reply drafts (Markdown, as the site sends them) under `site`. Throws when the text
// isn't a site copy.
export function siteTurns(id, text, rows) {
  const bad = (why) => new Error(`isn't a gemini.google.com chat copy (${why})`);
  const line = str(text).split("\n").find((l) => l.includes('"wrb.fr"'));
  if (!line) throw bad('no "wrb.fr" line');
  let turns;
  try { turns = JSON.parse(JSON.parse(line)[0][2])[0]; } catch (e) { throw bad(e.message); }
  if (!Array.isArray(turns)) throw bad("no list of turns");
  // each turn names its chat as c_<id>: a copy saved under another chat's id is an error
  for (const turn of turns) {
    const c = list(list(turn)[0])[0];
    if (typeof c === "string" && /^c_[0-9a-f]+$/.test(c) && c !== `c_${id}`) throw bad(`its turns are chat ${c.slice(2)}'s, not ${id}'s`);
  }
  // Takeout's prompt rows of this chat; each covers at most one site turn, the nearest
  // (a Canvas or feedback row near a turn is no evidence Takeout has that turn)
  const have = rows.filter((e) => convId(e) === id && isPrompt(e)).map(secs);
  const used = new Set();
  const timed = turns.map((turn, k) => {
    const at = list(turn)[4];
    const ms = Array.isArray(at) && typeof at[0] === "number" ? Math.floor(at[0] * 1000 + (typeof at[1] === "number" ? at[1] : 0) / 1e6) : NaN;
    if (!Number.isFinite(ms) || Number.isNaN(new Date(ms).getTime())) throw bad(`turn ${k + 1} has no time`);
    return { turn, ms };
  }).sort((a, b) => a.ms - b.ms);
  // the closest pairs first, so a farther turn never takes the row a nearer one matches
  const pairs = [];
  for (const [i, { ms }] of timed.entries()) {
    for (const [k, h] of have.entries()) {
      const d = Math.abs(ms / 1000 - h);
      if (d < SAME_TURN_SECS) pairs.push({ i, k, d });
    }
  }
  const covered = new Set();
  for (const { i, k } of pairs.sort((a, b) => a.d - b.d || a.i - b.i)) {
    if (!covered.has(i) && !used.has(k)) { covered.add(i); used.add(k); }
  }
  const out = [];
  for (const [i, { turn, ms }] of timed.entries()) {
    if (covered.has(i)) continue;
    const prompt = str(list(list(turn[2])[0])[0]);
    const drafts = list(list(turn[3])[0]).map((c) => str(list(list(c)[1])[0])).filter(Boolean);
    const noText = !prompt.trim();
    out.push({
      header: "Gemini Apps", time: new Date(ms).toISOString(), title: PROMPTED + (noText ? SITE_ONLY_PROMPT : prompt),
      details: [{ url: `https://gemini.google.com/app/${id}` }], site: [...new Set(drafts)], noText,
    });
  }
  return out;
}

// a row is the same row when its chat, time and title match
const rowKey = (e) => JSON.stringify([convId(e), e.time, e.title]);
const bySecs = (a, b) => secs(a) - secs(b) || (a.time < b.time ? -1 : a.time > b.time ? 1 : 0);

// Snapshots in the order given ([{ label, rows }]) and site copies ([{ label, id, text }]) →
// { rows (oldest first), other, siteTurns }: the Gemini rows of all the snapshots, each
// (chat, time, title) once, from the first snapshot that has it, and the site copies' turns
// that no Takeout row covers; `other` counts rows of other Google products (a whole-account
// Takeout has those too).
export function collect(snapshots, sites = []) {
  const seen = new Map();
  let other = 0;
  for (const s of snapshots) {
    for (const e of list(s.rows)) {
      if (!isRow(e)) continue;
      if (!isGemini(e)) { other++; continue; }
      const key = rowKey(e);
      if (!seen.has(key)) seen.set(key, e);
    }
  }
  const takeout = [...seen.values()];
  let added = 0;
  for (const s of sites) {
    let found;
    try { found = siteTurns(s.id, s.text, takeout); } catch (e) { throw new Error(`${s.label} ${e.message}`); }
    for (const e of found) {
      const key = rowKey(e);
      if (!seen.has(key)) { seen.set(key, e); added++; }
    }
  }
  return { rows: [...seen.values()].sort(bySecs), other, siteTurns: added };
}

export function canvasDoc(e) {
  for (const s of list(e.subtitles)) if (str(s?.name).includes("\n")) return s.name;
  return null;
}

// distinct reply HTML fragments with any text (Takeout repeats drafts)
export function replies(e) {
  const out = [];
  for (const s of list(e.safeHtmlItem)) {
    const h = str(s?.html);
    if (h.replace(/<[^>]+>|\s/g, "") && !out.includes(h)) out.push(h);
  }
  return out;
}

export const gutted = (h) => (h.match(EMPTIED) || []).length >= 2;

const letters = (s) => (s.match(/[\p{L}\p{N}_]/gu) || []).length;

function clean(text) {
  return text.replace(NOT_NAME, " ").replace(/\s+/g, " ").trim();
}

// a chat's name: the start of its first prompt, cut at a word within 60 characters
export function slug(e) {
  let text = clean(e.title.replace(/^(Prompted|Added chat from link:)\s+/, ""));
  const cps = [...text];
  if (cps.length > 60) { text = cps.slice(0, 60).join(""); const i = text.lastIndexOf(" "); if (i >= 0) text = text.slice(0, i); }
  return text || "untitled";
}

// Takeout's zip changes some extensions and punctuation in a stored file's name; a real
// file name and its stored one match on this (Python's \W, as the original compared them)
export const stemKey = (name) => name.replace(/\.[^.]*$/, "").replace(/[^\p{L}\p{N}_]/gu, "_");

// real file names ([name]) → Map of stemKey → the one name with that key. A key two
// different names share is left out (which of them a stored file is can't be told), and
// counted in the Map's `ambiguous` property.
export function fileNames(names) {
  const all = new Map();
  for (const n of names) {
    if (typeof n !== "string" || !n) continue;
    const k = stemKey(n);
    if (!all.has(k)) all.set(k, new Set());
    all.get(k).add(n);
  }
  const m = new Map();
  m.ambiguous = 0;
  for (const [k, set] of all) if (set.size === 1) m.set(k, [...set][0]); else m.ambiguous++;
  return m;
}

// a line break in a one-line field (a chat's title, an attachment's or Gem's name) would
// end the line it sits on: any run of \r and \n reads as one space (a row's title and a
// full export's file name go through oneLineText, which does the same and escapes them)
const oneLine = (s) => s.replace(/[\r\n]+/g, " ");

// Takeout's line for a Gem: "<name> was used in this chat. Manage your Gems." (the bare
// form without the last sentence too); the Gem's name, or undefined for any other line.
// Anchored at the end, so an attachment named "x was used in this chat.txt" isn't one; a
// name with a \n is a Canvas document (fileLines skips it), never a Gem; s lets the name
// hold a line or paragraph separator. Every space before "was used" is Takeout's, not the
// name's: they're dropped by a backward scan, since a lazy (.*?) + or a / +$/ strip is
// quadratic on a long run of spaces. Takes a raw subtitle name or fileLines' already
// one-lined one (trim and oneLine change nothing the second time).
const GEM_USED = /^(.*) was used in this chat(?:\. Manage your Gems\.)?$/s;
function gemName(s) {
  const name = s.includes("\n") ? undefined : GEM_USED.exec(oneLine(s.trim()))?.[1];
  if (name === undefined) return undefined;
  let end = name.length;
  while (end > 0 && name[end - 1] === " ") end--;
  return name.slice(0, end);
}

// text at the start of a blockquote line (trimmed: no leading indent), escaped to show as
// written, a first character that would start a block (# heading, = or - setext underline
// or rule, + list, "1." or "1)" list) included
const blockText = (s) => escapeLineStart(escapeText(s));

// blockquote lines for what Takeout says about attachments and images; files (fileNames)
// gives a stored file's real name, shown with the stored one beside it (codeSpan keeps
// those on one line). Takeout's own "-  name" bullet for an attached file stays a list
// item, its name escaped as blockText does; five or more spaces after the - would make the
// name an indented code block, so that form is escaped whole, as is a Gem's line (a Gem
// may be named "-  x"). A line after a list item that isn't one is set apart by an empty
// quote line, or it would continue the item's text.
function fileLines(e, files) {
  const shownName = (stored) => {
    const real = files.get(stemKey(stored));
    return real && real !== stored ? `${codeSpan(real)}, in Takeout as ${codeSpan(stored)}` : codeSpan(stored);
  };
  const lines = [], named = new Set();
  let inList = false;
  const push = (text, item) => {
    if (inList && !item) lines.push(">");
    lines.push(`> ${text}`);
    inList = item;
  };
  for (const s of list(e.subtitles)) {
    const name = str(s?.name);
    if (name.includes("\n")) continue; // a Canvas document: written to canvases/
    const one = oneLine(name.trim());
    const bullet = gemName(one) !== undefined ? undefined : /^- {1,4}(?=\S)/.exec(one)?.[0];
    let text = bullet ? bullet + blockText(one.slice(bullet.length)) : blockText(one);
    const url = str(s?.url);
    // a link that can't be a <…> autolink (a space, control character, < or > in it) is
    // shown as code instead: joining it across a break could point somewhere else
    if (/^https?:/.test(url)) text += /[\x00-\x20\x7f<>]/.test(url) ? ` ${codeSpan(url)}` : ` <${url}>`;
    else if (url) { named.add(url); text += ` (saved as ${shownName(url)})`; }
    push(text, !!bullet);
  }
  const extra = [...list(e.attachedFiles).filter((x) => typeof x === "string")];
  if (typeof e.imageFile === "string" && e.imageFile) extra.push(e.imageFile);
  for (const name of new Set(extra)) if (name && !named.has(name)) push(`file: ${shownName(name)}`, false);
  return lines;
}

const FROM_SITE = "*(read from gemini.google.com; Takeout left this turn out)*";
const reText = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// the line that starts a turn of user or assistant (a draft's too), as a regex
const turnLine = (user, assistant) => new RegExp(`^ {0,3}### (?:${reText(user)}|${reText(assistant)}(?: \\(draft \\d+\\))?) ·`);

// prompts, replies and the site's drafts are Markdown: a line in one that reads like a
// turn's heading is escaped, so it can't start a turn of its own. Lines in fenced code are
// left alone, where a backslash would change the code, except from a fence the text never
// closes onward: nothing marks where that one ends, so a line-based reader of the file
// would take a line in it for a turn, and its lines are escaped like prose. Code in fences
// closed before it stays as written. Fences follow CommonMark: a closing one is the same
// character, at least as long, with only spaces or tabs after it; a ``` whose info string
// holds a ` opens nothing. Line endings are read as Python reads a text file (\r\n, \r and
// \n each end a line) and written as \n, so a CRLF fence is seen; with oneLine on the
// one-line fields, the file comes out with one kind of line ending. Nothing else ends a
// line: the fence regex's s flag lets . take U+2028 and U+2029, which a JS . otherwise
// stops at but CommonMark reads as text.
export function escapeTurns(text, turnLike) {
  const lines = text.split(/\r\n?|\n/);
  let fence = null, openedAt = -1;
  const inCode = lines.map((l, i) => {
    const f = /^ {0,3}(`{3,}|~{3,})(.*)$/s.exec(l);
    const opens = f && !fence && !(f[1][0] === "`" && f[2].includes("`"));
    const closes = f && fence && f[1][0] === fence[0] && f[1].length >= fence.length && /^[ \t]*$/.test(f[2]);
    if (opens) { fence = f[1]; openedAt = i; }
    else if (closes) fence = null;
    return !!(opens || closes || fence);
  });
  const prose = (i) => !inCode[i] || (fence !== null && i >= openedAt);
  return lines.map((l, i) => (prose(i) && turnLike.test(l) ? l.replace(/^( {0,3})/, "$1\\") : l)).join("\n");
}

// one row → Markdown. md maps reply HTML to Markdown; turnLike is turnLine()'s regex;
// canvas(e) gives the link to its document, relative to the file being written; full says
// whether the chat has a full export.
function renderRow(e, { md, user, assistant, turnLike, timeZone, canvas, inChat, files, full }) {
  const t = stamp(secs(e), timeZone);
  const own = (text) => escapeTurns(text, turnLike);
  const out = [];
  if (e.site) out.push(`### ${user} · ${t}`, FROM_SITE, "", own(e.title.slice(PROMPTED.length)));
  else if (e.title.startsWith(PROMPTED)) out.push(`### ${user} · ${t}`, own(e.title.slice(PROMPTED.length)));
  else if (e.title.startsWith(ADDED)) out.push(`### ${user} · ${t}`, "*(chat added from a shared link)*", "", own(e.title.slice(ADDED.length)));
  else {
    out.push(`*${oneLineText(e.title.trim())} · ${t}*`);
    const cid = convId(e);
    if (cid && !inChat) out.push(`https://gemini.google.com/app/${cid}`);
    if (canvasDoc(e)) out.push(`Document: ${canvas(e)}`);
  }
  const fl = fileLines(e, files);
  if (fl.length) out.push("", ...fl);
  const label = (i) => `### ${i ? `${assistant} (draft ${i + 1})` : assistant} · ${t}`;
  for (const [i, h] of replies(e).entries()) {
    out.push("", label(i));
    if (gutted(h)) out.push(`*(Takeout removed text from this reply; ${full ? "see the full export in the header" : "gemini.google.com may still have it"})*`, "");
    out.push(own(md.get(h)));
  }
  for (const [i, text] of list(e.site).entries()) out.push("", label(i), own(text));
  return out.join("\n");
}

// the link from a file in folder `from` to the file `to` (both relative to the output folder)
const pathTo = (from, to) => {
  const a = from ? from.split("/") : [], b = to.split("/");
  let i = 0;
  while (i < a.length && i < b.length - 1 && a[i] === b[i]) i++;
  // ( and ) too: encodeURIComponent keeps them, and an unbalanced one ends a Markdown link
  const enc = (p) => encodeURIComponent(p).replace(/[()]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return [...a.slice(i).map(() => ".."), ...b.slice(i)].map(enc).join("/");
};

// Every file to write: [{ folder, name, text, kind: "chat" | "other" | "canvas", id?, prompts? }]
// and the run's numbers. folders maps a chat id to its folder (relative to the output
// folder), unlisted is where the others go, other is where other-activity.md and canvases/
// go ("" = the output folder itself). titles maps a chat id to the title to show. full maps
// a chat id to its full export (the AI Chat Exporter plug-in's), as a path relative to the
// output folder ("/"-separated, may start with ..). files is fileNames() of the attachments'
// real names.
export function plan({ rows, other: otherProducts = 0, siteTurns: siteAdded = 0 }, {
  folders = {}, unlisted = "", other = "", titles = {}, full = {}, files: realNames = new Map(),
  user = "User", assistant = "Gemini", timeZone = "UTC",
} = {}) {
  const fragments = [...new Set(rows.flatMap(replies))];
  const unknown = Object.create(null);
  const md = new Map();
  let short = 0;
  for (const h of fragments) {
    const r = htmlToMarkdown(h);
    for (const [k, n] of Object.entries(r.unknown)) unknown[k] = (unknown[k] || 0) + n;
    md.set(h, r.md);
    // the original's check: Markdown with under 98% of the HTML's letters lost text
    if (letters(r.md) < letters(decode(h.replace(/<[^>]+>/g, ""))) * 0.98) short++;
  }

  const convs = new Map();
  let loose = [];
  for (const e of rows) {
    const cid = convId(e);
    if (!cid) { loose.push(e); continue; }
    if (!convs.has(cid)) convs.set(cid, []);
    convs.get(cid).push(e);
  }
  // a linked conversation with no prompt in it (phone Assistant actions) is not a chat
  for (const [cid, es] of [...convs]) if (!es.some(isPrompt)) { loose.push(...es); convs.delete(cid); }
  loose = loose.sort((a, b) => secs(a) - secs(b));

  const day = (e) => stamp(secs(e), timeZone).slice(0, 10) || "undated";
  const canvasNames = new Map(), canvasFiles = [], takenCanvas = new Set();
  const canvasDir = other ? `${other}/canvases` : "canvases";
  for (const e of rows) {
    const doc = canvasDoc(e);
    if (!doc) continue;
    const base = safeTitle(`${day(e)} ${[...clean(e.title.replace(CANVAS, ""))].slice(0, 60).join("").trim() || "untitled"}`);
    let name = `${base}.md`;
    for (let k = 2; takenCanvas.has(name.toLowerCase()); k++) name = `${base} (${k}).md`;
    takenCanvas.add(name.toLowerCase());
    canvasNames.set(e, name);
    // a lone \r doesn't make a Canvas (canvasDoc looks for \n), but once one does, its
    // \r\n and \r are written as \n like every other file's
    canvasFiles.push({ folder: canvasDir, name, text: `${doc.replace(/\r\n?/g, "\n")}\n`, kind: "canvas" });
  }
  const canvasLink = (from) => (e) => {
    const name = canvasNames.get(e);
    return `[canvases/${name}](${pathTo(from, `${canvasDir}/${name}`)})`;
  };

  // the canvases' names are taken too: --folders can send a chat into the canvas folder
  const files = [], taken = new Set(canvasFiles.map((f) => `${f.folder}/${f.name}`.toLowerCase()));
  let prompts = 0, cut = 0, cutChats = 0, cutNoFull = 0, siteOnly = 0, fullLinked = 0;
  // a chat with a Takeout prompt is named from it, so turns added from the site later don't
  // rename its file; chats whose name comes from the site (Takeout has no prompt of theirs)
  // are named after those, so they can't take such a chat's name (among themselves they are
  // ordered by the time their file's date comes from: their first Takeout row's, else their
  // first site turn's, so an earlier one added later takes the plain name). A site prompt
  // with no text names nothing: the next one with text does, or "untitled".
  const turnLike = turnLine(user, assistant);
  const when = (o) => secs(o.siteNamed ? o.from : o.first);
  const order = [...convs].map(([cid, es]) => {
    const takeout = es.filter((e) => !e.site), named = takeout.find(isPrompt);
    const site = es.filter((e) => e.site && isPrompt(e));
    const first = named || site.find((e) => !e.noText) || { ...site[0], title: "" };
    return { cid, es, first, from: takeout[0] || es[0], siteNamed: !named, onlySite: !takeout.length };
  }).sort((a, b) => a.siteNamed - b.siteNamed || when(a) - when(b) || (a.cid < b.cid ? -1 : 1));
  for (const { cid, es, first, from, onlySite } of order) {
    const folder = Object.hasOwn(folders, cid) ? folders[cid] : unlisted;
    const base = `${day(from)} ${safeTitle(slug(first))}`;
    const key = (n) => `${folder}/${n}`.toLowerCase();
    let name = `${base}.md`;
    if (taken.has(key(name))) name = `${base} (${cid.slice(0, 6)}).md`;
    for (let k = 2; taken.has(key(name)); k++) name = `${base} (${cid.slice(0, 6)} ${k}).md`;
    taken.add(key(name));
    const n = es.filter(isPrompt).length;
    const gems = [...new Set(es.flatMap((e) => list(e.subtitles).map((s) => gemName(str(s?.name)))
      .filter((g) => g !== undefined)))].sort();
    const head = [`# ${escapeHeading(oneLine(Object.hasOwn(titles, cid) ? titles[cid] : slug(first)))}`, "",
      `Conversation: https://gemini.google.com/app/${cid}`,
      `First: ${stamp(secs(es[0]), timeZone)}`, `Last: ${stamp(secs(es[es.length - 1]), timeZone)}`, `Prompts: ${n}`];
    if (gems.length) head.push(`Gem: ${gems.map(escapeText).join(", ")}`);
    const fromSite = es.filter((e) => e.site).length;
    if (fromSite) head.push(`Read from gemini.google.com: ${fromSite} ${fromSite === 1 ? "turn" : "turns"} Takeout left out${onlySite ? " (Takeout has none of this chat)" : ""}`);
    const hasFull = Object.hasOwn(full, cid);
    if (hasFull) {
      head.push(`Full export: [${oneLineText(full[cid])}](${pathTo(folder, full[cid])}) (made with the AI Chat Exporter plug-in; ` +
        "has the reply text Takeout removed, and Gemini's thinking steps)");
      fullLinked++;
    }
    const ctx = { md, user, assistant, turnLike, timeZone, canvas: canvasLink(folder), inChat: true, files: realNames, full: hasFull };
    const body = es.map((e) => renderRow(e, ctx)).join("\n\n");
    const c = es.reduce((k, e) => k + replies(e).filter(gutted).length, 0);
    prompts += n; cut += c; if (c) cutChats++; if (c && !hasFull) cutNoFull++; if (onlySite) siteOnly++;
    files.push({ folder, name, text: `${head.join("\n")}\n\n${body}\n`, kind: "chat", id: cid, prompts: n });
  }

  if (loose.length) {
    const ctx = { md, user, assistant, turnLike, timeZone, canvas: canvasLink(other), inChat: false, files: realNames, full: false };
    files.push({
      folder: other, name: "other-activity.md", kind: "other",
      text: "# Gemini activity outside the chats\n\n" +
        "Rows that belong to no chat: Canvas documents (text in `canvases/`), feedback, and " +
        "phone Assistant actions (linked, but with no prompt or reply recorded).\n\n" +
        `${loose.map((e) => renderRow(e, ctx)).join("\n\n")}\n`,
    });
  }
  files.push(...canvasFiles);

  // rows that link a chat but none of them reads as a prompt: a Takeout in another
  // language words its titles differently, and every chat would land in other-activity.md
  const unrecognised = !convs.size && rows.some((e) => convId(e));
  return {
    files,
    stats: {
      rows: rows.length, chats: convs.size, loose: loose.length, canvases: canvasFiles.length, prompts,
      replies: fragments.length, cut, cutChats, short, unknown, otherProducts, unrecognised,
      cutNoFull, siteTurns: siteAdded, siteOnly, fullLinked,
    },
  };
}
