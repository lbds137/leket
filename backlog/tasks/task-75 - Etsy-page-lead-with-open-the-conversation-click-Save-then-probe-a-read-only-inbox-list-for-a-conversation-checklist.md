---
id: TASK-75
title: >-
  Etsy page: lead with 'open the conversation, click Save'; then probe a
  read-only inbox list for a conversation checklist
status: Done
assignee:
  - leket
created_date: '2026-11-30T19:03:00Z'
updated_date: '2026-12-03T02:45:37Z'
labels: []
dependencies: []
priority: medium
ordinal: 90000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Lila 11-30 (friend UX; Fable advice). Step 1, cheap: README/page text lead with the open-tab path (page.js:25-35 already prefills the open conversation's id), paste box under 'More options' — shipped in 0.20.28. Step 2 (probes answered 12-02): build the checklist from background fetches of etsy.com/messages/?page=N, parsing each page's embedded initial_data JSON conversations[] — conversation ids (counted 12-02: numeric, unquoted) plus other party (display_name) and last date (timestamp) — stopping when a page yields 0 new ids, and saying how many were found. Mirror rule applies.
<!-- SECTION:DESCRIPTION:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Lila 11-30 asked: why not read the ids from etsy.com/messages (the inbox)? That is the plan's fallback, and likely the main route. Unknowns: whether inbox rows are real /messages/<id> links (vs click handlers), and whether the list lazy-loads like the thread (the thread loads older pages only on a trusted wheel; reference_etsy_messages_extraction). A sibling JSON list endpoint under /api/v3/ajax/member/conversations/ is plausible but unverified. Probe: a count-only console line on the inbox.

Probe 11-30 (Lila, inbox, count-only): 20 distinct /messages/<id> links on first load, so rows ARE links. Open: is 20 a page size (paging or scroll-load) and how many she has in all.

Lila 11-30: the inbox is paged, 20 per page; page 2 holds 17, so 37 conversations in all. Design: Leket walks the pages itself (check whether page 2 is a URL param or a click-driven fetch) and lists all of them, with a count to compare against.

Lila 11-30: page 2's address is etsy.com/messages/?page=2, so pages are addressable. Unverified: whether a background fetch of ?page=N returns the rows in its HTML or they render client-side (then open each page in the tab, or find the JSON the page calls).

Step 1 implemented (0.20.28): Etsy page and README lead with the open-tab path, tucking the paste box under More options (closed on a conversation tab with a Ready note, auto-opened with guidance on non-conversation tabs or refused runs). Step 2 remains blocked on probing whether fetch('/messages/?page=2') returns server-rendered /messages/<id> links or client-side JSON.

12-02 fleet check: Step 1 shipped in a60715c (0.20.28) — page and README lead with the open-tab path, paste box under More options. Step 2 (inbox conversation checklist) stays open, blocked on Lila's logged-in Etsy tab: run this count-only console line on etsy.com/messages (inbox) — (async()=>{const r=await fetch('/messages/?page=2',{credentials:'same-origin'});const t=await r.text();const ids=new Set([...t.matchAll(/\/messages\/(\d+)/g)].map(m=>m[1]));const apis=[...new Set(performance.getEntriesByType('resource').map(e=>new URL(e.name).pathname).filter(p=>p.includes('conversation')||p.includes('message')))];console.log({status:r.status,len:t.length,page2Links:ids.size,apis});})() — page2Links>0 with matching ids says server-rendered HTML (checklist feasible); conversation-bearing paths in apis say client-fetched JSON. Promote back to In Progress only when that answer lands.

12-02 ~22:55Z, answer to the fleet-check probe above (run by Deck in Lila's signed-in Chrome, count-only, per Deck's relay; that probe line carries two review-flagged flaws, #309: its apis list always contains the probe's own /messages/ request, so 'conversation-bearing paths' reads true every run, and 'with matching ids' names ids the line never printed — it logs only a count; page2Links stays the deciding signal): fetch('/messages/?page=2') returned 200 with ZERO /messages/<id> links in the raw HTML, page 1 included — rows are client-rendered, and each page embeds its state as JSON. 12-02 ~23:00Z field probe (Deck, page 1, count-only, values redacted, ids counted not printed): the blob is initial_data with a conversations[] array per page; conversation ids are numeric and UNQUOTED (a string-only regex reports 0 of them); page 1 held 20 occurrences, 20 distinct; keys beside conversation_id include title, excerpt, last_reply_user, display_name, timestamp, timestamp_short, conversation_url, is_unread, message_count and order flags (window counts understate — the parser reads the JSON array, not windows). Claimed (assignee leket, In Progress): the checklist parses initial_data.conversations per ?page=N fetch, dedupes by id, stops at 0 new ids, and feeds the picked conversations to the existing save box.

12-02 (per Deck's relay): the shape probe counted 17 conversation ids on page 2 against page 1's 20 — 20 + 17 = 37 matches the 11-30 count of 37, and the pager's 0-new-id stop pins the same arithmetic (review round 2 of #310, finding 3).

Marker provenance (claude-review low 6, PR #311): the parser's only anchor, hasConversationsData, comes from Deck's 12-02 ~23:00Z field-probe container dump (initial_data -> {"hasConversationsData":true,"conversations":[...]}) — the nearbyKeys list alone never names it, so it is recorded here as the source of record.

- Probe 12-03 (Lila's signed-in tab via Deck, read-only GETs; raw line verbatim): `{"p1":200,"ts1":null,"p3":200,"p3redirected":false,"p3url":"https://www.etsy.com/messages/?page=3","p3len":200021,"p3hasMarker":true,"p3hasConversations":true,"p3emptyConversations":true}`. Page 3 PAST THE END: 200, not redirected, marker present, conversations array EMPTY — the exact shape the pager's empty-page stop (round 4) handles; claude-review r3 Medium 2's 404/redirect scenario is ruled out by truth, no failure-contract change.
- Same probe, page 1: "timestamp" is NOT an epoch — 40 occurrences, first reads "timestamp":"Nov DD, YYYY" (preformatted display string, day resolution), "timestamp_short" is relative ("3w"). Deck scanned page 1 for any key holding a 10- or 13-digit number: only uuid, request_start_time, conversation_id (20x, 10 digits). NO per-conversation epoch exists in the listing. r3 Medium 1's ms/seconds frame was wrong either way; the row's date is Etsy display text and must be carried verbatim, not re-parsed through Date (the current new Date(...).toLocaleDateString only coincidentally round-trips in a US-locale browser).

Merged 12-02 21:43: PR #311 (merge e891cd8, 0.20.40) — claude-review round 4 PASS on 5ad8e6a (no blocking; 6 lows carried per Lila 11-26, roles/leket-carried-lows.md #311); automerge + post-merge green; main checkout detached at e891cd8; mirror-inbox append done per the mirror rule (messages.js diff verbatim).
<!-- SECTION:NOTES:END -->
