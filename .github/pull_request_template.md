<!--
Thank you! The title becomes the commit on main: `Area: what changes`, e.g.
"Canvas: snap sticky notes to the grid". Sign off your commits (`git commit -s`).
The gates (types, tests, build, clippy, licences, secrets, private data) are
checked by CI; run `npm run gates` to see the same result locally first.
Process: docs/contribution-pipeline.md
-->

## What and why

<!-- What changes for the user or contributor, and why. -->

Closes #

## How I checked it

<!-- Acceptance criteria, measured: numbers and how you took them. For UI,
attach screenshots in dark and light at 1024, 1440 and 1920 px. If you touched
the index, search, board engine or editor, the benchmark numbers. -->

## Only a human can confirm

- [ ] Area doc in `docs/` updated (Before / Now / Watch out for / Sources) and `docs/parity.md` rows honest — or not needed because:
- [ ] UI follows `DESIGN.md` (tokens only, both themes, keyboard reachable) — or no UI change
- [ ] Tested on: <!-- macOS 15 / Windows 11 / browser preview only -->
- [ ] Agent/MCP writes go through dry run → audit log → undo — or none added
- [ ] AI assistance: <!-- none / which tool and for what. You must understand and stand behind every line. -->
