// The Play Books export's bookkeeping, kept free of chrome.* and the DOM so the node
// tests can pin it: which format to take from what a book's Export dialog offers, the
// per-book record the run keeps (by volume id, so a resumed run skips what is done),
// and the manifest JSON the page saves. Leket never touches the files' DRM: a
// purchase's export is the .acsm that Play Books itself hands out.

export const KINDS = ["purchase", "upload", "family"];

// What an Export dialog can offer, most wanted first: a purchase's ACSM for EPUB
// over its ACSM for PDF, and an upload's EPUB over its PDF.
export const FORMATS = ["acsm-epub", "acsm-pdf", "epub", "pdf"];

// One book's outcome. "no-export" is a card whose menu or dialog offers no Export at all
// (a family-shared or publisher-blocked book); like "downloaded" it is final, so a resumed
// run skips it. "failed" is retried on the next run.
export const STATUSES = ["downloaded", "failed", "no-export"];
const FINAL = new Set(["downloaded", "no-export"]);

// the format to export, from the formats the dialog offered; null when it offered none
// Leket knows
export function pickFormat(offered) {
  const have = new Set(Array.isArray(offered) ? offered : []);
  return FORMATS.find((f) => have.has(f)) || null;
}

// true when a resumed run should leave this book alone
export function isDone(entry) {
  return !!entry && FINAL.has(entry.status);
}

const text = (s) => (s == null ? "" : String(s)).replace(/\s+/g, " ").trim();

// one book's record, normalized; throws on an entry the run should never have built, so a
// bad record is a red test, not a silent row
export function makeEntry({ id, title, author, kind, format = null, status, error = "", at }) {
  if (!id || typeof id !== "string") throw new Error("a book entry needs its volume id");
  if (!KINDS.includes(kind)) throw new Error(`unknown kind: ${kind}`);
  if (!STATUSES.includes(status)) throw new Error(`unknown status: ${status}`);
  if (format != null && !FORMATS.includes(format)) throw new Error(`unknown format: ${format}`);
  const entry = { id, title: text(title), author: text(author), kind, format, status };
  if (error) entry.error = text(error);
  if (at) entry.at = at;
  return entry;
}

// the stored state is a plain object keyed by volume id; a new record for an id replaces
// the old one (a retry that worked overwrites its earlier failure)
export function record(state, entry) {
  return { ...(state || {}), [entry.id]: entry };
}

// per-status and per-kind counts, for the status line and the manifest header
export function counts(state) {
  const out = { total: 0, status: {}, kind: {} };
  for (const s of STATUSES) out.status[s] = 0;
  for (const k of KINDS) out.kind[k] = 0;
  for (const e of Object.values(state || {})) {
    out.total += 1;
    out.status[e.status] = (out.status[e.status] || 0) + 1;
    out.kind[e.kind] = (out.kind[e.kind] || 0) + 1;
  }
  return out;
}

// the manifest file: a header, then every book in a stable order (kind, then title, then
// id), so two saves of the same state are byte-identical
export function buildManifest(state, { exportedAt } = {}) {
  const books = Object.values(state || {}).slice().sort((a, b) =>
    KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind)
    || a.title.localeCompare(b.title)
    || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return {
    source: "leket-extension",
    site: "play.google.com/books",
    exported_at: exportedAt || null,
    counts: counts(state),
    books,
  };
}
