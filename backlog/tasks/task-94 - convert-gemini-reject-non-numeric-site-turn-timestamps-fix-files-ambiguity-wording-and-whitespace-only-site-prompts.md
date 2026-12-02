---
id: TASK-94
title: >-
  convert gemini: reject non-numeric site turn timestamps; fix --files ambiguity
  wording and whitespace-only site prompts
status: To Do
assignee: []
created_date: '2026-12-02T02:41:00Z'
labels: []
dependencies: []
priority: medium
ordinal: 109000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
From Gemini cross-family review of PR #227 (data/user-visible), verified on efee353. (1) siteTurns() (src/convert/gemini.js:81-83) checks typeof at[1] === 'number' for nanoseconds but omits typeof at[0] === 'number' for seconds; non-numeric at[0] values (null, '', false, []) coerce to 0 (1970-01-01T00:00:00.000Z), producing blank timestamps and undated filenames instead of throwing 'turn N has no time'. (2) fileNames() (src/convert/gemini.js:192) counts clashing stems in m.ambiguous while bin/leket.js:1017 prints '--files names that share a stem with another: N.' (can print 1). (3) Whitespace-only site prompts (src/convert/gemini.js:104-105) set noText: true but use prompt || SITE_ONLY_PROMPT, emitting blank prompt text instead of SITE_ONLY_PROMPT.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Require typeof at[0] === 'number' in siteTurns() so [null, 0] / ['', 0] throw 'turn N has no time', pinned in test/convert-gemini.test.js.
- [ ] #2 Align bin/leket.js:1017 wording with what files.ambiguous counts (clashing stems, or sum set.size if counting names), with a test.
- [ ] #3 Use prompt.trim() ? prompt : SITE_ONLY_PROMPT at src/convert/gemini.js:104 for whitespace-only site prompts, with a test.
<!-- AC:END -->
