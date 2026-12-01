// The delete half, ported from dev-docs/browser/claude-sessions-delete.js — the script
// is the spec. The delete call (DELETE /v1/code/sessions/session_<id>) was never tried
// before that script, so the port keeps its guard: the FIRST match is read before (200),
// deleted, and read back after (404) — unless both reads answer as expected, nothing
// else runs. The confirm is bound to the dry run — its prefix, its exact session ids,
// and the count it printed must all still match at delete time — so a list that changed
// in between deletes nothing.
import { API_ORIGIN } from "./listing.js";
import { sid } from "./rename.js";

// The prefix is always the user's own typing — the Deck script's default prefix never
// appears here — so an empty or whitespace-only one is refused, not defaulted.
export function checkPrefix(prefix) {
  if (typeof prefix !== "string" || !prefix.trim()) {
    throw new Error("Type the title prefix first: nothing matches an empty one, and the delete runs on whatever matches.");
  }
  return prefix;
}

// sessions (the listing Map) → the ones whose title starts with the prefix
export function findHits(sessions, prefix) {
  return [...sessions.values()].filter((s) => typeof s.title === "string" && s.title.startsWith(prefix));
}

// The line over the Delete list (TASK-76). The list is the dry run's matches — the
// prefix is the only selector — and the search only narrows what is drawn, so the line
// says in words that Delete takes every match, shown or not, and how many that is. A
// prefix box edited since the dry run is named: the list (and the delete) still belong
// to the dry run's prefix until it runs again.
export function matchNote({ listed, matches, shown, cap, prefix, boxPrefix }) {
  const n = matches;
  const all = n === 1 ? "it" : `all ${n}`;
  const capped = shown > cap ? ` (the first ${cap} drawn: search to narrow)` : "";
  return `${listed} session${listed === 1 ? "" : "s"} listed; ${n} titled with "${prefix}"`
    + (n ? `, and Delete deletes ${all}, whether the search shows ${n === 1 ? "it" : "them"} or not. ${shown} shown${capped}.` : ": nothing to delete.")
    + (boxPrefix !== prefix ? ` The prefix box now reads "${boxPrefix}": this list is the dry run's — click Dry run to list that prefix.` : "");
}

// The typed confirm count must equal the current hit count, exactly, and be plain
// decimal digits (/^\d+$/): Number() would read "0x10" as 16 or "1e2" as 100, and a
// count nobody would type must not pass. A stale count (the list changed since the dry
// run) refuses. The refusal names both numbers.
export function deleteGuard(hits, confirmCount) {
  const typed = String(confirmCount ?? "").trim();
  const n = Number(typed);
  if (!typed || !/^\d+$/.test(typed) || n !== hits.length) {
    throw new Error(`The confirm count reads "${typed || "nothing"}" but ${hits.length} session${hits.length === 1 ? "" : "s"} match now: nothing deleted. Re-run the dry run.`);
  }
}

// The delete is bound to the dry run, not just to the count: stored is what the dry run
// saw ({ prefix, ids } — or null when it never ran), prefix is the box's current text,
// hits the freshly re-listed matches, typed the confirm count. A prefix edited after the
// dry run, or a hit list that changed since it, refuses — a count alone can't, because
// a new matching session can leave the count unchanged while changing what would die.
export function confirmHits(stored, prefix, hits, typed) {
  if (!stored) {
    throw new Error("Run the dry run first — it prints the count to type.");
  }
  if (stored.prefix !== prefix) {
    throw new Error(`The dry run ran on the prefix "${stored.prefix}"; the box now reads "${prefix}" — re-run the dry run.`);
  }
  const then = [...stored.ids].sort();
  const now = hits.map((s) => s.id).sort();
  if (then.length !== now.length || then.some((id, i) => id !== now[i])) {
    throw new Error(`The matching sessions changed since the dry run (${stored.ids.length} then, ${hits.length} now) — re-run the dry run.`);
  }
  deleteGuard(hits, typed);
}

// The run: read the first hit before (200), delete it, GET it back after (404), and stop
// unless both reads answer as expected. Only then the rest, one at a time — a later
// failure is recorded, it doesn't stop the run.
export async function deleteAll(hits, { fetch: doFetch = fetch, timeoutMs = 60_000, onProgress } = {}) {
  const headers = { "anthropic-version": "2023-06-01" };
  const urlOf = (s) => `${API_ORIGIN}/v1/code/sessions/${encodeURIComponent(sid(s.id))}`;
  // only the status matters: the body is cancelled unread, so the connection is freed
  // instead of holding a stream nobody drains
  const get = async (s) => {
    const r = await doFetch(urlOf(s), { credentials: "include", headers, signal: AbortSignal.timeout(timeoutMs) });
    // best-effort: a stand-in body with no promise-returning cancel must not fail the read
    try { Promise.resolve(r.body?.cancel?.()).catch(() => {}); } catch { /* nothing to free */ }
    return r;
  };
  // best-effort diagnostic body read: never lets a stalled error body obscure the HTTP status or originRefused
  const diagnosticText = async (r) => {
    try { return typeof r.text === "function" ? (await r.text()).slice(0, 200) : ""; }
    catch { return ""; }
  };
  // a DELETE that throws or times out got no answer: it may still have reached the
  // server, so it is never reported as a plain failure
  const del = async (s) => {
    let r;
    try {
      r = await doFetch(urlOf(s), { method: "DELETE", credentials: "include", headers, signal: AbortSignal.timeout(timeoutMs) });
    } catch (err) {
      const e = new Error(`no answer (${(err && err.message) || err}) — it may have been deleted`);
      e.unanswered = true;
      throw e;
    }
    if (!r.ok) {
      const e = new Error(`delete ${r.status}: ${await diagnosticText(r)}`);
      if (r.originRefused) e.originRefused = true;
      throw e;
    }
  };
  if (!hits.length) return { deleted: 0, failed: [], unanswered: 0, stopped: false };
  let preRes;
  try {
    preRes = await get(hits[0]);
  } catch (e) {
    return { deleted: 0, failed: [], stopped: true,
      error: `The first session didn't read as present before the delete (${e.message}), so a 404 afterwards would prove nothing: stopped, nothing deleted.` };
  }
  if (preRes.status !== 200) {
    const detail = (preRes.refused || preRes.status === 0) ? await diagnosticText(preRes) : "";
    return { deleted: 0, failed: [], stopped: true,
      error: detail
        ? `The first session didn't read as present before the delete (${detail}), so a 404 afterwards would prove nothing: stopped, nothing deleted.`
        : `The first session didn't read as present before the delete (answered ${preRes.status}), so a 404 afterwards would prove nothing: stopped, nothing deleted.` };
  }
  try {
    await del(hits[0]);
  } catch (e) {
    return { deleted: 0, failed: [], stopped: true,
      error: e.unanswered
        ? `First delete got ${e.message}: stopped, nothing else deleted — check the session list before running again.`
        : `First delete failed (${e.message}): stopped, nothing else deleted.` };
  }
  let readBackRes;
  try {
    readBackRes = await get(hits[0]);
  } catch (e) {
    return { deleted: 0, failed: [], stopped: true,
      error: `First delete succeeded, but the read-back failed (${e.message}): stopped, nothing else deleted — check the session list before running again.` };
  }
  if (readBackRes.status !== 404) {
    const detail = (readBackRes.refused || readBackRes.status === 0) ? await diagnosticText(readBackRes) : "";
    return { deleted: 0, failed: [], stopped: true,
      error: detail
        ? `First delete returned OK but the read-back wasn't sent (${detail}): stopped, nothing else deleted — check the session list before running again.`
        : `First delete returned OK but the read-back answered ${readBackRes.status}, not 404: stopped, nothing else deleted.` };
  }
  const failed = [];
  let deleted = 1;
  // of failed, the DELETEs with no answer: they may have been deleted, so the page
  // counts them apart from the refusals
  let unanswered = 0;
  if (onProgress) onProgress(1, hits.length); // the verified first delete counts too: the bar never jumps 0 → 2
  for (let i = 1; i < hits.length; i++) {
    try {
      await del(hits[i]);
      deleted++;
    } catch (e) {
      if (e.unanswered) unanswered++;
      failed.push(`${hits[i].title}: ${e.message}`);
      // if the tab left claude.ai mid-run, stop immediately instead of probing every remaining session
      if (e.originRefused) {
        const earlierRefused = failed.length - 1 - unanswered;
        const clauses = [];
        if (earlierRefused) clauses.push(`${earlierRefused} failed`);
        if (unanswered) clauses.push(`${unanswered} got no answer (may have been deleted — check the session list)`);
        const summary = clauses.length ? `; ${clauses.join(", ")}` : "";
        const notSent = hits.length - i - 1;
        const tail = notSent === 0 ? "" : notSent === 1 ? " 1 later session was not sent." : ` ${notSent} later sessions were not sent.`;
        return { deleted, failed, unanswered, stopped: true,
          error: `Stopped after ${deleted} deleted${summary}: the tab left claude.ai on "${hits[i].title}" (${e.message}).${tail}` };
      }
    }
    if (onProgress) onProgress(i + 1, hits.length);
  }
  return { deleted, failed, unanswered, stopped: false };
}
