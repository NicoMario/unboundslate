# Contributing to UnboundSlate

Thank you for helping. Bug reports, fixes, documentation and new features are all welcome, from people and from people working with AI tools. This page is the short version; the whole process, with the reasons behind it, is in [docs/contribution-pipeline.md](docs/contribution-pipeline.md).

Start with these:

- [VISION.md](VISION.md): what we build and why, the principles and the non-goals.
- [AGENTS.md](AGENTS.md): the project map, build and test commands and every rule below in detail. It is written for AI coding agents, and it is the fastest orientation for people too.
- [DESIGN.md](DESIGN.md): the design system; every UI change follows it and its review checklist.
- [docs/README.md](docs/README.md): a map of all docs. [GOVERNANCE.md](GOVERNANCE.md): who decides what.

Please follow the [Code of Conduct](CODE_OF_CONDUCT.md). Questions go to [Discussions](https://github.com/NicoMario/unboundslate/discussions); issues are for agreed work.

## Your first contribution in five steps

1. **Pick or open an issue.** Issues labelled `good first issue` or `help wanted` are ready. For anything larger than a small fix, open an issue first and wait for `status: accepted`, so nobody builds something that cannot be merged. Pull requests over 500 changed lines need a linked issue.
2. **Fork and branch** from `main`. **Sign off every commit**: `git commit -s` adds `Signed-off-by: Your Name <you@…>`, your statement under the [Developer Certificate of Origin](https://developercertificate.org/) that you may contribute the change under the project's licence. Forgot? `git rebase --signoff origin/main && git push --force-with-lease`.
3. **Run the gates:** `npm run gates` (or `npm run gates -- --fast` if you changed only the UI). It runs what CI runs and prints one table; fix what is red.
4. **Open the pull request.** Title in the form `Area: what changes` (for example `Canvas: snap sticky notes to the grid`), because it becomes the commit on `main`. Put `Closes #<issue>` in the description and fill the short [template](.github/pull_request_template.md).
5. **Work with the review.** Every failing check says how to fix it. When checks are green and a maintainer approves, the change is squashed into `main`.

Your first pull request's checks start after a maintainer approves the run (GitHub's protection against abuse of free runners); a bot comment explains this.

## Build

Requirements: macOS 11+ or Windows (see [platform support](docs/platforms.md)), Rust 1.89+, Node.js 20+.

```bash
npm install
npm run tauri dev      # desktop app
npm run dev            # UI only: http://localhost:1420/preview.html?screen=today (mocked backend)
npm run mcp -- --vault ./my-vault --http --port 4317   # headless MCP/REST server
```

## Gates

`npm run gates` runs all of them; CI runs the same scripts on Linux, macOS and Windows:

```bash
npm run guard                         # project rules on your diff: private data, secrets, licences, …
npx tsc --noEmit -p .                 # no type errors
npm test                              # Vitest
npm run build                         # production web build
cd src-tauri && cargo clippy --locked --all-targets -- -D warnings   # 0 warnings
cd src-tauri && cargo test --locked   # Rust tests
```

If you change the demo vault (`src-tauri/resources/demo-vault/`), regenerate the preview fixtures with `node scripts/gen-fixtures.mjs`.

## Conventions

- **English** for code, comments, UI texts and documentation.
- **Files are the source of truth.** Never rewrite a user's note more than the change needs; unknown frontmatter keys and the original spelling must survive (see [docs/knowledge.md](docs/knowledge.md)).
- **Agent writes** (everything reachable over MCP) go through the existing dry run, audit log and undo pipeline ([docs/ai-readiness.md](docs/ai-readiness.md)).
- **Design system** ([DESIGN.md](DESIGN.md)): hairlines instead of cards, square corners, light Geist weights, one primary action per screen. Both the dark and the light theme must work; use the CSS tokens (`var(--color-*)`), never hard-coded UI colours.
- **Documentation:** a feature comes with an update to its area doc in `docs/` (sections *Before*, *Now*, *Watch out for*, *Sources*; Mermaid diagrams for flows) and an honest row in [docs/parity.md](docs/parity.md).
- **Dependencies:** only licences compatible with the AGPL (MIT, Apache-2.0, BSD, ISC, MPL-2.0 and similar); CI checks every new one. Credit new third-party material in [NOTICE](NOTICE).
- **Cross-platform:** macOS and Windows. Gate platform-specific code with `cfg(target_os = ...)` and provide a Windows implementation or a documented fallback; shortcut labels use Cmd on macOS and Ctrl on Windows.
- **Commits** are focused and say *why* ([AGENTS.md § Commit messages](AGENTS.md#commit-messages)); the pull request is squashed, so its title and description matter most.

## AI-assisted contributions

Welcome, under the same gates and review. Say in the template which tool did what. You must understand every line you submit and be able to explain it in review; a pull request whose author cannot is closed. Agents read [AGENTS.md](AGENTS.md) first.

## Synthetic data only

Tests, fixtures, screenshots, examples and the demo vault use **invented** people, companies and notes (for example Acme Corp, Globex Retail, Nordlicht Wohnbau, Alex Morgan, `alex.morgan@slatehouse.example`). Never commit real notes, real names, e-mail addresses, tokens or other personal data, not even in a test; the guard and the secret scanners will stop the pull request. If you measure something on your own vault, report only numbers and keep the vault and any task files outside the repository.

## Licence of contributions

Contributions are licensed under the project's licence, the GNU Affero General Public License v3.0 or later ([LICENSE](LICENSE)), and every commit carries your Developer Certificate of Origin sign-off.

## Security

Please report vulnerabilities privately as described in [SECURITY.md](SECURITY.md), not in a public issue.
