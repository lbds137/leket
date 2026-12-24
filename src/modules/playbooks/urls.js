// What the Play Books export downloads, kept free of chrome.* so the node tests pin it.
// A purchase's Export button is one plain, cookie-authed GET to books.google.com's
// download endpoint (seen on a signed-in library: the ACSM for EPUB), so the
// page builds that same URL from the volume id and hands it to chrome.downloads — no
// menu clicking. The PDF form (format=pdf, a -pdf.acsm name) follows the EPUB one by
// analogy; a response that isn't an ACSM is caught by isAcsm below, never trusted.

// the library's filter for each kind, as its own URL query names it
export const SOURCES = { purchase: "purchases", upload: "uploads", family: "family-shared" };

export function libraryUrl(kind, authuser) {
  const u = new URL("https://play.google.com/books");
  u.searchParams.set("source", SOURCES[kind]);
  // account 0 is the default: the library's own links leave it out
  if (authuser && authuser !== "0") u.searchParams.set("authuser", authuser);
  return u.href;
}

// the signed-in account's index from the Books tab's own URL (?authuser=N), "0" when it
// names none — the download must go out as the same account the library shows
export function authuserOf(tabUrl) {
  try {
    const n = new URL(tabUrl).searchParams.get("authuser");
    return n && /^\d+$/.test(n) ? n : "0";
  } catch {
    return "0";
  }
}

// the path segment Play Books puts before .acsm is the title with every run of other
// characters turned into one underscore; it only names the file the server suggests
const slug = (title) => (String(title || "").normalize("NFKD").replace(/[^A-Za-z0-9]+/g, "_")
  .replace(/^_+|_+$/g, "").slice(0, 80)) || "book";

// the ACSM download for a purchase (or a family-shared book) in "epub" or "pdf"
export function acsmUrl(id, format, title, authuser = "0") {
  if (!/^[A-Za-z0-9_-]+$/.test(String(id || ""))) throw new Error(`not a volume id: ${id}`);
  if (format !== "epub" && format !== "pdf") throw new Error(`unknown ACSM format: ${format}`);
  const u = new URL(`https://books.google.com/books/download/${slug(title)}-${format}.acsm`);
  u.searchParams.set("id", id);
  u.searchParams.set("format", format);
  u.searchParams.set("output", "acs4_fulfillment_token");
  u.searchParams.set("source", "gbs_api");
  u.searchParams.set("authuser", authuser);
  return u.href;
}

// The folder every export lands in, inside Chrome's download folder.
export const FOLDER = "Play Books";

// characters Windows, macOS or Chrome refuse in a file name, control characters, and a
// trailing dot or space
const UNSAFE = /[\u0000-\u001f\u007f<>:"/\\|?*\u200e\u200f\u202a-\u202e\u2066-\u2069]+/g;

const utf8 = new TextEncoder();
// 255-byte NAME_MAX minus 11 bytes for Chrome's ".crdownload" temporary suffix
const NAME_MAX_BYTES = 244;
const TITLE_MAX_BYTES = 180;
// also cap UTF-16 code units so ASCII titles keep Windows MAX_PATH headroom
const TITLE_MAX_UNITS = 120;
const ID_MAX_BYTES = 64;

// cut a string to at most maxBytes of UTF-8 and maxUnits UTF-16 code units without
// splitting a surrogate pair
function capText(s, maxBytes, maxUnits = Infinity) {
  let out = "";
  let bytes = 0;
  let units = 0;
  for (const ch of s) {
    const nb = utf8.encode(ch).length;
    const nu = ch.length;
    if (bytes + nb > maxBytes || units + nu > maxUnits) break;
    out += ch;
    bytes += nb;
    units += nu;
  }
  return out;
}

// "Play Books/<title> (<id>).<ext>": the id keeps two books with one title apart, and
// lets anyone match a file to its manifest row. The id comes off the page, so it is made
// safe the same way as the title. Both are capped by UTF-8 bytes on a code-point boundary
// (leaving room for Chrome's .crdownload suffix within 255-byte NAME_MAX), and titles
// also keep a 120-unit cap for Windows MAX_PATH room.
export function saveName(title, id, ext) {
  const safeId = capText(String(id || "").replace(UNSAFE, "_").replace(/^\.+/, "_"), ID_MAX_BYTES) || "unknown";
  const suffix = ` (${safeId}).${ext}`;
  const room = Math.min(TITLE_MAX_BYTES, Math.max(0, NAME_MAX_BYTES - utf8.encode(suffix).length));
  const raw = String(title || "").replace(UNSAFE, " ").replace(/\s+/g, " ").trim();
  const t = capText(raw, room, TITLE_MAX_UNITS).replace(/[. ]+$/, "").trim() || "book";
  return `${FOLDER}/${t}${suffix}`;
}

const mimeOf = (item) => String((item && item.mime) || "").toLowerCase().split(";")[0].trim();
const sizeOf = (item) => {
  const n = Number(item && (item.fileSize ?? item.totalBytes));
  return Number.isFinite(n) ? n : -1;
};

// An ACSM is a small XML fulfilment token, a few KB. The endpoint is not known to fail
// the download when it has no file for a book (or the session lapsed): an error or
// sign-in page saved under the .acsm name looks complete. A "downloaded" is final, so a
// download passes only on positive signs: the ACSM type itself, or a small file of known
// size whose type is XML, generic or unnamed. Anything else is refused and retried.
export const ACSM_MIME = "application/vnd.adobe.adept+xml";
const ACSM_MAX_BYTES = 64 * 1024;
const GENERIC_ACSM_MIMES = new Set(["", "application/octet-stream", "application/xml", "text/xml"]);
export function isAcsm(item) {
  if (!item) return false;
  const mime = mimeOf(item);
  const size = sizeOf(item);
  if (size === 0) return false;
  if (mime === ACSM_MIME) return true;
  return GENERIC_ACSM_MIMES.has(mime) && size > 0 && size <= ACSM_MAX_BYTES;
}

// Explicit ACSM check shared by armUploadWatch and saveViaExport: passes on the ADEPT MIME
// type, or an .acsm filename with an XML/generic MIME (never HTML/JSON/etc.). During
// onDeterminingFilename (`requireSize: false`) totalBytes may still be -1, while a known
// size of 0 or > 64 KB is still refused; after completion (`requireSize: true`, default)
// full isAcsm(item) applies.
export function isExplicitAcsm(item, { requireSize = true } = {}) {
  if (!item) return false;
  const mime = mimeOf(item);
  const size = sizeOf(item);
  if (size === 0) return false;
  if (mime === ACSM_MIME) return true;
  if (!/\.acsm$/i.test(String(item.filename || ""))) return false;
  if (!GENERIC_ACSM_MIMES.has(mime)) return false;
  return requireSize ? (size > 0 && size <= ACSM_MAX_BYTES) : (size < 0 || size <= ACSM_MAX_BYTES);
}

// what a download that turned out to be no book looked like, for the failure record:
// its type, its size and the host it ended on (never its query, which can carry a token)
export function describeDownload(item) {
  if (!item) return "no download item";
  let host = "";
  try { host = new URL(item.finalUrl || item.url).hostname; } catch { /* no URL */ }
  return `${mimeOf(item) || "no type"}, ${sizeOf(item) < 0 ? "unknown size" : `${sizeOf(item)} bytes`}${host ? `, from ${host}` : ""}`;
}

// the format an upload's download came back as, from the name Chrome gave it
export function formatOfFile(filename) {
  const m = /\.([A-Za-z0-9]+)$/.exec(String(filename || ""));
  const ext = m ? m[1].toLowerCase() : "";
  return ext === "epub" || ext === "pdf" ? ext : null;
}

// the format an upload's download is, from its type first and then its name; null when
// it is neither (an error page, an empty file): such a download is no book
export function bookFormatOf(item) {
  if (!item || sizeOf(item) === 0) return null;
  const mime = mimeOf(item);
  if (mime === "application/pdf") return "pdf";
  if (mime === "application/epub+zip") return "epub";
  if (mime.startsWith("text/") || mime === "application/xhtml+xml" || mime === "application/json") return null;
  return formatOfFile(item.filename);
}

// hosts Play Books' own Export button can serve or redirect a download from (uploads
// from books.googleusercontent.com / sharded googleusercontent hosts, DRM-free purchases
// from books.google.com or play.google.com). Checked against both finalUrl and url so a
// download that started on books.google.com and redirected to a CDN is still claimed.
const BOOK_HOSTS = new Set(["books.googleusercontent.com", "books.google.com", "play.google.com"]);
function isBookHostUrl(url) {
  try {
    const u = new URL(url);
    if (u.protocol !== "https:") return false;
    const h = u.hostname.toLowerCase();
    return BOOK_HOSTS.has(h)
      || h.endsWith(".books.googleusercontent.com")
      || /^doc-[a-z0-9-]+\.googleusercontent\.com$/i.test(h);
  } catch {
    return false;
  }
}
export function fromBookHost(item) {
  return !!item && (isBookHostUrl(item.finalUrl) || isBookHostUrl(item.url));
}

// Volume id from a Play Books / Google Books download URL (?id=<vol>) when present on
// books.google.com or play.google.com; null when absent or on another host.
export function urlVolumeId(url) {
  try {
    const u = new URL(url);
    if (u.protocol !== "https:") return null;
    const h = u.hostname.toLowerCase();
    if (h !== "books.google.com" && h !== "play.google.com") return null;
    const id = u.searchParams.get("id");
    return id && /^[A-Za-z0-9_-]+$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

// Host + path for Google hosts, or hostname alone for third-party hosts, omitting query,
// hash, and data: payloads. Empty/undefined means Chrome withheld tab.url for an origin
// outside host_permissions.
export function describePageUrl(url) {
  if (!url) return "another page (outside Play Books)";
  try {
    const u = new URL(url);
    if (u.protocol === "http:" || u.protocol === "https:") {
      const host = u.hostname.toLowerCase();
      return isGoogleHost(host) ? `${host}${u.pathname || "/"}` : host;
    }
    if (u.protocol === "chrome-error:") return `${u.protocol}//${u.hostname}${u.pathname}`;
    if (u.protocol === "about:") return `${u.protocol}${u.pathname}`;
    return u.protocol;
  } catch {
    return "another page";
  }
}

// True for Google-owned hostnames (used to filter diagnostic unmatched download hosts so
// non-Google downloads in other tabs are excluded from the Play Books manifest). Country
// domains count too — google.de, google.co.uk, google.com.au and their subdomains — since
// Play Books serves them wherever a locale points. Trade-off (r2 review): every
// google.<two-letter ccTLD> and google.co.<cc>/google.com.<cc> form counts, including
// ones where Google may not hold the registration — the pattern is a shape, not an
// allowlist. That is deliberate: these matches only filter diagnostic hosts and classify
// captcha versus sign-in navigation, never grant downloads, and a per-country allowlist
// would rot with no payoff at these stakes. The two-letter cap is what keeps made-up
// long-TLD look-alikes (google.ninja) out.
const COUNTRY_GOOGLE = /^(?:[a-z0-9-]+\.)*google\.[a-z]{2}$|^(?:[a-z0-9-]+\.)*google\.co\.[a-z]{2}$|^(?:[a-z0-9-]+\.)*google\.com\.[a-z]{2}$/;
// the same shapes without subdomain labels: what "accounts." + this means a real sign-in
// host (accounts.google.com, accounts.google.de, …)
const APEX_COUNTRY_GOOGLE = /^google\.[a-z]{2}$|^google\.co\.[a-z]{2}$|^google\.com\.[a-z]{2}$/;
export function isGoogleHost(hostname) {
  const h = String(hostname || "").toLowerCase();
  return h === "google.com" || h.endsWith(".google.com")
    || h === "googleusercontent.com" || h.endsWith(".googleusercontent.com")
    || h === "googleapis.com" || h.endsWith(".googleapis.com")
    || h === "gstatic.com" || h.endsWith(".gstatic.com")
    || COUNTRY_GOOGLE.test(h);
}

// Classify a non-Play-Books page URL the tab navigated to after pressing Export:
// "signed-out" for accounts.google.com (country domains included), "captcha" for
// *.google.com/sorry* (again country domains included), "book-captcha" for the page Google
// Books puts before a scanned public-domain book's file, else "other". That page sits at
// the file's own address (books.google.com/books/download/<name>.epub, plus a capid= in
// the query), and asks for its CAPTCHA per book, so unlike /sorry it says nothing about
// the session. The path alone decides: a file served there downloads and never becomes
// the tab's page.
export function classifyNavigationUrl(url) {
  try {
    const u = new URL(url);
    if (u.protocol !== "http:" && u.protocol !== "https:") return "other";
    const h = u.hostname.toLowerCase();
    const core = h.startsWith("accounts.") ? h.slice("accounts.".length) : h;
    const isGoogle = core === "google.com" || core.endsWith(".google.com") || COUNTRY_GOOGLE.test(core);
    if (!isGoogle) return "other";
    // a /sorry path is a captcha wall whichever Google host serves it, accounts. label
    // included, so this check runs before the sign-in classification (r2 review: the
    // accounts branch used to answer first and reclassify /sorry pages)
    if (/^\/sorry(?:\/|$)/i.test(u.pathname)) return "captcha";
    if (h.startsWith("accounts.")) {
      // only the sign-in host itself ends the run: accounts.google.com and its country
      // apexes. accounts.books.google.com and the like are other Google services with
      // an accounts. label, not a sign-in wall.
      const apex = core === "google.com" || APEX_COUNTRY_GOOGLE.test(core);
      return apex ? "signed-out" : "other";
    }
    if (h.startsWith("books.google.") && /^\/books\/download\/[^/]+\.(?:epub|pdf)$/i.test(u.pathname)) return "book-captcha";
    return "other";
  } catch {
    return "other";
  }
}

// Books Google scanned from print mostly have a volume id ending in "AAJ". In the 12-23
// live run every such purchase whose Export was pressed opened the CAPTCHA page's address,
// but one had saved in an earlier run and a few CAPTCHA books have other endings: a hint
// to act on once a run has seen the CAPTCHA, not a proof. Uploads carry
// the same ending, so it means something only for purchases and family-shared books.
export function isScannedId(id) {
  return /^[A-Za-z0-9_-]{9}AAJ$/.test(String(id || ""));
}

// Audiobooks sit in the library beside the books, with 14-character ids starting "AQAAA"
// (books have 12). Seen on the Play store, 12-23: all 20 audiobook links on a page had
// one and none of its 20 book links did.
export function isAudiobookId(id) {
  return /^AQAAA[A-Za-z0-9_-]{9}$/.test(String(id || ""));
}
