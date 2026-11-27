//! --- windows ---
//! Cloud folders on Windows (see core/cloud.rs for macOS and the shared
//! rules).
//!
//! | Provider | Where it lives on Windows |
//! |---|---|
//! | OneDrive | `%OneDrive%`, `%OneDriveConsumer%`, `%OneDriveCommercial%`; folders `%UserProfile%\OneDrive` and `%UserProfile%\OneDrive - <Organisation>` |
//! | Google Drive for desktop | a virtual drive (`G:\My Drive`, localised, letter configurable); in mirror mode `%UserProfile%\My Drive` |
//! | Dropbox | `%UserProfile%\Dropbox`, or the paths in `%APPDATA%\Dropbox\info.json` / `%LOCALAPPDATA%\Dropbox\info.json` |
//! | iCloud for Windows | `%UserProfile%\iCloudDrive` |
//! | Box Drive | `%UserProfile%\Box` |
//! | network | UNC paths (`\\server\share\…`) |
//!
//! Windows paths are case-insensitive and may carry the `\\?\` prefix, so
//! the rules here work on the path as a string, split on `\` and `/`, and
//! compare without case. That also lets the tests run on a Mac with
//! injected Windows paths and environment.

use std::path::{Path, PathBuf};

use super::cloud::{location, LocationSuggestion, SyncLocation, GOOGLE_MY_DRIVE, GOOGLE_OTHER};
use super::platform::Env;

/// `C:\Users\alex\OneDrive` → (`C:`, [`Users`, `alex`, `OneDrive`]);
/// `\\?\C:\…` → `C:`; `\\server\share\x` and `\\?\UNC\server\share\x` →
/// (`\\server\share`, [`x`]). A path without a drive or share has an empty prefix.
pub fn split(path: &str) -> (String, Vec<String>) {
    let mut p = path.replace('/', "\\");
    if let Some(rest) = p.strip_prefix(r"\\?\UNC\") {
        p = format!(r"\\{rest}");
    } else if let Some(rest) = p.strip_prefix(r"\\?\") {
        p = rest.to_string();
    }
    let parts = |s: &str| s.split('\\').filter(|c| !c.is_empty() && *c != ".").map(str::to_string).collect::<Vec<_>>();
    if let Some(rest) = p.strip_prefix(r"\\") {
        let mut it = rest.splitn(3, '\\');
        let server = it.next().unwrap_or("");
        let share = it.next().unwrap_or("");
        return (format!(r"\\{server}\{share}"), parts(it.next().unwrap_or("")));
    }
    let b = p.as_bytes();
    if b.len() >= 2 && b[1] == b':' && b[0].is_ascii_alphabetic() {
        return (p[..2].to_ascii_uppercase(), parts(&p[2..]));
    }
    (String::new(), parts(&p))
}

/// The path of `prefix` and the first `n` components, spelled the Windows way.
fn join(prefix: &str, comps: &[String]) -> PathBuf {
    PathBuf::from(format!("{prefix}\\{}", comps.join("\\")))
}

fn eq(a: &str, b: &str) -> bool {
    a.to_lowercase() == b.to_lowercase()
}

/// `s` without `prefix` (compared without case), if it starts with it.
fn strip_ci<'a>(s: &'a str, prefix: &str) -> Option<&'a str> {
    let head = s.get(..prefix.len())?;
    eq(head, prefix).then(|| &s[prefix.len()..])
}

/// The components of `path` after `base`, if `path` is inside it (case-insensitive).
fn inside<'a>(path: &'a (String, Vec<String>), base: &(String, Vec<String>)) -> Option<&'a [String]> {
    if !eq(&path.0, &base.0) || path.1.len() < base.1.len() {
        return None;
    }
    base.1.iter().zip(&path.1).all(|(a, b)| eq(a, b)).then(|| &path.1[base.1.len()..])
}

/// What a folder directly in the user profile is, if it is a sync root.
fn profile_folder(name: &str, root: PathBuf) -> Option<SyncLocation> {
    if eq(name, "OneDrive") {
        return Some(location("onedrive", "OneDrive", None, root));
    }
    if let Some(org) = strip_ci(name, "OneDrive - ").filter(|o| !o.trim().is_empty()) {
        return Some(location("onedrive", "OneDrive", Some(org.trim().to_string()), root));
    }
    if eq(name, "Dropbox") {
        return Some(location("dropbox", "Dropbox", None, root));
    }
    if let Some(acc) = strip_ci(name, "Dropbox (").and_then(|r| r.strip_suffix(')')) {
        return Some(location("dropbox", "Dropbox", Some(acc.to_string()), root));
    }
    if eq(name, "iCloudDrive") {
        return Some(location("icloud", "iCloud Drive", None, root));
    }
    if eq(name, "Box") {
        return Some(location("box", "Box", None, root));
    }
    if eq(name, "Google Drive") || GOOGLE_MY_DRIVE.iter().any(|g| eq(g, name)) {
        return Some(location("google_drive", "Google Drive", None, root));
    }
    None
}

/// Where a Windows `path` is synced, if anywhere. `home`: the user profile;
/// `roots`: sync roots known from the environment ([`roots`]).
pub fn detect(path: &str, home: Option<&str>, roots: &[SyncLocation]) -> Option<SyncLocation> {
    let p = split(path);
    // Roots the providers announce win: they know renamed and moved folders.
    let mut best: Option<(usize, &SyncLocation)> = None;
    for r in roots {
        let rs = split(&r.root.to_string_lossy());
        if inside(&p, &rs).is_some() && best.is_none_or(|(n, _)| rs.1.len() > n) {
            best = Some((rs.1.len(), r));
        }
    }
    if let Some((_, r)) = best {
        return Some(r.clone());
    }
    if let Some(home) = home {
        let h = split(home);
        if let Some(rest) = inside(&p, &h) {
            if let Some(first) = rest.first() {
                let mut root = h.1.clone();
                root.push(first.clone());
                if let Some(loc) = profile_folder(first, join(&h.0, &root)) {
                    return Some(loc);
                }
            }
        }
    }
    // Google Drive for desktop: `<letter>:\My Drive\…`, `<letter>:\Shared drives\…`.
    if p.0.len() == 2 {
        if let Some(first) = p.1.first() {
            if GOOGLE_MY_DRIVE.iter().chain(GOOGLE_OTHER).any(|g| eq(g, first)) {
                return Some(location("google_drive", "Google Drive", None, join(&p.0, std::slice::from_ref(first))));
            }
        }
    }
    unc_network(path)
}

/// A UNC path (`\\server\share\…`) is on a network share.
pub fn unc_network(path: &str) -> Option<SyncLocation> {
    let (prefix, _) = split(path);
    prefix.starts_with(r"\\").then(|| location("network", "Network share", None, PathBuf::from(&prefix)))
}

/// Dropbox's `info.json`: `{"personal": {"path": "C:\\Users\\alex\\Dropbox", …}, "business": {…}}`.
pub fn parse_dropbox_info(text: &str) -> Vec<SyncLocation> {
    let Ok(serde_json::Value::Object(map)) = serde_json::from_str::<serde_json::Value>(text) else { return vec![] };
    let mut out: Vec<SyncLocation> = map
        .iter()
        .filter_map(|(kind, v)| {
            let path = v.get("path")?.as_str()?.trim();
            if path.is_empty() {
                return None;
            }
            let account = match kind.as_str() {
                "personal" => "Personal".to_string(),
                "business" => "Business".to_string(),
                other => other.to_string(),
            };
            Some(location("dropbox", "Dropbox", Some(account), PathBuf::from(path)))
        })
        .collect();
    out.sort_by(|a, b| a.root.cmp(&b.root));
    out
}

/// Sync roots announced by the environment: the OneDrive variables and
/// Dropbox's `info.json`. `read` reads a file (injected in tests).
pub fn roots(env: Env, read: &dyn Fn(&Path) -> Option<String>) -> Vec<SyncLocation> {
    let mut out: Vec<SyncLocation> = Vec::new();
    for var in ["OneDriveCommercial", "OneDriveConsumer", "OneDrive"] {
        let Some(v) = env(var) else { continue };
        let root = PathBuf::from(v);
        let s = root.to_string_lossy().to_string();
        if out.iter().any(|o| eq(&o.root.to_string_lossy(), &s)) {
            continue;
        }
        let folder = split(&s).1.last().cloned().unwrap_or_default();
        let account = if let Some(org) = strip_ci(&folder, "OneDrive - ").filter(|o| !o.trim().is_empty()) {
            Some(org.trim().to_string())
        } else if var == "OneDriveConsumer" {
            Some("Personal".to_string())
        } else {
            None
        };
        out.push(location("onedrive", "OneDrive", account, root));
    }
    for var in ["APPDATA", "LOCALAPPDATA"] {
        let Some(base) = env(var) else { continue };
        let info = PathBuf::from(format!("{}\\Dropbox\\info.json", base.to_string_lossy().trim_end_matches('\\')));
        if let Some(text) = read(&info) {
            for d in parse_dropbox_info(&text) {
                if !out.iter().any(|o| eq(&o.root.to_string_lossy(), &d.root.to_string_lossy())) {
                    out.push(d);
                }
            }
        }
    }
    out
}

/// [`roots`] of this computer.
pub fn system_roots() -> Vec<SyncLocation> {
    roots(&super::platform::sys_env, &|p| std::fs::read_to_string(p).ok())
}

/// Drive letters where Google Drive for desktop may be mounted (`D:\`–`Z:\`
/// that exist). Only the drive root is looked at.
pub fn drive_letters() -> Vec<PathBuf> {
    (b'D'..=b'Z').map(|l| PathBuf::from(format!("{}:\\", l as char))).filter(|p| p.is_dir()).collect()
}

fn dir_names(dir: &Path) -> Vec<String> {
    let mut names: Vec<String> = std::fs::read_dir(dir)
        .map(|rd| rd.filter_map(Result::ok).filter(|e| e.file_type().map(|t| t.is_dir()).unwrap_or(false)).map(|e| e.file_name().to_string_lossy().to_string()).collect())
        .unwrap_or_default();
    names.sort();
    names
}

/// Cloud folders on this PC where a new vault can go (after `Documents`).
/// Reads directory names only.
pub fn suggest(home: &Path, roots: &[SyncLocation], drives: &[PathBuf]) -> Vec<LocationSuggestion> {
    let mut out: Vec<LocationSuggestion> = Vec::new();
    let push = |id: String, parent: PathBuf, loc: &SyncLocation, out: &mut Vec<LocationSuggestion>| {
        if parent.is_dir() && !out.iter().any(|s| s.parent == parent) {
            out.push(LocationSuggestion { id, parent, label: loc.name.clone(), account: loc.account.clone(), hint: loc.hint.clone(), provider: Some(loc.provider.clone()) });
        }
    };
    for r in roots {
        push(format!("{}:{}", r.provider, r.account.clone().unwrap_or_default()), r.root.clone(), r, &mut out);
    }
    for name in dir_names(home) {
        let root = home.join(&name);
        if let Some(loc) = profile_folder(&name, root.clone()) {
            push(format!("profile:{name}"), root, &loc, &mut out);
        }
    }
    for d in drives {
        let names = dir_names(d);
        if let Some(my) = names.iter().find(|n| GOOGLE_MY_DRIVE.iter().any(|g| eq(g, n))) {
            let loc = location("google_drive", "Google Drive", None, d.join(my));
            push(format!("drive:{}", d.display()), d.join(my), &loc, &mut out);
        }
    }
    out
}

/// Windows file attributes of a placeholder whose contents are online only
/// (OneDrive Files On-Demand, other cloud filter drivers):
/// `FILE_ATTRIBUTE_OFFLINE` 0x1000, `RECALL_ON_OPEN` 0x40000,
/// `RECALL_ON_DATA_ACCESS` 0x400000. Reading such a file starts a download.
pub fn is_online_only(attributes: u32) -> bool {
    attributes & (0x1000 | 0x0004_0000 | 0x0040_0000) != 0
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;
    use std::ffi::OsString;

    fn env_of(pairs: &[(&str, &str)]) -> impl Fn(&str) -> Option<OsString> {
        let map: HashMap<String, String> = pairs.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect();
        move |k: &str| map.get(k).map(OsString::from)
    }

    #[test]
    fn splits_drive_unc_and_verbatim_paths() {
        assert_eq!(split(r"C:\Users\alex\OneDrive\Notes"), ("C:".into(), vec!["Users".into(), "alex".into(), "OneDrive".into(), "Notes".into()]));
        assert_eq!(split(r"\\?\c:\Users\alex").0, "C:");
        assert_eq!(split(r"\\nas\team\Vault"), (r"\\nas\team".into(), vec!["Vault".into()]));
        assert_eq!(split(r"\\?\UNC\nas\team\Vault").0, r"\\nas\team");
        assert_eq!(split("C:/Users/alex").1, vec!["Users".to_string(), "alex".to_string()]);
    }

    #[test]
    fn detects_profile_folders_case_insensitively() {
        let home = Some(r"C:\Users\alex");
        let o = detect(r"C:\Users\alex\OneDrive\Vault", home, &[]).unwrap();
        assert_eq!((o.provider.as_str(), o.account.as_deref()), ("onedrive", None));
        assert_eq!(o.root, PathBuf::from(r"C:\Users\alex\OneDrive"));
        let b = detect(r"c:\users\ALEX\OneDrive - Contoso\Projects\Vault", home, &[]).unwrap();
        assert_eq!((b.provider.as_str(), b.account.as_deref()), ("onedrive", Some("Contoso")));
        assert_eq!(detect(r"C:\Users\alex\Dropbox\Vault", home, &[]).unwrap().provider, "dropbox");
        assert_eq!(detect(r"C:\Users\alex\Dropbox (Globex)\Vault", home, &[]).unwrap().account.as_deref(), Some("Globex"));
        assert_eq!(detect(r"C:\Users\alex\iCloudDrive\Slate", home, &[]).unwrap().provider, "icloud");
        assert_eq!(detect(r"C:\Users\alex\My Drive\Slate", home, &[]).unwrap().provider, "google_drive");
        assert_eq!(detect(r"\\?\C:\Users\alex\OneDrive\Vault", home, &[]).unwrap().provider, "onedrive");
        assert!(detect(r"C:\Users\alex\Documents\Vault", home, &[]).is_none());
        assert!(detect(r"C:\Users\alex\DropboxNotes\Vault", home, &[]).is_none());
        assert!(detect(r"C:\Users\alex\OneDriveBackup\Vault", home, &[]).is_none());
        assert!(detect(r"C:\Users\alex\Ärgerliche Ordnernamen\Vault", home, &[]).is_none(), "no panic on non-ASCII names");
        assert!(detect(r"D:\Vaults\Acme", home, &[]).is_none());
    }

    #[test]
    fn detects_google_drive_letters_and_network_shares() {
        let g = detect(r"G:\My Drive\Notes", None, &[]).unwrap();
        assert_eq!((g.provider.as_str(), g.root.clone()), ("google_drive", PathBuf::from(r"G:\My Drive")));
        assert_eq!(detect(r"H:\Meine Ablage\Vault", None, &[]).unwrap().provider, "google_drive");
        assert_eq!(detect(r"G:\Shared drives\Team\Vault", None, &[]).unwrap().provider, "google_drive");
        let n = detect(r"\\nas\team\Vault", None, &[]).unwrap();
        assert_eq!((n.provider.as_str(), n.root.clone()), ("network", PathBuf::from(r"\\nas\team")));
        assert!(detect(r"G:\Projects\Vault", None, &[]).is_none());
    }

    #[test]
    fn environment_roots_win_and_carry_the_account() {
        let env = env_of(&[
            ("OneDrive", r"C:\Users\alex\OneDrive - Contoso"),
            ("OneDriveCommercial", r"C:\Users\alex\OneDrive - Contoso"),
            ("OneDriveConsumer", r"D:\Sync\OneDrive"),
            ("APPDATA", r"C:\Users\alex\AppData\Roaming"),
            ("LOCALAPPDATA", r"C:\Users\alex\AppData\Local"),
        ]);
        let read = |p: &Path| {
            (p.to_string_lossy() == r"C:\Users\alex\AppData\Local\Dropbox\info.json").then(|| r#"{"personal": {"path": "E:\\Dropbox", "host": 1}, "business": {"path": "E:\\Dropbox (Globex)"}}"#.to_string())
        };
        let r = roots(&env, &read);
        let summary: Vec<_> = r.iter().map(|l| (l.provider.as_str(), l.account.as_deref(), l.root.to_string_lossy().to_string())).collect();
        assert_eq!(
            summary,
            vec![
                ("onedrive", Some("Contoso"), r"C:\Users\alex\OneDrive - Contoso".to_string()),
                ("onedrive", Some("Personal"), r"D:\Sync\OneDrive".to_string()),
                ("dropbox", Some("Personal"), r"E:\Dropbox".to_string()),
                ("dropbox", Some("Business"), r"E:\Dropbox (Globex)".to_string()),
            ]
        );
        // A relocated OneDrive (not in the profile) is found through the variable.
        assert_eq!(detect(r"d:\sync\onedrive\Vault", Some(r"C:\Users\alex"), &r).unwrap().account.as_deref(), Some("Personal"));
        // `E:\Dropbox (Globex)` is its own root, not a folder inside `E:\Dropbox`.
        assert_eq!(detect(r"E:\Dropbox (Globex)\V", None, &r).unwrap().account.as_deref(), Some("Business"));
        assert!(parse_dropbox_info("not json").is_empty());
    }

    #[test]
    fn suggestions_on_a_pc() {
        let dir = tempfile::tempdir().unwrap();
        let home = dir.path().join("alex");
        for d in ["Documents", "OneDrive", "OneDrive - Contoso", "Dropbox", "iCloudDrive", "Music"] {
            std::fs::create_dir_all(home.join(d)).unwrap();
        }
        let g = dir.path().join("G");
        std::fs::create_dir_all(g.join("My Drive")).unwrap();
        std::fs::create_dir_all(g.join("Shared drives")).unwrap();
        let empty = dir.path().join("H");
        std::fs::create_dir_all(&empty).unwrap();
        let roots = vec![location("onedrive", "OneDrive", Some("Contoso".into()), home.join("OneDrive - Contoso"))];
        let before: Vec<_> = walkdir::WalkDir::new(dir.path()).into_iter().filter_map(Result::ok).map(|e| e.path().to_path_buf()).collect();
        let s = suggest(&home, &roots, &[g.clone(), empty]);
        let after: Vec<_> = walkdir::WalkDir::new(dir.path()).into_iter().filter_map(Result::ok).map(|e| e.path().to_path_buf()).collect();
        assert_eq!(before, after, "suggestions never write");
        let got: Vec<_> = s.iter().map(|x| (x.label.as_str(), x.account.as_deref(), x.parent.clone())).collect();
        assert_eq!(
            got,
            vec![
                ("OneDrive", Some("Contoso"), home.join("OneDrive - Contoso")),
                ("Dropbox", None, home.join("Dropbox")),
                ("OneDrive", None, home.join("OneDrive")),
                ("iCloud Drive", None, home.join("iCloudDrive")),
                ("Google Drive", None, g.join("My Drive")),
            ]
        );
    }

    #[test]
    fn online_only_attributes() {
        assert!(is_online_only(0x0040_0000 | 0x20));
        assert!(is_online_only(0x1000));
        assert!(!is_online_only(0x20 | 0x80));
    }
}
