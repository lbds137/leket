---
id: TASK-135
title: 'Host permissions: several install-time grants are wider than their use'
status: To Do
assignee: []
created_date: '2026-12-27T19:27:35Z'
labels:
  - owner-decision
  - security
  - privacy
dependencies: []
references:
  - manifest.json
priority: medium
type: task
ordinal: 150000
workflow_history:
  - at: '2026-12-27T19:27:35Z'
    status: To Do
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
From a read-only review (finding F4); nothing was changed. All 21 host permissions in manifest.json are granted at install, and some cover more than the code uses. Chrome ignores the path of a host permission, so a grant is for the whole host.

- `https://www.facebook.com/*`: used only for the /messages/ pages (the Messenger module), but the grant is all of Facebook.
- `https://s3-us-west-1.amazonaws.com/replika-content-images/*`: the path is ignored, so the grant is the whole shared regional S3 host. The code checks the path itself before fetching; the grant does not.
- `wss://ws.replika.com/*`: a WebSocket opened from an extension page may need no host permission at all. Inferred from reading, not checked in a browser.

Options to weigh: leave as is and say so in the docs; move the less used sites to optional host permissions asked for at first use; drop the entry a live check shows is not needed.

This is the owner's decision: it changes what Chrome shows at install and may add a permission prompt at first use.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 The owner has chosen what happens to each of the three grants
- [ ] #2 A live check in Chrome says whether the Replika WebSocket connects without the wss grant
- [ ] #3 The README or the install page says which hosts the extension can reach and why
<!-- AC:END -->
