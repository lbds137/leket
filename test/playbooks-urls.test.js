// src/modules/playbooks/urls.js: the library filters, the ACSM download URL, file names.
import { test } from "node:test";
import assert from "node:assert/strict";
import { libraryUrl, authuserOf, acsmUrl, saveName, isAcsm, formatOfFile } from "../src/modules/playbooks/urls.js";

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
});

test("isAcsm refuses an HTML or empty body and passes anything else", () => {
  assert.equal(isAcsm({ mime: "application/vnd.adobe.adept+xml", fileSize: 1200 }), true);
  assert.equal(isAcsm({ mime: "application/octet-stream", fileSize: 1200 }), true);
  assert.equal(isAcsm({ mime: "text/html; charset=utf-8", fileSize: 5000 }), false);
  assert.equal(isAcsm({ mime: "application/vnd.adobe.adept+xml", fileSize: 0 }), false);
  assert.equal(isAcsm(undefined), false);
});

test("formatOfFile reads epub or pdf from a file name", () => {
  assert.equal(formatOfFile("/home/x/Play Books/T (v).PDF"), "pdf");
  assert.equal(formatOfFile("t.epub"), "epub");
  assert.equal(formatOfFile("t.acsm"), null);
  assert.equal(formatOfFile(""), null);
});
