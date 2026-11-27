# Contributing to UnboundSlate

Thank you for helping. Bug reports, fixes, documentation and new features are all welcome. For anything larger than a small fix, please open an issue first so we can agree on the approach.

## Build

Requirements: macOS 11+, Rust 1.89+, Node.js 20+.

```bash
npm install
npm run tauri dev      # desktop app
npm run dev            # UI only: http://localhost:1420/preview.html?screen=today (mocked backend)
npm run mcp -- --vault ./my-vault --http --port 4317   # headless MCP/REST server
```

### Windows developer build

Use 64-bit Windows with Git for Windows, Node.js, the Rust MSVC toolchain, the Visual Studio Desktop development with C++ workload and a Windows SDK, and the Microsoft Edge WebView2 Runtime. See the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/#windows) for setup.

In PowerShell at the repository root:

```powershell
if (-not (Get-Command cargo -ErrorAction SilentlyContinue)) {
    $env:Path = "$env:USERPROFILE\.cargo\bin;$env:Path"
}
npm ci
npm run tauri dev
```

For local testing, choose a disposable vault on the onboarding screen. Vision OCR and macOS Keychain integrations require macOS.

Stop the PowerShell development command before running Rust tests so Cargo can replace the Windows executable.

## Test gates

Every pull request must pass all of these:

```bash
npx tsc --noEmit -p .                 # no type errors
npm test                              # Vitest
npm run build                         # production web build
cd src-tauri && cargo test            # Rust tests
cd src-tauri && cargo clippy --all-targets   # 0 warnings
```

If you change the demo vault (`src-tauri/resources/demo-vault/`), regenerate the preview fixtures with `node scripts/gen-fixtures.mjs`.

## Conventions

- **English** for code, comments, UI texts and documentation.
- **Files are the source of truth.** Never rewrite a user's note more than the change needs; unknown frontmatter keys and the original spelling must survive (see [docs/knowledge.md](docs/knowledge.md)).
- **Agent writes** (everything reachable over MCP) go through the existing dry run, audit log and undo pipeline ([docs/ai-readiness.md](docs/ai-readiness.md)).
- **Design system v3** ([docs/ui-shell.md](docs/ui-shell.md)): hairlines instead of cards, square corners, light Geist weights, one primary action per screen. Both the dark and the light theme must work; use the CSS tokens (`var(--color-*)`), never hard-coded UI colours.
- **Documentation:** a feature comes with an update to its area doc in `docs/` (sections *Before*, *Now*, *Watch out for*, *Sources*; Mermaid diagrams for flows) and an honest row in [docs/parity.md](docs/parity.md).
- **Dependencies:** only licences compatible with the AGPL (MIT, Apache-2.0, BSD, ISC, MPL-2.0 and similar). Credit new third-party material in [NOTICE](NOTICE).
- Keep commits focused and describe *why* in the message.

## Synthetic data only

Tests, fixtures, screenshots, examples and the demo vault use **invented** people, companies and notes (for example Acme Corp, Globex Retail, Nordlicht Wohnbau, Alex Morgan, `alex.morgan@slatehouse.example`). Never commit real notes, real names, e-mail addresses, tokens or other personal data, not even in a test. If you measure something on your own vault, report only numbers and keep the vault and any task files outside the repository.

## Licence of contributions

By submitting a contribution you agree that it is licensed under the project's licence, the GNU Affero General Public License v3.0 or later ([LICENSE](LICENSE)).

## Security

Please report vulnerabilities privately as described in [SECURITY.md](SECURITY.md), not in a public issue.
