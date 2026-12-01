# Leket

A Chrome extension (Manifest V3) with one module per site (`src/modules/registry.js`):
Discord, Etsy, Reddit, claude.ai sessions, claude.ai chat outputs and Replika. The Discord module
saves a DM, channel or thread — attachments included — as one zip that opens offline: the
collector reads the conversation from the open Discord tab; the export tab fetches the
attachments and builds the zip. `bin/leket.js` is the command-line side (YouTube via yt-dlp
so far); it shares its output builders with the extension (`src/modules/youtube/extract.js`).

- Tests: `npm test` (node --test; the zip and build tests shell out to python3 for the zip check,
  and the guarded-fetch test to openssl for a throwaway certificate).
- Smoke: `npm run smoke` must be green before pushing any change to `src/background.js`, the popup,
  an offscreen document, an export/download path or a module's launch — the unit tests stub
  `chrome.*` and can't see wiring breaks. A new flow of that kind adds a scenario to
  `test/smoke/smoke.mjs`, and proves it by reddening it with the defect it guards. Exit 2 =
  no usable Chromium: set `LEKET_CHROME` or `npx playwright install chromium`, never skip it.
- Never commit a real conversation, person's name or attachment as a fixture.
- Tracking: the queue lives in `backlog/` (backlog.md, `npm run backlog -- task list --plain`;
  `npm ci` first). File found work and dispositions there through the CLI, not in issues
  or the role file. Always use `--append-notes`, never `--notes` (which replaces the whole
  notes section); `.claude/settings.json` has a PreToolUse hook that refuses `task edit`
  commands matching `task edit.*--notes([ =]|$)` across the whole command line (including
  text inside `--append-notes`) and fails open if `jq` is missing.
- `src/modules/discord/collector.js` and the Etsy logic (`src/modules/etsy/`, per the header of
  `docs/etsy-script-spec.md`) are mirrored in another repo: a change to either goes, as its
  diff verbatim, into the Jackalope session's inbox file (the role file's Charter names it)
  so its copy stays in step.
