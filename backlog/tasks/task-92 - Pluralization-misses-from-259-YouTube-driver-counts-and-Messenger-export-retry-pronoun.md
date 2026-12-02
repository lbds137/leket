---
id: TASK-92
title: >-
  Pluralization misses from #259: YouTube driver counts and Messenger export
  retry pronoun
status: Done
assignee: []
created_date: '2026-12-02T02:41:00Z'
updated_date: '2026-12-02T15:49:00Z'
labels: []
dependencies: []
priority: low
ordinal: 107000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
From Gemini cross-family review of PR #259 (user-visible wording), verified on efee353. (1) src/modules/youtube/driver.js:212,263,402-403 still hardcode plural nouns ('Transcript: 1 lines.', 'after 1 threads.', 'Done: 1 comments, 1 replies, 1 transcript lines.'), contradicting src/modules/youtube/page.js:147. (2) src/modules/messenger/export.js:210 outputs '1 part didn't finish — click them above to try again.' instead of 'click it above' (compare src/lib/summary.js:59,78).
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Add an inline plural helper in driveYouTube and apply it at lines 212, 263, 366-368, and 402-403, with a singular-counts assertion in test/youtube-driver.test.js.
- [x] #2 Use 'it' vs 'them' in src/modules/messenger/export.js:210 based on badParts.length, covered by a test.
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Shipped in v0.20.37: added inline plural helper in driveYouTube (lines 212, 263, 366-368, 402-403) and exportStatus in src/modules/messenger/media.js for 'it'/'them' retry pronoun in src/modules/messenger/export.js; covered by test/youtube-driver.test.js and test/messenger-media.test.js.
<!-- SECTION:NOTES:END -->
