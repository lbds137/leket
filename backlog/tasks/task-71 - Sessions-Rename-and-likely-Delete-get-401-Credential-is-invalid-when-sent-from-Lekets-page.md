---
id: TASK-71
title: >-
  Sessions: Rename (and likely Delete) get 401 'Credential is invalid' when sent
  from Leket's page
status: Done
assignee: []
created_date: '2026-11-30T18:32:00Z'
updated_date: '2026-11-30T21:20:00Z'
labels: []
dependencies: []
priority: high
ordinal: 86000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
First live run of Rename sessions, 2026-11-30 (TASK-5): the read of the session's current title worked, then the first PUT /v1/code/sessions/session_<id> answered 401 {type: authentication_error, message: 'Credential is invalid.'}; nothing was changed. The request matches the original console script's (same headers, credentials: include). The difference: the console script ran inside the claude.ai page, while Leket sends from its chrome-extension:// page. Hypothesis (unconfirmed): claude.ai rejects writes from a foreign Origin but accepts reads. Delete sends the same way, so it is likely broken too. Discriminating probe handed to Lila: the same PUT from a claude.ai/code DevTools console. 200 there means the origin is the cause; the fix is to send writes from a claude.ai tab (script injected into the page's own context) instead of the extension page. 401 there means the write auth changed: compare against the page's own request headers.
<!-- SECTION:DESCRIPTION:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
2026-11-30 live rerun by Lila on 0.20.17: rename of a fresh throwaway session to 'zz leket delete test' and its delete by prefix (dry run 1, confirm 1) both worked as expected. Closed.
<!-- SECTION:NOTES:END -->
