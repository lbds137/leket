---
id: TASK-53
title: 'Release zips: an extension-only zip attached to a GitHub Release per version'
status: Done
assignee: []
created_date: '2026-11-29T09:17:00Z'
updated_date: '2026-11-29T10:05:00Z'
labels: []
dependencies: []
priority: medium
ordinal: 68000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Per Lila 11-29 (picked 'Build release zips' over main.zip only): someone installing via Load unpacked should get a fixed version and a small download. Shape: a workflow that, when manifest.json's version on main has no matching tag, tags vX.Y.Z and creates a GitHub Release with leket-X.Y.Z.zip holding only what the extension loads (manifest.json, icons/, the src/ files it references; no test/, docs/, bin/, backlog/, node_modules/). Derive the file list from what the manifest and pages actually load, and add a test or smoke check that the unzipped release loads (the smoke harness can point at the unzipped folder). README install step 1 links releases/latest and keeps main.zip as the bleeding-edge option. Check the change-class policy and automerge gate for a new workflow file. Release notes: the PR title of the bump.
<!-- SECTION:DESCRIPTION:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Shipped in #229 (main e0709e3). The post-merge-dispatched Release run 46250340610 created v0.18.11 targeting e0709e3, with leket-0.18.11.zip (197,531 bytes; 61 entries, all under leket/). releases/latest redirects to v0.18.11. Release notes = the bump PR's title.
<!-- SECTION:NOTES:END -->
