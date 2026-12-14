---
id: TASK-104
title: 'Play Books: post-merge lows from PR #350 review 3'
status: To Do
assignee: []
created_date: '2026-12-14T01:45:29Z'
updated_date: '2026-12-14T02:04:57Z'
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
<!-- SECTION:NOTES:END -->
