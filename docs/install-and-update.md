# Install and update

First install: follow [Install (once)](../README.md#install-once) in the README. Chrome may show a banner about developer-mode extensions when it starts. That's expected for an extension installed this way.

To have the toolbar button always visible, click the puzzle-piece icon in Chrome's toolbar and pin **Leket**.

## Update

Download the newest release's zip, unzip it, put the new `leket` folder's contents in place of the old one's (keep the old folder where it is, so Chrome still finds it), and click the reload arrow on Leket's card in `chrome://extensions`.

## Unreleased changes

For changes newer than the latest release, [the zip of the main branch](https://github.com/lbds137/leket/archive/refs/heads/main.zip) installs the same way. It unzips to a `leket-main` folder and also holds the tests and tools. When loading it, pick the folder that holds `manifest.json`.

## Move to another folder

Chrome tells unpacked extensions apart by their folder, so a Leket loaded from a different folder is a second extension beside the first, with none of what the first one stored. To move an install from `leket-main` (or any other folder) to a release, empty the folder Chrome already loads and put the release's `leket` folder's contents in place of what was there, as for an update, then reload.

The other way also works, but loses what Leket stored: remove the old card in `chrome://extensions` first, then load the new folder. The toolbar pin and any options set on the old card, such as site access or incognito, need to be set again.

## What Leket stores

Leket keeps two things in Chrome's extension storage:

- **The Google Play Books history**: each book's ID, title, author, kind and format, and whether it saved. A later run uses it to skip books already saved.
- **Panel positions**: which corner you moved a site's panel to.

Removing Leket from Chrome erases both. Your saved files stay where they are, but without the history the next Play Books export starts over.

## Which sites Leket can reach

When you load Leket, Chrome gives it access to the sites below, all at once. Chrome grants a whole site at a time: it ignores the path in a permission, so Leket can't ask for only the Messenger part of Facebook. What Leket does there is narrower than what Chrome allows, and it starts nothing on a site until you click its button.

- `discord.com`: reads the conversation in the open tab.
- `cdn.discordapp.com`: downloads attachments, custom emoji and profile pictures for a Discord save.
- `media.discordapp.net`: downloads attachments and sticker pictures for a Discord save.
- `www.messenger.com`: reads the conversation in the open tab, with its photos and videos.
- `www.facebook.com`: the same, for conversations at `facebook.com/messages`. Chrome grants all of Facebook; Leket's button works only on a conversation there.
- `www.reddit.com`: loads the post you save and its comments.
- `old.reddit.com`: the same, when the post is open on old Reddit.
- `i.redd.it`: downloads a post's images.
- `preview.redd.it`: downloads a post's images.
- `external-preview.redd.it`: downloads a post's images.
- `claude.ai`: lists and saves your sessions and chat files, and renames, archives or deletes the sessions you pick.
- `www.etsy.com`: reads your conversations and the list of them in your inbox.
- `www.youtube.com`: opens the transcript and loads the comments in the video's tab.
- `play.google.com`: goes through your library at `play.google.com/books` and presses Export. Chrome grants all of Google Play; Leket works only on the Books pages.
- `books.google.com`: downloads the files of books you bought, mostly `.acsm` tickets.
- `my.replika.com`: reads your sign-in from the open tab, then your diary and memories.
- `my.replika.ai`: asks for older memories and for the addresses of pictures. If your open Replika tab is on this address, your sign-in is read from there.
- `s3-us-west-1.amazonaws.com`: downloads Replika's pictures. This is a shared Amazon file host, so Chrome's grant covers other companies' public files there too; Leket checks each address and downloads only from Replika's own folder (`replika-content-images`).
- `luka-user-media.s3.us-west-1.amazonaws.com`: downloads Replika's pictures from its second file host.

Your Replika chats come over a live connection to `ws.replika.com`, which needs no permission in Chrome.

To take a site away from Leket, open `chrome://extensions`, click **Details** on Leket's card and change **Site access**. A save on that site then stops working.

## Updating from old versions

**Updating from before 0.6.0:** 0.6.0 added permission to fetch Replika's diary pictures from their Amazon S3 file hosts (`s3-us-west-1.amazonaws.com` and `luka-user-media.s3.us-west-1.amazonaws.com`). If Chrome turns Leket off after the update or asks about the new permission, accept it, or open `chrome://extensions` and switch Leket back on.

**Updating from before 0.21.2:** 0.21.0 added permission to run on `play.google.com`, and 0.21.2 added `books.google.com` so Leket can check whether a purchase has an `.acsm` before downloading. If Chrome turns Leket off after the update or asks about the new permission, accept it, or open `chrome://extensions` and switch Leket back on.
