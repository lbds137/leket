// src/modules/discord/collector.js on a fake Discord page (test/fixtures/fake_page.cjs).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { render } from "../src/lib/render.js";
import { unread } from "../src/lib/unread.js";
import { mergeSaves, render as transcript } from "../src/modules/discord/convert.js";

const RUN = fileURLToPath(new URL("./fixtures/fake_page.cjs", import.meta.url));
// One page per (scenario, args, env): the same key always prints the same JSON, so each
// run is memoised and concurrent callers await one in-flight spawn; each caller gets its
// own structuredClone of the parsed page, so no test's in-place edit can reach another
// test's input. WARM lists every key the file asks for and is warmed through a small pool
// at startup; the last test guards that list both ways — a call site without its WARM
// entry, and a WARM entry no test asks for.
const keyOf = (scenario, args = [], env = {}) => JSON.stringify([scenario, args, env]);
const pages = new Map();
// every call records its origin, warmed or not — the pool's load-time warm-ups own the
// memo, so a first-request-only record would never name the tests' keys
const askedByTests = new Set();
const askedByWarm = new Set();
const runPage = async (scenario, args = [], env = {}, origin = "test") => {
  const key = keyOf(scenario, args, env);
  (origin === "warm" ? askedByWarm : askedByTests).add(key);
  if (!pages.has(key)) {
    const run = new Promise((resolve, reject) => {
      execFile("node", [RUN, scenario, ...args], { env: { ...process.env, ...env }, encoding: "utf8" },
        (e, stdout) => {
          if (e) return reject(e);
          let parsed;
          try { parsed = JSON.parse(stdout); }
          catch (err) { return reject(new Error(`fake_page ${scenario} printed unparseable output (${err.message}); first 200 chars: ${JSON.stringify(stdout.slice(0, 200))}`)); }
          resolve(parsed);
        });
    });
    run.catch(() => {}); // a warm-up nobody has awaited yet must not read as an unhandled rejection
    pages.set(key, run);
  }
  const page = await pages.get(key);
  return structuredClone(page);
};
const exportOf = async (scenario, ...args) => {
  const d = (await runPage(scenario, args)).export;
  return [d, new Map(d.participants.map((p) => [`${p.id}|${p.username}`, p]))];
};
const names = (roles) => roles.map((r) => r.name);

// Every distinct page the file asks for, derived from the call sites (the memo collapses
// repeats). The pool is narrow on purpose: ~30 node processes at once is a herd on 4 cores.
const WARM = [
  ["guild"],
  ["guild", ["Discord | #general | Test Server"]],
  ["guild", ["• Discord | #general | Test Server"]],
  ["guild", ["(3) Discord | #general | Test Server"]],
  ["guild-guildstore-roles"],
  ["guild-no-stores"],
  ["guild-no-cache"],
  ["guild-registry"],
  ["guild-unnamed"],
  ["guild-two-runtimes"],
  ["guild-empty-cache"],
  ["guild-no-getmember"],
  ["guild-throwing-getmember"],
  ["guild-hidden"],
  ["guild-hidden-returns"],
  ["guild-hidden-inside"],
  ["guild-hidden-throws"],
  ["dm"],
  ["dm", [], { BRIDGE: "1" }],
  ["dm", [], { BRIDGE: "1", BRIDGE_ACK: "0" }],
  ["dm", [], { BRIDGE: "1", BRIDGE_ACK: "too-soon", CLOSE: "saved" }],
  ["dm", [], { CLOSE: "empty" }],
  ["dm", [], { CLOSE: "ask" }],
  ["dm", [], { CLOSE: "saved" }],
  ["dm", [], { CLOSE: "saved", BRIDGE: "1" }],
  ["dm", [], { CLOSE: "midsave", BRIDGE: "1", BRIDGE_ACK: "0" }],
  ["guild-hidden", [], { CLOSE: "midsave", BRIDGE: "1", BRIDGE_ACK: "0" }],
  ["dm", [], { START_AT: "2021-01-04" }],
  ["dm", [], { START_AT: "2021-01-10" }],
  ["dm", [], { START_AT: "2021-01-08" }],
  ["dm", [], { DATE_BAD: "start-at" }],
  ["dm-forward"],
  ["dm-extras"],
  ["dm-old-avatar"],
  ["dm-gone-avatar"],
  ["dm-names"],
  ["dm-group-names"],
  ["guild-names"],
  ...["silent", "silent-again", "late", "again", "skip", "close", "loaded", "cap", "partial", "live", "same", "climb", "climb-wait", "climb-skip", "changed", "changed-loaded", "changed-again", "new", "no-bus", "hidden"].map((NAMES) => ["guild-names", [], { NAMES }]),
  ["dm-names", [], { NAMES: "both" }],
  ["dm-names", [], { NAMES: "no-user" }],
  ["dm-extras", [], { BARE: "1" }],
  ["dm-extras", [], { ODD: "1" }],
  ["dm-extras", [], { ODD: "one" }],
  ["guild-names", [], { NAMES: "climb-skip", GONE: "1" }],
  ["auto"],
  ["auto", [], { DATE_BAD: "stop-at" }],
  ["auto", [], { DATE_BAD: "start-at" }],
  ["auto", [], { STOP_AT: "2021-01-01" }],
  ["auto", [], { DATE_BAD_AT_STEP: "3" }],
  ["auto", [], { DATE_BAD_AT_STEP: "3:start-at" }],
  ["auto", [], { DATE_BAD_AT_STEP: "3", DATE_FIX_AT_STEP: "4" }],
  ["auto", [], { DATE_BAD_AT_STEP: "3", DATE_FIX_AT_STEP: "4", DATE_FIX_VAL: "2021-01-01" }],
  ["auto", [], { DATE_BAD_AT_STEP: "3", DATE_FOCUS_STOP_AT: "1", DATE_BLUR_AT_STEP: "6" }],
  ["auto", [], { DATE_BAD_AT_STEP: "27" }],
  ["auto", [], { DATE_BAD_AT_STEP: "27", DATE_FOCUS_STOP_AT: "1" }],
  ["auto", [], { DATE_EARLY: "stop-at" }],
  ["auto", [], { DATE_BAD: "stop-at", DATE_FIX_AFTER_BLOCK: "stop-at" }],
  ["auto", [], { DATE_BAD: "start-at,stop-at" }],
  ["auto", [], { AUTO_QUOTE: "1" }],
  ["auto", [], { AUTO_QUOTE: "short" }],
  ["auto", [], { AUTO_QUOTE: "nested" }],
  ["auto", [], { AUTO_STOP_REST: "1" }],
  ["auto", [], { AUTO_RESTART: "10" }],
  ["auto", [], { AUTO_STOP_WAIT: "3" }],
  ["auto", [], { AUTO_STOP_WAIT: "20" }],
  ["auto", [], { AUTO_RESTART: "rest" }],
  ["auto", [], { AUTO_HIDE_AT_STEP: "10" }],
  ["auto", [], { AUTO_HIDE_AT_STEP: "rest" }],
  ["auto", [], { AUTO_HIDE_AT_STEP: "rest", AUTO_HIDE_MS: "5000" }],
  ["auto", [], { AUTO_HIDE_AT_STEP: "10", AUTO_HIDE_STOP: "1" }],
  ["auto", [], { AUTO_HIDE_IN_WAIT: "3" }],
  ["auto", [], { AUTO_HIDE_AFTER_RAF: "3", AUTO_HIDE_MS: "500" }],
  ["auto", [], { AUTO_START_HIDDEN: "1" }],
  ["auto", [], { AUTO_MUTATE_AFTER_END: "1" }],
  ["auto", [], { AUTO_QUOTE: "1", AUTO_MUTATE_AFTER_END: "1" }],
  ["auto", [], { AUTO_SAVE_THEN_HIDE: "1" }],
  ["auto", [], { AUTO_RESTART_AFTER_SAVE: "1" }],
  ["auto", [], { AUTO_HIDE_AT_STEP: "rest", AUTO_HIDE_STOP: "1", AUTO_HIDE_STOP_RESTART: "1" }],
  ["guild-hidden", [], { MUTATE_AFTER_SAVE_SHUT: "1" }],
  ["guild-hidden", [], { MUTATE_AFTER_SAVE_SHUT: "alone" }],
  ["guild-hidden", [], { MUTATE_AFTER_SAVE_SHUT: "told" }],
  ["guild-hidden", [], { MUTATE_AFTER_SAVE_SHUT: "moved" }],
  ["guild-hidden", [], { MUTATE_AFTER_SAVE_SHUT: "above" }],
  ["guild-hidden", [], { MUTATE_AFTER_SAVE_SWAP: "1" }],
  ["dm", [], { MUTATE_AFTER_SAVE: "1" }],
  ["dm", [], { MUTATE_AFTER_SAVE: "1", BRIDGE: "1" }],
  ["dm", [], { BRIDGE: "1", BRIDGE_HARVEST_MID_HANDOVER: "1" }],
  ["dm", [], { CLOSE: "hide-idle" }],
  ["guild-hidden", [], { AUTO_DURING_BAR_WAIT: "1" }],
  ["guild-hidden", [], { AUTO_DURING_BAR_WAIT: "1", STOP_AT: "2022-01-01" }],
  ["auto", [], { AUTO_LOADS_COUNT: "45" }],
  ["dm", [], { BRIDGE: "1", JUMP: "e2e" }],
  ["dm", [], { BRIDGE: "1", JUMP: "during-run" }],
  ["dm", [], { BRIDGE: "1", JUMP: "rejump" }],
  ["dm", [], { BRIDGE: "1", JUMP: "auto-mid-settle" }],
  ["dm", [], { BRIDGE: "1", JUMP: "discard-state" }],
  ["dm", [], { JUMP: "during-save" }],
  ["dm", [], { JUMP: "close-during-settle", NO_ROUTE: "1" }],
  ["dm", [], { BRIDGE: "1", JUMP: "stall" }],
  ["dm", [], { BRIDGE: "1", JUMP: "late-anchor" }],
  ["guild-hidden", [], { BRIDGE: "1", JUMP: "save-race" }],
  ["dm", [], { JUMP: "giveup-edit", NO_ROUTE: "1", JUMP_SKEW: "1" }],
  ["dm", [], { JUMP: "fallback-empty", NO_ROUTE: "1", JUMP_SKEW: "1" }],
  ["dm", [], { JUMP: "bad" }],
  ["dm", [], { JUMP: "other" }],
  ["dm", [], { JUMP: "other", OTHER_GUILD: "@me" }],
  ["dm", [], { JUMP: "other", OTHER_GUILD: "555" }],
  ["dm", [], { JUMP: "intent", JUMP_INTENT: "1" }],
  ["dm", [], { JUMP: "intent", JUMP_INTENT: "foreign" }],
  ["dm", [], { JUMP: "intent", JUMP_INTENT: "stale" }],
];
const POOL = 8;
const warmQueue = [...WARM];
for (let i = 0; i < POOL && warmQueue.length; i++) {
  (async () => {
    while (warmQueue.length) {
      const [s, a, e] = warmQueue.shift();
      await runPage(s, a, e, "warm").catch(() => {}); // a failed warm-up surfaces in the test that asks for it
    }
  })();
}

test("a server member has nick and roles, highest first", async () => {
  const [d, people] = await exportOf("guild");
  assert.equal(d.member_data, "GuildMemberStore + GuildRoleStore + GuildStore");
  assert.equal(d.guild_name, "Test Server");
  const mod = people.get("2|mod_u");
  assert.equal(mod.nick, "Mod Nick");
  assert.equal(mod.global_name, "Global Mod");
  assert.deepEqual(names(mod.roles), ["Admins", "Moderators", "Late Role", null]);
  assert.deepEqual(mod.roles.map((r) => r.color), ["#ff0000", "#00ff00", "#0000ff", null]);
  assert.equal(mod.member_found, true);
  assert.equal(mod.messages, 2);
  assert.equal(mod.shown_as, "Mod Nick");
  assert.deepEqual(d.messages.filter((m) => m.author_id === "2").map((m) => m.nick), ["Mod Nick", "Mod Nick"]);
  assert.equal(new Set(d.messages.map((m) => m.id)).size, 7);
});

test("a bot message keeps its embeds' text", async () => {
  const [d] = await exportOf("guild");
  const m = d.messages.find((x) => x.embeds.length);
  assert.equal(m.text, "");
  assert.deepEqual(m.embeds, [
    { type: "rich", title: "Member banned", description: "<@5> spam", author: "YAGPDB",
      fields: [{ name: "Moderator", value: "mod_u" }], footer: "ID: 5", timestamp: "2021-03-22T02:39:25.750Z" },
    { title: "Plain", image: "https://x/t.png" },
  ]);
  assert.ok(d.messages.filter((x) => x.text).every((x) => x.embeds.length === 0));
});

test("a member who left, and one the store dropped before the save", async () => {
  const [d, people] = await exportOf("guild");
  const alice = people.get("1|alice_u");
  assert.deepEqual([alice.nick, names(alice.roles), alice.member_found], ["Alice Nick", ["Moderators"], true]);
  const left = people.get("3|left_u");
  assert.deepEqual([left.nick, left.roles, left.member_found], [null, null, false]);
  assert.deepEqual(d.messages.filter((m) => m.author_id === "1").map((m) => m.nick), ["Alice Nick"]);
});

test("members and roles loaded after their messages are resolved at the save", async () => {
  const [d, people] = await exportOf("guild");
  const late = people.get("4|late_u");
  assert.deepEqual([late.nick, names(late.roles)], ["Late Nick", ["Moderators"]]);
  assert.deepEqual(d.messages.filter((m) => m.author_id === "4").map((m) => m.nick), ["Late Nick"]);
});

test("each name a webhook posts under is its own participant", async () => {
  const [d] = await exportOf("guild");
  const hooks = d.participants.filter((p) => p.webhook);
  assert.deepEqual(hooks.map((p) => p.username).sort(), ["Proxy One", "Proxy Two"]);
  assert.ok(hooks.every((p) => p.member_found === null && p.roles === null));
});

test("roles from the guild when there is no role store", async () => {
  const [d, people] = await exportOf("guild-guildstore-roles");
  assert.equal(d.member_data, "GuildMemberStore + GuildStore");
  assert.deepEqual(names(people.get("2|mod_u").roles), ["Admins", "Moderators", "Late Role", null]);
});

test("without stores, member fields are null and the nick comes from the page", async () => {
  const [d, people] = await exportOf("guild-no-stores");
  assert.equal(d.member_data, "none found");
  assert.match(d.method, /none found/);
  const mod = people.get("2|mod_u");
  assert.deepEqual([mod.nick, mod.nick_source, mod.color_role, mod.roles, mod.member_found], ["Mod Nick", "page", "Admins", null, null]);
  // the header's nick is her global name: not a server nickname
  const alice = people.get("1|alice_u");
  assert.deepEqual([alice.nick, alice.nick_source], [null, "page"]);
  // the header nearest Star's name carries another person's author: passed over
  const late = people.get("4|late_u");
  assert.deepEqual([late.nick, late.nick_source, late.color_role], [null, null, null]);
  assert.equal(d.messages.length, 7);
});

test("stores are found without a module cache, through Flux's registry, or by their methods", async () => {
  for (const [scenario, route] of [["guild-no-cache", "module_factories"], ["guild-registry", "flux_registry"]]) {
    const [d, people] = await exportOf(scenario);
    assert.equal(d.member_data, "GuildMemberStore + GuildRoleStore + GuildStore", scenario);
    assert.equal(people.get("2|mod_u").nick, "Mod Nick");
    assert.ok(d.member_data_debug[route], scenario);
  }
  const [d] = await exportOf("guild-unnamed");
  assert.equal(d.member_data, "GuildMemberStore (by its methods) + GuildRoleStore (by its methods) + GuildStore (by its methods)");
});

test("every runtime is searched; a cache without stores requires only the modules naming them", async () => {
  const [two] = await exportOf("guild-two-runtimes");
  assert.deepEqual(two.member_data_debug.runtimes.map((r) => r.module_cache), [7, 1]);
  const [d] = await exportOf("guild-empty-cache");
  assert.deepEqual(d.member_data_debug.source_hits, { GuildMemberStore: 1, GuildStore: 1, GuildRoleStore: 1 });
  assert.equal(d.member_data_debug.modules_required, 3);
});

test("a member store that can't be asked says null, not false", async () => {
  for (const scenario of ["guild-no-getmember", "guild-throwing-getmember"]) {
    const [d] = await exportOf(scenario);
    for (const p of d.participants) {
      assert.deepEqual([p.member_found, p.roles], [null, null], scenario);
      assert.notEqual(p.nick_source, "store");
    }
  }
});

test("a DM has no member data", async () => {
  const [d] = await exportOf("dm");
  assert.equal(d.member_data, null);
  assert.equal(d.member_data_debug, null);
  assert.match(d.method, /A DM has no server nicknames or roles/);
  assert.ok(d.participants.every((p) => p.nick === null && p.roles === null && p.member_found === null));
});

test("the save records Leket's version from the bridge's mark", async () => {
  // the bridge stamps its mark only in the extension flow, where it rides into the
  // save; the console path has no bridge, so the save says no version
  const page = await runPage("dm", [], { BRIDGE: "1" });
  assert.equal(page.export.leket_version, "9.9.9");
  const [d] = await exportOf("dm");
  assert.equal(d.leket_version, null);
});

test("blocked and ignored bars are opened and their messages kept", async () => {
  const page = await runPage("guild-hidden");
  const d = page.export;
  // "message" is the top bar's row: its text is a piece of its bar's label on purpose
  // (the pin comment in the fixture's guild-hidden block explains why)
  assert.deepEqual(d.messages.filter((m) => m.author_id === "7").map((m) => m.text), ["message", "blocked 1", "blocked 2", "ignored 1"]);
  assert.equal(d.messages.length, 11);
  assert.deepEqual([d.hidden_groups.opened, d.hidden_groups.not_opened], [3, 1]);
  assert.match(page.status, /1 WOULD NOT OPEN: their messages are missing \(scroll back to: blocked bar after 2021-01-06 00:00 UTC "six"\)/);
  assert.equal(d.hidden_groups.unrecognized_buttons, 1);
});

test("a bar scrolled out and back is clicked again; a bar that is a list item with its rows inside", async () => {
  assert.ok((await runPage("guild-hidden-returns")).export.messages.some((m) => m.text === "came back"));
  const d = (await runPage("guild-hidden-inside")).export;
  // the top bar's row is a piece of its label ("message" in "1 blocked message") — the
  // fixture's pin comment has the why: a first-occurrence cut would flip the opened bar
  // to not-opened + unrecognized, which both assertions below catch. The growing bar's
  // INSIDE rows pin the later-first half the same way ("message" sits inside "blocked
  // message"): without the reverse, its cut lands inside the later row and the bar
  // flips the same way
  assert.deepEqual([d.hidden_groups.opened, d.hidden_groups.not_opened], [3, 1]);
  assert.equal(d.hidden_groups.unrecognized_buttons, 1);
});

test("an error opening bars is reported and the harvest goes on", async () => {
  const page = await runPage("guild-hidden-throws");
  assert.equal(page.export.hidden_groups.error, "detached");
  assert.match(page.status, /ERROR opening blocked\/ignored messages: detached/);
  assert.equal(page.export.messages.length, 11);
});

test("the file name is the same with or without unread marks", async () => {
  const files = new Set();
  for (const t of ["Discord | #general | Test Server", "• Discord | #general | Test Server", "(3) Discord | #general | Test Server"]) {
    files.add((await runPage("guild", [t])).file);
  }
  assert.deepEqual([...files], ["discord-_general_Test_Server-600.json"]);
});

test("a forward keeps what was forwarded; a reply is not a forward", async () => {
  const d = (await runPage("dm-forward")).export;
  const [reply, fwd, api, bare, late, untyped] = d.messages.slice(7);
  assert.equal(reply.reply_to, d.messages[0].id);
  assert.equal(reply.forward_of, undefined);
  assert.equal(fwd.reply_to, null);
  assert.deepEqual(fwd.forward_of, { message_id: "77", channel_id: "88", guild_id: "99" });
  assert.deepEqual(fwd.forwarded, [{ text: "forwarded words", datetime: "2020-12-01T00:00:00.000Z",
    attachments: [{ filename: "f1.png", url: "https://cdn.discordapp.com/attachments/1/1/f1.png", size: 2000000 },
      { filename: "g.png", url: "https://cdn.discordapp.com/attachments/1/1/g.png" }], embeds: [{ title: "Card" }], stickers: [] }]);
  assert.deepEqual(api.forwarded.map((f) => [f.text, f.datetime]), [["api form", "2020-12-02T00:00:00.000Z"]]);
  assert.deepEqual(bare.forwarded, []);
  // snapshots that arrive after the first read are picked up; the author isn't counted twice
  assert.deepEqual(late.forwarded.map((f) => f.text), ["late words"]);
  assert.equal(d.participants.find((p) => p.id === "2").messages, 6);
  // snapshots make a forward even where the reference gives no type
  assert.deepEqual([untyped.reply_to, untyped.forward_of.message_id, untyped.forwarded[0].text], [null, "81", "no type"]);
  assert.equal(d.forwards_without_snapshot, 1);
});

test("reactions, stickers and polls are kept, in the client's shape and the API's", async () => {
  const d = (await runPage("dm-extras")).export;
  const [liked, sticker, oldSticker, open, closed, unknown, fwd, result] = d.messages.slice(7);
  // normal and super together, once, in both shapes; an entry nobody is left on is dropped
  assert.deepEqual(liked.reactions, [{ emoji: "👍", count: 3, me: true }, { emoji: "wave", emoji_id: "33", count: 1, me: false }]);
  assert.deepEqual(sticker.reactions, [{ emoji: "👍", count: 3, me: true }]);
  assert.deepEqual([liked.stickers, liked.poll], [[], null]);
  assert.deepEqual(sticker.stickers, [{ id: "71", name: "Hi there", format_type: 3 }]);
  assert.deepEqual(oldSticker.stickers, [{ id: "72", name: "Old one", format_type: 1 }]);
  assert.deepEqual(fwd.forwarded[0].stickers, [{ id: "73", name: "Passed on", format_type: 2 }]);
  // the votes go to the poll's answers, and only the true reaction stays one
  assert.deepEqual(open.reactions, [{ emoji: "🍞", count: 1, me: false }]);
  assert.deepEqual(open.poll, { question: "Lunch?", answers: [
    { text: "Soup", emoji: "🍲", votes: 2, me: true },
    { text: "Toast", emoji: "toasty", emoji_id: "44", votes: 0, me: false },
    { text: "Neither", votes: 1, me: false },
  ], multiple: true, ends: "2021-01-12T00:00:00.000Z", finalized: false });
  assert.deepEqual(closed.poll.answers.map((a) => [a.votes, a.me]), [[0, false], [4, true], [0, false]]);
  assert.deepEqual([closed.poll.finalized, closed.poll.multiple, closed.poll.ends], [true, false, "2021-01-13T00:00:00.000Z"]);
  assert.deepEqual(unknown.poll.answers.map((a) => a.votes), [null, null, null]);
  // a message object without any of the fields had none
  assert.deepEqual([d.messages[0].reactions, d.messages[0].stickers, d.messages[0].poll], [[], [], null]);
  // the message a closed poll leaves, from Discord's record to words in both outputs
  assert.deepEqual([result.type, result.reply_to, result.poll], [46, closed.id, null]);
  const page = render(d, []);
  assert.ok(page.includes('<div class="e-author">Poll result</div><div class="e-title">Dinner?</div><div>Winner: :toasty: Toast (4 votes, 6 votes in all)</div>'));
  const text = transcript(mergeSaves([d]), { base: "x", timeZone: "UTC" })[0].text;
  assert.match(text, /> \[reply to Global Mod's poll\]\n> \[poll result: Dinner\?\]\n> - Winner: :toasty: Toast \(4 votes, 6 votes in all\)\n/);
  assert.doesNotMatch(page + text, /poll_question_text|victor_|total_votes/);
});

test("a reaction without its count's parts, and a poll whose closing time can't be read, are kept", async () => {
  const d = (await runPage("dm-extras", [], { BARE: "1" })).export;
  const [bare, poll] = d.messages.slice(-2);
  assert.deepEqual(bare.reactions, [{ emoji: "🙂", count: 2, me: true }, { emoji: "🙃", count: 1, me: false }]);
  assert.deepEqual([poll.poll.question, poll.poll.ends], ["When?", "soon"]);
  assert.ok(render(d, []).includes("Not final when saved"));
});

test("an embed, embed field or attachment that can't be read is left out and counted, and the Save finishes", async () => {
  const { export: d, status } = await runPage("dm-extras", [], { ODD: "1" });
  const odd = d.messages.slice(-9);
  const card = { title: "Card", fields: [{ name: "a", value: "b" }] };
  const file = { filename: "f.png", url: "https://cdn.discordapp.com/attachments/1/1/f.png" };
  assert.deepEqual(odd.map((m) => [m.text, m.embeds, m.embeds_unread, m.attachments, m.attachments_unread]), [
    ["embeds no list", [], 1, [], undefined],
    ["embeds hole", [card], 2, [], undefined],
    ["fields no list", [{ title: "Card" }], 1, [], undefined],
    ["fields hole", [card], 1, [], undefined],
    ["files no list", [], undefined, [], 1],
    ["files hole", [], undefined, [file], 1],
    ["", [], undefined, [], undefined],
    ["none at all", [], undefined, [], undefined],
    ["last", [], undefined, [], undefined],
  ]);
  const [fwd] = odd[6].forwarded;
  assert.deepEqual([fwd.text, fwd.embeds, fwd.embeds_unread, fwd.attachments, fwd.attachments_unread], ["passed on", [card], 1, [], 1]);
  // the whole save, forwarded copies included
  assert.deepEqual([d.attachments_unread, d.embeds_unread], [3, 6]);
  assert.match(status, /; not readable, so missing from this save: 3 attachments, 6 embeds or embed fields/);
  const page = render(d, []);
  assert.ok(page.includes("Not readable, so missing from this save: 3 attachments, 6 embeds or embed fields."));
  const at = (m) => page.slice(page.indexOf(`id="m${m.id}"`)).split('<div class="msg')[0];
  assert.ok(at(odd[0]).includes("not readable, so missing here: 1 embed or embed field<"));
  assert.ok(at(odd[5]).includes("not readable, so missing here: 1 attachment<"));
  assert.ok(at(odd[6]).includes("not readable, so missing here: 1 attachment, 1 embed or embed field<"));
  assert.ok(!at(odd[8]).includes("not readable"));
  const text = transcript(mergeSaves([d]), { base: "x", timeZone: "UTC" })[0].text;
  assert.match(text, /> embeds hole\n> \[not readable, so missing: 2 embeds or embed fields\]\n/);
  assert.match(text, /> passed on\n> \[not readable, so missing from the forward: 1 attachment, 1 embed or embed field\]\n/);
  assert.equal(text.match(/not readable/g).length, 7);
  // the collector writes its own words, since it can't import unread(): the same ones
  const one = await runPage("dm-extras", [], { ODD: "one" });
  assert.deepEqual(unread(one.export), ["1 attachment", "1 embed or embed field"]);
  assert.ok(one.status.includes(`; not readable, so missing from this save: ${unread(one.export).join(", ")}`), one.status);
  assert.ok(status.includes(unread(d).join(", ")), status);
  // a save that read everything says nothing
  const whole = await runPage("dm-extras");
  assert.deepEqual([whole.export.attachments_unread, whole.export.embeds_unread], [0, 0]);
  assert.ok(!whole.export.messages.some((m) => "embeds_unread" in m || "attachments_unread" in m));
  assert.doesNotMatch(render(whole.export, []) + whole.status, /not readable/i);
});

// who reacted, by username, on the messages the -names scenarios add
const whoReacted = (messages) => messages.slice(7, 9).map((m) => m.reactions.map((r) => r.by && r.by.map((p) => p.username)));
const LOOKUPS = [["8", "👍", null, 100, 0], ["8", "👍", null, 100, 1], ["8", "wave", "33", 100, 0]];

test("a Save asks who reacted one lookup at a time, at a person's pace, and names them", async () => {
  for (const scenario of ["guild-names", "dm-group-names"]) {
    const { export: d, names: n, status } = await runPage(scenario);
    // plain and super reactions together, each lookup once; the saver's own takes none
    assert.deepEqual(n.calls, LOOKUPS, scenario);
    assert.deepEqual(whoReacted(d.messages), [[["mod_u", "alice_u"], ["left_u"]], [["mod_u"]]], scenario);
    assert.equal(n.maxOpen, 1);
    // the waits between lookups, told from the 20 s an answer is given
    const gaps = n.waits.filter((ms) => ms > 1000 && ms <= 4000);
    assert.equal(gaps.length, 2, JSON.stringify(n.waits));
    assert.ok(gaps.every((ms) => ms >= 2000), JSON.stringify(gaps));
    const { debug, ...report } = d.reactor_names;
    assert.deepEqual(report, { lookups: 3, named: 3, not_named: 0, why_missing: null });
    assert.deepEqual(debug.matched_by, { reactions: "name", channels: "name", users: "name" });
    assert.match(n.spoken[0], /^Asking Discord who reacted: 3 lookups/);
    assert.equal(n.skipAfter, "none");
    assert.doesNotMatch(status, /without names/);
  }
  const { export: d } = await runPage("guild-names");
  assert.deepEqual(d.messages[7].reactions[0].by[0], { id: "2", username: "mod_u", name: "Global Mod", nick: "Mod Nick" });
});

test("a one-to-one DM's reactions are named with no lookup at all", async () => {
  const { export: d, names: n } = await runPage("dm-names");
  assert.deepEqual(n.calls, []);
  assert.deepEqual(whoReacted(d.messages), [[["mod_u", "alice_u"], ["alice_u"]], [["mod_u"]]]);
  assert.equal(d.reactor_names.lookups, 0);
});

test("a DM whose kind can't be told is not asked about", async () => {
  // dm-extras has no stores to find, so whether it is a group DM is unknown
  const { export: d, status } = await runPage("dm-extras");
  assert.equal(d.reactor_names.lookups, 0);
  assert.equal(d.reactor_names.why_missing, "not-found");
  assert.ok(d.messages.flatMap((m) => m.reactions).every((r) => !("by" in r)));
  assert.match(status, /4 reactions saved without names \(Leket couldn't find/);
});

test("a lookup with no answer ends the asking, and the Save still goes through", async () => {
  const { export: d, names: n, status } = await runPage("guild-names", [], { NAMES: "silent" });
  assert.equal(n.calls.length, 2);
  // half a reaction's names are not shown as all of them
  assert.deepEqual(whoReacted(d.messages), [[undefined, undefined], [["mod_u"]]]);
  assert.deepEqual([d.reactor_names.not_named, d.reactor_names.why_missing], [2, "no-answer"]);
  assert.match(status, /2 reactions saved without names \(Discord didn't answer/);
});

test("a second Save asks again for nothing, and takes an answer that came late", async () => {
  const again = await runPage("guild-names", [], { NAMES: "again" });
  assert.deepEqual(again.names.calls, LOOKUPS);
  // one Discord never answered is not asked again; the ones not yet asked are
  const silent = await runPage("guild-names", [], { NAMES: "silent-again" });
  assert.deepEqual(silent.names.calls, LOOKUPS);
  assert.deepEqual(whoReacted(silent.export.messages)[0], [undefined, ["left_u"]]);
  const late = await runPage("guild-names", [], { NAMES: "late" });
  assert.ok(late.names.first.every((r) => !r.by));
  assert.deepEqual(late.names.calls, LOOKUPS);
  assert.deepEqual(whoReacted(late.export.messages)[0], [["mod_u", "alice_u"], ["left_u"]]);
});

test("Skip names saves at once with the rest unnamed; Close ends the asking and saves nothing", async () => {
  const skip = await runPage("guild-names", [], { NAMES: "skip" });
  assert.equal(skip.names.calls.length, 1);
  assert.equal(skip.export.reactor_names.why_missing, "skipped");
  assert.equal(skip.export.messages.length, 9);
  assert.deepEqual([skip.names.during.autoOff, skip.names.during.skip], [true, ""]);
  assert.match(skip.names.during.status, /Asking Discord who reacted: 0 of 3, about 1 min left\. Keep this tab open; Skip names/);
  const close = await runPage("guild-names", [], { NAMES: "close" });
  assert.deepEqual([close.names.calls.length, close.removed, close.downloaded], [1, true, false]);
  // Close takes its listener off Discord's page, which would hold every collected message
  assert.deepEqual([close.names.before, close.names.after], [1, 0]);
});

test("a reaction list Discord had already loaded is used, though no answer follows", async () => {
  const { export: d, names: n } = await runPage("guild-names", [], { NAMES: "loaded" });
  assert.equal(n.calls.length, 3);
  assert.equal(d.reactor_names.not_named, 0);
});

test("a list with fewer people than the count is used after the wait, says what it lacks, and doesn't end the asking", async () => {
  const { export: d, names: n } = await runPage("guild-names", [], { NAMES: "partial" });
  assert.deepEqual(n.calls, LOOKUPS);
  assert.deepEqual(whoReacted(d.messages)[0], [["mod_u", "alice_u"], ["left_u"]]);
  assert.deepEqual(d.messages[7].reactions.map((r) => r.by_more), [2, undefined]);
  assert.equal(d.reactor_names.why_missing, null);
  // begun by a reaction that came in live, its answer still on the way: the answer is taken
  const { export: live } = await runPage("guild-names", [], { NAMES: "live" });
  assert.deepEqual(whoReacted(live.messages)[0][0], ["mod_u", "alice_u", "left_u"]);
  assert.ok(!("by_more" in live.messages[7].reactions[0]));
});

test("one person's plain and super reaction: named once, with nobody said to be missing", async () => {
  const { export: d } = await runPage("guild-names", [], { NAMES: "same" });
  const [r] = d.messages[7].reactions;
  assert.deepEqual([r.count, r.by.map((p) => p.username), "by_more" in r], [2, ["mod_u"], false]);
});

test("a one-to-one DM names nobody the counts don't settle", async () => {
  const { export: d, names: n, status } = await runPage("dm-names", [], { NAMES: "both" });
  assert.deepEqual(n.calls, []);
  // one of each, both marked as the saver's: whose is not said; one of each, neither the
  // saver's: the other person's; two of a kind: both people's
  assert.deepEqual(whoReacted(d.messages)[0], [undefined, ["alice_u"], ["mod_u", "alice_u"], ["alice_u"]]);
  assert.deepEqual([d.reactor_names.lookups, d.reactor_names.why_missing], [0, "unclear"]);
  assert.match(status, /1 reaction saved without names \(Discord's page doesn't say which of you/);
});

test("a climb that goes on after the names says it is in the long rest they earned", async () => {
  const { names: n } = await runPage("guild-names", [], { NAMES: "climb" });
  assert.equal(n.calls.length, 20);
  const asked = n.spoken.findIndex((t) => /^Asking Discord who reacted/.test(t));
  assert.ok(asked >= 0 && n.spoken.slice(asked).some((t) => /^Resting for up to a minute/.test(t)), JSON.stringify(n.spoken));
});

test("one Save asks at most 300 times, rests every 20, and says what it left", async () => {
  const { export: d, names: n, status } = await runPage("guild-names", [], { NAMES: "cap" });
  assert.equal(n.calls.length, 300);
  assert.equal(n.waits.filter((ms) => ms >= 30000).length, 14);
  assert.deepEqual([d.reactor_names.not_named, d.reactor_names.why_missing], [8, "limit"]);
  assert.match(status, /8 reactions saved without names \(a save asks for at most 300: save again/);
});

test("the count comes from Discord's answer with the names, so the two agree", async () => {
  // read as 2, one of them the saver's super reaction. By the Save the super one was gone and
  // the plain one had three people, the saver among them; or, on the list the page already
  // held, two people and not the saver
  for (const [NAMES, me, who] of [["changed", true, ["mod_u", "alice_u", "left_u"]], ["changed-loaded", false, ["alice_u", "left_u"]]]) {
    const { export: d, status } = await runPage("guild-names", [], { NAMES });
    const [liked, wave] = d.messages[7].reactions;
    assert.deepEqual([liked.count, liked.me, liked.by.map((p) => p.username), "by_more" in liked],
      [who.length, me, who, false], NAMES);
    // nobody is left on this one: what was read is kept, and the save says why it has no names
    assert.deepEqual([wave.count, "by" in wave], [1, false], NAMES);
    assert.deepEqual([d.reactor_names.not_named, d.reactor_names.why_missing], [1, "taken-back"], NAMES);
    assert.match(status, /1 reaction saved without names \(they were taken back before Discord was asked/);
  }
  // the next Save has nothing left to ask, and still says why
  const { export: d, names: n } = await runPage("guild-names", [], { NAMES: "changed-again" });
  assert.deepEqual([n.calls.length, d.reactor_names.not_named, d.reactor_names.why_missing], [3, 1, "taken-back"]);
});

test("the wait before the first lookup is shown, announced and can be skipped", async () => {
  // the few seconds between two steps are no rest, and aren't called one
  const { names: n } = await runPage("guild-names", [], { NAMES: "climb-wait" });
  assert.match(n.start, /0 of 3, about 1 min left\. Keep this tab open/);
  assert.ok(n.spoken.some((t) => /^Asking Discord who reacted: 3 lookups, about 1 min\. Press Skip/.test(t)), JSON.stringify(n.spoken));
  assert.equal(n.calls.length, 3);
  // with nothing to wait for, no rest is claimed
  const plain = (await runPage("guild-names")).names;
  assert.match(plain.start, /0 of 3, about 1 min left\. Keep/);
  assert.ok(plain.spoken.some((t) => /3 lookups, about 1 min\. Press Skip/.test(t)));
  // Skip in that wait asks nothing. The climb can't go on over a date that can't be read:
  // that is said, and focus stays where it was
  const skip = await runPage("guild-names", [], { NAMES: "climb-skip" });
  // the estimate has the scrolling's long rest in it: 300 lookups alone are 26 min
  assert.match(skip.names.start, /0 of 300, about 27 min left — resting for up to a minute, to keep a person's pace\. Keep this tab open/);
  assert.ok(skip.names.spoken.some((t) => /^Asking Discord who reacted: 300 lookups, about 27 min, after a rest of up to a minute\. Press Skip/.test(t)));
  assert.deepEqual([skip.names.calls.length, skip.export.reactor_names.why_missing], [0, "skipped"]);
  assert.equal(skip.names.autoAfter, "Auto-scroll");
  assert.ok(skip.names.spoken.some((t) => /^Auto-scroll didn't go on: a date on the panel can't be read\.$/.test(t)), JSON.stringify(skip.names.spoken));
  assert.deepEqual(skip.focused, []);
  // redrawn a minute later, the estimate has only the lookups left in it
  assert.match(skip.names.minuteOn, /0 of 300, about 26 min left/);
  // nor with the conversation closed meanwhile
  const gone = (await runPage("guild-names", [], { NAMES: "climb-skip", GONE: "1" })).names;
  assert.equal(gone.autoAfter, "Auto-scroll");
  assert.ok(gone.spoken.includes("Auto-scroll didn't go on: the conversation is no longer open."), JSON.stringify(gone.spoken));
});

test("a reaction that comes in while names are asked for says so", async () => {
  const { export: d, names: n, status } = await runPage("guild-names", [], { NAMES: "new" });
  assert.equal(n.calls.length, 3);
  assert.deepEqual([d.messages.length, d.reactor_names.not_named, d.reactor_names.why_missing], [10, 1, "new"]);
  assert.match(status, /1 reaction saved without names \(they came in while names were being asked for/);
});

test("without Discord's dispatcher, or the saver's own record in a DM, nothing is asked and the save says so", async () => {
  const bus = await runPage("guild-names", [], { NAMES: "no-bus" });
  assert.deepEqual([bus.names.calls.length, bus.export.reactor_names.why_missing], [0, "not-found"]);
  const dm = await runPage("dm-names", [], { NAMES: "no-user" });
  assert.deepEqual([dm.names.calls.length, dm.export.reactor_names.why_missing], [0, "not-found"]);
  // the other person's alone needs no record of the saver
  assert.deepEqual(whoReacted(dm.export.messages), [[undefined, ["alice_u"]], [undefined]]);
});

test("names are asked for with the tab in the background too", async () => {
  const { export: d, names: n } = await runPage("guild-names", [], { NAMES: "hidden" });
  assert.deepEqual(n.calls, LOOKUPS);
  assert.equal(d.reactor_names.not_named, 0);
});

test("with the bridge's mark but no answer, Save downloads the JSON and says why", async () => {
  const page = await runPage("dm", [], { BRIDGE: "1", BRIDGE_ACK: "0" });
  assert.equal(page.downloaded, true);
  assert.equal(page.posted.type, "leket:export");
  assert.equal(page.export.messages.length, 7);
  assert.match(page.status, /^The extension didn't answer .* messages saved to Downloads\/discord-someone-600\.json/);
});

test("a Save the bridge refuses as too soon downloads nothing, counts nothing as saved, and says to wait and press Save again", async () => {
  const page = await runPage("dm", [], { BRIDGE: "1", BRIDGE_ACK: "too-soon", CLOSE: "saved" });
  assert.equal(page.posted.type, "leket:export");
  assert.equal(page.downloaded, false, "no JSON-only download in place of the save");
  const WAIT = "saved less than 10 seconds ago, so this Save did nothing: wait a moment and press Save again";
  assert.match(page.status, /^7 messages, oldest \d{4}-\d\d-\d\d/);
  assert.ok(page.status.endsWith(` — ${WAIT}`), page.status);
  assert.ok(page.statusAnnouncements.at(-1).endsWith(` — ${WAIT}`), JSON.stringify(page.statusAnnouncements));
  assert.doesNotMatch(page.status, /Handed to the export tab|didn't answer|Downloads/);
  // the messages are still unsaved: Close asks before discarding them
  assert.equal(page.closedAtOnceAfterSave, false);
});

test("with the bridge's mark, Save posts the export instead of downloading it", async () => {
  const page = await runPage("dm", [], { BRIDGE: "1" });
  assert.equal(page.downloaded, false);
  assert.equal(page.posted.type, "leket:export");
  assert.equal(page.posted.origin, "https://discord.com");
  assert.equal(page.posted.attachments, true);
  assert.equal(page.file, "discord-someone-600.json");
  assert.equal(page.export.messages.length, 7);
  assert.match(page.status, /^Handed to the export tab/);
  const alone = await runPage("dm");
  assert.equal(alone.downloaded, true);
  assert.match(alone.status, /^Saved to Downloads\/discord-someone-600\.json/);
});

test("attachment sizes are kept, the newest edge is in the export, and the panel estimates the total", async () => {
  const page = await runPage("dm-forward");
  const d = page.export;
  const fwd = d.messages.find((m) => m.forward_of && m.forwarded.length);
  assert.equal(fwd.forwarded[0].attachments[0].size, 2000000);
  assert.ok(!("size" in fwd.forwarded[0].attachments[1]), "an attachment without a size stays without one");
  assert.match(page.panel, /≈ at least 2 MB in 2 attachment files/);
  assert.equal(d.start_at, null);
  assert.equal(d.messages_after_start, 0);
  assert.equal(d.reached_until, d.messages[d.messages.length - 1].datetime);
});

test("the panel's fields are labelled, the dates as date pickers", async () => {
  const page = await runPage("dm", [], { START_AT: "2021-01-04" });
  const picker = { type: "date", min: "2015-01-01", max: "9999-12-31" };
  assert.deepEqual(page.fieldLabels, [
    { words: "start at (optional, a UTC day) — a chunk’s newest edge", name: "start-at", describedby: "leket-direction-note", ...picker },
    { words: "stop at (optional, a UTC day) — the oldest day kept", name: "stop-at", describedby: "leket-direction-note", ...picker },
    { words: "jump to (optional, a message link) — jumps the view there, fills “start at” with its day, and starts Auto-scroll", name: "jump-to", type: "text", describedby: null },
  ]);
  // the note states the mechanics, not one phrase (review round 1), and the fixture finds
  // it by its id (round 2): the climb starts wherever the view is, chunking begins with a
  // jump, "start at" records the chunk's newest edge without clipping, and "stop at" is
  // the oldest day the chunk keeps
  const note = page.panelNotes[0];
  assert.ok(note, `the panel carries the direction note (found by id); notes were: ${JSON.stringify(page.panelNotes)}`);
  assert.match(note, /climbs from wherever the conversation view is/);
  assert.match(note, /jump to a search result first/);
  assert.match(note, /newest edge/);
  assert.match(note, /nothing is clipped/);
  assert.match(note, /oldest day the chunk keeps/);
  // the labelled start field is the one the save reads
  assert.equal(page.export.start_at, "2021-01-04");
  assert.equal(page.dateError, "");
  assert.deepEqual(page.invalid, ["false", "false"]);
});

test("a pasted message link asks about the collected island, then jumps and starts the climb", async () => {
  // the whole flow in one page: paste, Jump asks (the panel's opening harvest — 7
  // messages — would ride into the chunk as an unflagged island), Jump again confirms
  // and discards them, the anchor click routes in place the way Discord routes its own
  // link clicks (the discarded page unmounts), the climb runs from the anchor, and the
  // save carries only the new chunk
  const page = await runPage("dm", [], { BRIDGE: "1", JUMP: "e2e" });
  assert.equal(page.armedLabel, "Jump and discard 7 messages?", "the collected island is asked about, Close's way");
  assert.equal(page.sawRuns, 1);
  assert.equal(page.pathname, "/channels/@me/600/797253304320000000");
  assert.equal(page.routed, 1, "the in-place route came from the anchor click");
  assert.equal(page.assignTo, null, "no reload fallback fired");
  assert.equal(page.startAt, "2021-01-09");
  assert.equal(page.start_at, "2021-01-09");
  assert.equal(page.intentAfter, null, "the in-place path consumes the intent once the climb starts");
  assert.equal(page.jumpError, "");
  assert.match(page.status, /Handed to the export tab/);
  assert.match(page.status, /\b26 messages\b/, "the save holds the new chunk only — the discarded island is gone (25 loads + the anchor)");
  assert.match(page.status, /newest 2021-01-09/);
  assert.ok(!page.spokenAll.some((s) => /didn't load in time/.test(s)), "the linked message loaded, so nothing says it didn't");
});

test("a jump during a climb asks, then discards, stops it and starts a fresh one from the anchor", async () => {
  // the settle never just toggles: a run already going gets the same graceful stop the
  // Stop button gives, and the next tick starts the new climb from the anchor
  const page = await runPage("dm", [], { BRIDGE: "1", JUMP: "during-run" });
  assert.match(page.armedLabel, /^Jump and discard \d+ messages\?$/, "the climb's collection is asked about");
  assert.ok(
    page.spokenAll.some((s) => /Auto-scroll stopped, \d+ messages?\./.test(s)),
    `the running climb was stopped; announces were: ${JSON.stringify(page.spokenAll)}`,
  );
  assert.ok(
    page.spokenAll.some((s) => /STALLED, not at the start/.test(s)),
    "the fresh climb ran to its own end after the stop",
  );
  assert.equal(page.start_at, "2021-01-09");
  assert.equal(page.intentAfter, null);
  assert.equal(page.assignTo, null);
  assert.match(page.status, /Handed to the export tab/);
  assert.match(page.status, /\b26 messages\b/, "the save holds the new chunk only");
});

test("a Jump pressed mid-settle cancels it and the climb still runs whole", async () => {
  const page = await runPage("dm", [], { BRIDGE: "1", JUMP: "rejump" });
  assert.equal(page.armedLabel, "Jump and discard 7 messages?", "the first press asked");
  assert.equal(page.sawRuns, 1, "one climb ran, not a stop-start stutter");
  assert.equal(page.routed, 2, "the confirm and the re-press each routed");
  assert.equal(page.start_at, "2021-01-09");
  assert.equal(page.intentAfter, null);
  assert.match(page.status, /\b26 messages\b/, "the climb ran to the end, undisturbed");
  assert.match(page.status, /Handed to the export tab/);
});

test("Auto-scroll pressed while a jump settles is stopped with Save still held", async () => {
  const page = await runPage("dm", [], { BRIDGE: "1", JUMP: "auto-mid-settle" });
  assert.equal(page.saveOffAtStop, true);
  assert.match(page.status, /Handed to the export tab/);
  assert.match(page.status, /\b26 messages\b/, "the jump's own climb ran whole");
});

test("closing the panel mid-settle ends the settle with it", async () => {
  const page = await runPage("dm", [], { JUMP: "close-during-settle", NO_ROUTE: "1" });
  assert.equal(page.removed, true);
  assert.equal(page.autoLabel, "Auto-scroll", "nothing started a climb on the removed panel");
  assert.ok(page.spokenBeforeClose, "the save's own announce was captured before the close");
  assert.equal(page.spoken, page.spokenBeforeClose, "nothing was announced after the close");
  assert.equal(page.intentAfter, null, "the reload intent dies with the panel");
});

test("when the route lands but the anchor never enters seen, the climb starts after the grace, without a reload", async () => {
  // the anchor row never renders (a blocked author's message folded behind a bar): the
  // old give-up offered the reload here, but the reload lands on the same anchor behind
  // the same bar — a loop. The settle's grace now runs out into a climb on the landed page.
  const page = await runPage("dm", [], { BRIDGE: "1", JUMP: "stall" });
  assert.equal(page.armedLabel, "Jump and discard 7 messages?", "the pre-route ask came first");
  assert.equal(page.pathname, "/channels/@me/600/797253304320000000", "the route landed; only the anchor was missing");
  assert.equal(page.climbStarted, true, "the grace ran out and the climb started on the landed page");
  assert.equal(page.reloadLabel, null, "no reload is offered for a landed route");
  assert.equal(page.assignBefore, null, "nothing navigates");
  assert.equal(page.sawRuns, 1, "one climb ran, not a stop-start stutter");
  assert.equal(page.start_at, "2021-01-09");
  assert.equal(page.saveDisabledAfter, false, "Save is usable again once the settle has ended");
  assert.match(page.spokenAtClimb, /^Jumped, but the linked message didn't load in time/, "said, and still standing once the climb has started");
  assert.match(page.status, /Handed to the export tab/);
});

test("a Save pressed while a settle is in flight finishes first; the settle neither resets nor starts the climb under it", async () => {
  // the save's bar wait is the window (guild-hidden's bars hold it open): without the
  // settle's saving-check a mid-wait tick resets the chunk and starts the climb while
  // saveNow is still reading seen
  const page = await runPage("guild-hidden", [], { BRIDGE: "1", JUMP: "save-race" });
  assert.match(page.armedLabel, /^Jump and discard \d+ messages\?$/, "the pre-route ask came first");
  assert.equal(page.saveDisabledMidSettle, true, "Save is held while the settle runs");
  assert.equal(page.autoDuringSave, "Auto-scroll", "no climb started while the save was in flight");
  assert.ok(page.islandMessages > 0, "the in-flight save carried its island whole");
  assert.equal(page.sawRuns, 1, "one climb ran, after the save");
  assert.match(page.status, /Handed to the export tab/);
});

test("the anchor rendering mid-grace is used: the climb starts from the link, start at filled (review #368)", async () => {
  // between e2e (renders at once) and stall (renders at never): the route lands, a few
  // ticks of the grace pass, then the anchor's row mounts — the settle takes it instead
  // of running out into an anchorless climb
  const page = await runPage("dm", [], { BRIDGE: "1", JUMP: "late-anchor" });
  assert.equal(page.armedLabel, "Jump and discard 7 messages?", "the pre-route ask came first");
  assert.equal(page.pathname, "/channels/@me/600/797253304320000000", "the route landed");
  assert.equal(page.climbStarted, true, "the climb started once the anchor rendered");
  assert.equal(page.sawRuns, 1, "one climb ran");
  assert.equal(page.start_at, "2021-01-09", "start at filled from the link's day, not left empty");
  assert.match(page.status, /Handed to the export tab/);
  assert.ok(!page.spokenAll.some((s) => /didn't load in time/.test(s)), "the linked message loaded, so nothing says it didn't");
});

test("the confirmed discard resets the whole chunk's provenance, not just its messages", async () => {
  // a climb ran to its stop-at and saved ("as asked"), then the jump started a new
  // chunk with no stop-at: a reach in its save would be the discarded climb's, inherited
  const page = await runPage("dm", [], { BRIDGE: "1", JUMP: "discard-state" });
  assert.equal(page.armedLabel, "Jump", "a saved chunk has nothing unsaved, so no ask");
  assert.match(page.firstSaveStatus, /as asked/, "the first chunk did reach its stop-at");
  assert.equal(page.reached_since, null, "the new chunk inherits no reached_since");
  assert.equal(page.hiddenGroups, 0, "the new chunk inherits no blocked/ignored groups");
  assert.doesNotMatch(page.status, /as asked/, "the save reports no reach from the discarded chunk");
  assert.doesNotMatch(page.status, /from page text only/, "the save counts no discarded rows' page-text provenance");
  assert.doesNotMatch(page.status, /WOULD NOT OPEN/, "the save reports no groups from the discarded page");
  assert.match(page.status, /the start was not reached/, "the new chunk's own climb ran to its own end");
  assert.equal(page.startAt, "2021-01-09");
});

test("a Save in flight disables Jump", async () => {
  const page = await runPage("dm", [], { JUMP: "during-save" });
  assert.equal(page.disabledDuringSave, true, "no armed press can land mid-handover");
  assert.equal(page.armedLabel, "Jump", "the save disarms any standing ask");
});

test("after a give-up, Save works again without another Jump press (review #368 round 2)", async () => {
  // the give-up runs inside the settle's own timeout: its spent timer id used to stay
  // set, so syncButtons kept Save disabled until a second press re-armed Jump — and a
  // user who stayed by editing the field could never save what the page had collected
  const page = await runPage("dm", [], { JUMP: "giveup-edit", NO_ROUTE: "1", JUMP_SKEW: "1" });
  assert.equal(page.armedLabel, "Jump and discard 7 messages?", "the pre-route ask came first");
  assert.match(page.reloadLabel, /^Jump and discard/, "the give-up armed the reload offer");
  assert.equal(page.saveDisabledAfterEdit, false, "Save came back when the settle ended");
});

test("with nothing collected, the fallback reloads without asking", async () => {
  const page = await runPage("dm", [], { JUMP: "fallback-empty", NO_ROUTE: "1", JUMP_SKEW: "1" });
  assert.equal(page.assignTo, "https://discord.com/channels/@me/600/797253304320000000");
  assert.equal(page.armedLabel, "Jump", "no discard offer when nothing would be lost");
  assert.equal(page.startAt, "2021-01-09");
});

test("a link that is not a message link says what to paste instead", async () => {
  const page = await runPage("dm", [], { JUMP: "bad" });
  assert.equal(page.jumpError, "Paste a message link: right-click a message, then Copy Link (discord.com/channels/…).");
  assert.equal(page.pathname, "/channels/@me/600", "the view stays put");
  assert.equal(page.startAt, "");
  assert.equal(page.intentAfter, null);
  assert.equal(page.focused, true, "focus returns to the field");
  assert.equal(page.jumpInvalid, "true");
  assert.equal(page.jumpDescribed, "leket-jump-error");
});

test("a link to another conversation is refused", async () => {
  // the guild segment is read too (r4): "@me" mismatches on the channel only, "555" on
  // the guild only, and the default link mismatches both
  for (const env of [{ JUMP: "other" }, { JUMP: "other", OTHER_GUILD: "@me" }, { JUMP: "other", OTHER_GUILD: "555" }]) {
    const page = await runPage("dm", [], env);
    assert.equal(page.jumpError, "The link points at another conversation — open it in this tab, then paste it here.");
    assert.equal(page.pathname, "/channels/@me/600");
    assert.equal(page.startAt, "");
    assert.equal(page.intentAfter, null);
    assert.equal(page.focused, true);
    assert.equal(page.jumpInvalid, "true");
  }
});

test("a reload after the jump fills “start at” from the intent and waits for the press", async () => {
  const page = await runPage("dm", [], { JUMP: "intent", JUMP_INTENT: "1" });
  assert.equal(page.startAt, "2021-01-09");
  assert.equal(page.autoLabel, "Auto-scroll", "the climb stays the user's press on the reload path");
  assert.equal(page.intentAfter, null, "the intent is consumed, not reused");
  assert.equal(page.spoken, "Jumped to 2021-01-09: “start at” is filled — press Auto-scroll to climb from there.");
});

test("a stale or foreign jump intent is dropped", async () => {
  for (const kind of ["foreign", "stale"]) {
    const page = await runPage("dm", [], { JUMP: "intent", JUMP_INTENT: kind });
    assert.equal(page.startAt, "", `${kind}: the field stays empty`);
    assert.equal(page.spoken, "", `${kind}: nothing announced`);
    assert.equal(page.intentAfter, null, `${kind}: the intent is consumed anyway`);
  }
});

test("a half-typed stop-at date blocks Auto-scroll and says why, instead of climbing to the start", async () => {
  const page = await runPage("auto", [], { DATE_BAD: "stop-at" });
  assert.equal(page.loads, 0, "nothing scrolled");
  assert.deepEqual(page.paces, []);
  assert.equal(page.dateError, `The "stop at" date can't be read: type a whole day (2015 or later) or pick one from the calendar, or clear it.`);
  assert.deepEqual(page.invalid, ["false", "true"]);
  // the unreadable field is described by the note and the error together; the readable
  // one keeps the note alone (review round 1, low 2)
  assert.deepEqual(page.describedby,
    ["leket-direction-note", "leket-direction-note leket-date-error"]);
  assert.deepEqual(page.focused, ["stop-at"]);
  // the same for start-at, whose reason names it: caught before the climb, not at Save
  const start = await runPage("auto", [], { DATE_BAD: "start-at" });
  assert.equal(start.loads, 0);
  assert.match(start.dateError, /^The "start at" date can't be read/);
  assert.deepEqual(start.invalid, ["true", "false"]);
  assert.deepEqual(start.focused, ["start-at"]);
  // both bad: the reason names both, focus goes to the first
  const both = await runPage("auto", [], { DATE_BAD: "start-at,stop-at" });
  assert.equal(both.loads, 0);
  assert.equal(both.dateError, `The "start at" and "stop at" dates can't be read: type a whole day (2015 or later) or pick one from the calendar, or clear them.`);
  assert.deepEqual(both.invalid, ["true", "true"]);
  assert.deepEqual(both.focused, ["start-at"]);
});

test("a whole stop-at date stops the climb at that day", async () => {
  const page = await runPage("auto", [], { STOP_AT: "2021-01-01" });
  assert.equal(page.loads, 1);
  assert.match(page.status, / — reached 2021-01-01$/);
  assert.equal(page.dateError, "");
});

test("a whole stop-at date before 2015 blocks Auto-scroll like a half-typed one", async () => {
  // the range path: a value Chromium keeps, but below min (validity.rangeUnderflow)
  const page = await runPage("auto", [], { DATE_EARLY: "stop-at" });
  assert.equal(page.loads, 0);
  assert.match(page.dateError, /^The "stop at" date can't be read/);
  assert.deepEqual(page.invalid, ["false", "true"]);
  assert.deepEqual(page.focused, ["stop-at"]);
});

test("a stop-at date being retyped mid-climb gets one step's grace: fixed in time, the climb goes on", async () => {
  // broken as step 3's pause is set, cleared (with its input event) as step 4's is: the
  // check at step 4's end forgave it, the one at step 5's found it readable
  const page = await runPage("auto", [], { DATE_BAD_AT_STEP: "3", DATE_FIX_AT_STEP: "4" });
  assert.equal(page.loads, 25);
  assert.match(page.status, /reached the start/);
  // nothing stale is left once it reads
  assert.equal(page.dateError, "");
  assert.deepEqual(page.invalid, ["false", "false"]);
  // #282 low: fixing to a whole date (not just clearing) honours that date on the next step
  const retyped = await runPage("auto", [], { DATE_BAD_AT_STEP: "3", DATE_FIX_AT_STEP: "4", DATE_FIX_VAL: "2021-01-01" });
  assert.equal(retyped.loads, 4);
  assert.match(retyped.status, / — reached 2021-01-01$/);
  assert.equal(retyped.dateError, "");
  // #282 low: while stop-at holds focus, an unreadable date is forgiven beyond one step;
  // once focus leaves while still unreadable, the next step stops the climb
  const focused = await runPage("auto", [], { DATE_BAD_AT_STEP: "3", DATE_FOCUS_STOP_AT: "1", DATE_BLUR_AT_STEP: "6" });
  assert.equal(focused.loads, 6);
  assert.match(focused.status, / — stopped: The "stop at" date can't be read/);
  // #282 low: reaching the start during the stop-at grace step does not claim "reached the start"
  // while stop-at is unreadable; it waits one more step and stops with the date error
  const atStartBad = await runPage("auto", [], { DATE_BAD_AT_STEP: "27" });
  assert.equal(atStartBad.loads, 25);
  assert.doesNotMatch(atStartBad.status, /reached the start/);
  assert.match(atStartBad.status, / — stopped: The "stop at" date can't be read/);
  // even when stop-at stays focused at the start, idle >= 3 stops with the date error
  // rather than running on to idle >= 8 and claiming STALLED, not at the start
  const atStartFocused = await runPage("auto", [], { DATE_BAD_AT_STEP: "27", DATE_FOCUS_STOP_AT: "1" });
  assert.equal(atStartFocused.loads, 25);
  assert.doesNotMatch(atStartFocused.status, /reached the start|STALLED/);
  assert.match(atStartFocused.status, / — stopped: The "stop at" date can't be read/);
});

test("fixing a date after Auto-scroll refused clears the reason and aria-invalid as she types", async () => {
  // no climb runs after the refusal, so only the fields' input listener can clear them
  const page = await runPage("auto", [], { DATE_BAD: "stop-at", DATE_FIX_AFTER_BLOCK: "stop-at" });
  assert.match(page.blocked.dateError, /^The "stop at" date can't be read/);
  assert.deepEqual(page.blocked.invalid, ["false", "true"]);
  assert.equal(page.loads, 0);
  assert.equal(page.dateError, "");
  assert.deepEqual(page.invalid, ["false", "false"]);
  // the fix also drops the error from the field's description, leaving the note
  assert.deepEqual(page.blocked.describedby,
    ["leket-direction-note", "leket-direction-note leket-date-error"]);
  assert.deepEqual(page.describedby,
    ["leket-direction-note", "leket-direction-note"]);
});

test("a stop-at date made unreadable mid-climb stops the climb, not runs it to the start", async () => {
  // broken as step 3's pause is set: step 4's check forgives it, step 5's stops, so
  // the climb ends after 4 loads (one per step that ran its nudge before the stop)
  const page = await runPage("auto", [], { DATE_BAD_AT_STEP: "3" });
  assert.equal(page.loads, 4);
  assert.match(page.status, / — stopped: The "stop at" date can't be read/);
  assert.ok(!/reached the start/.test(page.status));
  // a start-at broken mid-climb only matters at Save: the climb goes on to the start
  const start = await runPage("auto", [], { DATE_BAD_AT_STEP: "3:start-at" });
  assert.equal(start.loads, 25);
  assert.match(start.status, /reached the start/);
});

test("Save still saves with a half-typed start-at, and says it recorded none", async () => {
  const page = await runPage("dm", [], { DATE_BAD: "start-at" });
  assert.equal(page.export.messages.length, 7);
  assert.equal(page.export.start_at, null);
  assert.match(page.status, /; "start at" could not be read, so this save records no start-at \(fix it and save again to have it checked\)$/);
  assert.match(page.dateError, /^The "start at" date can't be read/);
});

test("start at records a chunk's newest edge and calls the overlap harmless", async () => {
  const page = await runPage("dm", [], { START_AT: "2021-01-04" });
  const d = page.export;
  assert.deepEqual([d.start_at, d.messages_after_start], ["2021-01-04", 4]);
  assert.match(page.status, /newest 2021-01-07 00:00 UTC/);
  assert.match(page.status, /; 4 messages are dated on or after start-at 2021-01-04 \(UTC days, as "stop at" is\): that overlaps the chunk before, nothing is lost/);
});

test("start at warns when the newest message is more than a day before start-at, not when it is one day before", async () => {
  const gap = await runPage("dm", [], { START_AT: "2021-01-10" });
  assert.deepEqual([gap.export.start_at, gap.export.messages_after_start], ["2021-01-10", 0]);
  assert.match(gap.status, /; the newest message is dated 2021-01-07, more than a day before start-at 2021-01-10: if the conversation had messages between those days they are NOT in this save \(jump to the newest search result and save again\)/);
  const oneDay = await runPage("dm", [], { START_AT: "2021-01-08" });
  assert.deepEqual([oneDay.export.start_at, oneDay.export.messages_after_start], ["2021-01-08", 0]);
  assert.ok(!oneDay.status.includes("NOT in this save"));
});

test("a message quoting the start header's wording doesn't end the climb as the start", async () => {
  const { loads, status } = await runPage("auto", [], { AUTO_QUOTE: "1" });
  assert.equal(loads, 25);
  assert.doesNotMatch(status, /reached the start/);
  assert.match(status, /STALLED, not at the start/);
  // a row that is a piece of the header ("Welcome") is cut from the row, not the header
  const short = await runPage("auto", [], { AUTO_QUOTE: "short" });
  assert.match(short.status, /reached the start of the channel/);
  // a later row opening with an earlier row's piece ("Welcome to" after "Welcome"): rows
  // cut later-first, so the "Welcome" cut takes the later row's copy and the "Welcome to"
  // cut still finds its row — first-to-last would leave the cut the header's copy instead
  const nested = await runPage("auto", [], { AUTO_QUOTE: "nested" });
  assert.match(nested.status, /reached the start of the channel/);
  assert.equal(nested.loads, 25);
});

test("auto-scroll climbs at a paced 2-4 s a step, with a 30-60 s rest every 20 steps", async () => {
  const { paces, restNotes, loads, status } = await runPage("auto");
  assert.equal(loads, 25);
  assert.match(status, /reached the start of the channel/);
  // the long rest says so on the panel, and the note is gone once the climb is over
  assert.equal(restNotes.length, 1);
  assert.match(restNotes[0], /resting for up to a minute/);
  assert.doesNotMatch(status, /resting/);
  // the first step starts at once; then one pause after each step that didn't end the climb
  assert.equal(paces[0], 0);
  const after = paces.slice(1);
  assert.equal(after.length, 26, "25 loading steps and one empty one before the start is confirmed");
  after.forEach((ms, k) => {
    const [lo, hi] = (k + 1) % 20 === 0 ? [30000, 60000] : [2000, 4000];
    assert.ok(ms >= lo && ms < hi, `pause after step ${k + 1}: ${ms} ms`);
  });
});

test("Stop during the long rest takes the rest note off the panel at once", async () => {
  const { paces, restNotes, status } = await runPage("auto", [], { AUTO_STOP_REST: "1" });
  assert.match(restNotes[0], /resting for up to a minute/);
  // stopped as the rest began: no step after it
  assert.ok(paces.at(-1) >= 30000);
  assert.doesNotMatch(status, /resting/);
});

test("Stop and Auto-scroll again mid-climb keep counting toward the long rest", async () => {
  const plain = await runPage("auto");
  const restarted = await runPage("auto", [], { AUTO_RESTART: "10" });
  // the rest still comes once 20 steps have loaded, not 20 steps after the restart
  assert.deepEqual(plain.restLoads, [20]);
  assert.deepEqual(restarted.restLoads, [20]);
  assert.equal(restarted.loads, 25);
  // the restart waits out the pause the Stop cut short: no pause under 2 s after the first
  assert.ok(restarted.paces.slice(1).every((ms) => ms >= 2000), restarted.paces.join(","));
  // and it is exactly the cut pause (all of it: the clock hadn't moved when Stop landed)
  assert.ok(Math.abs(restarted.paces[11] - restarted.paces[10]) < 1, restarted.paces.join(","));
});

test("Stop in the wait after a nudge, and Auto-scroll again, wait out the pacing gap", async () => {
  const restarted = await runPage("auto", [], { AUTO_STOP_WAIT: "3" });
  assert.equal(restarted.loads, 25);
  assert.match(restarted.status, /reached the start of the channel/);
  // Stop lands in the wait after step 3's nudge, with the clock still at the nudge: the
  // restart's own step waits the unexpired 2-4 s gap out, it doesn't nudge at once
  assert.ok(restarted.paces[3] >= 2000 && restarted.paces[3] < 4000, restarted.paces.join(","));
  // step 3's nudge was made before the Stop, so it counts toward the long rest: the rest
  // still comes after the 20th nudge (here, the 20th load), not one step late
  assert.deepEqual(restarted.restLoads, [20]);
  // A climb that ends in a quick wait (reached-since) leaves the nudge gap standing, so
  // a restart inside it still paces — the same in kind as a pause remainder before this
  // fix; the long-rest path overwrites the gap exactly as before.
});

test("Stop in the wait after the 20th nudge, and Auto-scroll again, still take the long rest", async () => {
  const { paces, restNotes, restLoads, loads, status } = await runPage("auto", [], { AUTO_STOP_WAIT: "20" });
  // the rest is owed from the 20th nudge on: the restart waits it out (all of it: the
  // clock is still at the nudge), with the note up, instead of moving on after 2-4 s
  assert.deepEqual(restLoads, [20], paces.join(","));
  assert.equal(paces.filter((ms) => ms >= 30000).length, 1, paces.join(","));
  assert.match(restNotes[0], /resting for up to a minute/);
  assert.equal(loads, 25);
  assert.match(status, /reached the start of the channel/);
});

test("Stop and Auto-scroll again during the long rest wait out the rest", async () => {
  const { paces, restNotes, loads, status } = await runPage("auto", [], { AUTO_RESTART: "rest" });
  const long = paces.filter((ms) => ms >= 30000);
  // the rest, then what was left of it (all of it: the clock hadn't moved) after the restart
  assert.equal(long.length, 2, paces.join(","));
  assert.ok(Math.abs(long[1] - long[0]) < 1, paces.join(","));
  assert.equal(restNotes.length, 2);
  assert.match(restNotes[1], /resting for up to a minute/);
  assert.equal(loads, 25);
  assert.match(status, /reached the start of the channel/);
});

test("hidden tab pauses Auto-scroll without stalling, cancels queued nudge rAF, and resumes when visible (TASK-73)", async () => {
  // hidden mid-climb during a pacing pause for 10 virtual minutes: shows paused note,
  // makes no progress while hidden, and finishes cleanly on return without stalling
  const mid = await runPage("auto", [], { AUTO_HIDE_AT_STEP: "10" });
  assert.match(mid.statusWhileHidden, / — paused while this tab is in the background: switch back to continue$/);
  assert.equal(mid.loadsAfterHiddenWait, mid.loadsAtHide, "no loads while hidden");
  assert.equal(mid.loads, 25);
  assert.match(mid.status, /reached the start of the channel/);
  assert.doesNotMatch(mid.status, /paused while this tab/);

  // hidden during the long rest for 10 virtual minutes: wall-clock rest elapsed while hidden,
  // so resume continues immediately (0 ms wait) without doubling the rest
  const rest = await runPage("auto", [], { AUTO_HIDE_AT_STEP: "rest" });
  assert.match(rest.statusWhileHidden, /paused while this tab is in the background/);
  assert.doesNotMatch(rest.statusOnResume, /resting|paused/);
  assert.equal(rest.loadsAfterHiddenWait, rest.loadsAtHide);
  assert.equal(rest.loads, 25);
  assert.match(rest.status, /reached the start of the channel/);
  assert.equal(rest.paces.filter((ms) => ms >= 30000).length, 1);

  // hidden during the long rest for only 5 virtual seconds: remaining wall-clock rest
  // (orig - 5000 ms) is still waited out on return, with the rest note shown again
  const shortRest = await runPage("auto", [], { AUTO_HIDE_AT_STEP: "rest", AUTO_HIDE_MS: "5000" });
  assert.match(shortRest.statusWhileHidden, /paused while this tab is in the background/);
  assert.match(shortRest.statusOnResume, / — resting for up to a minute so the history loads at a person's pace$/);
  assert.equal(shortRest.loadsAfterHiddenWait, shortRest.loadsAtHide);
  assert.equal(shortRest.loads, 25);
  assert.match(shortRest.status, /reached the start of the channel/);
  const longIdx = shortRest.paces.findIndex((ms) => ms >= 30000);
  assert.ok(longIdx >= 0, shortRest.paces.join(","));
  const resumedDelay = shortRest.paces[longIdx + 1];
  assert.ok(Math.abs(resumedDelay - (shortRest.paces[longIdx] - 5000)) < 1,
    `expected resumed delay ~${shortRest.paces[longIdx] - 5000}, got ${resumedDelay}`);

  // Stop pressed while paused clears the paused note, and returning to visible does not restart
  const stopped = await runPage("auto", [], { AUTO_HIDE_AT_STEP: "10", AUTO_HIDE_STOP: "1" });
  assert.match(stopped.statusWhileHidden, /paused while this tab is in the background/);
  assert.doesNotMatch(stopped.statusAfterStopWhileHidden, /paused while this tab/);
  assert.equal(stopped.loads, stopped.loadsAtHide, "unhiding after Stop must not resume");

  // hidden during wait() before nudge's rAF fires: rAF is cancelled (no burst on return),
  // step count is rolled back (long rest still lands at load 20), and climb finishes cleanly
  const inWait = await runPage("auto", [], { AUTO_HIDE_IN_WAIT: "3" });
  assert.match(inWait.statusWhileHidden, /paused while this tab is in the background/);
  assert.equal(inWait.rafCancelled, 1, "pending nudge rAF must be cancelled on hide");
  assert.equal(inWait.loadsAfterHiddenWait, inWait.loadsAtHide);
  assert.deepEqual(inWait.restLoads, [20], "cancelled nudge must not shift the long-rest cadence");
  assert.equal(inWait.loads, 25);
  assert.match(inWait.status, /reached the start of the channel/);

  // #293 low: hidden during wait() AFTER nudge's rAF already dispatched the wheel: step stays
  // counted (preserving pacing and long-rest cadence), remaining pause is honoured on return,
  // and climb finishes cleanly without stalling
  const afterRaf = await runPage("auto", [], { AUTO_HIDE_AFTER_RAF: "3", AUTO_HIDE_MS: "500" });
  assert.match(afterRaf.statusWhileHidden, /paused while this tab is in the background/);
  assert.equal(afterRaf.rafCancelled, 0, "rAF already fired before hide");
  assert.equal(afterRaf.loadsAtHide, 3, "wheel already dispatched step 3's load");
  assert.equal(afterRaf.loadsAfterHiddenWait, 3, "no loads while hidden");
  assert.ok(afterRaf.paces[3] >= 1500 && afterRaf.paces[3] < 3500,
    `remaining pause after 500 ms hidden should be in [1500, 3500), got ${afterRaf.paces[3]}`);
  assert.deepEqual(afterRaf.restLoads, [20], "fired wheel stays counted toward the 20-step rest");
  assert.equal(afterRaf.loads, 25);
  assert.match(afterRaf.status, /reached the start of the channel/);

  // #293 low: Auto-scroll pressed while tab is already hidden enters paused state immediately
  // with zero loads until visible, then completes cleanly
  const startHidden = await runPage("auto", [], { AUTO_START_HIDDEN: "1" });
  assert.match(startHidden.statusWhileHidden, / — paused while this tab is in the background: switch back to continue$/);
  assert.equal(startHidden.loadsAtHide, 0);
  assert.equal(startHidden.loadsAfterHiddenWait, 0);
  assert.doesNotMatch(startHidden.statusOnResume, /paused while this tab/);
  assert.equal(startHidden.loads, 25);
  assert.match(startHidden.status, /reached the start of the channel/);

  // hiding while idle changes nothing, and Close removes the visibilitychange listener
  const idle = await runPage("dm", [], { CLOSE: "hide-idle" });
  assert.equal(idle.hiddenStatus, idle.before);
  assert.equal(idle.visListenersBeforeClose, 1);
  assert.equal(idle.visListenersAfterClose, 0);
  assert.equal(idle.removed, true);
});

test("terminal and Save statuses survive panel-only and external DOM mutations, and pause/resume while Auto-scroll runs alongside Save (TASK-87)", async () => {
  // Auto-scroll terminal statuses (reached the start, STALLED): panel-only mutations do not
  // schedule harvest(), and external DOM mutations still harvest without erasing the terminal line
  for (const [env, pattern] of [
    [{ AUTO_MUTATE_AFTER_END: "1" }, / — reached the start of the channel$/],
    [{ AUTO_QUOTE: "1", AUTO_MUTATE_AFTER_END: "1" }, / — STALLED, not at the start/],
  ]) {
    const page = await runPage("auto", [], env);
    assert.match(page.mutReport.beforeMut, pattern);
    assert.equal(page.mutReport.qsaPanelDelta, 0, "panel-only mutation must not trigger harvest");
    assert.equal(page.mutReport.afterPanelMut, page.mutReport.beforeMut);
    assert.ok(page.mutReport.qsaExtDelta > 0, "external DOM mutation still runs harvest");
    assert.equal(page.mutReport.afterExtMut, page.mutReport.beforeMut, "external harvest must not erase terminal status");
    assert.ok(page.mutReport.qsaMixedDelta > 0, "mixed panel + external batch still runs harvest");
  }

  // Save statuses (download fallback and bridge handoff) survive panel-only and external mutations
  // and a new message, which is counted after them (TASK-120)
  for (const [env, pattern] of [
    [{ MUTATE_AFTER_SAVE: "1" }, /^Saved to Downloads\/discord-someone-600\.json/],
    [{ MUTATE_AFTER_SAVE: "1", BRIDGE: "1" }, /^Handed to the export tab/],
  ]) {
    const page = await runPage("dm", [], env);
    assert.match(page.mutReport.beforeMut, pattern);
    assert.equal(page.mutReport.qsaPanelDelta, 0, "panel-only mutation must not trigger harvest");
    assert.equal(page.mutReport.afterPanelMut, page.mutReport.beforeMut);
    assert.ok(page.mutReport.qsaExtDelta > 0, "external DOM mutation still runs harvest");
    assert.equal(page.mutReport.afterExtMut, page.mutReport.beforeMut, "external harvest must not erase Save status");
    // #295 low: the arrival is plain (no new warnings), so the held Save result stays up —
    // only fresh warning content releases the hold back to live counts (see the shut test)
    assert.match(page.mutReport.afterNewMsg, pattern,
      "a plain arrival keeps the held Save result line (the carried low's ask)");
    assert.equal(page.mutReport.afterNewMsg, `${page.mutReport.beforeMut}; +1 new since this save`);
    assert.equal(page.statusAnnouncements.length, 1, "the note is not read out");
  }

  // #294 low: starting Auto-scroll during Save's 1 s blocked-bar wait keeps
  // "Opening blocked/ignored messages…" visible until Save finishes its wait
  const barAuto = await runPage("guild-hidden", [], { AUTO_DURING_BAR_WAIT: "1" });
  assert.equal(barAuto.statusDuringWait, "Opening blocked/ignored messages…");
  assert.equal(barAuto.statusAfterAutoStart, "Opening blocked/ignored messages…");
  assert.match(barAuto.statusAfterSave, /^Saved to Downloads\/discord-_general_Test_Server-600\.json/);
  assert.equal(barAuto.statusAnnouncements[0], "Opening blocked/ignored messages…");
  assert.match(barAuto.statusAnnouncements[1], /^Saved to Downloads\/discord-_general_Test_Server-600\.json/);
  assert.match(barAuto.statusAnnouncements[2], /^Auto-scroll stopped, \d+ messages?\.$/);

  // Auto-scroll finishing during Save's 1 s blocked-bar wait neither hides Save progress
  // early nor drops the terminal Auto-scroll announcement or Save's final result
  const barAutoFinish = await runPage("guild-hidden", [], { AUTO_DURING_BAR_WAIT: "1", STOP_AT: "2022-01-01" });
  assert.equal(barAutoFinish.statusDuringWait, "Opening blocked/ignored messages…");
  assert.equal(barAutoFinish.statusAfterAutoFinishDuringWait, "Opening blocked/ignored messages…");
  assert.match(barAutoFinish.statusAfterSave, /\(from 2022-01-01 on, as asked\)/);
  assert.equal(barAutoFinish.statusAnnouncements[0], "Opening blocked/ignored messages…");
  assert.match(barAutoFinish.statusAnnouncements[1], / — reached 2022-01-01$/);
  assert.match(barAutoFinish.statusAnnouncements[2], /^Saved to Downloads\/discord-_general_Test_Server-600\.json.*\(from 2022-01-01 on, as asked\)/);

  // New message harvested while bridge handOver() is in flight: the arrival was already in
  // unsaved() when the hold was set, and carries no fresh warnings, so the result line stays
  // up (the carried low's ask) and the Save result still announces
  const midHandover = await runPage("dm", [], { BRIDGE: "1", BRIDGE_HARVEST_MID_HANDOVER: "1" });
  assert.equal(midHandover.export.messages.length, 7);
  assert.match(midHandover.status, /^Handed to the export tab \(it opens next to this one\): 7 messages/,
    "a plain mid-handover arrival keeps the held Save result line");
  assert.match(midHandover.status, /; \+1 new since this save$/, "a message the save just missed is counted");
  assert.equal(midHandover.statusAnnouncements.length, 1);
  assert.match(midHandover.statusAnnouncements[0], /^Handed to the export tab \(it opens next to this one\): 7 messages/);

  // Auto-scroll active alongside an earlier Save message: pauseHidden()/resumeHidden() keep
  // the Save message intact (appending/clearing only the paused note) until new messages arrive
  const midSave = await runPage("auto", [], { AUTO_SAVE_THEN_HIDE: "1" });
  assert.match(midSave.statusAfterMidSave, /^Saved to Downloads\/discord-_general_Test_Server-600\.json/);
  assert.match(midSave.statusWhileHidden, /^Saved to Downloads\/discord-_general_Test_Server-600\.json.* — paused while this tab is in the background: switch back to continue$/);
  assert.equal(midSave.statusOnResume, midSave.statusAfterMidSave, "resumeHidden must restore Save status without erasing it");
  assert.equal(midSave.loadsAfterHiddenWait, midSave.loadsAtHide);
  assert.equal(midSave.loads, 25);
  assert.match(midSave.status, / — reached the start of the channel$/);

  // Starting a fresh Auto-scroll run after a Save clears the held Save status back to live counts
  const restart = await runPage("auto", [], { AUTO_RESTART_AFTER_SAVE: "1" });
  assert.match(restart.statusAfterPreSave, /^Saved to Downloads\/discord-_general_Test_Server-600\.json/);
  assert.match(restart.statusOnRestart, /^7 messages, oldest 2021-01-01$/);
  assert.equal(restart.loads, 25);
  assert.match(restart.status, / — reached the start of the channel$/);
  // #263 low: the line clears (the run owns it), but the live region keeps the released
  // result text until the run's first progress announce overwrites it — AT may still be
  // reading the result the line just gave way to
  assert.match(restart.liveOnRestart, /^Saved to Downloads\/discord-_general_Test_Server-600\.json/,
    `the live region keeps the released Save result at run start: ${JSON.stringify(restart.liveOnRestart)}`);
});

test("a held Save result survives a plain arrival; a newly shut blocked group brings the counts and warnings back (#295 low)", async () => {
  const page = await runPage("guild-hidden", [], { MUTATE_AFTER_SAVE_SHUT: "1" });
  const { statusAfterArrival, statusAfterShut } = page.shutReport;
  // the arrival harvest runs inside the re-click throttle: no bar is clicked, no warning
  // changes, so it is a plain arrival and the held Save result stays up
  assert.match(statusAfterArrival, /^Saved to Downloads\/discord-_general_Test_Server-600\.json/,
    `a plain arrival keeps the held Save result line: ${statusAfterArrival}`);
  // a blocked/ignored group newly shut: the hold releases so the fresh warning is never hidden
  assert.match(statusAfterShut, /^12 messages, oldest/,
    `live counts return once a group turns shut: ${statusAfterShut}`);
  assert.match(statusAfterShut, /, 2 WOULD NOT OPEN .*after save, shut bar/,
    `the fresh warning shows in the counts line: ${statusAfterShut}`);
});

test("a shut group opening while another newly shuts still releases the hold: the hold compares the shut groups, not the count (TASK-87)", async () => {
  const page = await runPage("guild-hidden", [], { MUTATE_AFTER_SAVE_SWAP: "1" });
  const { statusAfterSwap } = page.swapReport;
  // group A (shut at Save) opened and group B newly shut: the shut count is unchanged, but
  // the fresh warning is real and must never be hidden
  assert.match(statusAfterSwap, /^12 messages, oldest/,
    `live counts return when the shut SET changes even at an equal count: ${statusAfterSwap}`);
  assert.match(statusAfterSwap, /, 1 WOULD NOT OPEN .*after save, swap bar/,
    `the new group's fresh warning shows: ${statusAfterSwap}`);
});

test("long rest interrupted by hide, Stop while hidden, then restart: the climb finishes and announces exactly rest, pause, stop, outcome", async () => {
  // the combined interruption the stop-mid-rest and hide-mid-rest runs don't cover: pacing
  // state (restCut/restOwed/nextStepAt) must survive hide + stop + restart in one piece
  const page = await runPage("auto", [], { AUTO_HIDE_AT_STEP: "rest", AUTO_HIDE_STOP: "1", AUTO_HIDE_STOP_RESTART: "1" });
  assert.equal(page.loads, 25);
  assert.match(page.status, / — reached the start of the channel$/);
  assert.doesNotMatch(page.status, /resting|paused while this tab/);
  assert.equal(page.statusAnnouncements.length, 4, JSON.stringify(page.statusAnnouncements));
  assert.match(page.statusAnnouncements[0], /^Resting for up to a minute/);
  assert.equal(page.statusAnnouncements[1], "Auto-scroll paused while this tab is in the background: switch back to continue.");
  assert.match(page.statusAnnouncements[2], /^Auto-scroll stopped, \d+ messages\.$/);
  assert.match(page.statusAnnouncements[3], / — reached the start of the channel$/);
});

test("status live region announces terminal, Save, and pause/resume transitions without spamming counts (TASK-88)", async () => {
  // Initial mount: visible status div has no live-region role/aria-live, and dedicated live region starts empty
  const ask = await runPage("dm", [], { CLOSE: "ask" });
  assert.equal(ask.statusAttrs.role, undefined);
  assert.equal(ask.statusAttrs["aria-live"], undefined);
  assert.deepEqual(ask.statusLiveAttrs, { role: "status", "aria-live": "polite", "aria-atomic": "true" });
  assert.equal(ask.statusLiveText, "");
  assert.deepEqual(ask.statusAnnouncements, [], "initial harvest and count growth must not spam live region");

  // 25-step Auto-scroll with 1 long rest + reached start: only resting and terminal outcome announced
  const full = await runPage("auto");
  assert.equal(full.statusAnnouncements.length, 2, `expected only rest + terminal, got ${JSON.stringify(full.statusAnnouncements)}`);
  assert.match(full.statusAnnouncements[0], /^Resting for up to a minute/);
  assert.match(full.statusAnnouncements[1], / — reached the start of the channel$/);

  // 45-step Auto-scroll with 2 distinct long rests (steps 20 and 40): both rests announce
  const twoRests = await runPage("auto", [], { AUTO_LOADS_COUNT: "45" });
  assert.deepEqual(twoRests.restLoads, [20, 40]);
  assert.equal(twoRests.statusAnnouncements.length, 3, `expected 2 rests + terminal, got ${JSON.stringify(twoRests.statusAnnouncements)}`);
  assert.match(twoRests.statusAnnouncements[0], /^Resting for up to a minute/);
  assert.match(twoRests.statusAnnouncements[1], /^Resting for up to a minute/);
  assert.match(twoRests.statusAnnouncements[2], / — reached the start of the channel$/);

  // STALLED, reached stop-at day, and stopped on unreadable stop-at
  const stalled = await runPage("auto", [], { AUTO_QUOTE: "1" });
  assert.equal(stalled.statusAnnouncements.length, 2);
  assert.match(stalled.statusAnnouncements[1], / — STALLED, not at the start/);

  const stoppedDay = await runPage("auto", [], { STOP_AT: "2021-01-01" });
  assert.equal(stoppedDay.statusAnnouncements.length, 1);
  assert.match(stoppedDay.statusAnnouncements[0], / — reached 2021-01-01$/);

  const badStop = await runPage("auto", [], { DATE_BAD_AT_STEP: "3" });
  assert.equal(badStop.statusAnnouncements.length, 1);
  assert.match(badStop.statusAnnouncements[0], / — stopped: The "stop at" date can't be read/);

  // Manual Stop announces once
  const manualStop = await runPage("auto", [], { AUTO_STOP_REST: "1" });
  assert.match(manualStop.statusAnnouncements.at(-1), /^Auto-scroll stopped, \d+ messages?\.$/);

  // Hidden pause & resume transitions (mid-step, during rest, and start-while-hidden)
  const hiddenStep = await runPage("auto", [], { AUTO_HIDE_AT_STEP: "10" });
  assert.ok(hiddenStep.statusAnnouncements.includes("Auto-scroll paused while this tab is in the background: switch back to continue."));
  assert.ok(hiddenStep.statusAnnouncements.includes("Auto-scroll resumed."));
  assert.match(hiddenStep.statusAnnouncements.at(-1), / — reached the start of the channel$/);

  const hiddenRest = await runPage("auto", [], { AUTO_HIDE_AT_STEP: "rest", AUTO_HIDE_MS: "5000" });
  assert.ok(hiddenRest.statusAnnouncements.some((a) => a.startsWith("Auto-scroll resumed — resting for up to a minute")));

  const startHidden = await runPage("auto", [], { AUTO_START_HIDDEN: "1" });
  assert.equal(startHidden.statusAnnouncements[0], "Auto-scroll paused while this tab is in the background: switch back to continue.");
  assert.equal(startHidden.statusAnnouncements[1], "Auto-scroll resumed.");

  // Save results (download fallback and bridge handoff) announce via live region
  const savedDownload = await runPage("dm");
  assert.equal(savedDownload.statusAnnouncements.length, 1);
  assert.match(savedDownload.statusAnnouncements[0], /^Saved to Downloads\/discord-someone-600\.json/);

  const savedBridge = await runPage("dm", [], { BRIDGE: "1" });
  assert.equal(savedBridge.statusAnnouncements.length, 1);
  assert.match(savedBridge.statusAnnouncements[0], /^Handed to the export tab/);
});

test("panel controls (TASK-59): Save is off until a message is collected; Close with unsaved messages asks in place, and closes at once when nothing is unsaved", async () => {
  const empty = await runPage("dm", [], { CLOSE: "empty" });
  assert.equal(empty.saveOff, true, "nothing collected");
  assert.equal(empty.saveCursor, "not-allowed", "an off Save shows the not-allowed cursor");
  assert.equal(empty.closedAtOnce, true, "nothing to discard");

  const ask = await runPage("dm", [], { CLOSE: "ask" });
  assert.equal(ask.saveOff, false);
  // TASK-83: the counts line keeps three lines' height, so the buttons below it don't move
  assert.match(ask.countsStyle, /min-height:\s*4\.5em/);
  const n = Number(ask.collected.match(/^(\d+) messages/)[1]);
  assert.ok(n > 0);
  assert.deepEqual(ask.asking, { close: `Close and discard ${n} messages?`, background: "#f28b82", removed: false },
    "Close with unsaved messages must ask, in words as well as colour, before discarding them");
  assert.equal(ask.removedAfterSecond, true, "the second press discards");
  // a screen reader hears the ask from a status region, silent until Close asks; the
  // region carries no count, which would go stale as the count grows (the button has it)
  assert.equal(ask.spokenBefore, "");
  assert.equal(ask.spokenAsking, "Close and discard the unsaved messages? Press Close again to discard.");
  // role=status implies aria-live and aria-atomic; both are set explicitly so the region
  // keeps its semantics against implicit-role variance
  assert.deepEqual(ask.closeAskAttrs, { role: "status", "aria-live": "polite", "aria-atomic": "true" });
  // a count that grows while Close asks updates the button but isn't spoken again
  assert.equal(ask.grown.close, `Close and discard ${n + 1} messages?`);
  assert.equal(ask.grown.spoken, ask.spokenAsking, "the status region re-announced the ask on a count change");
  // src/lib/panel-move.js makes the heading a drag handle only when it starts "Leket:"
  assert.match(ask.heading, /^Leket: /);
  // the keyboard focus ring is a :focus-visible rule scoped to the panel (inline styles can't carry one)
  assert.match(ask.panelStyle, /#leket-panel button:focus-visible,#leket-panel input:focus-visible\{outline:2px solid #b6beff/);

  // a Close confirmed while Save waits on an export tab that never answers: no download
  // follows the discard (TASK-66), and the wait ends with the Close, not at its timeout
  const mid = await runPage("dm", [], { CLOSE: "midsave", BRIDGE: "1", BRIDGE_ACK: "0" });
  assert.deepEqual(mid, { removed: true, posts: 1, downloaded: false, ackListenersAfterClose: 0 });
  // confirmed sooner, while Save gives a bar that won't open (guild-hidden has one) its
  // second to render: the export tab is never even asked
  const barWait = await runPage("guild-hidden", [], { CLOSE: "midsave", BRIDGE: "1", BRIDGE_ACK: "0" });
  assert.deepEqual(barWait, { removed: true, posts: 0, downloaded: false, ackListenersAfterClose: 0 });

  // a Save, downloaded or handed to the export tab, leaves nothing unsaved; Save is pressed
  // twice and is held off until the first finishes its handoff or download
  for (const env of [{ CLOSE: "saved" }, { CLOSE: "saved", BRIDGE: "1" }]) {
    const saved = await runPage("dm", [], env);
    assert.equal(saved.saveOffDuringSave, true, JSON.stringify(env));
    assert.equal(saved.saves, 1, `one Save at a time: ${JSON.stringify(env)}`);
    assert.equal(saved.closeAfterSave, "Close", JSON.stringify(env));
    assert.equal(saved.closedAtOnceAfterSave, true, JSON.stringify(env));
  }
});

test("the picture of an author's newest message is kept, though an older message is read later", async () => {
  const [, people] = await exportOf("dm-old-avatar");
  const alice = people.get("1|alice_u");
  assert.equal(alice.first_message.slice(0, 10), "2020-12-31", "the older message was read");
  assert.equal(alice.avatar, "a1b2");
});

test("a warning with no new message replaces a held Save result, unless the result already gave it (TASK-120)", async () => {
  const alone = await runPage("guild-hidden", [], { MUTATE_AFTER_SAVE_SHUT: "alone" });
  assert.match(alone.shutReport.statusAfterArrival, /^Saved to Downloads\//);
  assert.doesNotMatch(alone.shutReport.statusAfterArrival, /new since/, "no message came");
  assert.match(alone.shutReport.statusAfterShut, /^\d+ messages, oldest.*WOULD NOT OPEN/);

  const told = await runPage("guild-hidden", [], { MUTATE_AFTER_SAVE_SHUT: "told" });
  assert.match(told.shutReport.statusAfterArrival, /^Saved to Downloads\/.*1 WOULD NOT OPEN/);
  assert.equal(told.shutReport.statusAfterShut, told.shutReport.statusAfterArrival);

  // the same, for the bar at the top of the page once an older message loaded above it
  const moved = await runPage("guild-hidden", [], { MUTATE_AFTER_SAVE_SHUT: "moved" });
  assert.match(moved.shutReport.statusAfterArrival, /^Saved to Downloads\/.*2 WOULD NOT OPEN.*; \+1 new since this save$/);
  assert.equal(moved.shutReport.statusAfterShut, moved.shutReport.statusAfterArrival);
});

test("a bar loaded above the one at the top of the page leaves that one its record", async () => {
  const page = await runPage("guild-hidden", [], { MUTATE_AFTER_SAVE_SHUT: "above" });
  const groups = page.shutReport.second.hidden_groups.groups.filter((g) => g.kind === "blocked");
  const top = groups.find((g) => g.after_message_id === null);
  assert.equal(top.opened, false, "the new top bar never opened");
  const older = page.shutReport.second.messages.find((m) => m.text === "older");
  assert.equal(groups.find((g) => g.after_message_id === older.id).opened, true, "the one it was loaded above had");
});

test("an author whose newest message has no picture gets none, though an older message had one", async () => {
  const [, people] = await exportOf("dm-gone-avatar");
  assert.equal(people.get("1|alice_u").last_message.slice(0, 10), "2021-02-19", "the newest message was read");
  assert.equal(people.get("1|alice_u").avatar, null);
});

test("every page the tests ask for is in WARM", () => {
  const warmKeys = new Set(WARM.map(([s, a = [], e = {}]) => keyOf(s, a, e)));
  assert.deepEqual([...askedByTests].filter((k) => !warmKeys.has(k)), [],
    "a runPage call site is missing from WARM; add its [scenario, args, env] entry");
  assert.deepEqual([...warmKeys].filter((k) => !askedByTests.has(k)), [],
    "a WARM entry no test asks for; remove it or fix its key");
});

test("each author's profile picture is kept by its hash, null where none is set, in a server and a DM", async () => {
  for (const scenario of ["guild", "dm"]) {
    const [d, people] = await exportOf(scenario);
    assert.equal(people.get("1|alice_u")?.avatar, "a1b2", scenario);
    assert.ok(d.participants.every((p) => p.id === "1" || p.avatar === null), scenario);
  }
});
