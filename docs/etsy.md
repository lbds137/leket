# Save Etsy conversations

1. Sign in to [etsy.com](https://www.etsy.com) in Chrome and open the conversation you want (its address looks like `etsy.com/messages/<id>`).
2. Click the **Leket** button in the toolbar, then **Save conversations**. Leket's Etsy page opens in a new tab, already set up for that conversation.
3. Click **Save conversations** and keep the tab open. It pages through the conversation with a short pause between pages, then saves `etsy-conversations-<date>-<time>Z.json` to your Downloads folder (UTC, to the second, so saves on the same day land beside each other; only a same-second rerun replaces the file).

To save more than one conversation at once (or if you opened Leket from another Etsy page instead of a conversation), expand **More options** on Leket's Etsy page and either click **List conversations from your inbox** — it pages your signed-in inbox and shows a checklist; ticking conversations adds their numbers to the box — or paste their `etsy.com/messages/<id>` links or conversation numbers, separated by commas or spaces (Etsy notification emails carry those links). Leaving the box blank falls back to the conversation you opened Leket on.

The JSON holds each conversation's messages as Etsy's own messages page receives them: both sides, the text, the time, who sent it, and links to any images (the images themselves aren't downloaded). A conversation that failed, came back empty (usually a mistyped id), or stopped at the 400-page cap is listed under the button. In the file, a failure carries an `error`, a capped one `truncated: true` and an empty one `empty: true`.

The file holds the messages exactly as Etsy sent them; Leket hides nothing in them. If a name needs hiding, whoever reads the file does that.
