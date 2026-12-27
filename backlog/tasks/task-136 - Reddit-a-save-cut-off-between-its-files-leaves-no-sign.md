---
id: TASK-136
title: 'Reddit: a save cut off between its files leaves no sign'
status: To Do
assignee: []
created_date: '2026-12-27T19:27:52Z'
updated_date: '2026-12-27T19:28:13Z'
field_updated_at:
  content: '2026-12-27T19:28:13.835Z'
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
- [ ] #1 A test where the second download never settles leaves a visible not-finished marker
- [ ] #2 A save interrupted between its files can be told from a finished one in the Downloads folder
- [ ] #3 The worker's lifetime during a long save is checked in a browser
<!-- AC:END -->
