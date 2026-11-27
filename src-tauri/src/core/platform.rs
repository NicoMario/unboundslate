//! --- windows ---
//! What differs between macOS and Windows (and, best effort, Linux), in one
//! place: the per-user folders, portable file names, replacing a file that
//! another program holds open, opening links and revealing files, child
//! processes without a console window, and what this build can do
//! ([`capabilities`], shown to agents in `get_schema` and in Settings).
//!
//! Everything that decides something takes the operating system and the
//! environment as arguments, so the Windows rules are unit-tested on a Mac
//! (see the tests at the bottom). Only the thin wrappers that run a program
//! or read the real environment are `cfg`-gated.

use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Duration;

use serde_json::{json, Value};

/// Same id as `crate::config::APP_ID` (the core does not depend on the app).
pub const APP_ID: &str = "dev.unboundslate.desktop";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Os {
    MacOs,
    Windows,
    Other,
}

impl Os {
    pub const fn current() -> Os {
        if cfg!(target_os = "macos") {
            Os::MacOs
        } else if cfg!(target_os = "windows") {
            Os::Windows
        } else {
            Os::Other
        }
    }

    pub fn id(self) -> &'static str {
        match self {
            Os::MacOs => "macos",
            Os::Windows => "windows",
            Os::Other => "other",
        }
    }
}

/// Reads one environment variable (injected in tests).
pub type Env<'a> = &'a dyn Fn(&str) -> Option<OsString>;

/// The real environment; empty values count as unset.
pub fn sys_env(key: &str) -> Option<OsString> {
    std::env::var_os(key).filter(|v| !v.is_empty())
}

// ---------------------------------------------------------------------------
// Per-user folders

/// The user's home folder: `%USERPROFILE%` on Windows (`HOME` is usually
/// unset there), `$HOME` elsewhere.
pub fn home_dir_with(os: Os, env: Env) -> Option<PathBuf> {
    match os {
        Os::Windows => env("USERPROFILE")
            .map(PathBuf::from)
            .or_else(|| match (env("HOMEDRIVE"), env("HOMEPATH")) {
                (Some(d), Some(p)) => {
                    let mut s = d;
                    s.push(p);
                    Some(PathBuf::from(s))
                }
                _ => None,
            })
            .or_else(|| env("HOME").map(PathBuf::from)),
        _ => env("HOME").map(PathBuf::from),
    }
}

pub fn home_dir() -> Option<PathBuf> {
    home_dir_with(Os::current(), &sys_env)
}

/// Machine-local settings (config.json, agent scopes):
/// `$UNBOUNDSLATE_CONFIG_DIR`, else
/// - macOS `~/Library/Application Support/<id>`,
/// - Windows `%APPDATA%\<id>` (AppData\Roaming, where Tauri's own
///   `app_config_dir` points too),
/// - elsewhere `$XDG_CONFIG_HOME/<id>` or `~/.config/<id>`.
pub fn config_dir_with(os: Os, env: Env) -> PathBuf {
    if let Some(dir) = env("UNBOUNDSLATE_CONFIG_DIR") {
        return PathBuf::from(dir);
    }
    let home = home_dir_with(os, env).unwrap_or_else(|| PathBuf::from("."));
    match os {
        Os::MacOs => home.join("Library").join("Application Support").join(APP_ID),
        Os::Windows => env("APPDATA").map(PathBuf::from).unwrap_or_else(|| home.join("AppData").join("Roaming")).join(APP_ID),
        Os::Other => env("XDG_CONFIG_HOME").map(PathBuf::from).unwrap_or_else(|| home.join(".config")).join(APP_ID),
    }
}

/// Derived, rebuildable data (the index and write lock of synced vaults):
/// `$UNBOUNDSLATE_CACHE_DIR`, else
/// - macOS `~/Library/Caches/<id>`,
/// - Windows `%LOCALAPPDATA%\<id>\cache` (AppData\Local: never roams),
/// - elsewhere `$XDG_CACHE_HOME/<id>` or `~/.cache/<id>`.
pub fn cache_dir_with(os: Os, env: Env) -> PathBuf {
    if let Some(dir) = env("UNBOUNDSLATE_CACHE_DIR") {
        return PathBuf::from(dir);
    }
    let home = home_dir_with(os, env).unwrap_or_else(|| PathBuf::from("."));
    match os {
        Os::MacOs => home.join("Library").join("Caches").join(APP_ID),
        Os::Windows => env("LOCALAPPDATA").map(PathBuf::from).unwrap_or_else(|| home.join("AppData").join("Local")).join(APP_ID).join("cache"),
        Os::Other => env("XDG_CACHE_HOME").map(PathBuf::from).unwrap_or_else(|| home.join(".cache")).join(APP_ID),
    }
}

/// `canonicalize` without Windows' `\\?\` prefix where that is safe
/// (`dunce`). A verbatim path does not accept `/` as a separator and never
/// equals the same folder spelled normally, which would break every
/// vault-relative path and every `starts_with` check. On macOS this is
/// `std::fs::canonicalize`.
pub fn canonicalize(path: &Path) -> std::io::Result<PathBuf> {
    dunce::canonicalize(path)
}

/// `~`-relative display of a path, with the platform's separator.
pub fn display_with_home(path: &Path, home: &Path) -> String {
    match path.strip_prefix(home) {
        Ok(rest) if !rest.as_os_str().is_empty() => format!("~{}{}", std::path::MAIN_SEPARATOR, rest.display()),
        Ok(_) => "~".into(),
        Err(_) => path.display().to_string(),
    }
}

// ---------------------------------------------------------------------------
// Portable file names
//
// Vaults are synced between Macs and PCs, so the app creates only names that
// Windows accepts, on every platform. Existing files with other names are
// read, indexed and edited as they are; only *new* names are checked.

/// Characters Windows does not allow in a file or folder name.
pub const WINDOWS_INVALID_CHARS: &[char] = &['<', '>', ':', '"', '/', '\\', '|', '?', '*'];

/// Longest file or folder name NTFS stores (UTF-16 code units).
pub const MAX_NAME_UNITS: usize = 255;

/// `CON`, `PRN`, `AUX`, `NUL`, `COM1`–`COM9`, `LPT1`–`LPT9` (also with the
/// superscript digits Windows 11 reserves), with or without an extension:
/// `con.md` and `Nul.canvas.json` cannot be created on Windows.
pub fn is_reserved_windows_name(name: &str) -> bool {
    let stem = name.split('.').next().unwrap_or("").trim_end_matches(' ').to_ascii_uppercase();
    match stem.as_str() {
        "CON" | "PRN" | "AUX" | "NUL" => true,
        s if s.len() >= 4 && (s.starts_with("COM") || s.starts_with("LPT")) => {
            let tail = &stem[3..];
            matches!(tail, "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "¹" | "²" | "³")
        }
        _ => false,
    }
}

/// Why `name` (one path component) cannot be created on Windows, if it cannot.
pub fn name_problem(name: &str) -> Option<String> {
    if name.is_empty() {
        return Some("an empty name".into());
    }
    if let Some(c) = name.chars().find(|c| WINDOWS_INVALID_CHARS.contains(c) || (*c as u32) < 32) {
        let shown = if (c as u32) < 32 { format!("control character U+{:04X}", c as u32) } else { format!("`{c}`") };
        return Some(format!("`{name}` contains {shown}, which Windows does not allow in file names (< > : \" / \\ | ? *)"));
    }
    if name.ends_with('.') || name.ends_with(' ') {
        return Some(format!("`{name}` ends with a dot or a space, which Windows drops"));
    }
    if is_reserved_windows_name(name) {
        return Some(format!("`{name}` is a reserved device name on Windows (CON, PRN, AUX, NUL, COM1–9, LPT1–9)"));
    }
    if name.encode_utf16().count() > MAX_NAME_UNITS {
        return Some(format!("`{}…` is longer than {MAX_NAME_UNITS} characters", name.chars().take(40).collect::<String>()));
    }
    None
}

/// Why the vault-relative path `rel` (always `/`-separated) cannot be
/// created on Windows, if it cannot. `\` is refused: in the vault and the
/// index every path uses `/`.
pub fn path_problem(rel: &str) -> Option<String> {
    if rel.contains('\\') {
        return Some(format!("`{rel}` uses `\\`; vault paths are written with `/`"));
    }
    rel.split('/').filter(|c| !c.is_empty()).find_map(name_problem)
}

/// Make a file stem Windows-safe: invalid and control characters become
/// spaces, runs of whitespace collapse, trailing dots and spaces go, and a
/// reserved device name gets a `_` (`CON` → `CON_`). Empty → `fallback`.
pub fn portable_stem(stem: &str, fallback: &str) -> String {
    let cleaned: String = stem.chars().map(|c| if WINDOWS_INVALID_CHARS.contains(&c) || c.is_control() { ' ' } else { c }).collect();
    let collapsed = cleaned.split_whitespace().collect::<Vec<_>>().join(" ");
    let mut out = collapsed.trim_end_matches(['.', ' ']).to_string();
    if out.is_empty() {
        return fallback.to_string();
    }
    if is_reserved_windows_name(&out) {
        out.push('_');
    }
    out
}

/// Another entry in `dir` whose name differs from `name` only in case
/// (`Plan.md` next to `plan.md`): two such files cannot both exist on
/// Windows or on a default macOS volume, and a sync client renames one.
pub fn case_twin(dir: &Path, name: &str) -> Option<String> {
    let lower = name.to_lowercase();
    std::fs::read_dir(dir).ok()?.filter_map(Result::ok).map(|e| e.file_name().to_string_lossy().to_string()).find(|n| n != name && n.to_lowercase() == lower)
}

/// Refuse to *create* `rel` (at `abs`, inside the vault `root`) under a name
/// Windows rejects: only components that do not exist yet are checked, so
/// existing files and folders with other names stay writable. A new file
/// whose name differs only in case from a sibling is refused too.
pub fn check_new_path(root: &Path, rel: &str, abs: &Path) -> super::error::CoreResult<()> {
    use super::error::CoreError;
    if std::fs::symlink_metadata(abs).is_ok() {
        return Ok(());
    }
    if rel.contains('\\') {
        return Err(CoreError::Invalid(format!("cannot create `{rel}`: vault paths are written with `/`, not `\\`")));
    }
    let mut cur = root.to_path_buf();
    for c in rel.split('/').filter(|c| !c.is_empty() && *c != ".") {
        let parent = cur.clone();
        cur.push(c);
        if std::fs::symlink_metadata(&cur).is_ok() {
            continue;
        }
        if let Some(problem) = name_problem(c) {
            return Err(CoreError::Invalid(format!("cannot create `{rel}`: {problem}. Choose another name (the vault must open on Windows too).")));
        }
        if let Some(twin) = case_twin(&parent, c) {
            return Err(CoreError::Invalid(format!("cannot create `{rel}`: `{twin}` already exists there and differs only in case; Windows and macOS treat both as the same name")));
        }
    }
    Ok(())
}

/// The vault-relative form of a relative path: components joined with `/`.
pub fn to_vault_path(rel: &Path) -> String {
    rel.components().map(|c| c.as_os_str().to_string_lossy()).collect::<Vec<_>>().join("/")
}

// ---------------------------------------------------------------------------
// Replacing a file atomically

/// Pauses between attempts to rename over a file Windows reports as in use
/// (about 1.3 s in total).
pub const REPLACE_RETRY_MS: &[u64] = &[10, 20, 40, 80, 160, 320, 640];

/// Whether a failed rename is worth retrying: on Windows a file that another
/// program (antivirus, search indexer, a sync client, an editor) has open
/// without `FILE_SHARE_DELETE` refuses the replace for a moment
/// (`ERROR_ACCESS_DENIED` 5, `ERROR_SHARING_VIOLATION` 32,
/// `ERROR_LOCK_VIOLATION` 33). On macOS a rename over an open file always
/// works, so nothing is retried there.
pub fn is_transient_replace_error(os: Os, e: &std::io::Error) -> bool {
    os == Os::Windows && (matches!(e.raw_os_error(), Some(5 | 32 | 33)) || e.kind() == std::io::ErrorKind::PermissionDenied)
}

/// Run `op` until it succeeds, fails for good, or the pauses are used up.
pub fn retry_replace(os: Os, delays: &[u64], sleep: &mut dyn FnMut(Duration), op: &mut dyn FnMut() -> std::io::Result<()>) -> std::io::Result<()> {
    let mut attempt = 0;
    loop {
        match op() {
            Ok(()) => return Ok(()),
            Err(e) if attempt < delays.len() && is_transient_replace_error(os, &e) => {
                sleep(Duration::from_millis(delays[attempt]));
                attempt += 1;
            }
            Err(e) => return Err(e),
        }
    }
}

/// `std::fs::rename(from, to)`, replacing `to`. On Windows the standard
/// library replaces an existing target (`MoveFileExW` with
/// `MOVEFILE_REPLACE_EXISTING`, or POSIX rename semantics where the file
/// system has them); a target held open by another program is retried.
pub fn replace_file(from: impl AsRef<Path>, to: impl AsRef<Path>) -> std::io::Result<()> {
    let (from, to) = (from.as_ref(), to.as_ref());
    retry_replace(Os::current(), REPLACE_RETRY_MS, &mut std::thread::sleep, &mut || std::fs::rename(from, to))
}

// ---------------------------------------------------------------------------
// Child processes, links, file manager

/// No console window for a child process of the GUI app on Windows (git,
/// gh, explorer). Without `CREATE_NO_WINDOW` every git call flashes one.
pub fn background(cmd: &mut Command) -> &mut Command {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

/// The program and arguments that open `url` in the default browser.
/// Windows: `rundll32 url.dll,FileProtocolHandler <url>` (no shell, so `&`
/// in an OAuth URL is not a command separator as it would be with `start`).
pub fn open_url_command(os: Os, url: &str) -> (String, Vec<String>) {
    match os {
        Os::MacOs => ("open".into(), vec![url.into()]),
        Os::Windows => ("rundll32".into(), vec!["url.dll,FileProtocolHandler".into(), url.into()]),
        Os::Other => ("xdg-open".into(), vec![url.into()]),
    }
}

/// Open a web link (`http`/`https` only) in the default browser.
pub fn open_url(url: &str) -> std::io::Result<()> {
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return Err(std::io::Error::new(std::io::ErrorKind::InvalidInput, "only http and https links are opened"));
    }
    let (prog, args) = open_url_command(Os::current(), url);
    background(Command::new(prog).args(args)).spawn().map(|_| ())
}

/// Show `path` selected in Finder / Explorer (a file manager window on the
/// folder elsewhere).
pub fn reveal(path: &Path) -> std::io::Result<()> {
    #[cfg(target_os = "macos")]
    {
        Command::new("open").arg("-R").arg(path).spawn().map(|_| ())
    }
    #[cfg(windows)]
    {
        // `explorer /select,"C:\a b\c.md"`: the quotes must follow the comma,
        // so the argument is passed raw. Explorer exits with 1 even on success.
        use std::os::windows::process::CommandExt;
        Command::new("explorer").raw_arg(format!("/select,\"{}\"", path.display())).spawn().map(|_| ())
    }
    #[cfg(not(any(target_os = "macos", windows)))]
    {
        let dir = if path.is_dir() { path } else { path.parent().unwrap_or(path) };
        Command::new("xdg-open").arg(dir).spawn().map(|_| ())
    }
}

/// "Finder" or "Explorer", for messages.
pub fn file_manager_name(os: Os) -> &'static str {
    match os {
        Os::MacOs => "Finder",
        Os::Windows => "Explorer",
        Os::Other => "the file manager",
    }
}

// ---------------------------------------------------------------------------
// The global quick-capture shortcut

/// The default global shortcut for quick capture, as the UI writes it.
/// Windows reserves Alt+Space for the window menu of every program, so it
/// gets Ctrl+Alt+Space there.
pub fn capture_shortcut_label(os: Os) -> &'static str {
    match os {
        Os::MacOs => "⌥Space",
        _ => "Ctrl+Alt+Space",
    }
}

// ---------------------------------------------------------------------------
// Capabilities

/// The secret store of this build.
pub fn secret_store_name(os: Os) -> &'static str {
    match os {
        Os::MacOs => "macOS Keychain",
        Os::Windows => "Windows Credential Manager",
        Os::Other => "Secret Service (if available)",
    }
}

/// What this build can do on this platform. `ocr`: the name of the text
/// recognizer in use, if any.
pub fn capabilities_for(os: Os, ocr: Option<&str>) -> Value {
    let ocr_note = match (ocr, os) {
        (Some(_), _) => "Text in images, screenshots and handwriting is recognized on this device and indexed.",
        (None, Os::MacOs) => "Text recognition is off for this vault.",
        (None, _) => "Text recognition is not available on this platform: images, PDFs and handwriting are stored, shown and searchable by name and PDF text, but text inside images and ink is not recognized.",
    };
    json!({
        "os": os.id(),
        "ocr": {"available": ocr.is_some(), "engine": ocr, "note": ocr_note},
        "secrets": secret_store_name(os),
        "file_manager": file_manager_name(os),
        "modifier": if os == Os::MacOs { "Cmd" } else { "Ctrl" },
        "capture_shortcut": capture_shortcut_label(os),
        "paths": "vault paths always use `/`; new file names must be valid on Windows (no < > : \" \\ | ? *, no trailing dot or space, not CON/PRN/AUX/NUL/COM1-9/LPT1-9)",
    })
}

pub fn capabilities(ocr: Option<&str>) -> Value {
    capabilities_for(Os::current(), ocr)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    fn env_of(pairs: &[(&str, &str)]) -> impl Fn(&str) -> Option<OsString> {
        let map: HashMap<String, String> = pairs.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect();
        move |k: &str| map.get(k).map(OsString::from)
    }

    #[test]
    fn windows_folders_come_from_the_profile_variables() {
        let env = env_of(&[("USERPROFILE", r"C:\Users\alex"), ("APPDATA", r"C:\Users\alex\AppData\Roaming"), ("LOCALAPPDATA", r"C:\Users\alex\AppData\Local")]);
        assert_eq!(home_dir_with(Os::Windows, &env), Some(PathBuf::from(r"C:\Users\alex")));
        assert_eq!(config_dir_with(Os::Windows, &env), PathBuf::from(r"C:\Users\alex\AppData\Roaming").join(APP_ID));
        assert_eq!(cache_dir_with(Os::Windows, &env), PathBuf::from(r"C:\Users\alex\AppData\Local").join(APP_ID).join("cache"));
        // Without APPDATA the profile decides; HOMEDRIVE + HOMEPATH without USERPROFILE.
        let bare = env_of(&[("HOMEDRIVE", "D:"), ("HOMEPATH", r"\Users\alex")]);
        assert_eq!(home_dir_with(Os::Windows, &bare), Some(PathBuf::from(r"D:\Users\alex")));
        assert_eq!(config_dir_with(Os::Windows, &bare), PathBuf::from(r"D:\Users\alex").join("AppData").join("Roaming").join(APP_ID));
    }

    #[test]
    fn macos_and_overrides_stay_as_they_were() {
        let env = env_of(&[("HOME", "/Users/alex")]);
        assert_eq!(config_dir_with(Os::MacOs, &env), PathBuf::from("/Users/alex/Library/Application Support/dev.unboundslate.desktop"));
        assert_eq!(cache_dir_with(Os::MacOs, &env), PathBuf::from("/Users/alex/Library/Caches/dev.unboundslate.desktop"));
        let over = env_of(&[("HOME", "/Users/alex"), ("UNBOUNDSLATE_CONFIG_DIR", "/tmp/cfg"), ("UNBOUNDSLATE_CACHE_DIR", "/tmp/cache"), ("USERPROFILE", r"C:\Users\alex")]);
        for os in [Os::MacOs, Os::Windows, Os::Other] {
            assert_eq!(config_dir_with(os, &over), PathBuf::from("/tmp/cfg"));
            assert_eq!(cache_dir_with(os, &over), PathBuf::from("/tmp/cache"));
        }
        let xdg = env_of(&[("HOME", "/home/alex"), ("XDG_CONFIG_HOME", "/home/alex/.cfg")]);
        assert_eq!(config_dir_with(Os::Other, &xdg), PathBuf::from("/home/alex/.cfg").join(APP_ID));
        assert_eq!(cache_dir_with(Os::Other, &xdg), PathBuf::from("/home/alex/.cache").join(APP_ID));
    }

    #[test]
    fn reserved_names_with_and_without_extension() {
        for n in ["CON", "con", "con.md", "Nul.canvas.json", "PRN", "aux.txt", "COM1", "lpt9.md", "COM¹", "CON .md"] {
            assert!(is_reserved_windows_name(n), "{n}");
            assert!(name_problem(n).is_some(), "{n}");
        }
        for n in ["CONSOLE.md", "COM0", "COM10", "LPT", "nullable.md", "Con-call.md", "Acme.md", "communication.md"] {
            assert!(!is_reserved_windows_name(n), "{n}");
        }
    }

    #[test]
    fn invalid_characters_trailing_dots_and_length() {
        for n in ["a:b.md", "what?.md", "x*y", "a<b", "a>b", "q\"uote", "pipe|d", "back\\slash", "tab\there", "Note.", "Note ", "Note.md."] {
            assert!(name_problem(n).is_some(), "{n}");
        }
        for n in ["Plan.md", "Meeting 2026-11-27 1030.md", "Notizen über Ärger.md", "日本語.md", ".hidden", "a.b.c.md", "Acme (conflict editor 2026-11-27 101112).md"] {
            assert_eq!(name_problem(n), None, "{n}");
        }
        assert!(name_problem(&"x".repeat(256)).is_some());
        assert_eq!(name_problem(&"x".repeat(255)), None);
        // 255 UTF-16 units, not bytes: 200 umlauts are 400 bytes but fine.
        assert_eq!(name_problem(&"ä".repeat(200)), None);
    }

    #[test]
    fn vault_paths_use_forward_slashes() {
        assert_eq!(path_problem("Clients/Acme/Plan.md"), None);
        assert!(path_problem(r"Clients\Acme\Plan.md").unwrap().contains('/'));
        assert!(path_problem("Clients/CON/Plan.md").is_some());
        assert!(path_problem("Clients/Acme./Plan.md").is_some());
        assert_eq!(to_vault_path(&Path::new("Clients").join("Acme").join("Plan.md")), "Clients/Acme/Plan.md");
    }

    #[test]
    fn portable_stems() {
        assert_eq!(portable_stem("Q3: plan / review?", "Untitled"), "Q3 plan review");
        assert_eq!(portable_stem("con", "Untitled"), "con_");
        assert_eq!(portable_stem("Notes...", "Untitled"), "Notes");
        assert_eq!(portable_stem("  . ", "Untitled"), "Untitled");
        assert_eq!(portable_stem("Globex", "Untitled"), "Globex");
        assert_eq!(name_problem(&format!("{}.md", portable_stem("LPT1", "x"))), None);
    }

    #[test]
    fn case_twins_are_found() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("Plan.md"), "x").unwrap();
        // Does not matter whether the volume is case-insensitive: the other spelling is reported.
        assert_eq!(case_twin(dir.path(), "plan.md").as_deref(), Some("Plan.md"));
        assert_eq!(case_twin(dir.path(), "Plan.md"), None);
        assert_eq!(case_twin(dir.path(), "Other.md"), None);
    }

    fn os_err(code: i32) -> std::io::Error {
        std::io::Error::from_raw_os_error(code)
    }

    #[test]
    fn replace_retries_a_file_in_use_on_windows_only() {
        // Windows: two sharing violations, then success.
        let mut calls = 0;
        let mut slept = vec![];
        let r = retry_replace(Os::Windows, REPLACE_RETRY_MS, &mut |d| slept.push(d), &mut || {
            calls += 1;
            if calls <= 2 {
                Err(os_err(32))
            } else {
                Ok(())
            }
        });
        assert!(r.is_ok());
        assert_eq!(calls, 3);
        assert_eq!(slept, vec![Duration::from_millis(10), Duration::from_millis(20)]);
        // A file that stays locked: gives up after every pause.
        let mut calls = 0;
        let r = retry_replace(Os::Windows, REPLACE_RETRY_MS, &mut |_| {}, &mut || {
            calls += 1;
            Err(std::io::Error::new(std::io::ErrorKind::PermissionDenied, "in use"))
        });
        assert!(r.is_err());
        assert_eq!(calls, REPLACE_RETRY_MS.len() + 1);
        // A permanent error is not retried; on macOS nothing is.
        let mut calls = 0;
        assert!(retry_replace(Os::Windows, REPLACE_RETRY_MS, &mut |_| {}, &mut || {
            calls += 1;
            Err(std::io::Error::new(std::io::ErrorKind::NotFound, "gone"))
        })
        .is_err());
        assert_eq!(calls, 1);
        let mut calls = 0;
        assert!(retry_replace(Os::MacOs, REPLACE_RETRY_MS, &mut |_| {}, &mut || {
            calls += 1;
            Err(std::io::Error::new(std::io::ErrorKind::PermissionDenied, "denied"))
        })
        .is_err());
        assert_eq!(calls, 1);
    }

    #[test]
    fn replace_file_overwrites_an_existing_target() {
        let dir = tempfile::tempdir().unwrap();
        let (a, b) = (dir.path().join("a.tmp"), dir.path().join("b.md"));
        std::fs::write(&b, "old").unwrap();
        std::fs::write(&a, "new").unwrap();
        replace_file(&a, &b).unwrap();
        assert_eq!(std::fs::read_to_string(&b).unwrap(), "new");
        assert!(!a.exists());
    }

    #[test]
    fn links_open_without_a_shell() {
        let url = "https://accounts.google.com/o/oauth2/v2/auth?client_id=x&redirect_uri=http://127.0.0.1:1/&scope=a";
        let (prog, args) = open_url_command(Os::Windows, url);
        assert_eq!(prog, "rundll32");
        assert_eq!(args, vec!["url.dll,FileProtocolHandler".to_string(), url.to_string()]);
        assert_eq!(open_url_command(Os::MacOs, url), ("open".into(), vec![url.into()]));
        assert!(open_url("file:///etc/passwd").is_err());
    }

    #[test]
    fn capabilities_say_what_is_missing() {
        let win = capabilities_for(Os::Windows, None);
        assert_eq!(win["os"], "windows");
        assert_eq!(win["ocr"]["available"], false);
        assert!(win["ocr"]["note"].as_str().unwrap().contains("not available on this platform"));
        assert_eq!(win["secrets"], "Windows Credential Manager");
        assert_eq!(win["capture_shortcut"], "Ctrl+Alt+Space");
        let mac = capabilities_for(Os::MacOs, Some("vision"));
        assert_eq!(mac["ocr"]["available"], true);
        assert_eq!(mac["modifier"], "Cmd");
    }

    #[test]
    fn home_relative_display() {
        let home = Path::new("/Users/alex");
        assert_eq!(display_with_home(Path::new("/Users/alex"), home), "~");
        assert_eq!(display_with_home(&home.join("Documents"), home), format!("~{}Documents", std::path::MAIN_SEPARATOR));
        assert_eq!(display_with_home(Path::new("/Volumes/X"), home), "/Volumes/X");
    }
}
