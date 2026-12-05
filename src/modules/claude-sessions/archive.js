// The archive half (TASK-96): Delete's guard, pointed at the archive endpoint —
// POST /v1/code/sessions/session_<id>/archive — observed live before this port (200
// archives; the session still lists, status "archived", so it reverses without a
// second endpoint here). The selector is wider than Delete's: a title prefix and/or a
// title regex (both set must both match), plus the preset's two status rules. The guard
// stays Delete's whole mechanism: the dry run pins its criteria and the exact ids it
// listed, the typed confirm count must equal the fresh re-list, and the FIRST archive is
// proven by a fresh listing (status "archived") before the rest run — the endpoint is
// young in this repo, and a 200 that archived nothing must not wave the rest through.
// Later items are NOT individually read back: one proof costs a full listing, and an
// uncertain archive is discoverable in the session list, unlike an uncertain delete.
import { API_ORIGIN } from "./listing.js";
import { sid, diagnosticText, notSentDetail, httpDetail, isAmbiguousHttpError, isTimeoutHttpError, originStopParts } from "./rename.js";

// U+00B7 MIDDLE DOT, built from its codepoint so the source carries it whatever a
// transport does to literal non-ASCII; the tests pin the built strings at runtime.
const DOT = String.fromCharCode(0xb7);

// The preset's title rule, exactly as the regex box carries it (visible and editable):
// the cloud-test form ("<Project> · cloud test", anchored — a title only ending in the
// pair matches) or the old run-name form <label>-<10 hex>-<YYYYMMDDTHHMMSSZ> —
// bin/cloud-test names its runs <label>-<sha10>-<UTC time> with label [A-Za-z0-9._-]
// (1 to 40 chars), sha10 lower hex.
export const CLOUD_RUNS_SOURCE = `${DOT} cloud test$|^[A-Za-z0-9._-]{1,40}-[0-9a-f]{10}-\\d{8}T\\d{6}Z$`;

// The selector: a prefix and/or a regex, refused when both are blank — an empty one
// would match every session, and the archive runs on whatever matches. Returns the
// criteria exactly as stored and compared at archive time: the texts as typed (a
// trailing space in a prefix is a real character, as in Delete), the boxes as booleans.
export function checkCriteria({ prefix, regexSource, onlyCompleted, excludeRunning } = {}) {
  const p = typeof prefix === "string" ? prefix : "";
  const r = typeof regexSource === "string" ? regexSource : "";
  if (!p.trim() && !r.trim()) {
    throw new Error("Type a prefix or a regex first: nothing matches an empty one, and the archive runs on whatever matches.");
  }
  return { prefix: p, regexSource: r, onlyCompleted: Boolean(onlyCompleted), excludeRunning: Boolean(excludeRunning) };
}

// criteria → the compiled regex; a regex that doesn't compile refuses before any
// listing, saying what to do about it. The prefix needs no compiling.
export function compileCriteria(criteria) {
  try {
    return { ...criteria, regex: criteria.regexSource ? new RegExp(criteria.regexSource) : null };
  } catch (err) {
    throw new Error(`The regex doesn't compile (${(err && err.message) || err}) — fix it, or empty the box and use the prefix.`);
  }
}

// The matches, per the criteria. A session with no string title can't match a title
// rule. The status rules apply only when their box is ticked: status_bucket exactly
// "completed"; a worker_status that isn't the string "running" (absent included) is not
// running. A session whose status reads "archived" is never a hit — archiving it again
// would be a request with no effect — but it is counted, so the note can say what was
// skipped: what the list draws is exactly what Archive would send.
export function findArchiveHits(sessions, criteria) {
  const { regex } = compileCriteria(criteria);
  const hits = [];
  let archived = 0;
  for (const s of sessions.values()) {
    const title = typeof s.title === "string" ? s.title : null;
    if (title === null) continue;
    if (criteria.prefix && !title.startsWith(criteria.prefix)) continue;
    if (regex && !regex.test(title)) continue;
    if (criteria.onlyCompleted && s.status_bucket !== "completed") continue;
    if (criteria.excludeRunning && s.worker_status === "running") continue;
    if (s.status === "archived") { archived++; continue; }
    hits.push(s);
  }
  return { hits, archived };
}

// whether two criteria differ in any box, at note time (the stale marker) and at
// archive time (the refusal)
export function criteriaChanged(a, b) {
  return a.prefix !== b.prefix || a.regexSource !== b.regexSource
    || Boolean(a.onlyCompleted) !== Boolean(b.onlyCompleted)
    || Boolean(a.excludeRunning) !== Boolean(b.excludeRunning);
}

// The line over the Archive list — Delete's matchNote with the wider criteria named.
// The list is the dry run's matches and Archive archives every one of them, shown by
// the search or not; the search only narrows what is drawn. The already-archived count
// says what the dry run skipped. A selector edited since the dry run is named: the list
// (and the archive) still belong to the dry run's criteria until it runs again.
export function archiveMatchNote({ listed, matches, shown, cap, skippedArchived, criteria, boxCriteria }) {
  const rules = [];
  if (criteria.prefix) rules.push(`titled with "${criteria.prefix}"`);
  if (criteria.regexSource) rules.push(`whose title matches /${criteria.regexSource}/`);
  if (criteria.onlyCompleted) rules.push("finished runs only (status_bucket completed)");
  if (criteria.excludeRunning) rules.push("running ones left (worker_status isn't running)");
  const skipped = skippedArchived ? ` ${skippedArchived} already archived: skipped.` : "";
  const n = matches;
  const all = n === 1 ? "it" : `all ${n}`;
  const capped = shown > cap ? ` (the first ${cap} drawn: search to narrow)` : "";
  let out = `${listed} session${listed === 1 ? "" : "s"} listed; ${n} match ${rules.join(" and ")}`
    + (n
      ? `, and Archive archives ${all}, whether the search shows ${n === 1 ? "it" : "them"} or not. ${shown} shown${capped}.${skipped}`
      : `: nothing to archive.${skipped}`);
  if (criteriaChanged(criteria, boxCriteria)) {
    out += ` The boxes changed since the dry run: this list is the dry run's — click Dry run to list what matches now.`;
  }
  return out;
}

// The typed confirm count must equal the current hit count, exactly, and be plain
// decimal digits (/^\d+$/): Number() would read "0x10" as 16 or "1e2" as 100. A stale
// count refuses, naming both numbers — Delete's rule, word for the archive.
export function archiveGuard(hits, confirmCount) {
  const typed = String(confirmCount ?? "").trim();
  const n = Number(typed);
  if (!typed || !/^\d+$/.test(typed) || n !== hits.length) {
    throw new Error(`The confirm count reads "${typed || "nothing"}" but ${hits.length} session${hits.length === 1 ? "" : "s"} match now: nothing archived. Re-run the dry run.`);
  }
}

// The archive is bound to the dry run, not just to the count: stored is what the dry run
// saw ({ criteria, ids } — or null when it never ran), criteria are the boxes' current
// values, hits the freshly re-listed matches, typed the confirm count. Boxes edited
// after the dry run, or a hit list that changed since it, refuse — a new matching
// session can leave the count unchanged while changing what would archive.
export function confirmArchiveHits(stored, criteria, hits, typed) {
  if (!stored) {
    throw new Error("Run the dry run first — it prints the count to type.");
  }
  if (criteriaChanged(stored.criteria, criteria)) {
    throw new Error("The boxes changed since the dry run — re-run the dry run.");
  }
  const then = [...stored.ids].sort();
  const now = hits.map((s) => s.id).sort();
  if (then.length !== now.length || then.some((id, i) => id !== now[i])) {
    throw new Error(`The matching sessions changed since the dry run (${stored.ids.length} then, ${hits.length} now) — re-run the dry run.`);
  }
  archiveGuard(hits, typed);
}

// The first archive's proof: a fresh listing (via list) must name it. Status
// "archived" proves the POST took; any other status string proves it didn't (a 200 can
// lie — the endpoint is young here); no session, or a session with no status string,
// can't prove either way and the run stops uncertain. The listing's shape (archived
// sessions list with status "archived") is verified observation; a GET-by-id read-back
// was considered and dropped: where its status lives is unverified.
async function proveFirst(first, list) {
  let listed;
  try {
    listed = await list();
  } catch (err) {
    return { verdict: "unverified", detail: `the listing failed (${(err && err.message) || err})` };
  }
  const entry = listed.get(first.id);
  if (!entry) return { verdict: "unverified", detail: "the session no longer lists" };
  if (typeof entry.status !== "string") return { verdict: "unverified", detail: "the list carries no status for it (the API shape changed?)" };
  return entry.status === "archived" ? { verdict: "took" } : { verdict: "notTaken", status: entry.status };
}

// The run: POST each hit's archive endpoint, one at a time — a later failure is
// recorded, it doesn't stop the run. The FIRST hit is proven before the rest: a fresh
// listing must show it archived, whether the POST answered 200 or an ambiguous error;
// anything else (refused, no answer, a 4xx, a proof that says it didn't take) stops the
// run with the rest unsent. A later 5xx/408 is counted uncertain (it may have committed
// anyway), not read back. A tab that left claude.ai (originRefused) stops immediately.
export async function archiveAll(hits, { fetch: doFetch = fetch, list, timeoutMs = 60_000, onProgress } = {}) {
  const headers = { "anthropic-version": "2023-06-01" };
  const urlOf = (s) => `${API_ORIGIN}/v1/code/sessions/${encodeURIComponent(sid(s.id))}/archive`;
  // Outcomes for a POST (TASK-77's taxonomy, archive-flavored):
  // - notSent (tab-fetch refusal, status 0): nothing left the browser;
  // - unanswered (POST threw or timed out): may have reached the server;
  // - 5xx / 408: may have committed before erroring — the first is proven by listing;
  //   a later one is uncertain (it may have been archived; check the session list);
  // - other non-OK (e.g. 4xx): server answered with an error, nothing archived;
  // - 2xx: succeeded — the first is still proven by listing (a lying 200 must not pass).
  const archive = async (s) => {
    let r;
    try {
      r = await doFetch(urlOf(s), { method: "POST", credentials: "include", headers, signal: AbortSignal.timeout(timeoutMs) });
    } catch (err) {
      const e = new Error(`no answer (${(err && err.message) || err}) — it may have been archived`);
      e.unanswered = true;
      e.uncertain = true;
      throw e;
    }
    if (r.refused || r.status === 0) {
      const e = new Error(await notSentDetail(r));
      e.notSent = true;
      if (r.originRefused) e.originRefused = true;
      throw e;
    }
    if (!r.ok) {
      const diag = await diagnosticText(r);
      const e = new Error(httpDetail("archive", r.status, diag));
      e.kind = isAmbiguousHttpError(r.status) ? "errorUnverified" : "httpError";
      e.status = r.status;
      e.diag = diag;
      if (e.kind === "errorUnverified") e.uncertain = true;
      throw e;
    }
    return r;
  };
  if (!hits.length) return { archived: 0, failed: [], uncertain: 0, stopped: false };
  let firstStatus = null; // the POST's own answer, when it answered without erroring
  let firstErr = null; // the ambiguous outcome (5xx/408), when that's what answered
  try {
    const r = await archive(hits[0]);
    firstStatus = r.status;
  } catch (e) {
    if (e.unanswered) {
      return { archived: 0, failed: [], uncertain: 1, stopped: true,
        error: `First archive got ${e.message}: stopped, nothing else archived — check the session list before running again.` };
    }
    if (e.notSent) {
      return { archived: 0, failed: [], uncertain: 0, stopped: true,
        error: `First archive wasn't sent (${e.message}): stopped, nothing archived.` };
    }
    if (e.kind !== "errorUnverified") {
      return { archived: 0, failed: [], uncertain: 0, stopped: true,
        error: `First archive answered with an error (${e.message}): stopped, nothing else archived.` };
    }
    // 5xx/408: the server may have committed before erroring — the proof decides
    firstErr = e;
  }
  // the POST answered (or may have committed anyway): prove it in the list before anything else runs
  const proof = await proveFirst(hits[0], list);
  const answered = firstErr ? `${firstErr.status}${firstErr.diag ? ` (${firstErr.diag})` : ""}` : firstStatus;
  if (proof.verdict === "unverified") {
    return { archived: 0, failed: [], uncertain: 1, stopped: true,
      error: `First archive answered ${answered}, but the proof ${proof.detail}: stopped, nothing else archived — it may have been archived; check the session list before running again.` };
  }
  if (proof.verdict === "notTaken") {
    if (firstErr && isTimeoutHttpError(firstErr.status)) {
      return { archived: 0, failed: [], uncertain: 1, stopped: true,
        error: `First archive answered ${answered}, and the fresh listing still shows it "${proof.status}", not archived — a late commit is still possible: stopped, nothing else sent; check the session list before running again.` };
    }
    return { archived: 0, failed: [], uncertain: 0, stopped: true,
      error: `First archive answered ${answered}, but the fresh listing still shows it "${proof.status}", not archived: stopped, nothing else archived — it didn't take, or the list hasn't caught up; check the session list before running again.` };
  }
  if (firstErr) {
    // Stop here where delete continues: archive's proof is first-item-only by design (later 5xx/408
    // are counted uncertain, never read back), so continuing past an endpoint that has shown it can
    // error after committing would pile up uncertains archive can't resolve; delete reads every item back inline.
    return { archived: 1, failed: [], uncertain: 0, stopped: true,
      error: `First archive answered ${answered}, but the fresh listing shows it archived — it took despite the error: stopped, nothing else archived.` };
  }
  const failed = [];
  let archived = 1;
  let uncertain = 0;
  if (onProgress) onProgress(1, hits.length); // the proven first archive counts too: the bar never jumps 0 → 2
  for (let i = 1; i < hits.length; i++) {
    try {
      await archive(hits[i]);
      archived++;
    } catch (e) {
      const isUncertain = Boolean(e.uncertain);
      if (isUncertain) uncertain++;
      if (e.notSent) {
        failed.push(`${hits[i].title}: not sent (${e.message})`);
      } else if (e.kind === "errorUnverified") {
        failed.push(`${hits[i].title}: ${e.message} — it may have been archived; check the session list`);
      } else {
        failed.push(`${hits[i].title}: ${e.message}`);
      }
      // if the tab left claude.ai mid-run, stop immediately instead of probing every remaining session
      if (e.originRefused) {
        const { summary, tail } = originStopParts({
          failedCount: failed.length,
          uncertain,
          currentUncertain: isUncertain,
          remaining: hits.length - i - 1,
          uncertainLabel: "may have been archived (check the session list)",
        });
        return { archived, failed, uncertain, stopped: true,
          error: `Stopped after ${archived} archived${summary}: the tab left claude.ai on "${hits[i].title}" (not sent: ${e.message}).${tail}` };
      }
    }
    if (onProgress) onProgress(i + 1, hits.length);
  }
  return { archived, failed, uncertain, stopped: false };
}
