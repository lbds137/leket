---
id: TASK-75
title: >-
  Etsy page: lead with 'open the conversation, click Save'; then probe a
  read-only inbox list for a conversation checklist
status: To Do
assignee: []
created_date: '2026-11-30T19:03:00Z'
updated_date: '2026-12-02T22:42:26Z'
labels: []
dependencies: []
priority: medium
ordinal: 90000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Lila 11-30 (friend UX; Fable advice). Step 1, cheap: README/page text lead with the open-tab path (page.js:25-35 already prefills the open conversation's id), paste box under 'More options'. Step 2: measure whether Etsy exposes a read-only conversation-list endpoint (unverified; code only calls the per-conversation list, messages.js:73-75), else read /messages/<id> links from the open inbox tab; show a checklist (other party + last date), saying 'N shown; scroll the inbox for more'. Mirror rule applies.
<!-- SECTION:DESCRIPTION:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Lila 11-30 asked: why not read the ids from etsy.com/messages (the inbox)? That is the plan's fallback, and likely the main route. Unknowns: whether inbox rows are real /messages/<id> links (vs click handlers), and whether the list lazy-loads like the thread (the thread loads older pages only on a trusted wheel; reference_etsy_messages_extraction). A sibling JSON list endpoint under /api/v3/ajax/member/conversations/ is plausible but unverified. Probe: a count-only console line on the inbox.

Probe 11-30 (Lila, inbox, count-only): 20 distinct /messages/<id> links on first load, so rows ARE links. Open: is 20 a page size (paging or scroll-load) and how many she has in all.

Lila 11-30: the inbox is paged, 20 per page; page 2 holds 17, so 37 conversations in all. Design: Leket walks the pages itself (check whether page 2 is a URL param or a click-driven fetch) and lists all of them, with a count to compare against.

Lila 11-30: page 2's address is etsy.com/messages/?page=2, so pages are addressable. Unverified: whether a background fetch of ?page=N returns the rows in its HTML or they render client-side (then open each page in the tab, or find the JSON the page calls).

Step 1 implemented (0.20.28): Etsy page and README lead with the open-tab path, tucking the paste box under More options (closed on a conversation tab with a Ready note, auto-opened with guidance on non-conversation tabs or refused runs). Step 2 remains blocked on probing whether fetch('/messages/?page=2') returns server-rendered /messages/<id> links or client-side JSON.

12-02 fleet check: Step 1 shipped in a60715c (0.20.28) — page and README lead with the open-tab path, paste box under More options. Step 2 (inbox conversation checklist) stays open, blocked on Lila's logged-in Etsy tab: run this count-only console line on etsy.com/messages (inbox) — (async()=>{const r=await fetch('/messages/?page=2',{credentials:'same-origin'});const t=await r.text();const ids=new Set([...t.matchAll(/\/messages\/(\d+)/g)].map(m=>m[1]));const apis=[...new Set(performance.getEntriesByType('resource').map(e=>new URL(e.name).pathname).filter(p=>p.includes('conversation')||p.includes('message')))];console.log({status:r.status,len:t.length,page2Links:ids.size,apis});})() — page2Links>0 with matching ids says server-rendered HTML (checklist feasible); conversation-bearing paths in apis say client-fetched JSON. Promote back to In Progress only when that answer lands.
<!-- SECTION:NOTES:END -->
