// Runs src/modules/discord/collector.js against a fake Discord page and prints the file name and JSON its
// Save button hands over, as {"file": …, "export": …, "status": …, "posted": …}.
// Usage: node fake_page.cjs <scenario> [tab title] [mod nick]
// (guild | guild-guildstore-roles | guild-no-stores | guild-no-getmember |
// guild-throwing-getmember | guild-no-cache | guild-registry | guild-unnamed |
// guild-empty-cache | guild-two-runtimes | guild-hidden | guild-hidden-inside |
// guild-hidden-throws | guild-hidden-returns | guild-names | dm | dm-forward | dm-extras |
// dm-names | dm-group-names | auto; auto clicks
// Auto-scroll instead of Save and prints {paces, restNotes, restLoads, loads, status}; with
// AUTO_STOP_REST=1 it presses Stop as the long rest begins, with AUTO_RESTART it presses
// Stop and Auto-scroll again, with AUTO_STOP_WAIT=N the same on step N's wait timer (what
// N names past the loading steps: see there). With BRIDGE=1 in the
// environment the page carries the extension bridge's mark, and Save posts the export
// (posted: the message) instead of downloading it. START_AT and STOP_AT fill the date
// fields before Save or Auto-scroll; DATE_BAD and DATE_BAD_AT_STEP: see fillDates. The stores mimic the shape the collector
// expects of Discord's; that they match the live client is checked only by a run on the real page.
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const scenario = process.argv[2];
const title = process.argv[3];
const modNick = process.argv[4] || "Mod Nick";
const IS_DM = scenario.startsWith("dm");
const GUILD = "500", CHANNEL = "600";
const snowflake = (n) => String((BigInt(Date.UTC(2021, 0, n) - 1420070400000) << 22n));

const users = {
  alice: { id: "1", username: "alice_u", globalName: "Alice", avatar: "a1b2" },
  mod: { id: "2", username: "mod_u", globalName: "Global Mod", bot: false },
  left: { id: "3", username: "left_u", global_name: "Gone" },
  late: { id: "4", username: "late_u", globalName: "Late" },
  hook: (name) => ({ id: "9", username: name }),
};
const msgs = [
  { id: snowflake(1), author: users.alice, content: "one" },
  { id: snowflake(2), author: users.mod, content: "two" },
  // a bot log: no content, one embed as the client holds it (raw* names), one as the API sends it
  { id: snowflake(3), author: users.mod, content: "", embeds: [
    { type: "rich", rawTitle: "Member banned", rawDescription: "<@5> spam",
      fields: [{ rawName: "Moderator", rawValue: "mod_u", inline: true }], footer: { text: "ID: 5" },
      timestamp: "2021-03-22T02:39:25.750Z", author: { name: "YAGPDB" } },
    { title: "Plain", thumbnail: { url: "https://x/t.png" } },
  ] },
  { id: snowflake(4), author: users.left, content: "four" },
  { id: snowflake(5), author: users.hook("Proxy One"), webhookId: "9", content: "five" },
  { id: snowflake(6), author: users.hook("Proxy Two"), webhookId: "9", content: "six" },
  { id: snowflake(7), author: users.late, content: "seven" },
];
// dm-forward: a reply, a forward as the client holds it (messageSnapshots, a moment-like
// timestamp), one as the API sends it, and one whose snapshots aren't there
if (scenario === "dm-forward") {
  const file = (n) => ({ filename: `f${n}.png`, url: `https://cdn.discordapp.com/attachments/1/${n}/f${n}.png`,
    ...(n === 1 ? { size: 2000000 } : {}) });
  msgs.push(
    { id: snowflake(8), author: users.alice, content: "a reply", messageReference: { type: 0, message_id: snowflake(1) } },
    { id: snowflake(9), author: users.alice, content: "", messageReference: { type: 1, message_id: "77", channel_id: "88", guild_id: "99" },
      messageSnapshots: [{ message: { content: "forwarded words", timestamp: { toISOString: () => "2020-12-01T00:00:00.000Z" },
        attachments: [file(1), { filename: "g.png", url: "https://cdn.discordapp.com/attachments/1/1/g.png" }], embeds: [{ rawTitle: "Card" }] } }] },
    { id: snowflake(10), author: users.mod, content: "", message_reference: { type: 1, message_id: "78" },
      message_snapshots: [{ message: { content: "api form", timestamp: "2020-12-02T00:00:00+00:00", attachments: [], embeds: [] } }] },
    { id: snowflake(11), author: users.mod, content: "", messageReference: { type: 1, message_id: "79" } },
    // its snapshots arrive after it was first read
    { id: snowflake(12), author: users.mod, content: "", messageReference: { type: 1, message_id: "80" } },
    // snapshots, but a reference with no type
    { id: snowflake(13), author: users.mod, content: "", messageReference: { message_id: "81" },
      messageSnapshots: [{ message: { content: "no type", attachments: [], embeds: [] } }] },
  );
}
// dm-extras: reactions, stickers and polls, as the client's record holds them (a poll's
// votes sit among the reactions, a super reaction outside count) and as the API sends them
if (scenario === "dm-extras") {
  const vote = (id, n, me) => ({ emoji: { id, name: "" }, count: 0, burst_count: 0, me: false, me_burst: false, me_vote: me, count_details: { vote: n } });
  const question = (text) => ({ question: { text }, answers: [
    { answer_id: 1, poll_media: { text: "Soup", emoji: { id: null, name: "🍲" } } },
    { answer_id: 2, poll_media: { text: "Toast", emoji: { id: "44", name: "toasty" } } },
    { answer_id: 3, poll_media: { text: "Neither" } },
  ] });
  msgs.push(
    { id: snowflake(8), author: users.alice, content: "liked", stickerItems: [], stickers: [], reactions: [
      { emoji: { id: null, name: "👍" }, count: 2, burst_count: 1, me: false, me_burst: true, count_details: { normal: 2, burst: 1 } },
      { emoji: { id: "33", name: "wave", animated: true }, count: 1, burst_count: 0, me: false, me_burst: false, count_details: { normal: 1, burst: 0 } },
      { emoji: { id: null, name: "👻" }, count: 0, burst_count: 0, me: false, count_details: { normal: 0, burst: 0 } },
      null,
    ] },
    // the API's count has the super reaction in it already
    { id: snowflake(9), author: users.mod, content: "", sticker_items: [{ id: "71", name: "Hi there", format_type: 3 }],
      reactions: [{ emoji: { id: null, name: "👍" }, count: 3, me: true, count_details: { normal: 2, burst: 1 } }] },
    { id: snowflake(10), author: users.mod, content: "", stickerItems: [], stickers: [{ id: "72", name: "Old one", format_type: 1 }], reactions: [] },
    // votes in progress, beside a true reaction
    { id: snowflake(11), author: users.alice, content: "", poll: { ...question("Lunch?"), allow_multiselect: true,
      expiry: { toISOString: () => "2021-01-12T00:00:00.000Z" } },
      reactions: [vote("1", 2, true), vote("3", 1, false), { emoji: { id: null, name: "🍞" }, count: 1, me: false, count_details: { normal: 1, burst: 0 } }] },
    { id: snowflake(12), author: users.mod, content: "", poll: { ...question("Dinner?"), allow_multiselect: false, expiry: "2021-01-13T00:00:00+00:00",
      results: { is_finalized: true, answer_counts: [{ id: 2, count: 4, me_voted: true }] } } },
    // no counts from Discord at all: unknown, not zero
    { id: snowflake(13), author: users.mod, content: "", poll: { ...question("Tea?"), expiry: null }, reactions: [] },
    { id: snowflake(14), author: users.mod, content: "", messageReference: { type: 1, message_id: "82" },
      messageSnapshots: [{ message: { content: "", attachments: [], embeds: [], stickerItems: [{ id: "73", name: "Passed on", format_type: 2 }] } }] },
    // the message Discord posts when a poll closes, its fields as the client's record names them
    { id: snowflake(15), type: 46, author: users.mod, content: "", messageReference: { type: 0, message_id: snowflake(12) },
      embeds: [{ type: "poll_result", fields: Object.entries({ poll_question_text: "Dinner?", victor_answer_votes: "4", total_votes: "6",
        victor_answer_id: "2", victor_answer_text: "Toast", victor_answer_emoji_id: "44", victor_answer_emoji_name: "toasty", victor_answer_emoji_animated: "false" })
        .map(([rawName, rawValue]) => ({ rawName, rawValue, inline: false })) }] },
  );
  // BARE=1: a reaction with no count_details, and a poll whose closing time can't be read
  if (process.env.BARE === "1") {
    msgs.push(
      { id: snowflake(16), author: users.mod, content: "bare", reactions: [{ emoji: { id: null, name: "🙂" }, count: 2, me: true },
        { emoji: { id: null, name: "🙃" }, count: 1, burst_count: 1, me: false }] },
      { id: snowflake(17), author: users.mod, content: "", poll: { ...question("When?"), expiry: "soon" } },
    );
  }
  // ODD=1: embeds, embed fields and attachments that aren't lists, or have an empty entry;
  // ODD=one: a single one of each. Its ids are BARE's too, so the two don't go together
  if (process.env.ODD === "one") {
    msgs.push(
      { id: snowflake(16), author: users.mod, content: "a list in a list", embeds: [[]] },
      { id: snowflake(17), author: users.mod, content: "a file hole", attachments: [null] },
    );
  }
  if (process.env.ODD === "1") {
    const card = { rawTitle: "Card", fields: [{ rawName: "a", rawValue: "b" }] };
    const file = { filename: "f.png", url: "https://cdn.discordapp.com/attachments/1/1/f.png" };
    msgs.push(
      { id: snowflake(16), author: users.mod, content: "embeds no list", embeds: { 0: card } },
      { id: snowflake(17), author: users.mod, content: "embeds hole", embeds: [null, card, undefined] },
      { id: snowflake(18), author: users.mod, content: "fields no list", embeds: [{ ...card, fields: "a" }] },
      { id: snowflake(19), author: users.mod, content: "fields hole", embeds: [{ ...card, fields: [null, ...card.fields] }] },
      { id: snowflake(20), author: users.mod, content: "files no list", attachments: { 0: file } },
      { id: snowflake(21), author: users.mod, content: "files hole", attachments: [file, null] },
      { id: snowflake(22), author: users.mod, content: "", messageReference: { type: 1, message_id: "83" },
        messageSnapshots: [{ message: { content: "passed on", attachments: [null], embeds: [null, card] } }] },
      { id: snowflake(23), author: users.mod, content: "none at all", embeds: null, attachments: undefined },
      { id: snowflake(24), author: users.mod, content: "last" },
    );
  }
}
// dm-names | dm-group-names | guild-names: reactions whose names Save asks for, from a store
// that answers as Discord's does (an event, once per key). NAMES picks how: silent (the
// second lookup is never answered), late (the first is answered only after the Save), again
// (Save pressed twice; silent-again: both), skip and close (that button pressed while the first is out),
// loaded (its lists are there already, so no event), cap (more reactions than a save asks for),
// partial (the first list was loaded before, with fewer people than the count: no event),
// live (the first list holds one who reacted meanwhile, and its answer still comes), both (one
// person left a plain and a super reaction), climb (Save during an Auto-scroll, the last of
// its 20 lookups bringing the long rest), climb-wait (Save in the pause after a step of an
// Auto-scroll), climb-skip (Save in its long rest, as many reactions as cap, then Skip pressed
// a minute later and a date gone bad; with GONE=1, the conversation closed instead),
// changed (since the messages were read more people left the first reaction, and the
// others were taken back; changed-loaded: a list the page already held says so;
// changed-again: Save pressed twice), new (a
// reaction comes in while the first lookup is out), no-bus (the
// store has no dispatcher), no-user (the page doesn't say who the saver is), hidden (the tab
// is in the background throughout)
const NAMED = /-names$/.test(scenario);
const NAMES = process.env.NAMES || "";
const CHANGED = NAMES.startsWith("changed");
const nameLog = { calls: [], open: 0, maxOpen: 0, waits: [], during: null };
if (NAMED) {
  const n = (emoji, normal, burst, me, me_burst) => ({ emoji, count: normal, burst_count: burst, me, me_burst, count_details: { normal, burst } });
  msgs.push(
    { id: snowflake(8), author: users.alice, content: "liked", reactions: [
      ...(NAMES === "both" ? [n({ id: null, name: "👍" }, 1, 1, true, true), n({ id: "34", name: "hug" }, 1, 1, false, false), n({ id: "35", name: "hi" }, 2, 1, true, true)]
        : [n({ id: null, name: "👍" }, NAMES === "partial" || NAMES === "live" ? 3 : 1, 1, false, true)]),
      n({ id: "33", name: "wave", animated: true }, 1, 0, false, false)] },
    { id: snowflake(9), author: users.mod, content: "mine alone", reactions: [n({ id: null, name: "🍞" }, 1, 0, true, false)] },
    ...Array.from({ length: { cap: 305, climb: 17, "climb-skip": 305 }[NAMES] || 0 }, (_, i) => ({ id: String(BigInt(snowflake(10)) + BigInt(i)),
      author: users.alice, content: `m${i}`, reactions: [n({ id: null, name: "👍" }, 1, 0, false, false)] })),
  );
}
// dm-old-avatar: a message older than all the rest, read after them, by an author whose
// picture was another one then
if (scenario === "dm-old-avatar") msgs.push({ id: snowflake(0), author: { ...users.alice, avatar: "0ld" }, content: "zero" });
// dm-gone-avatar: the newest message, read before the rest, is by an author who has since
// taken their picture down
if (scenario === "dm-gone-avatar") msgs.unshift({ id: snowflake(50), author: { ...users.alice, avatar: null }, content: "fifty" });
const lateSnapshots = scenario === "dm-forward" ? msgs.find((m) => m.id === snowflake(12)) : null;
// as a real page had them: the header's text carries a server tag badge or
// hover text after the name; the name's own element (Alice's) holds the name alone
const rendered = {
  [snowflake(2)]: { innerText: `${modNick} [TAG], \nServer Tag: TAG\nTAG`,
    author: { nick: modNick, colorString: "#ff0000", colorRoleName: "Admins" } },
  // the header's nick is the global name where there's no server nickname
  [snowflake(1)]: { innerText: "Alice\nGreeters", child: "Alice", author: { nick: "Alice", colorString: null } },
  // a nickname's own brackets stay, on either path; an empty own element falls back
  [snowflake(4)]: { innerText: "Moon [she/her]", child: "Moon [she/her]" },
  [snowflake(7)]: { innerText: "Star [he/him] [TAG], \nServer Tag: TAG\nTAG", child: "",
    author: { id: "2", nick: "Someone Else", colorRoleName: "Admins" } },   // another person's: passed over
};

let lateLoaded = false;
const members = {
  // gone from the store by the save: what was found while scrolling stays
  get "1"() { return lateLoaded ? undefined : { nick: "Alice Nick", roles: ["r-mod"] }; },
  "2": { nick: modNick, roles: ["r-mod", "r-late", "r-admin", "r-gone"] },
  get "4"() { return lateLoaded ? { nick: "Late Nick", roles: ["r-mod"] } : undefined; },
};
// r-late reaches the role store only after every message was seen, as in a long scroll
const roleTable = () => ({
  "r-admin": { id: "r-admin", name: "Admins", color: 16711680, position: 5 },
  "r-mod": { id: "r-mod", name: "Moderators", colorString: "#00ff00", position: 3 },
  ...(lateLoaded ? { "r-late": { id: "r-late", name: "Late Role", color: 255, position: 1 } } : {}),
});
// guild-unnamed: a minified build whose stores give no readable name at all
const UNNAMED = scenario === "guild-unnamed";
class Store { getName() { return UNNAMED ? undefined : this.constructor.displayName; } }
class GuildMemberStore extends Store {
  getMember(g, u) {
    if (scenario === "guild-throwing-getmember") throw new Error("changed internals");
    return g === GUILD ? members[u] : undefined;
  }
  getMemberIds() { return Object.keys(members); }
}
if (scenario === "guild-no-getmember") GuildMemberStore.prototype.getMember = undefined;
class GuildRoleStore extends Store {
  getRole(g, r) { return g === GUILD ? roleTable()[r] : undefined; }
  getRoles(g) { return g === GUILD ? roleTable() : undefined; }
}
class GuildStore extends Store {
  getGuild(g) {
    return g === GUILD ? { name: "Test Server", roles: scenario === "guild-guildstore-roles" ? roleTable() : undefined } : undefined;
  }
  getGuilds() { return { [GUILD]: this.getGuild(GUILD) }; }
}
for (const [C, n] of [[GuildMemberStore, "GuildMemberStore"], [GuildRoleStore, "GuildRoleStore"], [GuildStore, "GuildStore"]]) {
  if (UNNAMED) Object.defineProperty(C, "name", { value: "q" });
  else C.displayName = n;
}
// not Flux, though named like a store and with a static getAll: must not be taken for the registry
class DecoyStore { getName() { return "DecoyStore"; } static getAll() { return []; } }

// odd modules first: none of them may end the search for the stores after them
const modules = {
  1: { get exports() { throw new Error("exports getter that throws"); } },
  2: { exports: new Proxy({}, { ownKeys() { throw new Error("ownKeys trap that throws"); } }) },
  3: { exports: null },
  4: { exports: { get boom() { throw new Error("getter that throws"); } } },
  5: { exports: new GuildMemberStore() },   // a module whose exports is the store itself
  6: { exports: { ZP: new GuildStore(), other: 5 } },
};
if (scenario !== "guild-guildstore-roles") modules[7] = { exports: { default: new GuildRoleStore() } };

if (NAMED) {
  const subs = {};
  const lists = new Map();
  const reactors = { "👍:0": NAMES === "changed-loaded" ? [users.alice, users.left] : NAMES === "live" || CHANGED ? [users.mod, users.alice, users.left] : [users.mod],
    "👍:1": CHANGED ? [] : NAMES === "same" ? [users.mod] : [users.alice], "wave:0": CHANGED ? [] : [users.left] };
  nameLog.listeners = () => Object.values(subs).flat().length;
  class MessageReactionsStore extends Store {
    constructor() {
      super();
      this._dispatcher = { subscribe: (t, f) => { (subs[t] ||= []).push(f); },
        unsubscribe: (t, f) => { subs[t] = (subs[t] || []).filter((x) => x !== f); } };
      if (NAMES === "no-bus") delete this._dispatcher;
    }
    getReactions(channelId, messageId, emoji, limit, type) {
      const key = `${messageId}:${emoji.name}:${emoji.id}:${type}`;
      if (lists.has(key)) return lists.get(key);
      const who = reactors[`${emoji.name}:${type}`];
      const started = (NAMES === "partial" || NAMES === "live") && nameLog.calls.length === 0;
      const held = NAMES === "loaded" || (NAMES === "changed-loaded" && nameLog.calls.length === 0);
      const list = new Map(held ? who.map((u) => [u.id, u]) : started ? [[users.mod.id, users.mod]] : []);
      lists.set(key, list);
      nameLog.calls.push([messageId === snowflake(8) ? "8" : "x", emoji.name, emoji.id, limit, type]);
      nameLog.maxOpen = Math.max(nameLog.maxOpen, ++nameLog.open);
      const answer = () => {
        nameLog.open--;
        for (const u of who) list.set(u.id, u);
        (subs.MESSAGE_REACTION_ADD_USERS || []).forEach((f) => f({ type: "MESSAGE_REACTION_ADD_USERS", channelId, messageId, emoji: { id: emoji.id, name: emoji.name }, reactionType: type, users: who }));
      };
      const nth = nameLog.calls.length;
      if (held || (NAMES === "partial" && nth === 1) || (NAMES.startsWith("silent") && nth === 2)) return list;
      if (NAMES === "new" && nth === 1) {
        const arrival = { id: snowflake(10), author: users.alice, content: "just in", reactions: [{ emoji: { id: null, name: "👍" }, count: 1, me: false }] };
        lis.push(el({ id: `chat-messages-${CHANNEL}-${arrival.id}`, parentElement: null,
          "__reactFiber$x": { memoizedProps: { message: arrival }, return: null } }));
        observed.forEach((cb) => cb([{ target: document.body }]));
        setTimeout(answer, 8);
        return list;
      }
      if (NAMES === "late" && nth === 1) nameLog.late = answer;
      else if ((NAMES === "skip" || NAMES === "close") && nth === 1) {
        setTimeout(() => {
          nameLog.during = { status: statusLine().textContent, autoOff: autoButton().disabled, skip: skipButton().style.display };
          if (NAMES === "skip") skipButton().click();
          else { nameLog.before = nameLog.listeners(); close.click(); close.click(); nameLog.after = nameLog.listeners(); }
        }, 5);
      } else Promise.resolve().then(answer);
      return list;
    }
  }
  class ChannelStore extends Store {
    getChannel(c) {
      if (c !== CHANNEL) return undefined;
      return { id: c, type: scenario === "dm-names" ? 1 : scenario === "dm-group-names" ? 3 : 0, recipients: IS_DM ? ["1"] : [] };
    }
  }
  class UserStore extends Store {
    getCurrentUser() { return NAMES === "no-user" ? undefined : users.mod; }
    getUser(id) { return Object.values(users).find((u) => u.id === id); }
  }
  for (const [i, C, n] of [[8, MessageReactionsStore, "MessageReactionsStore"], [9, ChannelStore, "ChannelStore"], [10, UserStore, "UserStore"]]) {
    C.displayName = n;
    modules[i] = { exports: { default: new C() } };
  }
}
const statusAnnouncements = [];
let onAnnounce = null;
const el = (props = {}) => {
  const obj = {
    style: {}, children: [], _text: "", value: "",
    get textContent() { return this._text; },
    set textContent(v) {
      this._text = String(v);
      if (this.id === "leket-status-live" && this._text !== "") {
        statusAnnouncements.push(this._text);
        if (onAnnounce) onAnnounce(this._text);
      }
    },
    appendChild(c) { if (c && typeof c === "object") c.parentElement = this; this.children.push(c); return c; },
    contains(node) { for (let p = node; p; p = p.parentElement) if (p === this) return true; return false; },
    remove() { this.removed = true; },
    // a disabled button ignores clicks, as a browser's does
    click() {
      if (this.disabled) return undefined;
      if (this.onClickHook) this.onClickHook(this);
      return this.onclick ? this.onclick() : undefined;
    },
    attrs: {}, setAttribute(k, v) { this.attrs = { ...this.attrs, [k]: String(v) }; },
    getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; },
    focus() { this.focused = true; },
    removeAttribute(k) { const { [k]: _, ...rest } = this.attrs; this.attrs = rest; },
    listeners: {}, addEventListener(type, fn) { this.listeners = { ...this.listeners, [type]: [...(this.listeners[type] || []), fn] }; },
  };
  for (const [k, v] of Object.entries(props)) {
    if (k === "textContent") obj._text = String(v);
    else obj[k] = v;
  }
  return obj;
};
const created = [];
// a date field as Chromium holds one typed only in part: no value, validity.badInput
const dateBox = (name) => created.find((e) => e.tag === "input" && e.name === name);
const breakDate = (name) => Object.assign(dateBox(name), { value: "", validity: { valid: false, badInput: true } });
// START_AT and STOP_AT fill those fields with a whole day (valid, as a picker's is);
// DATE_BAD=start-at|stop-at (or both, comma-separated) leaves those half-typed;
// DATE_EARLY=start-at|stop-at holds a whole day before the field's min (a value Chromium
// keeps, with validity.rangeUnderflow); DATE_BAD_AT_STEP=N[:field] breaks that field
// (default stop-at) as step N's pause is scheduled, mid-climb, and DATE_FIX_AT_STEP=M
// clears it again at step M's, firing its input event as typing does
const fillDates = () => {
  for (const [name, v] of [["start-at", process.env.START_AT], ["stop-at", process.env.STOP_AT]]) {
    if (v) Object.assign(dateBox(name), { value: v, validity: { valid: true, badInput: false } });
  }
  if (process.env.DATE_BAD) process.env.DATE_BAD.split(",").forEach(breakDate);
  if (process.env.DATE_EARLY) {
    Object.assign(dateBox(process.env.DATE_EARLY), { value: "2014-06-01", validity: { valid: false, badInput: false, rangeUnderflow: true } });
  }
};
const [badStep, badStepField = "stop-at"] = (process.env.DATE_BAD_AT_STEP || "").split(":");
const fixStep = process.env.DATE_FIX_AT_STEP;
const blurStep = process.env.DATE_BLUR_AT_STEP;
const fixDate = (name, val = process.env.DATE_FIX_VAL || "") => {
  const box = Object.assign(dateBox(name), { value: val, validity: { valid: true, badInput: false } });
  for (const fn of box.listeners.input || []) fn({ type: "input" });
};
// the reason line under the fields, each field's aria-invalid and aria-describedby,
// and the fields given focus
const dateReport = () => ({ dateError: created.find((e) => e.id === "leket-date-error").textContent,
  invalid: ["start-at", "stop-at"].map((n) => dateBox(n).attrs["aria-invalid"] || null),
  describedby: ["start-at", "stop-at"].map((n) => dateBox(n).attrs["aria-describedby"] || null),
  focused: ["start-at", "stop-at"].filter((n) => dateBox(n).focused) });
// the panel's status line and live region
let statusEl = null;
const statusLine = () => (statusEl ||= created.find((e) => e.id === "leket-status"));
const statusLiveEl = () => created.find((e) => e.id === "leket-status-live");
const liveReport = () => {
  const live = statusLiveEl();
  const st = statusLine();
  return {
    statusAttrs: st ? st.attrs : null,
    statusLiveAttrs: live ? live.attrs : null,
    statusLiveText: live ? live.textContent : null,
    statusAnnouncements: [...statusAnnouncements],
  };
};
const skipButton = () => created.find((e) => e.tag === "button" && e.textContent === "Skip names");
const autoButton = () => created.find((e) => e.tag === "button" && (e.textContent === "Auto-scroll" || e.textContent === "Stop"));
let saved = null;
const lis = msgs.map((m) => el({
  id: `chat-messages-${CHANNEL}-${m.id}`,
  parentElement: null,
  "__reactFiber$x": { memoizedProps: { message: m }, return: null },
}));
// auto: the rows sit in a scroller; each wheel turn at its top loads one older message,
// AUTO_LOADS in all, and the turn after that shows Discord's start-of-channel header.
// Time is virtual (each timer moves the clock by its delay and fires at once), and the
// delay before each Auto-scroll step is recorded in `paces`.
const AUTO = scenario === "auto";
// the JUMP variants whose settle loop starts a real climb need the same scroller wiring AUTO gets; NAMES=climb too
const JUMP_CLIMB = ["e2e", "during-run", "rejump", "discard-state", "stall", "save-race", "late-anchor", "auto-mid-settle"].includes(process.env.JUMP) || NAMES.startsWith("climb");
const AUTO_LOADS = Number(process.env.AUTO_LOADS_COUNT) || 25;
let loads = 0, vnow = Date.UTC(2021, 1, 1);
const paces = [], restNotes = [], restLoads = [];
// AUTO_QUOTE=1: the third older message quotes the header's wording ("Welcome to #rules"),
// rows carry their text inside the scroller as Discord's do, and the loader stalls after
// the last load without ever showing the header — the climb must say STALLED.
// AUTO_QUOTE=short: the third older message is just "Welcome", a piece of the header that
// does show at the end — cutting the row's text must not cut the header's.
// AUTO_QUOTE=nested: the fourth older message is "Welcome to", which opens with the third
// one's "Welcome" — cutting rows first-to-last would take the "Welcome" inside the later
// row, and the "Welcome to" cut would then fall back to the header's own wording.
// (The fake appends loads in load order, so "Welcome to" sits after "Welcome" in the
// scroller's text; real Discord prepends older rows, which would reverse them — the pin
// rides on this fake's order.)
const AUTO_QUOTE = process.env.AUTO_QUOTE;
const QUOTE = AUTO_QUOTE === "1" || AUTO_QUOTE === "short" || AUTO_QUOTE === "nested";
const STALL = AUTO_QUOTE === "1";
let header = "";
const scrollEl = el({ scrollHeight: 2000, clientHeight: 500, scrollTop: 0,
  querySelectorAll(sel) { return QUOTE && sel === `li[id^="chat-messages-${CHANNEL}-"]` ? lis.filter((li) => li.parentElement === this) : []; },
  dispatchEvent() {
    if (loads === AUTO_LOADS) return void (header = STALL ? "" : "Welcome to #general!");
    const m = { id: String(BigInt(snowflake(1)) - BigInt(++loads)), author: users.alice,
      content: QUOTE && loads === 3 ? (STALL ? "hey all, Welcome to #rules" : "Welcome")
        : AUTO_QUOTE === "nested" && loads === 4 ? "Welcome to"
        : `older ${loads}` };
    lis.push(el({ id: `chat-messages-${CHANNEL}-${m.id}`, parentElement: this, textContent: m.content,
      "__reactFiber$x": { memoizedProps: { message: m }, return: null } }));
  } });
// a getter, not a prop: el() spreads its props, which would read it once and freeze it
Object.defineProperty(scrollEl, "textContent", {
  get() { return [header, ...(QUOTE ? lis.filter((li) => li.parentElement === this).map((li) => li.textContent) : [])].join(" "); },
});
if (AUTO || JUMP_CLIMB) lis.forEach((li) => { li.parentElement = scrollEl; });
// AUTO_RESTART=N presses Stop and then Auto-scroll once, in the pause after step N;
// AUTO_RESTART=rest does it as the long rest begins; AUTO_STOP_WAIT=N does it in the
// wait after step N's nudge (the clock hasn't moved past the nudge when it fires)
let restarted = false, waitStops = 0, hiddenDone = false;
let statusWhileHidden = null, loadsAtHide = null, loadsAfterHiddenWait = null, statusAfterStopWhileHidden = null;
let statusOnResume = null, statusAfterMidSave = null;
let rafSeq = 0, rafCancelled = 0, onNextRafDone = null;
const pendingRafs = new Map();
const fireVisibility = (hidden) => {
  document.hidden = hidden;
  document.visibilityState = hidden ? "hidden" : "visible";
  for (const fn of [...docListeners.visibilitychange]) fn({ type: "visibilitychange" });
};
const virtualSetTimeout = (f, ms = 0) => {
  if (f.name === "step") {
    paces.push(ms);
    if (badStep && Number(badStep) === paces.length) {
      breakDate(badStepField);
      if (process.env.DATE_FOCUS_STOP_AT === "1") document.activeElement = dateBox(badStepField);
    }
    if (blurStep && Number(blurStep) === paces.length) document.activeElement = null;
    if (fixStep && Number(fixStep) === paces.length) fixDate(badStepField);
    // the status line, and how many messages had loaded, as a long rest begins
    if (ms >= 30000) {
      restNotes.push(statusLine().textContent);
      restLoads.push(loads);
      // AUTO_STOP_REST=1: Stop is pressed as the long rest begins
      if (process.env.AUTO_STOP_REST === "1") setTimeout(() => autoButton().onclick(), 0);
    }
    const at = process.env.AUTO_RESTART;
    if (at && !restarted && (at === "rest" ? ms >= 30000 : Number(at) === paces.length - 1)) {
      restarted = true;
      setTimeout(() => { const b = autoButton(); b.onclick(); b.onclick(); }, 0);
    }
    const hideAt = process.env.AUTO_HIDE_AT_STEP;
    if (hideAt && !hiddenDone && (hideAt === "rest" ? ms >= 30000 : Number(hideAt) === paces.length - 1)) {
      hiddenDone = true;
      const hideMs = Number(process.env.AUTO_HIDE_MS) || 600000;
      setTimeout(() => {
        fireVisibility(true);
        statusWhileHidden = statusLine().textContent;
        loadsAtHide = loads;
        // yield real event-loop ticks while hidden so any uncancelled timer would fire
        setTimeout(() => {
          vnow += hideMs;
          loadsAfterHiddenWait = loads;
          if (process.env.AUTO_HIDE_STOP === "1") {
            autoButton().onclick();
            statusAfterStopWhileHidden = statusLine().textContent;
            fireVisibility(false);
          } else {
            fireVisibility(false);
            statusOnResume = statusLine().textContent;
          }
        }, 15);
      }, 0);
    }
    if (process.env.AUTO_SAVE_THEN_HIDE === "1" && !hiddenDone && paces.length - 1 === 5) {
      hiddenDone = true;
      const st = statusLine();
      setTimeout(async () => {
        await save.onclick();
        statusAfterMidSave = st.textContent;
        fireVisibility(true);
        statusWhileHidden = st.textContent;
        loadsAtHide = loads;
        setTimeout(() => {
          vnow += 600000;
          loadsAfterHiddenWait = loads;
          fireVisibility(false);
          statusOnResume = st.textContent;
        }, 15);
      }, 0);
    }
  }
  // counts every wait timer a step schedules: during the loading steps (1-25 here) that
  // is exactly one per step — the fake lands a message on the first tick — so N means
  // step N. Later steps re-poll every 250 ms, so N past 25 names a poll, not a step.
  const waitAt = process.env.AUTO_STOP_WAIT;
  if (f.name === "wait" && waitAt && ++waitStops === Number(waitAt)) {
    setTimeout(() => { const b = autoButton(); b.onclick(); b.onclick(); }, 0);
  }
  const hideWaitAt = process.env.AUTO_HIDE_IN_WAIT;
  if (f.name === "wait" && hideWaitAt && !hiddenDone && ++waitStops === Number(hideWaitAt)) {
    hiddenDone = true;
    const hideMs = Number(process.env.AUTO_HIDE_MS) || 600000;
    // hide after step() finishes returning its timer, before the deferred rAF (5 ms) runs
    setTimeout(() => {
      fireVisibility(true);
      statusWhileHidden = statusLine().textContent;
      loadsAtHide = loads;
      // yield past the 5 ms rAF and 10 ms wait timer so any uncancelled callback would fire
      setTimeout(() => {
        vnow += hideMs;
        loadsAfterHiddenWait = loads;
        fireVisibility(false);
        statusOnResume = statusLine().textContent;
      }, 20);
    }, 0);
  }
  const hideAfterRafAt = process.env.AUTO_HIDE_AFTER_RAF;
  let deferWaitMs = process.env.AUTO_HIDE_IN_WAIT || process.env.AUTO_HIDE_AFTER_RAF ? 10 : 0;
  if (f.name === "wait" && hideAfterRafAt && !hiddenDone && ++waitStops === Number(hideAfterRafAt)) {
    hiddenDone = true;
    const hideMs = Number(process.env.AUTO_HIDE_MS) || 500;
    deferWaitMs = 50;
    // fireVisibility runs synchronously right after the deferred rAF dispatches the wheel,
    // before the 50 ms wait timer runs
    onNextRafDone = () => {
      fireVisibility(true);
      statusWhileHidden = statusLine().textContent;
      loadsAtHide = loads;
      setTimeout(() => {
        vnow += hideMs;
        loadsAfterHiddenWait = loads;
        fireVisibility(false);
        statusOnResume = statusLine().textContent;
      }, 20);
    };
  }
  if (process.env.AUTO_SAVE_THEN_HIDE === "1" && f.name === "step" && paces.length - 1 === 5) deferWaitMs = 40;
  return setTimeout(() => { vnow += ms; f(); }, deferWaitMs);
};
class VirtualDate extends Date { static now() { return vnow; } }
// guild-hidden: the message list as a tree, with bars folding a blocked or ignored user's
// messages (the shape is a guess at Discord's: a bar naming the kind and count, with a
// Show/Hide button in it). Opening a bar puts its rows in the list after it.
const ROW = `li[id^="chat-messages-${CHANNEL}-"]`;
class Node {
  constructor(props = {}) { Object.assign(this, { children: [], parentElement: null, text: "", style: {} }, props); }
  get textContent() { return [this.text, ...this.children.map((c) => c.textContent)].join(" "); }
  get previousElementSibling() {
    const sibs = this.parentElement ? this.parentElement.children : [];
    return sibs[sibs.indexOf(this) - 1] || null;
  }
  add(c, at) {
    c.parentElement = this;
    this.children.splice(at === undefined ? this.children.length : at, 0, c);
    return c;
  }
  all(pred) {
    const out = [];
    const walk = (n) => n.children.forEach((c) => { if (pred(c)) out.push(c); walk(c); });
    walk(this);
    return out;
  }
  querySelectorAll(sel) {
    if (sel === ROW) return this.all((c) => c.tag === "li");
    if (sel.includes('[role="button"]')) return this.all((c) => c.role === "button");
    return [];
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  click() { if (this.onClick) this.onClick(); }
}
const list = new Node({ tag: "ol" });
const hiddenId = (n, k) => String(BigInt(snowflake(n)) + BigInt(k));
const rowNode = (m, text) => new Node({ tag: "li", id: `chat-messages-${CHANNEL}-${m.id}`, text: text || "",
  "__reactFiber$x": { memoizedProps: { message: m }, return: null } });
// a bar folding `rows` (none rendered until it opens); one that `sticks` never opens.
// guild-hidden-inside: each bar is itself a list item with a message-like id but no
// message, and its rows open inside it
const INSIDE = scenario === "guild-hidden-inside";
let barNo = 0;
const bar = (label, rows, sticks) => {
  const b = new Node(INSIDE ? { text: label, tag: "li", id: `chat-messages-${CHANNEL}-${hiddenId(9, ++barNo)}` } : { text: label });
  const button = b.add(new Node({ role: "button", text: rows.length > 1 ? "Show messages" : "Show message" }));
  button.onClick = () => {
    if (sticks || button.text.startsWith("Hide")) return;
    button.text = "Hide messages";
    // INSIDE rows render their content (real DOM rows do), so ownText cuts them back out
    // of the bar's text — the top bar below carries the full pin comment
    if (INSIDE) return rows.forEach((m) => b.add(rowNode(m, m.content)));
    const at = list.children.indexOf(b) + 1;
    rows.forEach((m, i) => list.add(rowNode(m), at + i));
  };
  return b;
};
let growing = null, returning = null, redraw = null;
// the never-opens bar (guild-hidden): shut group A for the MUTATE_AFTER_SAVE_SWAP case
let stuckBar = null;
if (scenario.startsWith("guild-hidden")) {
  const blocked = { id: "7", username: "blocked_u", globalName: "Blocked" };
  // one at the top of the loaded range, with no message above it yet. Its row is a piece
  // of the bar's label ("message" in "1 blocked message"): ownText cuts each row at its
  // LAST occurrence, so the row's own copy is cut and the label survives — a
  // first-occurrence cut would take the label's copy and the opened bar would stop
  // matching (this pins the occurrence half on the bar path; the later-first order is
  // pinned by the growing bar below, and on the start path by the auto scenario's
  // nested-quote test)
  list.add(bar("1 blocked message", [{ id: hiddenId(1, -5), author: blocked, content: "message" }], process.env.MUTATE_AFTER_SAVE_SHUT === "moved"));
  msgs.slice(0, 3).forEach((m) => list.add(rowNode(m)));
  // first seen while its group was still loading: "1 blocked message", then 2 by the save
  // the growing bar's INSIDE rows nest for the bar-path pin of ownText's later-first
  // order: the earlier row "message" sits inside the later row "blocked message" as its
  // tail, and both are pieces of the label — first-to-last, the earlier row's cut lands
  // inside the later row, and the later row's cut then falls back to the label's own
  // copy ("blocked message" in "2 blocked messages", the label the bar carries once its
  // rows are in), which flips the opened bar to not-opened + unrecognized (the inside
  // test's counts catch it). Outside the INSIDE scenario the rows leave the bar when it
  // opens, so the cut order never matters there and the texts stay put
  const growingRows = INSIDE
    ? [{ id: hiddenId(3, 1), author: blocked, content: "message" },
       { id: hiddenId(3, 2), author: blocked, content: "blocked message" }]
    : [1, 2].map((k) => ({ id: hiddenId(3, k), author: blocked, content: `blocked ${k}` }));
  growing = list.add(bar("1 blocked message", growingRows));
  msgs.slice(3, 5).forEach((m) => list.add(rowNode(m)));
  list.add(bar("1 Ignored Message", [{ id: hiddenId(5, 1), author: blocked, content: "ignored 1" }]));
  list.add(rowNode(msgs[5]));
  // MUTATE_AFTER_SAVE_SWAP keeps a handle to this never-opens bar: at Save it is the shut
  // group A; after the save it flips open while a new group B shuts (the count-swap case)
  stuckBar = list.add(bar("3 blocked messages", [1, 2, 3].map((k) => ({ id: hiddenId(6, k), author: blocked, content: "never" })), true));
  // a message that only talks about blocked messages, with a button of its own
  const decoy = list.add(rowNode(msgs[6]));
  decoy.add(new Node({ text: "I have 2 blocked messages" })).add(new Node({ role: "button", text: "Show more" }));
  // a Show button outside any message that names no blocked or ignored messages
  list.add(new Node({ text: "Something else" })).add(new Node({ role: "button", text: "Show all" }));
  // guild-hidden-throws: a button whose text can't be read stops the bar search, not the harvest
  if (scenario === "guild-hidden-throws") {
    const bad = list.add(new Node({ role: "button" }));
    Object.defineProperty(bad, "textContent", { get() { throw new Error("detached"); } });
  }
  // guild-hidden-returns: a bar whose first click doesn't take, scrolled out of the page and
  // back before the save, drawn anew (a new element, as a virtualized list remounts it)
  if (scenario === "guild-hidden-returns") {
    redraw = (sticks) => bar("1 blocked message", [{ id: hiddenId(7, 1), author: blocked, content: "came back" }], sticks);
    returning = list.add(redraw(true));
  }
}
const docListeners = { visibilitychange: [] };
let qsaCalls = 0;
const document = {
  title: title || (IS_DM ? "Discord | @someone" : "Discord | #general | Test Server"),
  body: el(),
  hidden: false,
  visibilityState: "visible",
  activeElement: null,
  addEventListener: (type, fn) => { (docListeners[type] ||= []).push(fn); },
  removeEventListener: (type, fn) => {
    const arr = docListeners[type];
    if (!arr) return;
    const i = arr.indexOf(fn);
    if (i >= 0) arr.splice(i, 1);
  },
  // CLOSE=empty: no message rows at all
  querySelectorAll: (sel) => {
    qsaCalls++;
    return sel !== ROW || process.env.CLOSE === "empty" ? [] : scenario.startsWith("guild-hidden") ? list.querySelectorAll(ROW) : lis;
  },
  querySelector: (sel) => ((AUTO || JUMP_CLIMB) && sel === ROW ? lis[0]
    : process.env.AUTO_DURING_BAR_WAIT === "1" && sel === ROW ? list.querySelectorAll(ROW)[0]
    : scenario.startsWith("guild-hidden") && sel === '[data-list-id="chat-messages"]' ? list : null),
  getElementById: (id) => {
    const m = id.match(/^message-username-(\d+)$/);
    const r = m && rendered[m[1]];
    if (!r) return null;
    const child = r.child !== undefined && el({ innerText: r.child });
    // the header's props, a level up the fiber, as Discord's message header has them
    const fiber = { memoizedProps: {}, return: r.author ? { memoizedProps: { author: r.author }, return: null } : null };
    return el({ innerText: r.innerText, querySelector: (sel) => (child && sel.includes("username") ? child : null),
      "__reactFiber$y": fiber });
  },
  createElement: (tag) => {
    const e = el({ tag });
    if (tag === "a") e.onClickHook = (a) => {
      // Discord's link interceptor: a same-origin anchor click routes in place, no reload
      // (the collector's jump rides it). NO_ROUTE=1 models a router that ignores the
      // synthetic click — nothing routes. (In a real tab a click the router ignores
      // still has the anchor's own activation: a full navigation onto the target — this
      // fixture's stay-put is the pessimistic model, kept because the give-up tests need
      // the panel alive on the same page. #366 r4.) A blob href (an object with parts)
      // is the download anchor: its click saves.
      if (typeof a.href === "string" && a.href.startsWith("/")) {
        if (process.env.NO_ROUTE !== "1") {
          sandbox.location.pathname = a.href; routed.push(a.href);
          // the route is a fetch away on real Discord: the old page unmounts only once it
          // lands, and any harvest in between re-collects the still-mounted old rows
          setTimeout(() => { lis.length = 0; loads = 0; }, 80);
        }
        return;
      }
      saved = a.href.parts.join("");
    };
    created.push(e);
    return e;
  },
  createTextNode: (text) => ({ textContent: text }),
  documentElement: { dataset: process.env.BRIDGE === "1" ? { leketBridge: "1", leketVersion: "9.9.9" } : {} },
};
let posted = null;
let postCount = 0;
const routed = []; // same-origin anchor clicks the interceptor routed in place
const assigns = []; // location.assign calls: full navigations, never in-place routes
const listeners = [];
const observed = [];
// The sandbox's timers, scaled: the collector's real waits (its 300 ms debounce, the 1 s
// Save wait, the 5 s ack timeout) all run inside the sandbox, so they take ~SCALE real
// time and the suite spends its wall on node startups, not sleeps. The bridge ack fires
// from postMessage below on node's bare 10 ms setTimeout and wins by expiry order (a
// 10 ms timer is due before a 250 ms scaled one), so an edit that raises the ack's delay
// above the scaled 5 s timeout, or scales the bare timer, breaks the BRIDGE:1 test.
// Date is NOT scaled: Date.now()-based thresholds (e.g. the 1.5 s re-click throttle at
// collector.js:449) run on the real clock against scaled timers, so a fixture relying on
// their ratio would pin a mix the real page never produces — the throttle's 1.5 s re-click
// retry is therefore unreachable from non-AUTO scenarios (a full scaled run is ~70 ms of
// real time, under the throttle), and a future fixture that wants that path needs a Date
// shim scaled by SCALE, not a bigger timer number. AUTO keeps its virtual
// clock, which paces the auto scenarios.
const SCALE = NAMED ? 1 / 1000 : 1 / 20;
const sandbox = {
  location: { pathname: `/channels/${IS_DM ? "@me" : GUILD}/${CHANNEL}`, origin: "https://discord.com" },
  // the bridge's side: it answers a handoff unless BRIDGE_ACK=0 (an extension reloaded since)
  postMessage: (data, origin) => {
    if (data.type !== "leket:export") return;
    posted = { data, origin };
    postCount++;
    if (process.env.BRIDGE_ACK !== "0") {
      const ackMs = process.env.BRIDGE_HARVEST_MID_HANDOVER === "1" ? 50 : 10;
      if (process.env.BRIDGE_HARVEST_MID_HANDOVER === "1") {
        // harvest a newer message while handOver() is still waiting for the bridge ack
        const midMsg = { id: snowflake(98), author: users.alice, content: "mid handover" };
        lis.push(el({ id: `chat-messages-${CHANNEL}-${midMsg.id}`, parentElement: null,
          "__reactFiber$x": { memoizedProps: { message: midMsg }, return: null } }));
        observed.forEach((cb) => cb([{ target: document.body }]));
      }
      // BRIDGE_ACK=too-soon: the bridge's refusal of a post within 10 s of the last one it took
      const answer = process.env.BRIDGE_ACK === "too-soon" ? { ok: false, reason: "too-soon" } : { ok: true };
      setTimeout(() => listeners.forEach((f) => f({ source: vm.runInContext("window", sandbox), data: { type: "leket:ack", id: data.id, ...answer } })), ackMs);
    }
  },
  addEventListener: (type, f) => { if (type === "message") listeners.push(f); },
  removeEventListener: (type, f) => { const i = listeners.indexOf(f); if (i >= 0) listeners.splice(i, 1); },
  document,
  alert: (s) => { throw new Error("alert: " + s); },
  console,
  getComputedStyle: (e) => ({ overflowY: (AUTO && e === scrollEl) || (process.env.AUTO_DURING_BAR_WAIT === "1" && e === list) || (JUMP_CLIMB && e === scrollEl) ? "auto" : "visible" }),
  requestAnimationFrame: (f) => {
    if (process.env.AUTO_HIDE_IN_WAIT || process.env.AUTO_HIDE_AFTER_RAF) {
      const id = ++rafSeq;
      const t = setTimeout(() => {
        if (!pendingRafs.has(id)) return;
        pendingRafs.delete(id);
        f();
        if (onNextRafDone) { const cb = onNextRafDone; onNextRafDone = null; cb(); }
      }, 5);
      pendingRafs.set(id, t);
      return id;
    }
    return f();
  },
  cancelAnimationFrame: (id) => {
    const t = pendingRafs.get(id);
    if (t) {
      clearTimeout(t);
      pendingRafs.delete(id);
      rafCancelled++;
    }
  },
  setTimeout: AUTO ? virtualSetTimeout
    : (f, ms, ...rest) => {
      if (NAMED) nameLog.waits.push(ms);
      // Save's 1 s wait lasts until the scenario ends it, however slow the machine
      if (ms === 1000 && process.env.AUTO_DURING_BAR_WAIT === "1" && process.env.STOP_AT) {
        endBarWait = f;
        return undefined;
      }
      return setTimeout(f, Math.max(1, Math.round(ms * SCALE)), ...rest);
    },
  clearTimeout,
  // the page's changes are announced by hand (mutated()), as Discord's DOM would
  MutationObserver: class { constructor(cb) { observed.push(cb); } observe() {} disconnect() {} },
  Blob: class { constructor(parts) { this.parts = parts; } },
  URL: { createObjectURL: (b) => b },
  WheelEvent: class {},
  BigInt, Date: AUTO ? VirtualDate : Date, JSON, Symbol, Map, Object, Array, Number, String,
};
sandbox.window = sandbox;
// TASK-115: the jump needs sessionStorage (the reload intent) and location.assign (the
// in-place route change the in-place path stands on)
sandbox.sessionStorage = (() => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
})();
// Discord routes in place: an assign moves the route without a reload. A reload-mimic is
// assign + re-run, which no scenario needs — the reload path is seeded directly instead
// (JUMP_INTENT=1, set before the collector runs).
// a real assign: a full document navigation. The fixture can't actually reload, so it
// records the call (and still moves the pathname); the reload path itself is seeded
// (JUMP_INTENT), never replayed.
sandbox.location.assign = (u) => { assigns.push(u); sandbox.location.pathname = u.slice(sandbox.location.origin.length); };
// JUMP_SKEW=1: the vm's clock jumps 21 s ahead once 500 real ms have passed — the
// settle loop's 20 s cap trips on its second tick, so the give-up path runs without a
// real 20 s wait. Date itself is kept (the collector constructs Dates for snowflake
// time); only static now() is shifted.
if (process.env.JUMP_SKEW === "1") {
  const armAt = Date.now() + 500;
  const RealDate = Date;
  sandbox.Date = class extends RealDate {
    static now() { return RealDate.now() + (RealDate.now() > armAt ? 21000 : 0); }
  };
}
// climb-skip moves the page's clock on by `later` ms
let endBarWait = null, later = 0;
if (NAMES === "climb-skip") {
  const RealDate = Date;
  sandbox.Date = class extends RealDate { static now() { return RealDate.now() + later; } };
}
// JUMP_INTENT=1 seeds a fresh own-channel intent; =foreign one pointing at another
// conversation; =stale one older than the 10-minute window. Only the first fills
// "start at"; every one is consumed either way.
if (process.env.JUMP_INTENT === "1") {
  sandbox.sessionStorage.setItem("leket-jump", JSON.stringify({ channel: CHANNEL, day: "2021-01-09", at: Date.now() }));
} else if (process.env.JUMP_INTENT === "foreign") {
  sandbox.sessionStorage.setItem("leket-jump", JSON.stringify({ channel: "999", day: "2021-01-09", at: Date.now() }));
} else if (process.env.JUMP_INTENT === "stale") {
  sandbox.sessionStorage.setItem("leket-jump", JSON.stringify({ channel: CHANNEL, day: "2021-01-09", at: Date.now() - 600001 }));
}
// guild-no-cache: the build keeps no module cache (req.c), only the factories (req.m);
// guild-registry: one store is exported, the rest only through Flux's Store.getAll()
const requireFn = (id) => modules[id].exports;
// factories as the bundle has them: a store's module names it in its source; another
// store's name that merely contains it ("SelectedGuildStore") doesn't count
const storeNames = { 5: "GuildMemberStore", 6: "GuildStore", 7: "GuildRoleStore", 8: "MessageReactionsStore", 9: "ChannelStore", 10: "UserStore" };
requireFn.m = Object.fromEntries(Object.keys(modules).map((id) => [id, storeNames[id]
  ? new Function(`return ${JSON.stringify(storeNames[id])};`)
  : () => "SelectedGuildStore"]));
if (scenario !== "guild-no-cache") {
  // guild-empty-cache: a cache with no store in it, where the factories must not be run
  requireFn.c = scenario === "guild-registry" ? { 4: { exports: new DecoyStore() }, 5: modules[5] }
    : scenario === "guild-empty-cache" ? { 3: modules[3], 4: { exports: { x: 1 } } } : modules;
}
if (scenario === "guild-registry") {
  Store.getAll = () => [modules[5].exports, modules[6].exports.ZP, modules[7].exports.default];
}
if ((scenario.startsWith("guild") || NAMED) && scenario !== "guild-no-stores") {
  // guild-two-runtimes: the runtime with the stores calls the callback first, then a
  // small one (as webpack chains runtimes on one chunk global)
  const small = (id) => ({ x: id });
  small.c = { 900: { exports: { x: 1 } } };
  small.m = { 900: () => {}, 901: () => {} };
  sandbox.webpackChunkdiscord_app = {
    push: ([, , cb]) => {
      cb(requireFn);
      if (scenario === "guild-two-runtimes") cb(small);
    },
    pop: () => {},
  };
}

const src = fs.readFileSync(path.join(__dirname, "../../src/modules/discord/collector.js"), "utf8");
vm.runInNewContext(src, sandbox);
lateLoaded = true;
if (growing) growing.text = "2 blocked messages";
const save = created.find((e) => e.tag === "button" && e.textContent === "Save");
// CLOSE=empty | ask | saved: what Save and Close do with nothing collected, with messages
// not yet saved (Close pressed twice), and after a Save (Close pressed once)
const CLOSE = process.env.CLOSE;
const close = created.find((e) => e.tag === "button" && e.textContent === "Close");
const panelEl = created.find((e) => e.id === "leket-panel");
// a change to the page, then the collector's 300 ms debounce (scaled like every sandbox
// timer, to 15 ms at 1/20): this wait is on node's real clock, so it scales the same way
// and adds an absolute 20 ms slack — a bare 350*SCALE would leave only 2.5 ms of margin
const mutated = (records = []) => { observed.forEach((cb) => cb(records)); return new Promise((r) => setTimeout(r, 300 * SCALE + 20)); };
(async () => {
  if (CLOSE === "empty") {
    const saveOff = save.disabled === true;
    close.onclick();
    return void process.stdout.write(JSON.stringify({ saveOff, saveCursor: save.style.cursor, closedAtOnce: !!panelEl.removed }));
  }
  if (CLOSE === "ask") {
    const saveOff = save.disabled === true;
    const collected = statusLine().textContent;
    const countsStyle = statusLine().style.cssText;
    // the panel's own heading line, which src/lib/panel-move.js finds by its "Leket:" start
    const heading = created.find((e) => e.tag === "div" && e.style.cssText && /font-weight:bold/.test(e.style.cssText)).textContent;
    const spoken = created.find((e) => e.id === "leket-close-ask");
    const spokenBefore = spoken ? spoken.textContent : null;
    close.click();
    const asking = { close: close.textContent, background: close.style.background, removed: !!panelEl.removed };
    const spokenAsking = spoken ? spoken.textContent : null;
    const closeAskAttrs = spoken ? { ...spoken.attrs } : null;
    // a message harvested while Close asks: the button's count grows with it
    const late = { id: snowflake(99), author: users.alice, content: "late" };
    lis.push(el({ id: `chat-messages-${CHANNEL}-${late.id}`, parentElement: null,
      "__reactFiber$x": { memoizedProps: { message: late }, return: null } }));
    await mutated();
    const grown = { close: close.textContent, spoken: spoken ? spoken.textContent : null };
    close.click();
    const panelStyle = created.find((e) => e.tag === "style").textContent;
    return void process.stdout.write(JSON.stringify({ saveOff, collected, heading, spokenBefore, asking, spokenAsking, closeAskAttrs,
      grown, panelStyle, countsStyle, removedAfterSecond: !!panelEl.removed, ...liveReport() }));
  }
  // CLOSE=midsave (with BRIDGE=1 BRIDGE_ACK=0): Save posts to an export tab that never
  // answers, and Close is confirmed while Save waits for that answer
  if (CLOSE === "midsave") {
    const first = save.click();
    close.click();
    close.click();
    // the confirmed Close cancels the wait at once: its ack listener is gone before any timeout
    const ackListenersAfterClose = listeners.length;
    await first;
    return void process.stdout.write(JSON.stringify({ removed: !!panelEl.removed, posts: postCount,
      downloaded: created.some((e) => e.tag === "a"), ackListenersAfterClose }));
  }
  if (CLOSE === "hide-idle") {
    const before = statusLine().textContent;
    fireVisibility(true);
    const hiddenStatus = statusLine().textContent;
    fireVisibility(false);
    const visListenersBeforeClose = docListeners.visibilitychange.length;
    close.click();
    close.click();
    const visListenersAfterClose = docListeners.visibilitychange.length;
    return void process.stdout.write(JSON.stringify({
      before, hiddenStatus, visListenersBeforeClose, visListenersAfterClose, removed: !!panelEl.removed,
    }));
  }
  if (process.env.JUMP) {
    const jumpBox = created.find((e) => e.tag === "input" && e.name === "jump-to");
    const jumpBtn = created.find((e) => e.tag === "button" && e.textContent === "Jump");
    const jumpErr = () => created.find((e) => e.id === "leket-jump-error").textContent;
    const intent = () => { try { return sandbox.sessionStorage.getItem("leket-jump"); } catch { return null; } };
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    // the reload path: an intent seeded before boot fills "start at" and says so, and
    // leaves the climb to the user's press
    if (process.env.JUMP === "intent") {
      return void process.stdout.write(JSON.stringify({
        startAt: dateBox("start-at").value, autoLabel: autoButton().textContent, intentAfter: intent(),
        jumpError: jumpErr(), spoken: statusLiveEl() ? statusLiveEl().textContent : null,
      }));
    }
    if (process.env.JUMP === "bad" || process.env.JUMP === "other") {
      // "other" with OTHER_GUILD set points at the right channel id under a wrong
      // guild segment — the r4 check reads the guild too, not just the channel
      jumpBox.value = process.env.JUMP === "bad" ? "https://example.com/channels/1/2/3"
        : `https://discord.com/channels/${process.env.OTHER_GUILD || (IS_DM ? "999" : GUILD)}/424242/${snowflake(9)}`;
      jumpBtn.onclick();
      return void process.stdout.write(JSON.stringify({
        jumpError: jumpErr(), pathname: sandbox.location.pathname, startAt: dateBox("start-at").value, intentAfter: intent(),
        focused: !!jumpBox.focused, jumpInvalid: jumpBox.getAttribute("aria-invalid"),
        jumpDescribed: jumpBox.getAttribute("aria-describedby"),
      }));
    }
    // e2e (and its siblings below): paste a message's link, Jump routes in place the way
    // Discord routes its own link clicks (the anchor interceptor), the anchor message
    // renders (the observer sees it), and the climb the jump started runs; the save then
    // carries the filled day. NO_ROUTE=1 + JUMP_SKEW=1 variants exercise the give-up
    // path: the armed reload offer, and closing the panel mid-settle.
    const target = snowflake(9);
    const link = `https://discord.com/channels/${IS_DM ? "@me" : GUILD}/${CHANNEL}/${target}`;
    const runAndSave = async () => {
      let saw = 0, wasStop = false;
      for (let i = 0; i < 4000; i++) {
        const isStop = autoButton().textContent === "Stop";
        if (isStop && !wasStop) saw++;
        wasStop = isStop;
        if (saw >= 1 && !isStop) break;
        await sleep(1);
      }
      while (autoButton().textContent !== "Auto-scroll") await sleep(1);
      await save.onclick();
      const d = JSON.parse(posted.data.json);
      return { sawRuns: saw, status: statusLine().textContent, start_at: d.start_at,
        startAt: dateBox("start-at").value, intentAfter: intent(), jumpError: jumpErr(),
        pathname: sandbox.location.pathname, routed: routed.length, assignTo: assigns.at(-1) ?? null,
        spokenAll: statusAnnouncements };
    };
    if (process.env.JUMP === "during-run") {
      // a climb already going (empty date fields: it climbs toward the very start, so
      // it is still running when the jump lands): the first press asks about what the
      // climb collected, the second stops it, discards its chunk and routes — the fresh
      // climb starts from the anchor
      autoButton().onclick();
      let first = false;
      for (let i = 0; i < 4000 && !first; i++) {
        if (autoButton().textContent === "Stop") first = true;
        await sleep(1);
      }
      jumpBox.value = link;
      jumpBtn.onclick();
      const armedLabel = jumpBtn.textContent;
      jumpBtn.onclick(); // the confirm: stop the climb, discard, route
      await mutated(); // the <a>-append harvest, while the old page is still mounted
      await sleep(100); // the route's fetch lands: the old page unmounts
      const jumped = { id: target, author: users.alice, content: "jumped to" };
      lis.push(el({ id: `chat-messages-${CHANNEL}-${jumped.id}`, parentElement: scrollEl,
        "__reactFiber$x": { memoizedProps: { message: jumped }, return: null } }));
      await mutated();
      const r = await runAndSave();
      r.spokenAll = statusAnnouncements;
      return void process.stdout.write(JSON.stringify({ armedLabel, ...r }));
    }
    if (process.env.JUMP === "rejump") {
      // a third press while the second's settle is still in flight (the route's fetch
      // hasn't landed): it cancels that settle — nothing is collected, so no new ask —
      // and restarts it; one whole climb runs, from the one route, and saves
      jumpBox.value = link;
      jumpBtn.onclick();
      const armedLabel = jumpBtn.textContent;
      jumpBtn.onclick(); // confirm: discard, route, settle in flight
      jumpBtn.onclick(); // re-press mid-fetch: cancels the settle, routes again
      await sleep(100); // both fetches land (two unmount timers; the second is a no-op)
      const jumped = { id: target, author: users.alice, content: "jumped to" };
      lis.push(el({ id: `chat-messages-${CHANNEL}-${jumped.id}`, parentElement: scrollEl,
        "__reactFiber$x": { memoizedProps: { message: jumped }, return: null } }));
      await mutated();
      return void process.stdout.write(JSON.stringify({ armedLabel, ...(await runAndSave()) }));
    }
    if (process.env.JUMP === "auto-mid-settle") {
      // Auto-scroll pressed while the settle runs, in a hidden tab (so the settle's stop
      // redraws the panel): Save must still be held as the settle stops that climb
      jumpBox.value = link;
      jumpBtn.onclick();
      jumpBtn.onclick(); // the confirm: discard, route, settle in flight
      await mutated(); // the old page is collected again, so Save has something to hold
      fireVisibility(true);
      autoButton().onclick();
      let saveOffAtStop = null;
      onAnnounce = (text) => { if (/^Auto-scroll stopped/.test(text)) saveOffAtStop = save.disabled; };
      await sleep(100); // the fetch lands: the old page unmounts
      const jumped = { id: target, author: users.alice, content: "jumped to" };
      lis.push(el({ id: `chat-messages-${CHANNEL}-${jumped.id}`, parentElement: scrollEl,
        "__reactFiber$x": { memoizedProps: { message: jumped }, return: null } }));
      await mutated();
      for (let i = 0; i < 4000 && saveOffAtStop === null; i++) await sleep(1);
      fireVisibility(false);
      return void process.stdout.write(JSON.stringify({ saveOffAtStop, ...(await runAndSave()) }));
    }
    if (process.env.JUMP === "e2e") {
      // the round-3 race: after the confirm, the route is a fetch away — the old page
      // stays mounted long enough for the observer harvest (the <a> append fires one on
      // real Discord) to re-collect the island the discard just cleared. The first
      // mutated() models exactly that harvest; the route lands at +80 ms
      jumpBox.value = link;
      jumpBtn.onclick();
      const armedLabel = jumpBtn.textContent;
      jumpBtn.onclick(); // the confirm: discard the island, then route
      await mutated(); // the <a>-append harvest: re-collects the still-mounted island
      await sleep(100); // the fetch lands: the old page unmounts
      const jumped = { id: target, author: users.alice, content: "jumped to" };
      lis.push(el({ id: `chat-messages-${CHANNEL}-${jumped.id}`, parentElement: scrollEl,
        "__reactFiber$x": { memoizedProps: { message: jumped }, return: null } }));
      await mutated();
      return void process.stdout.write(JSON.stringify({ armedLabel, ...(await runAndSave()) }));
    }
    if (process.env.JUMP === "discard-state") {
      // a climb ran to its stop-at and SAVED (its result says "as asked"), then the jump
      // discards the chunk: the new chunk's save must not inherit that reach — its own
      // climb runs free (the stop-at is cleared), so any reach it reported is inherited
      dateBox("stop-at").value = process.env.STOP_AT || "2021-01-01";
      autoButton().onclick();
      for (let i = 0; i < 4000; i++) { if (i > 10 && autoButton().textContent === "Auto-scroll") break; await sleep(1); }
      await sleep(50); // the outcome renders a tick after the label flips back
      await save.onclick();
      const firstSaveStatus = statusLine().textContent;
      dateBox("stop-at").value = "";
      jumpBox.value = link;
      jumpBtn.onclick();
      const armedLabel = jumpBtn.textContent; // a saved chunk has nothing unsaved: no ask
      jumpBtn.onclick(); // the jump: discard the chunk, provenance included, route
      await mutated(); // the <a>-append harvest, while the old page is still mounted
      await sleep(100); // the fetch lands
      const jumped = { id: target, author: users.alice, content: "jumped to" };
      lis.push(el({ id: `chat-messages-${CHANNEL}-${jumped.id}`, parentElement: scrollEl,
        "__reactFiber$x": { memoizedProps: { message: jumped }, return: null } }));
      await mutated();
      for (let i = 0; i < 4000; i++) { if (i > 10 && autoButton().textContent === "Auto-scroll") break; await sleep(1); }
      await sleep(50);
      await save.onclick();
      const d = JSON.parse(posted.data.json);
      return void process.stdout.write(JSON.stringify({
        armedLabel, firstSaveStatus, status: statusLine().textContent, startAt: dateBox("start-at").value,
        reached_since: d.reached_since ?? null, hiddenGroups: (d.hidden_groups?.groups || []).length,
      }));
    }
    if (process.env.JUMP === "during-save") {
      // a Save in flight disables Jump: an armed press during the handover would
      // otherwise discard past savedCount's bookkeeping (round 3)
      const saving = save.onclick();
      const disabledDuringSave = jumpBtn.disabled;
      await saving;
      return void process.stdout.write(JSON.stringify({ disabledDuringSave, armedLabel: jumpBtn.textContent }));
    }
    if (process.env.JUMP === "close-during-settle") {
      // nothing unsaved (a save just completed), so Jump routes at once and the settle
      // is in flight when the panel closes — the settle must end with it, leaving
      // nothing driving a removed panel, and the reload intent dies with the panel
      await save.onclick();
      jumpBox.value = link;
      jumpBtn.onclick();
      await sleep(300);
      const spokenBeforeClose = statusLiveEl() ? statusLiveEl().textContent : null;
      close.onclick();
      await sleep(300);
      return void process.stdout.write(JSON.stringify({
        removed: !!panelEl.removed,
        autoLabel: autoButton() ? autoButton().textContent : null,
        spokenBeforeClose,
        spoken: statusLiveEl() ? statusLiveEl().textContent : null, routed: routed.length,
        intentAfter: intent(),
      }));
    }
    // stall: the route lands but the anchor never enters seen (its row never renders —
    // a blocked author's message folded behind a bar). The r4 settle stops waiting after
    // its grace and starts the climb on the landed page anyway — the give-up's reload
    // offer would loop here (the reload lands on the same anchor, behind the same bar).
    if (process.env.JUMP === "stall") {
      jumpBox.value = link;
      jumpBtn.onclick();
      const armedLabel = jumpBtn.textContent; // the pre-route ask (7 collected)
      jumpBtn.onclick(); // the confirm: discard, route (fetch in flight)
      await sleep(100); // the fetch lands: the old page unmounts, the anchor never renders
      const neighbour = { id: String(BigInt(target) + 1n), author: users.alice, content: "a neighbour" };
      lis.push(el({ id: `chat-messages-${CHANNEL}-${neighbour.id}`, parentElement: scrollEl,
        "__reactFiber$x": { memoizedProps: { message: neighbour }, return: null } }));
      await mutated();
      // the settle's grace is 80 ticks (20 s); wait for the climb it starts on the landed page
      let climbStarted = false, spokenAtClimb = null;
      for (let i = 0; i < 4000 && !climbStarted; i++) {
        if (autoButton().textContent === "Stop") {
          climbStarted = true;
          spokenAtClimb = statusLiveEl().textContent;
        }
        await sleep(1);
      }
      const r = await runAndSave();
      return void process.stdout.write(JSON.stringify({
        armedLabel, climbStarted, spokenAtClimb, assignBefore: assigns.at(-1) ?? null,
        reloadLabel: /^Jump and discard/.test(jumpBtn.textContent) ? jumpBtn.textContent : null,
        saveDisabledAfter: save.disabled, // the settle is over: Save must be back (review #368 r2)
        pathname: sandbox.location.pathname, ...r,
      }));
    }
    // late-anchor: the anchor renders a few ticks after the route lands — mid-grace,
    // not at once (e2e) and not at never (stall). The settle uses it: the climb starts
    // from the link and "start at" fills with the link's day (review #368, finding 2).
    if (process.env.JUMP === "late-anchor") {
      jumpBox.value = link;
      jumpBtn.onclick();
      const armedLabel = jumpBtn.textContent; // the pre-route ask (7 collected)
      jumpBtn.onclick(); // the confirm: discard, route (fetch in flight)
      await sleep(100); // the fetch lands: the old page unmounts
      const jumped = { id: target, author: users.alice, content: "jumped to" };
      lis.push(el({ id: `chat-messages-${CHANNEL}-${jumped.id}`, parentElement: scrollEl,
        "__reactFiber$x": { memoizedProps: { message: jumped }, return: null } }));
      await mutated(); // the anchor's row mounts on the landed page
      let climbStarted = false;
      for (let i = 0; i < 4000 && !climbStarted; i++) {
        if (autoButton().textContent === "Stop") climbStarted = true;
        await sleep(1);
      }
      const r = await runAndSave();
      return void process.stdout.write(JSON.stringify({
        armedLabel, climbStarted, pathname: sandbox.location.pathname, ...r,
      }));
    }
    if (process.env.JUMP === "save-race") {
      // a Save pressed while a settle is in flight (review r4): the save's bar wait is
      // the window (this scenario runs on guild-hidden, whose bars hold the wait open),
      // and the settle must not reset or start the climb under a save in flight — it
      // waits, then discards and climbs. The anchor rendering inside the wait mirrors
      // the real page (its route lands well inside a 1 s bar wait).
      jumpBox.value = link;
      jumpBtn.onclick();
      const armedLabel = jumpBtn.textContent; // the pre-route ask (the island is unsaved)
      jumpBtn.onclick(); // the confirm: reset, route, settle in flight
      const jumped = { id: target, author: users.alice, content: "jumped to" };
      lis.push(el({ id: `chat-messages-${CHANNEL}-${jumped.id}`, parentElement: scrollEl,
        "__reactFiber$x": { memoizedProps: { message: jumped }, return: null } }));
      await mutated(); // the anchor renders into the still-mounted page
      const saveDisabledMidSettle = save.disabled; // held while the settle runs (review #368 r2)
      const saving = save.onclick(); // the save opens its bar wait now (the direct call
      // ignores disabled — in the real tab the button can't be clicked mid-settle, so
      // the settle's saving-check below is defence)
      await sleep(40); // mid-wait: without the settle's saving-check a tick starts the climb here
      const autoDuringSave = autoButton().textContent;
      await saving;
      const island = JSON.parse(posted.data.json);
      // the fixture's unmount timer lands around the save's end, and the settle's next
      // tick starts the climb on the landed page — a real tab remounts the route's rows,
      // so make sure the page has rows to climb on either way
      if (!lis.length) {
        lis.push(el({ id: `chat-messages-${CHANNEL}-${jumped.id}`, parentElement: scrollEl,
          "__reactFiber$x": { memoizedProps: { message: jumped }, return: null } }));
        await mutated();
      }
      const r = await runAndSave();
      return void process.stdout.write(JSON.stringify({
        armedLabel, autoDuringSave, saveDisabledMidSettle, islandMessages: island.messages.length, ...r,
      }));
    }
    // giveup-edit: the route never lands (NO_ROUTE) and the clock skips past the give-up
    // (JUMP_SKEW): Jump arms the reload offer — and once it has, Save must be usable
    // again without another Jump press. Round 2's regression: the spent settle-timer id
    // stayed set through giveUp(), so syncButtons kept Save disabled until a new jump
    // (review #368 round 2, finding 1 — this scenario reddened it).
    if (process.env.JUMP === "giveup-edit") {
      jumpBox.value = link;
      jumpBtn.onclick();
      const armedLabel = jumpBtn.textContent; // the pre-route ask (7 collected)
      jumpBtn.onclick(); // the confirm: discard, route — NO_ROUTE keeps the tab put
      await mutated(); // the <a>-append harvest re-collects the still-mounted island,
      // so the give-up has something to offer keeping (e2e's race, review #368 r2)
      for (let i = 0; i < 4000; i++) {
        if (/^Jump and discard/.test(jumpBtn.textContent)) break; // the give-up re-armed
        await sleep(1);
      }
      const reloadLabel = jumpBtn.textContent;
      jumpBox.value = ""; // editing the field disarms the offer
      for (const fn of jumpBox.listeners.input || []) fn({ type: "input" });
      const saveDisabledAfterEdit = save.disabled;
      return void process.stdout.write(JSON.stringify({
        armedLabel, reloadLabel, saveDisabledAfterEdit, jumpError: jumpErr(),
      }));
    }
    if (process.env.JUMP === "fallback-empty") {
      // nothing collected: a save just completed (savedCount catches up with seen), so
      // the give-up path reloads at once instead of offering the armed discard
      await save.onclick();
      jumpBox.value = link;
      jumpBtn.onclick();
      let seenAssign = false;
      for (let i = 0; i < 4000 && !seenAssign; i++) { if (assigns.length) { seenAssign = true; break; } await sleep(1); }
      return void process.stdout.write(JSON.stringify({
        assignTo: assigns.at(-1) ?? null, armedLabel: jumpBtn.textContent,
        pathname: sandbox.location.pathname, startAt: dateBox("start-at").value,
      }));
    }
  }
  if (AUTO) {
    fillDates();
    const st = statusLine();
    const auto = autoButton();
    let statusAfterPreSave = null, statusOnRestart = null, liveOnRestart = null;
    if (process.env.AUTO_RESTART_AFTER_SAVE === "1") {
      await save.onclick();
      statusAfterPreSave = st.textContent;
    }
    if (process.env.AUTO_START_HIDDEN === "1") {
      document.hidden = true;
      document.visibilityState = "hidden";
      auto.onclick();
      statusWhileHidden = st.textContent;
      loadsAtHide = loads;
      await new Promise((r) => setTimeout(r, 15));
      vnow += Number(process.env.AUTO_HIDE_MS) || 600000;
      loadsAfterHiddenWait = loads;
      fireVisibility(false);
      statusOnResume = st.textContent;
    } else {
      auto.onclick();
      if (process.env.AUTO_RESTART_AFTER_SAVE === "1") {
        statusOnRestart = st.textContent;
        // the live region at run start, before the run's first progress announce
        liveOnRestart = statusLiveEl().textContent;
      }
      if (process.env.AUTO_HIDE_STOP_RESTART === "1") {
        // hide at the long rest, Stop while hidden, back to visible, Auto-scroll again: the
        // combined long-rest interruption the separate stop-mid-rest and hide-mid-rest runs
        // don't cover; the hide machinery above needs AUTO_HIDE_AT_STEP=rest + AUTO_HIDE_STOP=1
        while (auto.textContent !== "Auto-scroll") await new Promise((r) => setTimeout(r, 1));
        auto.onclick();
      }
    }
    while (auto.textContent !== "Auto-scroll") await new Promise((r) => setTimeout(r, 1));
    let mutReport = null;
    if (process.env.AUTO_MUTATE_AFTER_END === "1") {
      const beforeMut = st.textContent;
      const q0 = qsaCalls;
      await mutated([{ target: st }]);
      const qsaPanelDelta = qsaCalls - q0;
      const afterPanelMut = st.textContent;
      const q1 = qsaCalls;
      await mutated([{ target: document.body }]);
      const qsaExtDelta = qsaCalls - q1;
      const afterExtMut = st.textContent;
      const q2 = qsaCalls;
      await mutated([{ target: st }, { target: document.body }]);
      const qsaMixedDelta = qsaCalls - q2;
      mutReport = { beforeMut, qsaPanelDelta, afterPanelMut, qsaExtDelta, afterExtMut, qsaMixedDelta };
    }
    // DATE_FIX_AFTER_BLOCK=field: once Auto-scroll has refused, that field is cleared as
    // typing would, and the report is taken without pressing anything again
    const blocked = process.env.DATE_FIX_AFTER_BLOCK ? dateReport() : null;
    if (blocked) fixDate(process.env.DATE_FIX_AFTER_BLOCK);
    return void process.stdout.write(JSON.stringify({
      paces, restNotes, restLoads, loads, status: st.textContent, ...dateReport(), blocked,
      statusWhileHidden, loadsAtHide, loadsAfterHiddenWait, statusAfterStopWhileHidden, statusOnResume,
      statusAfterMidSave, statusAfterPreSave, statusOnRestart, liveOnRestart, rafCancelled, mutReport, ...liveReport(),
    }));
  }
  if (process.env.AUTO_DURING_BAR_WAIT === "1") {
    // #294 low + review: starting Auto-scroll (and even having it finish on stop-at) during
    // Save's 1 s blocked-bar wait keeps "Opening blocked/ignored messages…" visible until the
    // wait ends, without losing Auto-scroll's terminal announcement or Save's final result
    fillDates();
    list.scrollHeight = 2000;
    list.clientHeight = 500;
    list.scrollTop = 0;
    list.dispatchEvent = () => {};
    const st = statusLine();
    const auto = autoButton();
    const savingP = save.onclick();
    const statusDuringWait = st.textContent;
    auto.onclick();
    const statusAfterAutoStart = st.textContent;
    let statusAfterAutoFinishDuringWait = null;
    if (process.env.STOP_AT) {
      while (auto.textContent !== "Auto-scroll") await new Promise((r) => setTimeout(r, 1));
      statusAfterAutoFinishDuringWait = st.textContent;
      endBarWait();
    }
    await savingP;
    const statusAfterSave = st.textContent;
    if (auto.textContent === "Stop") auto.onclick();
    return void process.stdout.write(JSON.stringify({
      statusDuringWait, statusAfterAutoStart, statusAfterAutoFinishDuringWait, statusAfterSave, ...liveReport(),
    }));
  }
  if (returning) {
    const at = list.children.indexOf(returning);
    list.children.splice(at, 1);
    await mutated();
    list.add(redraw(false), at);
    await mutated();
  }
  if (lateSnapshots) {
    lateSnapshots.messageSnapshots = [{ message: { content: "late words", attachments: [], embeds: [] } }];
    await mutated();
  }
  fillDates();
  // the status line, read before Save overwrites it
  const status = statusLine();
  const panel = status.textContent;
  // CLOSE=saved: Save is pressed twice, the second while the first is still under way
  if (NAMES.startsWith("climb")) autoButton().onclick();
  // a second message loading means the pause after the first step has been set; climb-skip
  // waits for the long rest, over as many reactions as cap has
  while (NAMES === "climb-wait" ? loads < 2 : NAMES === "climb-skip" && autoButton().textContent === "Stop" && !/resting for up to a minute/.test(statusLine().textContent)) await new Promise((r) => setTimeout(r, 1));
  if (NAMES === "hidden") fireVisibility(true);
  const first = save.onclick();
  if (NAMED) nameLog.start = statusLine().textContent;
  if (NAMES === "climb-skip") {
    later = 60000;
    await mutated();
    nameLog.minuteOn = statusLine().textContent;
    if (process.env.GONE === "1") lis.length = 0;
    else breakDate("start-at");
    skipButton().click();
    await first;
    nameLog.autoAfter = autoButton().textContent;
  }
  let saveOffDuringSave = null;
  if (CLOSE === "saved") {
    saveOffDuringSave = save.disabled === true;
    await save.onclick();
  }
  await first;
  if (NAMED) {
    if (NAMES === "close") return void process.stdout.write(JSON.stringify({ names: nameLog, removed: !!panelEl.removed, downloaded: created.some((e) => e.tag === "a") }));
    if (NAMES === "late" || NAMES.endsWith("again")) {
      nameLog.first = JSON.parse(saved).messages[7].reactions;
      if (nameLog.late) nameLog.late();
      await save.onclick();
    }
  }
  const link = created.find((e) => e.tag === "a");
  const out = link
    ? { file: link.download, export: JSON.parse(saved) }
    : { file: posted.data.file, export: JSON.parse(posted.data.json) };
  if (posted) out.posted = { ...posted.data, json: undefined, origin: posted.origin };
  if (NAMED) out.names = { ...nameLog, late: undefined, spoken: statusAnnouncements, skipAfter: skipButton().style.display };
  // each label wrapping a non-checkbox input: its visible words, and the input's name,
  // type and range
  const fieldLabels = created
    .filter((e) => e.tag === "label" && e.children.some((c) => c.tag === "input" && c.type !== "checkbox"))
    .map((l) => {
      const input = l.children.find((c) => c.tag === "input" && c.type !== "checkbox");
      const words = l.children.filter((c) => !c.tag).map((c) => c.textContent).join("");
      return { words, name: input.name, type: input.type, min: input.min, max: input.max,
        describedby: input.getAttribute("aria-describedby") };
    });
  // the climb-direction note by its id (review round 2: an exact lookup pins the id the
  // aria-describedby wiring depends on, unlike a text match over every text div)
  const directionNote = created.find((e) => e.id === "leket-direction-note");
  const panelNotes = directionNote ? [directionNote.textContent] : [];
  if (CLOSE === "saved") {
    out.saveOffDuringSave = saveOffDuringSave;
    out.saves = created.filter((e) => e.tag === "a").length + postCount;
    out.closeAfterSave = close.textContent;
    close.onclick();
    out.closedAtOnceAfterSave = !!panelEl.removed;
  }
  if (process.env.MUTATE_AFTER_SAVE === "1") {
    const beforeMut = status.textContent;
    const q0 = qsaCalls;
    await mutated([{ target: status }]);
    const qsaPanelDelta = qsaCalls - q0;
    const afterPanelMut = status.textContent;
    const q1 = qsaCalls;
    await mutated([{ target: document.body }]);
    const qsaExtDelta = qsaCalls - q1;
    const afterExtMut = status.textContent;
    // a new unsaved message brings no fresh warning: the held Save result stays and counts it
    // (TASK-120)
    const newer = { id: snowflake(99), author: users.alice, content: "after save" };
    lis.push(el({ id: `chat-messages-${CHANNEL}-${newer.id}`, parentElement: null,
      "__reactFiber$x": { memoizedProps: { message: newer }, return: null } }));
    await mutated([{ target: document.body }]);
    const afterNewMsg = status.textContent;
    out.mutReport = { beforeMut, qsaPanelDelta, afterPanelMut, qsaExtDelta, afterExtMut, afterNewMsg };
  }
  if (process.env.MUTATE_AFTER_SAVE_SHUT) {
    // guild-hidden: after the Save, a new unsaved message arrives under the held Save result
    // and a blocked/ignored bar mounts under it whose group never opens. The arrival harvest
    // runs on the real clock, still inside the 1.5 s re-click throttle, so it is plain (no
    // bar is clicked, no warning changes); the fake then shifts the sandbox clock 2 s forward
    // per harvest to let the clicks through — the third try makes a group shut, and its
    // WOULD NOT OPEN warning grows past the snapshot the hold took at Save.
    // "alone": the bar mounts with no message; "told": neither does, and only the bar the
    // Save already called unopened runs out of tries. "moved": the top bar never opens
    // either, and an older message loads above it. "above": older messages load above the
    // top bar, which had opened, the first of them another bar that never opens; then a
    // second Save
    const how = process.env.MUTATE_AFTER_SAVE_SHUT;
    let shiftMs = 0;
    const shutBar = bar("1 blocked message", [{ id: hiddenId(8, 1), author: { id: "7", username: "blocked_u", globalName: "Blocked" }, content: "shut bar" }], true);
    const arrival = { id: snowflake(97), author: users.alice, content: "after save, shut bar" };
    const at = list.children.length;
    if (how === "1") list.add(rowNode(arrival), at);
    if (how === "1" || how === "alone") list.add(shutBar, list.children.length);
    if (how === "moved" || how === "above") list.add(rowNode({ id: hiddenId(1, -9), author: users.alice, content: "older" }), 0);
    if (how === "above") list.add(shutBar, 0);
    await mutated([{ target: document.body }]);
    const statusAfterArrival = status.textContent;
    sandbox.Date = class extends Date { static now() { return Date.now() + shiftMs; } };
    shiftMs = 2000;
    await mutated([{ target: document.body }]);
    shiftMs = 4000;
    await mutated([{ target: document.body }]);
    shiftMs = 6000;
    await mutated([{ target: document.body }]);
    const statusAfterShut = status.textContent;
    out.shutReport = { statusAfterArrival, statusAfterShut };
    if (how === "above") {
      await save.onclick();
      out.shutReport.second = JSON.parse(saved);
    }
  }
  if (process.env.MUTATE_AFTER_SAVE_SWAP === "1") {
    // the count-swap case (TASK-87's never-hide guarantee): group A (the never-opens
    // "3 blocked messages" bar) must be SHUT when the hold snapshots, then A OPENS while a
    // new bar B newly shuts — the shut COUNT is unchanged (1 -> 1), so a count snapshot
    // would keep the hold up and hide B's fresh WOULD NOT OPEN warning; a snapshot of the groups
    // releases it. The clock shifts (same trick as the shut block) drive A past the
    // 1.5 s re-click throttle to tries >= 3, then a second Save takes the snapshot with A
    // shut
    let shiftMs = 0;
    sandbox.Date = class extends Date { static now() { return Date.now() + shiftMs; } };
    const blockedAuthor = { id: "7", username: "blocked_u", globalName: "Blocked" };
    shiftMs = 2000;
    await mutated([{ target: document.body }]);
    shiftMs = 4000;
    await mutated([{ target: document.body }]);
    await save.onclick();
    // A opens: its Show button reads Hide (Discord opened it server-side); the next harvest
    // sees the open state
    stuckBar.children.find((c) => c.role === "button").text = "Hide messages";
    const swapBar = bar("1 blocked message", [{ id: hiddenId(12, 1), author: blockedAuthor, content: "swap bar" }], true);
    const arrival = { id: snowflake(97), author: users.alice, content: "after save, swap bar" };
    const at = list.children.length;
    list.add(rowNode(arrival), at);
    list.add(swapBar, at + 1);
    shiftMs = 6000;
    await mutated([{ target: document.body }]);
    shiftMs = 8000;
    await mutated([{ target: document.body }]);
    shiftMs = 10000;
    await mutated([{ target: document.body }]);
    const statusAfterSwap = status.textContent;
    out.swapReport = { statusAfterSwap };
  }
  process.stdout.write(JSON.stringify({ ...out, status: status.textContent, panel, downloaded: !!link, fieldLabels, panelNotes, ...dateReport(), ...liveReport() }));
})();
