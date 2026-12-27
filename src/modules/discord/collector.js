// Leket collector. The extension injects it into the page's own world when the popup's
// "Save this conversation" button is pressed on a DM (discord.com/channels/@me/<channel
// id>), a server channel or a thread (discord.com/channels/<server id>/<channel id>). Pasted into
// DevTools (F12 > Console) instead, it works alone and Save downloads the JSON only.
//
// Reads what the Discord page has already loaded while you scroll up. The one thing it
// asks Discord for itself is who reacted to each message, at a Save, through the page's
// own client (nameReactors). A small panel shows the count, the oldest date and roughly how big
// the attachments are. "Auto-scroll" scrolls up gently, 2-4 s a page with a longer rest
// every 20 pages, until the start of the conversation, or until the "stop at" date when
// one is typed in; "start at" names a chunk's newest edge
// (a very long conversation is saved in chunks: jump to a Discord search result for the
// upper edge, collect down to "stop at", and let the saves be merged by message id —
// "start at" clips nothing, notes harmless overlap with the chunk before, and warns when
// the jump landed more than a day back and left a gap). "Save" hands
// discord-<name>-<channel>.json to the extension's export tab, which fetches the
// attachments and saves the zip, in parts when it is large.
// Text comes from the message object Discord keeps in React (memoizedProps.message), not
// the rendered DOM, which drops links, custom emoji and markdown.
// A forwarded message keeps what was forwarded (text, attachments, embeds) in forwarded,
// read from the message's snapshots; forwards_without_snapshot in the export counts
// forwards whose snapshots weren't found (Discord's field names for them are a guess).
// Reactions, stickers and polls are kept as Discord held them when the message was read: a
// reaction's emoji, its count and whether the saver is in it (who reacted is asked of
// Discord at a Save, see nameReactors), a sticker's name and id (the export tab fetches its
// picture), a poll's question, answers and votes.
// In a server channel the export also lists the participants: each author's server
// nickname and roles, from Discord's member stores (null where those can't be found).
// Bars hiding a blocked or ignored user's messages are clicked open as they load; the
// panel counts them and says where any that wouldn't open sits (scroll back to it, so it is
// clicked again, then Save again), and the export's hidden_groups names any that never opened.
(() => {
  const [, GUILD, CHANNEL] = location.pathname.match(/^\/channels\/(@me|\d+)\/(\d+)/) || [];
  if (!CHANNEL) return alert("Open a DM or a server channel first (the address should be discord.com/channels/…/<number>).");
  // a second launch from the popup while the panel is open leaves the one there
  if (document.getElementById("leket-panel")) return;
  const IS_DM = GUILD === "@me";
  // The tab title is "(3) Discord | @name" while there are unread messages; it names the
  // downloaded file. An unread mark before it ("• Discord | …") would otherwise keep
  // "Discord" in the name.
  // At most 50 characters (200 bytes at 4 a character): a long CJK thread name would
  // otherwise push the file name past the 255 bytes a file system allows.
  const NAME = [...(document.title.replace(/^\(\d+\)\s*/, "").replace(/^[^\p{L}\p{N}]*Discord\s*\|\s*/u, "")
    .replace(/^@/, "").trim() || "dm")
    .replace(/[^\p{L}\p{N}._-]+/gu, "_")].slice(0, 50).join("");
  const OUT = `discord-${NAME}-${CHANNEL}.json`;
  const DISCORD_EPOCH = 1420070400000n;
  const seen = new Map();
  let fromDom = 0;

  const isoFromSnowflake = (id) =>
    new Date(Number((BigInt(id) >> 22n) + DISCORD_EPOCH)).toISOString();

  // same format as export.js's copy of this helper: the collector is injected into the
  // page alone, so the two cannot share an import
  const humanSize = (b) => b >= 1073741824 ? `${(b / 1073741824).toFixed(1)} GB`
    : b >= 1048576 ? `${Math.round(b / 1048576)} MB` : `${Math.ceil(b / 1024)} KB`;

  // A message's author is the account (global name), not the server member: the server
  // nickname and roles live in Discord's own Flux stores, found by name in the page's
  // webpack modules. Store and method names are Discord's internals, read off its
  // client and not stable: whatever isn't found leaves those fields null, the export's
  // member_data says what was, and member_data_debug what the search saw. No one route
  // is known to work on every build, so the search tries three.
  const searchDebug = () => ({ chunk_global: false, runtime_count: 0, runtimes: [], module_cache: 0, module_factories: 0,
    modules_required: 0, flux_registry: false, objects_seen: 0, names_sample: [], get_member_like: 0,
    stores_seen: 0, guild_related: [], source_hits: {}, matched_by: {}, error: null });
  // want: store name -> the slot it fills
  const searchStores = (want, debug, limit = 15000) => {
    const found = Object.fromEntries([...want.values()].map((k) => [k, null]));
    // by the methods the collector calls, for a build whose store names can't be read;
    // a store found by name wins over one found this way
    const fn = (s, ...names) => names.every((k) => { try { return typeof s[k] === "function"; } catch { return false; } });
    const shapes = [
      ["members", (s) => fn(s, "getMember") && (fn(s, "getMembers") || fn(s, "getMemberIds") || fn(s, "getNick"))],
      ["roles", (s) => fn(s, "getRole") && (fn(s, "getRoles") || fn(s, "getUnsafeMutableRoles") || fn(s, "getSortedRoles"))],
      ["guilds", (s) => fn(s, "getGuild") && (fn(s, "getGuilds") || fn(s, "getGuildCount") || fn(s, "getGuildIds"))],
    ];
    const byShape = {};
    const named = new Set();
    let registry = null;
    const done = () => Object.values(found).every(Boolean);
    const nameOf = (s) => {
      for (const get of [() => s.getName(), () => s.constructor.displayName, () => Object.getPrototypeOf(s).constructor.name]) {
        try {
          const n = get();
          if (typeof n === "string" && n) return n;
        } catch { /* try the next */ }
      }
      return null;
    };
    // Flux's base Store class lists every store: a static getAll() on a store's class
    // chain counts only if what it lists holds that store
    const findRegistry = (s) => {
      try {
        for (let C = s.constructor; C && C !== Function.prototype; C = Object.getPrototypeOf(C)) {
          if (typeof C.getAll !== "function") continue;
          const all = C.getAll();
          if (Array.isArray(all) && all.includes(s)) return C;
        }
      } catch { /* no class chain */ }
      return null;
    };
    const consider = (s) => {
      if (!s || typeof s !== "object") return;
      debug.objects_seen++;
      const n = nameOf(s);
      // identifier-shaped names only (class and store names), never free text
      if (n && /^[A-Za-z$_][\w$]{1,40}$/.test(n) && n !== "Object" && debug.names_sample.length < 20
        && !debug.names_sample.includes(n)) debug.names_sample.push(n);
      if (fn(s, "getMember")) debug.get_member_like++;
      const storeLike = /^[A-Za-z]{3,40}Store$/.test(n || "");
      if (storeLike && !named.has(n)) {
        named.add(n);
        debug.stores_seen++;
        if (/guild|member|role/i.test(n) && debug.guild_related.length < 40) debug.guild_related.push(n);
      }
      const slot = want.get(n);
      if (slot && !found[slot]) {
        found[slot] = s;
        debug.matched_by[slot] = "name";
      }
      let shaped = false;
      for (const [k, test] of shapes) {
        if (k in found && !byShape[k] && test(s)) { byShape[k] = s; shaped = true; }
      }
      if (!registry && (storeLike || shaped)) registry = findRegistry(s);
    };
    // one odd module (a throwing getter, a Proxy) mustn't end the search
    const scan = (ex) => {
      try {
        if (!ex || (typeof ex !== "object" && typeof ex !== "function")) return;
        consider(ex);
        for (const k of Object.keys(ex)) {
          try { consider(ex[k]); } catch { /* a getter that throws */ }
        }
      } catch { /* skip this module */ }
    };
    try {
      // A page can run several webpack runtimes on the one chunk global, each passing a
      // pushed chunk on to the one before and calling the callback with its own require:
      // every one is kept and searched.
      const reqs = [];
      const chunks = window.webpackChunkdiscord_app;
      debug.chunk_global = !!chunks;
      chunks.push([[Symbol("leket")], {}, (r) => { if (r && !reqs.includes(r)) reqs.push(r); }]);
      chunks.pop();
      debug.runtime_count = reqs.length;
      debug.runtimes = reqs.map((r) => {
        let c = 0, m = 0;
        try { c = Object.keys(r.c || {}).length; m = Object.keys(r.m || {}).length; } catch { /* unreadable */ }
        debug.module_cache += c;
        debug.module_factories += m;
        return { module_cache: c, module_factories: m };
      });
      const registryPass = () => {
        if (done() || !registry) return;
        debug.flux_registry = true;
        try { for (const s of registry.getAll() || []) consider(s); } catch { /* skip */ }
      };
      // 1. each runtime's cache of modules already run
      for (const req of reqs) {
        let cache = [];
        try { cache = Object.values(req.c || {}); } catch { /* none */ }
        for (const mod of cache) {
          if (done()) break;
          try { scan(mod && mod.exports); } catch { /* skip */ }
        }
      }
      // 2. Flux's own list of stores
      registryPass();
      const until = Date.now() + limit;
      const factories = (req) => { try { return Object.entries(req.m || {}); } catch { return []; } };
      const requireId = (req, id) => {
        debug.modules_required++;
        try { scan(req(id)); } catch { /* skip */ }
      };
      // 3. the modules that name the stores in their own source (where the store sets its
      // name), found by reading the factories' text without running them, then required
      // by id. require() consults webpack's real module cache, so a module that has run
      // (the guild stores run as Discord starts) returns the live store, even where the
      // cache exposed as req.c holds only a few modules.
      for (const req of reqs) {
        if (done() || typeof req !== "function") break;
        for (const [id, f] of factories(req)) {
          if (done() || Date.now() > until) break;
          let src = "";
          try { src = Function.prototype.toString.call(f); } catch { continue; }
          // quoted, so "SelectedGuildStore" doesn't count for "GuildStore"
          for (const name of want.keys()) {
            if (!src.includes(`"${name}"`) && !src.includes(`'${name}'`)) continue;
            debug.source_hits[name] = (debug.source_hits[name] || 0) + 1;
            if (debug.source_hits[name] <= 20) requireId(req, id);
          }
        }
      }
      registryPass();
      // 4. no runtime keeps a cache at all: require each module by id. One already run
      // returns its exports; one not yet run runs now, as Discord would on first use.
      // Never where any cache exists: a store in a module never run would be new and
      // empty, and say "found" with no members. Bounded by the same limit.
      const cached = (req) => { try { return Object.keys(req.c || {}).length; } catch { return 0; } };
      if (!done() && reqs.every((req) => !cached(req))) {
        for (const req of reqs) {
          if (typeof req !== "function") continue;
          for (const [id] of factories(req)) {
            if (done() || Date.now() > until) break;
            requireId(req, id);
          }
        }
        registryPass();
      }
    } catch (e) {
      debug.error = String((e && e.message) || e).slice(0, 120);
      console.warn("Leket: Discord's stores not reachable", e);
    }
    for (const k of Object.keys(found)) {
      if (!found[k] && byShape[k]) {
        found[k] = byShape[k];
        debug.matched_by[k] = "methods";
      }
    }
    return found;
  };
  const STORE_DEBUG = searchDebug();
  const STORES = IS_DM ? { members: null, roles: null, guilds: null }
    : searchStores(new Map([["GuildMemberStore", "members"], ["GuildRoleStore", "roles"], ["GuildStore", "guilds"]]), STORE_DEBUG);
  const call = (store, fn, ...args) => {
    try { return store && typeof store[fn] === "function" ? store[fn](...args) : undefined; } catch { return undefined; }
  };
  const GUILD_NAME = IS_DM ? null : ((call(STORES.guilds, "getGuild", GUILD) || {}).name || null);

  const roleOf = (rid) => {
    const pick = (x) => (Array.isArray(x) ? x.find((r) => r && r.id === rid) : x && x[rid]);
    const r = call(STORES.roles, "getRole", GUILD, rid)
      || pick(call(STORES.roles, "getUnsafeMutableRoles", GUILD))
      || pick(call(STORES.roles, "getRoles", GUILD))
      || call(STORES.guilds, "getRole", GUILD, rid)
      || pick((call(STORES.guilds, "getGuild", GUILD) || {}).roles)
      || pick(call(STORES.guilds, "getRoles", GUILD));
    if (!r) return { id: rid, name: null, color: null, position: null };
    const color = r.colorString || (r.color ? `#${r.color.toString(16).padStart(6, "0")}` : null);
    return { id: rid, name: r.name || null, color, position: typeof r.position === "number" ? r.position : null };
  };

  // One entry per distinct author. A webhook (a proxy bot's posts) reuses one id for
  // every name it posts under, so each of its names is its own participant.
  const people = new Map();
  // Asked again for each of their messages and once more at the save, so nick and roles
  // are the latest Discord held; a member it no longer holds keeps what was last found.
  const resolveMember = (p) => {
    const store = STORES.members;
    if (IS_DM || p.webhook || !store || typeof store.getMember !== "function") return;
    let mem;
    try { mem = store.getMember(GUILD, p.id); } catch { return; }
    if (!mem) {
      if (p.member_found !== true) p.member_found = false;
      return;
    }
    p.member_found = true;
    p.nick_source = "store";
    p.nick = mem.nick || null;
    p.roles = (mem.roles || []).map(roleOf).sort((x, y) => (y.position ?? -1) - (x.position ?? -1));
  };
  const noteAuthor = (m, a, id) => {
    const webhook = !!(m.webhookId || m.webhook_id);
    const key = webhook ? `webhook:${a.id}:${a.username}` : a.id;
    let p = people.get(key);
    if (!p) {
      p = {
        id: a.id || null,
        username: a.username || null,
        global_name: a.globalName || a.global_name || null,
        nick: null,
        roles: null,
        // true: Discord holds this person's server membership; false: it answered without
        // it (they left, or it was never loaded); null: it couldn't be asked (a DM, a
        // webhook, no member store or no getMember in it, or the lookup threw)
        member_found: null,
        // "store": nick and roles from Discord's member store; "page": the nick from the
        // message header's props (no roles then); null: neither
        nick_source: null,
        // the name Discord rendered over their messages, read off the page
        shown_as: null,
        // the hash of their account's profile picture, from a message of theirs; null: none
        // set. A server's own picture for them is not collected
        avatar: null,
        // the role whose colour that name wears, from the message header's props
        color_role: null,
        bot: !!a.bot,
        webhook,
        messages: 0,
        first_message: null,
        last_message: null,
      };
      people.set(key, p);
    }
    const when = isoFromSnowflake(id);
    // messages are mostly read newest first, and an older one may hold an older picture: the
    // newest message's wins, whatever order they come in, also when it says there is none
    if ((typeof a.avatar === "string" || a.avatar === null) && !(when < avatarAt.get(p))) {
      p.avatar = a.avatar || null;
      avatarAt.set(p, when);
    }
    p.messages++;
    if (!p.first_message || when < p.first_message) p.first_message = when;
    if (!p.last_message || when > p.last_message) p.last_message = when;
    if (!p.shown_as) {
      // the name's own element, not the header around it, which also holds a server tag
      // badge ("Name [TAG], Server Tag: TAG") and hover text ("nick\nGreeters"); failing
      // that, the header's first line without the badge, which ends in "]," (a nickname's
      // own brackets, "Moon [she/her]", have no comma after them)
      const el = document.getElementById(`message-username-${id}`);
      const own = el && el.querySelector('[class^="username"], [class*=" username"]');
      const first = (node) => ((node && node.innerText) || "").split("\n")[0].trim();
      p.shown_as = first(own) || first(el).replace(/\s*\[[^\]]*\],\s*$/, "").trim() || null;
    }
    // read again at every message seen, the latest found winning: a header rendered
    // before Discord loaded the member shows the plain name and no role colour
    if (!IS_DM && !webhook) {
      const el = document.getElementById(`message-username-${id}`);
      const pa = el && fiberAuthor(el, p.id);
      if (pa) {
        const was = pageAuthor.get(p);
        pageAuthor.set(p, { nick: pa.nick || (was && was.nick) || null, colorRoleName: pa.colorRoleName || (was && was.colorRoleName) || null });
        p.color_role = pageAuthor.get(p).colorRoleName;
      }
    }
    resolveMember(p);
    return p;
  };

  // Where the member stores can't be found, the page still knows the nickname: the
  // message header's React props carry the author as Discord rendered it ({nick,
  // colorString, colorRoleName}), the role named being the one whose colour the name wears.
  const pageAuthor = new Map();
  // when the message each person's picture was read from was sent
  const avatarAt = new Map();
  // An author object naming someone else (its id or userId not theirs) is passed over.
  const fiberAuthor = (el, uid) => {
    const key = Object.keys(el).find((k) => k.startsWith("__reactFiber$"));
    for (let f = key && el[key], i = 0; f && i < 30; f = f.return, i++) {
      const a = f.memoizedProps && f.memoizedProps.author;
      if (!a || typeof a !== "object" || !("nick" in a) || !("colorString" in a || "colorRoleName" in a)) continue;
      const who = a.id || a.userId;
      if (who && who !== uid) continue;
      return { nick: typeof a.nick === "string" && a.nick ? a.nick : null, colorRoleName: a.colorRoleName || null };
    }
    return null;
  };

  const fiberMessage = (el) => {
    const key = Object.keys(el).find((k) => k.startsWith("__reactFiber$"));
    for (let f = key && el[key], i = 0; f && i < 30; f = f.return, i++) {
      const m = f.memoizedProps && f.memoizedProps.message;
      if (m && m.id) return m;
    }
    return null;
  };

  // A blocked or ignored user's run of messages is folded into one bar ("3 blocked
  // messages", "Show messages") whose rows Discord renders only once it's opened, so
  // harvest() would never see them. Each bar found is clicked open (again ~1.5 s later
  // while it still reads "Show", up to five times, and again from the start when it comes
  // back after being scrolled out of the page) and listed in the export, the ones never
  // seen open as not_opened; the panel says where each of those sits. A bar is known by its kind and the message above it,
  // with the latest count it gave; one with no message above it yet is left until older
  // messages load (it would come back under another key), unless the start is reached or
  // Save is pressed. (Checked live on ignored and on blocked bars: every message kept.)
  const ROW = `li[id^="chat-messages-${CHANNEL}-"]`;
  const BAR = /(?:(\d+)\s+)?(blocked|ignored)\s+messages?\b/i;
  const hidden = new Map();
  const barState = (b) => {
    const t = b.textContent || "";
    return /\bhide\b/i.test(t) ? "open" : /\bshow\b/i.test(t) ? "closed" : null;
  };
  // a message row is one carrying its message (a bar Discord might render as a list
  // item with a message-like id carries none); a message's own text never makes a bar
  const rowId = (e) => (e.id && e.id.startsWith(`chat-messages-${CHANNEL}-`) ? e.id.slice(`chat-messages-${CHANNEL}-`.length) : null);
  const isRow = (e) => {
    const id = rowId(e);
    const m = id && (fiberMessage(e) || fiberMessage(e.firstElementChild || e));
    return !!m && m.id === id;
  };
  // an element's text less its message rows' (an opened group's rows may sit in the bar)
  // Later rows first, each cut at its LAST occurrence: rows follow the bar's label or the
  // channel header in document order, so a row whose text also appears in that label (a
  // short "Welcome") cuts the row, never the label.
  const ownText = (e) => {
    let t = e.textContent || "";
    const rows = e.querySelectorAll ? [...e.querySelectorAll(ROW)] : [];
    for (const r of rows.reverse()) {
      const rt = r.textContent || "";
      const k = rt ? t.lastIndexOf(rt) : -1;
      if (k >= 0) t = t.slice(0, k) + " " + t.slice(k + rt.length);
    }
    return t;
  };
  const BUTTONS = '[role="button"], button, [class*="blockedAction"], [class*="ignoredAction"]';
  const holds = (x, b) => {
    for (let p = b; p; p = p.parentElement) if (p === x) return true;
    return false;
  };
  // the bar around a Show/Hide button: the nearest ancestor naming blocked or ignored
  // messages, short of the list itself or one holding another bar's button
  const inRow = (b) => {
    for (let e = b; e; e = e.parentElement) if (isRow(e)) return true;
    return false;
  };
  const barOf = (b, root) => {
    if (inRow(b)) return null;
    for (let e = b, i = 0; e && e !== root && i < 6; e = e.parentElement, i++) {
      if (e !== b && [...e.querySelectorAll(BUTTONS)].some((x) => !holds(x, b) && !holds(b, x) && barState(x) && !inRow(x))) break;
      const m = BAR.exec(ownText(e));
      if (m) return { el: e, kind: m[2].toLowerCase(), count: m[1] ? Number(m[1]) : null };
    }
    return undefined;
  };
  const rowAbove = (bar) => {
    for (let e = bar; e && e !== document.body; e = e.parentElement) {
      for (let s = e.previousElementSibling; s; s = s.previousElementSibling) {
        if (isRow(s)) return rowId(s);
        const inner = [...(s.querySelectorAll ? s.querySelectorAll(ROW) : [])].filter(isRow);
        if (inner.length) return rowId(inner[inner.length - 1]);
      }
    }
    return null;
  };
  // Show/Hide buttons outside messages not tied to a bar (most seen in one pass): a bar
  // worded or laid out otherwise than expected would show up here
  let unrecognized = 0;
  let expandError = null;
  // returns how many bars it clicked
  const expandHidden = ({ final = false, click = true } = {}) => {
    const first = document.querySelector(ROW);
    const root = document.querySelector('[data-list-id="chat-messages"]') || (first && first.parentElement);
    if (!root) return 0;
    const s = scroller();
    const top = final || reachedStart || (!!s && atStart(s));
    let clicked = 0, odd = 0;
    // the kinds of bar at the top of the page in this pass (bars come in page order)
    const atTopNow = new Set();
    // a top bar recorded at a Save, met again once older messages loaded above it
    const moveFromTop = (kind, after) => {
      const from = `${kind}|null`, to = `${kind}|${after}`;
      if (!after || hidden.has(to) || !hidden.has(from)) return;
      hidden.set(to, Object.assign(hidden.get(from), { after_message_id: after }));
      hidden.delete(from);
    };
    // known by its button while that is still on the page, before a new bar at the top asks
    // for the record
    for (const g of [...hidden.values()]) {
      const bar = g.after_message_id === null && holds(root, g.button) && barOf(g.button, root);
      if (bar) moveFromTop(g.kind, rowAbove(bar.el));
    }
    for (const b of root.querySelectorAll(BUTTONS)) {
      const state = barState(b);
      const bar = state && barOf(b, root);
      if (bar === undefined) odd++;
      if (!bar) continue;
      const after = rowAbove(bar.el);
      if (!after) atTopNow.add(bar.kind);
      if (!after && !top) continue;
      // the count is no part of the key: a bar's count can change while its group loads
      const key = `${bar.kind}|${after}`;
      // the recorded top bar may have been drawn anew, so go by its kind; not while a bar of
      // that kind is at the top: this is then another bar, with a record of its own
      if (!atTopNow.has(bar.kind)) moveFromTop(bar.kind, after);
      const g = hidden.get(key) || { kind: bar.kind, count: bar.count, after_message_id: after, opened: false, clicks: 0, last: 0, tries: 0, button: b };
      g.count = bar.count;
      hidden.set(key, g);
      // a bar scrolled out of the page and back is drawn anew, a new button: its clicks
      // start over (the one it had may have been spent while it was going)
      if (g.button !== b) {
        g.button = b;
        g.clicks = 0;
        g.last = 0;
      }
      if (state === "open") g.opened = true;
      else if (click && g.clicks < 5 && Date.now() - g.last > 1500) {
        g.clicks++;
        g.tries++;
        g.last = Date.now();
        b.click();
        clicked++;
      }
    }
    unrecognized = Math.max(unrecognized, odd);
    return clicked;
  };
  // a failure here must not stop the harvest: it is shown on the panel and in the export
  const expandSafely = (opts) => {
    try {
      return expandHidden(opts);
    } catch (e) {
      expandError = String((e && e.message) || e);
      return 0;
    }
  };

  // One odd entry must not stop the harvest: an empty entry, or a list that isn't a list
  // (counted once), is left out, and each reader below returns how many it left out so the
  // save can say so. No list at all means there was none.
  const readable = (x) => {
    if (!x) return { list: [], unread: 0 };
    if (!Array.isArray(x)) return { list: [], unread: 1 };
    const list = x.filter((e) => e && typeof e === "object" && !Array.isArray(e));
    return { list, unread: x.length - list.length };
  };
  // a bot's message (a ban log, a ticket) often has no content, only embeds; the client's
  // record names their text rawTitle/rawDescription/rawName/rawValue, the API title/description/name/value
  const embedOf = (e, fields) => {
    const out = {
      type: e.type || null,
      title: e.rawTitle || e.title || null,
      description: e.rawDescription || e.description || null,
      url: e.url || null,
      author: (e.author && e.author.name) || null,
      fields: fields.map((f) => ({ name: f.rawName || f.name || "", value: f.rawValue || f.value || "" })),
      footer: (e.footer && e.footer.text) || null,
      timestamp: e.timestamp ? String(e.timestamp) : null,
      image: (e.image && e.image.url) || (e.thumbnail && e.thumbnail.url) || null,
    };
    if (!out.fields.length) delete out.fields;
    for (const k of Object.keys(out)) if (out[k] === null) delete out[k];
    return out;
  };
  // embeds_unread (embeds and embed fields together) is there only when something was left out
  const embedsOf = (m) => {
    const embeds = readable(m.embeds);
    let unread = embeds.unread;
    const read = embeds.list.map((e) => {
      const fields = readable(e.fields);
      unread += fields.unread;
      return embedOf(e, fields.list);
    });
    return { embeds: read, ...(unread ? { embeds_unread: unread } : {}) };
  };
  // size is kept when Discord gives it (bytes): the panel's pre-save estimate and the
  // export tab's disk check are built from it. attachments_unread: as embeds_unread
  const attachmentsOf = (m) => {
    const { list, unread } = readable(m.attachments);
    return {
      attachments: list.map((x) => ({ filename: x.filename, url: x.url, ...(x.size != null ? { size: Number(x.size) } : {}) })),
      ...(unread ? { attachments_unread: unread } : {}),
    };
  };

  // A forward is a message whose reference has type 1, or that carries snapshots: what was
  // forwarded sits in its snapshots (the client's record calls them messageSnapshots, the
  // API message_snapshots, each {message: {…}}; read off neither live yet). A reply's
  // reference has type 0 or none. A forward first seen without its snapshots is read again
  // each pass until they arrive.
  const FORWARD = 1;
  const snapshotsOf = (m) => {
    const snaps = m.messageSnapshots || m.message_snapshots || [];
    return Array.isArray(snaps) ? snaps : [];
  };
  const isoOf = (t) => {
    if (!t) return null;
    try {
      return typeof t.toISOString === "function" ? t.toISOString() : new Date(String(t)).toISOString();
    } catch { return String(t); }
  };

  // The empty entries dropped, uncounted, for stickers, reactions and polls. Not readable():
  // a DM's recipients are ids, which it would leave out
  const listOf = (x) => (Array.isArray(x) ? x.filter(Boolean) : []);
  // a custom emoji has an id and a name; a standard one is its own character, with no id
  const emojiOf = (e) => ({ emoji: (e && e.name) || null, ...(e && e.id ? { emoji_id: String(e.id) } : {}) });
  // the client's record: stickerItems, or stickers on an old message; the API: sticker_items
  const stickersOf = (m) => [m.stickerItems, m.sticker_items, m.stickers].map(listOf).find((l) => l.length)
    ?.map((s) => ({ id: s.id ? String(s.id) : null, name: s.name || null, format_type: s.format_type ?? null })) || [];
  // The client keeps a poll's votes among the message's reactions: an entry with a vote
  // count, whose emoji id is the answer's. They belong to the poll, not here.
  const votesOf = (m) => (m.poll ? listOf(m.reactions).filter((r) => r.count_details?.vote != null) : []);
  // what asking who reacted takes, kept beside a reaction's record and out of the export:
  // the emoji as Discord addresses its lookup, and how many of the count are plain and how
  // many super reactions, which are looked up apart, with whether the saver is in each
  const askOf = new WeakMap();
  // the client's count leaves out super reactions (count_details.burst); the API's has them
  // in it. Both give count_details, so the total is taken from there.
  const reactionsOf = (m) => {
    const votes = votesOf(m);
    return listOf(m.reactions).filter((r) => !votes.includes(r)).map((r) => {
      const d = r.count_details;
      const ask = { emoji: { id: r.emoji?.id ?? null, name: r.emoji?.name ?? null, animated: !!r.emoji?.animated },
        normal: d ? d.normal || 0 : r.count || 0, burst: (d && d.burst) || 0,
        mine: { normal: !!r.me, burst: !!r.me_burst } };
      const rec = { ...emojiOf(r.emoji), count: ask.normal + ask.burst, me: ask.mine.normal || ask.mine.burst };
      askOf.set(rec, ask);
      return rec;
    }).filter((r) => r.count > 0);
  };
  // votes is null where Discord gave no counts at all; an answer missing from counts that
  // were given has none
  const pollOf = (m) => {
    const p = m.poll;
    if (!p) return null;
    const counts = new Map(listOf(p.results?.answer_counts).map((c) => [String(c.id), { votes: c.count || 0, me: !!c.me_voted }]));
    for (const r of votesOf(m)) counts.set(String(r.emoji?.id), { votes: r.count_details.vote, me: !!r.me_vote });
    const known = !!p.results || counts.size > 0;
    return {
      question: p.question?.text || null,
      answers: listOf(p.answers).map((a) => ({
        text: a.poll_media?.text || null,
        ...(a.poll_media?.emoji ? emojiOf(a.poll_media.emoji) : {}),
        ...(counts.get(String(a.answer_id)) || { votes: known ? 0 : null, me: false }),
      })),
      multiple: !!p.allow_multiselect,
      ends: isoOf(p.expiry),
      // Discord's final count is in; until then the votes are the tally at the time
      finalized: !!p.results?.is_finalized,
    };
  };

  const forwardedOf = (m) => snapshotsOf(m).map((s) => {
    const x = (s && s.message) || s || {};
    return { text: x.content || "", datetime: isoOf(x.timestamp), ...attachmentsOf(x), ...embedsOf(x),
      stickers: stickersOf(x) };
  });
  const waitingForSnapshots = (rec) => !!rec.forward_of && !rec.forwarded.length;

  const harvest = () => {
    for (const li of document.querySelectorAll(ROW)) {
      const id = li.id.slice(`chat-messages-${CHANNEL}-`.length);
      const had = seen.get(id);
      if (had && !waitingForSnapshots(had)) continue;
      const m = fiberMessage(li) || fiberMessage(li.firstElementChild || li);
      if (had) {
        if (m && m.id === id) had.forwarded = forwardedOf(m);
        continue;
      }
      if (m && m.id === id) {
        const a = m.author || {};
        const p = a.id ? noteAuthor(m, a, id) : null;
        const ref = m.messageReference || m.message_reference || null;
        const forward = (!!ref && ref.type === FORWARD) || snapshotsOf(m).length > 0;
        const forwarded = forward ? forwardedOf(m) : [];
        seen.set(id, {
          id,
          datetime: isoFromSnowflake(id),
          author: a.globalName || a.global_name || a.username || null,
          author_username: a.username || null,
          author_id: a.id || null,
          // the server nickname at the save (Discord keeps no history of it)
          nick: (p && p.nick) || null,
          text: m.content || "",
          reply_to: (!forward && ref && ref.message_id) || null,
          ...attachmentsOf(m),
          ...embedsOf(m),
          // absent on a from_dom row, and in saves from before 0.22.0: not collected,
          // where an empty list or a null poll means there was none
          reactions: reactionsOf(m),
          stickers: stickersOf(m),
          poll: pollOf(m),
          edited: !!(m.editedTimestamp || m.edited_timestamp),
          type: m.type,
          // a forward's source message, and what was forwarded (empty where the snapshots
          // weren't found: counted in forwards_without_snapshot)
          ...(forward ? { forward_of: { message_id: (ref && ref.message_id) || null, channel_id: (ref && ref.channel_id) || null,
            guild_id: (ref && ref.guild_id) || null }, forwarded } : {}),
        });
      } else {
        const content = document.getElementById(`message-content-${id}`);
        fromDom++;
        seen.set(id, {
          id,
          datetime: isoFromSnowflake(id),
          author: null,
          author_username: null,
          author_id: null,
          nick: null,
          text: content ? content.innerText : "",
          reply_to: null,
          attachments: [],
          embeds: [],
          edited: false,
          type: null,
          from_dom: true,
        });
      }
    }
    render();
  };

  const panel = document.createElement("div");
  panel.id = "leket-panel";
  // the panel's words are English: left to right even on a page an RTL locale mirrors
  panel.dir = "ltr";
  panel.style.cssText =
    "position:fixed;top:64px;right:12px;z-index:2147483647;background:#1e1f22;color:#fff;color-scheme:dark;" +
    "box-sizing:border-box;max-width:min(420px,calc(100vw - 24px));max-height:calc(100vh - 76px);overflow:auto;" +
    "font:13px/1.5 system-ui,-apple-system,'Segoe UI',sans-serif;text-align:left;padding:8px 12px;border-radius:8px;" +
    "border:1px solid #9499a3;border-top:3px solid #F3C969;box-shadow:0 2px 8px rgba(0,0,0,.5)";
  // the rules inline styles can't carry, scoped to the panel: a hover look for the buttons,
  // a brightness lift (a border colour would lose to the inline borders, and Save's border
  // is already the accent); and the keyboard focus ring
  const panelStyle = document.createElement("style");
  panelStyle.textContent = "#leket-panel button:hover:not(:disabled){filter:brightness(1.15)}"
    + "#leket-panel button:focus-visible,#leket-panel input:focus-visible{outline:2px solid #b6beff;outline-offset:2px}";
  panel.appendChild(panelStyle);
  const heading = document.createElement("div");
  heading.textContent = `Leket: ${NAME}`;
  heading.style.cssText = "font-weight:bold;margin-bottom:4px";
  panel.appendChild(heading);
  const status = document.createElement("div");
  status.id = "leket-status";
  // the counts line sits above the buttons and grows as messages load (and the rest or
  // background-pause note comes and goes): three lines kept for it, so the buttons stay
  // put under the pointer (TASK-83; verified at 420 px in Chromium across counts,
  // attachment size, blocked groups and rest/pause notes; narrow viewports, an error or
  // bars that won't open still grow the panel)
  status.style.cssText = "min-height:4.5em";
  const srOnly = "position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);clip-path:inset(50%);white-space:nowrap";
  // polite live region for meaningful state transitions only (Auto-scroll outcomes,
  // Save progress/results, hidden pause/resume, long rest, manual Stop); the visible
  // status div updates on every scroll step, so putting aria-live on it would spam
  // screen readers (TASK-88).
  const statusLive = document.createElement("div");
  statusLive.id = "leket-status-live";
  statusLive.setAttribute("role", "status");
  statusLive.setAttribute("aria-live", "polite");
  statusLive.setAttribute("aria-atomic", "true");
  statusLive.style.cssText = srOnly;
  const REST_SPOKEN = "Resting for up to a minute so the history loads at a person's pace.";
  const RESUMED_REST_SPOKEN = "Auto-scroll resumed — resting for up to a minute so the history loads at a person's pace.";
  const announce = (text) => {
    if (statusLive.textContent !== text) statusLive.textContent = text;
  };
  const fieldStyle = "box-sizing:border-box;min-height:28px;padding:4px 10px;font:inherit;border-radius:6px;"
    + "background:#2b2d31;color:#dbdee1;border:1px solid #9499a3";
  const btn = (label, fn, primary = false) => {
    const b = document.createElement("button");
    b.textContent = label;
    b.style.cssText = "margin:6px 6px 0 0;cursor:pointer;box-sizing:border-box;min-height:28px;padding:4px 10px;"
      + "font:inherit;border-radius:6px;"
      + (primary ? "background:#b6beff;color:#1e1f22;border:1px solid #b6beff;font-weight:600"
        : "background:#3f4147;color:#dbdee1;border:1px solid #9499a3");
    b.onclick = fn;
    panel.appendChild(b);
    return b;
  };
  panel.appendChild(status);

  // Terminal or Save status kept across later render() calls (e.g. a background Discord DOM
  // mutation, a Save fallback's temporary <a>, or pauseHidden/resumeHidden while Auto-scroll
  // runs alongside an earlier Save message). Cleared when a new Auto-scroll run starts, or
  // right before Save's pre-export harvest (TASK-87), or — for a held Save result — when an
  // arrival carries fresh warning content (the clear matrix, kept deliberately):
  // - Auto-scroll start clears ANY kind (the run owns the line from its first step on);
  // - Save's pre-harvest clears ONLY save-kind holds, so a terminal Auto-scroll outcome
  //   survives the second Save's blocked-bar wait;
  // - fresh warning content releases a save-kind hold, whether or not a message came with it
  //   (a blocked/ignored group newly shut, or an expand error that appeared or changed) —
  //   the warnings render inside countsText() below, invisible while the hold stands, so
  //   they must never be hidden (TASK-87's guarantee); a plain arrival keeps the result line
  //   and is counted after it ("+3 new since this save", TASK-120).
  // kind "suffix": appended to the live counts line (Auto-scroll terminal outcomes).
  // kind "save": replaces the counts line with Save's result; live pause/rest notes still
  // append if Auto-scroll runs alongside it. A save-kind hold carries the warnings its text
  // already gives (toldShut, warnError) so render() can tell a fresh one. toldShut is the
  // SET of unopened groups, not a count: a shut group can open while another newly shuts,
  // leaving the count unchanged while the warning is fresh. It holds every group the result
  // calls unopened, also one still short of its last try: that one turning shut later is no
  // news. It holds the records themselves, as a group's key changes when older messages load
  // above it.
  // savingWait tracks Save's 1 s blocked-bar wait separately so Auto-scroll starting or
  // finishing during that wait neither erases "Opening blocked/ignored messages…" nor gets
  // wiped when the wait ends.
  let statusHold = null;
  let savingWait = false;
  // the blocked/ignored groups that never opened after their tries — the "WOULD NOT OPEN"
  // count countsText() shows
  const shutGroups = () => [...hidden.values()].filter((g) => !g.opened && g.tries >= 3);
  function countsText() {
    const ids = [...seen.keys()].sort((x, y) => (BigInt(x) < BigInt(y) ? -1 : 1));
    const oldest = ids.length ? seen.get(ids[0]).datetime.slice(0, 10) : "-";
    let files = 0, sized = 0, fileBytes = 0;
    for (const m of seen.values()) {
      for (const a of m.attachments || []) { files++; if (a.size) { sized++; fileBytes += a.size; } }
      for (const f of m.forwarded || []) for (const a of f.attachments || []) { files++; if (a.size) { sized++; fileBytes += a.size; } }
    }
    const groups = [...hidden.values()];
    const opened = groups.filter((g) => g.opened).length;
    const shut = shutGroups().length;
    return `${seen.size} message${seen.size === 1 ? "" : "s"}, oldest ${oldest}` +
      (fromDom ? ` (${fromDom} from page text only)` : "") +
      (files && fileBytes >= 1048576 ? `, ≈ ${sized < files ? "at least " : ""}${humanSize(fileBytes)} in ${files} attachment file${files === 1 ? "" : "s"}` : "") +
      (groups.length ? `, ${opened} blocked/ignored group${opened === 1 ? "" : "s"} opened` : "") +
      (shut ? `, ${shut} WOULD NOT OPEN${whereShut(shutGroups())}` : "") +
      (expandError ? `, ERROR opening blocked/ignored messages: ${expandError}` : "");
  }
  function render() {
    if (statusHold && statusHold.kind === "save") {
      // only fresh warning content releases the held Save result: a group newly shut, or an
      // expand error that appeared or changed (expandError never clears). The shut side
      // compares the groups, not a count: a shut group opening while another newly shuts leaves the
      // count equal but the warning fresh, and the fresh one must still show (TASK-87).
      const freshWarnings = shutGroups().some((g) => !statusHold.toldShut.has(g))
        || (expandError !== null && expandError !== statusHold.warnError);
      if (freshWarnings) statusHold = null;
    }
    const liveNote = pausedHidden ? " — paused while this tab is in the background: switch back to continue"
      : Date.now() < restUntil ? " — resting for up to a minute so the history loads at a person's pace" : "";
    let next;
    if (naming) {
      const first = naming.first && Math.max(0, nextStepAt - Date.now()); // what is left of the first wait
      next = `Asking Discord who reacted: ${naming.done} of ${naming.total}, about ${minutes(naming.total - naming.done, first)} min left`
        + (naming.resting ? " — resting for up to a minute, to keep a person's pace" : "") + ". Keep this tab open; Skip names saves without the rest.";
    } else if (savingWait) {
      next = "Opening blocked/ignored messages…" + liveNote;
    } else if (statusHold && statusHold.kind === "save") {
      const newer = unsaved();
      next = statusHold.text + (newer ? `; +${newer} new since this save` : "") + liveNote;
    } else {
      next = countsText() + (liveNote || (statusHold ? statusHold.text : ""));
    }
    if (status.textContent !== next) status.textContent = next;
    syncButtons();
  }

  // where each bar that wouldn't open sits, by the message above it, so it can be scrolled
  // back to (it is clicked again when it reappears) before saving again
  function whereShut(shut) {
    const at = shut.map((g) => {
      if (!g.after_message_id) return `${g.kind} bar at the top`;
      const m = seen.get(g.after_message_id);
      if (!m) return `${g.kind} bar after message ${g.after_message_id}`;
      const words = m.text.replace(/\s+/g, " ").trim().slice(0, 40);
      return `${g.kind} bar after ${m.datetime.slice(0, 16).replace("T", " ")} UTC` + (words ? ` "${words}"` : "");
    });
    return at.length ? ` (scroll back to: ${at.join("; ")})` : "";
  }

  const scroller = () => {
    const li = document.querySelector(`li[id^="chat-messages-${CHANNEL}-"]`);
    for (let e = li && li.parentElement; e; e = e.parentElement) {
      const oy = getComputedStyle(e).overflowY;
      if ((oy === "auto" || oy === "scroll") && e.scrollHeight > e.clientHeight) return e;
    }
    return null;
  };

  // The start is Discord's own header, not a run of scrolls that loaded nothing: a stalled
  // lazy loader looks just like the end. (Header wording read off Discord's UI, not verified
  // against every client version, nor the channel and thread forms at all: a run that never
  // sees it says so.)
  const START = IS_DM ? /beginning of your direct message history/i
    : /This is the start of the #|Welcome to #|Started by /i;
  let reachedStart = false;
  // only text outside the message rows counts: a message quoting the header's wording
  // ("Welcome to #rules") must neither end the climb nor mark the save complete
  const atStart = (s) => START.test(ownText(s));

  // "start at": the newest edge of a chunk, for a save resumed mid-conversation (jump to a
  // Discord search result first, then collect down to the "stop at" day). Nothing is
  // clipped: messages on or after the day only overlap the chunk before, and Save warns
  // when the newest message is more than a day older (a jump that landed too far back and
  // may have left a gap).
  // each date field is a date picker (its value is still YYYY-MM-DD) inside a visible label
  // with its name (WCAG 3.3.2). A date typed only in part, or outside min..max, holds no
  // value: in Chromium it reads "" with validity.badInput, or a range error (a year typed
  // with six digits is otherwise a valid "202455-01-01"; probed on Chromium 1255), so the
  // fields are judged by their validity, not their value, and an unreadable one blocks
  // Auto-scroll with a visible reason instead of reading as no date. min is the snowflake
  // epoch: Discord has no message older
  const dateField = (name, words) => {
    const label = document.createElement("label");
    label.style.cssText = "display:block;margin-top:6px";
    label.appendChild(document.createTextNode(words));
    const input = document.createElement("input");
    input.type = "date";
    input.name = name;
    input.min = "2015-01-01";
    input.max = "9999-12-31";
    input.style.cssText = "display:block;margin-top:2px;width:210px;" + fieldStyle;
    label.appendChild(input);
    panel.appendChild(label);
    return input;
  };
  // the climb's direction in a short note (12-15 feedback, TASK-114: a first-time user reads
  // "start at" as the oldest day and typed their oldest bound there). The truth it must
  // carry (review round 1): the climb starts wherever the view is; "start at" only
  // records a chunk's newest edge, and chunking begins with a jump
  const direction = document.createElement("div");
  direction.id = "leket-direction-note";
  direction.style.cssText = "margin-top:6px";
  direction.textContent = "Auto-scroll climbs from wherever the conversation view is toward older messages. For a chunked save, jump to a search result first: paste its message link into “jump to” — the view moves there and “start at” gets its day — or enter the day yourself; it records that chunk’s newest edge, and nothing is clipped. “stop at” is the oldest day the chunk keeps.";
  panel.appendChild(direction);
  const startAt = dateField("start-at", "start at (optional, a UTC day) — a chunk’s newest edge");
  // "stop at": in a busy server channel, scroll back only as far as this day
  const since = dateField("stop-at", "stop at (optional, a UTC day) — the oldest day kept");
  // why a field can't be read: words, not colour, and spoken as it appears
  const dateError = document.createElement("div");
  dateError.id = "leket-date-error";
  dateError.setAttribute("role", "alert");
  dateError.style.cssText = "margin-top:4px;color:#F3C969";
  panel.appendChild(dateError);
  const DAY = /^\d{4}-\d{2}-\d{2}$/;
  const unreadable = (input) => (input.validity ? !input.validity.valid : false)
    || (input.value.trim() !== "" && !DAY.test(input.value.trim()));
  // the reason naming every unreadable field, or "" when both read (an empty field is
  // fine: both are optional); each field is marked for assistive tech as it goes, and the
  // first bad one is returned too, for focus
  const dateCheck = () => {
    const bad = [];
    for (const [input, name] of [[startAt, "start at"], [since, "stop at"]]) {
      const isBad = unreadable(input);
      input.setAttribute("aria-invalid", isBad ? "true" : "false");
      if (isBad) { input.setAttribute("aria-describedby", direction.id + " " + dateError.id); bad.push([input, name]); }
      else input.setAttribute("aria-describedby", direction.id);
    }
    const problem = !bad.length ? ""
      : `The ${bad.map(([, n]) => `"${n}"`).join(" and ")} date${bad.length > 1 ? "s" : ""} can't be read: `
        + `type a whole day (2015 or later) or pick one from the calendar, or clear ${bad.length > 1 ? "them" : "it"}.`;
    if (dateError.textContent !== problem) dateError.textContent = problem;
    return { problem, first: bad.length ? bad[0][0] : null, stopAtBad: bad.some(([i]) => i === since) };
  };
  const dateProblem = () => dateCheck().problem;
  // fixed is cleared at once; a new problem shows when Auto-scroll or Save meets it
  for (const input of [startAt, since]) input.addEventListener("input", () => { if (dateError.textContent) dateProblem(); });
  // the fields start described by the note alone (review round 2: one writer, not a loop
  // beside dateCheck); it also marks both readable
  dateCheck();
  // TASK-115: paste a message link and press Jump — the view moves to that message and
  // the climb starts from it, the chunked save's "jump to a search result first" step in
  // one press. The link's message id fills "start at" with its UTC day (the chunk's
  // newest edge). The move routes the way Discord routes a click on one of its own links:
  // a same-origin anchor click, which its router handles in place, so the panel survives.
  // With messages already collected (the panel harvests the view when it opens — usually
  // the newest page), Jump first asks the way Close asks: one more press discards them
  // and jumps, because riding them into the new chunk would leave an unflagged gap and
  // silence the start-at gap warning (round 2). If the route hasn't landed after 20 s (a
  // synthetic click can be ignored), the same armed ask offers the reload instead — the
  // intent then carries the day to the next panel, which fills "start at" and says so,
  // with one press of Auto-scroll left to the user; with nothing collected it reloads or
  // jumps at once.
  const JUMP_LINK = /^https?:\/\/(?:ptb\.|canary\.)?discord(?:app)?\.com\/channels\/(@me|\d+)\/(\d+)\/(\d+)\/?(?:[?#].*)?$/;
  const jumpError = document.createElement("div");
  jumpError.id = "leket-jump-error";
  jumpError.setAttribute("role", "alert");
  jumpError.style.cssText = "margin-top:4px;color:#F3C969";
  const jumpLabel = document.createElement("label");
  jumpLabel.style.cssText = "display:block;margin-top:6px";
  jumpLabel.appendChild(document.createTextNode(
    "jump to (optional, a message link) — jumps the view there, fills “start at” with its day, and starts Auto-scroll"));
  const jumpBox = document.createElement("input");
  jumpBox.type = "text";
  jumpBox.name = "jump-to";
  jumpBox.style.cssText = "display:block;margin-top:2px;width:210px;" + fieldStyle;
  jumpLabel.appendChild(jumpBox);
  panel.appendChild(jumpLabel);
  panel.appendChild(jumpError); // the error sits below its field (round 1)
  // the field carries its error the way the date fields do (round 1): invalid flag while
  // the message is showing, and the message as its description
  const jumpSay = (bad) => {
    jumpBox.setAttribute("aria-invalid", bad ? "true" : "false");
    if (bad) jumpBox.setAttribute("aria-describedby", jumpError.id);
    else jumpBox.removeAttribute("aria-describedby");
  };
  const jumpIntent = () => {
    try { return JSON.parse(sessionStorage.getItem("leket-jump") || "null"); } catch { return null; }
  };
  const clearJump = () => { try { sessionStorage.removeItem("leket-jump"); } catch { /* nothing to clear */ } };
  // the reload path: a panel booting after the jump reloaded the tab consumes the intent —
  // the field is filled and said; the climb itself stays the user's press (a fresh panel
  // doesn't start a minutes-long run on its own). A stale or foreign intent is dropped.
  const pendingJump = jumpIntent();
  if (pendingJump && pendingJump.channel === CHANNEL && Date.now() - pendingJump.at < 600000) {
    startAt.value = pendingJump.day;
    dateCheck(); // the fill goes through the one writer, like the in-place path's
    announce(`Jumped to ${pendingJump.day}: “start at” is filled — press Auto-scroll to climb from there.`);
  }
  clearJump();
  // one settle loop at a time: a second Jump cancels the first's, and Close ends it —
  // both before a stray tick could click the button under the user (round 1)
  let jumpSettleTimer = null;
  const cancelJumpSettle = () => {
    if (jumpSettleTimer) {
      clearTimeout(jumpSettleTimer);
      jumpSettleTimer = null;
      syncButtons(); // Save was held while the settle ran (review #368)
    }
  };
  // the armed ask (round 2, one state for both): >0 while Jump owes a confirmation —
  // before the route (discard the pre-jump harvest, then jump in place) or after a route
  // that gave up (discard what the partial page collected, then reload there). The count
  // shows on the button until a press confirms or the field is edited; Auto-scroll and
  // Save disarm it too, because both change what a confirming press would throw away
  const armJump = (n, target, anchor, reload) => {
    jumpArmed = n; armedTarget = target; armedAnchor = anchor; armedReload = reload;
    jumpBtn.textContent = `Jump and discard ${n} ${n === 1 ? "message" : "messages"}?`;
    announce(reload
      ? "Discord didn't move to that message. Press Jump again to reload the page there — collected messages would be discarded; edit the field to stay."
      : `Jump starts a new chunk at that message — the ${n} collected so far would be discarded. Press Jump again to go; edit the field to stay.`);
    // the intent lives exactly as long as the offer (plus a settle in flight): it rides
    // the reload press, and dies with the offer — edited away or closed — so a later
    // panel in this tab (no reload) finds nothing to announce
  };
  let jumpArmed = 0, armedTarget = "", armedAnchor = "", armedReload = false;
  // everything an armed ask shows, reset. The confirm press uses this too — it jumps
  // with the answer, it doesn't disarm (the reload intent must survive it)
  const clearArmed = () => {
    jumpArmed = 0; armedTarget = ""; armedAnchor = ""; armedReload = false;
    jumpBtn.textContent = "Jump";
  };
  const disarmJump = () => {
    if (!jumpArmed) return;
    clearArmed();
    clearJump();
  };
  // the confirmed discard resets the whole chunk, not just the messages: the provenance
  // (reached_*, the page-text-only count), the blocked/ignored map and any held Save
  // result belong to the island too — a new chunk that inherited them would report
  // reaches it never made and rows it never had (review round 3)
  function resetChunk() {
    seen.clear();
    savedCount = 0;
    fromDom = 0;
    hidden.clear();
    reachedStart = false;
    reachedSince = null;
    statusHold = null;
    render();
    syncButtons();
  }
  // in place: the route changes, the message renders (the observer sees it), the climb
  // starts from it — the jump was the press. A climb already running stops first (the
  // same graceful stop the Stop button gives), and the next tick starts the fresh one.
  const startSettle = (target, anchor) => {
    let started = Date.now();
    let landedAt = 0; // the first tick whose pathname is the target: the route landed
    let anchorTicks = 0; // landed ticks that have waited for the anchor in vain
    const giveUp = () => {
      const n = unsaved();
      if (n === 0) { location.assign(`${location.origin}${target}`); return; } // nothing collected to lose
      armJump(n, target, anchor, true);
      syncButtons(); // the settle is over: Save may run again (review #368)
    };
    const settle = () => {
      // the id counts only while a callback is scheduled: null it at every tick's start,
      // so every end reads as ended — a spent id left set held Save disabled for good
      // after a give-up, which runs inside its own timeout (review #368 round 2)
      jumpSettleTimer = null;
      if (closed) return; // the panel is gone; nothing left to drive
      // a Save in flight finishes first (review r4): the reset below would empty the
      // seen the save is reading, and the autoBtn press would start a climb under it.
      // The wait doesn't spend the give-up budget — the save is the tab's own work.
      if (saving) { started = Date.now(); jumpSettleTimer = setTimeout(settle, 250); return; }
      if (location.pathname !== target) {
        // un-landed: still routing — or moved elsewhere during the grace (another
        // click, back navigation), then wait for the route again, the un-landed way
        // (review #368). The give-up budget covers the whole wait, as before.
        landedAt = 0;
        anchorTicks = 0;
        if (Date.now() - started > 20000) return giveUp();
        jumpSettleTimer = setTimeout(settle, 250);
        return;
      }
      if (!landedAt) landedAt = Date.now();
      // landed: the anchor may still be rendering, or it may never be collected at all
      // (its author blocked or ignored, the row folded behind a bar — review r4;
      // reloading over such an anchor would loop). A grace of 80 ticks × 250 ms = 20 s,
      // the give-up's old budget for route + anchor (review #368: 5 s left a slow fetch
      // no room), then the climb starts without it — announced, so a wrong chunk isn't
      // silent.
      if (!seen.has(anchor) && anchorTicks < 80) {
        anchorTicks += 1;
        jumpSettleTimer = setTimeout(settle, 250);
        return;
      }
      if (timer || pausedHidden) {
        // the next tick is set first: the stop redraws the panel, and Save must still read
        // as held (review #368)
        jumpSettleTimer = setTimeout(settle, 250);
        autoBtn.click();
        return;
      }
      const withoutAnchor = !seen.has(anchor);
      // the anchor page is the mounted one: anything harvested while the route's fetch
      // was in flight belonged to the old view, so the chunk resets again here, and this
      // harvest collects the new page (round 3 — the confirm's discard alone loses the
      // race to the observer)
      resetChunk();
      const problem = dateProblem();
      if (problem) { // the fill fixed "start at", but "stop at" can still block the climb: say so
        clearJump();
        announce(`Jump moved the view, but the climb didn't start: ${problem}`);
        syncButtons(); // the tick nulled the settle's id: Save is usable again
        return;
      }
      clearJump();
      harvest(); // the anchor page is mounted but maybe not yet observed: collect it now
      autoBtn.click(); // idle: the climb starts from the anchor
      // after the press, which clears the live region: said before it, this was never heard
      if (withoutAnchor) {
        announce("Jumped, but the linked message didn't load in time — the climb started from the top of the view; check the chunk's range against the link once the save is in.");
      }
    };
    // Discord routes a same-origin link click in place; this is that click
    const a = document.createElement("a");
    a.href = target;
    document.body.appendChild(a);
    a.click();
    a.remove();
    settle();
    syncButtons(); // Save waits while the settle runs (review #368: its result line would be wiped)
  };
  const jumpBtn = btn("Jump", () => {
    cancelJumpSettle();
    if (jumpArmed) { // the armed ask: this press discards and jumps
      const t = armedTarget, anchor = armedAnchor, reload = armedReload;
      clearArmed();
      if (reload) { // the route already failed once: reload onto the jump
        // the intent is rewritten here so its 10-minute window runs from this press —
        // an offer that stood a while must still read as fresh in the reloaded panel
        try { sessionStorage.setItem("leket-jump", JSON.stringify({ channel: CHANNEL, day: startAt.value, at: Date.now() })); }
        catch { /* the reload then just finds nothing */ }
        location.assign(`${location.origin}${t}`); // origin, not a hardcoded host: ptb./canary tabs reload onto themselves
        return;
      }
      // the climb stops before the discard: while the route's fetch is in flight its
      // harvests would refill the old rows (round 3). The chunk resets whole (above).
      if (timer || pausedHidden) autoBtn.click();
      resetChunk();
      startSettle(t, anchor);
      return;
    }
    const m = jumpBox.value.trim().match(JUMP_LINK);
    if (!m) { clearJump(); jumpError.textContent = "Paste a message link: right-click a message, then Copy Link (discord.com/channels/…)."; jumpSay(true); jumpBox.focus(); return; }
    if (m[1] !== GUILD || m[2] !== CHANNEL) { clearJump(); jumpError.textContent = "The link points at another conversation — open it in this tab, then paste it here."; jumpSay(true); jumpBox.focus(); return; }
    jumpError.textContent = "";
    jumpSay(false);
    const day = isoFromSnowflake(m[3]).slice(0, 10);
    startAt.value = day;
    dateCheck(); // the fill goes through the one writer, clearing a stale "start at" error
    // only the reload fallback reads it back; the in-place path clears it once the climb starts
    try { sessionStorage.setItem("leket-jump", JSON.stringify({ channel: CHANNEL, day, at: Date.now() })); }
    catch { /* the reload path then just won't fill the field */ }
    const target = `/channels/${GUILD}/${CHANNEL}/${m[3]}`;
    const pre = unsaved();
    if (pre > 0) { armJump(pre, target, m[3], false); return; } // nothing routes before the ask
    // the climb stops before the discard, the armed press's way (review r4): its
    // harvests must not refill the chunk the jump is throwing away
    if (timer || pausedHidden) autoBtn.click();
    resetChunk(); // a saved chunk's provenance doesn't ride into the new chunk either
    startSettle(target, m[3]);
  });
  jumpBox.addEventListener("input", () => {
    if (jumpError.textContent) { jumpError.textContent = ""; jumpSay(false); }
    disarmJump(); // a new link disarms the ask, and its reload intent with it
  });
  // whether the export tab downloads the attachments into the zip too
  const withFiles = document.createElement("label");
  withFiles.style.cssText = "display:block;margin-top:6px";
  const withFilesBox = document.createElement("input");
  withFilesBox.type = "checkbox";
  withFilesBox.checked = true;
  withFiles.appendChild(withFilesBox);
  withFiles.appendChild(document.createTextNode(" save attachments too"));
  panel.appendChild(withFiles);
  let reachedSince = null;
  // a field's day, or null when it is empty or unreadable (unreadable already holds a
  // non-empty value to DAY)
  const dayOf = (input) => (input.value.trim() && !unreadable(input) ? input.value.trim() : null);
  const sinceDay = () => dayOf(since);
  const startAtDay = () => dayOf(startAt);
  const oldestDay = () => {
    const ids = [...seen.keys()].sort((x, y) => (BigInt(x) < BigInt(y) ? -1 : 1));
    return ids.length ? seen.get(ids[0]).datetime.slice(0, 10) : null;
  };

  let timer = null;
  let pausedHidden = false;
  let idle = 0;
  // steps in a row that ended with "stop at" unreadable: one is forgiven (and any number
  // while the field holds focus, except at the start once idle >= 3 so it never climbs
  // into STALLED), since a date being retyped passes through unreadable states (a cleared
  // segment, a year's first digit)
  let stopAtBadSteps = 0;
  // In a hidden tab Chromium suspends requestAnimationFrame (so nudge's wheel never fires,
  // every step times out idle and Auto-scroll stalls, then queued rAFs burst on return).
  // Pause while hidden so hidden time never counts against wait/idle, cancel any queued
  // nudge rAF, and resume automatically when the tab becomes visible again (TASK-73).
  const isHidden = () => Boolean(document.hidden || document.visibilityState === "hidden");
  let nudgeRaf = 0;
  let nudgePending = false;
  let nudgePrev = null;
  const cancelNudge = () => {
    if (nudgeRaf) {
      if (typeof cancelAnimationFrame === "function") cancelAnimationFrame(nudgeRaf);
      nudgeRaf = 0;
    }
    nudgePending = false;
  };
  // One step: nudge Discord into loading older messages, wait until they land (or ~5 s),
  // then decide. The scroller is looked up again every step: Discord re-renders the chat
  // list as it loads, and a scroller kept from the first step can be a detached element
  // that no longer moves anything (the stall a manual scroll cured). The nudge is what a
  // person does: scroll to the top, then turn the wheel upward there.
  const nudge = (s) => {
    cancelNudge();
    // setting scrollTop = 0 on a scroller already at 0 fires no scroll event: down a little first
    s.scrollTop = Math.min(300, s.scrollHeight - s.clientHeight);
    nudgePending = true;
    nudgeRaf = requestAnimationFrame(() => {
      nudgeRaf = 0;
      nudgePending = false;
      if (!timer || isHidden()) return;
      s.scrollTop = 0;
      s.dispatchEvent(new WheelEvent("wheel", { deltaY: -800, deltaMode: 0, bubbles: true, cancelable: true }));
    });
  };
  const finishAuto = (suffix) => {
    stopAuto();
    statusHold = { kind: "suffix", text: suffix };
    render();
    // what is spoken splits on Save's 1 s blocked-bar wait: while it runs, render() showed
    // "Opening blocked/ignored messages…" without the outcome, so the outcome is assembled
    // from the live counts plus the suffix; otherwise the line render() just wrote is
    // already the counts line carrying it, and that exact text is spoken
    const spoken = savingWait ? countsText() + suffix : status.textContent;
    announce(spoken);
  };
  const step = () => {
    if (!timer) return;
    if (isHidden()) return pauseHidden();
    // once a long rest has ended, clear its text if it still owns the live region so a
    // later distinct long rest is not silently deduplicated
    if (Date.now() >= restUntil && (statusLive.textContent === REST_SPOKEN || statusLive.textContent === RESUMED_REST_SPOKEN)) {
      statusLive.textContent = "";
    }
    const s = scroller();
    const before = seen.size;
    // the step counts, and its pause is chosen, when the step starts (with its nudge, if
    // there is a scroller to nudge), not when its wait ends: a Stop in the wait, or a
    // climb that ends there, then Auto-scroll again, must neither push the long rest
    // back nor skip it. If the tab hides before the nudge's rAF fires, pauseHidden rolls
    // back these three fields since no wheel was sent to Discord; once the wheel has fired,
    // the step stays counted (preserving pacing) and the unfinished wait is abandoned
    // without incrementing idle — any rows Discord already loaded are still harvested by
    // the observer or the resumed step, and resumeHidden waits out any remaining pause.
    const prevSteps = steps, prevNextStepAt = nextStepAt, prevRestOwed = restOwed;
    const ms = pause(++steps);
    restOwed = ms >= LONG_REST[0];
    nudgePrev = { steps: prevSteps, nextStepAt: prevNextStepAt, restOwed: prevRestOwed };
    if (s) nudge(s);
    const started = Date.now();
    const wait = () => {
      if (!timer) return;
      if (isHidden()) return pauseHidden();
      expandSafely();
      harvest();
      if (seen.size === before && Date.now() - started < 5000) return (timer = setTimeout(wait, 250));
      nudgePrev = null;
      idle = seen.size === before ? idle + 1 : 0;
      const now = scroller(), day = sinceDay(), oldest = oldestDay();
      // "stop at" made unreadable mid-climb would otherwise climb on to the very start;
      // a bad "start at" only matters at Save, so it doesn't stop a climb under way.
      // Unreadable at one step's end (or while the field has focus) may be a date
      // mid-retype: the climb stops once it is still unreadable a step later after focus
      // leaves — or at the start once idle >= 3 even while focused, so it never runs on
      // into STALLED — (its reason shows under the fields at once), and never declares
      // "reached the start" while stop-at is unreadable.
      const check = dateCheck();
      const editingStopAt = check.stopAtBad && document.activeElement === since;
      stopAtBadSteps = check.stopAtBad ? (editingStopAt ? 1 : stopAtBadSteps + 1) : 0;
      if (stopAtBadSteps >= 2 || (check.stopAtBad && now && atStart(now) && idle >= 3)) {
        finishAuto(` — stopped: ${check.problem}`);
      } else if (!check.stopAtBad && now && atStart(now) && idle >= 2) {
        reachedStart = true;
        finishAuto(` — reached the start of the ${IS_DM ? "DM" : "channel"}`);
      } else if (day && oldest && oldest < day) {
        reachedSince = day;
        finishAuto(` — reached ${day}`);
      } else if (idle >= 8) {
        // eight empty tries: ~5 s of waiting each, plus the pacing pause after each one
        finishAuto(" — STALLED, not at the start: scroll up by hand, then Auto-scroll again");
      } else {
        // render() keeps the note on through any redraw until the rest is over
        nextStepAt = Date.now() + ms;
        if (ms >= LONG_REST[0]) {
          restUntil = nextStepAt;
          render();
          announce(REST_SPOKEN);
        }
        timer = setTimeout(step, ms);
      }
    };
    // the pacing gap runs from the nudge on: a Stop in the wait, then Auto-scroll again,
    // waits out what is left of this step's pause, a long rest included (once the wait
    // ends, the pause runs from there instead)
    nextStepAt = Date.now() + ms;
    timer = setTimeout(wait, 250);
  };
  // Pacing: each history page Discord loads is a request on the account, so the climb goes
  // at a reader's pace rather than as fast as Discord answers: 2-4 s between steps, and a
  // 30-60 s rest every 20 steps (Discord loads ~50 messages a page, so about every
  // thousand). Jittered, so the requests don't tick like a clock.
  const SHORT_REST = [2000, 4000], LONG_REST = [30000, 60000], REST_EVERY = 20;
  const between = ([lo, hi]) => lo + Math.random() * (hi - lo);
  const pause = (n) => between(n % REST_EVERY === 0 ? LONG_REST : SHORT_REST);
  // Stop and Auto-scroll again skip no pacing: steps keeps counting toward the next long
  // rest, and a restart first waits out whatever pacing the Stop cut short (nextStepAt:
  // the gap since the last nudge, then the pause that follows it; restOwed: the last
  // step's pause is a long rest, so a restart before it shows the rest note)
  let steps = 0, restUntil = 0, nextStepAt = 0, restCut = false, restOwed = false;
  function pauseHidden() {
    if (!timer || pausedHidden) return;
    if (nudgePending && nudgePrev) {
      steps = nudgePrev.steps;
      nextStepAt = nudgePrev.nextStepAt;
      restOwed = nudgePrev.restOwed;
    }
    nudgePrev = null;
    cancelNudge();
    clearTimeout(timer);
    timer = null;
    pausedHidden = true;
    render();
    announce("Auto-scroll paused while this tab is in the background: switch back to continue.");
  }
  function resumeHidden() {
    if (!pausedHidden || closed || isHidden()) return;
    pausedHidden = false;
    const left = Math.max(0, nextStepAt - Date.now());
    const resting = (restCut || restOwed) && left > 0;
    if (resting) restUntil = nextStepAt;
    else if (Date.now() >= restUntil) restUntil = 0;
    restCut = false;
    render();
    announce(resting ? RESUMED_REST_SPOKEN : "Auto-scroll resumed.");
    timer = setTimeout(step, left);
  }
  const onVisibilityChange = () => {
    if (closed) return;
    if (isHidden()) pauseHidden();
    else resumeHidden();
  };
  if (typeof document.addEventListener === "function") {
    document.addEventListener("visibilitychange", onVisibilityChange);
  }
  const autoBtn = btn("Auto-scroll", () => {
    disarmJump(); // climbing on changes what a confirming Jump press would discard
    if (timer || pausedHidden) {
      stopAuto();
      announce(`Auto-scroll stopped, ${seen.size} message${seen.size === 1 ? "" : "s"}.`);
      return;
    }
    const wrong = startAuto();
    if (wrong === "closed") alert("Open the conversation first, then press Auto-scroll again.");
    else if (wrong) wrong.focus();
  });
  // a climb the names phase held goes on without a press: whatever keeps it from starting is
  // said, with no alert and no focus moved under someone reading something else
  function resumeAuto() {
    const wrong = startAuto();
    if (wrong) announce(`Auto-scroll didn't go on: ${wrong === "closed" ? "the conversation is no longer open" : "a date on the panel can't be read"}.`);
  }
  // starts the climb and returns null, or what stands in its way: "closed" (no conversation
  // on the page), or the first date field that can't be read
  function startAuto() {
    if (!scroller()) return "closed";
    // the reason shows under the fields, and focus goes to the first bad one; nothing
    // scrolls until both read (a bad "start at" is caught now, not after a long climb)
    const check = dateCheck();
    if (check.first) return check.first;
    const hadHold = statusHold !== null;
    const heldKind = statusHold ? statusHold.kind : null;
    statusHold = null;
    idle = 0;
    stopAtBadSteps = 0;
    autoBtn.textContent = "Stop";
    if (isHidden()) {
      pausedHidden = true;
      render();
      announce("Auto-scroll paused while this tab is in the background: switch back to continue.");
      return null;
    }
    const left = Math.max(0, nextStepAt - Date.now());
    const resting = (restCut || restOwed) && left > 0;
    if (resting) {
      restUntil = nextStepAt;
      render();
      if (!savingWait) announce(REST_SPOKEN);
    } else if (hadHold) {
      render();
    }
    // a released save-kind hold keeps its text in the live region until the run's first
    // progress announce overwrites it: AT may still be reading the result the line just
    // gave way to. The visible line still clears — the run owns it now.
    if (!resting && !savingWait && heldKind !== "save") announce("");
    restCut = false;
    timer = setTimeout(step, left);
    return null;
  }
  // a stop during a rest or hidden pause drops the note at once; callers set statusHold + render after
  function stopAuto() {
    nudgePrev = null;
    cancelNudge();
    clearTimeout(timer);
    timer = null;
    const wasPaused = pausedHidden;
    pausedHidden = false;
    restCut = Date.now() < restUntil;
    restUntil = 0;
    if (restCut || wasPaused) render();
    autoBtn.textContent = "Auto-scroll";
  }

  // true once the bridge says the export tab is opening; false after 5 s without a word, or
  // at once when Close is confirmed while it waits (cancelHandOver); "too-soon" when the
  // bridge refuses the post because it took one less than 10 s ago (it takes one per 10 s:
  // each opens a tab, and any script on the page can post)
  let cancelHandOver = null;
  const handOver = (json) => new Promise((resolve) => {
    if (document.documentElement.dataset.leketBridge !== "1") return resolve(false);
    const id = `${Date.now()}-${Math.random()}`;
    const done = (ok) => {
      clearTimeout(timeout);
      cancelHandOver = null;
      window.removeEventListener("message", onAck);
      resolve(ok);
    };
    const onAck = (e) => {
      const d = e.data;
      if (e.source === window && d && d.type === "leket:ack" && d.id === id) done(d.ok ? true : d.reason === "too-soon" ? "too-soon" : false);
    };
    const timeout = setTimeout(() => done(false), 5000);
    cancelHandOver = () => done(false);
    window.addEventListener("message", onAck);
    window.postMessage({ type: "leket:export", id, file: OUT, json, attachments: withFilesBox.checked }, location.origin);
  });

  let saving = false;
  // messages in the last Save (handed to the export tab, or downloaded): the rest of what is
  // collected is unsaved, and Close asks before discarding it. The page is harvested
  // whether or not Auto-scroll runs, so anything scrolled into view counts.
  // A count, not a set of ids, is enough because seen only grows: a harvested message is
  // never dropped, so every message in the last Save is still in seen
  let savedCount = 0;
  const unsaved = () => Math.max(0, seen.size - savedCount);
  // set by a confirmed Close: a Save still under way then neither hands over nor downloads
  let closed = false;

  // Who reacted. The page holds each reaction's count; the names come from the lookup
  // Discord's own page makes when a reaction's list is opened (MessageReactionsStore), one
  // request per emoji and kind on a message, so this phase of a Save is paced like the
  // climb and capped. Discord's client queues and repeats a refused request itself, so a
  // refusal shows here only as no answer: the first one ends the asking for this Save.
  const NAMES_PER_SAVE = 300, NAMES_PER_LOOKUP = 100, ANSWER_WAIT = 20000;
  const REACTION_KINDS = [["normal", 0], ["burst", 1]];
  const NAMES_DEBUG = searchDebug();
  let nameStores = null;
  // answers by lookup key, and the keys asked: the store asks Discord once per key, so one
  // asked and not answered is never asked again (a late answer is still taken)
  const answers = new Map(), asked = new Set();
  let onAnswer = null;
  // Close calls it: a listener left on Discord's page would keep every collected message in
  // the tab's memory
  let stopListening = () => {};
  const keyOf = (messageId, emoji, kind) => `${messageId}:${emoji.name}:${emoji.id || ""}:${kind}`;
  const personOf = (u) => ({ id: String(u.id), username: u.username || null, name: u.globalName || u.global_name || u.username || null,
    nick: (IS_DM ? null : (call(STORES.members, "getMember", GUILD, String(u.id)) || {}).nick) || null });
  const findNameStores = () => {
    if (nameStores) return;
    nameStores = searchStores(new Map([["MessageReactionsStore", "reactions"], ["ChannelStore", "channels"], ["UserStore", "users"]]), NAMES_DEBUG, 3000); // the page stands still meanwhile, and these stores run as it starts
    // the event that carries an answer; the store's own list can't tell an answer from a
    // reaction someone added meanwhile
    try {
      const bus = nameStores.reactions._dispatcher;
      const type = "MESSAGE_REACTION_ADD_USERS";
      const heard = (e) => {
        try {
          if (String(e.channelId) !== CHANNEL) return;
          const people = listOf(e.users).map(personOf);
          answers.set(keyOf(e.messageId, e.emoji, e.reactionType ?? 0), { people, whole: people.length < NAMES_PER_LOOKUP });
          if (onAnswer) onAnswer();
        } catch { /* an answer in another shape is no answer */ }
      };
      bus.subscribe(type, heard);
      stopListening = () => { try { bus.unsubscribe(type, heard); } catch { /* Discord's own page is unharmed */ } };
      nameStores.listening = true;
    } catch { nameStores.listening = false; }
  };
  const saverUser = () => call(nameStores.users, "getCurrentUser");
  const otherPerson = (channel) => call(nameStores.users, "getUser", listOf(channel.recipients)[0])
    || listOf(channel.rawRecipients)[0];
  // names from what the page already holds, no request: a reaction that is the saver's
  // alone, and either person's in a one-to-one DM
  const knownNames = (r) => {
    const mine = saverUser();
    if (r.me && !mine) return null;
    const by = r.me ? [mine] : [];
    if (r.count > by.length) {
      const channel = IS_DM ? call(nameStores.channels, "getChannel", CHANNEL) : null;
      if (!channel || channel.type !== 1) return null;
      // one person can leave a plain and a super reaction of the same emoji, so the count
      // alone doesn't say the other person is in it. Null where the page doesn't settle it:
      // one of each, both marked as the saver's, or more of a kind than two people can leave
      const ask = askOf.get(r);
      if (ask.normal > 2 || ask.burst > 2) return null;
      const others = REACTION_KINDS.some(([k]) => ask[k] === 2 || (ask[k] === 1 && !ask.mine[k]));
      if (!others) return null;
      const other = otherPerson(channel);
      if (!other) return null;
      by.push(other);
    }
    return by.map(personOf);
  };
  // the lookups a reaction takes; its names are set once all of them are answered
  const lookupsOf = (m, r) => REACTION_KINDS.filter(([k]) => askOf.get(r)[k] > 0)
    .map(([k, kind]) => ({ messageId: m.id, emoji: askOf.get(r).emoji, kind, count: askOf.get(r)[k], key: keyOf(m.id, askOf.get(r).emoji, kind) }));
  // every lookup answered whole, and nobody in any of them: taken back since the message was read
  const takenBack = (m, r) => {
    const got = lookupsOf(m, r).map((l) => answers.get(l.key));
    return got.length > 0 && got.every((a) => a && a.whole && !a.people.length);
  };
  const settleNames = (m, r) => {
    const got = lookupsOf(m, r).map((l) => [l, answers.get(l.key)]);
    if (!got.length || !got.every(([, a]) => a) || takenBack(m, r)) return;
    r.by = [...new Map(got.flatMap(([, a]) => a.people).map((p) => [p.id, p])).values()];
    // the message was read earlier, maybe hours ago, and people come and go: a whole answer
    // gives the count as well, and a list longer than the count raises it, so the two agree
    const count = got.map(([l, a]) => (a.whole ? a.people.length : Math.max(l.count, a.people.length)));
    r.count = count.reduce((n, c) => n + c, 0);
    // how many the lists lack, taken list by list: someone in both kinds is counted twice and
    // named once, so the count less the names would say more than are missing
    const more = got.reduce((n, [, a], i) => n + count[i] - a.people.length, 0);
    if (more) r.by_more = more;
    const mine = saverUser();
    if (mine) {
      const named = r.by.some((p) => p.id === String(mine.id));
      r.me = named || (more > 0 && r.me);
    }
  };
  const unnamed = () => [...seen.values()].sort((x, y) => (BigInt(x.id) < BigInt(y.id) ? -1 : 1))
    .flatMap((m) => (m.reactions || []).filter((r) => !r.by).map((r) => [m, r]));

  // the names phase while it runs: how far it is, and what ends its waits early
  let naming = null;
  const nap = (ms) => new Promise((resolve) => {
    const t = setTimeout(done, ms);
    function done() { clearTimeout(t); if (naming) naming.wake = null; resolve(); }
    naming.wake = done;
  });
  // n lookups and their rests, after a first wait of ms
  const minutes = (n, ms) => Math.max(1, Math.round((n * 3 + Math.floor(n / REST_EVERY) * 45 + ms / 1000) / 60));
  // returns why names are missing (a NAMES_WHY key), or null
  async function nameReactors() {
    findNameStores();
    for (const [m, r] of unnamed()) {
      settleNames(m, r); // an answer that came after an earlier Save stopped waiting
      const by = r.by ? null : knownNames(r);
      if (by) r.by = by;
    }
    if (!unnamed().length) return null;
    // a DM not known to be a group one is never asked about: one between two people was
    // promised no requests
    const channel = IS_DM ? call(nameStores.channels, "getChannel", CHANNEL) : null;
    if (channel && channel.type === 1) return saverUser() && otherPerson(channel) ? "unclear" : "not-found";
    if (!nameStores.listening || (IS_DM && !channel)) return "not-found";
    const all = unnamed().flatMap(([m, r]) => lookupsOf(m, r)).filter((l) => l.emoji.name);
    const todo = all.filter((l) => !asked.has(l.key));
    if (!todo.length) return all.some((l) => !answers.has(l.key)) ? "no-answer" : all.length ? "taken-back" : "no-emoji";
    const total = Math.min(todo.length, NAMES_PER_SAVE);
    // one paced stream of requests at a time: a climb under way waits for this one
    const climbing = !!timer || pausedHidden;
    stopAuto();
    // the scrolling's own pause is waited out first, and said when it is a long rest
    const first = Math.max(0, nextStepAt - Date.now());
    const resting = (restCut || restOwed) && first > 0;
    naming = { done: 0, total, first, resting, skipped: false, wake: null };
    let why = null;
    skipBtn.style.display = "";
    render();
    announce(`Asking Discord who reacted: ${total} ${total === 1 ? "lookup" : "lookups"}, about ${minutes(total, first)} min`
      + `${resting ? ", after a rest of up to a minute" : ""}. Press Skip names to save without the rest.`);
    try {
      await nap(first);
      naming.first = 0;
      if (naming.resting) {
        naming.resting = false;
        if (!closed) render();
      }
      for (const l of todo.slice(0, total)) {
        if (closed || naming.skipped) break;
        asked.add(l.key);
        namesAsked++;
        const until = Date.now() + ANSWER_WAIT;
        onAnswer = () => { if (answers.has(l.key) && naming && naming.wake) naming.wake(); };
        const list = call(nameStores.reactions, "getReactions", CHANNEL, l.messageId, l.emoji, NAMES_PER_LOOKUP, l.kind);
        // a list already as long as the count was loaded before (its reaction was opened in
        // Discord), and no event follows; no list at all: the client declined to ask
        const takeList = () => answers.set(l.key, { people: [...list.values()].map(personOf), whole: false });
        if (list && !answers.has(l.key) && list.size >= Math.min(l.count, NAMES_PER_LOOKUP)) takeList();
        if (list && !answers.has(l.key)) await nap(until - Date.now());
        onAnswer = null;
        const rest = pause(++naming.done);
        nextStepAt = Date.now() + rest;
        // a climb going on after this one waits the rest out, and says so
        restOwed = rest >= LONG_REST[0];
        restCut = false;
        if (closed || naming.skipped) break;
        // a shorter list with people in it: loaded before and changed since, so nothing was
        // asked, or begun by a reaction that came in live. Only the wait tells it from one
        // whose answer is on its way; what it holds is used, and the asking goes on
        if (list && list.size && !answers.has(l.key)) takeList();
        if (!answers.has(l.key)) { why = "no-answer"; break; }
        if (naming.done === total) break;
        naming.resting = rest >= LONG_REST[0];
        render();
        await nap(rest);
        naming.resting = false;
      }
      if (naming.skipped) why = "skipped";
    } finally {
      onAnswer = null;
      naming = null;
      const focused = document.activeElement === skipBtn;
      skipBtn.style.display = "none";
      if (!closed) {
        render();
        if (focused) autoBtn.focus();
      }
    }
    for (const [m, r] of unnamed()) settleNames(m, r);
    if (climbing && !closed) resumeAuto();
    return why || (todo.length > total ? "limit" : all.some((l) => !answers.has(l.key)) ? "no-answer"
      : unnamed().some(([m, r]) => lookupsOf(m, r).some((l) => l.emoji.name && !asked.has(l.key))) ? "new"
      : unnamed().some(([m, r]) => takenBack(m, r)) ? "taken-back"
      : unnamed().length ? "no-emoji" : null);
  }
  let namesAsked = 0;
  // why_missing holds one reason: the first that applies, though a save can have several
  const NAMES_WHY = {
    "no-answer": "Discord didn't answer, so Leket stopped asking",
    limit: `a save asks for at most ${NAMES_PER_SAVE}: save again to name more`,
    skipped: "you skipped the rest",
    "no-emoji": "Discord gave no name for the emoji, so it can't be looked up",
    "taken-back": "they were taken back before Discord was asked, so the count is the one read earlier",
    new: "they came in while names were being asked for: save again to name them",
    unclear: "Discord's page doesn't say which of you they are from",
    "not-found": "Leket couldn't find Discord's list of who reacted",
  };
  async function saveNow() {
    // bars clicked now, or not yet seen open (one clicked moments ago is not clicked
    // again), get a second to render their rows, then are read again unclicked
    if (expandSafely({ final: true }) || [...hidden.values()].some((g) => !g.opened)) {
      savingWait = true;
      render();
      announce("Opening blocked/ignored messages…");
      try {
        await new Promise((r) => setTimeout(r, 1000));
      } finally {
        savingWait = false;
      }
      if (closed) return;
    } else {
      announce("");
    }
    if (statusHold && statusHold.kind === "save") statusHold = null;
    expandSafely({ final: true, click: false });
    harvest();
    // no wait at all where there is nothing to name
    const namesMissing = unnamed().length ? await nameReactors() : null;
    if (closed) return;
    const hiddenGroups = [...hidden.values()].map(({ kind, count, after_message_id, opened }) => ({ kind, count, after_message_id, opened }));
    const notOpened = hiddenGroups.filter((g) => !g.opened).length;
    const toldShut = new Set([...hidden.values()].filter((g) => !g.opened));
    const s = scroller();
    reachedStart = reachedStart || (!!s && atStart(s));
    // members and roles not loaded while a message was on screen may be by now
    for (const p of people.values()) {
      resolveMember(p);
      // the header's nick falls back to the global name or username where there is no
      // server nickname, so a nick equal to either isn't taken for one
      const pa = pageAuthor.get(p);
      if (p.nick_source !== "store" && pa && !p.webhook && !IS_DM) {
        p.nick = pa.nick && pa.nick !== p.global_name && pa.nick !== p.username ? pa.nick : null;
        p.nick_source = "page";
      }
    }
    const messages = [...seen.values()].sort((x, y) => (BigInt(x.id) < BigInt(y.id) ? -1 : 1));
    const allReactions = messages.flatMap((m) => m.reactions || []);
    const noNames = allReactions.filter((r) => !r.by).length;
    const unread = (k) => messages.flatMap((m) => [m, ...(m.forwarded || [])]).reduce((n, x) => n + (x[k] || 0), 0);
    const noFile = unread("attachments_unread"), noEmbed = unread("embeds_unread");
    const unreadWords = [noFile ? `${noFile} attachment${noFile === 1 ? "" : "s"}` : "",
      noEmbed ? `${noEmbed} embed${noEmbed === 1 ? "" : "s"} or embed field${noEmbed === 1 ? "" : "s"}` : ""].filter(Boolean).join(", ");
    const startDay = startAtDay();
    dateProblem();
    const startDayProblem = unreadable(startAt);
    const afterStart = startDay ? messages.filter((m) => String(m.datetime || "").slice(0, 10) >= startDay).length : 0;
    const newest = messages.length ? messages[messages.length - 1].datetime : null;
    const newestDay = newest ? newest.slice(0, 10) : null;
    const startGap = !!(startDay && newestDay && Date.parse(startDay) - Date.parse(newestDay) > 86400000);
    for (const m of messages) {
      const p = m.author_id && people.get(m.author_id);
      if (p) m.nick = p.nick;
    }
    const participants = [...people.values()].sort((x, y) => y.messages - x.messages);
    const memberData = IS_DM ? null
      : [["members", "GuildMemberStore"], ["roles", "GuildRoleStore"], ["guilds", "GuildStore"]]
        .filter(([k]) => STORES[k])
        .map(([k, n]) => (STORE_DEBUG.matched_by[k] === "methods" ? `${n} (by its methods)` : n))
        .join(" + ") || "none found";
    const json = JSON.stringify(
      {
        source: "discord",
        channel: NAME,
        channel_id: CHANNEL,
        // null for a DM; a server channel's or thread's server id otherwise
        guild_id: IS_DM ? null : GUILD,
        guild_name: GUILD_NAME,
        extracted_at: new Date().toISOString(),
        // Leket's version, from the bridge's mark: the page's world has no chrome.runtime
        // to ask itself, and an older bridge (or the console path) leaves no mark, so null
        leket_version: document.documentElement.dataset.leketVersion || null,
        // false: Discord's start-of-conversation header was never seen, so older messages
        // may be missing, unless reached_since says the run meant to stop at that day
        reached_start: reachedStart,
        reached_since: reachedSince,
        // the newest edge of what was collected: a chunk resumed mid-conversation names it,
        // so gaps between chunks can be checked. start_at is the upper bound that was asked
        // (null when none was); messages_after_start counts the collected messages on or
        // after that day, which overlap the chunk before (they are kept anyway)
        reached_until: newest,
        start_at: startDay,
        messages_after_start: afterStart,
        method:
          `Saved by the Leket collector on the open ${IS_DM ? "DM" : "server channel"}. ` +
          "Text, author, attachments, embeds (their text fields), reactions, stickers, polls, reply, forward and edit state come from the React message object; " +
          "reactions carry a count and whether the saver is in it, as of when the message was read, or of the save where Discord was asked who reacted; the names are then in \"by\" (at most 100 for each kind of reaction, by_more saying how many the list lacked; no \"by\" where it was not asked or did not answer: see reactor_names); a sticker is its name and id here, its picture is a file beside this one when the save had its attachments. " +
          "attachments_unread and embeds_unread, on a message or a forwarded copy, count entries left out because they could not be read (a whole list that could not be read counts once). " +
          "datetime comes from the snowflake id. Rows marked from_dom used rendered text only. " +
          (IS_DM ? "A DM has no server nicknames or roles. "
            : `Server nicknames and roles come from Discord's own stores (found: ${memberData}), ` +
              "as Discord held them at the save (or when last found, for a member it no longer held), not when each message was sent; where no store held them, nick comes from the message header's props (nick_source \"page\", no roles). shown_as is the name rendered over the author's messages, color_role the role whose colour it wears. ") +
          "Bars folding a blocked or ignored user's messages were clicked open before harvesting; hidden_groups lists each, opened false where it was never seen reading Hide (its messages may be missing).",
        // the blocked/ignored-message bars found: kind, the count the bar gave, the message
        // above it, and whether it was seen open; unrecognized_buttons counts Show/Hide
        // buttons outside messages not tied to a bar (one worded or laid out otherwise)
        hidden_groups: { opened: hiddenGroups.length - notOpened, not_opened: notOpened, groups: hiddenGroups,
          unrecognized_buttons: unrecognized, error: expandError },
        // which of Discord's stores the nicknames and roles came from; null for a DM
        member_data: memberData,
        // what the store search saw (counts and store names only); null for a DM
        member_data_debug: IS_DM ? null : STORE_DEBUG,
        // who reacted: the requests this panel made for names, the reactions named and not, why
        // names are missing (null when none are), and what the store search saw (null: not run)
        reactor_names: { lookups: namesAsked, named: allReactions.length - noNames, not_named: noNames,
          why_missing: noNames ? namesMissing || "no-answer" : null, debug: nameStores ? NAMES_DEBUG : null },
        // forwards (reference type 1) whose forwarded content wasn't found on the message
        forwards_without_snapshot: messages.filter(waitingForSnapshots).length,
        // entries left out because they weren't in a form this could read, over all messages
        attachments_unread: noFile,
        embeds_unread: noEmbed,
        participants,
        messages,
      },
      null,
      1,
    );
    // The extension's bridge (src/modules/discord/bridge.js, in the content-script world) marks the page and
    // answers a handoff once the export tab is on its way. Pasted into DevTools without it, or
    // with no answer (the extension reloaded since the button was clicked), Save downloads
    // the JSON alone, so no collected messages are lost.
    const handedOver = await handOver(json);
    // closed while the export tab was being asked: a tab that answered is already opening,
    // but with no answer nothing is downloaded either, as the discard asked
    if (closed) return;
    if (handedOver === "too-soon") {
      // The extension is there and working, so nothing is downloaded in the save's place
      // (a JSON alone would pass for it), and nothing counts as saved: the messages stay
      // unsaved, and Save pressed again once the 10 s are over takes them.
      const tooSoon = " — saved less than 10 seconds ago, so this Save did nothing: wait a moment and press Save again";
      statusHold = { kind: "suffix", text: tooSoon };
      render();
      // spoken from the counts, not the line: a pause or rest note may hold the line's end
      announce(countsText() + tooSoon);
      return;
    }
    let where;
    if (handedOver) {
      where = "Handed to the export tab (it opens next to this one)";
    } else {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([json], { type: "application/json" }));
      a.download = OUT;
      document.body.appendChild(a);
      a.click();
      a.remove();
      where = (document.documentElement.dataset.leketBridge === "1"
        ? "The extension didn't answer (reload this tab and click its button again for attachments); messages saved" : "Saved") +
        ` to Downloads/${OUT}`;
    }
    const resultText = `${where}: ${messages.length} message${messages.length === 1 ? "" : "s"}` +
      (newest ? ` (newest ${newest.slice(0, 16).replace("T", " ")} UTC)` : "") +
      (reachedStart ? "" : reachedSince ? ` (from ${reachedSince} on, as asked)`
        : " — the start was not reached: older messages may be missing") +
      (afterStart ? `; ${afterStart} message${afterStart === 1 ? " is" : "s are"} dated on or after start-at ${startDay} (UTC days, as "stop at" is): that overlaps the chunk before, nothing is lost` : "") +
      (startGap ? `; the newest message is dated ${newestDay}, more than a day before start-at ${startDay}: if the conversation had messages between those days they are NOT in this save (jump to the newest search result and save again)` : "") +
      (noNames ? `; ${noNames} reaction${noNames === 1 ? "" : "s"} saved without names (${NAMES_WHY[namesMissing || "no-answer"]})` : "") +
      (unreadWords ? `; not readable, so missing from this save: ${unreadWords}` : "") +
      (hiddenGroups.length ? `; ${hiddenGroups.length - notOpened} blocked/ignored group${hiddenGroups.length - notOpened === 1 ? "" : "s"} opened` : "") +
      (notOpened ? `, ${notOpened} WOULD NOT OPEN: their messages are missing` +
        whereShut([...hidden.values()].filter((g) => !g.opened)) : "") +
      (expandError ? `; ERROR opening blocked/ignored messages: ${expandError}` : "") +
      // Save never refuses (collected messages are not held back), but says what it left out
      (startDayProblem ? `; "start at" could not be read, so this save records no start-at (fix it and save again to have it checked)` : "");
    savedCount = messages.length;
    // the warnings this text gives ride on the hold: render() releases it only for one that
    // isn't among them (see the clear matrix above countsText)
    statusHold = { kind: "save", text: resultText, toldShut, warnError: expandError };
    render();
    // announce from local resultText: render() may already have released the hold for a
    // fresh warning (see render()); either way the result is spoken once, here
    announce(resultText);
  }
  // one Save at a time, held until its handoff or download is done: a second press would
  // save twice, and an earlier Save finishing last would undercount what is saved
  const saveBtn = btn("Save", async () => {
    if (saving) return;
    disarmJump(); // saving the island changes what a confirming Jump press would discard
    saving = true;
    syncButtons();
    try {
      await saveNow();
    } finally {
      saving = false;
      // a confirmed Close has removed the panel: nothing left to sync
      if (!closed) syncButtons();
    }
  }, true);
  // shown only while a Save asks who reacted: it saves at once with the names so far
  const skipBtn = btn("Skip names", () => {
    if (!naming) return;
    naming.skipped = true;
    if (naming.wake) naming.wake();
  });
  skipBtn.style.display = "none";
  // Close with unsaved messages turns red and asks in place; a second press discards them
  let closeArmed = false;
  const closeBtn = btn("Close", () => {
    if (!closeArmed && unsaved() > 0) {
      closeArmed = true;
      syncButtons();
      return;
    }
    closed = true;
    stopAuto();
    cancelJumpSettle(); // a pending jump settles nothing on a removed panel
    clearJump(); // nor does its reload intent: a reopened panel must not announce a jump that never happened
    if (typeof document.removeEventListener === "function") {
      document.removeEventListener("visibilitychange", onVisibilityChange);
    }
    if (cancelHandOver) cancelHandOver();
    if (naming && naming.wake) naming.wake();
    stopListening();
    clearTimeout(observer.t);
    observer.disconnect();
    panel.remove();
  });
  // the ask in words for a screen reader, which needn't announce a focused button's new text
  const closeAsk = document.createElement("div");
  closeAsk.id = "leket-close-ask";
  closeAsk.setAttribute("role", "status");
  // role=status implies both; they are set explicitly so the region keeps its semantics on
  // the implicit-role variance some engines show
  closeAsk.setAttribute("aria-live", "polite");
  closeAsk.setAttribute("aria-atomic", "true");
  closeAsk.style.cssText = srOnly;
  panel.appendChild(closeAsk);
  panel.appendChild(statusLive);
  // Save is off until a message is collected, and during a save: native disabled carries it to assistive tech,
  // the dimmed look and the not-allowed cursor (backing the dim, not replacing it) are set inline like the rest of the panel's styles
  const CLOSE_IDLE = { background: "#3f4147", color: "#dbdee1", borderColor: "#9499a3", fontWeight: "" };
  // #1e1f22 on #f28b82: 6.9:1; the wording carries the ask as well as the colour
  const CLOSE_ASKING = { background: "#f28b82", color: "#1e1f22", borderColor: "#f28b82", fontWeight: "600" };
  const CLOSE_ASK_SPOKEN = "Close and discard the unsaved messages? Press Close again to discard.";
  function syncButtons() {
    // Save too while a jump settle is in flight (review #368): a save landing mid-settle
    // would have its result line wiped by the settle's reset, and what it captured would
    // be whatever half-routed view was mounted at the time
    const settling = jumpSettleTimer != null;
    saveBtn.disabled = saving || settling || seen.size === 0;
    saveBtn.style.opacity = saveBtn.disabled ? "0.5" : "";
    saveBtn.style.cursor = saveBtn.disabled ? "not-allowed" : "pointer";
    // Jump too: an armed press mid-save would discard past savedCount's bookkeeping and
    // leave Close unable to warn about the new chunk until it regrew (round 3)
    jumpBtn.disabled = saving;
    jumpBtn.style.opacity = saving ? "0.5" : "";
    jumpBtn.style.cursor = saving ? "not-allowed" : "pointer";
    // one stream of requests at a time: no climb while names are asked for
    autoBtn.disabled = !!naming;
    autoBtn.style.opacity = naming ? "0.5" : "";
    autoBtn.style.cursor = naming ? "not-allowed" : "pointer";
    const n = unsaved();
    if (n === 0) closeArmed = false;
    closeBtn.textContent = closeArmed ? `Close and discard ${n} ${n === 1 ? "message" : "messages"}?` : "Close";
    // spoken once as Close arms, without a count: the button's name carries the live count,
    // and a count here would go stale as it grows, or be announced again on every change
    // (the other collector has the same)
    const ask = closeArmed ? CLOSE_ASK_SPOKEN : "";
    if (closeAsk.textContent !== ask) closeAsk.textContent = ask;
    Object.assign(closeBtn.style, closeArmed ? CLOSE_ASKING : CLOSE_IDLE);
  }

  // Mutations inside the panel itself (status updates, button text changes, panel-move.js
  // attaching its Move button) never carry new Discord messages; ignoring them avoids
  // scheduling a needless harvest() 300 ms after every panel update (TASK-87).
  const inPanel = (node) => Boolean(node) && panel.contains(node);
  const panelOnlyMutation = (records) => Array.isArray(records) && records.length > 0
    && records.every((m) => m && inPanel(m.target));
  const observer = new MutationObserver((records) => {
    if (panelOnlyMutation(records)) return;
    clearTimeout(observer.t);
    observer.t = setTimeout(() => {
      expandSafely();
      harvest();
    }, 300);
  });
  document.body.appendChild(panel);
  observer.observe(document.body, { childList: true, subtree: true });
  expandSafely();
  harvest();
})();
