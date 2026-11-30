// Every extension page someone sees links the shared sheet, src/lib/leket.css, at a path
// that resolves: without it a page loses its tokens, focus ring and the .warn bar and ✓
// that carry its status in more than colour, and neither the unit tests nor the smoke
// would notice.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SHEET = join(ROOT, "src/lib/leket.css");
// an offscreen document is never shown, so it has nothing to style
const UNSHOWN = new Set(["src/modules/reddit/offscreen.html"]);

const pages = (dir) => readdirSync(dir).flatMap((name) => {
  const p = join(dir, name);
  return statSync(p).isDirectory() ? pages(p) : name.endsWith(".html") ? [p] : [];
});

test("every shown extension page links src/lib/leket.css at a path that resolves", () => {
  const found = pages(join(ROOT, "src")).map((p) => relative(ROOT, p));
  assert.ok(found.length >= 8, `found only ${found.length} pages: is the walk reading src/?`);
  for (const page of found.filter((p) => !UNSHOWN.has(p))) {
    const html = readFileSync(join(ROOT, page), "utf8");
    const hrefs = [...html.matchAll(/<link\b[^>]*\brel="stylesheet"[^>]*\bhref="([^"]+)"/g)].map((m) => m[1]);
    const sheet = hrefs.find((h) => h.endsWith("leket.css"));
    assert.ok(sheet, `${page} doesn't link leket.css`);
    const target = resolve(ROOT, dirname(page), sheet);
    assert.equal(target, SHEET, `${page} links ${sheet}, which is not src/lib/leket.css`);
    assert.ok(existsSync(target));
  }
  for (const p of UNSHOWN) assert.ok(found.includes(p), `${p} is gone: drop it from UNSHOWN`);
});
