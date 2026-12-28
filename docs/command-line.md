# The command line

`bin/leket.js` runs saves from a shell, with no browser, and turns other services' exports into Markdown.

The release zip holds only the extension, so you need a copy of the repository:

```
git clone https://github.com/lbds137/leket.git
cd leket
node bin/leket.js --help
```

It needs Node 22.2 or newer. `npm link` (or a symlink to `bin/leket.js`) puts it on your PATH as `leket`.

The converters work on files already on your computer. The `youtube` and `reddit` commands go online.

## Discord saves to Markdown

```
node bin/leket.js convert discord <save>... [--out DIR] [--by none|year|month] [--tz ZONE] [--name USERNAME=LABEL]...
```

A save is Leket's Discord zip (for a save in parts, part 1, which holds the messages) or the `.json` inside it; several saves of the same conversation are merged by message id. It writes one Markdown transcript, or one per year or month (`--by`; a server channel defaults to month), with each day under its own heading and each message's replies, forwards, attachments, reactions, stickers and polls shown in words. Where an older save lacks a message's reactions, who reacted, stickers or poll and another save given has them, they are filled in from it. A sticker is given by name; its picture stays in the zip. A server channel also gets a participants table (nicknames, roles, first and last message) and an index of its files. Times are shown in `--tz` (default: this computer's zone). `--name` shows an account under a label of your choosing, `--embeds` adds link previews' titles, and `--voice` adds machine transcripts of voice messages; `node bin/leket.js convert --help` lists every option.

## ChatGPT export to Markdown

```
node bin/leket.js convert chatgpt <export>... [--out DIR] [--user LABEL] [--assistant LABEL] [--tz ZONE] [--folders FILE] [--unlisted FOLDER]
```

An export is the zip ChatGPT's "Export data" emails you a link to (or the folder it unzips to), or the `conversations.json` in it. It writes one `YYYY-MM-DD Title.md` per conversation, following the branch you last had on screen (an edited prompt's older answers stay out), with each message under a `### User · time` heading and attached pictures named as `[image: name]`. System, tool and hidden messages are left out, and so are messages with no text (code the assistant ran, its reasoning): the summary line counts those. With several exports, a later one's copy of a conversation wins. `--user` and `--assistant` set the headings, `--tz` the zone (default UTC), and `--folders` (a tab-separated file with `id` and `folder` columns) sorts conversations into subfolders (`--unlisted` names the folder for the rest); `node bin/leket.js convert --help` lists every option.

## Gemini activity (Google Takeout) to Markdown

```
node bin/leket.js convert gemini <takeout>... [--out DIR] [--user LABEL] [--assistant LABEL] [--tz ZONE] [--folders FILE] [--unlisted FOLDER] [--titles FILE] [--other FOLDER] [--site DIR] [--full-exports FILE] [--files FILE]
```

A Takeout is the zip Google Takeout makes of "My Activity" with Gemini Apps chosen, in JSON (or the folder it unzips to), or the activity JSON file in it, whatever its language names it. Takeout keeps one row per prompt, with Gemini's replies as HTML and a link to the chat each belongs to. This rebuilds one `YYYY-MM-DD First words of the first prompt.md` per chat, with each prompt and reply under a `### User · time` heading, the replies turned into Markdown (no pandoc needed), drafts numbered, and the files and Gem each prompt used listed. A reply Takeout removed text from is marked. Rows that belong to no chat (Canvas documents, feedback, phone Assistant actions) go to `other-activity.md`, and each Canvas document's text to `canvases/`, both under `--other` (default: the output folder). Several Takeouts are merged, oldest first: the first one that has a row keeps its copy, so a newer Takeout made after chats were deleted loses nothing. `--titles` (a tab-separated file with `id` and `title` columns) gives chats the titles Takeout doesn't keep; `--folders` and `--unlisted` work as for ChatGPT; `--assistant` defaults to `Gemini`.

Takeout leaves some turns out (a prompt with no text, a repeated prompt, now and then a whole chat). `--site DIR` takes a folder of `<chat id>.txt` files, each one chat as gemini.google.com returns it (the text of its `hNvQHb` batchexecute call): turns there that no Takeout prompt of that chat lies within 5 seconds of are added, marked as read from the site, and a chat Takeout has none of gets its own file. A chat with a Takeout prompt keeps the name that prompt gives it, so adding site copies later doesn't rename it; chats named from the site come after those and are ordered among themselves by the time in their file name (their first Takeout row's, else their first site turn's), so a later run that adds an earlier one of the same name can move the plain name to it. A linked conversation Takeout has no prompt of (phone Assistant actions) moves from `other-activity.md` to a chat file once a site copy gives it a prompt. A site copy whose turns name another chat than its file name, or one too large to read as one text, is an error. `--full-exports FILE` (tab-separated, `id` and `file` columns, each file relative to FILE's folder) links each listed chat's AI Chat Exporter export from a `Full export:` header line; a listed file that isn't a readable file, or one on a different Windows drive from the output folder (no link could reach it), is an error. `--files FILE` (tab-separated, a `name` column) gives the attachments' real names, shown beside the names Takeout stored them under.

## Character-chat exports to Markdown

```
node bin/leket.js convert character-chat <export.json>... [--out DIR] [--user LABEL] [--site NAME] [--tz ZONE]
```

An export is one JSON file holding the `conversations` (each with its `messages`, `meta` and `character_id`) and the `characters`' cards that a character-chat site's console export gives. It writes one `.md` per conversation, named after its label (or `Character YYYY-MM-DD`), with each message under a `## Speaker · YYYY-MM-DD HH:MM` heading and a line saying how many messages were saved of the number the site counts. It also writes `INDEX.md` (every conversation, oldest first) and `CARDS.md` (each character's card as the site served it). Conversations with no messages are left out, and the summary counts them. With several exports, the copy of a conversation with the most messages wins. `--user` names your side when the conversation has no persona name, `--site` names the site in the headings (default `Character chat`), and `--tz` sets the zone (default UTC). Files from an earlier run that this one doesn't write are not deleted.

## Claude Code transcripts to Markdown

```
node bin/leket.js convert claude-code <transcript>... [--out DIR] [--user LABEL] [--assistant LABEL] [--tz ZONE] [--json] [--segments FILE] [--redact FILE] [--index-header]
```

A transcript is one of Claude Code's session files (`~/.claude/projects/<folder>/<session id>.jsonl`), or a folder of them (subfolders, where subagents' transcripts live, are not read). It writes one `.md` per session, named `YYYY-MM-DD Title` (the session's name in Claude Code, else the start of its first prompt), holding what you typed and what you were shown: your prompts (system reminders taken out), your answers to its questions, and the text of each reply. Tool calls, their output, compaction summaries, and text written before a tool call are left out. Sessions with no prompt typed by a person, such as scheduled or headless runs, are left out and counted in the summary. `--json` writes each session's turns (time, role, text) instead, for a script of your own to pick from. `--segments FILE` (tab-separated: `file`, `title`, `session`, `from`, `to`) writes only the listed time stretches, merging rows with the same `file` into one chat. `--redact FILE` (tab-separated: `sha256` of each NFC-normalized, lowercased name or space-joined pair, and `words` 1 or 2; in the text a pair's words may also be separated by one hyphen (ASCII, U+2010 or U+2011) or one underscore, and `_` is not part of a word, so a listed single name also matches inside underscore-joined runs) replaces listed names with `[old name]` in titles, text, transcript paths, and filename-derived session ids (when a transcript has no `sessionId`); `--segments` still matches the original session ids and keeps its `file` paths as given. `--index-header` writes the `Source` / `Created` / `Updated` / `Messages` header an index builder reads, keeping the transcripts' UTC times.

## SMS backups to Markdown

```
node bin/leket.js convert sms <backup.xml> [--out DIR] [--me LABEL] [--name NUMBER=LABEL]... [--tz ZONE] [--number NUMBER [--title TEXT] [--base NAME]] [--groups] [--media DIR]
```

A backup is the `sms-*.xml` file the Android app SMS Backup & Restore writes. It writes one `sms-Name.md` per conversation, SMS and MMS together, in the same day-by-day shape as `convert discord`. Drafts and failed sends are marked "(not sent)", and each MMS picture, recording or video is named as `[attachment: filename]`. A person's name comes from `--name`, else the backup's contact name, else the number's last 4 digits; `--me` names you (default Me). Group texts are left out and counted unless you give `--groups`. `--number` writes only the conversation with that number (with `--groups`, the group texts that include it go into it, marked), and `--media DIR` saves the attachments themselves with a list of their sizes and md5 sums. The file is read a piece at a time, holding one message whole at a time, so attachments never all sit in memory at once.

## Signal to Markdown

```
node bin/leket.js convert signal <export.txt>... [--out DIR] [--name NAME=LABEL]... [--tz ZONE] [--title TEXT] [--base NAME]
```

An export is a conversation that [signalbackup-tools](https://github.com/bepaald/signalbackup-tools) wrote as text (`--exporttxt`, one `Name (_idN).txt` per conversation), or a folder of them. It writes one `signal-Name.md` per conversation in the same day-by-day shape. Files show as `[sent file …]` (the export holds only their names), reactions stay in parentheses after their message, and Signal's own events (calls, safety number changes) appear from "Signal". A person shows by the first word of their name unless `--name` gives a label. The export's times have no zone, so they are shown as written; `--tz` only names the zone in the transcript.

## WhatsApp to Markdown

```
node bin/leket.js convert whatsapp <chat.txt>... [--out DIR] [--name NAME=LABEL]... [--tz ZONE] [--title TEXT] [--base NAME]
```

An export is the `.txt` file WhatsApp's Export chat writes (alone, or inside its "With media" zip), or a folder of them. For now only the day-first header `d.m.yyyy, H:MM - ` is read (some phone languages write it). It writes one `whatsapp-Name.md` per chat in the same day-by-day shape. Attached files appear under the names the export gave them, and WhatsApp's own notices (encryption, members joining, a subject changed) appear as `[WhatsApp, time: notice]`. A sender shows by their name as written (a phone number for a contact not saved) unless `--name` gives a label; the senders found are listed when it finishes. Times are shown as written; `--tz` only names the zone.

## AIM logs to Markdown

```
node bin/leket.js convert aim <logs>... [--out DIR] [--me LABEL] [--name SCREENNAME=LABEL]... [--tz ZONE] [--title TEXT] [--base NAME]
```

A log is an AIM chat session saved as HTML (a page headed "Chatlog between A and B on …"), or a folder of them. All the logs given make one transcript, `aim-ScreenName.md`, in the same day-by-day shape: give the logs of one person, under one screen name or several. A message keeps its line breaks, bold and links; an away message's reply is marked `(auto-response)`. The logs' owner shows as `--me` when given; a screen name shows as its `--name` label, matched ignoring case and spaces as AIM did, else as written. A message carries only its clock time: its date is the session's, moved on past midnight. Times are shown as written; `--tz` only names the zone.

## Google Voice to Markdown

```
node bin/leket.js convert google-voice <calls>... [--out DIR] [--me LABEL] [--owner NAME]... [--name NAME=LABEL]... [--contact NAME] [--tz ZONE] [--title TEXT] [--base NAME]
```

The input is the `Voice/Calls` folder of a Google Voice Takeout (one `.html` per stretch of texts, per call and per voicemail), or single files from it. It writes one `google-voice-Name.md` per contact, with texts, calls and voicemails together, in the same day-by-day shape as `convert discord`. `--me` labels your side (default Me), `--owner` names a sender to treat as you (default "Me" and its Hebrew form "אני"), `--contact` converts one conversation (`--title` and `--base` work only with it), and `--tz` sets the zone (default UTC). `node bin/leket.js convert --help` lists every option.

## Google Chat to Markdown

**Only exports made with a Hebrew language setting are read.** A Google Chat export in any other language fails.

```
node bin/leket.js convert google-chat <chat>... [--out DIR] [--me LABEL] [--owner NAME]... [--name NAME=LABEL]... [--tz ZONE] [--title TEXT]
```

The input is a conversation folder from Google Takeout (`Google Chat/Groups/<conversation>/`, holding `messages.json`), the whole `Groups` folder, or a `.json` file. It writes one `google-chat-Folder.md` per conversation. Senders are shown as written; `--owner` names the sender who is you, shown as `--me` (default Me), and `--name` relabels others. `--tz` sets the zone (default UTC).

## Reddit posts

```
node bin/leket.js reddit --from-json reddit-<post id>.json [--out DIR] [--file PATH]
node bin/leket.js reddit <post-url> [--out DIR] [--file PATH]
```

It writes `reddit-<post id>.md`, the same Markdown the extension's Save writes, and saves an image post's picture or every gallery image into `reddit-<post id>-images/` beside it, under the same guards as the extension (https only, no redirects, no local or private-network address, no SVG). The CLI also checks where a host's name resolves: a name whose DNS answer is a local or private-network address is refused before any connection is made, which the extension can't do. An image that can't be saved stays linked where it's hosted, and the exit code is 3 instead of 0. A re-save replaces an earlier save's picture of the same number, even under another extension; one it can't fetch again is left in the folder (it may be the only copy), and stderr names it. One save fetches up to 100 images, 1 GB in all, and reads at most 64 MB of the post's JSON. `--file PATH` names the `.md` itself; `--file -` prints it and fetches no images. Reddit usually refuses a fetch from a script that isn't logged in (HTTP 403), so the usual path is to save the post with the extension and give its `reddit-<post id>.json` to `--from-json`. A post address (or a share link, which is resolved by its redirect) works when reddit allows it.

## YouTube videos

```
node bin/leket.js youtube https://youtu.be/<id> [--out DIR] [--lang CODE] [--max-comments N]
```

It writes `<title>-<video id>-<UTC date and time>-transcript-comments.json` (the `youtube-extract/v1` schema) and a `.md` beside it, and keeps an earlier save of the same video: the later one can be the poorer (comments deleted since, a run that stopped partway). In them are the captions (a manual track in `--lang` if there is one, a regional one such as `en-US` next, else YouTube's automatic ones; default `en`) and every comment with its replies, sorted by likes. It needs a recent [yt-dlp](https://github.com/yt-dlp/yt-dlp), one that knows `--js-runtimes` (Leket says so when yours is older): set `LEKET_YTDLP` to its path, or have `yt-dlp` on your PATH, or have [uv](https://docs.astral.sh/uv/) installed, and Leket runs it with `uvx`. Captions and comments are fetched separately, so if YouTube refuses the captions (it rate-limits them per network), the comments are still saved and the exit code is 3 instead of 0; 3 also means yt-dlp stopped partway or only the `.json` could be written, and the notes say which. Exit 1 means nothing was saved. It takes one video's address (`watch?v=`, `youtu.be/`, `/shorts/`, `/live/`); a channel or playlist address is refused, since yt-dlp would walk every video in it.
