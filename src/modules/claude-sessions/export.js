// The export half, ported from dev-docs/browser/claude-sessions-export.js — the script
// is the spec. Lists nothing itself: it takes the session Map listSessions built, fetches
// each session's events, and hands the run's part files (~150 MB each, flushed only at
// session boundaries) and the done marker to callbacks — the page's saves live there, so
// this module stays pure (no chrome, no DOM, no Blob). The invariants the design doc
// names are structural here: a half-fetched session's lines are discarded (the split
// treats each session's lines as whole, so a truncation would corrupt the archive), and
// the marker call sits after the final flush in this function's own control flow.
import { API_ORIGIN } from "./listing.js";
import { assignedJson } from "../../lib/paste.js";
import { plural } from "../../lib/plural.js";

// Cap on a known-list file loaded through the page's file picker: even 100k sessions is
// ~5 MB, whereas accidentally picking a 150 MB export part file would freeze the tab.
export const MAX_KNOWN_BYTES = 10 * 1024 * 1024;

// the run's key, YYYY-MM-DDTHHMMSS in UTC: two runs, even in one minute, never share file names, so
// bin/claude-sessions-weekly splits each run on its own instead of merging them. A
// resumed run (PART_START) takes a fresh run key on purpose — the first run's parts,
// markerless, wait for weekly's 24 h STALE_HOURS fallback and ingest then (weekly's
// ingest step: "no end marker after 24 h; taking the part file(s) as they are"), so
// nothing is orphaned by the new key.
export const runKey = (date = new Date()) => date.toISOString().slice(0, 19).replaceAll(":", "");

const partName = (run, n) => `claude-sessions-${run}-part${String(n).padStart(2, "0")}.jsonl`;
const markerName = (run) => `claude-sessions-${run}-done.json`;

// The incremental payload in any shape Deck's archive tools give her: plain JSON
// {archived id: last event ISO timestamp} (claude-sessions-known.json from
// claude-sessions-split --known-json, or seen.json), just the window.CLAUDE_EXPORT_KNOWN
// = {...}; line, or the whole legacy --incremental-js file — assignedJson strips the
// last two. Every value must be a valid calendar ISO-8601 instant with an explicit
// timezone (Z or ±HH:MM) so picking a wrong JSON file (like a -done.json marker or
// titles-as-of.json) or a timezone-less/rolled-over date refuses up front instead of
// silently skipping or fetching every session. Leading session_ prefixes are normalized.
const ISO_INSTANT = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;
const isIsoInstant = (value) => {
  if (typeof value !== "string") return false;
  const m = ISO_INSTANT.exec(value);
  if (!m) return false;
  const [, y, mo, d, h, mi, s] = m.map(Number);
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 59) return false;
  const check = new Date(Date.UTC(y, mo - 1, d));
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) return false;
  return Number.isFinite(Date.parse(value));
};
const KNOWN_SHAPES = "Load claude-sessions-known.json, or paste a bare {archived id: ISO timestamp} JSON object, a window.CLAUDE_EXPORT_KNOWN = {...}; line, or a legacy --incremental-js file.";

export function parseKnown(text) {
  if (!String(text ?? "").trim()) return {};
  const t = assignedJson(text, "CLAUDE_EXPORT_KNOWN");
  let raw;
  try {
    raw = JSON.parse(t);
  } catch {
    throw new Error("Couldn't parse the known map. " + KNOWN_SHAPES);
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("The known map isn't an object. " + KNOWN_SHAPES);
  }
  const known = {};
  for (const [key, value] of Object.entries(raw)) {
    const bare = key.replace(/^session_/, "");
    if (!bare) {
      throw new Error("The known map has an empty session id. " + KNOWN_SHAPES);
    }
    if (!isIsoInstant(value)) {
      throw new Error(`The known map's value for "${key}" isn't an ISO timestamp — this doesn't look like a known-sessions file. ` + KNOWN_SHAPES);
    }
    // if both bare and session_-prefixed keys appear for the same session, keep the newer stamp;
    // defineProperty keeps even special keys like "__proto__" as own data properties
    if (!Object.hasOwn(known, bare) || Date.parse(value) > Date.parse(known[bare])) {
      Object.defineProperty(known, bare, { value, enumerable: true, writable: true, configurable: true });
    }
  }
  return known;
}

// Live summary under the Export section's already-archived box: shows how many archived
// sessions will be skipped, warns when empty (full export), or surfaces a parse error
// before Export is clicked.
export function knownNote(text, fileName = "") {
  if (!String(text ?? "").trim()) {
    return {
      text: "Empty — Export will fetch every session (full export). Load claude-sessions-known.json for an incremental run.",
      cls: "advice",
      known: {},
    };
  }
  try {
    const known = parseKnown(text);
    const n = Object.keys(known).length;
    if (n === 0) {
      return {
        text: (fileName ? `Loaded 0 archived sessions from ${fileName}` : "0 archived sessions") + " — Export will fetch every session.",
        cls: "advice",
        known,
      };
    }
    return {
      text: (fileName ? `Loaded ${plural(n, "archived session")} from ${fileName}` : plural(n, "archived session")) + " — Export will skip unchanged ones.",
      cls: "ok",
      known,
    };
  } catch (err) {
    const msg = (err && err.message) || String(err);
    return { text: fileName ? `${fileName}: ${msg}` : msg, cls: "warn", known: null };
  }
}

// The resume payload: the console's post-failure line, either statement, either order,
// each optional (`window.CLAUDE_EXPORT_SKIP = [...ids]; window.CLAUDE_EXPORT_PART_START
// = 3;` — `;` separators optional at the end), or the bare skip-id array. Blank pastes
// nothing: a full export. "5" alone is junk — PART_START travels in the line form.
export function parseResume(text) {
  const t = String(text ?? "").trim();
  if (!t) return { skip: [], partStart: 0 };
  const shapes = " Paste the console's resume line (window.CLAUDE_EXPORT_SKIP = [...]; window.CLAUDE_EXPORT_PART_START = N;) or the bare skip-id JSON array.";
  const out = { skip: [], partStart: 0 };
  let matched = false;
  // `\[[^\]]*\]` stops at the first `]`: a skip array containing one would cut the
  // match short — but real session ids (`[A-Za-z0-9_-]`) never contain one, so the
  // generated line is always safe
  const sm = /window\.CLAUDE_EXPORT_SKIP\s*=\s*(\[[^\]]*\])/.exec(t);
  if (sm) {
    matched = true;
    try {
      out.skip = JSON.parse(sm[1]);
    } catch {
      throw new Error("Couldn't parse the skip ids inside window.CLAUDE_EXPORT_SKIP = [...]." + shapes);
    }
    if (!Array.isArray(out.skip) || !out.skip.every((id) => typeof id === "string")) {
      throw new Error("The skip list isn't an array of session ids." + shapes);
    }
  }
  const pm = /window\.CLAUDE_EXPORT_PART_START\s*=\s*(\d+)/.exec(t);
  if (pm) {
    matched = true;
    out.partStart = Number(pm[1]);
  }
  if (!matched) {
    try {
      const arr = JSON.parse(t);
      if (Array.isArray(arr) && arr.every((id) => typeof id === "string")) return { skip: arr, partStart: 0 };
    } catch { /* junk below */ }
    throw new Error("Couldn't parse the resume line." + shapes);
  }
  return out;
}

// The run. opts:
// - fetch: the events go out through it (the page passes its own);
// - known/skip/partStart: the pasted resume + incremental state (parseKnown/parseResume);
// - run: the run key (defaults to runKey() at call time — the page takes it at click);
// - threshold: the flush check's count, strict > (the script's 150 MB, per the design
//   doc's "the scripts are the spec"). The count is UTF-16 code units (the script's
//   `line.length`), not bytes — a non-ASCII part can land slightly above 150 MB on disk;
// - timeoutMs: each events page's own timeout (a fresh AbortSignal per fetch); a page
//   that times out fails its session like any other thrown fetch;
// - onFlush(lines, name, state, ids): a part save — may throw, and the throw STOPS the run:
//   later sessions are not fetched, the final flush and the marker never run (a hole in
//   the part numbering would make weekly split see a hole as a complete run). state is the
//   save record as of before this part — { savedIds, partStart } — so the page can build
//   its resume line from what actually saved; a part counts only once its save resolves.
//   ids are this part's own session ids in flush order (a session whose fetch failed is
//   never among them): a stopped part's late landing rebuilds the resume line from them,
//   so the page need not keep the part's lines alive to re-scan them;
// - onMarker(payload, name): the done marker — called last, after the final flush,
//   even when every session failed or was skipped;
// - onProgress(done, total, events, failedCount): done counts skipped sessions too.
export async function exportSessions(sessions, opts = {}) {
  const { fetch: doFetch = fetch, known = {}, skip = [], partStart = 0,
    run = runKey(), threshold = 150 * 1048576, timeoutMs = 60_000, onFlush, onMarker, onProgress } = opts;

  // Incremental pre-pass (the script's lines 50–59): a known session is skipped unless
  // the list shows newer activity; one missing from the archive (new, or failed last
  // time — known lacks it) is always fetched. This mutates skip BEFORE the fetch loop.
  const skipSet = new Set(skip);
  const parseTime = (v) => {
    const t = typeof v === "string" ? Date.parse(v) : NaN;
    return Number.isFinite(t) ? t : null;
  };
  const activity = (s) => parseTime(s.last_event_at || s.updated_at || "");
  let unchanged = 0, noActivityField = 0;
  for (const s of sessions.values()) {
    const bare = s.id.replace(/^session_/, "");
    // parseKnown normalizes keys to bare ids; also checking s.id covers direct callers
    // passing an un-normalized known map with session_-prefixed keys
    const tBare = Object.hasOwn(known, bare) ? parseTime(known[bare]) : null;
    const tFull = Object.hasOwn(known, s.id) ? parseTime(known[s.id]) : null;
    const seen = tBare !== null && tFull !== null ? Math.max(tBare, tFull) : (tBare ?? tFull);
    if (seen === null) continue;
    const act = activity(s);
    if (act === null) noActivityField++;
    else if (act <= seen) { skipSet.add(s.id); unchanged++; }
  }

  // One record with every listed session's current title, so the archive's index
  // follows renames even for sessions this run skips. It starts the buffer and does
  // NOT count toward partBytes — the script's exact quirk, ported as-is.
  const titlesLine = JSON.stringify({ _titles: Object.fromEntries([...sessions.values()].map((s) => [s.id, s.title])) }) + "\n";
  let buffer = [titlesLine];
  // what this buffer holds, feeding the flush state's chain view (what is on disk
  // across the whole run chain, pasted skip included): a session's id joins it when its
  // lines join the buffer, once per session, and is promoted into savedIds only when
  // that part's save resolves
  let bufferIds = [];
  let partBytes = 0;
  let partNo = partStart;
  const total = sessions.size;
  let done = 0, events = 0;
  const failed = [];
  // promoted only after a part's onFlush RESOLVES — a refused or silent save promotes
  // nothing, so its part number is not counted and its ids are not advised as saved
  let savedIds = [];
  let savedParts = 0;

  const headers = { "anthropic-version": "2023-06-01" };

  const flush = async () => {
    if (!buffer.length) return;
    const lines = buffer;
    const ids = bufferIds;
    // the buffer lets go of the strings here; the page's Blob is built from `lines` at the
    // top of onFlush and the page keeps no reference past it (a stop keeps `ids`, not
    // `lines`), so they become collectable once the save settles and this frame and
    // onFlush's unwind — not held on by a stopped run's state until the next click
    buffer = [];
    bufferIds = [];
    partBytes = 0;
    // the CHAIN view as of before this part, for the page's resume line if the save
    // stops the run: the pasted skip (already on disk from the earlier run) seeds
    // savedIds, and partStart + savedParts == partNo continues the chain's numbering
    // (every earlier flush resolved before this one is reached — the flushes are
    // sequential). The run's return.savedIds stays run-scoped below: it means what THIS
    // run landed.
    const state = { savedIds: [...skip, ...savedIds], partStart: partStart + savedParts };
    await onFlush(lines, partName(run, ++partNo), state, [...ids]);
    savedIds.push(...ids);
    savedParts++;
  };

  for (const s of sessions.values()) {
    if (skipSet.has(s.id)) {
      done++;
      if (onProgress) onProgress(done, total, events, failed.length);
      // the script's continue also skips the flush check on skipped iterations
      continue;
    }
    // A session's lines join the part only once ALL its pages arrived: a half-fetched
    // session would replace its complete transcript in the archive (the split treats
    // each session's lines as whole). A thrown page fetch or the repeated-cursor guard
    // below leaves the lines discarded and the session failed; the walk continues.
    const lines = [];
    let cursor = null;
    const seenCursors = new Set();
    let page = 0;
    try {
      do {
        // A cursor that already ran must not run again: throw rather than loop forever.
        // listing.js breaks silently instead — a listing truncation is recoverable on
        // rerun, but a silent break here would join PARTIAL lines into a part, a
        // permanent corruption; so this walk fails the session instead.
        if (cursor != null && seenCursors.has(cursor)) throw new Error(`events walk repeated cursor ${cursor}`);
        if (cursor != null) seenCursors.add(cursor);
        const url = `${API_ORIGIN}/v1/code/sessions/${encodeURIComponent(s.id)}/events?limit=500`
          + (cursor ? `&cursor=${encodeURIComponent(cursor)}` : "");
        // a fresh signal per page, as in listing/rename/delete: a hung page fails this
        // session (the catch below) instead of holding the run, and its button, forever
        page++;
        let r, j;
        try {
          r = await doFetch(url, { credentials: "include", headers, signal: AbortSignal.timeout(timeoutMs) });
          if (!r.ok) throw new Error(`events HTTP ${r.status}`);
          // the signal covers the body read too, so a stalled body times out the same way
          j = await r.json();
        } catch (err) {
          // name the page and the limit, like etsy's "timed out after N s at offset";
          // the engine's own wording ("aborted due to timeout") says neither
          if (err?.name === "TimeoutError") throw new Error(`events page ${page} timed out after ${timeoutMs / 1000} s`);
          throw err;
        }
        // no data array must fail the session: read as empty, it would save as 0 events
        // and be promoted into the skip list, never fetched again
        if (!Array.isArray(j?.data)) throw new Error(`events page ${page}: no data list (the API shape changed)`);
        for (const e of j.data) {
          lines.push(JSON.stringify({ ...e.payload, _session: s.id, _title: s.title, _event_type: e.event_type, _created_at: e.created_at, _seq: e.sequence_num }) + "\n");
        }
        // the listing's rule: an empty page ends the walk whatever cursor came with it
        cursor = j.data.length ? j.next_cursor : null;
      } while (cursor);
      for (const line of lines) {
        buffer.push(line);
        partBytes += line.length;
      }
      bufferIds.push(s.id);
      events += lines.length;
    } catch (err) {
      failed.push(`${s.id}: ${err.message}`);
    }
    // strict >: a part at exactly the threshold rides the next flush
    if (partBytes > threshold) await flush();
    done++;
    if (onProgress) onProgress(done, total, events, failed.length);
  }

  // Always, even for an all-skipped run: the buffer still holds the titles line, so the
  // run still writes its titles-only part. Only after this may the marker go out.
  await flush();

  // The end marker: bin/claude-sessions-weekly ingests this run's parts only once it
  // exists, so a pause mid-export never splits half a run — and it sits here, after the
  // final flush, in the control flow itself, not in caller discipline.
  await onMarker({ parts: partNo, sessions: sessions.size, events, failed: failed.length }, markerName(run));

  return { parts: partNo, sessions: sessions.size, events, failed, unchanged, noActivityField, savedIds: [...savedIds] };
}
