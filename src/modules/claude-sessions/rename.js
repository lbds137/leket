// The rename half, ported from dev-docs/browser/claude-sessions-rename.js — the script
// is the spec. The web UI renames with PUT /v1/code/sessions/session_<id>, body {title};
// GET on the same URL wraps the session in `response_shape`. Every rename is read back,
// and the first one must be a real change: a session that already has its target title
// would read back "correctly" even if the PUT did nothing, so the first rename is the
// proof the PUT works. A failure at index 0 stops the whole list — nothing else changed.
import { API_ORIGIN } from "./listing.js";
import { assignedJson } from "../../lib/paste.js";

// ids may start with cse_ or session_ (the same session: the list API says cse_, the
// rename URL session_) — or nothing at all
export const sid = (id) => "session_" + String(id).replace(/^(cse_|session_)/, "");

// The paste payload in any shape Deck's generators give her: the whole generated file
// (the `window.CLAUDE_RENAMES = [...];` line, then the console rename script), just that
// line, or the bare JSON array of [id, title] pairs — assignedJson strips the first two.
// Junk gets an error that says what to paste — the page has no console to decode a raw
// SyntaxError in.
export function parseRenames(text) {
  const t = assignedJson(text, "CLAUDE_RENAMES");
  let list;
  try {
    list = JSON.parse(t);
  } catch {
    throw new Error("Couldn't parse the rename list. Paste the generated file as-is, the whole window.CLAUDE_RENAMES = [...]; line, or the bare JSON array of [id, title] pairs.");
  }
  const ok = Array.isArray(list)
    && list.every((e) => Array.isArray(e) && e.length === 2 && typeof e[0] === "string" && typeof e[1] === "string");
  if (!ok) throw new Error("The rename list isn't [[id, title], ...] pairs. Paste the generated file as-is, the whole window.CLAUDE_RENAMES = [...]; line, or the bare JSON array.");
  // an id goes straight into the session URL, so anything that isn't a session id — a
  // path traversal, a stray paste, an injection — is refused here, before any fetch
  const bad = list.find((e) => !/^(?:cse_|session_)?[A-Za-z0-9_-]+$/.test(e[0]));
  if (bad) {
    throw new Error(`"${bad[0]}" doesn't look like a session id. Ids are letters, digits, "-" and "_", optionally starting with cse_ or session_ — paste the generated file as-is.`);
  }
  if (!list.length) throw new Error("The rename list is empty — paste the generated file: the bare JSON array of [id, title] pairs.");
  // one session listed twice would be renamed twice, the later title silently winning;
  // cse_X and session_X are the same session
  const seen = new Set();
  for (const [id] of list) {
    if (seen.has(sid(id))) throw new Error(`"${id}" is listed twice (cse_ and session_ forms are the same session). Each session goes in the list once — regenerate it.`);
    seen.add(sid(id));
  }
  return list;
}

// best-effort diagnostic body read: never lets a stalled error body obscure the HTTP status or originRefused
export const diagnosticText = async (r) => {
  try { return typeof r.text === "function" ? (await r.text()).slice(0, 200) : ""; }
  catch { return ""; }
};

// strip any leading "not sent: " prefix tabFetch already added so messages never stutter
export const notSentDetail = async (r) => {
  const raw = (await diagnosticText(r)).replace(/^not sent:\s*/i, "").trim();
  return raw || "status 0";
};

// format an HTTP error status with optional diagnostic body snippet (no dangling colon when empty)
export const httpDetail = (verb, status, diag) => (diag ? `${verb} ${status}: ${diag}` : `${verb} ${status}`);

// HTTP statuses where a server or gateway may have committed the write before answering
export const isAmbiguousHttpError = (status) => (status >= 500 && status < 600) || status === 408;

// Timeout statuses where an unchanged read-back cannot rule out a late commit
export const isTimeoutHttpError = (status) => status === 408 || status === 504;

// Shared mid-run origin-stop summary + tail formatting for renameAll and deleteAll.
// `currentUncertain` is true when the current item itself was already sent (2xx or 5xx/408)
// and the tab left claude.ai during its read-back (already counted in `uncertain`).
export function originStopParts({ failedCount, uncertain, currentUncertain, remaining, uncertainLabel }) {
  const earlierUncertain = currentUncertain ? uncertain - 1 : uncertain;
  const earlierRefused = currentUncertain ? (failedCount - uncertain) : (failedCount - 1 - uncertain);
  const clauses = [];
  if (earlierRefused) clauses.push(`${earlierRefused} failed`);
  if (earlierUncertain) clauses.push(`${earlierUncertain} ${uncertainLabel}`);
  const summary = clauses.length ? `; ${clauses.join(", ")}` : "";
  const tail = remaining === 0 ? "" : remaining === 1 ? " 1 later session was not sent." : ` ${remaining} later sessions were not sent.`;
  return { summary, tail };
}

// Each entry's current title, read live like the script's first loop does — the keys are
// the ids exactly as the list carries them, which is what orderRenames looks up.
const readError = async (r, suffix = "") => {
  if (r.refused || r.status === 0) {
    const why = await diagnosticText(r);
    return why ? `read${suffix}: ${why}` : `read 0${suffix}`;
  }
  return `read ${r.status}${suffix}`;
};

export async function currentTitles(list, { fetch: doFetch = fetch, timeoutMs = 60_000 } = {}) {
  const headers = { "anthropic-version": "2023-06-01" };
  const titles = new Map();
  for (const [id] of list) {
    const r = await doFetch(`${API_ORIGIN}/v1/code/sessions/${encodeURIComponent(sid(id))}`, {
      credentials: "include", headers, signal: AbortSignal.timeout(timeoutMs),
    });
    if (!r.ok) throw new Error(await readError(r, ` (for ${id})`));
    const title = (await r.json()).response_shape?.title;
    // strict, like the script's titleOf: a read this run can't verify stops everything
    // BEFORE any rename goes out — storing null here would promote the entry and PUT
    // it anyway, and then the read-back could never prove the rename took
    if (typeof title !== "string") throw new Error("read: no response_shape.title (the API shape changed)");
    titles.set(id, title);
  }
  return titles;
}

// The script's unshift/splice reorder as a pure function: the first entry whose current
// title differs from its target moves to the front, the rest keep their order. When
// every entry is already at target there is nothing to change — running would "prove"
// nothing, so that is a refusal (null), not a pass. currentTitles is a Map keyed by the
// ids as they appear in the list.
export function orderRenames(list, currentTitles) {
  for (let k = 0; k < list.length; k++) {
    if (currentTitles.get(list[k][0]) !== list[k][1]) {
      return [list[k], ...list.slice(0, k), ...list.slice(k + 1)];
    }
  }
  return null;
}

// The run: PUT {title}, then GET and require response_shape.title === target. A failure
// at index 0 (after orderRenames) stops the whole list — nothing else was changed. A
// later one is recorded and the run goes on; when it may still have taken (no answer,
// accepted but unverified, 5xx/408 whose read-back failed, or 408/504 whose read-back
// didn't show the target title) its line says so and it counts in `uncertain`, apart
// from confirmed failures and not-sent items.
export async function renameAll(list, { fetch: doFetch = fetch, timeoutMs = 60_000, onProgress } = {}) {
  const headers = { "anthropic-version": "2023-06-01", "content-type": "application/json" };
  const titleOf = async (id) => {
    const r = await doFetch(`${API_ORIGIN}/v1/code/sessions/${encodeURIComponent(sid(id))}`, {
      credentials: "include", headers, signal: AbortSignal.timeout(timeoutMs),
    });
    if (!r.ok) {
      const e = new Error(await readError(r));
      if (r.originRefused) e.originRefused = true;
      throw e;
    }
    const title = (await r.json()).response_shape?.title;
    if (typeof title !== "string") throw new Error("read: no response_shape.title (the API shape changed)");
    return title;
  };
  // Outcomes for a write (TASK-77):
  // - notSent (tab-fetch refusal, status 0): nothing left the browser;
  // - unanswered (PUT threw or timed out): may have reached the server;
  // - 5xx / 408: server or gateway may have committed before erroring, so read back:
  //   - read-back matches target -> took despite the error;
  //   - read-back differs on 408/504 -> timeoutNotObserved (uncertain: a late commit is still possible);
  //   - read-back differs on other 5xx -> confirmedNotTaken (didn't take);
  //   - read-back failed -> errorUnverified (uncertain: check that session);
  // - other non-OK (e.g. 4xx): server answered with an error;
  // - 2xx accepted: read back; failure/mismatch is acceptedUnverified (uncertain).
  const rename = async (id, title) => {
    let r;
    try {
      r = await doFetch(`${API_ORIGIN}/v1/code/sessions/${encodeURIComponent(sid(id))}`, {
        method: "PUT", credentials: "include", headers, body: JSON.stringify({ title }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      const e = err instanceof Error ? err : new Error(String(err));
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
      const label = httpDetail("rename", r.status, diag);
      if (isAmbiguousHttpError(r.status)) {
        let now;
        try {
          now = await titleOf(id);
        } catch (rbErr) {
          const rbMsg = (rbErr && rbErr.message) || String(rbErr);
          const e = new Error(`${label}, and its check failed (${rbMsg})`);
          e.kind = "errorUnverified";
          e.status = r.status;
          e.diag = diag;
          e.checkError = rbMsg;
          e.uncertain = true;
          if (rbErr?.originRefused) e.originRefused = true;
          throw e;
        }
        if (now === title) return { tookAfterError: true, status: r.status, diag };
        const e = new Error(`${label} (read back "${now}")`);
        e.status = r.status;
        e.diag = diag;
        e.readBack = now;
        if (isTimeoutHttpError(r.status)) {
          // a 408/504 whose read-back didn't show the target isn't proof the write didn't take: it may still commit late
          e.kind = "timeoutNotObserved";
          e.uncertain = true;
        } else {
          e.kind = "confirmedNotTaken";
        }
        throw e;
      }
      const e = new Error(label);
      e.kind = "httpError";
      e.status = r.status;
      e.diag = diag;
      throw e;
    }
    try {
      const now = await titleOf(id);
      if (now !== title) throw new Error(`read back "${now}"`);
    } catch (err) {
      const e = err instanceof Error ? err : new Error(String(err));
      e.accepted = true;
      e.uncertain = true;
      throw e;
    }
    return { tookAfterError: false };
  };
  const failed = [];
  let ok = 0;
  // renames that may still have taken (no answer, accepted but unverified, 5xx/408
  // whose read-back failed, or 408/504 whose read-back didn't show the target):
  // counted apart from confirmed failures and not-sent items
  let uncertain = 0;
  for (const [i, [id, title]] of list.entries()) {
    try {
      const outcome = await rename(id, title);
      ok++;
      if (i === 0 && outcome.tookAfterError) {
        if (onProgress) onProgress(1, list.length);
        const detail = outcome.diag ? ` (${outcome.diag})` : "";
        return {
          ok, failed, uncertain, stopped: true,
          error: `Stopped: the first rename answered ${outcome.status}${detail}, but the read-back shows it took (title is now "${title}"). Nothing else was changed.`,
        };
      }
    } catch (err) {
      const isUncertain = Boolean(err.uncertain);
      if (i === 0) {
        // The stopped line is the only record (aligned with deleteAll and archiveAll):
        // nothing goes into failed[] on a first-item stop — the panel would show the
        // item twice (a row and the stopped line). Every line names the session: this
        // is the entry orderRenames moved to the front, often not the first line pasted.
        if (err.notSent) {
          return { ok, failed, uncertain: 0, stopped: true,
            error: `Stopped: the first rename (${id}) wasn't sent (${err.message}). Nothing else was changed.` };
        }
        if (err.accepted) {
          return { ok, failed, uncertain: 1, stopped: true,
            error: `Stopped: the first rename (${id}) was accepted, but its check failed (${err.message}) — it may have taken (the server can also normalise a title); check that session. Nothing else was changed.` };
        }
        if (err.unanswered) {
          return { ok, failed, uncertain: 1, stopped: true,
            error: `Stopped: the first rename (${id}) got no answer (${err.message}) — it may have taken; check that session. Nothing else was changed.` };
        }
        if (err.kind === "timeoutNotObserved") {
          // "sent", not "changed": the only first-item stop whose read-back observation can
          // still be overturned — a late commit may land after this message — so the closing
          // claims what the run did (exactly one request went out, none since) and leaves the
          // first rename's state to the late-commit clause. TASK-97 set this form for the
          // 408/504 first-item stops of all three halves (delete.js and archive.js carry it);
          // where the read-back settles the outcome (confirmedNotTaken below), the closing is
          // the state claim.
          const detail = err.diag ? ` (${err.diag})` : "";
          return { ok, failed, uncertain: 1, stopped: true,
            error: `Stopped: the first rename (${id}) answered ${err.status}${detail} and read back "${err.readBack}" — a late commit is still possible; check that session. Nothing else was sent.` };
        }
        if (err.kind === "confirmedNotTaken") {
          const detail = err.diag ? ` (${err.diag})` : "";
          return { ok, failed, uncertain: 0, stopped: true,
            error: `Stopped: the first rename (${id}) answered ${err.status}${detail} and read back "${err.readBack}" — it didn't take. Nothing else was changed.` };
        }
        if (err.kind === "errorUnverified") {
          const detail = err.diag ? ` (${err.diag})` : "";
          return { ok, failed, uncertain: 1, stopped: true,
            error: `Stopped: the first rename (${id}) answered ${err.status}${detail}, and its check failed (${err.checkError}) — it may have taken; check that session. Nothing else was changed.` };
        }
        return { ok, failed, uncertain: 0, stopped: true,
          error: `Stopped: the first rename (${id}) answered with an error (${err.message}). Nothing else was changed.` };
      }
      if (isUncertain) {
        uncertain++;
        failed.push(err.accepted
          ? `${id}: accepted, but its check failed (${err.message}) — it may have taken (the server can also normalise a title); check that session`
          : err.unanswered
            ? `${id}: no answer (${err.message}) — it may have taken; check that session`
            : err.kind === "timeoutNotObserved"
              ? `${id}: ${err.message} — a late commit is still possible; check that session`
              : `${id}: ${err.message} — it may have taken; check that session`);
      } else if (err.notSent) {
        failed.push(`${id}: not sent (${err.message})`);
      } else {
        failed.push(`${id}: ${err.message}`);
      }
      // if the tab left claude.ai mid-run, stop immediately instead of probing every remaining session
      if (err.originRefused) {
        const { summary, tail } = originStopParts({
          failedCount: failed.length,
          uncertain,
          currentUncertain: isUncertain,
          remaining: list.length - i - 1,
          uncertainLabel: "may have taken (check those sessions)",
        });
        const where = err.accepted
          ? `during ${id}'s read-back (${err.message}) — check that session.`
          : err.kind === "errorUnverified"
            ? `during ${id}'s read-back after a ${err.status} answer (${err.checkError}) — check that session.`
            : `on ${id} (not sent: ${err.message}).`;
        return { ok, failed, uncertain, stopped: true,
          error: `Stopped after ${ok}/${list.length} renamed${summary}: the tab left claude.ai ${where}${tail}` };
      }
    }
    if (onProgress) onProgress(i + 1, list.length);
  }
  return { ok, failed, uncertain, stopped: false };
}
