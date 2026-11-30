# Multi-device sync (Phase 8)

End-to-end encrypted sync of a vault between Macs, with conflict-free merging where possible and visible, lossless conflicts where not. For plain, readable Markdown in a GitHub repository with history, see [GitHub: the vault as a Git repository](#github-the-vault-as-a-git-repository) at the end. Code: `src-tauri/src/core/sync/` (engine, merge, crypto, backends), `src-tauri/src/app.rs` (commands and background loop, block `--- sync ---`), `src-tauri/src/mcp/tools.rs` (MCP tools), `src/screens/Sync.tsx` and `src/lib/sync.ts` (UI).

## Before

Until Phase 8 a vault lived on one Mac. The specification (section 1.4 and the non-functional requirements) asks for CRDT-based multi-device sync, backends for an end-to-end encrypted cloud, WebDAV, S3, Git or a self-hosted server, an offline queue with conflict-free merging on reconnect, and zero-knowledge encryption (AES-256-GCM or XChaCha20). None of it existed: `docs/parity.md` listed rows 1.4 and "E2E encryption for sync" as missing and "Offline first" as partial ("there is no queue because there is no sync yet"). People who wanted their notes on a second Mac had to put the whole vault folder into iCloud Drive or Dropbox, which syncs files blindly: two edits of the same note produce a "conflicted copy" without merging, the provider can read everything, and the derived index (`.unboundslate/index.sqlite`) would be synced and corrupted along the way. (That last point no longer holds since November 2026: in a vault inside iCloud Drive, Google Drive, OneDrive or Dropbox the index and the write lock live in a cache folder on each Mac; see [onboarding.md](onboarding.md).)

## Now

### What it does

- Every vault file (Markdown, `.canvas.json`, annotation layers, PDFs, images, any other file) is synced; `.unboundslate/` (index, trash, logs, sync state) and other dot folders are not.
- Changes on two devices to different parts of a file are merged: Markdown per line, YAML frontmatter per key, boards per node/edge and field, annotation layers per annotation.
- When two devices change the same thing, both versions are kept and a conflict is listed in the app and for agents. Removed files go to the vault trash, never deleted.
- The store (a folder, WebDAV, S3 or a Git repository) only holds sealed blobs. It never sees a file name, a path or a byte of content.
- Changes made offline wait and go out with the next successful sync. Sync runs every 5 minutes, 20 seconds after you stop editing, and on "Sync now".

### Components

```mermaid
flowchart LR
    subgraph mac["One Mac"]
        vault["Vault files<br/>(source of truth)"]
        state[".unboundslate/sync/<br/>state.json · oplog.jsonl<br/>objects/ (synced versions)"]
        engine["core/sync<br/>scan · merge · apply"]
        crypto["crypto.rs<br/>XChaCha20-Poly1305<br/>HMAC ids · Argon2id"]
        keychain[("macOS Keychain<br/>store key, password")]
        ui["Agents → Sync across devices"]
        mcp["MCP: sync_status,<br/>list_conflicts, resolve_conflict"]
    end
    subgraph store["Sync store (zero knowledge)"]
        header["store.json<br/>salt, key check"]
        manifests["devices/&lt;id&gt;.json<br/>sealed manifests"]
        blobs["blobs/ab/&lt;keyed id&gt;<br/>sealed, padded"]
    end
    vault <--> engine
    engine <--> state
    engine --> crypto
    keychain --> crypto
    crypto <--> backend["SyncBackend<br/>folder · WebDAV · S3 · Git"]
    backend <--> header & manifests & blobs
    ui --> engine
    mcp --> engine
```

The backend trait is a dumb key-value store (`get`, `put`, `list`, `exists`, plus `refresh` / `flush` for Git). Each device writes only its own manifest (`devices/<device>.json`), and blobs are content addressed, so no backend needs locking, compare-and-swap or atomic multi-file writes. A half-synced file in a Dropbox folder simply fails authentication and is retried on the next run.

### One sync

```mermaid
sequenceDiagram
    participant V as Vault (disk)
    participant E as Sync engine
    participant S as Local sync state
    participant B as Backend
    E->>B: refresh (Git: pull)
    E->>B: get store.json, verify key check
    E->>V: scan files (size, mtime, hash when changed)
    E->>S: compare with last synced state
    Note over E: each change → new version<br/>(version vector + 1 for this device),<br/>deletes → tombstones, renames detected
    E->>B: list devices/, get sealed manifests
    Note over E: refuse manifests older than seen (rollback)
    loop every path
        Note over E: dominating version wins,<br/>concurrent versions → three-way merge
    end
    E->>V: write results (files changed meanwhile are skipped),<br/>removed files → vault trash
    E->>B: put new sealed blobs, put own sealed manifest
    E->>B: flush (Git: commit + push)
    E->>S: remember synced versions, bases, conflicts
```

### Versions and merging

Each file carries a **version vector**: one counter per device that changed it. If one file version's vector is greater or equal in every entry, it simply replaces the other (fast-forward). Otherwise the two versions are concurrent and are merged three-way with the newest common synced version as the base. Each device keeps the last 12 synced versions of every file (`state.json` → `history`, contents in `objects/`) to find that base even when devices sync out of order.

```mermaid
flowchart TD
    A["local version L, remote version R"] --> B{"vector(R) ≤ vector(L)?"}
    B -- yes --> K["keep L"]
    B -- no --> C{"vector(L) ≤ vector(R)?"}
    C -- yes --> T["take R"]
    C -- no --> D{"concurrent: what changed?"}
    D -- "both deleted" --> X["tombstone"]
    D -- "deleted vs changed" --> DE{"the delete was a rename?"}
    DE -- yes --> RN["apply the change to the new path"]
    DE -- no --> KE["keep the changed file,<br/>record delete_edit conflict"]
    D -- "both changed" --> M{"file kind"}
    M -- "Markdown" --> MD["frontmatter per key,<br/>body per line (diff3)"]
    M -- "canvas / annotations" --> J["per id, per field"]
    M -- "other text" --> TX["per line (diff3)"]
    M -- "binary" --> BI["newer wins in place,<br/>other kept as<br/>name (conflict device date).ext"]
    MD & J & TX --> Q{"same line / key / field<br/>changed on both?"}
    Q -- no --> OK["merged, no conflict"]
    Q -- yes --> CF["local side in the file,<br/>both full versions kept,<br/>content conflict recorded"]
```

Merge rules in detail (`core/sync/merge.rs`):

| File | Unit | Rules |
| --- | --- | --- |
| `*.md` | frontmatter key, body line | Each top-level YAML key with its indented lines is one unit, so formatting and comments survive. A key removed on one side and changed on the other is kept. The body is merged with diff3 over Myers' line diff. Lines inserted at the same place by both devices (nothing removed) are both kept, local first; when one insertion contains the other (both appended `- A`, one also `- B`), the longer one is kept once. Not a conflict either (since November 2026): lines inserted right before or after a region the other side changed, and lines deleted on both sides. |
| `*.canvas.json`, `*.annotations.json` | element id, field | Arrays of objects with an `id` (nodes, edges, annotations) are merged per id and per field: a node moved on one Mac (`x`, `y`) and edited on the other (`text`) keeps both changes. Elements removed on one side and changed on the other are kept. A node removed on one side while the other side connected an edge to it is restored. New elements keep their position in the order. |
| other text | line | diff3. |
| PDFs, images, audio, non-UTF-8 | whole file | Last writer (by modification time) wins in place; the other version is written next to it as `name (conflict <device> <date>).ext`. |
| renames | path | A removed file whose content reappears under a new path is a rename; an edit made meanwhile on another device follows the file to its new path. |

**Why not a CRDT library?** The specification names Automerge and Loro. Both have good Rust crates, and both were evaluated for this phase:

- Files on disk are the source of truth and are edited by other programs (Obsidian, VS Code, agents writing through MCP, `git pull`). A CRDT only sees whole-file snapshots in this setting, so every change would first have to be diffed into CRDT operations anyway. The CRDT then adds no information over a three-way merge with the last synced version, but it adds a growing binary operation history per file, a second representation that can drift from the Markdown on disk, and a large dependency.
- For concurrent edits of the *same* sentence, a text CRDT interleaves both edits character by character and reports no conflict. That is right for live co-editing, but for asynchronous sync it silently produces text nobody wrote. The requirement here is the opposite: true conflicts must stay visible and lose nothing.
- Canvas JSON is a list of objects with ids; merging it per id and per field gives the same result as a CRDT map without its machinery.

So the engine is state-based: version vectors for causality (the same idea CRDTs build on), three-way merges for content, and explicit conflict records. Files stay plain Markdown and JSON. If live co-editing is added later (below), a CRDT such as Loro would be used for the open document only, while the file on disk stays plain text.

### Conflicts

```mermaid
flowchart LR
    D["Device B merges<br/>and finds a conflict"] --> R["conflict record<br/>(path, kind, both sides as sealed blobs,<br/>which side is in the file)"]
    R --> M["B's encrypted manifest"]
    M --> O["every other device lists it<br/>(oriented: mine = this Mac's side)"]
    R --> UI["Agents → Sync → Conflicts"]
    R --> AG["MCP list_conflicts"]
    UI & AG --> C{"choice"}
    C -- "keep mine / keep theirs" --> W["chosen version merged onto the file<br/>(later edits survive);<br/>a deleted side → vault trash"]
    C -- "keep both" --> CP["other version written as<br/>name (conflict device date).ext"]
    C -- "open both" --> SBS["side by side, read-only"]
    W & CP --> RES["resolved id in the manifest<br/>→ gone on every device"]
```

- A **content** conflict keeps the local device's version in the file (all clean changes from both sides are already in it). The other version, also with all clean changes applied, is stored as a sealed blob and cached in `.unboundslate/sync/objects/` on every device, so resolution works offline and the other version never appears as a duplicate note or task in the index.
- A **binary** conflict keeps the newer file in place and the other as a conflict copy.
- A **delete_edit** conflict keeps the changed file; "keep" on the deleted side moves it to the vault trash.
- "Keep mine" / "Keep theirs" merge the chosen version onto the current file with the in-place version as base, so edits made after the conflict are not overwritten.
- Resolutions by agents run through `agent_write`: they are in the agent log and can be undone (text files; see Watch out for).

### Encryption and threat model

```mermaid
flowchart LR
    P["passphrase"] -- "Argon2id<br/>64 MiB, 3 passes,<br/>salt in store.json" --> K["256-bit store key"]
    G["OS random"] --> K
    K -- "shown once" --> RK["recovery key<br/>56 Crockford base32 chars<br/>+ checksum"]
    K --> KC[("macOS Keychain")]
    K -- "HMAC-SHA256 'enc'" --> KE["encryption key"]
    K -- "HMAC-SHA256 'blob-id'" --> KI["content-id key"]
    KE --> SEAL["XChaCha20-Poly1305<br/>random 192-bit nonce<br/>AAD = purpose + name<br/>padded plaintext"]
    KI --> ID["blob id = HMAC(content)"]
```

- **Keys.** New stores get a random 256-bit key, shown once as a recovery key (`XXXX-XXXX-…`, 56 characters, Crockford base32 with a 24-bit checksum so typos are caught). Alternatively the key is derived from a passphrase with Argon2id (RFC 9106 second recommended parameters: 64 MiB, 3 passes); the salt and parameters are public in `store.json`, the recovery key is shown in this case too. The key is stored only in the macOS Keychain (service `dev.unboundslate.sync`, account `key:<store id>`), together with the WebDAV password or S3 secret key (`backend:<store id>`). Nothing secret is in the vault, the config file or the store.
- **Sealing.** Every blob and manifest is encrypted with XChaCha20-Poly1305 using a random 192-bit nonce (safe to pick at random, unlike the 96-bit nonce of AES-GCM). The associated data binds each object to its purpose and name (`blob/<id>`, `manifest/<device>`, `key-check/<store>`), so the backend cannot swap one object for another. Plaintexts are length-prefixed and padded to a power of two (minimum 256 bytes; 1 MiB steps above 1 MiB).
- **Names.** Paths, titles and folder structure exist only inside sealed manifests. Blob names are HMAC-SHA256 of the content under a key the backend does not have, so it cannot confirm a guess ("is this the RFP PDF?") by hashing a known file. Blobs are verified against their id after decryption.
- **Rollback.** Each manifest carries a sequence number. A device refuses a manifest older than one it has seen, so a backend cannot quietly serve an old state of a device.

| Adversary | Protected | Not protected / visible |
| --- | --- | --- |
| Storage provider, WebDAV / S3 operator, Git host, anyone who reads the folder | Content, file names, paths, folder structure, titles, frontmatter, which files changed | Number of devices, number of blobs and their padded sizes, when devices sync, store creation time, KDF parameters |
| Same, with write access | Tampering (any flipped bit fails authentication), swapping blobs or manifests, rolling back a known device | Deleting or withholding data (availability), serving a stale store to a device that has never synced (no baseline yet) |
| Network attacker | Same as the operator, on top of TLS for WebDAV / S3 / Git | Use HTTPS; plain HTTP is accepted for local servers only by your choice of URL |
| Thief of a locked Mac | Keychain items need the login password | Vault files are plain text on disk: use FileVault |
| Someone with the recovery key or passphrase, or a compromised device | Nothing; they hold the key | Key rotation and revoking a device are not built yet: create a new store |

### Device identity, status, offline queue

Each vault gets a random device id per store (`state.json`), and a device name (the Mac's computer name, editable at setup). The Sync section shows the store, all devices with their last sync, the number of local changes waiting (the offline queue: everything changed since the last successful sync, computed from the vault without network access), the last run's summary, notes such as "kept frontmatter `due_date`" and errors. A failed sync (offline, server down) is recorded, retried after a minute, and leaves local changes queued; nothing is lost because the queue is the difference between the vault and the last synced state. `oplog.jsonl` keeps a log of operations (local creates, modifies, deletes, renames; remote writes and trash moves; resolutions).

### Using it: two Macs

1. On the first Mac, open **Agents → Sync across devices**. Under **New encrypted store** choose where it lives:
   - **Folder:** a folder in iCloud Drive (`~/Library/Mobile Documents/com~apple~CloudDocs/UnboundSlate`), Dropbox, a Syncthing folder, a NAS share or a USB disk. Not the vault itself.
   - **WebDAV:** e.g. Nextcloud `https://cloud.example.com/remote.php/dav/files/<user>/UnboundSlate/`, user and an app password.
   - **S3:** endpoint, region, bucket, optional prefix, access key id and secret key (AWS, Cloudflare R2, MinIO, Backblaze B2, Wasabi; path style for everything but AWS).
   - **Git:** an empty private repository URL (SSH or HTTPS with a credential helper) and a branch.
2. Keep **Generate a recovery key** (or choose a passphrase) and **Create encrypted store**. Copy the recovery key into a password manager, then **I saved it, start syncing**.
3. On the second Mac open the vault folder you want to fill (an empty folder works), go to the same section, choose **Join a store from another Mac**, enter the same store location and the recovery key (or the passphrase), and **Join store**. The first sync downloads everything.
4. From then on both Macs sync by themselves. Conflicts show up under **Conflicts** with Keep mine · Keep theirs · Keep both · Open both. Agents can do the same with `list_conflicts` and `resolve_conflict`.

To stop, **Pause sync** (keeps everything) or **Turn off** (also removes the key from this Mac's Keychain; the vault and the store stay untouched).

### For agents (MCP)

- `sync_status` (read): configured, backend, devices, last sync and result, pending changes, open conflicts.
- `list_conflicts` (read): open conflicts oriented to this device; `include_versions: true` adds both full texts and the current file.
- `resolve_conflict` (write, `id`, `choice`: `mine` | `theirs` | `both`): logged in the agent log and undoable; disabled in read-only mode.

### Later: a live relay

Real-time collaboration is out of scope, but the engine is shaped for it. The unit of exchange is "a device's sealed manifest plus the sealed blobs it references". A relay would be a small WebSocket service that receives those sealed objects (or just "device X published seq N") and pushes them to the other connected devices, which then run the same merge immediately instead of waiting for the next poll. It stays zero-knowledge because it only handles sealed bytes; `SyncBackend` already has the right shape (`MemoryBackend` is the model of such a store). Keystroke-level co-editing of one open document would add a CRDT (Loro is the likely choice for its rich-text and movable-tree types) for the editor session only, exchanged through the same relay and sealed with the same key; the result is still written to disk as plain Markdown and synced through the engine described here, with the version vectors providing per-file causality.

## Watch out for

- **Merges are line-, key- and element-based, not character-based.** Edits to the same line, or to adjacent lines with nothing unchanged between them, on two devices are a conflict (both versions kept). This is deliberate (see "Why not a CRDT library?").
- **Concurrent insertions at the same place are both kept** (local first). For lists this is what you want; for two different rewrites of a heading written as pure insertions you may get both lines.
- **No common base known** (e.g. a file created independently on two Macs before their first sync, joining a store with a vault that already holds a slightly different copy, or more than 12 versions apart): two different versions are one content conflict. This device's version stays in the file, the other is kept in the conflict list (`list_conflicts`, Agents → Sync → Conflicts), nothing is merged. *Before November 2026* both versions were treated as insertions into an empty base and the note was silently doubled (the audit measured a 100-line note becoming 200 lines with no conflict); the unit test that pinned this was replaced by `markdown_without_base_is_a_conflict_and_never_doubled`. The same applies to an edit that follows a rename made on another device.
- **The write step takes the vault write lock** per file, after downloading the content and before the "changed since the scan?" check, so an editor save or an agent write cannot slip in between the check and the write. Editor saves carry the version they started from, so an editor that was open during a sync merges the synced change instead of overwriting it (see [ai-readiness.md](ai-readiness.md#data-safety-for-parallel-agents-editors-and-other-programs-november-2026)).
- **Resolving a conflict while a sync runs:** `resolve_conflict` waits up to 10 s for the running sync and otherwise fails with `vault busy`; retry it. `resolve_conflict` accepts `dry_run`.
- **The store grows.** Old blobs are never deleted from the backend (no garbage collection yet); a Git store keeps every version in its history. Plan for a few times the vault size over a long time.
- **Binary conflict resolution by agents is not undoable** through the agent log (the log stores text); the replaced file goes to the vault trash, so it can be restored by hand.
- **Markdown conflict copies** (Keep both) carry the same frontmatter `id` as the original; the index then lists the copy as `<id>~<hash>` until you change or remove it.
- **The headless MCP server** (`unboundslate-mcp`) reads sync status and resolves conflicts but does not run the background sync; the desktop app does.
- **Vaults in iCloud Drive, Google Drive, OneDrive or Dropbox are fine** (since November 2026). The index and the write lock stay in `~/Library/Caches/dev.unboundslate.desktop/vaults/` on each Mac, only your files and the user data in `.unboundslate/` are synced by the provider ([onboarding.md](onboarding.md)). What the provider still cannot do is merge: two Macs editing the same note produce a provider conflict copy (listed in Settings → Vault health). The encrypted sync or the GitHub sync below merge per line instead; use one of them *instead of* a cloud folder when you edit on several Macs at once, not on top of it (the GitHub sync warns when the vault is in a cloud folder, because the provider would also copy `.git`).
- **Files over 200 MB are not synced.** Files in dot folders (`.obsidian`, `.git`, `.unboundslate`) are not synced.
- **Folder stores on iCloud Drive / Dropbox:** the provider may need a moment to deliver a manifest or blob to the other Mac; until then that device's changes arrive on a later run. Incomplete files fail authentication and are retried, never applied.
- **Joining with an existing, non-empty vault:** files that exist on both sides with different content and no shared history become conflicts (one per file, never a doubled note). Joining with an empty folder is the clean way.
- **Not built yet:** key rotation, revoking a device, Windows/Linux/iOS/Android clients, a hosted relay, sync of the Google Calendar queue (Phase 7).

## Sources

- Martin Kleppmann, Adam Wiggins, Peter van Hardenberg, Mark McGranaghan (2019), *Local-first software: You own your data, in spite of the cloud*: https://www.inkandswitch.com/local-first/
- Marc Shapiro, Nuno Preguiça, Carlos Baquero, Marek Zawirski (2011), *Conflict-free Replicated Data Types*: https://inria.hal.science/inria-00609399
- D. Stott Parker et al. (1983), *Detection of Mutual Inconsistency in Distributed Systems* (version vectors): https://doi.org/10.1109/TSE.1983.236733
- Sanjeev Khanna, Keshav Kunal, Benjamin C. Pierce (2007), *A Formal Investigation of Diff3*: https://www.cis.upenn.edu/~bcpierce/papers/diff3-short.pdf
- Eugene W. Myers (1986), *An O(ND) Difference Algorithm and Its Variations*: https://doi.org/10.1007/BF01840446
- Automerge documentation: https://automerge.org/docs/ and Rust crate: https://docs.rs/automerge
- Loro documentation: https://loro.dev/docs and Rust crate: https://docs.rs/loro
- JSON Canvas 1.0 specification: https://jsoncanvas.org/spec/1.0/
- RFC 9106, Argon2 Memory-Hard Function: https://www.rfc-editor.org/rfc/rfc9106
- OWASP Password Storage Cheat Sheet (Argon2id parameters): https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html
- RFC 8439, ChaCha20 and Poly1305 for IETF Protocols: https://www.rfc-editor.org/rfc/rfc8439
- XChaCha20-Poly1305 (IETF CFRG draft): https://datatracker.ietf.org/doc/html/draft-irtf-cfrg-xchacha
- RFC 2104, HMAC: https://www.rfc-editor.org/rfc/rfc2104
- RustCrypto `chacha20poly1305` and `argon2` crates: https://docs.rs/chacha20poly1305 and https://docs.rs/argon2
- Douglas Crockford, Base32 encoding: https://www.crockford.com/base32.html
- RFC 4918, HTTP Extensions for WebDAV: https://www.rfc-editor.org/rfc/rfc4918
- Nextcloud WebDAV client API: https://docs.nextcloud.com/server/latest/developer_manual/client_apis/WebDAV/basic.html
- AWS Signature Version 4 for Amazon S3 (header authentication, incl. the GET Object and List Objects examples used as test vectors): https://docs.aws.amazon.com/AmazonS3/latest/API/sig-v4-header-based-auth.html
- Amazon S3 ListObjectsV2: https://docs.aws.amazon.com/AmazonS3/latest/API/API_ListObjectsV2.html
- No YouTube videos were used.

---

## GitHub: the vault as a Git repository

*November 2026.* A second, separate way to sync: the vault folder itself becomes a Git repository on GitHub, with readable Markdown and full history. Code: `src-tauri/src/core/gitsync/` (engine, `git.rs` runner, `github.rs` REST and device flow, `tests.rs`), `src-tauri/src/app_gitsync.rs` (commands, background loop, quit hook), `src/screens/GitSync.tsx` and `src/lib/gitsync.ts` (Settings → Sync → GitHub), `scripts/gitsync-e2e.sh` (acceptance run). Shared files carry the marker `// --- github sync ---`.

### Before

The encrypted engine above syncs between Macs, but its store only holds sealed blobs: on GitHub it is a pile of random names, useless for reading a note on github.com, for Claude Code working in a clone of the vault, or for `git log` on a note. People who wanted "my notes in a private GitHub repo" set up Git by hand in a terminal (init, a `.gitignore` that knows which files in `.unboundslate/` are derived, a credential helper, commit and pull habits) and resolved merge conflicts with conflict markers inside their notes. Nothing in the app knew the vault was a repository, so a `git pull` during an editor session or an agent run could overwrite or be overwritten. The GitHub token of the issue sync (`core/github.rs`, Keychain service `dev.unboundslate.github`) existed, but only for the REST API.

### Now

**Setup, 2–3 clicks** (Settings → Sync → GitHub):

1. **Connect.** If the Keychain already has the GitHub token (issue sync), it is reused and checked (`GET /user`). Otherwise:
   - **Sign in with GitHub** (OAuth device flow): the app shows a code such as `B7Q4-K2XM`, opens `github.com/login/device`, and polls until you approve. No password and no client secret pass through the app. Needs a GitHub OAuth app client id (see Watch out for).
   - **Use the GitHub CLI login**: shown when `gh` is installed and logged in; `gh auth token` is checked and copied into the Keychain.
   - **Paste a token**: "Create a token on github.com" opens the fine-grained token form with the permissions filled in through URL parameters (`contents=write&administration=write&issues=write&metadata=read`, name, one-year expiry).

   The token is stored only in the macOS Keychain (service `dev.unboundslate.github`, account `token`).
2. **Choose the repository**: *Create a private repository* (`unboundslate-<vault folder>`, e.g. `unboundslate-research-notes`), *Use an existing repository* (your repositories, most recently pushed first; public ones are flagged), *This folder's repository* (shown when the vault already is a repository with an `origin`; it is adopted as it is), or *Another Git URL* (SSH with your own keys, other hosts).
3. **Start syncing.** `git init` if needed, the `.gitignore` rules below, the first commit, pull and merge when the remote has content (never a force push, never rewriting remote history), push.

```mermaid
flowchart TD
    S["Settings → Sync → GitHub"] --> T{"token in the Keychain?"}
    T -- yes --> C["checked: GET /user"]
    T -- no --> M{"how?"}
    M -- "Sign in with GitHub" --> D["device flow: code on github.com/login/device,<br/>poll /login/oauth/access_token"]
    M -- "gh is logged in" --> G["gh auth token"]
    M -- "paste" --> P["fine-grained token<br/>(pre-filled form)"]
    D & G & P --> K[("macOS Keychain<br/>dev.unboundslate.github")]
    K --> C
    C --> R{"repository"}
    R -- "create" --> CR["POST /user/repos (private)"]
    R -- "existing" --> EX["GET /repos/owner/name"]
    R -- "adopt" --> AD["the folder's own origin"]
    R -- "URL" --> URL["SSH or other host"]
    CR & EX & AD & URL --> F["git init · .gitignore · commit<br/>fetch · merge (never force) · push"]
```

**Where its state lives.** `git-sync.json` (remote, branch, last run, open conflicts) is machine-local, next to the index: `.unboundslate/` for a local vault, the cache folder for a vault in a cloud folder (`Vault::state_dir`, core/cloud.rs). It is never committed.

**What is committed.** Every note, board, annotation layer, attachment and any other file, plus the user data in `.unboundslate/`: `conventions.json`, `agent-log.jsonl`, `automations.json`, `folds.json`. Not committed: the index (`.unboundslate/index.sqlite*`), lock files, temp files of atomic writes (`.*.tmp`, `.*.tmp-*`), `.DS_Store`, the cache, the encrypted engine's state (`.unboundslate/sync/`), the vault trash, and machine-local state (`automation-state.json`, `calendar.json`, `github.json`, `git-sync.json`). The root `.gitignore` gets a managed block between `# --- UnboundSlate (managed block …) ---` and `# --- end UnboundSlate ---`; your own rules outside it are kept. `.unboundslate/.gitignore` is an allow-list (`*`, then `!conventions.json` …), so derived files added in later versions stay out by default.

**Ongoing sync, quiet and automatic.** 2 minutes after the last change, every 10 minutes, when you quit the app (commit plus a fast-forward push, at most 20 s), and on **Sync now** (also ⌘K `sync now`, which runs the encrypted sync too when that is set up). Failures retry after 2, 4, then 8 minutes. Commit messages read `UnboundSlate: 3 files from Studio`; when the agent log knows that an agent made a change, the body lists it:

```text
UnboundSlate: 2 files from Studio

Changed by agents:
- claude-code: Created “From an agent” (notes/agent.md)
```

```mermaid
sequenceDiagram
    participant V as Vault files
    participant E as gitsync
    participant L as Vault write lock
    participant R as origin (GitHub)
    E->>V: git add -A, commit "UnboundSlate: n files from <Mac>"
    E->>R: fetch branch (token per command, never stored)
    E->>L: take the lock (editor saves and agent writes wait)
    E->>V: commit anything written meanwhile
    alt remote is ahead only
        E->>V: merge --ff-only
    else both changed
        E->>V: merge --no-commit
        Note over E,V: unmerged paths: stages 1/2/3 → core/sync/merge.rs<br/>clean → merged file · same lines → ours in place,<br/>theirs as "name (conflict github date).md"<br/>binary → both kept · delete vs edit → edit kept
        E->>V: commit the merge (or merge --abort on any error)
    end
    E->>V: removed files → copy into the vault trash, re-index changed files
    E->>L: release
    E->>R: push HEAD:branch (rejected → fetch, merge, retry, never --force)
```

**Conflicts.** Git does the merge; every path git cannot merge is resolved from the index stages (1 base, 2 ours, 3 theirs) with the same three-way merge the encrypted engine uses (`core/sync/merge.rs`: Markdown per frontmatter key and line, boards and annotation layers per element and field, other text per line). Boards that git merged line by line but that no longer parse as JSON are merged structurally too.

| Case | Result |
| --- | --- |
| Different lines, keys or board elements | merged, no conflict |
| Same lines on both sides | this Mac's version in place (with every clean change from both sides); the other one, also with all clean changes, as `<name> (conflict github <date>).md` next to it |
| Binary file changed on both sides | this Mac's file in place, the other as `<name> (conflict github <date>).<ext>` |
| Deleted on one side, changed on the other | the changed file is kept (or restored) |
| Removed on the other Mac, unchanged here | removed, with a copy in `.unboundslate/trash/<time>/` |
| Anything unexpected during the merge | `git merge --abort`: back to this Mac's last commit; the error is shown, nothing changed |

Conflicts appear in Settings → Sync → GitHub (open yours, open the GitHub version, dismiss) and as a toast, also after background runs. A conflict closes when you delete the copy. The copies are ordinary files, so the other Mac receives them too.

**Data safety** (the bar in [audit-2026-11.md](audit-2026-11.md)):

- Local changes are committed *before* any network access, so being offline, a failed or interrupted push, a crash or a killed app lose nothing: the queue is simply "commits not pushed yet" (`ahead`), and the next run continues.
- Merge results are written under the vault write lock (`core/writelock.rs`), atomically, inside the vault; editor saves and agent writes wait, and an open editor merges a pulled change on its next save (`core/safe_save.rs`). Pulled files are re-indexed right away and through the file watcher.
- The repository is never left half-merged. A merge the app started and a crash interrupted is detected by a marker file (`.git/UNBOUNDSLATE_MERGE`) and rolled back on the next run; a merge, rebase, cherry-pick or bisect *you* started in a terminal is never touched (the sync pauses with a message until you finish it).
- Never `--force`. A rejected push fetches, merges and retries (three times per run).
- Files over 95 MB are listed in `.git/info/exclude` (local, not committed) and stay on this Mac, because GitHub refuses files over 100 MB and the push would fail forever.

**Token handling.** `git` gets the token per command through git's environment configuration (`GIT_CONFIG_COUNT`, `GIT_CONFIG_KEY_0=http.https://github.com/.extraHeader`, value `Authorization: Basic base64(x-access-token:<token>)`), and the credential helpers for github.com are switched off for that command. So the token is never on a command line (`ps`), never in `.git/config`, never in a remote URL, never handed to git's macOS keychain helper and never in logs (`the_token_is_never_persisted` checks this). SSH remotes use your own keys and agent; `ssh` runs in batch mode so it can never hang on a prompt. `GIT_TERMINAL_PROMPT=0` everywhere, and `GIT_CEILING_DIRECTORIES` keeps git from walking up into a repository that contains the vault folder.

**Status** (Settings → Sync → GitHub): repository with a link to GitHub, branch, login, last sync, changed-not-committed / to push / to pull, the last run in one line (or the last error in plain language, e.g. "GitHub is not reachable (offline?). Your changes are committed on this Mac and go out with the next sync."), open conflicts, Pause / Resume, and **Disconnect**, which stops syncing and keeps the files and `.git` as they are.

**For agents.** `get_vault_overview` has a read-only `git_sync` field: configured, remote, web URL, branch, last sync, last error, ahead, behind, uncommitted files, open conflicts. There is no write tool; agents never need to commit (the app does), and their changes are named in the commit messages.

```mermaid
flowchart LR
    subgraph mac["Mac"]
        ui["Settings → Sync → GitHub<br/>⌘K sync now · toasts"]
        app["app_gitsync.rs<br/>loop: 2 min idle · 10 min · quit"]
        core["core/gitsync<br/>commit · fetch · merge · push"]
        merge["core/sync/merge.rs<br/>three-way merge"]
        lock["core/writelock.rs"]
        kc[("Keychain<br/>dev.unboundslate.github")]
        git["system git<br/>(/usr/bin/git)"]
        mcp["MCP get_vault_overview<br/>git_sync (read-only)"]
    end
    gh[("GitHub<br/>private repository<br/>plain Markdown + history")]
    ui --> app --> core
    core --> merge
    core --> lock
    kc -- "token per command (env)" --> git
    core --> git --> gh
    mcp --> core
```

**Tests** (no network, no GitHub account, no real token; the remote is a local bare repository, the REST API a fake behind the `RepoApi` trait): first push and ignore rules; a second Mac joins and diverging edits merge cleanly; same-line edits → conflict copy; binary conflict; delete vs edit; boards merged per element; offline → no loss and a plain error; interrupted push (a rejecting `pre-receive` hook) → retried; a push race; an existing remote with content (unrelated histories) → merged, never overwritten; agent attribution in commit messages; adopting and refusing a different remote; a user's own merge left alone, our interrupted merge rolled back; the write lock; the token never persisted; creating and picking repositories through the fake API. The acceptance run `scripts/gitsync-e2e.sh` (`e2e_two_vaults_converge_with_no_lost_changes`) uses two vault folders and one bare remote, 12 rounds of edits on both sides in alternating sync order (same notes on different lines, new notes, deletions, same-line collisions every fourth round). Result on 26 Nov 2026: `e2e: 12 rounds, 42 edits kept, 6 deletions, 3 conflicts kept as copies, 28 files on each side, lost changes: 0`; both vaults byte-identical, nothing ahead, behind or uncommitted.

### Watch out for

- **Not inside a cloud folder.** A vault in iCloud Drive, Google Drive, OneDrive or Dropbox would have its `.git` folder copied file by file by the provider, which can corrupt the repository when two Macs are involved. The setup shows a warning for such vaults (`GitDetect.cloud`). Keep a Git-synced vault in a local folder, or use the cloud folder alone.
- **GitHub can read these files.** This mode is not end-to-end encrypted; use a private repository (the default) and keep secrets out of notes. Use the encrypted sync above when the host must not see content. Do not run both on the same vault towards the same other Macs: each would pick up the other's writes as local changes. It works, but doubles the work and the conflict notices.
- **The OAuth device flow needs a client id, once.** The user registers a GitHub OAuth app (github.com → Settings → Developer settings → OAuth Apps → New; any homepage and callback URL), ticks **Enable Device Flow**, and provides its client id as `UNBOUNDSLATE_GITHUB_CLIENT_ID` (environment at run time, or at build time through `option_env!`). No client secret is needed or stored. Without a client id the section offers the `gh` login and the pasted token only.
- **Token permissions.** A fine-grained token needs Contents: read and write and Metadata: read on the vault's repository; Administration: write only to *create* the repository from the app; Issues for the issue sync. Choose "All repositories" to create new ones. The device-flow token has the `repo` scope (all private repositories of the account); revoke it under GitHub → Settings → Applications.
- **History per note inside the app is not built yet.** Every sync is a commit, so a note's history is on github.com (History) and in `git log -- <file>`. A history view with restore is the next item.
- **Commits skip hooks and signing** (`--no-verify`, `commit.gpgsign=false`): the sync runs unattended and must never wait for a pinentry or an interactive hook. Your identity (`user.name`, `user.email`) is used when configured, else `<login>@users.noreply.github.com`. Since 30 Nov 2026 merges use the same fallback: before, a merge failed with "unable to auto-detect email address" on a machine where git cannot guess an identity (the first Windows CI run showed it on a fresh account). CI now runs the tests with `user.useConfigOnly=true` and no global identity.
- **Files stay byte-exact under Git for Windows.** Git for Windows enables `core.autocrlf=true` system-wide; every Git sync call (and the encrypted Git backend) passes `-c core.autocrlf=false`, so notes are never rewritten with CRLF on checkout and sealed blobs are never touched. Before 1 Dec 2026, 7 Git sync tests failed on the first Windows CI run because merged notes came back with CRLF. CI runs the tests with `core.autocrlf=true` on every OS.
- **Only one branch** is synced (the remote's default, usually `main`). If the vault's repository is switched to another branch in a terminal, the sync pauses with a message.
- **Conflict copies of Markdown notes** keep the original's frontmatter `id`; the index lists the copy as `<id>~<hash>` until you merge and delete it (same as the editor's and the encrypted engine's copies).
- **Removed files** are deleted from the working tree by git; a copy goes to the vault trash first, and every version stays in the Git history.
- **`agent-log.jsonl` is committed** (as requested): it holds the before/after text of agent changes for undo and review, so the repository contains those texts too. Appends from two Macs merge without conflict.
- **Not built yet:** Git LFS for large media (files over 95 MB stay local), choosing the intervals in the UI (10 min / 2 min are the defaults in `git-sync.json`), several branches, a history and restore view per note.

### Sources

- Git documentation, `git-config` (environment configuration `GIT_CONFIG_COUNT`, `http.<url>.extraHeader`, `credential.helper` reset by an empty value): https://git-scm.com/docs/git-config
- Git documentation, `git` environment variables (`GIT_TERMINAL_PROMPT`, `GIT_CEILING_DIRECTORIES`, `GIT_SSH_COMMAND`): https://git-scm.com/docs/git
- Git documentation, `git-merge` (`--no-commit`, `--ff-only`, `--allow-unrelated-histories`, `--abort`) and `git-ls-files` (`-u`, index stages 1–3): https://git-scm.com/docs/git-merge and https://git-scm.com/docs/git-ls-files
- Git documentation, `gitignore` (precedence of nested `.gitignore` files, negation, `.git/info/exclude`): https://git-scm.com/docs/gitignore
- Git documentation, `githooks` (`pre-receive`, used in the interrupted-push test): https://git-scm.com/docs/githooks
- GitHub Docs, Authorizing OAuth apps, device flow (`/login/device/code`, `/login/oauth/access_token`, `authorization_pending`, `slow_down`, no client secret): https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps#device-flow
- GitHub Docs, Managing your personal access tokens (pre-filling fine-grained token details with URL parameters): https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens
- GitHub Changelog, Template URLs for fine-grained PATs (26 Aug 2025): https://github.blog/changelog/2025-08-26-template-urls-for-fine-grained-pats-and-updated-permissions-ui
- GitHub REST API, repositories (`GET /user/repos`, `POST /user/repos`, `GET /repos/{owner}/{repo}`): https://docs.github.com/en/rest/repos/repos
- GitHub Docs, About large files on GitHub (100 MB limit): https://docs.github.com/en/repositories/working-with-files/managing-large-files/about-large-files-on-github
- GitHub CLI manual, `gh auth token`: https://cli.github.com/manual/gh_auth_token
- RFC 8628, OAuth 2.0 Device Authorization Grant: https://www.rfc-editor.org/rfc/rfc8628
- Sanjeev Khanna, Keshav Kunal, Benjamin C. Pierce (2007), *A Formal Investigation of Diff3* (the merge reused from `core/sync/merge.rs`): https://www.cis.upenn.edu/~bcpierce/papers/diff3-short.pdf
- No YouTube videos were used.
