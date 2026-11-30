---
id: TASK-61
title: >-
  Messenger: photos and videos served over https (Facebook's CDN) are never
  saved
status: Done
assignee: []
created_date: '2026-11-29T22:22:54Z'
updated_date: '2026-11-30T04:15:00Z'
labels:
  - messenger
dependencies: []
priority: medium
ordinal: 76000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
11-29 export page of the e2ee re-save (0.19.2, facebook.com, counts only): 0 photos and 0 videos saved; 61 media seen but not captured, all with reason 'not a data: or blob: source (https)' (55 photos, 6 videos by the listed kinds). By design today: docs/messenger-spec.md:189-190 adds no CDN host permission ('nothing is fetched from them') and :39 marks facebook.com photos unverified; collector.js setNotCaptured for non-data:/blob: srcs. Fix needs a host permission for Facebook's CDN (Lila's call: a new permission is user-visible and may prompt her friend to re-accept; optional_host_permissions asked at Save only when https media exist avoids a forced re-accept). Then fetch those srcs from an extension context (export tab or background), keep the media_not_captured reasons for what still fails, and confirm live on this thread (counts and shape only).
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 A save of a thread whose media are https CDN images saves those photos
- [x] #2 https videos are saved or named in media_not_captured with a reason that says why
- [x] #3 No CDN permission is used without the permission decision recorded in the task
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
DECISION (Lila 11-29, AskUserQuestion): optional host permission for Facebook's CDN, requested at Save only when the save has https media; not a manifest host_permission (no re-accept prompt for other users). Reverses docs/messenger-spec.md:189-190 'Add no CDN hosts': update the spec there with this reason in the same PR.

DECISION 2 (Lila 11-29, AskUserQuestion): chrome.permissions.request needs a click on an extension page (the panel Save runs in the site MAIN world, no chrome.*), so the ask is a button in the export tab after Save ("Allow Leket to download N photos and videos from Facebook") then Chrome prompt; asked only when the save has https media and the permission is not held; declining still saves the zip with those items in media_not_captured and why. Plan: optional_host_permissions https://*.fbcdn.net/*; collector records the https url per item instead of settling it; export tab fetches with build.js fetchFile (credentials omit, fbcdn-only host check).

PROBE (11-29, her go-ahead, shape only, no scrolling): the newest 15 rows held no media, so the fetch was tried on a non-message picture on the same page: *.xx.fbcdn.net (32 page images on that host family). fetch(src) from the page MAIN world returned 200 image/jpeg 4655 bytes, also with credentials omit. So the page can read the CDN itself: no host permission and no export-tab button are needed; rulings 1-2 are moot (told Lila). New plan: the collector reads https sources on *.fbcdn.net through readMediaSource (same as blob:); other https hosts keep the settled not-captured reason. Not yet verified: a message photo URL specifically, and whether row images are previews (natural size); both checked on her next save by counts and sizes only.

BUILT (0.19.5, branch task-61): collector isCdnSource (https + host fbcdn.net or *.fbcdn.net) joins data:/blob: in isReadableSource; read by the existing page fetch, deduped by bytes (byteSig) when a remount changes the signed query; non-ok status = fetch failed (retried); other hosts, look-alikes and http keep the settled reason, renamed "not a data:, blob: or Facebook CDN source (<scheme>)". No permission, no manifest change, no export-tab change. Tests: 38 (cdn scenario), 27/33 moved to a non-CDN host. AC1/AC2 wait on her live re-save (counts only); AC3: no permission used at all, decision above.

REVIEW #247 round 1 (claude-review BLOCK, medium): a timed-out CDN read now aborts its request (AbortController), so stalls free their connection; a CDN photo or video label is kept unless the body is text (an avif ftyp box would sniff as mp4); any other label takes the sniffed type or is refused. Declined: keying the timeout memory on path without the query (council gpt-6.2: fbcdn's query can pick the variant, e.g. stp= size). LIVE CHECKS for the re-save (counts only): (1) do share/preview rows (1032/1033) add photos? compare photos saved with the 61 media count; (2) do any CDN reads fail as timed out or 'redirected off Facebook's CDN' (if redirects never occur, redirect:'error' would stop an off-CDN hop before it is contacted).

LIVE (her re-save on 0.19.5, 11-29 23:13, counts only): 6531 messages; 61 media saved (48 jpg, 7 png, 6 mp4: the 55 photos and 6 videos of the 0.19.2 save), media_not_captured 0, text_not_read 0; zip 43.9 MB (was 3.1 MB). Live checks: (1) photos saved = the 61 media seen, so share/preview rows added none; (2) no read timed out or was redirected off the CDN (0 not-captured), so redirect:'error' stays untested live. Photo size: longest side 240-2400 px, median 642 px, 1 of 55 at 1280 px or over: likely previews (inferred), filed as TASK-62.
<!-- SECTION:NOTES:END -->
