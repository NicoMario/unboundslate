# Platforms: macOS and Windows

*November 2026.* UnboundSlate targets macOS 11+ and Windows 10/11 (x64). This page lists every place where the two differ, what the app does on each, and how far each part is verified. Code: `src-tauri/src/core/platform.rs` (folders, file names, file replacement, links, capabilities), `src-tauri/src/core/cloud_windows.rs` (cloud folders on Windows), `src-tauri/src/app_platform.rs` (the `platform_info` command), `src/lib/platform.ts` (modifier keys and shortcut labels), `src/screens/PlatformInfo.tsx` (Settings → Vault health → This computer), `src-tauri/tauri.windows.conf.json` (Windows bundle), `.github/workflows/ci.yml` (macOS and Windows CI). Shared files carry the marker `// --- windows ---`.

## Before

Until 27 Nov 2026 UnboundSlate was built and tested on macOS only, because development happened on Macs and the first users were Mac users. The Rust core and the React UI were mostly portable already (Tauri v2, no Objective-C outside OCR), but a number of macOS assumptions were spread through the code:

- **Folders:** config and cache paths were built from `$HOME` plus `Library/…`; on Windows `HOME` is usually unset, so everything would have landed in `.\.config` of the working directory.
- **Secrets:** the `keyring` crate was compiled with `apple-native` only. On Windows that silently selects keyring's in-memory mock: GitHub tokens, Google refresh tokens and sync keys would have been lost at every restart.
- **Paths:** `std::fs::canonicalize` returns `\\?\C:\…` on Windows. Every vault-relative path is joined with `/`, which a `\\?\` path takes literally, and the symlink containment check compared the two spellings, so every write would have been refused as "outside the vault".
- **Shell-outs:** `open`, `open -R` (Finder), `scutil`, `id -F` and Homebrew paths for `git` and `gh`; reveal-in-Finder was a no-op elsewhere; every `git` call of the GUI app would have flashed a console window.
- **Cloud folders:** only `~/Library/CloudStorage`, `~/Library/Mobile Documents` and `~/Dropbox` were recognised, so the index of a vault in OneDrive on Windows would have been written into the synced folder.
- **Shortcuts:** ⌘ ⌥ ⇧ glyphs in about 100 labels; a handful of handlers checked `metaKey` only; the stage shortcut ⌃⌘F and the quick-capture shortcut ⌥Space do not exist or collide on Windows (Alt+Space opens every window's system menu).
- **Window:** the top bar reserved 92 px for the macOS traffic lights; the app menu (needed on macOS for ⌘W) would show as a File/Edit menu bar inside the window on Windows.
- **Bundle and CI:** bundle targets `app` and `dmg` only; no CI at all.

## Now

### Inventory and decisions

| # | Dependency | Where | Decision on Windows |
|---|---|---|---|
| 1 | Config folder (`config.json`, agent scopes) | `config.rs` → `platform::config_dir_with` | `%APPDATA%\dev.unboundslate.desktop` (Roaming, the folder Tauri's `app_config_dir` uses); `UNBOUNDSLATE_CONFIG_DIR` still wins |
| 2 | Cache folder (index and write lock of synced vaults) | `cloud.rs::cache_base` → `platform::cache_dir_with` | `%LOCALAPPDATA%\dev.unboundslate.desktop\cache` (never roams); `UNBOUNDSLATE_CACHE_DIR` still wins |
| 3 | Home folder | `platform::home_dir` | `%USERPROFILE%`, else `%HOMEDRIVE%%HOMEPATH%`, else `HOME` |
| 4 | Secrets (GitHub token, Google tokens, sync key and passwords) | `keyring` features | `apple-native` + `windows-native`: Windows Credential Manager. Linux still gets keyring's mock store (out of scope) |
| 5 | OCR (Apple Vision via `objc2-vision`) | `core/ocr.rs`, macOS-only dependency | No recognizer on Windows: nothing is recognised, nothing fails. `get_schema → platform.ocr.available = false` with a note, and Settings → This computer says "Not available". `Windows.Media.Ocr` is the planned engine (see Watch out for) |
| 6 | Canonical paths | vault open, containment check, watcher, importers, MCP `add_asset` | `dunce::canonicalize` (no `\\?\` where not needed); `abs_path` joins component by component |
| 7 | Vault-relative paths | `Vault::rel_path`, index | Always `/` (unchanged); a new path containing `\` is refused |
| 8 | New file names | `Vault::writable_path` → `platform::check_new_path`; `slugify`, `file_safe`, template file names → `portable_stem` | Only components that do not exist yet are checked, on every OS (vaults move between Macs and PCs): no `< > : " / \ \| ? *` or control characters, no trailing dot or space, no `CON PRN AUX NUL COM1–9 LPT1–9` (also with an extension), at most 255 UTF-16 units, no sibling that differs only in case. Titles are made portable (`Q3: plan?` → `Q3 plan`, `Con` → `Con_`); raw paths from agents are refused with a reason. Existing files with other names stay readable and writable |
| 9 | CRLF | every write path | Bytes are written as given; a test round-trips a CRLF note through index, editor save and `write_file` |
| 10 | Atomic save (temp file + rename) | `writelock::atomic_write` and 9 other temp-file renames → `platform::replace_file` | `std::fs::rename` replaces an existing file on Windows too; when another program holds the target (antivirus, indexer, sync client), errors 5/32/33 are retried 7 times over about 1.3 s, then reported. macOS never retries |
| 11 | Write lock | `File::try_lock` (std) | `LockFileEx` on Windows; the lock file is never read, so the mandatory byte-range lock does not matter |
| 12 | Cloud folders | `cloud.rs` + `cloud_windows.rs` | OneDrive (`%OneDrive%`, `%OneDriveConsumer%`, `%OneDriveCommercial%`, `~\OneDrive`, `~\OneDrive - <Org>`), Google Drive for desktop (`<letter>:\My Drive` in 15 languages, `Shared drives`, mirror `~\My Drive`), Dropbox (`~\Dropbox`, `~\Dropbox (<Team>)`, `info.json` in `%APPDATA%` / `%LOCALAPPDATA%`), iCloud for Windows (`~\iCloudDrive`), Box (`~\Box`), UNC shares as network. Case-insensitive, `\\?\`-aware |
| 13 | Online-only files | `cloud::is_dataless` | File attributes `OFFLINE`, `RECALL_ON_OPEN`, `RECALL_ON_DATA_ACCESS` (OneDrive Files On-Demand) |
| 14 | Device name for OneDrive conflict copies | `cloud::device_names` | `%COMPUTERNAME%` |
| 15 | Reveal in Finder | `app_editor.rs`, `app_onboarding.rs` → `platform::reveal` | `explorer /select,"<path>"` (raw argument, no console). Before: no-op outside macOS |
| 16 | Open a link (OAuth, GitHub device flow, repository) | `app_calendar.rs`, `app_gitsync.rs` → `platform::open_url` | `rundll32 url.dll,FileProtocolHandler <url>`: no shell, so `&` in OAuth URLs is safe; only `http(s)` |
| 17 | `git` / `gh` | `gitsync/git.rs`, `gitsync/github.rs`, `sync/git.rs` | Git for Windows (`C:\Program Files\Git\cmd\git.exe` or `PATH`), GitHub CLI default folder; every child process gets `CREATE_NO_WINDOW` |
| 18 | `~/` in a folder-backend path | `sync/backend.rs::expand_home` | `%USERPROFILE%` |
| 19 | Symlinks | containment check | Unchanged rules; creating symlinks needs Developer Mode on Windows, so symlink tests stay `cfg(unix)` |
| 20 | App menu | `app_editor.rs::with_app_menu` | macOS only. Windows has no menu bar in the window; the page closes the note tab on Ctrl+W itself (`App.tsx`) |
| 21 | Global quick-capture shortcut | `app.rs::register_capture_shortcut` | macOS ⌥Space, Windows **Ctrl+Alt+Space** (Alt+Space is the system window menu) |
| 22 | Window chrome | `tauri.conf.json` `titleBarStyle: Overlay`, `hiddenTitle` | Ignored by Tauri on Windows (native title bar); the top bar's 92 px traffic-light inset becomes 48 px (`titleBarInset`) |
| 23 | Full-screen stage | `BoardEditor.tsx` ⌃⌘F | F11 on Windows; Esc leaves on both |
| 24 | Shortcut labels | ~100 strings in 32 files | Written once in macOS notation and passed through `kbd()`: `⇧⌘Z` → `Ctrl+Shift+Z`, `⌥-drag` → `Alt-drag`, `⌘⏎` → `Ctrl+Enter`. Plain `⏎` / `Esc` hints stay as they are |
| 25 | `metaKey`-only handlers | Presenter ⌘⏎, page tree ⌘⌫, Work board ⌘-click, hover preview ⌘ | `metaKey \|\| ctrlKey` (or `Control`). TipTap's `Mod-` bindings were already platform-aware |
| 26 | Pinch zoom | `board/engine/input.ts` | WebKit `gesture*` events are used only when `GestureEvent` exists; Windows precision touchpads send ctrl+wheel, which the same code already handles |
| 27 | WebKit-only CSS | `styles.css`, `pdf/textLayer.css` | `::-webkit-scrollbar` works in WebView2 (Chromium); `-webkit-font-smoothing` is a no-op there; `user-select` has its standard form. Fonts are bundled (`@fontsource`) |
| 28 | Asset URLs | `api.ts::assetUrl` → `joinVaultFile` | `C:\Vault\assets\x.png` with `\` on Windows; the CSP already allows `http://asset.localhost`, the form WebView2 uses |
| 29 | Bundle | `tauri.windows.conf.json` (merged by Tauri on Windows) | NSIS (per-user install) and MSI; WebView2 `downloadBootstrapper` (silent); icons: `icons/icon.ico` (6 sizes) already existed |
| 30 | Scripts | `scripts/` | `gen-fixtures.mjs` and `render-icon.mjs` are Node and now portable (`fileURLToPath`, `.exe`); `gitsync-e2e.sh` is one `cargo test` line (run it directly on Windows); `bench/bench.sh` and `bench/run_bench.py` (`ps`, `footprint`) are macOS/Linux tools |
| 31 | Checkout | `.gitattributes` `* -text` | Git for Windows' `core.autocrlf=true` would otherwise turn fixtures to CRLF (and the two CRLF `.ics` fixtures must stay CRLF) |

### How the pieces fit

```mermaid
flowchart LR
  subgraph UI["Page (WebKit on macOS, WebView2 on Windows)"]
    P["lib/platform.ts<br/>isMac · kbd() · titleBarInset · joinVaultFile"]
    S["Settings → Vault health<br/>This computer"]
  end
  subgraph Core["Rust core"]
    PL["core/platform.rs<br/>folders · names · replace_file · reveal · open_url · capabilities"]
    CW["core/cloud_windows.rs<br/>OneDrive · Google Drive · Dropbox · iCloud · UNC"]
    C["core/cloud.rs<br/>macOS rules · state dir · health"]
    V["core/vault.rs<br/>writable_path → check_new_path"]
    O["core/ocr.rs<br/>Vision (macOS) · none (Windows)"]
  end
  A["Agents (MCP)<br/>get_schema → platform"]
  S -- platform_info --> PL
  P --> S
  V --> PL
  C --> CW
  C --> PL
  O -- recognizer name --> PL
  PL --> A
```

```mermaid
sequenceDiagram
  participant E as Editor / agent
  participant V as Vault::write_file
  participant P as platform
  participant FS as File system
  E->>V: write "Clients/Acme/Q3 plan.md"
  V->>P: check_new_path (only parts that do not exist yet)
  P-->>V: ok, or "cannot create … `:` …"
  V->>FS: write .Q3 plan.md.us-<pid>-<thread>-<n>.tmp, fsync
  V->>P: replace_file(tmp, target)
  loop Windows only: target held open (5/32/33), at most 7 pauses, about 1.3 s
    P->>FS: rename (replaces the target)
  end
  P-->>V: ok or the last error
```

### Parity: macOS vs Windows

✅ works and is verified on that platform · ◐ implemented, verified only by unit tests / cross-compilation / CI, or partial · ✗ missing

| Area | macOS | Windows | Notes |
|---|---|---|---|
| Rust core compiles, clippy clean | ✅ | ✅ | Windows: `cargo clippy --target x86_64-pc-windows-msvc --all-targets -- -D warnings` passes from a Mac (recipe below); CI builds natively |
| App runs (Tauri, webview) | ✅ | ◐ | Never started on a Windows machine yet; WebView2 is Chromium, the UI was checked in WebKit with `?platform=windows` |
| Rust and UI tests | ✅ | ◐ | CI matrix runs both on `windows-latest`; first run pending |
| Installer | ◐ | ◐ | macOS `.app`/`.dmg`, Windows NSIS + MSI configured; both unsigned; Windows bundle not built yet |
| Secrets | ✅ Keychain | ◐ Credential Manager | Same `keyring` API, `windows-native` feature; not exercised on a device. Credential Manager limits a secret to 2,560 bytes (all current secrets are far below) |
| OCR (images, handwriting) | ✅ Apple Vision | ✗ | Capability flag in `get_schema` and Settings; no panic, no error |
| Config / cache folders | ✅ | ◐ | Unit-tested with injected environment |
| Portable new file names, `/` in the vault | ✅ | ✅ | Same rules on both, unit and vault tests on every OS |
| CRLF preserved | ✅ | ✅ | Byte-exact test runs on both |
| Atomic save over a file in use | ✅ | ◐ | Retry logic unit-tested with injected errors; not run against a real lock |
| Cloud folder detection | ✅ | ◐ | Rules unit-tested with injected Windows paths, environment and `info.json`; mapped network drive letters are not recognised as network |
| Online-only placeholders | ✅ | ◐ | Attribute check unit-tested; not seen on a real OneDrive |
| File watcher | ✅ | ◐ | `notify` uses `ReadDirectoryChangesW`; paths normalised with `dunce` |
| Git sync | ✅ | ◐ | Needs Git for Windows; no console windows; the hook-based interrupted-push test is `cfg(unix)` |
| Reveal in file manager, open links | ✅ | ◐ | Explorer `/select`, `rundll32` |
| Global quick capture | ✅ ⌥Space | ◐ Ctrl+Alt+Space | Not configurable yet on either |
| Shortcut labels and handlers | ✅ | ✅ | `kbd()` unit-tested; screenshots below |
| Window chrome, stage | ✅ | ◐ | Native title bar, F11 for the stage |
| Trackpad pinch / pan | ✅ | ◐ | ctrl+wheel path (shared with mouse zoom) |
| Windows on ARM (arm64) | — | ✗ | Not built, not in CI (all dependencies support `aarch64-pc-windows-msvc`; untested) |

### Building on Windows

Prerequisites (Tauri's list): **Microsoft C++ Build Tools** ("Desktop development with C++"), **WebView2 Runtime** (preinstalled on Windows 11 and current Windows 10), **Rust** via rustup (MSVC toolchain, 1.89+), **Node.js** 20+ (CI uses 22), and **Git for Windows** for Git sync.

```powershell
git clone <this repository>
cd unboundslate
npm install
npm run tauri dev          # development
npm run tauri build        # NSIS and MSI in src-tauri\target\release\bundle\
```

Tests are the same commands as on macOS (`npx tsc --noEmit -p .`, `npm test`, `npm run build`, then `cargo test` and `cargo clippy --all-targets` in `src-tauri`). The Git sync acceptance run is `cargo test --lib core::gitsync -- --nocapture --test-threads=4` (what `scripts/gitsync-e2e.sh` runs).

**Checking the Windows build from a Mac.** `rustup target add x86_64-pc-windows-msvc` (about 200 MB) plus stand-in C tools let `cargo check` / `clippy` type-check all Windows `cfg` code without the MSVC toolchain: point `CC_x86_64_pc_windows_msvc`, `CXX_x86_64_pc_windows_msvc` and `AR_x86_64_pc_windows_msvc` at a script that creates the requested output file empty (`-Fo…`, `-out:…`, `-o …`) and exits 0. The C parts (SQLite, sqlite-vec, ring) are then not really compiled, which is fine for a check and useless for a build; `ort` downloads its Windows binaries. Result on 27 Nov 2026: `cargo clippy --target x86_64-pc-windows-msvc --all-targets -- -D warnings` clean.

### CI

`.github/workflows/ci.yml` runs on pull requests, pushes to `main` and merge queue runs. Cheap Linux stages (preflight, frontend, supply chain) come first; then the **Desktop (macOS)** and **Desktop (Windows)** jobs (no `fail-fast`, so one OS failing does not hide the other) download the built `dist/`, run Vitest on that OS, and run `cargo clippy --locked --all-targets -- -D warnings` and `cargo test --locked` on the Rust version pinned in `RUST_TOOLCHAIN`. On Windows the tests run with `TMP`/`TEMP` set to the runner's long temp path, because the default one is an 8.3 short path that canonicalises to a different spelling. A nightly canary runs the newest stable Rust on macOS. Stages, skipping rules and the required check **CI OK**: [contribution pipeline](contribution-pipeline.md#ci-stages). The first runs on 30 Nov 2026 found 14 failing Rust tests on Windows (a Git sync identity bug, path separators in two tests, NTFS alternate data streams, a timing budget), and the next run 7 more (Git for Windows' `autocrlf=true` rewrote synced notes with CRLF); all were fixed. Rust tests run with hostile git settings on every OS: no identity (`user.useConfigOnly`) and `core.autocrlf=true`.

### Screenshots

Taken in the browser preview (WebKit) with `?platform=windows`: Settings → Vault health → This computer, and the board's keyboard sheet with Ctrl/Alt/Shift labels (dark and light, 1024 to 1920 px wide). The macOS rendering is unchanged.

## Watch out for

- **Not run on Windows yet.** Everything Windows-specific is cfg-correct, type-checked with clippy for `x86_64-pc-windows-msvc`, and covered by unit tests that inject Windows paths and environment, but no one has started the app on a PC. Expect the first CI run on `windows-latest` to find tests that assume macOS paths; fix them there.
- **OCR on Windows** is missing. `Windows.Media.Ocr` (via the `windows` crate) is the planned engine: decode with `BitmapDecoder`, `OcrEngine::TryCreateFromUserProfileLanguages`, `RecognizeAsync`. It was not written blind because it needs a WinRT apartment on the worker thread, a supported bitmap format and the user's OCR language packs, none of which can be checked from a Mac.
- **Names created on a Mac before this change** with `:` or `?` cannot exist on Windows at all: a sync client renames or skips them on the PC. Settings → Vault health does not list them yet.
- **Paths longer than 260 characters:** Rust handles them, but Explorer, Obsidian and some sync clients do not unless long paths are enabled. `dunce` keeps the `\\?\` prefix for such paths; `abs_path` joins component by component so `/` still works below it.
- **Case:** a new file whose name differs only in case from a sibling is refused. Two such files that already exist (created on Linux) are both indexed, but only one survives a sync to Windows or macOS.
- **Credential Manager** stores at most 2,560 bytes per secret and is per Windows user; roaming profiles may copy it to other PCs.
- **Ctrl+Alt+Space** is AltGr+Space on keyboards with AltGr (German, French); if another program owns it the app logs a warning and quick capture stays reachable via Ctrl+K "quick capture".
- **WebView2 browser shortcuts** (Ctrl+P print, Ctrl+F find, Ctrl+G) are suppressed only where the page calls `preventDefault`, which the app's own shortcuts do.
- **Mapped network drives** (`Z:\` to a share) are treated as local; only UNC paths count as network.
- **Linux** compiles (same code paths as "other"), but secrets fall back to keyring's mock store and nothing is tested there.

## Sources

- Microsoft, *Naming Files, Paths, and Namespaces* (invalid characters, reserved names, trailing dots and spaces, MAX_PATH): https://learn.microsoft.com/en-us/windows/win32/fileio/naming-a-file
- Microsoft, *MoveFileExW* (`MOVEFILE_REPLACE_EXISTING`): https://learn.microsoft.com/en-us/windows/win32/api/winbase/nf-winbase-movefileexw
- Rust standard library, `std::fs::rename` (replaces the target on Windows): https://doc.rust-lang.org/std/fs/fn.rename.html
- Microsoft, *File Attribute Constants* (`FILE_ATTRIBUTE_OFFLINE`, `RECALL_ON_OPEN`, `RECALL_ON_DATA_ACCESS`): https://learn.microsoft.com/en-us/windows/win32/fileio/file-attribute-constants
- Microsoft, *Process Creation Flags* (`CREATE_NO_WINDOW`): https://learn.microsoft.com/en-us/windows/win32/procthread/process-creation-flags
- Microsoft, *CREDENTIALW structure* (2,560-byte secret limit): https://learn.microsoft.com/en-us/windows/win32/api/wincred/ns-wincred-credentialw
- Microsoft, *OcrEngine class* (`Windows.Media.Ocr`): https://learn.microsoft.com/en-us/uwp/api/windows.media.ocr.ocrengine
- `keyring` crate (platform features): https://docs.rs/keyring
- `dunce` crate (canonicalize without `\\?\`): https://docs.rs/dunce
- Dropbox Help, *Locate the Dropbox folder programmatically* (`info.json`): https://help.dropbox.com/installs/locate-dropbox-folder
- Google, *Use Google Drive for desktop* (virtual drive, mirror mode): https://support.google.com/a/answer/7491144
- Tauri, *Prerequisites* (Windows: C++ Build Tools, WebView2, Rust): https://v2.tauri.app/start/prerequisites/
- Tauri, *Windows Installer* (NSIS, MSI, WebView2 install modes): https://v2.tauri.app/distribute/windows-installer/
- Tauri, *Configuration Files* (platform-specific `tauri.windows.conf.json`): https://v2.tauri.app/develop/configuration-files/
- Git, *gitattributes* (`-text`): https://git-scm.com/docs/gitattributes
- GitHub, *runner-images* (Windows and macOS runners, preinstalled Git): https://github.com/actions/runner-images
