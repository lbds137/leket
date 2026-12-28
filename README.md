# Leket

Leket is a Chrome extension that saves your conversations, posts and libraries from sites you use, as files on your computer.

| Site | What it saves |
|---|---|
| [Discord](docs/discord.md) | a DM, server channel or thread, with its attachments, as a zip holding an offline page and JSON |
| [Messenger](docs/messenger.md) | a one-to-one conversation, with photos and videos, as a zip holding Markdown and JSON |
| [Reddit](docs/reddit.md) | a post with its comments and images, as Markdown and JSON |
| [YouTube](docs/youtube.md) | a video's transcript and comments, as Markdown and JSON |
| [Replika](docs/replika.md) | chats, diary and memories, with pictures and voice clips, as a zip you can open offline |
| [Etsy](docs/etsy.md) | your conversations with shops or buyers, as JSON (images as links) |
| [Google Play Books](docs/play-books.md) | your library through Play Books' own Export: an EPUB, PDF or `.acsm` download per book |
| [Claude sessions](docs/claude-ai.md#sessions) | your claude.ai/code sessions, as JSON Lines files |
| [Claude chat](docs/claude-ai.md#chat-outputs) | the files Claude made in your claude.ai chats, as one JSON |

An `.acsm` file is not the book itself: it's a short-lived ticket that an e-book app with Adobe DRM support exchanges for the book.

On claude.ai/code Leket can also rename, archive and delete sessions in bulk. **It can't undo an archive or a delete.**

There is also a [command-line tool](docs/command-line.md) that turns exports from ChatGPT, Gemini, WhatsApp, Signal, SMS, Google Voice and others into Markdown.

## What you need

- Chrome 109 or newer, on a computer.
- Access to what you want to save in that Chrome, signed in to the site where it asks. Leket saves only what your account can see.

Leket isn't in the Chrome Web Store. You load it from a folder, as below.

## Install (once)

1. Open [the latest release](https://github.com/lbds137/leket/releases/latest) and download the `leket-` zip listed under **Assets** (named for its version, like `leket-1.2.3.zip`).
2. Unzip it somewhere it can stay (Chrome loads the extension from it each time it starts, so don't delete it). It unzips to a `leket` folder.
3. In Chrome, open `chrome://extensions` and switch on **Developer mode** (top right).
4. Click **Load unpacked** and pick the `leket` folder.

To update or move it, see [Install and update](docs/install-and-update.md). The command-line tool is not in that zip.

## Your first save

1. Open a conversation, post or video on one of the sites above.
2. Click the **Leket** button in the toolbar. It may be behind the puzzle-piece icon.
3. Click what it offers, and follow the panel or page it opens. On a page Leket has nothing for, the button lists the sites it knows.

Long conversations take a while, because Leket goes at a reader's pace. The page for each site says what to expect.

## Good to know

- Saved files go to your Downloads folder. Leket does not encrypt them.
- A saved conversation holds other people's names, messages and pictures as well as yours, so keep and share it with them in mind.
- Leket acts as your signed-in browser: on some sites it reads the page, on others it asks the site directly. It doesn't ask for your password or use a bot. A site can change and break a save.
- **What goes over the network.** The extension has no server of its own and no analytics, and it doesn't upload your saves. It talks to the site you're saving from and that site's file hosts, with two exceptions: a Reddit post whose picture is hosted elsewhere makes Leket fetch it from that host (without cookies), and a Replika voice clip is fetched from whatever web address Replika gives for it.
- **Which sites it can reach.** Chrome gives Leket access to all its sites when you load it. [Each one, and why](docs/install-and-update.md#which-sites-leket-can-reach).
- **What Leket stores.** In Chrome's extension storage: the history of your Play Books exports (book IDs, titles, authors and results) and where you moved its panels. Removing Leket from Chrome erases both, so the next Play Books export starts over. Your saved files stay. Loading it from a different folder makes a second extension without them. See [Install and update](docs/install-and-update.md#what-leket-stores).

## AI-assisted development

Development is AI-assisted, using several AI models from multiple providers, openly labeled as such. Every change lands by pull request after an independent AI review, the full automated test suite and CI; the maintainer decides product and design questions.

## License

MIT
