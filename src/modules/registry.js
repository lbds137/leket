// The modules the popup can offer, one per supported site. matches() is a pure URL
// test so the registry runs anywhere (the popup, the tests); commands name the card's
// buttons, and the module's own directory implements what each one does
// (src/popup/popup.js maps a module id to its implementations).

// One anchored pattern for "the pathname of a reddit post page" builds both the reddit
// gate below and the save's id extraction (src/modules/reddit/prepare.js), so the id the
// fetch targets is always the id the gate saw — even when the subreddit or user is
// literally named "comments" (r/comments exists). The gate prepends the two hosts it
// covers; www and old are what the manifest lists and what the fetch targets (the tab's
// own origin) — other mirrors and share short links (/r/<sub>/s/<token>) redirect to a
// canonical post page before the popup looks, so they need no match of their own.
export const POST_PATHNAME = new RegExp(
  String.raw`^\/(?:(?:r|u|user)\/[^/]+\/)?comments\/([a-z0-9]+)`,
);
const REDDIT_POST_PAGE = new RegExp(
  String.raw`^https:\/\/(www|old)\.reddit\.com` + POST_PATHNAME.source.slice(1),
);

// One anchored pattern for "the pathname of a claude.ai/code page" gates the
// claude-sessions module: the pathname must START with /code and then end, or run on
// into / — the URL parser has already split ? and # off the pathname, so they never
// appear here. The bare claude.ai host is nobody's territory, and /codeX is a
// different path altogether.
export const CODE_PATHNAME = new RegExp(String.raw`^\/code(?=$|\/)`);

// One anchored pattern for "the pathname of a claude.ai chat page" gates the
// claude-chat module, built the same way as CODE_PATHNAME: the pathname must START
// with /chat and then end, or run on into /chat/<uuid>. The bare claude.ai host
// stays nobody's territory, and /chatX is a different path altogether.
export const CHAT_PATHNAME = new RegExp(String.raw`^\/chat(?=$|\/)`);

// Anchored pathname patterns for a Messenger conversation thread on www.messenger.com
// (/t/<digits> or /e2ee/t/<digits>, optional trailing /) and www.facebook.com (/messages/...).
export const MESSENGER_PATHNAME = new RegExp(String.raw`^\/(e2ee\/)?t\/\d+\/?$`);
export const FACEBOOK_MESSAGES_PATHNAME = new RegExp(
  String.raw`^\/messages\/(e2ee\/)?t\/\d+\/?$`,
);

// The Play Books library: the pathname must START with /books and then end, or run on
// into / — built like CODE_PATHNAME. /booksX is another path, and the store sits under
// /store/books, which never starts with /books.
export const BOOKS_PATHNAME = new RegExp(String.raw`^\/books(?=$|\/)`);

export const MODULES = [
  {
    id: "discord",
    // a DM (@me), a server channel or a thread: /channels/<guild>/<channel>[/<thread>].
    // A worker-run command lives in three places: here, src/popup/commands.js (via the
    // module's launch.js), and the launch table in src/background.js launch() —
    // test/registry.test.js pins only the first two.
    matches: (url) => /^https:\/\/discord\.com\/channels\/(@me|\d+)\/\d+/.test(url),
    title: "Discord",
    blurb: "Save this DM, channel or thread, with its attachments, as one zip you can open offline.",
    commands: [{ id: "save", label: "Save this conversation" }],
  },
  {
    id: "messenger",
    matches: (url) => {
      try {
        const u = new URL(url);
        // https only: the manifest's host permissions and the bridge's origin check are https
        if (u.protocol !== "https:") return false;
        return (u.hostname === "www.messenger.com" && MESSENGER_PATHNAME.test(u.pathname))
          || (u.hostname === "www.facebook.com" && FACEBOOK_MESSAGES_PATHNAME.test(u.pathname));
      } catch {
        return false;
      }
    },
    title: "Messenger",
    blurb: "Save this conversation, with its photos and videos, as one zip.",
    commands: [{ id: "save", label: "Save this conversation" }],
  },
  {
    id: "reddit",
    // a post page, per REDDIT_POST_PAGE above. The command is `stay`: the popup keeps
    // the card open to show what came of it, while the save itself runs in the module's
    // offscreen document (src/modules/reddit/prepare.js fetches there; the worker
    // downloads) — a page outlives the popup, so closing it mid-save kills nothing.
    matches: (url) => REDDIT_POST_PAGE.test(url),
    title: "Reddit",
    blurb: "Save this post — comments included — as a Markdown file, with its JSON alongside.",
    // the command id stays "json" (the module's json.js command surface); the button
    // saves Markdown now, with the post's json alongside.
    commands: [{ id: "json", label: "Save this post as Markdown", stay: true }],
  },
  {
    id: "claude-sessions",
    // a claude.ai/code page, per CODE_PATHNAME above. All four commands open the
    // module's own page (src/modules/claude-sessions/page.html): an export, an archive,
    // a rename or a delete is a long, reviewable run, and a popup dies when it loses
    // focus. The page's reads carry the login (credentials: include) against the
    // manifest's claude.ai host permission; archives, renames and deletes go out from
    // this tab (TASK-71).
    matches: (url) => {
      try {
        const u = new URL(url);
        return u.hostname === "claude.ai" && CODE_PATHNAME.test(u.pathname);
      } catch {
        return false;
      }
    },
    title: "Claude sessions",
    blurb: "Export, archive, rename or delete your claude.ai/code sessions — export in ~150 MB parts; renames and deletes are read-back verified, archives run under a dry-run guard.",
    commands: [{ id: "export", label: "Export sessions" }, { id: "rename", label: "Rename sessions" }, { id: "archive", label: "Archive sessions" }, { id: "delete", label: "Delete sessions" }],
  },
  {
    id: "claude-chat",
    // a claude.ai chat page, per CHAT_PATHNAME above. The command opens the module's
    // own page (src/modules/claude-chat/page.html): a whole chat list is a long,
    // reviewable run, and a popup dies when it loses focus. The page probes the
    // claude.ai tab (readOrgPath via chrome.scripting) and fetches the wiggle
    // endpoints with the login (credentials: include) riding the manifest's
    // claude.ai host permission — so the open carries the tab id as a query.
    matches: (url) => {
      try {
        const u = new URL(url);
        return u.hostname === "claude.ai" && CHAT_PATHNAME.test(u.pathname);
      } catch {
        return false;
      }
    },
    title: "Claude chat",
    blurb: "Download the files Claude delivered in your chats as one timestamped JSON.",
    commands: [{ id: "outputs", label: "Save chat outputs" }],
  },
  {
    id: "replika",
    // any page on my.replika.com or my.replika.ai: the module's page reads the sign-in
    // from the matched tab's localStorage (readReplikaAuth via chrome.scripting) and
    // runs the history socket (which needs no permission) and every REST fetch from its
    // own page, where the manifest's host permissions carry them. The open carries the tab
    // id as a query.
    matches: (url) => {
      try {
        const u = new URL(url);
        // https only: the manifest's host permissions are https
        if (u.protocol !== "https:") return false;
        return u.hostname === "my.replika.com" || u.hostname === "my.replika.ai";
      } catch {
        return false;
      }
    },
    title: "Replika",
    blurb: "Save your Replika chats, diary and memories, with their pictures and voice clips, as one zip you can open offline.",
    commands: [{ id: "save", label: "Save everything" }],
  },
  {
    id: "etsy",
    matches: (url) => {
      try {
        const u = new URL(url);
        // www only: etsy.com answers every address with a redirect there, so no tab rests on it
        return u.hostname === "www.etsy.com";
      } catch {
        return false;
      }
    },
    title: "Etsy",
    blurb: "Save your Etsy conversations as one timestamped JSON.",
    commands: [{ id: "messages", label: "Save conversations" }],
  },
  {
    id: "youtube",
    // a www.youtube.com/watch?v=<id> page. Like claude-chat's, the command opens the
    // module's own page (src/modules/youtube/page.html): scrolling a long comment
    // section open, and every thread's replies with it, is a slow run, and a popup
    // dies when it loses focus. The page opens INACTIVE — the YouTube tab must stay in
    // front, because Chrome throttles timers in a background tab and the loading is
    // scroll-driven — and `stay: true` keeps the popup open to say so. The page injects
    // driveYouTube into the tab the popup matched (chrome.scripting), so the open
    // carries that tab's id as a query.
    matches: (url) => {
      try {
        const u = new URL(url);
        // https only: the manifest's host permission is https
        if (u.protocol !== "https:") return false;
        return u.hostname === "www.youtube.com" && u.pathname === "/watch"
          && !!(u.searchParams.get("v") || "");
      } catch {
        return false;
      }
    },
    title: "YouTube",
    blurb: "Save this video's transcript and comments, replies included, as Markdown with JSON alongside.",
    // opensPage: the popup's button sleeps for good after a success — a repeat click
    // would open a duplicate page driving the same video. The reddit save stays a
    // run-in-place command and keeps re-running by design.
    commands: [{ id: "save", label: "Save transcript and comments", stay: true, opensPage: true }],
  },
  {
    id: "playbooks",
    // the signed-in library at play.google.com/books (any filter or query). The store
    // lives under /store/books and is nobody's territory. Like YouTube's, the command
    // opens the module's own page INACTIVE: the run clicks through each book's Export in
    // the Books tab, which must stay in front (Chrome throttles a background tab's timers),
    // and `stay: true` keeps the popup open so the user sees it opened in the background.
    matches: (url) => {
      try {
        const u = new URL(url);
        // https only: the manifest's host permission is https
        if (u.protocol !== "https:") return false;
        return u.hostname === "play.google.com" && BOOKS_PATHNAME.test(u.pathname);
      } catch {
        return false;
      }
    },
    title: "Google Play Books",
    blurb: "Export every book in your library through Play Books' own Export, one download per book, with a manifest of what was saved.",
    commands: [{ id: "export", label: "Export the library", stay: true, opensPage: true }],
  },
];

// the module whose tab this is, or null when the popup has nothing to offer
export function match(url) {
  return MODULES.find((m) => m.matches(url)) || null;
}
