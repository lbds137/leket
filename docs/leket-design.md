# Leket design note

Leket (לקט, "gleaning") turns this repo from a Discord-only extension into one generic
browser-tools extension: the toolbar popup detects what the current tab supports and offers
that site's commands. The Discord collector that is the whole extension today becomes one
module among several; the paste-in console scripts in dev-docs/browser/ become the others.
Spec: dev-docs BACKLOG.md Inbox, "One browser-tools extension" (Lila 11-04).

## What stays true

- One MV3 extension, unpacked, no build step; manifest.json keeps listing plain files.
- A module works from the tab's own session: fetches go out with `credentials: "include"`
  against host_permissions origins. No tokens, no copied cookies.
- Destructive and bulk flows keep the scripts' proven guards (see Invariants).

## Module layout

    src/
      background.js        — tab opening + badge flags (today's file, extended)
      popup/               — popup.html/js: detect tab → render module card → launch
      modules/
        registry.js        — [{ id, matches(url), page, title, blurb }]
        discord/           — bridge.js, collector.js (moved), export.js
        claude-sessions/   — export.js, rename.js, delete.js
        claude-chat/       — outputs.js
        reddit/            — json.js, prepare.js, download.js, offscreen.js, md.js
        etsy/              — messages.js (from Jackalope's recipe)
      lib/                 — build, download, files, render, summary, zip (today's lib)
                             + paging.js (cursor/offset loops), rest.js (jitter + rest, from #16–18)

Two run homes, because an MV3 popup closes the moment it loses focus:

- **Popup** — detects the active tab, renders that module's card, launches. One-shot
  commands that finish in seconds can run inside it (reddit is one fetch).
- **Extension page (tab)** — every long or reviewable flow opens its own page, like
  today's export tab: sessions export (150 MB part files, resume, incremental input),
  rename (progress + failure list), delete (dry run → confirm count → progress),
  chat outputs (per-chat progress), discord (the existing export flow).

The service worker never carries a long run: pages own their loops; the worker opens tabs
and sets badges, as background.js does now.

DOM-reading modules keep the inject pattern — the collector runs in the page's MAIN world
because Discord's message objects live on its React elements. API-only modules need no page
access at all: an extension page's fetch with host_permissions carries the session cookies.
One exception: the chat-outputs module finds the organization id in the claude.ai tab's own
`performance` entries, so it injects a one-liner into the active tab to read it — an
extension page's `performance` has nothing.

## The modules

Each ports its script's behavior as-is — the scripts are the spec; tuning comes later, on
evidence.

- **Discord** — today's extension, re-homed under modules/discord/, behavior unchanged.
- **Claude sessions** (claude.ai/code pages) — three commands:
  - *Export*: lists active + paused + archived sessions (statuses, cursor paging), fetches
    each session's events, flushes part files at ~150 MB always at a session boundary, then
    saves the done marker. Inputs: the incremental payload
    (`claude-sessions-split --incremental-js` generates it), a resume skip-list and a part
    start number. Filenames unchanged.
  - *Rename*: paste the generated rename list (today's `window.CLAUDE_RENAMES = [...]`
    line). First rename must be a real change — otherwise the read-back proves nothing —
    and every rename is read back.
  - *Delete*: title-prefix input; dry run always first, confirm by the count it printed
    and bound to that dry run (its prefix and exact session ids must still match), first
    delete verified gone by read-back before the rest.
- **Claude chat outputs** (claude.ai/chat pages) — paste the generated chat list
  (`window.CLAUDE_OUTPUT_CHATS` line); lists and downloads each chat's
  /mnt/user-data/outputs/ files, text inline, the rest base64, into one timestamped JSON.
- **Reddit** (post pages) — fetch `/comments/<id>.json?raw_json=1&limit=500`, save
  `reddit-<id>.json`. The save runs in the module's offscreen document, not the popup
  (owner call 11-04, after review rounds 1–2: a popup dies on focus loss, and a
  data:-URL download caps at Chrome's 2 MB URL limit — an offscreen page has neither
  problem, and blob URLs it makes live for the whole save). The popup hands the save to
  the worker and stays open to show the result; closing it mid-save costs only the
  result line, never the file. The button also saves `reddit-<id>.md`, rendered by
  md.js as a straight port of dev-docs `bin/reddit-export`'s converter, images remote,
  image-folder download CLI-only. Chrome floor 109 (the offscreen API's own floor, per its
  reference page). The open-document check is `runtime.getContexts()` from 116 and the
  worker's `clients.matchAll()` below it, as that page shows; not `hasDocument()`, which
  the page lists as Chrome 150+ (checked 2026-11-08, #48).
- **Etsy** — pages Etsy's own read-only message-list endpoint
  (`/api/v3/ajax/member/conversations/detail/<id>/message-list` with `offset` +
  `fetch_older=true`), dedupes on `conversation_message_id`, stops only after two
  consecutive pages bring nothing new (offset pages overlap), keeps the script's flat
  400 ms pause between pages, and downloads one `etsy-conversations-<date>-<time>Z.json`.
  Conversation ids come from a popup input, else the open `/messages/<id>` address.
  No redaction: the file holds the messages as Etsy returned them, and hiding a name is
  the reader's job (Lila 2026-11-09: it belongs on the consumer, not the producer; the
  redact hook landed with the Etsy module, 8d275bd, and was removed in 0.3.38).
  Script received from Jackalope 11-04 with its personal-data literals flagged out;
  changes to the Etsy logic go back to Jackalope as a diff, same as collector.js.
- **Replika** (any my.replika.com / my.replika.ai page) — one command, *Save everything*:
  the page reads the sign-in from the matched tab's localStorage (readReplikaAuth via
  chrome.scripting), pages the chat history backwards over Replika's `wss://ws.replika.com/v17`
  socket (cursor = the oldest timestamp in each batch, a stuck or empty-moving batch
  stops it), then the diary (the day list paged back by `until` date, then each day by
  its date, pictures included) and the memories (both endpoints), then signs and fetches
  each picture (chat and diary) and voice clip one at
  a time. Everything lands in one `replika-<date>-<time>.zip` (data.json + index.html +
  media/). Every output field is allowlisted; raw API objects are never written, and
  what the builders don't read is counted per kind under `unsaved_fields` so a live run
  can widen the allowlist. A 401/403 stops the remaining steps; whatever was read is
  still saved, and a re-run never overwrites an earlier zip (uniquify, second-resolution
  names). Auth token, user id, device id and signed URLs never reach output or logs.
  Written fresh against the endpoints from TASK-33's premise notes (owner ruling,
  TASK-33 Step 1: no add-on code copied); the live run re-checks each premise row.

## The popup

Click → popup queries the active tab → `registry.match(url)` renders one module card:
title, one-line blurb, its command buttons. No match → the list of supported sites. Long
flows open their page next to the active tab (background.js already does this for the
export tab). Today's click-to-inject on a Discord tab becomes click → popup → panel: one
extra click, one consistent entry point for every site. The manifest gains
`action.default_popup`; `chrome.action.onClicked` stops firing once a popup exists, so the
badge-flag helper moves behind the popup's launch path.

## The CLI contract

The headline: **the extension's saves keep the names and shapes the existing command-line
tools read, so those tools need no change.** Leket's own CLI (`bin/leket.js`) reads them too,
one converter at a time as TASK-32 moves the one-off scripts in.

| Saved file (same name, same ~/Downloads) | CLI that reads it |
|---|---|
| `claude-sessions-<run>-partNN.jsonl`, `-done.json` | bin/claude-sessions-weekly → claude-sessions-split |
| `discord-<name>-<channel id>.zip` (or `-partN.zip`; the messages are in part 1), or the `.json` inside it | `leket convert discord` (Markdown transcript; TASK-32.1) |
| `reddit-<post id>.json` | `leket reddit --from-json` (the same .md, plus the images saved to disk; TASK-32.2) |
| `reddit-<post id>.md` | opens directly |
| `claude-chat-outputs-<date>-<time>Z.json` | read directly (no tool wired yet; UTC to the second so same-day runs don't overwrite each other) |
| `etsy-conversations-<date>-<time>Z.json` | external archive tooling (UTC to the second since 0.20.32 so same-day saves don't overwrite each other; unredacted, so the reader's guard hides any name) |

`chrome.downloads.download` with `saveAs: false` lands in ~/Downloads under the given
filename — the same place the scripts' Blob-plus-click put it. (Chrome's own
ask-where-to-save setting still prompts when it is on — `saveAs: false` cannot suppress
the user's setting, runtime-confirmed 11-04; answering it once lets the save land.)
The paste payloads keep
their exact shapes so Deck's generators emit the same lines; the input boxes accept both
the bare JSON and the full `window.X = {...};` line and parse the payload out.

## Invariants (each gets a red-first test)

1. Part flush at session boundaries only; never join a whole export into one string
   (V8 caps strings near 0.5–1 GB; the first full export was 1.5 GB+).
2. A session's lines join a part only after all of its pages arrived.
3. The done marker is written last — a pause mid-export never splits half a run.
4. Rename: the first rename must change a title; every rename is read back; a failed
   first rename stops the list.
5. Delete: dry run by default; the confirm must match the dry run — the count it
   printed, its prefix, and its exact session ids; the first delete is verified gone
   before the rest run.
6. Pacing (`rest.js`) defaults to off for the ported modules, matching the scripts'
   behavior today; the Discord module keeps its proven #16–18 defaults, and Etsy keeps
   its flat 400 ms pause. Moving any of them onto `rest.js` waits for evidence.
7. Etsy: the stop condition is two consecutive pages adding nothing — one empty-ish page
   is normal overlap, not the end.

## Open

- **The rename** (Lila 11-04, ruled): nothing breaks — Charles never installed 0.2.4
  (it was never sent) and he now holds for Leket. Split: everything inside the repo
  (manifest name, extension strings, docs) renames as part of the module work; Deck
  renames the GitHub repo, the ~/Projects folder, the role file and the session at a
  clean break this session signals ("ready for rename"). The built 0.2.4 zip is moot.
  **Done:** Deck's half landed first (the repo is lbds137/leket, the folder ~/Projects/leket);
  the in-repo half shipped in 0.3.17 (names, message types, panel id, docs).
- **Etsy script text** — received from Jackalope 11-04 (its repo is personal-data; never
  read from this session). Its deadname guard stays out of Leket entirely since 0.3.38:
  the reader redacts (see the module paragraph).
- **Out of scope by spec**: youtube-extractor-guide.md stays a guide, not a module — noted
  here so it isn't lost; promoting it is Lila's call. **Superseded 11-26:** the YouTube
  module and `leket youtube` now save what the guide walked through, so the guide retires
  (TASK-32, docs/tools-inventory.md row J, Lila's ruling).
- **Release note at the rename (PR7)**: this fold-in adds `www`/`old.reddit.com` host
  permissions and the `offscreen` permission — on update, Chrome disables the extension
  for installed users until they re-approve. Say so in the notes so the disable doesn't
  read as breakage.
