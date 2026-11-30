// Session writes go out from the claude.ai tab, not from the sessions page (TASK-71):
// claude.ai answers a rename PUT sent from Leket's chrome-extension:// page with 401
// "Credential is invalid", while the same PUT sent inside a claude.ai tab answers 200;
// reads pass from either. So the rename and delete runs get
// a fetch that runs in the tab's own page world through chrome.scripting, exactly where
// the original console scripts ran. The origin is the tab's own: nothing is forged.
export const CLAUDE_ORIGIN = "https://claude.ai";

// The tab id the popup put in the page's query (?tab=<id>), or null when the page was
// opened bare (the tests, a typed address). Export needs no tab; rename and delete do.
export function tabIdFrom(search) {
  const raw = new URLSearchParams(search).get("tab");
  if (raw === null || !/^\d+$/.test(raw)) return null;
  return Number(raw);
}

// The injected half. DELIBERATELY self-contained (no imports, no closures):
// executeScript serializes its source, so anything from this module would be undefined
// in the tab. A tab that has left claude.ai sends nothing and says so (`refused`);
// a fetch that throws inside the tab comes back as `error` (it may have reached the
// server); otherwise the status and the body as text, both plain data that survive the
// trip back.
export async function pageFetch(url, init, timeoutMs, origin) {
  if (location.origin !== origin) return { refused: `the tab is on ${location.origin}, not ${origin}` };
  try {
    const r = await fetch(url, { ...init, credentials: "include", signal: AbortSignal.timeout(timeoutMs) });
    return { status: r.status, ok: r.ok, text: await r.text() };
  } catch (e) {
    return { error: String((e && e.message) || e) };
  }
}

// A fetch stand-in for renameAll / deleteAll that sends through the tab. The caller's
// AbortSignal can't cross executeScript, so the timeout is rebuilt inside the tab, and
// an outer timer (a little longer) covers a tab that never answers at all, a frozen or
// discarded one. What comes back:
// - a refusal (the tab left claude.ai): a non-OK answer with status 0 whose text says
//   nothing was sent, so the runs report it as "didn't take", never as "may have taken";
// - a throw (the fetch failed in the tab, no answer from the tab, the tab closed): the
//   runs treat it as unanswered, since the request may have gone out;
// - otherwise a Response-like { ok, status, text(), json(), body: null }.
export function tabFetch(tabId, { scripting = globalThis.chrome?.scripting, timeoutMs = 60_000, graceMs = 5_000 } = {}) {
  return async (url, init = {}) => {
    const rest = { ...init };
    delete rest.signal;
    let timer;
    const late = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`the claude.ai tab gave no answer in ${Math.round((timeoutMs + graceMs) / 1000)}s`)), timeoutMs + graceMs);
    });
    let injection;
    try {
      [injection] = await Promise.race([
        scripting.executeScript({ target: { tabId }, world: "MAIN", func: pageFetch, args: [url, rest, timeoutMs, CLAUDE_ORIGIN] }),
        late,
      ]);
    } finally {
      clearTimeout(timer);
    }
    const out = injection && injection.result;
    if (!out) throw new Error("the claude.ai tab returned nothing (it may have navigated mid-request)");
    if (out.refused) {
      const text = `not sent: ${out.refused}`;
      return { ok: false, status: 0, text: async () => text, json: async () => ({}), body: null };
    }
    if (out.error) throw new Error(out.error);
    return { ok: out.ok, status: out.status, text: async () => out.text, json: async () => JSON.parse(out.text), body: null };
  };
}
