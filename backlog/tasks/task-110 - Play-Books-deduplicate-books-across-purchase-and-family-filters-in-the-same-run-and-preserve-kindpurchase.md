---
id: TASK-110
title: >-
  Play Books: deduplicate books across purchase and family filters in the same
  run and preserve kind=purchase
status: Done
assignee: []
created_date: '2026-12-14T13:48:47Z'
updated_date: '2026-12-14T13:53:01Z'
labels:
  - playbooks
dependencies: []
priority: high
ordinal: 125000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Books owned as purchases and shared to the family library appear under both ?source=purchases and ?source=family-shared. On a multi-hour run with redownload_expired=true, purchases downloaded more than 15 minutes earlier expire before the family pass starts, causing runExport to re-download hundreds of shared purchases a second time and overwrite their manifest kind from purchase to family (and retry shared failures twice). Deduplicate volume IDs already seen in an earlier filter during the same run (reporting overlap in summary), and preserve kind=purchase over family when a family pass updates an existing purchase record.
<!-- SECTION:DESCRIPTION:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Shipped in v0.21.8: runExport deduplicates volume IDs already seen in an earlier filter during the same run (reporting overlap in summary) and preserves kind=purchase over family when a family pass updates an existing purchase record. Unit and smoke tests added.
<!-- SECTION:NOTES:END -->
