// The worker-launched modules (Discord, Messenger): the popup hands the click over
// (the module's launch.js) and the worker does the injecting — a popup dies when
// it loses focus, and a launch must finish once started. A module worker, so the
// conversation test comes from the registry (src/modules/registry.js): one copy, not
// two that can drift.
import { match } from "./modules/registry.js";
import { downloadPrepared } from "./modules/reddit/download.js";
import { SAVE_PAGE_SILENT } from "./modules/reddit/json.js";

// flags the toolbar icon on this tab alone: what happened, for when the popup is gone
const flag = async (tabId, text, title) => {
  try {
    await chrome.action.setBadgeText({ tabId, text });
    await chrome.action.setTitle({ tabId, title });
  } catch { /* the tab is gone */ }
};

// What each worker command injects, in order. The bridge goes first: the collector looks
// for its mark when Save is pressed. The collector runs in the page's own world: the
// message objects live on the site's React elements, which a content script's isolated
// world can't see. The panel mover goes last, in the isolated world (it keeps the panel's
// corner in the extension's own storage), and finds the panel the collector just built by its id.
const LAUNCH = {
  discord: {
    save: [
      { files: ["src/modules/discord/bridge.js"] },
      { files: ["src/modules/discord/collector.js"], world: "MAIN" },
      { files: ["src/lib/panel-move.js"] },
    ],
  },
  messenger: {
    save: [
      { files: ["src/modules/messenger/bridge.js"] },
      { files: ["src/modules/messenger/read.js"], world: "MAIN" },
      { files: ["src/modules/messenger/collector.js"], world: "MAIN" },
      { files: ["src/lib/panel-move.js"] },
    ],
  },
};

// The export page for a bridge's leket:ready, by the tab's host: Save can be pressed after
// the page has moved on inside the site (Discord's friends list is no conversation), and a
// save already collected must still open its export tab. A Messenger host also needs a
// thread page (`thread`): www.facebook.com is the whole site, and its other pages share
// the window the bridge listens on, so a post from them opens nothing.
const EXPORT_PAGES = {
  "discord.com": { page: "src/modules/discord/export.html" },
  "www.messenger.com": { page: "src/modules/messenger/export.html", thread: "messenger" },
  "www.facebook.com": { page: "src/modules/messenger/export.html", thread: "messenger" },
};

const exportPageFor = (url) => {
  try {
    const host = new URL(url).hostname;
    if (!Object.hasOwn(EXPORT_PAGES, host)) return null;
    const { page, thread } = EXPORT_PAGES[host];
    return thread && match(url)?.id !== thread ? null : page;
  } catch {
    return null;
  }
};

const launch = async (tabId, command) => {
  // a command the popup may render but the worker does not carry yet is refused, not
  // run as save
  if (!Object.values(LAUNCH).some((m) => Object.hasOwn(m, command))) {
    return { ok: false, error: `The worker has no "${command}" command.` };
  }
  try {
    // the tab may have navigated since the popup matched it; routing comes from match(tab.url).id alone
    const tab = await chrome.tabs.get(tabId);
    const mod = match(tab.url || "")?.id;
    const steps = mod && LAUNCH[mod]?.[command];
    if (!steps) {
      await flag(tabId, "?", "Leket: open a conversation on discord.com, messenger.com or facebook.com/messages first, then click again");
      return { ok: false, error: "This tab is no longer a Discord conversation or a Messenger conversation — open a DM, channel or thread on discord.com, messenger.com or facebook.com/messages and click again." };
    }
    for (const step of steps) {
      await chrome.scripting.executeScript({ target: { tabId }, ...step });
    }
    await flag(tabId, "", "Leket: save this conversation");
    return { ok: true };
  } catch (e) {
    await flag(tabId, "!", `Leket couldn't start on this tab: ${(e && e.message) || e}. Reload the tab and try again.`);
    return { ok: false, error: (e && e.message) || String(e) };
  }
};

// The reddit save: the offscreen document fetches and prepares the blob (chrome.runtime
// is the only extension API it gets), and THIS worker downloads it — chrome.downloads
// lives here, the document's blob URL is same-origin, and download events keep the
// worker alive for the length of the save. A popup closing mid-save costs only the
// result line, never the file.
const OFFSCREEN_PATH = "src/modules/reddit/offscreen.html";
// Whether the offscreen document is open, the way the offscreen reference page
// (developer.chrome.com, "Maintain the lifecycle" and "Before Chrome 116") does it:
// runtime.getContexts from Chrome 116, the worker's clients below that. Not
// offscreen.hasDocument: the page lists it as Chrome 150+, past the 109 floor.
const offscreenOpen = async () => {
  const url = chrome.runtime.getURL(OFFSCREEN_PATH);
  if (chrome.runtime.getContexts) {
    return (await chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"], documentUrls: [url] })).length > 0;
  }
  // includeUncontrolled: the page's snippet leaves it false, which lists the document only
  // if this worker controls it, and nothing has shown that below 116. True adds only the
  // extension's own other pages; the exact-URL match still picks the one document.
  return (await self.clients.matchAll({ includeUncontrolled: true })).some((c) => c.url === url);
};
let creatingOffscreen = null;
const ensureOffscreen = async () => {
  // an in-flight creation is awaited before anything else: the check can report the
  // document while its listener is not registered yet, and relaying into that gap is
  // a "receiving end does not exist" refusal
  if (creatingOffscreen) return creatingOffscreen;
  if (await offscreenOpen()) return;
  // two saves racing both see no document: the second waits on this same
  // creation instead of making a second document (Chrome allows only one)
  creatingOffscreen ||= chrome.offscreen.createDocument({
    url: chrome.runtime.getURL(OFFSCREEN_PATH),
    reasons: ["BLOBS"],
    justification: "Fetch the open reddit post's JSON, render it as Markdown, and download both; the save must outlive the popup.",
  }).finally(() => { creatingOffscreen = null; });
  await creatingOffscreen;
};

const redditSave = async (tabUrl) => {
  // the popup matched this url and the save targets the post it saw; this re-check
  // keeps a malformed or foreign payload from drawing a fetch, not a navigation check
  if (match(tabUrl || "")?.id !== "reddit") {
    return { ok: false, error: "This tab is no longer a reddit post page — open the post and click again." };
  }
  await ensureOffscreen();
  // a broadcast: every extension page gets it, and today only the offscreen document
  // answers the reddit-save-* messages (run, image, md, done, revoke). No other page may
  // grow a listener that replies to them — the worker would read that reply as the save's
  // own.
  const prep = await chrome.runtime.sendMessage({ type: "leket:reddit-save-run", tabUrl });
  if (!prep || !prep.ok) {
    return { ok: false, error: (prep && prep.error) || SAVE_PAGE_SILENT };
  }
  const folder = `reddit-${prep.id}-images`;
  const images = Array.isArray(prep.images) && prep.images.length > 0 ? {
    list: prep.images,
    folder,
    fetchImage: (n) => chrome.runtime.sendMessage({ type: "leket:reddit-save-image", token: prep.token, n })
      .catch((e) => ({ ok: false, error: (e && e.message) || String(e) })),
    renderMd: async (saved) => {
      const reply = await chrome.runtime.sendMessage({ type: "leket:reddit-save-md", token: prep.token, saved, folderRel: folder });
      if (!reply || !reply.ok) throw new Error((reply && reply.error) || SAVE_PAGE_SILENT);
      return { url: reply.mdUrl, name: reply.mdName };
    },
  } : undefined;
  try {
    const done = await downloadPrepared(chrome.downloads, {
      draft: { url: prep.draftUrl, name: prep.mdName },
      json: { url: prep.url, name: prep.name },
      md: { url: prep.mdUrl, name: prep.mdName },
    }, {
      notFetched: prep.notFetched,
      images,
      onSettled: (file) => chrome.runtime.sendMessage({ type: "leket:reddit-save-revoke", url: file.url }).catch(() => {}),
    });
    return { ok: true, message: done.message };
  } finally {
    if (prep.token) {
      chrome.runtime.sendMessage({ type: "leket:reddit-save-done", token: prep.token }).catch(() => {});
    }
  }
};

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  // only this extension's own extension pages may launch: sender.id also passes for our
  // own content scripts, so !sender.tab is the line. Websites cannot message the
  // extension at all — no externally_connectable, and no onMessageExternal listener.
  if (msg && msg.type === "leket:launch" && typeof msg.tabId === "number"
      && !sender.tab && sender.id === chrome.runtime.id) {
    launch(msg.tabId, msg.command).then(reply);
    return true; // the answer comes after the injection
  }
  if (msg && msg.type === "leket:reddit-save" && typeof msg.tabUrl === "string"
      && !sender.tab && sender.id === chrome.runtime.id) {
    redditSave(msg.tabUrl).then(reply, (e) => reply({ ok: false, error: (e && e.message) || String(e) }));
    return true; // the answer comes after the save
  }
  if (!msg || msg.type !== "leket:ready" || !sender.tab) return;
  (async () => {
    const tabUrl = sender.tab.url ?? (await chrome.tabs.get(sender.tab.id).catch(() => null))?.url;
    const page = exportPageFor(tabUrl || "");
    if (!page) return reply({ ok: false, reason: "not-a-thread" });
    const q = new URLSearchParams({ tab: String(sender.tab.id), key: msg.key });
    await chrome.tabs.create({ url: chrome.runtime.getURL(`${page}?${q}`), index: sender.tab.index + 1, windowId: sender.tab.windowId });
    reply({ ok: true });
  })().catch(() => reply({ ok: false }));
  // the answer comes after the tab is opened
  return true;
});
