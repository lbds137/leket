# Save Replika

1. Sign in to [my.replika.com](https://my.replika.com) in Chrome and let the chat load, then open any page there.
2. Click the **Leket** button in the toolbar, then **Save everything**. Leket's Replika page opens in a new tab.
3. Click **Save everything** there and keep the tab open. It reads the chat history over Replika's chat socket (paging backwards until the conversation's start), then the diary and the memories, then fetches each picture and voice clip one at a time with a short pause between files, and saves `replika-<date>-<time>.zip` to your Downloads folder. Each save gets its own file — saving again never replaces an earlier one.
4. Unzip the file and open `index.html`.

The zip holds the whole chat with both sides labelled by name, the diary entries and the memories (yours and the companion's), with pictures and voice clips inline. Where Replika changed a message after it was written, the text it had first is shown under it; the companion's emotion on a message and a diary entry's reaction show as small labels. A picture or voice clip that couldn't be fetched is listed in its message's place with the reason; so is one over 50 MB, which is skipped so a single huge file can't run the save out of memory. Anything Replika stopped halfway is said in words at the top of its section — what was read is saved either way. If Leket signed out (Replika answered 401/403), sign in at my.replika.com again and rerun: the new save lands beside the old one. Each kind of message field Leket didn't read is counted in the zip's `data.json` under `unsaved_fields`, so a future version can read more.

If Chrome turns Leket off after an update, see [old versions](install-and-update.md#updating-from-old-versions).
