# Onboarding, vault management and cloud-synced folders

Code: `src/screens/Onboarding.tsx`, `src/guide/` (welcome guide), `src/screens/VaultSettings.tsx`, `src/lib/vaults.ts` (UI), `src-tauri/src/app_onboarding.rs` (commands), `src-tauri/src/core/cloud.rs` (cloud detection, local state directory, health), `src-tauri/src/core/starter.rs` (new empty vault), `Vault::open_in` in `core/vault.rs`. Shared files carry `--- onboarding ---` markers.

## Before

On first launch the app silently wrote a fictional demo vault ("Slatehouse Labs", clients Acme and Globex) into `~/Library/Application Support/dev.unboundslate.desktop/Demo Vault` and opened it. A configured vault that had disappeared (renamed, on an unplugged drive) was replaced by the demo the same way, and the headless MCP server fell back to writing the demo too. Another folder could only be opened through the hidden ⌘K commands `open vault` and `demo`; there was no way to start from an empty vault, no list of recent vaults and no way to see where a vault lived.

The index (`index.sqlite` with its `-wal`/`-shm` files) and the cross-process `write.lock` always lived in `<vault>/.unboundslate/`. That was the reason for the advice in [sync.md](sync.md) not to put a vault into iCloud Drive or Dropbox: a sync client copies a live SQLite database file by file, so another Mac receives a torn database, and two Macs fight over one lock file. Conflict copies (`Note (1).md`) and online-only files were invisible, and reading an online-only file could block a scan until the provider had downloaded it.

## Now

### First launch

```mermaid
flowchart TD
    launch["App start"] --> cfg{"vault_path in config.json<br/>and the folder exists?"}
    cfg -- yes --> app["Open it (as before)"]
    cfg -- "no (fresh install, or the folder is gone)" --> ph["Empty in-memory placeholder<br/>no watcher, no MCP server yet"]
    ph --> where["Step 1 · Where should your files live?"]
    where -- "New empty vault" --> new["Name + location<br/>Documents · iCloud Drive · Google Drive (each account)<br/>OneDrive · Dropbox · Choose folder…"]
    where -- "Open an existing folder" --> pick["Native folder dialog → what is in it<br/>(counts, Obsidian?, sync provider, online-only files)"]
    where -- "Try with sample data" --> demo["Demo vault in the app folder<br/>(fictional, labelled)"]
    new --> create["create_vault: folder + Start here.md"]
    pick --> open["open_vault"] --> conv["Step 2 · Conventions<br/>detect → Apply or Skip"]
    create --> extras
    demo --> extras
    conv --> extras["Step 3 · Optional<br/>appearance · agent command · Sync with GitHub…"]
    extras --> done["Start (new vault: opens Start here)"]
```

- **Shown when no vault is configured**, or when the configured folder is missing (then step 1 says so in amber). The demo is never written without being asked for; `unboundslate-mcp` without `--vault` and without a chosen vault now exits with "No vault chosen yet …" (`--demo` still writes it on request).
- **Until a vault is chosen** the shared vault is an empty in-memory placeholder (`<config>/no-vault`, nothing written into it); the file watcher and the MCP server start with the first real vault (`activate_vault` → `start_mcp`, once per process).
- **Step 1, new empty vault.** Name (default "UnboundSlate") and location. Suggestions come from `cloud::suggest_locations`, which only reads directory names: `~/Documents`; `~/Library/Mobile Documents/com~apple~CloudDocs` (iCloud Drive); every `~/Library/CloudStorage/GoogleDrive-<account>` with its own "my files" folder detected by name (My Drive, Meine Ablage, Mon Drive, Mi unidad … or else the first folder that is not Shared drives / Other computers); every `OneDrive-<account>`; `Dropbox*` and `~/Dropbox`; other File Provider apps by folder name. Each row shows provider · account (long e-mail addresses are cut after the @, the full path is under it) and one line such as "Synced by Google Drive to your other devices." **Choose folder…** opens the native dialog and detects the provider of the chosen folder. "Creates ~/…/My Drive/UnboundSlate" previews the result. An existing non-empty folder of that name is refused, so nothing is ever overwritten.
- **Starter content (decision):** one note, `Start here.md`, that explains pages, folders, tasks, boards, `.unboundslate/`, syncing and agents, and says it can be deleted. No sample clients, no folders imposed: an empty vault would leave a first-time user with four empty screens, fictional content would have to be deleted again.
- **Step 1, existing folder.** The folder dialog opens right away; before anything is opened the step shows what is in it (Markdown files, other files, folders, Obsidian vault or opened before, sync provider, files that are online only). Opening it changes no note; the only addition is the hidden `.unboundslate/` folder for the app's own settings.
- **Step 2, conventions** (existing folders only): the same scan as Settings → Conventions (`detect_conventions`): evidence, the effect ("12 clients, 214 notes with a client, 91 checkbox tasks …") and the client names. **Apply conventions** writes `.unboundslate/conventions.json` (no note is changed); **Skip, use the defaults** goes on. A folder whose conventions were confirmed before skips the step.
- **Step 3, optional:** appearance (Dark · Light · Match macOS, applied at once), the Claude Code command for this vault with Copy, and where the vault syncs plus **Sync with GitHub…**, which ends the onboarding in Settings → Sync (where the Git sync is set up).
- **Keyboard:** the heading takes focus on every step; Tab enters a choice list at the selected row, ↑/↓ move within it (roving tabindex, so it works in WebKit without "Keyboard navigation"), Enter in the name field creates the vault, Esc goes back while no vault has been opened (and closes the flow when it was started from Settings). Shell shortcuts (⌘K, ⌘1–5 …) are off while it is shown.
- **Design:** v3 rules from [ui-shell.md](ui-shell.md): hairline rows, an inset Bone bar on the selected row, Geist light headline without a greeting, one Bone primary button per step in a footer, no cards or pills. The top line lists the steps of the chosen path. Works in dark and light.

### Settings → Vault and Vault health

- **Vault** (first tab): the open folder with **Show in Finder**; the detected sync provider and the index and lock location; **Open another folder…** and **New vault…** (the onboarding steps, Esc returns), **Open sample data**; **Recent vaults** (at most 10, newest first, kept in `config.json` on this Mac) with provider, "Not found" for missing folders, **Open** and **Remove** (removes the entry only). Every switch resets the UI as before (open page, canvas, selection, Undo, history, recent pages, client scope: `afterVaultSwitch` in `src/lib/vaults.ts`). ⌘K `open vault`, `new vault` and `demo` / `sample data` lead into the same flow.
- **Vault health** additionally lists **possible sync conflicts** (with the probable original and why), **not downloaded yet** files, **leftover temp files** of an interrupted save and where the index and lock are. Nothing is deleted by the app; each list says what to do in Finder.
- While the sample data is open, the top bar shows "Sample data · fictional" (opens Settings → Vault).

### Cloud-synced folders: what stays local

```mermaid
flowchart LR
    subgraph vault["Vault folder in Google Drive / iCloud / OneDrive / Dropbox (syncs)"]
        notes["Notes, boards, PDFs"]
        meta[".unboundslate/<br/>conventions.json · folds.json · automations.json<br/>agent-log.jsonl · trash/ · SYNC-NOTE.txt · .gitignore"]
    end
    subgraph cache["~/Library/Caches/dev.unboundslate.desktop/vaults/&lt;name&gt;-&lt;hash&gt;/ (this Mac only)"]
        idx["index.sqlite · -wal · -shm"]
        lock["write.lock"]
        owner["vault-path.txt"]
    end
    app["Desktop app"] --> idx & lock
    mcp["unboundslate-mcp<br/>(same folder → same hash)"] --> idx & lock
    app & mcp --> notes & meta
```

- **Detection** (`cloud::detect`): by path, `…/Library/CloudStorage/<Provider>-<account>/…` (Google Drive, OneDrive, Dropbox, Box, any other File Provider app) and `…/Library/Mobile Documents/…` (iCloud Drive, also app containers such as Obsidian's); `~/Dropbox`; and network volumes by file system (`statfs` without `MNT_LOCAL`: SMB, AFP, NFS, WebDAV). It works for a folder that does not exist yet (the nearest existing parent decides). `$UNBOUNDSLATE_CLOUD_HOME` replaces `$HOME` for the suggestions and `~/Dropbox`, so tests and acceptance runs use synthetic folders.
- **State directory** (`cloud::state_dir_for`): for a detected location the index and `write.lock` go to `<cache>/vaults/<folder name>-<first 16 hex of SHA-256 of the canonical vault path>`; `<cache>` is `$UNBOUNDSLATE_CACHE_DIR`, else `~/Library/Caches/dev.unboundslate.desktop`. App and headless MCP server compute it the same way from the same folder, so they share index and lock as before. New ordinary folders also use this device cache, including folders mirrored by a sync client. Previously opened local folders with a legacy index or lock retain their layout. The selected location appears in Vault settings.
- **Moving into a cloud folder:** a vault that already has an index in `.unboundslate/` gets it moved (rename) into the cache on the next open, so it is neither synced nor rebuilt (`cloud::migrate_index`).
- **User data stays in the vault** and syncs: conventions, folds, automations, agent log, trash. `.unboundslate/SYNC-NOTE.txt` explains this to anyone who looks into the folder; `.unboundslate/.gitignore` (unchanged, `*`) keeps all of it out of Git; when the GitHub sync is set up (Settings → Sync → GitHub, [sync.md](sync.md#github-the-vault-as-a-git-repository)) it becomes an allow-list that commits conventions, folds, automations and the agent log and keeps everything else (including `SYNC-NOTE.txt`) out.
- **Online-only files** (File Provider "dataless" files, `SF_DATALESS`; iCloud `.Name.md.icloud` placeholders): the indexer checks the flag with `stat` before reading and skips such a file (it keeps its last index entry), so a scan never waits for a download. Placeholders are dot files and were already ignored. Both are listed as "not downloaded yet".
- **Conflict copies** (`cloud::conflict_stem`): "named as a conflict copy" (`… (Alex's conflicted copy 2026-11-26).md`, `(Konfliktkopie …)`, `(conflict …)`, also without the original next to it); numbered copies `Note (1).md`, `Note 2.md` (iCloud, Google Drive) and this Mac's name appended `Note-MacBook-Pro.md` (OneDrive), the last two only when the original exists in the same folder. `.canvas.json` and `.annotations.json` are compared as one extension.
- **Atomic writes in File Provider folders:** the temp file of every save is a hidden file next to the target (`.<name>.us-<pid>-<thread>-<n>.tmp`), so the final `rename` stays inside one folder and one File Provider domain, the indexer and watcher ignore it (dot file), and sync clients see a short-lived hidden file followed by a rename of the real one. A temp file is only left behind by a crash; Vault health lists it.

### Commands

| Command | Purpose |
| --- | --- |
| `onboarding_locations` | Suggestions for a new vault (directory names only) |
| `inspect_folder(path)` | Counts, Obsidian / opened before, provider, online-only files; reads no file content |
| `detect_location(path)` | Provider of a folder chosen in the dialog |
| `create_vault(parent, name)` | Folder + `Start here.md`, then open it |
| `recent_vaults`, `forget_recent_vault(path)` | Recent list with existence and provider; remove an entry |
| `reveal_vault(path?)` | Show the open or a recent vault in Finder (other paths are refused) |
| `cloud_health` | Conflict copies, online-only files, temp files, state directory |
| `get_app_info` | now also `needs_onboarding`, `missing_vault`, `location`, `state_dir` |

### How to try it

```bash
# Fresh install without touching your own config, with a fake Google Drive:
S=/tmp/us-try; mkdir -p "$S/home/Documents" "$S/home/Library/CloudStorage/GoogleDrive-me@example.com/My Drive"
UNBOUNDSLATE_CONFIG_DIR=$S/config UNBOUNDSLATE_CACHE_DIR=$S/cache UNBOUNDSLATE_CLOUD_HOME=$S/home npm run tauri dev

# Browser preview (mocked bridge):
npm run dev   # http://localhost:1420/preview.html?screen=onboarding  (&step=new|open|conventions|extras, &theme=light,
              #   &clouds=none, &missing=1, &conventions=off) and ?screen=settings&tab=vault&loc=gdrive|local
```

### Workshop and MCP smoke test

Run the repeatable vault and MCP check from the repository root:

```sh
cargo test --locked --manifest-path src-tauri/Cargo.toml --test workshop_smoke
```

The test creates a synthetic workshop board, generates a linked task through the local MCP executable, updates the task through the vault engine used by Work, and reopens the vault to read the result. It compares the task, board and audit-log bytes before and after an MCP dry run, then applies and undoes the task edit.

For the native UI check, use isolated configuration and cache. In PowerShell, start the Windows developer build from the project root:

```powershell
$smokeRoot = Join-Path ([IO.Path]::GetTempPath()) ("unboundslate-smoke-" + [guid]::NewGuid())
$env:UNBOUNDSLATE_CONFIG_DIR = Join-Path $smokeRoot 'config'
$env:UNBOUNDSLATE_CACHE_DIR = Join-Path $smokeRoot 'cache'
$env:UNBOUNDSLATE_CLOUD_HOME = Join-Path $smokeRoot 'home'
New-Item -ItemType Directory -Path (Join-Path $env:UNBOUNDSLATE_CLOUD_HOME 'Documents') -Force | Out-Null
npm run tauri dev
```

Create a disposable vault, add a sticky named “Schedule a pilot” to a board, and choose **Arrange → Synthesize → Backlog**. Review and apply the result, move the task to Done in **Work**, then quit and reopen the app with the same environment. Confirm the completed status and follow the board’s link back to the task. Remove the temporary test folder after stopping the developer build.

### Verification (November 2026)

- Rust tests: `core::cloud` (provider detection, stable cache folder, suggestions are read-only and find "Meine Ablage", conflict names, health walk, index migration, temp files hidden and ignored) and `core::starter` (one note, refuses non-empty folders, a vault in a fake `GoogleDrive-x/My Drive` keeps `index.sqlite`, WAL/SHM and `write.lock` in the cache and its folds in the vault, a local vault keeps the old layout).
- Debug build with a fresh `UNBOUNDSLATE_CONFIG_DIR`: no demo vault written, no MCP server listening, `vault_path: null`. With a vault in a fake Google Drive folder: `.unboundslate/` in the vault holds only `.gitignore`, `SYNC-NOTE.txt` and later `agent-log.jsonl`; the index, WAL/SHM and `write.lock` are in `<cache>/vaults/Slate-<hash>/`; `unboundslate-mcp --vault` on the same folder used the same directory for an agent write; the `.icloud` placeholder was not indexed.
- Onboarding, Settings → Vault and Vault health rendered in Playwright WebKit (dark and light, 1440 and 1024 px) and walked by keyboard.

### Welcome guide

**Before.** After the setup the app opened straight into Today. Where the vault, the index and the app settings lived, how to bring an Obsidian vault over, how the three sync options differ and what the workspaces do was spread over the docs, and nothing told a user what an update changed. The interface was English only.

**Now.** A short full-window guide in English and German, in the layout of the setup (hairlines, one bright action, no cards):

| Step | What it explains | Actions |
| --- | --- | --- |
| Profile | There is no online account. Name (stored as `display_name` in `config.json` on this device, also the author of stickies, comments and reactions) and the language of the guide. What leaves the computer: only a sync, Google Calendar, a connected agent or the optional search model download the user turns on | Name field, English · Deutsch |
| Your vault | The three places: the vault folder, the device cache (index, write lock) and the app settings, with the real paths of this device; secrets in the Keychain or Credential Manager | Show the vault in Finder / Explorer |
| What goes where | Notes, `.canvas.json` boards, task notes, Kanban columns and views in `.unboundslate/`, agent log and trash; back up hidden files | |
| From Obsidian | Copy first, open the folder with `.obsidian`, run the compatibility check, what stays and what plugins need | Open an Obsidian vault… (the setup's open step) |
| Sync | Cloud folder, GitHub, encrypted sync, one way per vault | Open sync settings |
| Workspaces | Today, Knowledge, Work, Canvas, Calendar, Agents, the command line | Open each; Run the setup again |

```mermaid
flowchart TD
    launch["Shell opens (a vault is open)"] --> seen{"unboundslate.guide.seen<br/>(localStorage, this device)"}
    seen -->|"missing"| tour["Tour: Profile → Your vault → What goes where → From Obsidian → Sync → Workspaces"]
    seen -->|"older release"| news["What's new in 0.2.0"]
    seen -->|"this release"| app["Today"]
    news -->|"Take the tour"| tour
    tour -->|"Start working / Skip / Esc"| mark["seen = 0.2.0"] --> app
    news -->|"Done / Esc"| mark
    bar["Top bar: Guide / Anleitung"] --> tour
    tour -->|"Run the setup again"| setup["Setup (Location step)"]
```

- The language follows the system (German for `de-*`, English otherwise) until the user picks one; the choice is kept in `localStorage` (`unboundslate.guide.lang`). The top bar entry uses the same language.
- The guide writes nothing into the vault. Seen and language live in the webview storage of this device; the name goes through the existing `set_display_name` command.
- `WHATS_NEW_VERSION` and the list in `src/guide/content.ts` are updated with each release that changes the list. Both languages must have the same structure; `src/guide/state.test.ts` checks the shape, the placeholders (`{mod}`, `{keychain}`, `{fileManager}`) and the writing rules.
- Preview: `preview.html?screen=today&guide=tour&guidestep=0..5&lang=de` and `guide=whatsnew`. Without `guide=` the preview never opens it, so other screenshots stay unchanged.

**Watch out for.**

- Only the guide is bilingual. Labels in the rest of the app stay English, so the German text names them as they appear (for example Settings → Sync).
- Clearing the webview storage shows the tour again. A user who updates from 0.1.0 sees the full tour once, not What's new, because 0.1.0 recorded nothing.
- The first-launch path in the native window was checked through the same React code in the preview, not by driving the real window.

**Sources.** None beyond this repository's own docs ([vault-continuity.md](vault-continuity.md), [sync.md](sync.md), [platforms.md](platforms.md)); the wording follows [DESIGN.md](../DESIGN.md#writing-for-the-ui).

## Watch out for

See [Working in an existing Obsidian vault](vault-continuity.md) for the read-only compatibility check, transfer contract and weekly review. The device state directory also holds local version history. Back it up separately to retain those snapshots.

- **Clicking through the real window was not automated:** the native folder dialog and WKWebView cannot be driven by Playwright; the steps were checked in the preview (same React code, mocked bridge) and the Rust side in tests and with the real binaries.
- **One device at a time per note.** Cloud sync clients copy whole files; when two Macs change the same note before syncing, the provider keeps a conflict copy. The app lists them but does not merge them; the encrypted sync in [sync.md](sync.md) merges per line.
- **The index is per Mac.** A second Mac builds its own index from the files on first open (fast for unchanged files on later opens). Deleting the cache rebuilds the index and removes the version snapshots stored alongside it.
- **Online-only files are not searchable** until the provider downloads them. Use "Keep Downloaded" / "Always keep on this device" on the vault folder for full search.
- **Detection is by path and file system.** A sync client that syncs an ordinary folder (for example Syncthing, or Dropbox in a custom location outside `~/Library/CloudStorage`) might not be recognised. Newly opened folders still use the device cache. Settings → Vault shows the index location for an older installation. Network volumes without locks keep the in-process lock and hash checks (see [audit-2026-11.md](audit-2026-11.md)).
- **Numbered names can be real names.** "Chapter 2.md" next to "Chapter.md" is listed as a possible conflict; the list says "possible" and the app never deletes anything.
- **The cache folder name** contains the vault's folder name and a hash of its full path; moving or renaming the vault gives it a new index (rebuilt on open).
- **Recent vaults and the onboarding state** are on this Mac only (`config.json`); the appearance stays in `localStorage`.

## Sources

The implementation relied on prior knowledge of these documents; they were not re-read during this work:

- Apple, File Provider framework (macOS cloud storage under `~/Library/CloudStorage`, dataless files): https://developer.apple.com/documentation/fileprovider
- Apple, `stat(2)` / `chflags(2)` and `<sys/stat.h>` (`SF_DATALESS`), `statfs(2)` (`MNT_LOCAL`): macOS man pages (`man 2 stat`, `man 2 statfs`)
- Google, Drive for desktop on macOS (File Provider, `My Drive` in `~/Library/CloudStorage`): https://support.google.com/drive/answer/12178485
- Microsoft, OneDrive Files On-Demand for Mac: https://support.microsoft.com/office/learn-about-onedrive-files-on-demand-for-mac-529f6d53-e572-4922-a585-e7a318c135f0
- Dropbox, conflicted copies: https://help.dropbox.com/organize/conflicted-copy ; Dropbox on macOS File Provider: https://help.dropbox.com/installs/macos-support-for-expected-changes
- SQLite, "SQLite Over a Network, Caveats and Considerations": https://www.sqlite.org/useovernet.html ; "How To Corrupt An SQLite Database File" (file copying, broken locks): https://www.sqlite.org/howtocorrupt.html
- Tauri v2 dialog plugin: https://v2.tauri.app/plugin/dialog/
- No studies or YouTube videos were used.
