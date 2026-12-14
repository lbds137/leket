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

// "Play Books/<title> (<id>).<ext>": the id keeps two books with one title apart, and
// lets anyone match a file to its manifest row
export function saveName(title, id, ext) {
  const t = String(title || "").replace(UNSAFE, " ").replace(/\s+/g, " ").trim()
    .replace(/[. ]+$/, "").slice(0, 120).trim() || "book";
  return `${FOLDER}/${t} (${id}).${ext}`;
}

// whether a finished download is the ACSM the endpoint hands out for a book it will
// fulfil. Asked for a format it doesn't have (or signed out), the endpoint is not known
// to fail the download — an error or sign-in page saved under the .acsm name would look
// complete — so an HTML (or empty) body is refused. The type a real ACSM arrives with is
// unprobed, so anything else passes rather than refusing every good file.
export function isAcsm(item) {
  if (!item) return false;
  const mime = String(item.mime || "").toLowerCase().split(";")[0].trim();
  if (mime === "text/html" || mime === "application/xhtml+xml" || mime === "text/plain") return false;
  const size = Number(item.fileSize ?? item.totalBytes ?? -1);
  return size !== 0;
}

// the format an upload's download came back as, from the name Chrome gave it
export function formatOfFile(filename) {
  const m = /\.([A-Za-z0-9]+)$/.exec(String(filename || ""));
  const ext = m ? m[1].toLowerCase() : "";
  return ext === "epub" || ext === "pdf" ? ext : null;
}
