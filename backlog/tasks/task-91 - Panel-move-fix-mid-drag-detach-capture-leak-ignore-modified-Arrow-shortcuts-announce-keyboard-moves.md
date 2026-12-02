---
id: TASK-91
title: >-
  Panel move: fix mid-drag detach/capture leak, ignore modified Arrow shortcuts,
  announce keyboard moves
status: To Do
assignee: []
created_date: '2026-12-02T02:41:00Z'
labels:
  - discord
  - messenger
dependencies: []
priority: medium
ordinal: 106000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
From Gemini cross-family review of PR #260, verified on efee353 in src/lib/panel-move.js: (1) start() (:144) registers capture-phase cancelOnEscape on document, while pointerup/pointercancel/lostpointercapture are only on grip/header (:196-203). When a captured panel is removed mid-drag (e.g. YouTube fadeOut() calling panel.remove()) or setPointerCapture throws (:142) and the pointer leaves the handle, W3C dispatches lostpointercapture/pointerup to document, leaking cancelOnEscape (swallowing Escape page-wide) and/or wedging drag non-null. test/panel-move.test.js:41,325-334 fires lostpointercapture on heading with isConnected hardcoded true. (2) grip keydown (:118-124) ignores modifier keys and swallows browser Back/Forward shortcuts (Alt+ArrowLeft/Right, Cmd/Ctrl+Arrow*). (3) Keyboard moves (:96-109) only update aria-label on the focused Move button with no polite live-region announcement.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 During an active drag, listen on document for lostpointercapture, pointerup, and pointercancel (removing them on drag end) and guard settle() with if (panel.isConnected).
- [ ] #2 Return early in grip keydown when altKey, ctrlKey, metaKey, or shiftKey is pressed.
- [ ] #3 Announce user-initiated moves (save === true) via a visually hidden polite live <span> (aria-live=polite, aria-atomic=true, no role=status so YouTube [role=status] and Messenger div:not([role]) selectors stay unaffected), silent on initial placement and stored-corner restore.
- [ ] #4 Add tests in test/panel-move.test.js for detached-panel document lostpointercapture (drag.on true and false), setPointerCapture throw ending via document pointerup, modified Arrow pass-through, and live-region announcements.
<!-- AC:END -->
