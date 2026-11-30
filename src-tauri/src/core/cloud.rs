//! --- onboarding ---
//! Vaults in cloud-synced folders (iCloud Drive, Google Drive, OneDrive,
//! Dropbox, Box, any macOS File Provider) and on network volumes.
//!
//! - **Where is a folder synced?** [`detect`] recognises the provider from the
//!   path (`~/Library/CloudStorage/<Provider>-<account>/…`,
//!   `~/Library/Mobile Documents/…`, `~/Dropbox`) and network volumes from the
//!   file system (`statfs`, not `MNT_LOCAL`).
//! - **Derived state stays local.** A sync client copies files one by one and
//!   at its own pace; a SQLite database with a write-ahead log, or a lock file
//!   another Mac also holds, gets corrupted or conflicted that way. For a
//!   synced vault the index (`index.sqlite` + `-wal`/`-shm`) and the
//!   cross-process `write.lock` live in
//!   `~/Library/Caches/dev.unboundslate.desktop/vaults/<name>-<hash>/`
//!   ([`state_dir`]); user data in `.unboundslate/` (agent log, trash,
//!   conventions, folds, automations) stays in the vault so it syncs.
//! - **Suggestions for a new vault** ([`suggest_locations`]) list the cloud
//!   folders on this Mac by reading directory names only; nothing is written.
//! - **Health** ([`health`]): conflict copies the providers create
//!   (`Note (1).md`, `Note 2.md`, `Note (Alex's conflicted copy …).md`,
//!   `Note-MacBook-Pro.md`), files that are online-only (iCloud `.Note.md.icloud`
//!   placeholders, File Provider "dataless" files) and leftover temp files.
//!
//! Everything takes its roots as arguments so tests run on synthetic folders.
//!
//! --- windows --- the Windows locations (OneDrive, Google Drive letters,
//! Dropbox `info.json`, iCloud for Windows, UNC shares) are in
//! core/cloud_windows.rs; the cache folder comes from core/platform.rs.

use std::path::{Component, Path, PathBuf};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use super::vault::META_DIR;

/// Same id as `crate::config::APP_ID` (the core does not depend on the app).
pub const APP_ID: &str = "dev.unboundslate.desktop";

/// Where a folder is synced to.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SyncLocation {
    /// `icloud`, `google_drive`, `onedrive`, `dropbox`, `box`, `file_provider`, `network`.
    pub provider: String,
    /// "Google Drive", "OneDrive", "iCloud Drive", …
    pub name: String,
    /// The account part of the folder name (an e-mail address, "Personal", an organisation).
    pub account: Option<String>,
    /// The provider's root folder on this Mac.
    pub root: PathBuf,
    /// One sentence for the UI.
    pub hint: String,
}

impl SyncLocation {
    /// Whether derived files (index, lock) must stay out of the folder.
    pub fn keeps_state_local(&self) -> bool {
        true
    }
}

pub(crate) fn location(provider: &str, name: &str, account: Option<String>, root: PathBuf) -> SyncLocation {
    let hint = if provider == "network" {
        "A network volume: other computers may open the same files.".to_string()
    } else {
        format!("Synced by {name} to your other devices.")
    };
    SyncLocation { provider: provider.into(), name: name.into(), account: account.filter(|a| !a.is_empty()), root, hint }
}

/// The provider of a `~/Library/CloudStorage/<folder>` entry.
fn cloud_storage_entry(folder: &str, root: PathBuf) -> SyncLocation {
    let split = |prefix: &str| folder.strip_prefix(prefix).map(str::to_string);
    if let Some(acc) = split("GoogleDrive-") {
        location("google_drive", "Google Drive", Some(acc), root)
    } else if let Some(acc) = split("OneDrive-") {
        let acc = if acc == "Personal" { "Personal".to_string() } else { acc };
        location("onedrive", "OneDrive", Some(acc), root)
    } else if folder == "OneDrive" {
        location("onedrive", "OneDrive", None, root)
    } else if folder.starts_with("Dropbox") {
        let acc = folder.strip_prefix("Dropbox").map(|s| s.trim_start_matches(['-', ' ']).trim_matches(['(', ')']).to_string());
        location("dropbox", "Dropbox", acc, root)
    } else if folder.starts_with("Box") {
        location("box", "Box", None, root)
    } else {
        // Any other File Provider app ("pCloud", "Nextcloud", …): the folder name is the best label.
        let (name, acc) = match folder.split_once('-') {
            Some((n, a)) => (n.to_string(), Some(a.to_string())),
            None => (folder.to_string(), None),
        };
        let mut loc = location("file_provider", &name, acc, root);
        loc.hint = format!("Synced by {} (File Provider) to your other devices.", loc.name);
        loc
    }
}

/// The home folder used for detection: `$UNBOUNDSLATE_CLOUD_HOME` (tests,
/// acceptance runs on synthetic folders), else `$HOME` (`%USERPROFILE%` on Windows).
pub fn home() -> Option<PathBuf> {
    std::env::var_os("UNBOUNDSLATE_CLOUD_HOME").filter(|v| !v.is_empty()).map(PathBuf::from).or_else(super::platform::home_dir) // --- windows ---
}

/// Where `path` is synced, if anywhere. Works for folders that do not exist
/// yet (a new vault): the nearest existing ancestor decides the file system.
pub fn detect(path: &Path) -> Option<SyncLocation> {
    detect_with(path, home().as_deref())
}

/// [`detect`] with an explicit home folder (for `~/Dropbox`).
pub fn detect_with(path: &Path, home: Option<&Path>) -> Option<SyncLocation> {
    let canonical = canonical_or_nearest(path);
    for p in [path, canonical.as_path()] {
        if let Some(loc) = detect_by_path(p, home) {
            return Some(loc);
        }
    }
    if let Some(home) = home {
        let home_c = super::platform::canonicalize(home).unwrap_or_else(|_| home.to_path_buf());
        if let Some(loc) = detect_by_path(&canonical, Some(&home_c)) {
            return Some(loc);
        }
    }
    network_volume(&canonical)
}

/// Canonical form of `path`, or of its nearest existing ancestor joined with the rest.
fn canonical_or_nearest(path: &Path) -> PathBuf {
    let mut rest = Vec::new();
    let mut cur = path.to_path_buf();
    loop {
        if let Ok(c) = super::platform::canonicalize(&cur) {
            let mut out = c;
            for r in rest.iter().rev() {
                out.push(r);
            }
            return out;
        }
        match (cur.file_name().map(|n| n.to_os_string()), cur.parent()) {
            (Some(name), Some(parent)) => {
                rest.push(name);
                cur = parent.to_path_buf();
            }
            _ => return path.to_path_buf(),
        }
    }
}

fn detect_by_path(path: &Path, home: Option<&Path>) -> Option<SyncLocation> {
    let comps: Vec<&str> = path.components().filter_map(|c| if let Component::Normal(s) = c { s.to_str() } else { None }).collect();
    // --- windows --- keep the drive (`C:\`) in front of the components.
    let anchor: PathBuf = path.components().take_while(|c| matches!(c, Component::Prefix(_) | Component::RootDir)).collect();
    let prefix_of = |n: usize| -> PathBuf {
        let mut p = if anchor.as_os_str().is_empty() { PathBuf::from("/") } else { anchor.clone() };
        for c in &comps[..n] {
            p.push(c);
        }
        p
    };
    for i in 0..comps.len().saturating_sub(1) {
        if comps[i] != "Library" {
            continue;
        }
        if comps[i + 1] == "CloudStorage" && i + 2 < comps.len() {
            return Some(cloud_storage_entry(comps[i + 2], prefix_of(i + 3)));
        }
        if comps[i + 1] == "Mobile Documents" {
            let end = (i + 3).min(comps.len());
            return Some(location("icloud", "iCloud Drive", None, prefix_of(end)));
        }
    }
    if let Some(home) = home {
        if let Ok(rel) = path.strip_prefix(home) {
            if let Some(Component::Normal(first)) = rel.components().next() {
                let first = first.to_string_lossy();
                if first == "Dropbox" || first.starts_with("Dropbox (") {
                    return Some(location("dropbox", "Dropbox", None, home.join(first.as_ref())));
                }
            }
        }
    }
    // --- windows ---
    if super::platform::Os::current() == super::platform::Os::Windows {
        let home = home.map(|h| h.to_string_lossy().to_string());
        return super::cloud_windows::detect(&path.to_string_lossy(), home.as_deref(), &super::cloud_windows::system_roots());
    }
    None
}

/// A folder on a file system that is not local (SMB, AFP, NFS, WebDAV).
#[cfg(target_os = "macos")]
fn network_volume(path: &Path) -> Option<SyncLocation> {
    use std::ffi::CString;
    use std::os::unix::ffi::OsStrExt;
    let mut p = path.to_path_buf();
    while !p.exists() {
        p = p.parent()?.to_path_buf();
    }
    let c = CString::new(p.as_os_str().as_bytes()).ok()?;
    let mut st: libc::statfs = unsafe { std::mem::zeroed() };
    // SAFETY: `c` is a valid NUL-terminated path and `st` a properly sized out-parameter.
    if unsafe { libc::statfs(c.as_ptr(), &mut st) } != 0 {
        return None;
    }
    if st.f_flags & (libc::MNT_LOCAL as u32) != 0 {
        return None;
    }
    let fstype: String = st.f_fstypename.iter().take_while(|&&b| b != 0).map(|&b| b as u8 as char).collect();
    let mount: String = st.f_mntonname.iter().take_while(|&&b| b != 0).map(|&b| b as u8 as char).collect();
    Some(location("network", "Network volume", Some(fstype), PathBuf::from(mount)))
}

#[cfg(not(target_os = "macos"))]
fn network_volume(path: &Path) -> Option<SyncLocation> {
    // --- windows --- UNC shares; a mapped drive letter is not recognised (yet).
    super::cloud_windows::unc_network(&path.to_string_lossy())
}

// ---------------------------------------------------------------------------
// Local state directory

/// `$UNBOUNDSLATE_CACHE_DIR`, else `~/Library/Caches/<APP_ID>` on macOS,
/// `%LOCALAPPDATA%\<APP_ID>\cache` on Windows, `$XDG_CACHE_HOME/<APP_ID>` or
/// `~/.cache/<APP_ID>` elsewhere (--- windows --- core/platform.rs).
pub fn cache_base() -> PathBuf {
    use super::platform;
    platform::cache_dir_with(platform::Os::current(), &platform::sys_env)
}

/// `<base>/vaults/<folder name>-<first 16 hex of sha256(canonical path)>`.
/// Stable for the same folder, so the app and the headless MCP server meet
/// in the same index and lock file.
pub fn vault_cache_dir(base: &Path, canonical_root: &Path) -> PathBuf {
    let hash = Sha256::digest(canonical_root.as_os_str().as_encoded_bytes());
    let hex: String = hash.iter().take(8).map(|b| format!("{b:02x}")).collect();
    let name: String = canonical_root
        .file_name()
        .map(|n| n.to_string_lossy().chars().map(|c| if c.is_alphanumeric() || c == '-' || c == '_' { c } else { '-' }).take(40).collect())
        .unwrap_or_default();
    base.join("vaults").join(if name.is_empty() { hex } else { format!("{name}-{hex}") })
}

/// Where a vault keeps its index and write lock: `<vault>/.unboundslate` for
/// local folders, the cache directory for synced and network folders.
pub fn state_dir(canonical_root: &Path, base: &Path) -> PathBuf {
    state_dir_for(canonical_root, base, detect(canonical_root).as_ref())
}

pub fn state_dir_for(canonical_root: &Path, base: &Path, location: Option<&SyncLocation>) -> PathBuf {
    match location {
        Some(l) if l.keeps_state_local() => vault_cache_dir(base, canonical_root),
        _ => canonical_root.join(META_DIR),
    }
}

/// A vault that moved into a synced folder still has its index in
/// `.unboundslate/`: move it to the cache (same volume: a rename) so it is not
/// synced and not rebuilt. Left in place when the cache already has one or
/// the move fails (it is derived data; the next open rebuilds it).
pub fn migrate_index(meta: &Path, state: &Path) {
    if meta == state || !meta.join("index.sqlite").is_file() || state.join("index.sqlite").exists() {
        return;
    }
    if std::fs::create_dir_all(state).is_err() {
        return;
    }
    for suffix in ["index.sqlite", "index.sqlite-wal", "index.sqlite-shm"] {
        let from = meta.join(suffix);
        if from.exists() {
            if let Err(e) = std::fs::rename(&from, state.join(suffix)) {
                tracing::warn!("index not moved out of the synced folder ({}): {e}", from.display());
                return;
            }
        }
    }
    // A stale lock file of the old layout is harmless but would sync; it is empty.
    let lock = meta.join("write.lock");
    if std::fs::metadata(&lock).map(|m| m.len() == 0).unwrap_or(false) {
        let _ = std::fs::remove_file(lock);
    }
}

/// The note written into `.unboundslate/` of a synced vault.
pub const SYNC_NOTE: &str = "This folder is synced by a cloud service (iCloud Drive, Google Drive, OneDrive, Dropbox …).\n\
UnboundSlate keeps its search index and write lock on this computer only, in\n\
its cache folder (macOS: ~/Library/Caches/dev.unboundslate.desktop/vaults/,\n\
Windows: %LOCALAPPDATA%\\dev.unboundslate.desktop\\cache\\vaults\\), because a\n\
sync client would copy a live SQLite database file by file and break it.\n\
\n\
What stays here and syncs: conventions.json, folds.json, automations.json,\n\
agent-log.jsonl and trash/. Everything here can be deleted; the index is rebuilt.\n";

// ---------------------------------------------------------------------------
// Suggestions for a new vault

/// A place where a new vault can be created.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LocationSuggestion {
    pub id: String,
    /// The folder the vault folder is created in.
    pub parent: PathBuf,
    pub label: String,
    pub account: Option<String>,
    pub hint: String,
    /// `None` for a local folder.
    pub provider: Option<String>,
}

/// Names of the "my files" folder inside a Google Drive mount (localised).
pub(crate) const GOOGLE_MY_DRIVE: &[&str] = &["My Drive", "Meine Ablage", "Mon Drive", "Mi unidad", "Il mio Drive", "Mijn Drive", "Meu Drive", "Mój dysk", "Min disk", "Mitt Drive", "Oma Drive", "マイドライブ", "내 드라이브", "我的雲端硬碟", "我的云端硬盘"];
/// Folders next to it that are not the user's own drive.
pub(crate) const GOOGLE_OTHER: &[&str] = &["Shared drives", "Geteilte Ablagen", "Other computers", "Andere Computer", "Drive partagés", "Unidades compartidas", ".shortcut-targets-by-id", "Icon\r"];

fn dir_names(dir: &Path) -> Vec<String> {
    let mut names: Vec<String> = std::fs::read_dir(dir)
        .map(|rd| rd.filter_map(Result::ok).filter(|e| e.file_type().map(|t| t.is_dir()).unwrap_or(false)).map(|e| e.file_name().to_string_lossy().to_string()).collect())
        .unwrap_or_default();
    names.sort();
    names
}

/// Where a new vault can go on this computer: `~/Documents` first, then
/// every cloud folder found. Reads directory names only.
pub fn suggest_locations(home: &Path) -> Vec<LocationSuggestion> {
    suggest_locations_for(super::platform::Os::current(), home)
}

/// [`suggest_locations`] with the rules of `os` (--- windows ---).
pub fn suggest_locations_for(os: super::platform::Os, home: &Path) -> Vec<LocationSuggestion> {
    let windows = os == super::platform::Os::Windows;
    let mut out = vec![LocationSuggestion {
        id: "documents".into(),
        parent: home.join("Documents"),
        label: "Documents".into(),
        account: None,
        hint: if windows { "On this PC only. Back it up with File History, or sync it later." } else { "On this Mac only. Back it up with Time Machine, or sync it later." }.into(),
        provider: None,
    }];
    if windows {
        out.extend(super::cloud_windows::suggest(home, &super::cloud_windows::system_roots(), &super::cloud_windows::drive_letters()));
        return out;
    }
    let icloud = home.join("Library/Mobile Documents/com~apple~CloudDocs");
    if icloud.is_dir() {
        out.push(LocationSuggestion { id: "icloud".into(), parent: icloud.clone(), label: "iCloud Drive".into(), account: None, hint: "Synced by iCloud Drive to your other Apple devices.".into(), provider: Some("icloud".into()) });
    }
    let storage = home.join("Library/CloudStorage");
    for folder in dir_names(&storage) {
        if folder.starts_with('.') {
            continue;
        }
        let root = storage.join(&folder);
        let loc = cloud_storage_entry(&folder, root.clone());
        let parent = if loc.provider == "google_drive" {
            let names = dir_names(&root);
            match names.iter().find(|n| GOOGLE_MY_DRIVE.contains(&n.as_str())).or_else(|| names.iter().find(|n| !n.starts_with('.') && !GOOGLE_OTHER.contains(&n.as_str()))) {
                Some(my) => root.join(my),
                None => continue, // signed out or not mounted yet
            }
        } else {
            root
        };
        out.push(LocationSuggestion { id: format!("cloud:{folder}"), parent, label: loc.name.clone(), account: loc.account.clone(), hint: loc.hint.clone(), provider: Some(loc.provider) });
    }
    let dropbox = home.join("Dropbox");
    if dropbox.is_dir() && !out.iter().any(|s| s.provider.as_deref() == Some("dropbox")) {
        out.push(LocationSuggestion { id: "dropbox-home".into(), parent: dropbox, label: "Dropbox".into(), account: None, hint: "Synced by Dropbox to your other devices.".into(), provider: Some("dropbox".into()) });
    }
    out
}

// ---------------------------------------------------------------------------
// Files that are not downloaded, conflict copies, leftover temp files

/// Whether the file's contents are not on this Mac (File Provider "dataless",
/// `SF_DATALESS`). Reading it would start a download and may block.
pub fn is_dataless(meta: &std::fs::Metadata) -> bool {
    #[cfg(target_os = "macos")]
    {
        use std::os::macos::fs::MetadataExt;
        const SF_DATALESS: u32 = 0x4000_0000;
        meta.st_flags() & SF_DATALESS != 0
    }
    // --- windows --- OneDrive Files On-Demand and other cloud placeholders.
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        super::cloud_windows::is_online_only(meta.file_attributes())
    }
    #[cfg(not(any(target_os = "macos", windows)))]
    {
        let _ = meta;
        false
    }
}

/// `.Note.md.icloud` → `Note.md` (an iCloud placeholder of an evicted file).
pub fn icloud_placeholder_target(file_name: &str) -> Option<&str> {
    file_name.strip_prefix('.')?.strip_suffix(".icloud").filter(|s| !s.is_empty())
}

/// A file name the vault's own atomic writes leave behind only after a crash.
pub fn is_temp_file(file_name: &str) -> bool {
    file_name.starts_with('.') && file_name.contains(".us-") && file_name.ends_with(".tmp")
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ConflictCopy {
    pub path: String,
    /// The file it is probably a copy of, when that exists.
    pub original: Option<String>,
    pub reason: String,
}

/// Whether `stem` (file name without extension) looks like a sync client's
/// copy; returns the probable original stem and why.
/// `devices`: this Mac's names as OneDrive appends them ("Alexs-MacBook-Pro").
pub fn conflict_stem(stem: &str, devices: &[String]) -> Option<(String, &'static str, bool)> {
    // (original stem, reason, explicit = the name itself says "conflict")
    static EXPLICIT: once_cell::sync::Lazy<regex::Regex> = once_cell::sync::Lazy::new(|| {
        regex::Regex::new(r"(?i)^(.*?)\s*[\(\[][^\)\]]*(conflict|konflikt|conflit|conflicto|conflitto)[^\)\]]*[\)\]]\s*$").expect("regex")
    });
    static NUMBERED: once_cell::sync::Lazy<regex::Regex> = once_cell::sync::Lazy::new(|| regex::Regex::new(r"^(.+?)(?: \((\d{1,2})\)| (\d{1,2}))$").expect("regex"));
    if let Some(c) = EXPLICIT.captures(stem) {
        let base = c[1].trim().to_string();
        if !base.is_empty() {
            return Some((base, "named as a conflict copy by the sync client", true));
        }
    }
    if let Some(c) = NUMBERED.captures(stem) {
        return Some((c[1].to_string(), "numbered copy (“Note (1)”, “Note 2”), how iCloud and Google Drive keep a second version", false));
    }
    for d in devices.iter().filter(|d| !d.is_empty()) {
        if let Some(base) = stem.strip_suffix(&format!("-{d}")) {
            if !base.is_empty() {
                return Some((base.to_string(), "this Mac’s name appended, how OneDrive keeps a second version", false));
            }
        }
    }
    None
}

/// What may be wrong in a synced vault.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct CloudHealth {
    pub location: Option<SyncLocation>,
    /// Where index and write lock live.
    pub state_dir: PathBuf,
    /// Whether that is inside the vault.
    pub state_in_vault: bool,
    pub conflicts: Vec<ConflictCopy>,
    /// Vault paths whose contents are online only.
    pub not_downloaded: Vec<String>,
    /// Leftover `.<name>.us-….tmp` files of an interrupted write.
    pub temp_files: Vec<String>,
    /// Lists were cut at [`HEALTH_LIMIT`] entries.
    pub truncated: bool,
}

pub const HEALTH_LIMIT: usize = 500;

/// Walk the vault (metadata only, no file is read) and report conflict
/// copies, online-only files and leftover temp files.
pub fn health(root: &Path, state_dir: &Path, location: Option<SyncLocation>, devices: &[String]) -> CloudHealth {
    let mut h = CloudHealth { location, state_dir: state_dir.to_path_buf(), state_in_vault: state_dir.starts_with(root), ..Default::default() };
    let skip_dir = |name: &str| name.starts_with('.') || name == "node_modules";
    let walker = walkdir::WalkDir::new(root).follow_links(false).into_iter().filter_entry(|e| e.depth() == 0 || !(e.file_type().is_dir() && skip_dir(&e.file_name().to_string_lossy())));
    let rel = |p: &Path| p.strip_prefix(root).unwrap_or(p).to_string_lossy().replace('\\', "/");
    fn push<T>(list: &mut Vec<T>, item: T, truncated: &mut bool) {
        if list.len() < HEALTH_LIMIT {
            list.push(item);
        } else {
            *truncated = true;
        }
    }
    for e in walker.filter_map(Result::ok) {
        if !e.file_type().is_file() {
            continue;
        }
        let name = e.file_name().to_string_lossy().to_string();
        let path = e.path();
        if let Some(target) = icloud_placeholder_target(&name) {
            let item = rel(&path.with_file_name(target));
            push(&mut h.not_downloaded, item, &mut h.truncated);
            continue;
        }
        if is_temp_file(&name) {
            push(&mut h.temp_files, rel(path), &mut h.truncated);
            continue;
        }
        if name.starts_with('.') {
            continue;
        }
        if e.metadata().map(|m| is_dataless(&m)).unwrap_or(false) {
            push(&mut h.not_downloaded, rel(path), &mut h.truncated);
        }
        let (stem, ext) = match name.rsplit_once('.') {
            Some((s, x)) if !s.is_empty() => (s.to_string(), format!(".{x}")),
            _ => (name.clone(), String::new()),
        };
        // `.canvas.json`, `.annotations.json`: compare the full double extension.
        let (stem, ext) = match stem.rsplit_once('.') {
            Some((s, x2)) if matches!(x2, "canvas" | "excalidraw" | "annotations") => (s.to_string(), format!(".{x2}{ext}")),
            _ => (stem, ext),
        };
        if let Some((base, reason, explicit)) = conflict_stem(&stem, devices) {
            let original = path.with_file_name(format!("{base}{ext}"));
            let exists = original.is_file();
            if exists || explicit {
                let item = ConflictCopy { path: rel(path), original: exists.then(|| rel(&original)), reason: reason.into() };
                push(&mut h.conflicts, item, &mut h.truncated);
            }
        }
    }
    h
}

/// This Mac's names the way OneDrive appends them to a conflict copy.
pub fn device_names() -> Vec<String> {
    let mut out = Vec::new();
    #[cfg(target_os = "macos")]
    for key in ["ComputerName", "LocalHostName"] {
        if let Ok(o) = std::process::Command::new("scutil").args(["--get", key]).output() {
            let name = String::from_utf8_lossy(&o.stdout).trim().to_string();
            if o.status.success() && !name.is_empty() {
                out.push(name.replace(' ', "-"));
            }
        }
    }
    if let Ok(h) = std::env::var("HOSTNAME") {
        out.push(h.trim_end_matches(".local").to_string());
    }
    // --- windows --- OneDrive appends the PC name (`Plan-DESKTOP-1A2B3C.md`).
    if let Ok(h) = std::env::var("COMPUTERNAME") {
        out.push(h);
    }
    out.sort();
    out.dedup();
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mkdir(p: &Path) -> PathBuf {
        std::fs::create_dir_all(p).unwrap();
        p.to_path_buf()
    }

    #[test]
    fn app_id_matches_the_config() {
        assert_eq!(APP_ID, crate::config::APP_ID);
    }

    #[test]
    fn detects_providers_by_path() {
        let home = Path::new("/Users/x");
        let g = detect_with(Path::new("/Users/x/Library/CloudStorage/GoogleDrive-alex.morgan@example.com/My Drive/Notes"), Some(home)).unwrap();
        assert_eq!((g.provider.as_str(), g.account.as_deref()), ("google_drive", Some("alex.morgan@example.com")));
        assert_eq!(g.root, PathBuf::from("/Users/x/Library/CloudStorage/GoogleDrive-alex.morgan@example.com"));
        let o = detect_with(Path::new("/Users/x/Library/CloudStorage/OneDrive-Contoso/Vault"), Some(home)).unwrap();
        assert_eq!((o.provider.as_str(), o.account.as_deref()), ("onedrive", Some("Contoso")));
        let i = detect_with(Path::new("/Users/x/Library/Mobile Documents/com~apple~CloudDocs/Slate"), Some(home)).unwrap();
        assert_eq!(i.provider, "icloud");
        assert_eq!(i.root, PathBuf::from("/Users/x/Library/Mobile Documents/com~apple~CloudDocs"));
        let d = detect_with(Path::new("/Users/x/Library/CloudStorage/Dropbox-Personal/Vault"), Some(home)).unwrap();
        assert_eq!((d.provider.as_str(), d.account.as_deref()), ("dropbox", Some("Personal")));
        let d2 = detect_with(Path::new("/Users/x/Dropbox/Vault"), Some(home)).unwrap();
        assert_eq!(d2.provider, "dropbox");
        let other = detect_with(Path::new("/Users/x/Library/CloudStorage/pCloud-me/V"), Some(home)).unwrap();
        assert_eq!((other.provider.as_str(), other.name.as_str()), ("file_provider", "pCloud"));
        assert!(detect_with(Path::new("/Users/x/Documents/Vault"), Some(home)).is_none());
        assert!(detect_with(Path::new("/Users/x/DropboxNotes/Vault"), Some(home)).is_none());
    }

    #[test]
    fn state_dir_is_local_cache_for_synced_folders_and_stable() {
        let dir = tempfile::tempdir().unwrap();
        let cache = dir.path().join("cache");
        let synced = crate::core::platform::canonicalize(&mkdir(&dir.path().join("Library/CloudStorage/GoogleDrive-x/My Drive/Vault"))).unwrap();
        let local = crate::core::platform::canonicalize(&mkdir(&dir.path().join("Documents/Vault"))).unwrap();
        let s1 = state_dir(&synced, &cache);
        assert!(s1.starts_with(cache.join("vaults")), "{}", s1.display());
        assert_eq!(s1, state_dir(&synced, &cache), "stable");
        assert!(s1.file_name().unwrap().to_string_lossy().starts_with("Vault-"));
        assert_ne!(vault_cache_dir(&cache, &synced), vault_cache_dir(&cache, &local), "different folders, different dirs");
        // A local folder (no cloud home in the path, local file system) keeps it in the vault.
        assert_eq!(state_dir_for(&local, &cache, None), local.join(META_DIR));
    }

    #[test]
    fn suggestions_read_only_and_find_my_drive_in_any_language() {
        let dir = tempfile::tempdir().unwrap();
        let home = dir.path();
        mkdir(&home.join("Library/Mobile Documents/com~apple~CloudDocs"));
        mkdir(&home.join("Library/CloudStorage/GoogleDrive-a@example.com/Meine Ablage"));
        mkdir(&home.join("Library/CloudStorage/GoogleDrive-a@example.com/Geteilte Ablagen"));
        mkdir(&home.join("Library/CloudStorage/GoogleDrive-b@example.com/My Drive"));
        mkdir(&home.join("Library/CloudStorage/GoogleDrive-signedout@example.com"));
        mkdir(&home.join("Library/CloudStorage/OneDrive-Personal"));
        mkdir(&home.join("Library/CloudStorage/Dropbox"));
        let before: Vec<_> = walkdir::WalkDir::new(home).into_iter().filter_map(Result::ok).map(|e| e.path().to_path_buf()).collect();
        let s = suggest_locations_for(crate::core::platform::Os::MacOs, home);
        let after: Vec<_> = walkdir::WalkDir::new(home).into_iter().filter_map(Result::ok).map(|e| e.path().to_path_buf()).collect();
        assert_eq!(before, after, "suggestions never write");
        let ids: Vec<_> = s.iter().map(|x| (x.label.as_str(), x.account.as_deref(), x.parent.strip_prefix(home).unwrap().to_string_lossy().replace('\\', "/"))).collect();
        assert_eq!(
            ids,
            vec![
                ("Documents", None, "Documents".into()),
                ("iCloud Drive", None, "Library/Mobile Documents/com~apple~CloudDocs".into()),
                ("Dropbox", None, "Library/CloudStorage/Dropbox".into()),
                ("Google Drive", Some("a@example.com"), "Library/CloudStorage/GoogleDrive-a@example.com/Meine Ablage".into()),
                ("Google Drive", Some("b@example.com"), "Library/CloudStorage/GoogleDrive-b@example.com/My Drive".into()),
                ("OneDrive", Some("Personal"), "Library/CloudStorage/OneDrive-Personal".into()),
            ]
        );
    }

    #[test]
    fn conflict_names() {
        let devices = vec!["Alexs-MacBook-Pro".to_string()];
        assert_eq!(conflict_stem("Note (1)", &devices).map(|c| c.0), Some("Note".into()));
        assert_eq!(conflict_stem("Note 2", &devices).map(|c| c.0), Some("Note".into()));
        assert_eq!(conflict_stem("Note (Alex's conflicted copy 2026-11-26)", &devices).map(|c| (c.0, c.2)), Some(("Note".into(), true)));
        assert_eq!(conflict_stem("Note (Konflikt 2026-11-26 10.00.12)", &devices).map(|c| c.0), Some("Note".into()));
        assert_eq!(conflict_stem("Note-Alexs-MacBook-Pro", &devices).map(|c| c.0), Some("Note".into()));
        assert_eq!(conflict_stem("Project plan", &devices), None);
        assert_eq!(conflict_stem("2026", &devices), None);
    }

    #[test]
    fn health_lists_conflicts_placeholders_and_temp_files() {
        let dir = tempfile::tempdir().unwrap();
        let root = crate::core::platform::canonicalize(dir.path()).unwrap(); // --- windows ---
        let w = |rel: &str| {
            let p = root.join(rel);
            std::fs::create_dir_all(p.parent().unwrap()).unwrap();
            std::fs::write(p, "x").unwrap();
        };
        w("Notes/Plan.md");
        w("Notes/Plan (1).md");
        w("Notes/Plan-Studio.md");
        w("Notes/Chapter 2.md"); // no "Chapter.md": not a conflict
        w("Notes/Offer (Konfliktkopie von Alex 2026-11-26).md");
        w("Board.canvas.json");
        w("Board 2.canvas.json");
        w("Notes/.Evicted.md.icloud");
        w("Notes/.Plan.md.us-123-4-0.tmp");
        w(".unboundslate/trash/x/Plan (1).md");
        let h = health(&root, &root.join(META_DIR), None, &["Studio".into()]);
        let mut paths: Vec<_> = h.conflicts.iter().map(|c| (c.path.as_str(), c.original.as_deref())).collect();
        paths.sort();
        assert_eq!(
            paths,
            vec![
                ("Board 2.canvas.json", Some("Board.canvas.json")),
                ("Notes/Offer (Konfliktkopie von Alex 2026-11-26).md", None),
                ("Notes/Plan (1).md", Some("Notes/Plan.md")),
                ("Notes/Plan-Studio.md", Some("Notes/Plan.md")),
            ]
        );
        assert_eq!(h.not_downloaded, vec!["Notes/Evicted.md".to_string()]);
        assert_eq!(h.temp_files, vec!["Notes/.Plan.md.us-123-4-0.tmp".to_string()]);
        assert!(h.state_in_vault);
    }

    #[test]
    fn atomic_write_temp_files_are_hidden_next_to_the_target_and_not_indexed() {
        let tmp = super::super::writelock::temp_path(Path::new("/v/Notes/Plan.md"));
        let name = tmp.file_name().unwrap().to_string_lossy().to_string();
        assert!(name.starts_with('.') && is_temp_file(&name), "{name}");
        // Same directory: the final rename stays inside one File Provider domain.
        assert_eq!(tmp.parent(), Some(Path::new("/v/Notes")));
        let dir = tempfile::tempdir().unwrap();
        let v = super::super::Vault::open_ephemeral(dir.path()).unwrap();
        assert!(v.is_ignored(&v.root().join("Notes").join(&name)));
        assert!(v.is_ignored(&v.root().join("Notes/.Evicted.md.icloud")), "iCloud placeholders are not indexed");
    }

    #[test]
    fn index_moves_out_of_a_vault_that_became_synced() {
        let dir = tempfile::tempdir().unwrap();
        let meta = mkdir(&dir.path().join("v/.unboundslate"));
        let state = dir.path().join("cache/vaults/v-1");
        std::fs::write(meta.join("index.sqlite"), "db").unwrap();
        std::fs::write(meta.join("index.sqlite-wal"), "wal").unwrap();
        std::fs::write(meta.join("write.lock"), "").unwrap();
        migrate_index(&meta, &state);
        assert_eq!(std::fs::read_to_string(state.join("index.sqlite")).unwrap(), "db");
        assert_eq!(std::fs::read_to_string(state.join("index.sqlite-wal")).unwrap(), "wal");
        assert!(!meta.join("index.sqlite").exists() && !meta.join("write.lock").exists());
    }
}
