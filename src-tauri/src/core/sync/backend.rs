//! Sync backends: dumb key-value stores for sealed blobs. Keys look like
//! `store.json`, `devices/<device>.json` and `blobs/ab/<id>`; none contains
//! a file name or anything derived from content without the key.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};

use crate::core::error::{CoreError, CoreResult};

/// A remote (or folder) store for encrypted sync data.
///
/// Every key is written by one device only (its manifest) or is content
/// addressed (blobs), so backends need no locking or compare-and-swap.
pub trait SyncBackend: Send + Sync {
    /// Short description for the UI (`Folder ~/Dropbox/Slate`).
    fn label(&self) -> String;
    fn get(&self, key: &str) -> CoreResult<Option<Vec<u8>>>;
    fn put(&self, key: &str, data: &[u8]) -> CoreResult<()>;
    /// Keys of the objects directly inside `dir` (e.g. `devices`), as full keys.
    fn list(&self, dir: &str) -> CoreResult<Vec<String>>;
    fn exists(&self, key: &str) -> CoreResult<bool> {
        Ok(self.get(key)?.is_some())
    }
    /// Called before a sync reads anything (Git: pull).
    fn refresh(&self) -> CoreResult<()> {
        Ok(())
    }
    /// Called after a sync wrote everything (Git: commit and push).
    fn flush(&self) -> CoreResult<()> {
        Ok(())
    }
}

/// Where the encrypted store lives (non-secret part; passwords and secret
/// keys are in the Keychain).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum BackendConfig {
    /// Any folder: iCloud Drive, Dropbox, Syncthing, a USB disk, a NAS share.
    Folder { path: String },
    /// WebDAV collection URL, e.g. `https://cloud.example.com/remote.php/dav/files/me/UnboundSlate/`.
    Webdav { url: String, username: String },
    /// S3-compatible bucket (AWS, Cloudflare R2, MinIO, Backblaze B2, Wasabi).
    S3 {
        endpoint: String,
        region: String,
        bucket: String,
        #[serde(default)]
        prefix: String,
        access_key_id: String,
        #[serde(default = "default_true")]
        path_style: bool,
    },
    /// A Git remote (uses the `git` command and its credentials / SSH keys).
    Git {
        url: String,
        #[serde(default = "default_branch")]
        branch: String,
    },
}

fn default_true() -> bool {
    true
}

fn default_branch() -> String {
    "main".into()
}

impl BackendConfig {
    pub fn kind(&self) -> &'static str {
        match self {
            BackendConfig::Folder { .. } => "folder",
            BackendConfig::Webdav { .. } => "webdav",
            BackendConfig::S3 { .. } => "s3",
            BackendConfig::Git { .. } => "git",
        }
    }

    /// Whether this backend needs a secret (password / secret access key).
    pub fn needs_secret(&self) -> bool {
        matches!(self, BackendConfig::Webdav { .. } | BackendConfig::S3 { .. })
    }
}

/// Build a backend. `git_dir` is the local working clone for Git.
pub fn open_backend(cfg: &BackendConfig, secret: Option<String>, git_dir: &Path) -> CoreResult<Box<dyn SyncBackend>> {
    let need = |s: Option<String>, what: &str| s.filter(|s| !s.is_empty()).ok_or_else(|| CoreError::Invalid(format!("{what} is missing")));
    Ok(match cfg {
        BackendConfig::Folder { path } => Box::new(FolderBackend::new(expand_home(path))?),
        BackendConfig::Webdav { url, username } => Box::new(super::webdav::WebDavBackend::new(url, username, &need(secret, "the WebDAV password")?)?),
        BackendConfig::S3 { endpoint, region, bucket, prefix, access_key_id, path_style } => Box::new(super::s3::S3Backend::new(
            endpoint,
            region,
            bucket,
            prefix,
            access_key_id,
            &need(secret, "the S3 secret access key")?,
            *path_style,
        )?),
        BackendConfig::Git { url, branch } => Box::new(super::git::GitBackend::new(url, branch, git_dir.to_path_buf())?),
    })
}

pub fn expand_home(path: &str) -> PathBuf {
    match path.strip_prefix("~/") {
        Some(rest) => crate::core::platform::home_dir().unwrap_or_default().join(rest), // --- windows --- %USERPROFILE%
        None => PathBuf::from(path),
    }
}

/// Reject keys that could escape a folder or URL.
pub fn check_key(key: &str) -> CoreResult<()> {
    let ok = !key.is_empty()
        && key.split('/').all(|seg| !seg.is_empty() && seg != "." && seg != "..")
        && key.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '/' | '.' | '-' | '_'));
    if ok {
        Ok(())
    } else {
        Err(CoreError::Invalid(format!("invalid sync key `{key}`")))
    }
}

// ---------------------------------------------------------------------------
// Folder

pub struct FolderBackend {
    root: PathBuf,
}

impl FolderBackend {
    pub fn new(root: impl Into<PathBuf>) -> CoreResult<Self> {
        let root = root.into();
        if root.as_os_str().is_empty() {
            return Err(CoreError::Invalid("choose a folder for the sync store".into()));
        }
        std::fs::create_dir_all(&root)?;
        Ok(Self { root })
    }
}

impl SyncBackend for FolderBackend {
    fn label(&self) -> String {
        format!("Folder {}", self.root.display())
    }

    fn get(&self, key: &str) -> CoreResult<Option<Vec<u8>>> {
        check_key(key)?;
        match std::fs::read(self.root.join(key)) {
            Ok(b) => Ok(Some(b)),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(e) => Err(e.into()),
        }
    }

    fn put(&self, key: &str, data: &[u8]) -> CoreResult<()> {
        check_key(key)?;
        let dest = self.root.join(key);
        if let Some(parent) = dest.parent() {
            std::fs::create_dir_all(parent)?;
        }
        // Temp name starts with a dot so folder sync tools skip half-written files.
        let tmp = crate::core::writelock::temp_path(&dest); // --- data safety --- unique per write
        std::fs::write(&tmp, data)?;
        crate::core::platform::replace_file(&tmp, &dest)?; // --- windows ---
        Ok(())
    }

    fn list(&self, dir: &str) -> CoreResult<Vec<String>> {
        check_key(dir)?;
        let Ok(rd) = std::fs::read_dir(self.root.join(dir)) else { return Ok(vec![]) };
        let mut out: Vec<String> = rd
            .filter_map(Result::ok)
            .filter(|e| e.file_type().map(|t| t.is_file()).unwrap_or(false))
            .map(|e| e.file_name().to_string_lossy().to_string())
            .filter(|n| !n.starts_with('.') && check_key(n).is_ok())
            .map(|n| format!("{dir}/{n}"))
            .collect();
        out.sort();
        Ok(out)
    }

    fn exists(&self, key: &str) -> CoreResult<bool> {
        check_key(key)?;
        Ok(self.root.join(key).is_file())
    }
}

// ---------------------------------------------------------------------------
// In memory (tests, and a model for a future relay)

#[derive(Default)]
pub struct MemoryBackend {
    pub objects: Mutex<std::collections::BTreeMap<String, Vec<u8>>>,
}

impl SyncBackend for MemoryBackend {
    fn label(&self) -> String {
        "Memory".into()
    }
    fn get(&self, key: &str) -> CoreResult<Option<Vec<u8>>> {
        Ok(self.objects.lock().unwrap_or_else(|p| p.into_inner()).get(key).cloned())
    }
    fn put(&self, key: &str, data: &[u8]) -> CoreResult<()> {
        check_key(key)?;
        self.objects.lock().unwrap_or_else(|p| p.into_inner()).insert(key.into(), data.to_vec());
        Ok(())
    }
    fn list(&self, dir: &str) -> CoreResult<Vec<String>> {
        let prefix = format!("{dir}/");
        Ok(self
            .objects
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .keys()
            .filter(|k| k.starts_with(&prefix) && !k[prefix.len()..].contains('/'))
            .cloned()
            .collect())
    }
}

// ---------------------------------------------------------------------------
// HTTP helper shared by WebDAV and S3

pub(crate) fn http_agent() -> ureq::Agent {
    ureq::Agent::config_builder()
        .timeout_global(Some(std::time::Duration::from_secs(120)))
        .http_status_as_error(false)
        .allow_non_standard_methods(true)
        .build()
        .into()
}

/// Send a request; returns status and body (any status, no error).
pub(crate) fn http_send(agent: &ureq::Agent, method: &str, url: &str, headers: &[(String, String)], body: &[u8]) -> CoreResult<(u16, Vec<u8>)> {
    let mut req = ureq::http::Request::builder()
        .method(ureq::http::Method::from_bytes(method.as_bytes()).map_err(|e| CoreError::Invalid(format!("method: {e}")))?)
        .uri(url);
    for (k, v) in headers {
        req = req.header(k.as_str(), v.as_str());
    }
    let req = req.body(body.to_vec()).map_err(|e| CoreError::Invalid(format!("request: {e}")))?;
    let mut resp = agent.run(req).map_err(|e| CoreError::Invalid(format!("offline or unreachable ({e})")))?;
    let status = resp.status().as_u16();
    let bytes = resp
        .body_mut()
        .with_config()
        .limit(512 * 1024 * 1024)
        .read_to_vec()
        .map_err(|e| CoreError::Invalid(format!("reading the response: {e}")))?;
    Ok((status, bytes))
}

/// Percent-encode everything but unreserved characters (RFC 3986) and,
/// optionally, `/`.
pub(crate) fn uri_encode(s: &str, keep_slash: bool) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        let c = b as char;
        if c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | '~') || (keep_slash && c == '/') {
            out.push(c);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

pub(crate) fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            if let Some(v) = s.get(i + 1..i + 3).and_then(|h| u8::from_str_radix(h, 16).ok()) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

pub(crate) fn status_error(what: &str, status: u16, body: &[u8]) -> CoreError {
    let detail: String = String::from_utf8_lossy(body).chars().take(200).collect();
    match status {
        401 | 403 => CoreError::Invalid(format!("{what}: access denied ({status}); check the user name, password or keys")),
        _ => CoreError::Invalid(format!("{what}: HTTP {status} {}", detail.trim())),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn folder_backend_round_trip() {
        let dir = tempfile::tempdir().unwrap();
        let b = FolderBackend::new(dir.path().join("store")).unwrap();
        assert_eq!(b.get("devices/a.json").unwrap(), None);
        b.put("devices/a.json", b"one").unwrap();
        b.put("blobs/ab/abc", b"two").unwrap();
        assert_eq!(b.get("devices/a.json").unwrap().unwrap(), b"one");
        assert_eq!(b.list("devices").unwrap(), vec!["devices/a.json".to_string()]);
        assert!(b.exists("blobs/ab/abc").unwrap());
        assert!(b.put("../escape", b"x").is_err());
        assert!(b.get("devices/../../x").is_err());
    }

    #[test]
    fn encoding_helpers() {
        assert_eq!(uri_encode("a b/c~", true), "a%20b/c~");
        assert_eq!(uri_encode("a/b", false), "a%2Fb");
        assert_eq!(percent_decode("/dav/a%20b/c"), "/dav/a b/c");
    }
}
