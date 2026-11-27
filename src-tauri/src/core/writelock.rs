//! --- data safety ---
//! The vault write lock: every change to a vault file, and every
//! read-modify-write (an agent tool, an editor save, an undo), runs while
//! holding it.
//!
//! - **In this process** it is a re-entrant lock owned by one thread, so an
//!   agent tool that calls `write_file` many times (or calls another locked
//!   method) holds it once for the whole action.
//! - **Across processes** (the desktop app plus a headless MCP server on the
//!   same folder) the outermost holder also takes an advisory lock on
//!   `.unboundslate/write.lock` (`flock`), so two UnboundSlate processes never
//!   interleave their read-modify-writes.
//! - **Against other programs** (Obsidian, an editor, git), which do not take
//!   the lock, the holder remembers the content hash of every file it read
//!   (`note_read`). `Vault::write_file` compares the file on disk with that
//!   hash right before it replaces the file and fails with
//!   `CoreError::Conflict` when it changed, instead of overwriting the change.
//!
//! The lock is deliberately coarse (one per vault, not one per file): writes
//! take milliseconds, a multi-file action (move a note and rewrite links in
//! 30 files) stays atomic for other writers, and there is no lock ordering
//! to get wrong. Waiting longer than [`WAIT`] fails with `CoreError::Busy`.

use std::collections::HashMap;
use std::fs::File;
use std::marker::PhantomData;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Condvar, Mutex, MutexGuard};
use std::thread::ThreadId;
use std::time::{Duration, Instant};

use super::error::{CoreError, CoreResult};

/// How long a writer waits for the lock before giving up.
pub const WAIT: Duration = Duration::from_secs(60);

#[derive(Default)]
struct State {
    owner: Option<ThreadId>,
    depth: usize,
    /// Content hash of each file read while the lock is held (None: missing).
    reads: HashMap<String, Option<String>>,
}

pub struct WriteLock {
    state: Mutex<State>,
    cond: Condvar,
    /// `.unboundslate/write.lock`, opened on first use.
    file: Mutex<Option<File>>,
    path: PathBuf,
    wait: Duration,
}

/// Held while the lock is owned; dropping the outermost guard releases it.
pub struct WriteGuard<'a> {
    lock: &'a WriteLock,
    // The guard belongs to the thread that took it.
    _not_send: PhantomData<*const ()>,
}

impl WriteLock {
    pub fn new(meta_dir: &Path) -> Self {
        Self::with_wait(meta_dir, WAIT)
    }

    pub fn with_wait(meta_dir: &Path, wait: Duration) -> Self {
        Self { state: Default::default(), cond: Condvar::new(), file: Mutex::new(None), path: meta_dir.join("write.lock"), wait }
    }

    fn state(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(|p| p.into_inner())
    }

    /// Take the lock (re-entrant on the owning thread).
    pub fn acquire(&self) -> CoreResult<WriteGuard<'_>> {
        let me = std::thread::current().id();
        let deadline = Instant::now() + self.wait;
        let mut st = self.state();
        if st.owner == Some(me) {
            st.depth += 1;
            return Ok(WriteGuard { lock: self, _not_send: PhantomData });
        }
        while st.owner.is_some() {
            let left = deadline.saturating_duration_since(Instant::now());
            if left.is_zero() {
                return Err(CoreError::Busy(format!("another write has held the vault for more than {} s; try again", self.wait.as_secs())));
            }
            st = self.cond.wait_timeout(st, left).unwrap_or_else(|p| p.into_inner()).0;
        }
        st.owner = Some(me);
        st.depth = 1;
        st.reads.clear();
        drop(st);
        if let Err(e) = self.lock_file(deadline) {
            self.release();
            return Err(e);
        }
        Ok(WriteGuard { lock: self, _not_send: PhantomData })
    }

    /// The cross-process part: an advisory lock on the lock file.
    fn lock_file(&self, deadline: Instant) -> CoreResult<()> {
        let mut slot = self.file.lock().unwrap_or_else(|p| p.into_inner());
        if slot.is_none() {
            if let Some(dir) = self.path.parent() {
                std::fs::create_dir_all(dir)?;
            }
            let f = std::fs::OpenOptions::new().create(true).truncate(false).read(true).write(true).open(&self.path)?;
            *slot = Some(f);
        }
        let f = slot.as_ref().expect("lock file is open");
        let mut pause = Duration::from_millis(2);
        loop {
            match f.try_lock() {
                Ok(()) => return Ok(()),
                Err(std::fs::TryLockError::WouldBlock) => {
                    if Instant::now() >= deadline {
                        return Err(CoreError::Busy(format!(
                            "another UnboundSlate process has held the vault's write lock ({}) for more than {} s; try again",
                            self.path.display(),
                            self.wait.as_secs()
                        )));
                    }
                    std::thread::sleep(pause);
                    pause = (pause * 2).min(Duration::from_millis(50));
                }
                Err(std::fs::TryLockError::Error(e)) => {
                    // A file system without locks (some network shares): keep
                    // the in-process lock and the hash checks.
                    tracing::warn!("write lock {}: {e}; continuing without the cross-process lock", self.path.display());
                    return Ok(());
                }
            }
        }
    }

    fn release(&self) {
        let mut st = self.state();
        st.depth = st.depth.saturating_sub(1);
        if st.depth > 0 {
            return;
        }
        st.owner = None;
        st.reads.clear();
        if let Some(f) = self.file.lock().unwrap_or_else(|p| p.into_inner()).as_ref() {
            let _ = f.unlock();
        }
        drop(st);
        self.cond.notify_one();
    }

    /// Whether the calling thread holds the lock.
    pub fn held(&self) -> bool {
        self.state().owner == Some(std::thread::current().id())
    }

    /// Remember the hash of a file the lock holder read (latest read wins).
    pub fn note_read(&self, rel: &str, hash: Option<String>) {
        let mut st = self.state();
        if st.owner == Some(std::thread::current().id()) {
            st.reads.insert(rel.to_string(), hash);
        }
    }

    /// The hash the lock holder last saw for `rel` (outer None: not read).
    pub fn expected(&self, rel: &str) -> Option<Option<String>> {
        let st = self.state();
        if st.owner != Some(std::thread::current().id()) {
            return None;
        }
        st.reads.get(rel).cloned()
    }
}

impl Drop for WriteGuard<'_> {
    fn drop(&mut self) {
        self.lock.release();
    }
}

static TMP_COUNTER: AtomicU64 = AtomicU64::new(0);

/// A temp file name next to `abs` that no other thread or process uses.
pub fn temp_path(abs: &Path) -> PathBuf {
    let name = abs.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    let thread: String = format!("{:?}", std::thread::current().id()).chars().filter(char::is_ascii_digit).collect();
    let n = TMP_COUNTER.fetch_add(1, Ordering::Relaxed);
    abs.with_file_name(format!(".{name}.us-{}-{thread}-{n}.tmp", std::process::id()))
}

/// Write `bytes` to `abs` atomically: a unique temp file, flushed to disk,
/// then renamed over the target. Readers see the old or the new content,
/// never a partial file.
pub fn atomic_write(abs: &Path, bytes: &[u8]) -> std::io::Result<()> {
    use std::io::Write as _;
    let tmp = temp_path(abs);
    let result = (|| {
        let mut f = std::fs::OpenOptions::new().write(true).create_new(true).open(&tmp)?;
        f.write_all(bytes)?;
        f.sync_all()?;
        drop(f);
        super::platform::replace_file(&tmp, abs) // --- windows --- retried while another program holds the target
    })();
    if result.is_err() {
        let _ = std::fs::remove_file(&tmp);
    }
    result?;
    // Make the rename itself durable (best effort; not every FS allows it).
    if let Some(dir) = abs.parent() {
        if let Ok(d) = File::open(dir) {
            let _ = d.sync_all();
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;

    #[test]
    fn reentrant_and_exclusive() {
        let dir = tempfile::tempdir().unwrap();
        let lock = Arc::new(WriteLock::new(dir.path()));
        let g1 = lock.acquire().unwrap();
        let g2 = lock.acquire().unwrap();
        assert!(lock.held());
        let l2 = lock.clone();
        let other = std::thread::spawn(move || {
            let t = Instant::now();
            let _g = l2.acquire().unwrap();
            t.elapsed()
        });
        std::thread::sleep(Duration::from_millis(80));
        drop(g2);
        std::thread::sleep(Duration::from_millis(20));
        drop(g1);
        assert!(other.join().unwrap() >= Duration::from_millis(90));
        assert!(!lock.held());
    }

    #[test]
    fn times_out_with_busy() {
        let dir = tempfile::tempdir().unwrap();
        let lock = Arc::new(WriteLock::with_wait(dir.path(), Duration::from_millis(50)));
        let _g = lock.acquire().unwrap();
        let l2 = lock.clone();
        let err = std::thread::spawn(move || l2.acquire().map(|_| ()).unwrap_err()).join().unwrap();
        assert!(matches!(err, CoreError::Busy(_)), "{err}");
    }

    #[test]
    fn second_lock_object_on_the_same_folder_waits_for_the_first() {
        // Two vaults (two processes) on one folder share the lock file.
        let dir = tempfile::tempdir().unwrap();
        let a = WriteLock::new(dir.path());
        let b = Arc::new(WriteLock::with_wait(dir.path(), Duration::from_millis(100)));
        let g = a.acquire().unwrap();
        let b2 = b.clone();
        let err = std::thread::spawn(move || b2.acquire().map(|_| ()).unwrap_err()).join().unwrap();
        assert!(matches!(err, CoreError::Busy(_)));
        drop(g);
        let b3 = b.clone();
        std::thread::spawn(move || drop(b3.acquire().unwrap())).join().unwrap();
    }

    #[test]
    fn temp_names_are_unique_and_writes_atomic() {
        let dir = tempfile::tempdir().unwrap();
        let target = dir.path().join("n.md");
        assert_ne!(temp_path(&target), temp_path(&target));
        let handles: Vec<_> = (0..16)
            .map(|i| {
                let t = target.clone();
                std::thread::spawn(move || atomic_write(&t, format!("v{i}\n").repeat(500).as_bytes()).unwrap())
            })
            .collect();
        for h in handles {
            h.join().unwrap();
        }
        let text = std::fs::read_to_string(&target).unwrap();
        let first = text.lines().next().unwrap().to_string();
        assert!(text.lines().all(|l| l == first) && text.lines().count() == 500, "one whole version wins");
        let leftovers = std::fs::read_dir(dir.path()).unwrap().count();
        assert_eq!(leftovers, 1, "no temp files left behind");
    }
}
