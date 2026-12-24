// The Play Books export's bookkeeping, kept free of chrome.* and the DOM so the node
// tests can pin it: the per-book record the run keeps (by volume id, so a resumed run
// skips what is done), and the manifest JSON the page saves. Leket never touches the
// files' DRM: a purchase's export is the .acsm that Play Books itself hands out.

// The library filters the run visits (and the checkboxes in page.html).
export const KINDS = ["purchase", "upload", "family"];
// The kinds a manifest entry can carry: "plain" is a DRM-free purchase (or family book)
// whose ACSM URL 404ed and was saved as a plain EPUB/PDF through its Export dialog.
export const ENTRY_KINDS = ["purchase", "plain", "upload", "family"];

// The formats a saved book can have: a purchase's ACSM for EPUB or for PDF, an
// upload's EPUB or PDF.
export const FORMATS = ["acsm-epub", "acsm-pdf", "epub", "pdf"];

// One book's outcome. "downloaded" is final: a resumed run skips it. "failed" is
// retried on the next run (after the books no run has tried yet), and so is "no-export"
// (a purchase or family book with no ACSM and no Export in its menu): Play Books may
// offer Export later. "captcha" is retried too: a purchase or family book Google hands
// out only after a CAPTCHA, which a person has to answer. "audiobook" is asked for again
// too, in case Play Books ever hands one out: it has no ACSM, PDF or EPUB to export.
export const STATUSES = ["downloaded", "failed", "no-export", "captcha", "audiobook"];
const FINAL = new Set(["downloaded"]);
// Fallback lifetime for older acsm-* entries saved before expiresAt was parsed from XML
// (Play Books ACSM fulfillment tokens expire 15 minutes after issue).
export const ACSM_FALLBACK_TTL_MS = 15 * 60 * 1000;

// true when a downloaded acsm-* entry's fulfillment token is expired at nowMs
export function isExpiredAcsm(entry, nowMs) {
  if (!entry || entry.status !== "downloaded") return false;
  if (entry.format !== "acsm-epub" && entry.format !== "acsm-pdf") return false;
  if (!Number.isFinite(nowMs)) return false;
  if (entry.expiresAt) {
    const exp = Date.parse(entry.expiresAt);
    if (Number.isFinite(exp)) return exp <= nowMs;
  }
  if (entry.at) {
    const at = Date.parse(entry.at);
    if (Number.isFinite(at)) return at + ACSM_FALLBACK_TTL_MS <= nowMs;
  }
  return true;
}

// true when a resumed run should leave this book alone
export function isDone(entry, { redownloadExpired = false, nowMs } = {}) {
  if (!entry || !FINAL.has(entry.status)) return false;
  if (redownloadExpired && isExpiredAcsm(entry, nowMs)) return false;
  return true;
}

const text = (s) => (s == null ? "" : String(s)).replace(/\s+/g, " ").trim();

// one book's record, normalized; throws on an entry the run should never have built, so a
// bad record is a red test, not a silent row
export function makeEntry({ id, title, author, kind, source = null, format = null, status, error = "", at, expiresAt = null }) {
  if (!id || typeof id !== "string") throw new Error("a book entry needs its volume id");
  if (!ENTRY_KINDS.includes(kind)) throw new Error(`unknown kind: ${kind}`);
  if (source != null && !KINDS.includes(source)) throw new Error(`unknown source: ${source}`);
  if (!STATUSES.includes(status)) throw new Error(`unknown status: ${status}`);
  if (format != null && !FORMATS.includes(format)) throw new Error(`unknown format: ${format}`);
  if (expiresAt != null && (typeof expiresAt !== "string" || !Number.isFinite(Date.parse(expiresAt)))) {
    throw new Error(`invalid expiresAt: ${expiresAt}`);
  }
  const entry = { id, title: text(title), author: text(author), kind, format, status };
  if (source != null) entry.source = source;
  if (error) entry.error = text(error);
  if (at) entry.at = at;
  if (expiresAt != null) entry.expiresAt = expiresAt;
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
  for (const k of ENTRY_KINDS) out.kind[k] = 0;
  for (const e of Object.values(state || {})) {
    out.total += 1;
    out.status[e.status] = (out.status[e.status] || 0) + 1;
    out.kind[e.kind] = (out.kind[e.kind] || 0) + 1;
  }
  return out;
}

// the manifest file: a header, then every book in a stable order (kind, then title, then
// id), so two saves of the same state are byte-identical
export function buildManifest(state, { exportedAt, version = null, lastRunSettings = null } = {}) {
  const books = Object.values(state || {}).slice().sort((a, b) =>
    ENTRY_KINDS.indexOf(a.kind) - ENTRY_KINDS.indexOf(b.kind)
    || a.title.localeCompare(b.title, "en")
    || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const out = {
    source: "leket-extension",
    site: "play.google.com/books",
    exported_at: exportedAt || null,
  };
  if (version != null) out.version = version;
  if (lastRunSettings != null) out.last_run_settings = lastRunSettings;
  out.counts = counts(state);
  out.books = books;
  return out;
}
