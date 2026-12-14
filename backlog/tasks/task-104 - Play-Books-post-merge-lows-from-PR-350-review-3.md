---
id: TASK-104
title: 'Play Books: post-merge lows from PR #350 review 3'
status: To Do
assignee: []
created_date: '2026-12-14T01:45:29Z'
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
