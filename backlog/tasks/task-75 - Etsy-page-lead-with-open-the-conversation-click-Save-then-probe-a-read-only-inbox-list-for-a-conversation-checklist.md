---
id: TASK-75
title: >-
  Etsy page: lead with 'open the conversation, click Save'; then probe a
  read-only inbox list for a conversation checklist
status: In Progress
assignee:
  - leket
created_date: '2026-11-30T19:03:00Z'
updated_date: '2026-12-02T22:54:40Z'
labels: []
dependencies: []
priority: medium
ordinal: 90000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Lila 11-30 (friend UX; Fable advice). Step 1, cheap: README/page text lead with the open-tab path (page.js:25-35 already prefills the open conversation's id), paste box under 'More options' — shipped in 0.20.28. Step 2 (probe answered 12-02): build the checklist from background fetches of etsy.com/messages/?page=N, parsing conversation ids — once the field probe confirms them, plus other party and last date — out of each page's embedded initial-state JSON (rows are client-rendered; the raw HTML carries no /messages/<id> links); stop when a page yields 0 new ids; say 'N shown; scroll the inbox for more'. Mirror rule applies.
<!-- SECTION:DESCRIPTION:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Lila 11-30 asked: why not read the ids from etsy.com/messages (the inbox)? That is the plan's fallback, and likely the main route. Unknowns: whether inbox rows are real /messages/<id> links (vs click handlers), and whether the list lazy-loads like the thread (the thread loads older pages only on a trusted wheel; reference_etsy_messages_extraction). A sibling JSON list endpoint under /api/v3/ajax/member/conversations/ is plausible but unverified. Probe: a count-only console line on the inbox.

Probe 11-30 (Lila, inbox, count-only): 20 distinct /messages/<id> links on first load, so rows ARE links. Open: is 20 a page size (paging or scroll-load) and how many she has in all.

Lila 11-30: the inbox is paged, 20 per page; page 2 holds 17, so 37 conversations in all. Design: Leket walks the pages itself (check whether page 2 is a URL param or a click-driven fetch) and lists all of them, with a count to compare against.

Lila 11-30: page 2's address is etsy.com/messages/?page=2, so pages are addressable. Unverified: whether a background fetch of ?page=N returns the rows in its HTML or they render client-side (then open each page in the tab, or find the JSON the page calls).

Step 1 implemented (0.20.28): Etsy page and README lead with the open-tab path, tucking the paste box under More options (closed on a conversation tab with a Ready note, auto-opened with guidance on non-conversation tabs or refused runs). Step 2's open question — server-rendered links or client-side JSON — was answered 12-02 (22:55Z note below): neither; each page embeds its state as JSON.

12-02 22:55Z (run by Deck in Lila's signed-in Chrome, count-only, per Deck's relay): the probe is answered — neither guess on record was right. fetch('/messages/?page=2') returns 200 with zero /messages/<id> links in the raw HTML (page 1 too): rows are client-rendered, and each page embeds its state as JSON — page 1 carries 20 conversation_id/conversationId keys, page 2 has 17; 20+17=37 matches the 11-30 count. No separate list XHR was seen (only /api/v3/ajax/member/conversations/unread-tag-counts). The checklist is therefore feasible from background fetches of ?page=N parsed out of the embedded state, stopping when a page yields 0 new ids. Claimed for implementation (assignee leket); next input: a count-only field-name probe of the keys beside conversation_id, handed to Deck to run.
<!-- SECTION:NOTES:END -->
