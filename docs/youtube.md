# Save a YouTube video's transcript and comments

## From the extension

1. Open the video on [www.youtube.com](https://www.youtube.com) in Chrome, on its normal watch page (`youtube.com/watch?v=…`).
2. Click the **Leket** button in the toolbar, then **Save transcript and comments**. Leket's YouTube page opens in a tab behind the video.
3. Keep both tabs open and the video in front. The save starts on its own: it opens the transcript panel, then scrolls to load every comment and its replies. A panel in the corner of the video page says how far along it is.

`<title>-<video id>-<date>-<time>Z.md` and a `.json` of the same name land in your Downloads folder. The date and time are when the save was made (UTC), so saving the same video again adds a new pair and keeps the earlier one: comments deleted since then stay in the earlier files. A video with no transcript is saved without one, and the file says so. A save stops loading comments after 15 minutes, and says how far it got. When comments or the transcript may be missing, the last line on Leket's page is shown as a warning and says what happened; a complete save ends on a line with a check mark. **Save again** on Leket's page runs it once more.

## From the command line

`leket youtube` saves the same kind of files using [yt-dlp](https://github.com/yt-dlp/yt-dlp), with no browser. See [YouTube videos](command-line.md#youtube-videos).
