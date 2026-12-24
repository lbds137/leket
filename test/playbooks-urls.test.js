// src/modules/playbooks/urls.js: the library filters, the ACSM download URL, file names.
import { test } from "node:test";
import assert from "node:assert/strict";
import { libraryUrl, authuserOf, acsmUrl, saveName, isAcsm, isExplicitAcsm, formatOfFile, describeDownload, bookFormatOf, fromBookHost, urlVolumeId, describePageUrl, classifyNavigationUrl, isGoogleHost, isScannedId, isAudiobookId } from "../src/modules/playbooks/urls.js";

test("libraryUrl names each kind's filter and carries the account index", () => {
  assert.equal(libraryUrl("purchase"), "https://play.google.com/books?source=purchases");
  assert.equal(libraryUrl("upload", "1"), "https://play.google.com/books?source=uploads&authuser=1");
  assert.equal(libraryUrl("upload", "0"), "https://play.google.com/books?source=uploads");
  assert.equal(libraryUrl("family"), "https://play.google.com/books?source=family-shared");
});

test("authuserOf reads ?authuser= and falls back to 0", () => {
  assert.equal(authuserOf("https://play.google.com/books?authuser=2"), "2");
  assert.equal(authuserOf("https://play.google.com/books"), "0");
  assert.equal(authuserOf("https://play.google.com/books?authuser=x"), "0");
  assert.equal(authuserOf("not a url"), "0");
});

test("acsmUrl builds the endpoint the Export button uses, for EPUB and PDF", () => {
  const u = new URL(acsmUrl("abcdCQAAQBAJ", "epub", "A Book: Vol. 1", "0"));
  assert.equal(u.origin + u.pathname, "https://books.google.com/books/download/A_Book_Vol_1-epub.acsm");
  assert.deepEqual(Object.fromEntries(u.searchParams), {
    id: "abcdCQAAQBAJ", format: "epub", output: "acs4_fulfillment_token", source: "gbs_api", authuser: "0",
  });
  const p = new URL(acsmUrl("abcdCQAAQBAJ", "pdf", "", "3"));
  assert.equal(p.pathname, "/books/download/book-pdf.acsm");
  assert.equal(p.searchParams.get("format"), "pdf");
  assert.equal(p.searchParams.get("authuser"), "3");
});

test("acsmUrl refuses an id or format it can't vouch for", () => {
  assert.throws(() => acsmUrl("a&b=c", "epub", "t"), /volume id/);
  assert.throws(() => acsmUrl("", "epub", "t"), /volume id/);
  assert.throws(() => acsmUrl("abc", "mobi", "t"), /format/);
});

test("saveName keeps the title readable, the id unique, and the path safe", () => {
  assert.equal(saveName("A Book", "v1", "acsm"), "Play Books/A Book (v1).acsm");
  assert.equal(saveName('a/b\\c:d*e?"f<g>h|', "v2", "pdf"), "Play Books/a b c d e f g h (v2).pdf");
  assert.equal(saveName("  ", "v3", "acsm"), "Play Books/book (v3).acsm");
  assert.equal(saveName("Ends with dot.", "v4", "acsm"), "Play Books/Ends with dot (v4).acsm");
  assert.equal(saveName("\u200f\u05e1\u05e4\u05e8\u200f", "v5", "pdf"), "Play Books/\u05e1\u05e4\u05e8 (v5).pdf");
  // the id comes off the page too: it can't carry a path either
  assert.equal(saveName("T", "../a/b:c", "pdf"), "Play Books/T (__a_b_c).pdf");
  assert.equal(saveName("T", "", "pdf"), "Play Books/T (unknown).pdf");
});

test("saveName caps titles and ids within 244 UTF-8 bytes (.crdownload room) and 120 UTF-16 units on code-point boundaries", () => {
  const baseOf = (p) => {
    assert.ok(p.startsWith("Play Books/"));
    return p.slice("Play Books/".length);
  };
  // ASCII titles keep the 120-unit cap for Windows MAX_PATH room
  const ascii = baseOf(saveName("a".repeat(150), "v1", "acsm"));
  assert.equal(ascii, `${"a".repeat(120)} (v1).acsm`);

  // long Hebrew title (2 bytes/char): 120 chars would be 240 B + suffix > 244 B under UTF-16 slice
  const hebrew = saveName("\u05e1".repeat(150), "abcdCQAAQBAJ", "acsm");
  const hebrewBase = baseOf(hebrew);
  assert.ok(Buffer.byteLength(hebrewBase, "utf8") <= 244, `Hebrew base name ${Buffer.byteLength(hebrewBase, "utf8")} B > 244`);
  assert.ok(hebrewBase.endsWith(" (abcdCQAAQBAJ).acsm"));
  assert.equal(hebrewBase, `${"\u05e1".repeat(90)} (abcdCQAAQBAJ).acsm`);

  // long CJK title (3 bytes/char) with a long id still stays within 244 UTF-8 bytes
  const cjk = saveName("\u5b57".repeat(100), "x".repeat(80), "epub");
  const cjkBase = baseOf(cjk);
  assert.ok(Buffer.byteLength(cjkBase, "utf8") <= 244, `CJK base name ${Buffer.byteLength(cjkBase, "utf8")} B > 244`);
  assert.ok(cjkBase.endsWith(` (${"x".repeat(64)}).epub`));
  assert.equal(cjkBase.slice(0, 57), "\u5b57".repeat(57));

  // astral characters (4 bytes UTF-8, 2 UTF-16 units): never split at the byte cap or unit cap
  const exactByteAstral = saveName(`${"\u05e1".repeat(88)}\u{1f4d6}extra`, "v6", "acsm");
  assert.ok(exactByteAstral.isWellFormed());
  assert.equal(baseOf(exactByteAstral), `${"\u05e1".repeat(88)}\u{1f4d6} (v6).acsm`);

  for (const extra of ["a", "ab", "abc"]) {
    const straddle = saveName(`${"\u05e1".repeat(88)}${extra}\u{1f4d6}tail`, "v7", "acsm");
    assert.ok(straddle.isWellFormed(), `extra=${extra} split a surrogate pair`);
    assert.equal(baseOf(straddle), `${"\u05e1".repeat(88)}${extra} (v7).acsm`);
    assert.ok(Buffer.byteLength(baseOf(straddle), "utf8") <= 244);
  }

  const exactUnitAstral = saveName(`${"a".repeat(118)}\u{1f4d6}extra`, "v6u", "acsm");
  assert.ok(exactUnitAstral.isWellFormed());
  assert.equal(baseOf(exactUnitAstral), `${"a".repeat(118)}\u{1f4d6} (v6u).acsm`);
  const straddleUnitAstral = saveName(`${"a".repeat(119)}\u{1f4d6}extra`, "v7u", "acsm");
  assert.ok(straddleUnitAstral.isWellFormed());
  assert.equal(baseOf(straddleUnitAstral), `${"a".repeat(119)} (v7u).acsm`);

  // multi-byte / astral id is also capped by UTF-8 bytes without splitting surrogates
  const astralId = saveName("\u05d0".repeat(120), `${"i".repeat(62)}\u{1f4d6}rest`, "pdf");
  assert.ok(astralId.isWellFormed());
  assert.ok(Buffer.byteLength(baseOf(astralId), "utf8") <= 244);
  assert.ok(baseOf(astralId).endsWith(` (${"i".repeat(62)}).pdf`));

  // trailing dot or space exposed by truncation is stripped cleanly; all-dots falls back to "book"
  assert.equal(baseOf(saveName(`${"a".repeat(119)}. more`, "v8", "acsm")), `${"a".repeat(119)} (v8).acsm`);
  assert.equal(baseOf(saveName(`${".".repeat(130)}after`, "v9", "acsm")), "book (v9).acsm");

  // long dot-leading ids collapse leading dots before byte capping
  assert.equal(baseOf(saveName("T", `${".".repeat(80)}abc`, "pdf")), "T (_abc).pdf");
  assert.equal(baseOf(saveName("T", `.${"x".repeat(80)}`, "pdf")), `T (_${"x".repeat(63)}).pdf`);
});

test("isAcsm passes the ACSM type, or a small XML or untyped file, and nothing else", () => {
  assert.equal(isAcsm({ mime: "application/vnd.adobe.adept+xml", fileSize: 1200 }), true);
  assert.equal(isAcsm({ mime: "application/vnd.adobe.adept+xml", fileSize: -1 }), true);
  assert.equal(isAcsm({ mime: "application/octet-stream", fileSize: 1200 }), true);
  assert.equal(isAcsm({ mime: "", totalBytes: 3000 }), true);
  assert.equal(isAcsm({ mime: "text/xml", fileSize: 3000 }), true);
  // refused: a page, an empty file, an error body, a size Chrome doesn't know, a big file
  assert.equal(isAcsm({ mime: "text/html; charset=utf-8", fileSize: 5000 }), false);
  assert.equal(isAcsm({ mime: "application/vnd.adobe.adept+xml", fileSize: 0 }), false);
  assert.equal(isAcsm({ mime: "application/json", fileSize: 300 }), false);
  assert.equal(isAcsm({ mime: "application/octet-stream", fileSize: -1 }), false);
  assert.equal(isAcsm({ mime: "application/octet-stream" }), false);
  assert.equal(isAcsm({ mime: "application/octet-stream", fileSize: 2 * 1024 * 1024 }), false);
  assert.equal(isAcsm(undefined), false);
});

test("isExplicitAcsm requires ADEPT MIME or .acsm filename with XML/generic MIME", () => {
  assert.equal(isExplicitAcsm({ mime: "application/vnd.adobe.adept+xml", filename: "raw.bin", fileSize: 953 }), true);
  assert.equal(isExplicitAcsm({ mime: "application/vnd.adobe.adept+xml", filename: "raw.bin", fileSize: -1 }), true);
  assert.equal(isExplicitAcsm({ mime: "application/octet-stream", filename: "book-epub.acsm", fileSize: 953 }), true);
  assert.equal(isExplicitAcsm({ mime: "", filename: "book.ACSM", fileSize: 953 }), true);
  assert.equal(isExplicitAcsm({ mime: "application/octet-stream", filename: "book.acsm", fileSize: -1 }), false);
  assert.equal(isExplicitAcsm({ mime: "application/octet-stream", filename: "book.acsm", fileSize: -1 }, { requireSize: false }), true);
  // refused: HTML under .acsm, non-.acsm generic, empty, or oversized
  assert.equal(isExplicitAcsm({ mime: "text/html", filename: "book-epub.acsm", fileSize: 953 }), false);
  assert.equal(isExplicitAcsm({ mime: "text/html", filename: "book-epub.acsm", fileSize: -1 }, { requireSize: false }), false);
  assert.equal(isExplicitAcsm({ mime: "application/octet-stream", filename: "book.download", fileSize: 953 }), false);
  assert.equal(isExplicitAcsm({ mime: "application/octet-stream", filename: "book.acsm", fileSize: 0 }, { requireSize: false }), false);
  assert.equal(isExplicitAcsm({ mime: "application/octet-stream", filename: "book.acsm", fileSize: 200_000 }, { requireSize: false }), false);
});

test("describeDownload names the type, size and host, never the query", () => {
  assert.equal(describeDownload({ mime: "text/html", fileSize: 512, finalUrl: "https://accounts.google.com/signin?continue=secret" }),
    "text/html, 512 bytes, from accounts.google.com");
  assert.equal(describeDownload({ mime: "", fileSize: -1, url: "not a url" }), "no type, unknown size");
  assert.equal(describeDownload(null), "no download item");
});

test("bookFormatOf takes an upload's type first, then its name, and refuses a page or an empty file", () => {
  assert.equal(bookFormatOf({ mime: "application/pdf", filename: "x", fileSize: 10 }), "pdf");
  assert.equal(bookFormatOf({ mime: "application/epub+zip", filename: "x.pdf", fileSize: 10 }), "epub");
  assert.equal(bookFormatOf({ mime: "application/octet-stream", filename: "/d/T.epub", fileSize: 10 }), "epub");
  assert.equal(bookFormatOf({ mime: "text/html", filename: "/d/T.pdf", fileSize: 10 }), null);
  assert.equal(bookFormatOf({ mime: "application/pdf", filename: "/d/T.pdf", fileSize: 0 }), null);
  assert.equal(bookFormatOf({ mime: "application/octet-stream", filename: "/d/error", fileSize: 10 }), null);
  assert.equal(bookFormatOf(null), null);
});

test("formatOfFile reads epub or pdf from a file name", () => {
  assert.equal(formatOfFile("/home/x/Play Books/T (v).PDF"), "pdf");
  assert.equal(formatOfFile("t.epub"), "epub");
  assert.equal(formatOfFile("t.acsm"), null);
  assert.equal(formatOfFile(""), null);
});

test("fromBookHost matches Play Books download hosts (including redirects) and refuses others", () => {
  for (const item of [
    { finalUrl: "https://books.googleusercontent.com/books/content?req=1" },
    { finalUrl: "https://books.google.com/books/download/book.epub?id=abc" },
    { finalUrl: "https://play.google.com/books/download?id=abc" },
    { finalUrl: "https://s1.books.googleusercontent.com/books/content?req=1" },
    { finalUrl: "https://doc-0k-4c-books.googleusercontent.com/books/content?req=1" },
    { url: "https://books.google.com/books/download/x", finalUrl: "https://cdn.googleusercontent.com/blob" },
  ]) {
    assert.equal(fromBookHost(item), true, `expected true for ${JSON.stringify(item)}`);
  }
  for (const item of [
    null,
    {},
    { finalUrl: "http://books.google.com/books/download/x" },
    { finalUrl: "https://accounts.google.com/ServiceLogin" },
    { finalUrl: "https://evil-books.google.com/x" },
    { finalUrl: "https://books.google.com.evil.example/x" },
    { finalUrl: "blob:chrome-extension://abc/123" },
  ]) {
    assert.equal(fromBookHost(item), false, `expected false for ${JSON.stringify(item)}`);
  }
});

test("urlVolumeId extracts ?id= only from https books.google.com or play.google.com URLs", () => {
  assert.equal(urlVolumeId("https://books.google.com/books/download/book.epub?id=abc_123&format=epub"), "abc_123");
  assert.equal(urlVolumeId("https://play.google.com/books/download?id=xyz-9"), "xyz-9");
  assert.equal(urlVolumeId("https://books.googleusercontent.com/books/content?id=abc"), null);
  assert.equal(urlVolumeId("http://books.google.com/books/download?id=abc"), null);
  assert.equal(urlVolumeId("https://books.google.com/books/download?id=bad/id"), null);
  assert.equal(urlVolumeId("https://books.google.com/books/download"), null);
  assert.equal(urlVolumeId("not a url"), null);
});

test("describePageUrl strips queries/hashes/data payloads, handles withheld URLs, and classifies sign-in and verification pages", () => {
  assert.equal(describePageUrl(""), "another page (outside Play Books)");
  assert.equal(describePageUrl(null), "another page (outside Play Books)");
  assert.equal(describePageUrl("https://books.googleusercontent.com/books/content?req=secret#frag"), "books.googleusercontent.com/books/content");
  assert.equal(describePageUrl("https://WWW.GOOGLE.COM/sorry/index?continue=secret"), "www.google.com/sorry/index");
  assert.equal(describePageUrl("https://sso.example.com/u/alice/token123?x=1"), "sso.example.com");
  assert.equal(describePageUrl("chrome-error://chromewebdata/"), "chrome-error://chromewebdata/");
  assert.equal(describePageUrl("about:blank"), "about:blank");
  assert.equal(describePageUrl("data:text/html,secret-payload"), "data:");
  assert.equal(describePageUrl("blob:https://play.google.com/123"), "blob:");
  assert.equal(describePageUrl("not a url"), "another page");

  assert.equal(classifyNavigationUrl("https://accounts.google.com/ServiceLogin?continue=x"), "signed-out");
  assert.equal(classifyNavigationUrl("https://www.google.com/sorry/index?continue=x"), "captcha");
  assert.equal(classifyNavigationUrl("https://google.com/sorry"), "captcha");
  // a /sorry path is a captcha wall on the accounts hosts too: it classifies before the
  // sign-in host check, not after it (r2 review)
  assert.equal(classifyNavigationUrl("https://accounts.google.com/sorry/index?continue=x"), "captcha");
  assert.equal(classifyNavigationUrl("https://accounts.books.google.com/sorry/"), "captcha");
  assert.equal(classifyNavigationUrl("https://books.googleusercontent.com/error"), "other");
  assert.equal(classifyNavigationUrl("chrome-error://chromewebdata/"), "other");
  // the per-book CAPTCHA page sits at the file's own address
  assert.equal(classifyNavigationUrl("https://books.google.com/books/download/A_Title.epub?id=x&capid=y&continue=z"), "book-captcha");
  assert.equal(classifyNavigationUrl("https://books.google.co.uk/books/download/%D7%90.pdf"), "book-captcha");
  assert.equal(classifyNavigationUrl("https://books.google.com/books/download/A_Title-epub.acsm?id=x"), "other");
  assert.equal(classifyNavigationUrl("https://books.google.com/books?id=x"), "other");
  assert.equal(classifyNavigationUrl("https://books.google.evil.com/books/download/A.epub"), "other");

  assert.equal(isScannedId("abcdAAAAYAAJ"), true);
  assert.equal(isScannedId("abcdBQAAQBAJ"), false, "a publisher's own edition");
  assert.equal(isScannedId("abcdefghEnIC"), false);
  assert.equal(isScannedId(undefined), false);

  assert.equal(isAudiobookId("AQAAAEabcdefgM"), true);
  assert.equal(isAudiobookId("AQAAAEa-_defgM"), true);
  assert.equal(isAudiobookId("AQAAAEabcdef"), false, "a 12-character book id");
  assert.equal(isAudiobookId("abcdBQAAQBAJ"), false);
  assert.equal(isAudiobookId(undefined), false);

  assert.equal(isGoogleHost("lh3.googleusercontent.com"), true);
  assert.equal(isGoogleHost("storage.googleapis.com"), true);
  assert.equal(isGoogleHost("books.google.com"), true);
  assert.equal(isGoogleHost("notgoogle.com"), false);
  assert.equal(isGoogleHost("example.com"), false);
});

test("Google country domains (google.<tld>, google.co.<cc>, google.com.<cc>) count as Google hosts and classify like google.com", () => {
  // hosts
  assert.equal(isGoogleHost("google.de"), true);
  assert.equal(isGoogleHost("www.google.de"), true);
  assert.equal(isGoogleHost("books.google.co.uk"), true);
  assert.equal(isGoogleHost("google.co.in"), true);
  assert.equal(isGoogleHost("books.google.com.au"), true);
  assert.equal(isGoogleHost("play.google.com.br"), true);
  // look-alikes stay outside
  assert.equal(isGoogleHost("notgoogle.de"), false);
  assert.equal(isGoogleHost("google.evil.com"), false);
  assert.equal(isGoogleHost("google.co.uk.evil.com"), false);
  assert.equal(isGoogleHost("googlex.de"), false);
  assert.equal(isGoogleHost("google.ninja"), false, "a made-up long TLD is not a Google country domain");

  // navigation classes
  assert.equal(classifyNavigationUrl("https://www.google.de/sorry/index?continue=x"), "captcha");
  assert.equal(classifyNavigationUrl("https://google.co.in/sorry/"), "captcha");
  assert.equal(classifyNavigationUrl("https://accounts.google.de/ServiceLogin?continue=x"), "signed-out");
  assert.equal(classifyNavigationUrl("https://accounts.google.co.uk/ServiceLogin"), "signed-out");
  assert.equal(classifyNavigationUrl("https://accounts.google.com.au/ServiceLogin"), "signed-out");
  assert.equal(classifyNavigationUrl("https://books.google.com.br/sorry/"), "captcha");
  // only the sign-in host itself is "signed-out": an accounts. label on another Google
  // service is not a sign-in wall and must not end the run
  assert.equal(classifyNavigationUrl("https://accounts.books.google.com/foobar"), "other");
  assert.equal(classifyNavigationUrl("https://accounts.foo.google.de/settings"), "other");
  assert.equal(classifyNavigationUrl("https://accounts.google.com.evil.com/x"), "other");
  // a country domain that is neither sign-in nor verification is still just "other"
  assert.equal(classifyNavigationUrl("https://www.google.de/settings"), "other");
  assert.equal(classifyNavigationUrl("https://google.de.evil.com/sorry/"), "other");
  // describePageUrl now shows host+path for country domains too
  assert.equal(describePageUrl("https://www.google.de/sorry/index?continue=x"), "www.google.de/sorry/index");
});
