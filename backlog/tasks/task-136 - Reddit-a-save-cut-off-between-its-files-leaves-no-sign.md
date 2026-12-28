---
id: TASK-136
title: 'Reddit: a save cut off between its files leaves no sign'
status: Done
assignee: []
created_date: '2026-12-27T19:27:52Z'
updated_date: '2026-12-28T04:57:02Z'
labels:
  - reddit
  - data
  - bug
dependencies: []
references:
  - src/background.js
priority: low
type: bug
ordinal: 151000
field_updated_at:
  content: '2026-12-27T19:28:13.835Z'
workflow_history:
  - at: '2026-12-27T19:27:52Z'
    status: To Do
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
From a read-only review (finding F10); nothing was changed. Inferred from reading, not reproduced in a browser.

The Reddit save is sequenced in the service worker: it waits for the offscreen document, then downloads the .json, the images and the .md one after another. A large post (many "more" branches, images of up to 50 MB each) can take minutes. If the popup is closed and Chrome stops the worker between the .json and the .md, nothing reports it, and the Downloads folder holds a save that looks finished and is not.

Two shapes for a fix: move the download sequencing into the offscreen document, which lives as long as it needs; or write the .md first and name in it the parts that are still to come.

Not verified: how long the worker lives during the downloads, on Chrome 109 (the oldest the manifest allows) and later.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 A test where the second download never settles leaves a visible not-finished marker
- [x] #2 A save interrupted between its files can be told from a finished one in the Downloads folder
- [x] #3 The worker's lifetime during a long save is checked in a browser
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Fixed in 0.26.8 with the second shape: the .md is saved first, headed by a note that the save is not finished, and written again without the note as the last step. Whatever cuts the save short, the .md in Downloads says so. The other shape (sequencing in the offscreen document) cannot work alone: chrome.downloads is not available there.

A draft, .json or final .md that Chrome refuses, does not complete or gives no word on (15 minutes) now ends the save with an error that says the .md still carries the note.

Tests: a unit test where the second download never settles; a browser smoke scenario that stops the worker while the save waits for an image, finds the note on disk, saves again and finds it gone (it fails when the note is left out).

Worker lifetime, in Chromium 160 with a local stand-in for reddit, the popup closed and no debugger on the worker: eight images of 50 s each finished whole after 400 s, so waiting for the offscreen document kept the worker alive past five minutes. After one image that ran into the 60 s limit, the save finished and the worker stopped 30 s later. So the cut-off was not seen to happen on its own; the smoke forces it.

Not tested: Chrome 109, the oldest the manifest allows. The note does not depend on how long the worker lives, so it should hold there; that is reasoning, not a run. With "ask where to save each file" on, Chrome asks for the .md twice (docs/reddit.md says so).
<!-- SECTION:NOTES:END -->
