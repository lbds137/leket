// The popup's command implementations, one map per module id. Kept apart from popup.js
// (which touches the DOM) so the tests can pin every registry command to an
// implementation: test/registry.test.js walks MODULES against this map, and a module
// registered without its implementation is a red suite, not a silent button.
import { commands as discordCommands } from "../modules/discord/launch.js";
import { commands as messengerCommands } from "../modules/messenger/launch.js";
import { commands as redditCommands } from "../modules/reddit/json.js";

// The claude-sessions commands need no relay: the module's page runs the work itself,
// and a long run needs the tab anyway — a popup dies when it loses focus. Its reads
// carry the login from the page, but claude.ai refuses writes from there (TASK-71), so
// rename, archive and delete send through the claude.ai tab the popup matched: the open
// carries that tab's id as a query, before the section hash. Tabless calls (the tests)
// open the page bare — export still runs, rename, archive and delete refuse. chrome is
// touched only
// INSIDE the handler, so the import stays pure for the node tests; the tabs stand-in is
// the seam they inject through. The popup closes itself once the handler settles —
// before it could ever show the returned string — so that string exists only for the
// tests, which pin it.
const openSessionsPage = (hash) => async (tab, { tabs = chrome.tabs } = {}) => {
  const page = chrome.runtime.getURL("src/modules/claude-sessions/page.html");
  const query = tab && tab.id != null ? `?tab=${tab.id}` : "";
  await tabs.create({ url: page + query + hash });
  return "Opened the sessions page.";
};

// Like the sessions page, this page runs the work itself, and its probe reads the
// claude.ai tab the popup matched (readOrgPath runs there via chrome.scripting), so
// the open carries that tab's id as a query. Tabless calls (the tests) open the page
// bare — it refuses to run without a tab id.
const openChatOutputsPage = async (tab, { tabs = chrome.tabs } = {}) => {
  const page = chrome.runtime.getURL("src/modules/claude-chat/page.html");
  const url = tab && tab.id != null ? `${page}?tab=${tab.id}` : page;
  await tabs.create({ url });
  return "Opened the chat outputs page.";
};

// Like the chat outputs page, the Etsy page runs against the tab the popup matched: its
// prefill reads that tab's /messages/<id> address, so the open carries its id as a query.
// Tabless calls (the tests) open the page bare — "More options" opens with the paste box ready.
const openEtsyPage = async (tab, { tabs = chrome.tabs } = {}) => {
  const page = chrome.runtime.getURL("src/modules/etsy/page.html");
  const url = tab && tab.id != null ? `${page}?tab=${tab.id}` : page;
  await tabs.create({ url });
  return "Opened the Etsy page.";
};

// Like the chat outputs page, the Replika page runs against the tab the popup matched:
// its probe reads that tab's localStorage (readReplikaAuth runs there via
// chrome.scripting), so the open carries its id as a query. Tabless calls (the tests)
// open the page bare — it refuses to run without a tab id.
const openReplikaPage = async (tab, { tabs = chrome.tabs } = {}) => {
  const page = chrome.runtime.getURL("src/modules/replika/page.html");
  const url = tab && tab.id != null ? `${page}?tab=${tab.id}` : page;
  await tabs.create({ url });
  return "Opened the Replika page.";
};

// Like the chat outputs page, the YouTube page runs against the tab the popup matched
// (driveYouTube is injected there via chrome.scripting), so the open carries its id as
// a query — but the tab it opens is INACTIVE: the YouTube tab must stay in front,
// because Chrome throttles timers in a background tab and the comment loading is
// scroll-driven. Tabless calls (the tests) open the page bare — it refuses to run
// without a tab id.
const openYouTubePage = async (tab, { tabs = chrome.tabs } = {}) => {
  const page = chrome.runtime.getURL("src/modules/youtube/page.html");
  const url = tab && tab.id != null ? `${page}?tab=${tab.id}` : page;
  await tabs.create({ url, active: false });
  return "Opened the YouTube page.";
};

// Like the YouTube page, the Play Books page drives the tab the popup matched (one
// injected step per book), so the open carries its id and the new tab is INACTIVE: the
// Books tab must stay in front while the run clicks through it. Tabless calls (the tests)
// open the page bare — it refuses to run without a tab id.
const openPlayBooksPage = async (tab, { tabs = chrome.tabs } = {}) => {
  const page = chrome.runtime.getURL("src/modules/playbooks/page.html");
  const url = tab && tab.id != null ? `${page}?tab=${tab.id}` : page;
  await tabs.create({ url, active: false });
  return "Opened the Play Books page.";
};

export const COMMANDS = {
  discord: discordCommands,
  messenger: messengerCommands,
  reddit: redditCommands,
  "claude-sessions": {
    export: openSessionsPage("#export"),
    rename: openSessionsPage("#rename"),
    archive: openSessionsPage("#archive"),
    delete: openSessionsPage("#delete"),
  },
  "claude-chat": {
    outputs: openChatOutputsPage,
  },
  replika: {
    save: openReplikaPage,
  },
  etsy: {
    messages: openEtsyPage,
  },
  youtube: {
    save: openYouTubePage,
  },
  playbooks: {
    export: openPlayBooksPage,
  },
};
