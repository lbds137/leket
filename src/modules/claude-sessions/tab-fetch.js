// Session writes go out from the claude.ai tab, not from the sessions page (TASK-71):
// claude.ai answers a rename PUT sent from Leket's chrome-extension:// page with 401
// "Credential is invalid", while the same PUT sent inside a claude.ai tab answers 200;
// reads pass from either. So the rename, archive and delete runs get
// a fetch that runs in the tab's own page world through chrome.scripting, exactly where
// the original console scripts ran. The origin is the tab's own: nothing is forged.
export const CLAUDE_ORIGIN = "https://claude.ai";

// The tab id the popup put in the page's query (?tab=<id>), or null when the page was
// opened bare (the tests, a typed address). Export needs no tab; rename, archive and delete do.
export function tabIdFrom(search) {
  const raw = new URLSearchParams(search).get("tab");
  if (raw === null || !/^\d+$/.test(raw)) return null;
  return Number(raw);
}

// The injected half. DELIBERATELY self-contained (no imports, no closures):
// executeScript serializes its source, so anything from this module would be undefined
// in the tab. Runs in world: "MAIN" because claude.ai's session writes rely on the
// tab's own page context as the console scripts did; the tradeoff is that a page-world
// window.fetch wrapper can observe or wrap these calls — acceptable here because the
// target origin is claude.ai itself, which already owns the session. A tab that has left
// claude.ai sends nothing and says so (`refused`, with `originRefused: true` so the run
// stops immediately instead of probing every remaining session); a fetch that throws
// before response headers arrive comes back as `error` (it may have reached the server);
// once headers arrive, the HTTP status and ok flag are always preserved — if reading the
// body then stalls or fails, `bodyError` is returned alongside `status`/`ok` so the
// caller decides (a status-only write check still sees 200/403, while a JSON read sees
// the body error). Two guards against a write landing twice or late: an injection that
// starts after `startBy` (epoch ms; the page gave up waiting, or soon will) sends
// nothing, so a write can't go out after the run reported it unanswered; and a write
// refuses redirects, since fetch would re-send a PUT, POST or DELETE to a 307/308 target.
export async function pageFetch(url, init, timeoutMs, origin, startBy) {
  if (location.origin !== origin) return { refused: `the tab is on ${location.origin}, not ${origin}`, originRefused: true };
  if (Date.now() > startBy) return { refused: "the tab was too busy to start the request in time" };
  const method = String(init.method || "GET").toUpperCase();
  const redirect = method === "GET" || method === "HEAD" ? "follow" : "error";
  let r;
  try {
    r = await fetch(url, { ...init, credentials: "include", redirect, signal: AbortSignal.timeout(timeoutMs) });
  } catch (e) {
    return { error: String((e && e.message) || e) };
  }
  try {
    return { status: r.status, ok: r.ok, text: await r.text() };
  } catch (e) {
    return { status: r.status, ok: r.ok, bodyError: String((e && e.message) || e) };
  }
}

// Check the ?tab=<id> query against Chrome's tab list before starting a rename, archive
// or delete run: a bare page, a closed tab, or a tab that has left claude.ai refuses
// here, before anything is sent, with what to do. Returns a tabFetch bound to that tab.
export async function resolveWriterTab(search, { tabs = globalThis.chrome?.tabs, scripting = globalThis.chrome?.scripting } = {}) {
  const tabId = tabIdFrom(search);
  const again = "open claude.ai/code in a tab, click Leket's toolbar button there, and start again from the page it opens";
  if (tabId === null) throw new Error(`Renames, archives and deletes go out from a claude.ai tab (claude.ai refuses them from this page), and this page wasn't opened from one: ${again}.`);
  let tab;
  try {
    tab = await tabs.get(tabId);
  } catch {
    throw new Error(`The claude.ai tab this page was opened from is gone: ${again}.`);
  }
  let origin = null;
  try { origin = new URL(tab.url).origin; } catch { /* no readable url: not claude.ai */ }
  if (origin !== CLAUDE_ORIGIN) throw new Error(`The tab this page was opened from is no longer on claude.ai: ${again}.`);
  return tabFetch(tabId, { scripting });
}

// A fetch stand-in for renameAll / archiveAll / deleteAll that sends through the tab. The caller's
// AbortSignal can't cross executeScript, so the timeout is rebuilt inside the tab. The
// injection must START within graceMs, and the outer timer (timeoutMs + graceMs) covers
// a tab that never answers at all, a frozen or discarded one: by the time it fires, a
// late injection can only refuse. What comes back:
// - a refusal (the tab left claude.ai, or started too late): a non-OK answer with
//   status 0 whose text says nothing was sent, so the runs report it as "not sent",
//   never as "may have taken" (`originRefused: true` when the tab left claude.ai);
// - a throw (the fetch failed in the tab, no answer from the tab, the tab closed): the
//   runs treat it as unanswered, since the request may have gone out;
// - otherwise a Response-like { ok, status, text(), json(), body: null }.
export function tabFetch(tabId, { scripting = globalThis.chrome?.scripting, timeoutMs = 60_000, graceMs = 5_000 } = {}) {
  return async (url, init = {}) => {
    const rest = { ...init };
    delete rest.signal;
    const startBy = Date.now() + graceMs;
    let timer;
    const late = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`the claude.ai tab gave no answer in ${Math.round((timeoutMs + graceMs) / 1000)}s`)), timeoutMs + graceMs);
    });
    let injection;
    try {
      [injection] = await Promise.race([
        scripting.executeScript({ target: { tabId }, world: "MAIN", func: pageFetch, args: [url, rest, timeoutMs, CLAUDE_ORIGIN, startBy] }),
        late,
      ]);
    } finally {
      clearTimeout(timer);
    }
    const out = injection && injection.result;
    if (!out) throw new Error("the claude.ai tab returned nothing (it may have navigated mid-request)");
    if (out.refused) {
      const text = `not sent: ${out.refused}`;
      return { ok: false, status: 0, refused: true, originRefused: Boolean(out.originRefused), text: async () => text, json: async () => ({}), body: null };
    }
    if (out.error) throw new Error(out.error);
    if (out.bodyError) {
      const failBody = async () => { throw new Error(out.bodyError); };
      return { ok: out.ok, status: out.status, text: failBody, json: failBody, body: null };
    }
    return { ok: out.ok, status: out.status, text: async () => out.text, json: async () => JSON.parse(out.text), body: null };
  };
}
