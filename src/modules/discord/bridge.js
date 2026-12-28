// Runs in the content-script world on the Discord tab. The collector (in the page's world)
// posts its export here; the export tab then reads it back in pieces, since one extension
// message holds at most 64 MiB and a long channel's JSON can be near that.
(() => {
  // a bridge left behind by an extension reload can no longer reach the extension: then a
  // new one is installed beside it
  if (window.__leketBridgeAlive && window.__leketBridgeAlive()) return;
  window.__leketBridgeAlive = () => { try { return !!chrome.runtime.id; } catch { return false; } };
  // a mark both worlds can see, so the collector knows to hand its export over
  document.documentElement.dataset.leketBridge = "1";
  // Leket's version, for the save's provenance block: the collector, in the page's
  // world, can't ask chrome.runtime itself
  try { document.documentElement.dataset.leketVersion = chrome.runtime.getManifest().version; }
  catch { delete document.documentElement.dataset.leketVersion; /* a stale context can still hand the export over; the save says no version, never one left by an earlier bridge */ }
  const CHUNK = 8 * 1024 * 1024;
  // a few saves are kept until their export tab is done with them (it may be reloaded). A new
  // one is held beside them (KEEP + 1 in all) until its own tab is known to be opening
  const KEEP = 3;
  const held = new Map();
  // One accepted post per 10 s, as on the Messenger bridge: every post opens a tab, and
  // any script in the page's world can post, not only the collector. A person's second
  // Save is taken once the 10 s are over; sooner, the collector tells them to wait.
  // A page script that posts every 10 s could keep that slot taken, and the person's Save
  // waiting: accepted, since such a script has the page and its messages already.
  const MIN_GAP_MS = 10 * 1000;
  let lastPost = -Infinity;

  // piece boundaries, never between the two halves of a surrogate pair (an emoji), which
  // the messaging's UTF-8 would turn into two replacement characters
  const bounds = (s) => {
    const out = [0];
    while (out[out.length - 1] < s.length) {
      let at = Math.min(out[out.length - 1] + CHUNK, s.length);
      const c = s.charCodeAt(at - 1);
      if (at < s.length && c >= 0xd800 && c <= 0xdbff) at--;
      out.push(at);
    }
    return out.length > 1 ? out : [0, 0];
  };

  window.addEventListener("message", async (e) => {
    const d = e.data;
    if (e.source !== window || e.origin !== location.origin || !d || d.type !== "leket:export") return;
    if (typeof d.json !== "string" || typeof d.file !== "string") return;
    // left behind by a reload: the new bridge beside it answers, this one stays silent
    if (!window.__leketBridgeAlive()) return;
    const ack = (ok, reason) => window.postMessage({ type: "leket:ack", id: d.id, ok, ...(reason ? { reason } : {}) }, location.origin);
    // refused before anything is kept or asked of the extension: the collector says to
    // wait and press Save again, and a save already held is not pushed out
    const now = Date.now();
    if (now - lastPost < MIN_GAP_MS) return ack(false, "too-soon");
    const priorPost = lastPost;
    lastPost = now;
    const key = crypto.randomUUID();
    held.set(key, { file: d.file, json: d.json, attachments: !!d.attachments, bounds: bounds(d.json) });
    let ok = false;
    try {
      const r = await chrome.runtime.sendMessage({ type: "leket:ready", key });
      ok = !!(r && r.ok);
    } catch {
      ok = false;
    }
    if (ok) {
      // the oldest saves make room only for one whose export tab is opening
      while (held.size > KEEP) held.delete(held.keys().next().value);
    } else {
      // no tab was opened to read it
      held.delete(key);
      // only a handoff that opened a tab counts toward the 10 s (unless a newer post took
      // the slot since), so Save pressed again after a refusal is taken at once
      if (lastPost === now) lastPost = priorPost;
    }
    ack(ok);
  });

  chrome.runtime.onMessage.addListener((msg, sender, reply) => {
    if (!msg || sender.id !== chrome.runtime.id) return;
    const x = held.get(msg.key);
    if (msg.type === "leket:chunk") {
      if (!x) return reply({ error: "This save is gone: the Discord tab was reloaded since. Press Save there again." });
      const total = x.bounds.length - 1;
      if (!(msg.index >= 0 && msg.index < total)) return reply({ error: `no piece ${msg.index}` });
      reply({ file: x.file, attachments: x.attachments, total, chunk: x.json.slice(x.bounds[msg.index], x.bounds[msg.index + 1]) });
    } else if (msg.type === "leket:release") {
      held.delete(msg.key);
      reply({});
    }
  });
})();
