---
id: TASK-113
title: >-
  Play Books: detect free public-domain purchases instead of pressing Export
  into a verification page
status: Done
assignee: []
created_date: '2026-12-14T17:13:11Z'
updated_date: '2026-12-24T03:42:04Z'
labels:
  - playbooks
dependencies: []
priority: medium
ordinal: 128000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
In live v0.21.8 runs, free public-domain / no-DRM purchases return HTTP 404 from the .acsm endpoint (they carry no DRM) and then hit a Google verification page on every Export-button press, not just intermittently. Pressing Export on them costs a CAPTCHA per book and trips the verification cutoff for later Export-button books.

Investigate whether Play Books exposes a reliable signal (card DOM metadata, Export menu/dialog text, or volume metadata) to distinguish free public-domain / Google-Books-scanned purchases from paid DRM-free publisher EPUBs. Where detected, skip pressing Export and record them clearly in the manifest and summary (e.g. as public-domain / get elsewhere) instead of triggering a verification page. Also check whether the v0.21.8 verification page was caught by classifyNavigationUrl or slipped past it (withheld tab.url, non-/sorry host/path, or inline prompt).
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Determine and document how to distinguish free public-domain / no-DRM purchases from paid DRM-free publisher EPUBs without triggering a verification page
- [x] #2 Detected public-domain books are not pushed through Export and are recorded in the manifest/summary with a clear get-elsewhere / public-domain disposition
- [x] #3 Unit tests cover detection, skipping Export, manifest recording, and preserving Export fallback for paid DRM-free books
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Deferred 12-18 per Lila's standing order (via Deck): blocked on her live v0.21.8 Play Books re-run — the investigation needs the live 404/verification-page behavior on real purchases. Trigger: the re-run is reported (item kept on the role file's Needs Lila list so Deck can chase it).

12-18 (Leket, run-1 manifest on disk, v0.21.8): the 94 failures decompose into six live shapes - (1) 47 purchases: 404 on both formats, Export skipped by the unsure cutoff TASK-111 shipped (downstream casualties, Export never pressed); (2) 25 books (20 family + 5 purchase): 404, menu opened, but no item matched exportLabels (driver.js:104 knows only Export and its Hebrew transliteration), last item read the Hebrew Add-to-shelves label, page language was known so unknownLang is NOT set - the family-heavy skew hints family or Hebrew menu labels differ; (3) 10: 404, Export navigated the tab to a books.google.com/books/download/NAME.epub|pdf URL (URL recorded, no download started - a distinct shape from the verification page); (4) 4 purchases + (5) 5 uploads: Export navigated away with the URL withheld (the error shows the describePageUrl empty-url wording, urls.js:200 - Chrome withheld tab.url outside host_permissions, so classifyNavigationUrl never saw the page; calling these the verification page is inference, not recorded); (6) 3: 404, dialog offered no EPUB/PDF button (driver.js:164). All failures ran in the last 9 minutes of the run (17:06-17:15Z), matching the failed-only end pass. Feeds AC#1: at least four shapes need live sorting; the rerun ask now names 0.21.9.

12-18 16:02 EST, Lila (via Deck relay) will read the real Export label off Nimona (purchase) and Animate Literacies (family) in her library; bullet added to the role file Needs Lila. Task itself stays deferred on her 0.21.9 rerun.

12-22 (Leket): Lila read both menus: neither Nimona (purchase) nor Animate Literacies (family) has an Export item, so shape 2 (25 books) is not a label mismatch. 0.26.1 records such a purchase or family book as no-export (retried each run, menu labels kept in its record) instead of failed; uploads unchanged. Not checked for the other 23: the rerun's manifest will show their menus. The other shapes still wait on her rerun.

12-23 (Leket, live rerun on 0.26.2, 90 of the 94 leftovers retried, 0 new files): 22 purchases opened books.google.com/books/download/NAME.epub|pdf; 35 more were skipped by the 20-in-a-row navigation cap; 25 no-export; 4 purchases and 5 uploads opened a page whose address Chrome withheld; 3 family books' dialog had no PDF/EPUB action. CAPTCHAs were on screen, none was recorded. Fetching one such address signed out answers 302 to the same path plus capid=, an HTML page with a CAPTCHA form: the wall is per book and sits at the file's own address, so classifyNavigationUrl called it other. AC1: that address identifies the page; before a press, a volume id ending AAJ is the only hint (19 of the 22; 1 such purchase had saved in an earlier run; the public volumes API was over its daily quota without a key, so it is no option). AC2 as shipped in 0.26.4: status captcha; the first such book of a run is still pressed, since Google may let it through, and after a CAPTCHA the other AAJ purchases and family books are recorded without pressing. The remaining shapes are in their own task.
<!-- SECTION:NOTES:END -->
