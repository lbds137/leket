// src/modules/playbooks/urls.js: the library filters, the ACSM download URL, file names.
import { test } from "node:test";
import assert from "node:assert/strict";
import { libraryUrl, authuserOf, acsmUrl, saveName, isAcsm, formatOfFile, describeDownload, bookFormatOf, fromBookHost } from "../src/modules/playbooks/urls.js";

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

test("saveName caps long multi-byte titles and ids within 255 UTF-8 bytes on code-point boundaries", () => {
  const baseOf = (p) => {
    assert.ok(p.startsWith("Play Books/"));
    return p.slice("Play Books/".length);
  };
  // long Hebrew title (2 bytes/char): 120 chars would be 240 B + suffix > 255 B under UTF-16 slice
  const hebrew = saveName("\u05e1".repeat(150), "abcdCQAAQBAJ", "acsm");
  const hebrewBase = baseOf(hebrew);
  assert.ok(Buffer.byteLength(hebrewBase, "utf8") <= 255, `Hebrew base name ${Buffer.byteLength(hebrewBase, "utf8")} B > 255`);
  assert.ok(hebrewBase.endsWith(" (abcdCQAAQBAJ).acsm"));
  assert.equal(hebrewBase, `${"\u05e1".repeat(90)} (abcdCQAAQBAJ).acsm`);

  // long CJK title (3 bytes/char) with a long id still stays within 255 UTF-8 bytes
  const cjk = saveName("\u5b57".repeat(100), "x".repeat(80), "epub");
  const cjkBase = baseOf(cjk);
  assert.ok(Buffer.byteLength(cjkBase, "utf8") <= 255, `CJK base name ${Buffer.byteLength(cjkBase, "utf8")} B > 255`);
  assert.ok(cjkBase.endsWith(` (${"x".repeat(64)}).epub`));
  assert.equal(cjkBase.slice(0, 60), "\u5b57".repeat(60));

  // astral characters (4 bytes UTF-8, surrogate pair in UTF-16): never split at the byte cap
  const exactAstral = saveName(`${"a".repeat(176)}\u{1f4d6}extra`, "v6", "acsm");
  assert.ok(exactAstral.isWellFormed());
  assert.equal(baseOf(exactAstral), `${"a".repeat(176)}\u{1f4d6} (v6).acsm`);

  for (const pad of [177, 178, 179]) {
    const straddle = saveName(`${"a".repeat(pad)}\u{1f4d6}tail`, "v7", "acsm");
    assert.ok(straddle.isWellFormed(), `pad=${pad} split a surrogate pair`);
    assert.equal(baseOf(straddle), `${"a".repeat(pad)} (v7).acsm`);
    assert.ok(Buffer.byteLength(baseOf(straddle), "utf8") <= 255);
  }

  // multi-byte / astral id is also capped by UTF-8 bytes without splitting surrogates
  const astralId = saveName("\u05d0".repeat(120), `${"i".repeat(62)}\u{1f4d6}rest`, "pdf");
  assert.ok(astralId.isWellFormed());
  assert.ok(Buffer.byteLength(baseOf(astralId), "utf8") <= 255);
  assert.ok(baseOf(astralId).endsWith(` (${"i".repeat(62)}).pdf`));

  // trailing dot or space exposed by byte truncation is stripped cleanly
  assert.equal(baseOf(saveName(`${"a".repeat(179)}. more`, "v8", "acsm")), `${"a".repeat(179)} (v8).acsm`);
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
