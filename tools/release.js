#!/usr/bin/env node
// The release zip: only the files the extension loads, under one `leket/` folder, so a
// person installing with Load unpacked downloads the extension and nothing else (no
// test/, docs/, bin/, backlog/). The list is the closure of what this repo's code loads
// in the forms it uses (a scanner for those forms, not a JavaScript parser), starting
// from manifest.json:
//   - the manifest's own entries (popup, icons, service worker, content scripts, ...);
//     a manifest key this file doesn't know throws, since it may name files;
//   - an HTML page's <script src>, <link href> and <img src> (<iframe>, <source>,
//     <video> and <audio> src, importScripts() and new Worker() are not followed — none
//     today; a new one reds the orphan test unless something else already reaches the
//     file, the CLI included);
//   - a script's static imports (`import ... from`, `export ... from`, bare `import "x"`)
//     and literal dynamic imports;
//   - a stylesheet's @import and url(...);
//   - extension-root paths written as string literals ("src/modules/x/page.html"), the
//     form chrome.scripting.executeScript({ files }), chrome.runtime.getURL and the
//     background's page table use. A computed path is invisible: write it out whole.
//     Scripts only: an HTML page's attributes resolve relatively (never also as root
//     paths), and an inline script naming a root literal isn't root-scanned (none today).
//     Only literals under src/ or icons/ count, so a file loaded by string from anywhere
//     else (a root offscreen.html, a _locales/ folder) needs its folder added here and to
//     the test's orphan walk (default_locale, which brings _locales/, throws as unknown).
// The scanner matches text, comments included: `// export rows from "x"` reads as a load
// of x, and a missing x throws. That fails loudly, never silently; reword the comment.
// A reference to a file that isn't there, a symlink, or a path out of the folder throws:
// a release never ships a broken load. test/release.test.js catches the other miss, a
// file nothing here reaches. The folder name stays `leket` across versions so that
// unzipping an update over the same place keeps it the same extension to Chrome.
//
//   node tools/release.js OUT_DIR    writes OUT_DIR/leket-<version>.zip (via `zip`, deflated)
//                                     and prints its path
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, utimesSync } from "node:fs";
import { dirname, join, posix, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
// a folder name, not a version: see the header
export const FOLDER = "leket";
// every entry's time in the zip: any fixed time will do, so builds are reproducible
const STAMP = new Date(Date.UTC(2020, 0, 1));

// manifest keys that name no file; any other key not read below throws
const NO_FILES = new Set(["manifest_version", "name", "short_name", "version", "version_name", "description",
  "minimum_chrome_version", "permissions", "optional_permissions", "host_permissions", "optional_host_permissions",
  "author", "homepage_url", "key", "update_url", "incognito", "offline_enabled", "content_security_policy",
  "externally_connectable", "commands"]);
const READ = new Set(["action", "icons", "background", "content_scripts", "web_accessible_resources",
  "options_page", "options_ui", "side_panel", "devtools_page", "chrome_url_overrides"]);

// the manifest keys that name files, as root-relative paths
export function manifestFiles(manifest) {
  for (const k of Object.keys(manifest)) {
    if (!NO_FILES.has(k) && !READ.has(k)) throw new Error(`manifest.json has "${k}", which tools/release.js doesn't read: teach it which files that key names`);
  }
  const out = [];
  const add = (v) => {
    if (typeof v === "string") out.push(v);
    else if (Array.isArray(v)) v.forEach(add);
    else if (v && typeof v === "object") Object.values(v).forEach(add);
  };
  add(manifest.action?.default_popup);
  add(manifest.action?.default_icon);
  add(manifest.icons);
  add(manifest.background?.service_worker);
  for (const c of manifest.content_scripts ?? []) { add(c.js); add(c.css); }
  for (const w of manifest.web_accessible_resources ?? []) add(w.resources);
  add(manifest.options_page);
  add(manifest.options_ui?.page);
  add(manifest.side_panel?.default_path);
  add(manifest.devtools_page);
  add(manifest.chrome_url_overrides);
  for (const p of out) if (/[*?]/.test(p)) throw new Error(`manifest.json names a pattern (${p}): list its files instead`);
  return ["manifest.json", ...out];
}

const SCRIPT = /\.(?:js|mjs)$/;
const external = (ref) => /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(ref);
// what a file loads, as root-relative paths (not yet checked: closure() does that).
// Relative references resolve against the file's own folder; a leading "/" is the root
export function references(path, text) {
  const refs = [];
  const rel = (ref) => {
    ref = ref.split(/[?#]/)[0];
    if (!ref || external(ref)) return;
    refs.push(ref.startsWith("/") ? ref.slice(1) : posix.join(posix.dirname(path), ref));
  };
  if (path.endsWith(".html")) {
    // (?<![\w-]): src=, not data-src=
    for (const m of text.matchAll(/<(?:script|img)\b[^>]*?(?<![\w-])src\s*=\s*["']([^"']+)["']/gi)) rel(m[1]);
    for (const m of text.matchAll(/<link\b[^>]*?(?<![\w-])href\s*=\s*["']([^"']+)["']/gi)) rel(m[1]);
  } else if (SCRIPT.test(path)) {
    for (const m of text.matchAll(/\b(?:import|export)\b[^'"`;]*?\bfrom\s*["']([^"']+)["']/g)) rel(m[1]);
    for (const m of text.matchAll(/\bimport\s*["']([^"']+)["']/g)) rel(m[1]);
    for (const m of text.matchAll(/\bimport\(\s*["']([^"']+)["']\s*\)/g)) rel(m[1]);
  } else if (path.endsWith(".css")) {
    for (const m of text.matchAll(/@import\s+["']([^"']+)["']/g)) rel(m[1]);
    for (const m of text.matchAll(/url\(\s*["']?([^"')\s]+)["']?\s*\)/g)) rel(m[1]);
  }
  if (SCRIPT.test(path)) {
    // with or without a leading "/" (Chrome takes both for getURL and executeScript files);
    // scripts only — an HTML attribute's relative path must not also read as a root path
    for (const m of text.matchAll(/["'`]\/?((?:src|icons)\/[\w./-]+\.(?:js|mjs|html|css|json|png|svg|gif|jpe?g|webp|ico|woff2?|ttf|otf))["'`?#]/g)) refs.push(m[1]);
  }
  return refs;
}

// a root-relative path, normalized and kept inside `root` as a plain file, or a throw
// naming who asked for it
function checked(root, path, asker) {
  const name = posix.normalize(path);
  if (!name || name === "." || name === ".." || name.startsWith("../") || posix.isAbsolute(name) || /[\\:\0]/.test(name)) {
    throw new Error(`${asker} reaches outside the extension: ${path}`);
  }
  const abs = join(root, name);
  if (!existsSync(abs)) throw new Error(`${asker} loads ${name}, which isn't there`);
  // lstat: a symlink could point anywhere, so none is followed
  const st = lstatSync(abs);
  if (st.isSymbolicLink()) throw new Error(`${asker} loads ${name}, a symlink: ship the file itself`);
  if (!st.isFile()) throw new Error(`${asker} loads ${name}, which isn't a file`);
  for (let d = dirname(name); d !== "."; d = dirname(d)) {
    if (lstatSync(join(root, d)).isSymbolicLink()) throw new Error(`${asker} loads ${name}, under the symlink ${d}`);
  }
  return name;
}

// the closure from `seeds`, sorted; `root` is where the files are read
export function closure(root, seeds) {
  const seen = new Set();
  const todo = seeds.map((s) => [s, "manifest.json"]);
  while (todo.length) {
    const [raw, asker] = todo.shift();
    const path = checked(root, raw, asker);
    if (seen.has(path)) continue;
    seen.add(path);
    if (SCRIPT.test(path) || /\.(?:html|css)$/.test(path)) {
      for (const r of references(path, readFileSync(join(root, path), "utf8"))) todo.push([r, path]);
    }
  }
  return [...seen].sort();
}

// every file the release holds, root-relative and sorted; LICENSE rides along (MIT asks
// that the notice travel with copies)
export function releaseFiles(root = ROOT) {
  const manifest = JSON.parse(readFileSync(join(root, "manifest.json"), "utf8"));
  return closure(root, [...manifestFiles(manifest), "LICENSE"]);
}

export function version(root = ROOT) {
  const v = JSON.parse(readFileSync(join(root, "manifest.json"), "utf8")).version;
  if (!/^\d+\.\d+\.\d+$/.test(v)) throw new Error(`manifest.json's version (${v}) isn't X.Y.Z`);
  return v;
}

// OUT_DIR/leket-<version>.zip holding FOLDER/<each release file>; returns its path. An
// earlier zip of the same name is replaced only once the new one is written
export function writeZip(outDir, root = ROOT) {
  // absolute: zip runs with the stage as its cwd, where a relative OUT_DIR means nothing
  outDir = resolve(outDir);
  const files = releaseFiles(root);
  const zip = join(outDir, `leket-${version(root)}.zip`);
  mkdirSync(outDir, { recursive: true });
  const stage = mkdtempSync(join(outDir, ".stage-"));
  try {
    for (const f of files) {
      mkdirSync(dirname(join(stage, FOLDER, f)), { recursive: true });
      copyFileSync(join(root, f), join(stage, FOLDER, f));
      // one fixed time on every entry, so two builds of a commit are byte for byte the same
      utimesSync(join(stage, FOLDER, f), STAMP, STAMP);
    }
    // -X: no extra attributes (uid/gid, times beyond the DOS stamp); -D: no folder entries;
    // TZ=UTC: a DOS stamp is local time, so the stamps don't vary with the builder's zone
    execFileSync("zip", ["-qrXD", join(stage, "out.zip"), FOLDER], { cwd: stage, stdio: ["ignore", "ignore", "inherit"], env: { ...process.env, TZ: "UTC" } });
    renameSync(join(stage, "out.zip"), zip);
    return zip;
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const out = process.argv[2];
  if (!out) { console.error("usage: node tools/release.js OUT_DIR"); process.exit(1); }
  try { console.log(writeZip(out)); } catch (e) { console.error(`release: ${e.message}`); process.exit(1); }
}
