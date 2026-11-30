---
id: TASK-68
title: >-
  convert gemini: escape attachment and Gem names in fileLines and the Gem:
  header line
status: Done
assignee: []
created_date: '2026-11-30T16:07:00Z'
updated_date: '2026-11-30T16:19:00Z'
labels:
  - convert
  - gemini
dependencies: []
priority: low
ordinal: 83000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
From the #272 review (claude-review low, pre-existing): fileLines writes an attachment's name (the subtitle name, after oneLine) and plan() writes Gem names into 'Gem: …' without escapeText, so a name like *x* or [a](b) renders as Markdown instead of as written. Fix: escapeText both (they sit mid-line, so no line-start escaping is needed); pin with a name holding * [ ] < and a backtick.
<!-- SECTION:DESCRIPTION:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Shipped in 0.20.10 (convert-gem-names PR): Gem names escaped in the Gem: line; attachment lines escaped incl. a line-start block marker (the task's 'no line-start escaping needed' was wrong for the > quoted line: a Gem named '# X' made a heading), Takeout's '-  name' bullet kept as a list item. Mutation-checked.
<!-- SECTION:NOTES:END -->
