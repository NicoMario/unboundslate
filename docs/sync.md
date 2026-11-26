# Multi-device sync (Phase 8)

End-to-end encrypted sync of a vault between Macs, with conflict-free merging where possible and visible, lossless conflicts where not. Code: `src-tauri/src/core/sync/` (engine, merge, crypto, backends), `src-tauri/src/app.rs` (commands and background loop, block `--- sync ---`), `src-tauri/src/mcp/tools.rs` (MCP tools), `src/screens/Sync.tsx` and `src/lib/sync.ts` (UI).

## Before

Until Phase 8 a vault lived on one Mac. The specification (section 1.4 and the non-functional requirements) asks for CRDT-based multi-device sync, backends for an end-to-end encrypted cloud, WebDAV, S3, Git or a self-hosted server, an offline queue with conflict-free merging on reconnect, and zero-knowledge encryption (AES-256-GCM or XChaCha20). None of it existed: `docs/parity.md` listed rows 1.4 and "E2E encryption for sync" as missing and "Offline first" as partial ("there is no queue because there is no sync yet"). People who wanted their notes on a second Mac had to put the whole vault folder into iCloud Drive or Dropbox, which syncs files blindly: two edits of the same note produce a "conflicted copy" without merging, the provider can read everything, and the derived index (`.unboundslate/index.sqlite`) would be synced and corrupted along the way.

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
    E->>V: scan files (size, mtime; hash when changed)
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
