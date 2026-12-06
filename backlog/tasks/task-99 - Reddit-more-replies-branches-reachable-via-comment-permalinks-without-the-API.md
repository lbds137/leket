---
id: TASK-99
title: Reddit more-replies branches reachable via comment permalinks without the API
status: Done
assignee: []
created_date: '2026-12-04T18:10:24Z'
updated_date: '2026-12-06T02:04:57Z'
labels: []
dependencies: []
priority: medium
ordinal: 114000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Filed from a Chats-session relay (12-04; its live observation, unverified by this session). On a post page the N-more-replies affordance is a plain <a> to /r/SUB/comments/<post id>/comment/<comment id>/ and that permalink renders the whole sub-thread as ordinary HTML even logged out — so branches a one-page .json fetch leaves behind are reachable without the API. Their run: ~20 branches dropped on one long thread, the largest 30 replies.

Grounded in this repo by the filing session: src/modules/reddit/md.js:13 (more nodes render as links), md.js:685-690 (branch url = post permalink + comment id; note text *[N more replies not loaded: url]*), notFetched() md.js:673 sums what the page left behind — the gap accounting the relay calls worth keeping whatever else changes.

Lead 1, possible --follow-more: with a session use /api/morechildren; without one, fetch each branch permalink HTML (works logged out). Relay scope flag: fans out N extra fetches per post — a different shape of tool; weigh against scope on pickup.

Lead 2, the wall hardened (verify first): the relay saw the .json endpoint serve a network-security interstitial inside a real browser profile while HTML pages on the same profile read fine — so the 403 guidance in --help may be understated and the extension route may be the only .json route left. Probe live before editing --help.

Extraction notes from the relay: hrefs carry ?force-legacy-sct=1; label text is localized, so match the count/label, never an English string; extract hrefs rather than clicking (clicking navigates away).
<!-- SECTION:DESCRIPTION:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
12-04 Chats addendum (their analysis; marked where unverified). Auth design: prefer a --via-browser CDP mode over any cookie-extraction flag. A cookies-from-browser flag (yt-dlp model) works unattended but on Linux must unlock the keyring, Flatpak profile paths are fragile, and the extracted value is a bearer token — full account power until expiry — a poor trade for a read-only convenience. The better shape asks an already-running browser to issue the fetch over CDP and return the body: the credential never leaves the browser, no keyring, reuses existing wrapper plumbing, and removes the extension dependency (the one part of the current reddit path that cannot be automated at all); --from-json then just consumes the file the page fetch wrote.

Grounded by the filing session: the own-profile plumbing exists (deck-agent-chrome real-cli / mcp-real drive the own profile), but it needs Lila at the Deck with remote debugging on and refuses Chinese-hosted lanes (Lila 11-15/12-01 rule, TASK-495) — so a z.ai-routed session can never use it; an implementation would run on the agent profile or from a non-z.ai lane.

Probe 1 (queued with Lila by Chats 12-04; their own credentialed cross-origin fetch attempt was correctly denied by their session classifier): a same-origin fetch from an open reddit page may clear the bot-detection interstitial on origin alone, logged out. If a logged-out profile returns 200 with a full body, auth is moot for reading and the feature collapses to fetch-from-page-context; --from-json consumes the file the browser wrote. Recipe: agent-profile Chrome, open a post page, evaluate_script a fetch of location.pathname + .json. Run deliberately at pickup with a fresh gate or with her go-ahead — never from a wind-down lane.

Probe 2 (unverified): if a session IS needed, the own-profile wrapper mode above supplies it.

Scope line for any design: a session-reuse mode must be read-only by construction — the same cookie that reads can vote, post and message as the account, and nothing downstream distinguishes them once it is in play.

12-04 probe 1 ANSWERED (run by Lila at the browser herself minutes after the addendum; result relayed and body-shape-checked by Chats in one call — direct reads of r.status, content-type, and a failed JSON.parse, their words: not an inference. Do NOT re-run; it would waste a fetch from her IP): a same-origin fetch of the .json path from inside an open reddit page, logged out, returns HTTP 403 with a ~190 KB text/html body — the full styled error shell, not JSON, and distinct from the 143-byte network-security interstitial seen earlier on a plain page-load navigation. Consequences recorded: (a) origin and a real browser context do not clear the wall — the optimistic branch is dead; the .json route needs a signed-in profile, so a --via-browser mode pays off only when it drives a signed-in profile. (b) Two DISTINCT refusals on the .json path: a bot-detection interstitial for direct navigation vs a plain authenticated-only 403 for a page-context fetch — keep them separate in any docs, not one wall. (c) Resequencing: the HTML comment-permalink route is the PRIMARY for the more-replies lead (no session, no extension, no CDP, works from any lane); the session-reuse design stays worth having for whole-thread JSON fidelity but is not sequenced ahead of it. This supersedes the run-at-pickup guidance in the probe-1 note above — nothing left to run.

12-04 Chats amendment — strengthens the resequencing, reopens nothing: the automation (agent) browser profile is NOT signed in to reddit any more; the session has lapsed. Verified by Chats with three in-page reads (app element carries no logged-in attribute; device id is the zero-prefixed logged-out form; log-in and sign-up prompts present in body text), re-checked after a visible start — a windowed instance, which rules out the known keyring/headless artifact that once made a profile present as logged out. Consequences recorded: (a) every fetch in the probes ran logged out, as intended — the probe-1 answer stands exactly as recorded; (b) any session-reuse mode carries a RECURRING human prerequisite: someone signs the profile in by hand in a window (start, sign in, stop) and it lapses again — a maintenance cost on the feature, not a one-time setup, and no lane can perform it; (c) the comment-permalink route as primary is better supported still: it needs no session, so nothing can break when one expires. Whether the profile gets re-signed-in is the owner call, made only if the session-reuse route is ever picked up — no ask filed; entering credentials is not a session job.

12-04 Chats follow-up — end-to-end result (Lila re-signed the automation profile in by hand, her call; body checks and the CLI run are Chats session output, relayed): with a session live, a page-context fetch of the .json path returns HTTP 200 with the full thread — 396 KB for a ~500-comment post — so the earlier 403 was purely auth, exactly as recorded; origin and bot detection played no part in it. leket reddit --from-json consumed that file unmodified: 60 KB Markdown transcript, no errors, and notFetched() reports 3 unfetched branches where the rendered HTML page folded away 20 — the gap accounting pays for itself: a high limit on the JSON route recovers most of what the page hides. Route shape now: JSON with a high limit FIRST, permalink fetch only as mop-up for whatever notFetched() still reports — cheaper and more faithful than either route alone. Rough edge if a --via-browser mode is ever built: the wrapper CLI returns the body as one JSON-encoded string inside a fenced block — survived 396 KB untruncated, but it needs a decode step (split on the fence, decode the string literal, write the file) before --from-json takes it; writing the body straight to a file is the part worth owning, the fetch itself is one line. Session-reuse stays sequenced after, hand sign-in cost as noted above; note the agent profile NOW carries a live session (signed in by hand today), so that cost is currently being paid.

2026-12-05 probe + Lila ruling: logged-out Node fetch of www/old.reddit.com .json and HTML comment permalinks all returned HTTP 403; Lila scoped TASK-99 to extension-side capped follow-more via signed-in .json branch fetches + CLI --help/403 wording (no CLI --via-browser). Shipped in 0.20.53 (PR #344, merged 74a26e8; cloud-test green task99-r2-1083cd3da9-20261206T015719Z, tree eb2d8afc68).
<!-- SECTION:NOTES:END -->
