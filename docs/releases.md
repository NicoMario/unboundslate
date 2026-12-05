# Releases: app, command-line tool and browser mode

*30 November 2026.* How UnboundSlate is packaged for download: the desktop app for macOS and Windows, the command-line tool `unboundslate-cli`, and `unboundslate-cli serve`, which runs the full app in a browser. Code: `.github/workflows/release.yml`, `.github/release-notes.md`, `src-tauri/tauri.conf.json` (`bundle.macOS.signingIdentity`), `src-tauri/src/bin/unboundslate-cli.rs`, `src-tauri/src/app_web.rs` (server), `src/lib/webBridge.ts` (page side). Shared files carry the marker `// --- web ---`.

## Before

There was no download. The repository was public, but the only way to use UnboundSlate was to install Rust, Node.js and the Tauri prerequisites and run `npm run tauri build` yourself ([README § Getting started](../README.md#getting-started)). CI (`ci.yml`) checked types, tests and clippy on macOS and Windows but built no bundle, and the comment in the file said so: "No release, no signing".

- **Signing:** the maintainer has no paid Apple Developer account and no Windows code-signing certificate, so a notarised build was not possible ([parity: Signed and notarised app](parity.md#non-functional-requirements) ✗).
- **Command line:** the app binary already took `mcp`, `import` and `conventions` as subcommands, and `unboundslate-mcp` was a separate headless server. On Windows the app binary is a GUI program (`windows_subsystem = "windows"`), so its subcommands print nothing in a console. There was no single tool for scripts.
- **Browser:** `preview.html` showed the UI in a browser with mocked data only (`src/dev/preview.ts`); writes changed in-memory fixtures. There was no way to use a real vault from a browser.

## Now

### What a release contains

| Asset | For | Built by |
| --- | --- | --- |
| `UnboundSlate_<v>_aarch64.dmg` | macOS 11+ on Apple Silicon | `tauri-action`, `--target aarch64-apple-darwin` |
| `UnboundSlate_<v>_x64.dmg` | macOS 11+ on Intel | `tauri-action`, `--target x86_64-apple-darwin -- --no-default-features` (cross-compiled on the Apple Silicon runner, **without** the `semantic` feature) |
| `UnboundSlate_<v>_x64-setup.exe`, `UnboundSlate_<v>_x64_en-US.msi` | Windows 10/11 x64, **experimental** | `tauri-action` with `tauri.windows.conf.json` (NSIS per-user, MSI, WebView2 bootstrapper) |
| `unboundslate-cli_<v>_{macos-aarch64,macos-x64,windows-x64}.zip` | the command-line tool alone, with `LICENSE` and `NOTICE` | the same build; zipped and uploaded with `gh release upload` |

Tauri copies every `[[bin]]` of the crate into the bundle, so the macOS app also contains `unboundslate-cli` and `unboundslate-mcp` (`UnboundSlate.app/Contents/MacOS/`, checked locally). Whether the Windows installers carry them too is not verified yet; the CLI zip is the documented way on Windows.

### How a release is made

```mermaid
flowchart LR
    start["Actions → Release → Run workflow<br/>or push tag v0.2.0"] --> draft["job draft:<br/>versions agree?<br/>tauri.conf.json = package.json = Cargo.toml<br/>(tag = v + version)"]
    draft -->|create or reuse| rel["GitHub release v0.2.0<br/>DRAFT + pre-release<br/>notes: .github/release-notes.md"]
    draft --> m1["build: macOS Apple Silicon"] & m2["build: macOS Intel"] & w["build: Windows x64"]
    m1 & m2 & w -->|"tauri-action (releaseId)"| rel
    m1 & m2 & w -->|"gh release upload<br/>unboundslate-cli zip"| rel
    rel --> pub["maintainer reviews the draft<br/>and clicks Publish"]
```

1. Set the version in `src-tauri/tauri.conf.json`, `package.json` and `src-tauri/Cargo.toml` (the workflow refuses to run if they differ).
2. Make sure CI on `main` is green.
3. Start **Actions → Release → Run workflow** on `main` (or push a tag `v<version>`; it must match the version).
4. Wait for the three builds (about 20–40 minutes), then open the draft under **Releases**, check the assets and the notes, and publish it. The tag is created when the draft is published, on the commit the workflow ran on.

A failed or re-run build reuses the existing draft; `--clobber` replaces a CLI zip of the same name.

### Unsigned on purpose: what users see

```mermaid
flowchart TB
    dl["Download .dmg"] --> q["macOS marks it as downloaded (quarantine)"]
    q --> open["First open: 'Apple could not verify UnboundSlate'"]
    open --> settings["System Settings → Privacy & Security → Open Anyway"]
    settings --> ok["opens normally from now on"]
    q -.->|"alternative"| xattr["xattr -dr com.apple.quarantine /Applications/UnboundSlate.app"]
    xattr --> ok
```

- **macOS: ad-hoc signature.** `bundle.macOS.signingIdentity` is `"-"`: Tauri signs the bundle with an ad-hoc signature, which needs no certificate and no account. Without any signature, Apple Silicon reports a downloaded app as "damaged" and offers no way to open it; with the ad-hoc signature macOS shows the ordinary "could not verify" warning, which the user can override once in Privacy & Security. Checked locally: `codesign -dv` reports `Signature=adhoc` for the bundle.
- **Windows:** the installers are unsigned; SmartScreen shows "Windows protected your PC" → *More info* → *Run anyway*.
- The release notes explain both steps, mark the release as a preview, and ask users to try it on sample data or a copy of a vault.

### The command-line tool

`unboundslate-cli` is a console program on every OS. It is a thin dispatcher over the same functions the app binary uses (`src/cli.rs`, `app_web.rs`):

```text
unboundslate-cli serve        [--vault P] [--port N] [--no-open]   the app in the browser
unboundslate-cli mcp          [--vault P] [--http] [--port N] …    MCP server (stdio or HTTP/SSE/REST)
unboundslate-cli import       <source> [--format F] [--vault P] [--dry-run] …
unboundslate-cli conventions  --vault P [--apply] [--json]
unboundslate-cli check        --vault P [--verify-links] …        index and timing figures as JSON
unboundslate-cli version | help
```

`unboundslate-mcp` and the app's own subcommands (`unboundslate mcp …`) stay as they were; the app binary also accepts `serve` (useful on macOS; on Windows use the CLI, which has a console).

### Browser mode: `unboundslate-cli serve`

The full app, with the real vault and every feature that does not need a second native window, in the default browser.

```mermaid
sequenceDiagram
    participant B as Browser page
    participant S as Local server (app_web.rs, 127.0.0.1)
    participant R as Tauri IPC router (hidden main webview)
    participant C as App core (commands, vault, lock, journal)
    Note over S: serve starts the normal app setup;<br/>windows hidden and blank, no Dock icon,<br/>no global shortcut
    B->>S: GET /__web/login?t=key (link from the terminal)
    S-->>B: Set-Cookie us_web (HttpOnly, SameSite=Strict), redirect /
    B->>S: GET / (bundled frontend, page marked as web)
    Note over B: webBridge.ts installs __TAURI_INTERNALS__<br/>(mockIPC + mockWindows from @tauri-apps/api)
    B->>S: POST /__web/ipc {cmd, args} + x-unboundslate-web
    S->>R: Webview::on_message(InvokeRequest, app page URL, invoke key)
    R->>C: the same command as in the desktop app (ACL of the main window)
    C-->>S: result or error
    S-->>B: JSON (error → rejected promise, as in the app)
    C-->>S: app.emit("vault-event", …) via listen_any
    S-->>B: SSE /__web/events → local event listeners
    B->>S: GET /__web/asset?path=… (images, PDFs, audio; byte ranges)
```

- **Same code path.** Every call goes through Tauri's own IPC router, so commands, argument handling, capability checks, the vault write lock, the agent journal and undo are exactly those of the desktop app. Nothing is re-implemented for the browser.
- **One copy of the UI.** The native windows still exist (the router needs the main webview) but are hidden and navigated to `about:blank`, so no second copy of the page autosaves or syncs in parallel; the 3-second "show the window anyway" fallback and the global quick-capture shortcut are skipped in serve mode, and on macOS the process has no Dock icon.
- **Answered in the page.** Window commands (`plugin:window|…`, `plugin:webview|…`) have no window to act on: show/hide/theme are no-ops, full screen uses the browser's Fullscreen API, and opening another window (presenter view, workshop wall) says it needs the desktop app. The server refuses these commands too.
- **Files.** `convertFileSrc` points to `/__web/asset`, which serves a file only if its canonical path (symlinks resolved) is inside the open vault, with single byte-range support for audio and PDFs.
- **Security.** Bound to `127.0.0.1`; the `Host` header must name this server (DNS rebinding); a random 64-hex-digit session key, printed in the terminal as part of the link, is exchanged once for an `HttpOnly; SameSite=Strict` cookie that every request needs (compared in constant time); IPC calls also need the `x-unboundslate-web` header (a cross-site page cannot send it without a CORS preflight, which is never granted) and, when the browser sends one, a same-origin `Origin`. Pages carry a strict CSP, `X-Frame-Options: DENY`, `nosniff` and `no-referrer`.

Verified on a copy of the fictional demo vault (debug build): the server refuses no cookie (401), a foreign `Host` (403), a wrong key (401), IPC without the header or with a foreign `Origin` (403), files outside the vault (404) and window commands (400); `get_app_info`, `search_nodes` and `create_note` work; an external edit of a note reaches the browser as `vault-event` over SSE; Today, Knowledge, Work, Canvas, Calendar and Agents render with the vault's data in WebKit and Chrome at 1440 × 900. Tests: `app_web.rs` (options, host, cookie, refused commands, ranges, vault containment, page marker), `src/lib/webBridge.test.ts` (local answers, asset URLs, off without the marker).

## Watch out for

- **Intel Macs have no on-device semantic model.** ONNX Runtime (`ort-sys`, used by the `semantic` feature) ships no prebuilt binaries for `x86_64-apple-darwin`; the first release run failed there with "no prebuilt binaries available". The Intel build therefore uses `--no-default-features`: full-text search and the word-hashing fallback for "related by meaning" work, the app reports the semantic model as not available (`available: false`; an install attempt answers "this build has no semantic model"). `cargo clippy --no-default-features --all-targets` is clean.
- **Built, not yet installed elsewhere.** The workflow builds all three targets on GitHub (first complete run 1 Dec 2026). The first runs also found: no prebuilt ONNX Runtime for Intel (see above); unsigned x86_64 helper binaries, which `codesign` refuses inside an ad-hoc signed bundle (fixed with `CARGO_TARGET_X86_64_APPLE_DARWIN_RUSTFLAGS=-C link-arg=-Wl,-adhoc_codesign`, verified locally: `Signature=adhoc` instead of "not signed at all"); GitHub sometimes has no free macOS runner for 15 minutes or times out an upload, then **Re-run failed jobs** is enough. The downloads have not been installed on another Mac or a PC; the Windows build has never run on a PC ([platforms.md](platforms.md)).
- **A draft without installers.** The first 0.2.0 run (5 Dec 2026) went green but attached only the CLI zips. The draft job had looked the new release up in the release list right after creating it, the list did not show it yet, and with an empty `releaseId` tauri-action skips every upload ("No releaseId or tagName provided, skipping all uploads") without failing. The job now takes the id from the create call's answer and fails if it has none. If a draft lacks the `.dmg` or `.msi` files, check that line in the build log; running the workflow again reuses the draft.
- **tauri-action also uploads** `UnboundSlate_<arch>.app.tar.gz` (an archive of the app, used by Tauri's updater). Without an updater it is redundant but harmless.
- **No updater.** Users download new versions by hand. Tauri's updater needs its own signing key pair (`TAURI_SIGNING_PRIVATE_KEY`), independent of Apple; a later step.
- **Unsigned forever?** Ad-hoc signing does not survive macOS policy changes for certain; if Apple tightens Gatekeeper for ad-hoc apps, a Developer ID becomes necessary. The macOS keychain identifies the app by its signature: an ad-hoc signature changes with every build, so macOS may ask again for access to stored secrets (GitHub token, sync key) after an update.
- **The CLI zip is quarantined too** on macOS; the release notes give the `xattr` line. The Intel binary has no signature at all (the linker ad-hoc signs only arm64).
- **Browser mode and the desktop app at the same time** on the same vault: both run background loops (sync, Git sync, calendar) and both write `config.json`. The vault write lock keeps files consistent, but run one or the other. `serve --vault` makes that vault the last-used one, as choosing it in the app would.
- **Browser mode limits:** no presenter window or workshop wall, no global quick capture, native file dialogs open on the same computer (the server is local by design), extensions run as in the app only where they do not need a second window. Remote access (another device on the network) is deliberately not possible.
- **Licence report.** AGPL binaries ship `LICENSE` and `NOTICE`; a generated full third-party licence report (`cargo about`, `license-checker`) is still missing ([parity: Open-source readiness](parity.md#non-functional-requirements)).

## Sources

- Tauri v2 documentation, macOS code signing, section on ad-hoc signing (`signingIdentity: "-"`): https://v2.tauri.app/distribute/sign/macos/
- Tauri v2 documentation, GitHub pipeline with `tauri-action`: https://v2.tauri.app/distribute/pipelines/github/ and https://github.com/tauri-apps/tauri-action
- Tauri v2 source, `Webview::on_message` and `AppHandle::invoke_key` (tauri 2.12.7, `src/webview/mod.rs`, `src/app.rs`), and the JS mocks `mockIPC` / `mockWindows` (`@tauri-apps/api/mocks`), read locally in the installed crates and packages.
- Apple support, "Open a Mac app from an unknown developer": https://support.apple.com/guide/mac-help/mh40616/mac
- The links are the reference pages the design is based on; they were not re-fetched during this session.
