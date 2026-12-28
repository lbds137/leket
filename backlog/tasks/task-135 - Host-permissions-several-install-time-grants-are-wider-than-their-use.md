---
id: TASK-135
title: 'Host permissions: several install-time grants are wider than their use'
status: Done
assignee: []
created_date: '2026-12-27T19:27:35Z'
updated_date: '2026-12-28T04:24:43Z'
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
- [x] #1 The owner has chosen what happens to each of the three grants
- [x] #2 A live check in Chrome says whether the Replika WebSocket connects without the wss grant
- [x] #3 The README or the install page says which hosts the extension can reach and why
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Owner's decision: trim what a real test shows is not needed, and explain the rest. No optional permissions, no new prompts.

Removed (21 to 19):
- wss://ws.replika.com: in Chromium 160 the module's own history reader opened the socket against a local stand-in with and without the grant. Both runs read the made-up message, and the server saw the same origin form and the same cookies. Not tried on Chrome 109, nor on Replika's real server.
- https://etsy.com: every address tried there answers 301 to www.etsy.com (the root, /messages, /messages/1, /messages/?page=2; signed out), so no tab rests on it. Every Leket request already goes to www. The registry no longer matches it either.

Kept, and explained one line each in docs/install-and-update.md (a test holds that list to the manifest):
- www.facebook.com: Chrome ignores the path, so /messages/ alone can't be asked for. activeTab was weighed and ruled out: it would trade this grant for access to any tab the button is clicked on.
- s3-us-west-1.amazonaws.com: the bucket's own host name would be narrower and answers the same for an unsigned address, but a signed address can stop working when its host changes, and Replika has only been seen to send unsigned ones for the diary. Not provably safe, so kept; Leket checks the path before each fetch. The host sends no CORS header, so the grant is needed.
- The other hosts are read or fetched from by a module and were not tested for removal.
<!-- SECTION:NOTES:END -->
