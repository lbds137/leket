// Which attachments an export holds and the name each is saved under, in the layout
// fetch_discord_attachments.py has always written: discord-attachments/ beside the JSON, as
// <date>_<message id>_<n>_<filename>, and discord-attachments.json mapping each file back to
// its message. A forwarded message's attachments are <date>_<message id>_f<k>_<n>_<filename>.

import { PART_LIMIT } from "./zip.js";
import { isPollResult, pollResult } from "./poll-result.js";

export const FOLDER = "discord-attachments";
export const MANIFEST = "discord-attachments.json";
// a record a stop kept out of every part: the manifest lists it unsaved, and summarize()
// counts these apart from fetch failures so a user-chosen stop can say so (the summary and
// the export tab import the constant to tell the two kinds of lost record apart)
export const STOP_ERROR = "not saved — the save stopped early";
// the only hosts Discord serves attachments from; anything else in an export is not fetched
const HOSTS = new Set(["cdn.discordapp.com", "media.discordapp.net"]);

const utf8 = new TextEncoder();

// a filename may hold 255 bytes; 240 leaves room, as the Python fetcher did
export function fileName(prefix, filename) {
  const clean = String(filename || "file").replace(/[^\p{L}\p{N}\p{M}_.-]+/gu, "_");
  const dot = clean.lastIndexOf(".");
  let [stem, ext] = dot > 0 ? [clean.slice(0, dot), clean.slice(dot)] : [clean, ""];
  if (utf8.encode(ext).length > 40) [stem, ext] = [clean, ""];
  const room = 240 - utf8.encode(prefix).length - utf8.encode(ext).length;
  while (utf8.encode(stem).length > room) stem = [...stem].slice(0, -1).join("");
  return prefix + stem + ext;
}

// The save's own name, "discord-<name>-<channel id>.json" as the collector makes it; anything
// else posted to the bridge (a path, a name the zip uses itself) becomes a fixed name. The
// name part comes from the tab title with no cap of its own, so it is cut, on a character
// boundary, to keep the whole name within 200 bytes: the zip parts add "-partN-of-M.zip".
export function saveName(file) {
  const m = /^discord-([\p{L}\p{N}._-]+)-(\d+)\.json$/u.exec(String(file));
  if (!m) return "discord-export.json";
  let name = m[1];
  const room = 200 - utf8.encode(`discord--${m[2]}.json`).length;
  while (utf8.encode(name).length > room) name = [...name].slice(0, -1).join("");
  return `discord-${name}-${m[2]}.json`;
}

export function fetchable(url) {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && HOSTS.has(u.hostname);
  } catch {
    return false;
  }
}

// whether the attachments alone would not comfortably fit one part, so the save streams a
// part at a time instead of building every part before any is downloaded. A size Discord
// didn't give makes the estimate untrusted on its own, so the save streams, unless the
// record has a cap the fetch enforces (a sticker), which then counts as its size; the
// 4 MiB per unknown used in the export tab's disk warning lives there, not here. The
// margin leaves room for the JSON, the page and zip overhead.
export function needsParts(records, partLimit = PART_LIMIT) {
  if (!records.length) return false;
  let bytes = 0;
  for (const r of records) {
    const most = r.size ?? r.cap;
    if (most == null) return true;
    bytes += Number(most) + 128;
  }
  return bytes > partLimit - 64 * 1024 * 1024;
}

// a record that is a sticker's, a custom emoji's or a person's picture, not an attachment
export const isPicture = (r) => !!(r.sticker || r.emoji || r.avatar);
// what such records are called together: "emoji picture", "sticker or emoji picture", …
export const pictureWord = (list) => {
  const kinds = [["sticker", "sticker"], ["emoji", "emoji"], ["avatar", "profile"]]
    .filter(([k]) => list.some((r) => r[k])).map(([, word]) => word);
  const last = kinds.pop();
  return `${kinds.length ? `${kinds.join(", ")} or ` : ""}${last} picture`;
};

// The most a sticker's file may weigh. Discord doesn't say a sticker's size; the largest of
// 34 of its own checked was 1,000,663 bytes. The fetch refuses a larger one.
export const STICKER_CAP = 2 * 1024 * 1024;
// Where Discord's own page gets a sticker from, by format_type: PNG, animated PNG, Lottie (an
// animation described in JSON, not a picture), GIF. A sticker has no link in the message.
const STICKERS = {
  1: ["media.discordapp.net", "png"],
  2: ["media.discordapp.net", "png"],
  3: ["cdn.discordapp.com", "json"],
  4: ["media.discordapp.net", "gif"],
};

// one entry per sticker, however often it was sent, under the first message it is in:
// {message_id, sticker, filename, url, file, cap}. The id becomes part of a link and of a
// file name, so anything but digits is left out, as is a format not known here: the page
// keeps those stickers' names.
function stickerList(exp) {
  const out = new Map();
  for (const m of exp.messages || []) {
    for (const s of [...(m.stickers || []), ...(m.forwarded || []).flatMap((f) => f.stickers || [])]) {
      const id = String(s.id ?? "");
      const from = STICKERS[s.format_type];
      if (!from || !/^\d+$/.test(id) || out.has(id)) continue;
      const [host, ext] = from;
      out.set(id, { message_id: m.id, sticker: id, filename: s.name || "a sticker with no name",
        url: `https://${host}/stickers/${id}.${ext}`, file: `sticker_${id}.${ext}`, cap: STICKER_CAP });
    }
  }
  return [...out.values()];
}

// The most a custom emoji's picture may weigh. Discord doesn't say its size; the largest of
// 13 public ones checked was 238,492 bytes. The fetch refuses a larger one.
export const EMOJI_CAP = 1024 * 1024;
// a custom emoji in a message's text, skipping what the page shows as typed: code, and one
// whose "<" is escaped. The same rules as render.js's TOKEN and its text(): change both, or an
// emoji is fetched and never drawn, or drawn by its name only
const EMOJI_IN_TEXT = /```[\s\S]*?(?:```|$)|`[^`\n]+`|\\[^0-9A-Za-z\s]|<a?:([\w~-]+):(\d+)>/g;

// one entry per custom emoji, however often it was used, under the first message it is in:
// {message_id, emoji, filename, url, file, cap}. The address asks for the animation, and a
// still emoji answers it with its still picture, so a reaction (saved without saying
// whether its emoji moves) needs no guess.
function emojiList(exp) {
  const out = new Map();
  for (const m of exp.messages || []) {
    const add = (id, name) => {
      id = String(id ?? "");
      if (!/^\d+$/.test(id) || !name || out.has(id)) return;
      out.set(id, { message_id: m.id, emoji: id, filename: `:${name}:`,
        url: `https://cdn.discordapp.com/emojis/${id}.webp?size=96&animated=true`, file: `emoji_${id}.webp`, cap: EMOJI_CAP });
    };
    const inText = (s) => { for (const [, name, id] of String(s ?? "").matchAll(EMOJI_IN_TEXT)) add(id, name); };
    const inEmbeds = (list) => (list || []).forEach((e) => {
      if (isPollResult(e)) {
        const { winner } = pollResult(e);
        if (winner) add(winner.emoji_id, winner.emoji);
        return;
      }
      inText(e.description);
      (e.fields || []).forEach((f) => inText(f.value));
    });
    inText(m.text);
    inEmbeds(m.embeds);
    for (const f of m.forwarded || []) { inText(f.text); inEmbeds(f.embeds); }
    for (const e of [...(m.poll?.answers || []), ...(m.reactions || [])]) add(e.emoji_id, e.emoji);
  }
  return [...out.values()];
}

// The most a profile picture may weigh: at 80 pixels, still, three public ones checked were
// under 3 kB. The fetch refuses a larger one.
export const AVATAR_CAP = 256 * 1024;
// a participant's picture as one key, "<id>_<hash>", or null where there is none to fetch.
// Both halves become part of a link and of a file name, so anything else is left out. The
// names a webhook posts under share its id, so the hash tells their pictures apart.
export const avatarKey = (p) => (/^\d+$/.test(p?.id ?? "") && /^\w+$/.test(p.avatar ?? "") ? `${p.id}_${p.avatar}` : null);

// one entry per picture, under its person's first message in the save:
// {message_id, avatar, filename, url, file, cap}
function avatarList(exp) {
  const out = new Map(), first = new Map();
  const who = (id, username) => `${id}|${username}`;
  for (const m of exp.messages || []) { const k = who(m.author_id, m.author_username); if (!first.has(k)) first.set(k, m.id); }
  for (const p of exp.participants || []) {
    const key = avatarKey(p);
    // someone with no message in the save has no place on the page to show a picture
    const messageId = first.get(who(p.id, p.username));
    if (!key || out.has(key) || messageId === undefined) continue;
    out.set(key, { message_id: messageId, avatar: key,
      filename: `${p.nick || p.global_name || p.username || p.id}'s profile picture`,
      url: `https://cdn.discordapp.com/avatars/${p.id}/${p.avatar}.webp?size=80`, file: `avatar_${key}.webp`, cap: AVATAR_CAP });
  }
  return [...out.values()];
}

// every file a save fetches: the stickers, custom emoji and profile pictures first (small,
// so a save stopped early still has them), then one entry per attachment: {message_id,
// filename, url, file, size?, forwarded?}; file is the name inside FOLDER, size the bytes
// Discord said the file is (absent when it didn't say — an old export, or an attachment
// kind without one)
export function attachmentList(exp) {
  const out = [...stickerList(exp), ...emojiList(exp), ...avatarList(exp)];
  (exp.messages || []).forEach((m, at) => {
    // The date and the message id become part of a file name, and a save can be posted by
    // the page it came from: only a date and digits go in, as for the sticker, emoji and
    // avatar ids above. Anything else ("../") is replaced: the date by "no-date", the id by
    // the message's place in the save, so two such messages still never share a name.
    const date = String(m.datetime || "").slice(0, 10);
    const day = /^\d{4}-\d\d-\d\d$/.test(date) ? date : "no-date";
    const id = /^\d+$/.test(String(m.id ?? "")) ? String(m.id) : `x${at}`;
    const add = (list, mid, extra) => (list || []).forEach((a, n) => {
      out.push({ message_id: m.id, filename: a.filename, url: a.url,
        file: fileName(`${day}_${id}_${mid}${n}_`, a.filename),
        ...(a.size != null ? { size: Number(a.size) } : {}), ...extra });
    });
    add(m.attachments, "", {});
    (m.forwarded || []).forEach((f, k) => add(f.attachments, `f${k}_`, { forwarded: k }));
  });
  return out;
}
