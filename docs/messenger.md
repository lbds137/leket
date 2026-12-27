# Save a Messenger conversation

Leket reads what the open conversation shows as it scrolls. It doesn't log in as you or use a bot, so it saves only what your account can see.

1. Open the conversation on [messenger.com](https://www.messenger.com) or [facebook.com/messages](https://www.facebook.com/messages) in Chrome. One-to-one conversations only for now: a group can be saved, but the panel, the save's tab and the Markdown file all warn that groups haven't been checked yet.
2. Click the **Leket** button in the toolbar, then **Save this conversation**. A small panel appears at the top right of the page. Drag it by its title, or click **Move**, to put it in another corner.
3. Click **Start**. It jumps to the newest message, scrolls up to the start of the conversation, then back down, reading messages, photos and videos as they appear. Leave the tab visible while it runs (switching to another tab pauses the sweep and says so on the panel, and switching back continues; a separate, uncovered window also keeps it running). **Stop** ends it early; what was read so far is kept.
4. When the panel says **Done**, click **Save**. A new tab opens and saves the zip to your Downloads folder. Keep that tab open until it says it's done.

**A save that isn't the whole conversation says so.** If the sweep stalled, was stopped (by **Stop**, by **Save** pressed while it ran, or by the tab moving to another conversation) or ended in an error before it reached the start of the conversation, the panel, the last line of the save's tab and the first lines of the Markdown file all say that the start was not reached and older messages may be missing. The JSON records it too: `reached_start` (true once a sweep saw the start) and `sweep_ended` (how the last sweep ended: `done`, `stalled`, `stopped`, `error` or `no-messages`). A save made before Leket recorded this has neither, and is described as one that can't tell.

The photos are the ones the conversation shows. Whether those are always full size, or sometimes a smaller copy of a large photo, hasn't been checked yet.

When something goes wrong:

- **"No messages are showing"**: Messenger may be asking for your PIN to restore your chats. Enter it there (Leket never touches it), then click **Start** again.
- **"STALLED, not at the start"**: Messenger stopped loading older messages. Scroll up a little by hand, then click **Start** again. **Save** keeps what was read so far, and the saved files say that older messages may be missing.
- **"Saved less than 10 seconds ago"**: wait a moment and click **Save** again.
- **"The extension didn't answer"**: the extension was updated or reloaded after you clicked its button. The messages were saved as a JSON file in Downloads, without the photos and videos. For those, reload the Messenger tab, click the button again and start again.
- **Photos or videos marked "not captured"**: the Markdown file says where each one was, and the JSON says why (one that never finished loading, or a video Messenger streams in a way that can't be read back).

What's in the zip:

| File | What it is |
|---|---|
| `messenger-<name>-<thread>.md` | The conversation, readable as plain text or in any Markdown viewer, with the photos inline |
| `messenger-<name>-<thread>.json` | Everything that was collected: each message's text, sender, time, replies, and its photos and videos |
| `messenger-media/` | The photos and videos, named `<date>_<message id>_<n>` |
