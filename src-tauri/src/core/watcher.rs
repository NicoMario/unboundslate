//! Real-time filesystem watcher. External edits (another editor, `git pull`,
//! an agent writing files) are debounced and re-indexed; every change is
//! broadcast as a [`VaultEvent`](super::vault::VaultEvent).

use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use notify::{EventKind, RecursiveMode};
use notify_debouncer_full::{new_debouncer, DebounceEventResult, Debouncer, RecommendedCache};

use super::error::{CoreError, CoreResult};
use super::vault::{classify, FileKind, Vault};

pub struct VaultWatcher {
    _debouncer: Debouncer<notify::RecommendedWatcher, RecommendedCache>,
    // --- work (Trello/Jira) ---
    /// Stops the periodic automation pass (due dates) when the watcher goes.
    stop: Arc<std::sync::atomic::AtomicBool>,
}

impl Drop for VaultWatcher {
    fn drop(&mut self) {
        self.stop.store(true, std::sync::atomic::Ordering::Relaxed);
    }
}

/// Seconds between automation passes without file changes (due dates).
const AUTOMATION_TICK_SECS: u64 = 300;

fn run_automations(vault: &Vault) {
    for r in vault.run_automations(chrono::Local::now().naive_local()) {
        match &r.error {
            Some(e) => tracing::warn!("automation {}: {e}", r.rule),
            None => tracing::info!("automation: {}", r.summary),
        }
    }
}

impl VaultWatcher {
    /// Start watching `vault.root()` recursively. The watcher stops when the
    /// returned value is dropped.
    pub fn start(vault: Arc<Vault>) -> CoreResult<Self> {
        let handler_vault = vault.clone();
        let mut debouncer = new_debouncer(Duration::from_millis(250), None, move |result: DebounceEventResult| {
            match result {
                Ok(events) => {
                    let mut paths: Vec<PathBuf> = Vec::new();
                    for ev in events {
                        if matches!(ev.event.kind, EventKind::Access(_)) {
                            continue;
                        }
                        for p in &ev.event.paths {
                            if !paths.contains(p) {
                                paths.push(p.clone());
                            }
                        }
                    }
                    for path in paths {
                        handle_path(&handler_vault, path);
                    }
                    // --- work (Trello/Jira) --- rules react to what was just indexed
                    run_automations(&handler_vault);
                }
                Err(errors) => {
                    for e in errors {
                        tracing::warn!("watcher error: {e}");
                    }
                }
            }
        })
        .map_err(|e| CoreError::Invalid(format!("cannot start file watcher: {e}")))?;
        debouncer
            .watch(vault.root(), RecursiveMode::Recursive)
            .map_err(|e| CoreError::Invalid(format!("cannot watch {}: {e}", vault.root().display())))?;
        // --- work (Trello/Jira) ---
        let stop = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let (flag, weak) = (stop.clone(), Arc::downgrade(&vault));
        std::thread::spawn(move || {
            let mut waited = 0;
            while !flag.load(std::sync::atomic::Ordering::Relaxed) {
                std::thread::sleep(Duration::from_secs(1));
                waited += 1;
                if waited >= AUTOMATION_TICK_SECS {
                    waited = 0;
                    match weak.upgrade() {
                        Some(v) => run_automations(&v),
                        None => break,
                    }
                }
            }
        });
        Ok(Self { _debouncer: debouncer, stop })
    }
}

fn handle_path(vault: &Vault, path: PathBuf) {
    // macOS reports paths through /private/var while the canonical root may differ; normalize.
    // Deleted files cannot be canonicalized, so canonicalize their parent instead.
    // --- windows --- dunce: the same spelling as the vault root (no `\\?\`).
    let path = crate::core::platform::canonicalize(&path).unwrap_or_else(|_| {
        match (path.parent().and_then(|p| crate::core::platform::canonicalize(p).ok()), path.file_name()) {
            (Some(parent), Some(name)) => parent.join(name),
            _ => path.clone(),
        }
    });
    if vault.is_ignored(&path) {
        return;
    }
    if path.is_dir() {
        // A folder moved in: index its contents.
        for entry in walkdir::WalkDir::new(&path).into_iter().filter_map(Result::ok) {
            if entry.file_type().is_file() && classify(entry.path()) != FileKind::Other {
                if let Err(e) = vault.index_file(entry.path()) {
                    tracing::warn!("re-index of {} failed: {e}", entry.path().display());
                }
            }
        }
        return;
    }
    if classify(&path) == FileKind::Other {
        return;
    }
    // --- agent tooling --- edits outside the tools during an agent session go to the review inbox
    let pre = vault.external_pre_change(&path);
    let result = if path.exists() {
        vault.index_file(&path).map(|r| r.is_some())
    } else {
        let known = pre.as_ref().is_some_and(|p| p.was_indexed());
        vault.remove_file(&path).map(|_| known)
    };
    if let (Some(pre), Ok(changed)) = (pre, &result) {
        vault.external_post_change(pre, *changed);
    }
    if let Err(e) = result {
        tracing::warn!("re-index of {} failed: {e}", path.display());
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::vault::VaultEvent;
    use std::time::Instant;

    fn wait_for(rx: &mut tokio::sync::broadcast::Receiver<VaultEvent>, pred: impl Fn(&VaultEvent) -> bool) -> bool {
        let deadline = Instant::now() + Duration::from_secs(10);
        while Instant::now() < deadline {
            match rx.try_recv() {
                Ok(ev) if pred(&ev) => return true,
                Ok(_) => {}
                Err(_) => std::thread::sleep(Duration::from_millis(50)),
            }
        }
        false
    }

    #[test]
    fn external_edits_are_indexed_live() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::open_ephemeral(dir.path()).unwrap();
        let mut rx = vault.subscribe();
        let _w = VaultWatcher::start(vault.clone()).unwrap();
        std::thread::sleep(Duration::from_millis(300));
        let file = vault.root().join("live.md");
        std::fs::write(&file, "---\nid: live\ntitle: Live note\n---\nhello").unwrap();
        assert!(wait_for(&mut rx, |e| matches!(e, VaultEvent::Indexed { id, .. } if id == "live")), "create event");
        assert!(vault.index.resolve("Live note").unwrap().is_some());
        std::fs::remove_file(&file).unwrap();
        assert!(wait_for(&mut rx, |e| matches!(e, VaultEvent::Removed { path } if path == "live.md")), "remove event");
        assert!(vault.index.resolve("live").unwrap().is_none());
    }
}
