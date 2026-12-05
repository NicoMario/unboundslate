//! --- onboarding ---
//! A new, empty vault: one folder and one honest "Start here" note that
//! explains where things live. No sample clients, no fictional data (that is
//! the demo vault, `core/demo.rs`).

use std::path::{Path, PathBuf};

use super::error::{CoreError, CoreResult};

pub const START_NOTE: &str = "Start here.md";

const START_BODY: &str = r#"# Start here

This vault is a normal folder of files on your Mac. UnboundSlate reads and writes these files; it keeps no second copy of your notes anywhere else. You can open, move, back up or delete them with Finder or any other app.

## What lives where

- **Pages** are Markdown files (`.md`). Create one with **New page** on Knowledge, or put a `.md` file into the folder with any editor; it appears within a second.
- **Folders** are yours. Make the ones you need (for example one per client or project); the app does not require any.
- **Tasks** are pages with `type: task` in the frontmatter. In the command line (⌘K) `+ Call the bank tomorrow` creates one. Open `- [ ]` checkboxes in any page count as tasks once you turn that on under Settings → Conventions.
- **Boards** on Canvas are `.canvas.json` files (the JSON Canvas format Obsidian also reads).
- **`.unboundslate/`** holds this vault's app settings: conventions, folded headings, automations, the agent log and the trash. Nothing in it is needed to read your notes.

## Syncing

- **iCloud Drive, Google Drive, OneDrive, Dropbox:** if this folder is inside one of them, it already syncs. The search index and the write lock stay on this Mac (in `~/Library/Caches`), because sync services break live database files. Edit a page on one device at a time; copies such as `Page (1).md` that a sync service makes when two devices changed the same file are listed under Settings → Vault health.
- **Settings → Sync** offers encrypted sync between Macs and Git.

## Agents

Settings → Agents shows the command that connects Claude Code, Cursor or any MCP client to this vault. Every change an agent makes is logged and can be undone.

You can delete this page whenever you like; nothing depends on it.
"#;

/// Folder names that cannot be created as a vault on macOS.
fn check_name(name: &str) -> CoreResult<&str> {
    let name = name.trim();
    if name.is_empty() {
        return Err(CoreError::Invalid("give the vault a name".into()));
    }
    if name.starts_with('.') || name.contains('/') || name.contains(':') || name.contains('\0') || name == ".." {
        return Err(CoreError::Invalid(format!("“{name}” cannot be a folder name (no leading dot, / or :)")));
    }
    if name.chars().count() > 120 {
        return Err(CoreError::Invalid("the name is too long (at most 120 characters)".into()));
    }
    Ok(name)
}

/// Create `<parent>/<name>` with the starter note. Fails when a non-empty
/// folder of that name already exists (open it instead), so nothing of the
/// user's is ever overwritten.
pub fn create_vault(parent: &Path, name: &str) -> CoreResult<PathBuf> {
    let name = check_name(name)?;
    if !parent.is_dir() {
        return Err(CoreError::NotFound(format!("folder {}", parent.display())));
    }
    let root = parent.join(name);
    if root.exists() {
        let empty = std::fs::read_dir(&root).map(|mut d| d.all(|e| e.map(|e| e.file_name() == ".DS_Store").unwrap_or(false))).unwrap_or(false);
        if !root.is_dir() || !empty {
            return Err(CoreError::Invalid(format!("{} already exists and is not empty; open it as an existing folder or choose another name", root.display())));
        }
    }
    std::fs::create_dir_all(&root)?;
    let note = root.join(START_NOTE);
    super::writelock::atomic_write(&note, START_BODY.as_bytes())?;
    Ok(root)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn creates_folder_with_one_note_and_refuses_to_overwrite() {
        let dir = tempfile::tempdir().unwrap();
        let root = create_vault(dir.path(), " Notes ").unwrap();
        assert_eq!(root, dir.path().join("Notes"));
        let names: Vec<_> = std::fs::read_dir(&root).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().to_string()).collect();
        assert_eq!(names, vec![START_NOTE.to_string()], "only the note, no temp files left");
        // Non-empty: refused, nothing changed.
        std::fs::write(root.join("Mine.md"), "mine").unwrap();
        assert!(create_vault(dir.path(), "Notes").is_err());
        assert_eq!(std::fs::read_to_string(root.join("Mine.md")).unwrap(), "mine");
        // An existing empty folder is fine.
        std::fs::create_dir(dir.path().join("Empty")).unwrap();
        assert!(create_vault(dir.path(), "Empty").is_ok());
        for bad in ["", ".hidden", "a/b", "a:b"] {
            assert!(create_vault(dir.path(), bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn a_vault_in_a_synced_folder_keeps_index_and_lock_in_the_cache() {
        let dir = tempfile::tempdir().unwrap();
        let drive = dir.path().join("home/Library/CloudStorage/GoogleDrive-x@example.com/My Drive");
        std::fs::create_dir_all(&drive).unwrap();
        let cache = dir.path().join("cache");
        let root = create_vault(&drive, "Slate").unwrap();
        let vault = super::super::Vault::open_in(&root, &cache).unwrap();
        vault.full_scan().unwrap();
        drop(vault.write_lock().unwrap());
        assert_eq!(vault.sync_location().map(|l| l.provider.as_str()), Some("google_drive"));
        let state = vault.state_dir().to_path_buf();
        assert!(state.starts_with(&cache), "{}", state.display());
        assert!(state.join("index.sqlite").is_file());
        assert!(state.join("write.lock").is_file());
        let meta = root.join(super::super::vault::META_DIR);
        for f in ["index.sqlite", "index.sqlite-wal", "index.sqlite-shm", "write.lock"] {
            assert!(!meta.join(f).exists(), "{f} must not be in the synced folder");
        }
        assert!(meta.join("SYNC-NOTE.txt").is_file());
        assert_eq!(vault.index.stats().unwrap().nodes, 1);
        // The headless MCP server resolves the same directory for the same folder.
        let again = super::super::Vault::open_in(&root, &cache).unwrap();
        assert_eq!(again.state_dir(), state);
        // A user-data write still lands in the vault (it syncs).
        vault.set_folds("Start here", &["Syncing".into()]).unwrap();
        assert!(meta.join("folds.json").is_file());
    }

    #[test]
    fn an_existing_local_index_keeps_its_lock_and_history_location() {
        let dir = tempfile::tempdir().unwrap();
        let root = create_vault(dir.path(), "Local").unwrap();
        let meta = root.join(".unboundslate");
        std::fs::create_dir(&meta).unwrap();
        std::fs::write(meta.join("write.lock"), "").unwrap();
        let vault = super::super::Vault::open_in(&root, &dir.path().join("cache")).unwrap();
        assert!(vault.sync_location().is_none());
        assert_eq!(vault.state_dir(), crate::core::platform::canonicalize(&root).unwrap().join(".unboundslate"));
        assert!(vault.state_dir().join("index.sqlite").is_file());
        assert!(!dir.path().join("cache").exists());
    }
}
