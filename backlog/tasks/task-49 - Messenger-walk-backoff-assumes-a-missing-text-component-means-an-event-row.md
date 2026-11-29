---
id: TASK-49
title: 'Messenger: walk backoff assumes a missing text component means an event row'
status: Done
assignee: []
created_date: '2026-11-29T07:11:00Z'
updated_date: '2026-11-29T21:49:59Z'
labels:
  - messenger
  - data
dependencies: []
priority: high
ordinal: 64000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
From the #220 review (round 2, low; filed because it touches data). Since 0.18.5 a row whose descendant walk finds no same-id component with ranges backs off (skips 1, 3, 7, then 8 harvests). An empty or ciphertext component counts as loading and is walked every harvest. Live shape observed: 32/32 text rows had the component and one kind-128 event row lacked it. Not observed: what a text row looks like while it is still decrypting. If Messenger mounts the component a harvest late on the same mount, the skipped harvest can be the only one that could read it, and the text saves as could-not-be-read. Promote when the e2ee re-save shows text-part entries in text_not_read (verify_resave.py listed_unread > 0), or on a live probe of a decrypting row. Fix shapes: back off only rows whose kinds lack text, or only after 2+ misses.
<!-- SECTION:DESCRIPTION:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Promoted 11-29: trigger met. re-save of the e2ee thread (0.19.0) gives listed_unread 94: of 6,410 old ciphertext texts, 6,316 now read, 94 listed as could-not-be-read (counts from a private verifier outside the repo, which compares the new save to the old one by message id: listed_unread = old ciphertext texts the new save lists in text_not_read; unaccounted = old ciphertext texts neither read nor listed). 0 ciphertext saved, unaccounted 0, all 14 replies read. Next: find whether the 94 are rows the backoff skipped (a probe on a decrypting row, or a log of backoff skips per row id in a re-save).

11-29 shape cuts on the re-save (counts and lengths only): the 94 split 72 text + 22 kind-128 (every kind-128 row in the thread; all at ciphertext length 104). Of the 72, 67 have ciphertext length 104, the shortest size (1-3 character texts; cipher length tracks plain length, r=1.0 over 6,316 read rows). That size reads 314 of 381 (18% unread) against 5 unread in ~5,900 longer texts; 56 of its 67 unread are outgoing (base 50%). The unread rows are singletons (140 of 143 neighbours read). Inference, not runtime-confirmed: very short (likely emoji-only) texts and kind-128 rows render through a component the walk's ranges match never accepts, so the backoff is probably not the cause. Next: one live look at such a row's fiber (prop key names and types only) to pick the match fix.

2026-11-29: cause found live (shape only): emoji-only texts (MWV2ChatEmoji) and the encryption notice (MWAdminTextLayout) render their words via text components with no message prop under a same-id host; backoff was not the cause. Fix in PR #240 (0.19.1): exact-key host match, one-body-only, fail closed on ambiguous/cut/pending hosts. Keep open until Lila re-saves the e2ee thread on 0.19.1 and the emoji/admin rows read; the 22 kind-128 rows are unconfirmed (file a task if they stay unread).

Re-save 2026-11-29 on 0.19.2 (verify_resave, counts only): 6531/6531 messages, 6410/6410 ciphertext texts read, 14/14 quotes, listed_unread 0, text_not_read 0 (was 94: 72 short + 22 kind-128, so the kind-128 rows read too).
<!-- SECTION:NOTES:END -->
