---
id: TASK-104
title: 'Play Books: post-merge lows from PR #350 review 3'
status: Done
assignee: []
created_date: '2026-12-14T01:45:29Z'
updated_date: '2026-12-23T03:15:08Z'
labels:
  - playbooks
dependencies: []
priority: low
ordinal: 119000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
From the PASS review on PR #350 (d87a58e). (3) uploads in a UI language Leket doesn't know each fail and count toward the five-failure stop, ending the run as 'fails' with sign-in advice: treat 'no Export label known' like unsure (stop the uploads only, note naming the language). (4) page.js downloadUrl: a rejected downloads.download() comes back ok:false noWord:false, so saveAcsm says 'interrupted' when Chrome refused it. (5) armUploadWatch.wait stops at 30 min without cancelling the download; the late file lands under the book's name after it was recorded failed: cancel and erase as downloadUrl does. (6) a filter of exactly 100 books with show-all off waits growMs and then says 'start again', which repeats the wait: reword the no-growth note. (7) no unit test on a stand-in chrome.downloads for armUploadWatch or downloadUrl's timeout cancel.
<!-- SECTION:DESCRIPTION:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
From PR #351 review lows: (a) for item (5), consider the review's alternative of recording a 30-minute upload as unsure instead of cancelling it; (b) for item (7), the driver-level show-all-was-on / show-all-stuck cases were folded into v0.21.1 (test/playbooks-driver.test.js), leaving armUploadWatch and downloadUrl timeout cancel for this task.

Shipped in v0.21.3 (feat/task-104-playbooks-lows): (3) driver.js exportUpload flags unknownLang + lang when the page language isn't en/he/iw so run.js stops Export clicks without tripping the 5-fail stop and notes the language; (4) extracted downloadAcsm + classifyAcsmResponse + armUploadWatch to src/modules/playbooks/downloads.js so rejected downloads.download() returns refused:true ('Chrome refused the download'); (5) armUploadWatch cancels and erases a download still running at 30 min (matching downloadAcsm; Play Books uploads cap at 100 MB so 30 min is a stall, and download id is already claimed so misattribution isn't the risk) and reports 'the download didn't finish within 30 minutes'; (6) reworded show-all-no-growth note for exactly-100 filters; (7) added test/playbooks-downloads.test.js on stand-in chrome.downloads covering classifyAcsmResponse, downloadAcsm timeout cancel/refusal, and armUploadWatch. Folded #352 r1 (all 4) and #353 r1 (items 1, 2, 3, 5, 6).

From the review of PR #398 (0.26.1), lows: (1) a renamed Export in English or Hebrew would now be recorded no-export and the switch-language note skipped; consider a note when a whole run of books comes back notOffered. (2) That note's skip looks only at the book that reaches the streak of 5, not at the whole streak. (3) Every run pays for each no-export book again; a cap if it gets annoying. (4) Tests to add: a mixed streak, and a family book stored as kind purchase recorded no-export.
<!-- SECTION:NOTES:END -->
