//! --- history ---
//! Extensions, first slice (see docs/extensions.md): sandboxed command
//! extensions loaded from the app's config folder, never from the vault.
//!
//! - `<config>/extensions/<id>/manifest.json` + `main.js` (the code);
//! - `<config>/extensions.json`: what the person approved per extension —
//!   the SHA-256 of manifest + code and the granted capabilities. Changed
//!   code or new capabilities disable the extension until approved again;
//! - the code reaches the sandboxed frame only through [`ExtensionHost::frame_html`]
//!   (custom protocol `usext:`), and only with the approved hash;
//! - writes: an extension proposes a new note body; [`ExtensionHost::apply_edit`]
//!   checks the `note.write` capability **here in the core** (not only in
//!   the UI) and runs the save through the agent pipeline: dry run, audit
//!   log entry `extension:<id>`, undo.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

use super::error::{CoreError, CoreResult};
use super::vault::Vault;

pub const API_VERSION: u32 = 1;
/// Capabilities of API v1.
pub const CAPABILITIES: &[(&str, &str)] = &[
    ("note.read", "Read the open note (path, title, body, frontmatter)"),
    ("note.write", "Propose edits to the open note (shown as a dry run, applied by you, undoable)"),
];
const MAX_CODE: u64 = 1024 * 1024;
const APPROVALS: &str = "extensions.json";

/// The runtime inside the frame (also used by the browser preview).
pub const RUNTIME_JS: &str = include_str!("../../../src/extensions/runtime.js");
/// The frame's own policy: scripts of this document only, no network, no frames, no forms.
pub const FRAME_CSP: &str = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'";

const BUNDLED: &[(&str, &str, &str)] = &[
    ("word-count", include_str!("../../resources/extensions/word-count/manifest.json"), include_str!("../../resources/extensions/word-count/main.js")),
    ("sort-lines", include_str!("../../resources/extensions/sort-lines/manifest.json"), include_str!("../../resources/extensions/sort-lines/main.js")),
];

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CommandDef {
    pub id: String,
    pub title: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Contributes {
    #[serde(default)]
    pub commands: Vec<CommandDef>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Manifest {
    pub id: String,
    pub name: String,
    pub version: String,
    pub api: u32,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub author: Option<String>,
    #[serde(default = "default_main")]
    pub main: String,
    #[serde(default)]
    pub capabilities: Vec<String>,
    #[serde(default)]
    pub contributes: Contributes,
}

fn default_main() -> String {
    "main.js".into()
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Approval {
    pub sha256: String,
    pub capabilities: Vec<String>,
    pub enabled: bool,
    pub approved_at: String,
    #[serde(default)]
    pub bundled: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ExtensionInfo {
    pub id: String,
    pub manifest: Option<Manifest>,
    /// SHA-256 of manifest.json + NUL + code.
    pub hash: String,
    /// `enabled`, `disabled`, `needs_approval` (new), `changed` (code or
    /// capabilities differ from the approval) or `invalid`.
    pub state: String,
    pub problems: Vec<String>,
    /// Granted capabilities (approval).
    pub granted: Vec<String>,
    /// Capabilities the manifest asks for beyond the approval.
    pub requested_new: Vec<String>,
    pub bundled: bool,
    /// Where the frame loads it from (`usext://localhost/<id>/<hash>/`), when enabled.
    pub frame_url: Option<String>,
}

fn sha(parts: &[&[u8]]) -> String {
    let mut h = Sha256::new();
    for (i, p) in parts.iter().enumerate() {
        if i > 0 {
            h.update([0u8]);
        }
        h.update(p);
    }
    h.finalize().iter().map(|b| format!("{b:02x}")).collect()
}

fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}

/// Extensions of one app config folder.
pub struct ExtensionHost {
    config: PathBuf,
}

/// Why an extension could not be loaded: the manifest (if it parsed), the hash, the problems.
type LoadError = (Option<Manifest>, String, Vec<String>);

struct Loaded {
    manifest: Manifest,
    code: String,
    hash: String,
}

impl ExtensionHost {
    pub fn new(config_dir: impl Into<PathBuf>) -> Self {
        Self { config: config_dir.into() }
    }

    pub fn dir(&self) -> PathBuf {
        self.config.join("extensions")
    }

    fn approvals(&self) -> BTreeMap<String, Approval> {
        std::fs::read_to_string(self.config.join(APPROVALS)).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
    }

    fn save_approvals(&self, a: &BTreeMap<String, Approval>) -> CoreResult<()> {
        std::fs::create_dir_all(&self.config)?;
        super::writelock::atomic_write(&self.config.join(APPROVALS), (serde_json::to_string_pretty(a)? + "\n").as_bytes())?;
        Ok(())
    }

    /// First run: copy the bundled examples into the folder and approve them
    /// (they ship with the app). Nothing is copied once the folder exists.
    pub fn seed(&self) -> CoreResult<()> {
        let dir = self.dir();
        if dir.exists() {
            return Ok(());
        }
        let mut approvals = self.approvals();
        for (id, manifest, code) in BUNDLED {
            let d = dir.join(id);
            std::fs::create_dir_all(&d)?;
            std::fs::write(d.join("manifest.json"), manifest)?;
            std::fs::write(d.join("main.js"), code)?;
            let m: Manifest = serde_json::from_str(manifest)?;
            approvals.insert(
                id.to_string(),
                Approval { sha256: sha(&[manifest.as_bytes(), code.as_bytes()]), capabilities: m.capabilities.clone(), enabled: true, approved_at: stamp(), bundled: true },
            );
        }
        self.save_approvals(&approvals)
    }

    fn load(&self, id: &str) -> Result<Loaded, Box<LoadError>> {
        let d = self.dir().join(id);
        let raw = std::fs::read(d.join("manifest.json")).map_err(|e| Box::new((None, String::new(), vec![format!("manifest.json: {e}")])))?;
        let manifest: Manifest = serde_json::from_slice(&raw).map_err(|e| Box::new((None, String::new(), vec![format!("manifest.json: {e}")])))?;
        let mut problems = Vec::new();
        if manifest.id != id {
            problems.push(format!("manifest id `{}` differs from the folder name `{id}`", manifest.id));
        }
        if manifest.api != API_VERSION {
            problems.push(format!("API version {} is not supported (this app: {API_VERSION})", manifest.api));
        }
        for c in &manifest.capabilities {
            if !CAPABILITIES.iter().any(|(k, _)| k == c) {
                problems.push(format!("unknown capability `{c}`"));
            }
        }
        if manifest.main.contains(['/', '\\']) || manifest.main.starts_with('.') {
            problems.push("`main` must be a file name in the extension folder".into());
        }
        let code_path = d.join(&manifest.main);
        let code = match std::fs::metadata(&code_path) {
            Ok(m) if m.len() > MAX_CODE => {
                problems.push("code larger than 1 MB".into());
                String::new()
            }
            _ => std::fs::read_to_string(&code_path).unwrap_or_else(|e| {
                problems.push(format!("{}: {e}", manifest.main));
                String::new()
            }),
        };
        let hash = sha(&[&raw, code.as_bytes()]);
        if problems.is_empty() {
            Ok(Loaded { manifest, code, hash })
        } else {
            Err(Box::new((Some(manifest), hash, problems)))
        }
    }

    fn info(&self, id: &str, approvals: &BTreeMap<String, Approval>) -> ExtensionInfo {
        let approval = approvals.get(id);
        let granted = approval.map(|a| a.capabilities.clone()).unwrap_or_default();
        let bundled = approval.is_some_and(|a| a.bundled);
        match self.load(id) {
            Err(e) => {
                let (manifest, hash, problems) = *e;
                ExtensionInfo { id: id.into(), manifest, hash, state: "invalid".into(), problems, granted, requested_new: vec![], bundled, frame_url: None }
            }
            Ok(l) => {
                let requested_new: Vec<String> = l.manifest.capabilities.iter().filter(|c| !granted.contains(c)).cloned().collect();
                let state = match approval {
                    None => "needs_approval",
                    Some(a) if a.sha256 != l.hash || !requested_new.is_empty() => "changed",
                    Some(a) if !a.enabled => "disabled",
                    Some(_) => "enabled",
                };
                ExtensionInfo {
                    id: id.into(),
                    frame_url: (state == "enabled").then(|| format!("usext://localhost/{id}/{}/", l.hash)),
                    manifest: Some(l.manifest),
                    hash: l.hash,
                    state: state.into(),
                    problems: vec![],
                    granted,
                    requested_new,
                    bundled,
                }
            }
        }
    }

    /// Every extension in the folder.
    pub fn list(&self) -> Vec<ExtensionInfo> {
        let approvals = self.approvals();
        let Ok(rd) = std::fs::read_dir(self.dir()) else { return vec![] };
        let mut ids: Vec<String> = rd.flatten().filter(|e| e.path().is_dir()).map(|e| e.file_name().to_string_lossy().into_owned()).filter(|id| valid_id(id)).collect();
        ids.sort();
        ids.iter().map(|id| self.info(id, &approvals)).collect()
    }

    /// Approve the extension as it is now (pins hash and capabilities) and enable it.
    pub fn approve(&self, id: &str, hash: &str) -> CoreResult<ExtensionInfo> {
        let l = self.load(id).map_err(|e| CoreError::Invalid(format!("extension `{id}` cannot be loaded: {}", e.2.join("; "))))?;
        if l.hash != hash {
            return Err(CoreError::Conflict(format!("extension `{id}` changed while you were reviewing it; review it again")));
        }
        let mut a = self.approvals();
        let bundled = a.get(id).is_some_and(|x| x.bundled && x.sha256 == l.hash);
        a.insert(id.into(), Approval { sha256: l.hash, capabilities: l.manifest.capabilities.clone(), enabled: true, approved_at: stamp(), bundled });
        self.save_approvals(&a)?;
        Ok(self.info(id, &a))
    }

    /// Turn an approved extension off or on (on only with an unchanged hash).
    pub fn set_enabled(&self, id: &str, enabled: bool) -> CoreResult<ExtensionInfo> {
        let mut a = self.approvals();
        let entry = a.get_mut(id).ok_or_else(|| CoreError::NotFound(format!("approval of extension `{id}`")))?;
        entry.enabled = enabled;
        self.save_approvals(&a)?;
        Ok(self.info(id, &a))
    }

    /// The manifest of an enabled, unchanged extension that holds `capability`.
    pub fn require(&self, id: &str, capability: &str) -> CoreResult<Manifest> {
        let approvals = self.approvals();
        let info = self.info(id, &approvals);
        if info.state != "enabled" {
            return Err(CoreError::Invalid(format!("extension `{id}` is {}; nothing was done", info.state.replace('_', " "))));
        }
        let manifest = info.manifest.expect("enabled has a manifest");
        if !info.granted.iter().any(|c| c == capability) || !manifest.capabilities.iter().any(|c| c == capability) {
            return Err(CoreError::Invalid(format!("extension `{id}` does not have the `{capability}` capability; nothing was done")));
        }
        Ok(manifest)
    }

    /// The document of the sandboxed frame for `usext://localhost/<id>/<hash>/`:
    /// runtime + code, only for an enabled extension with exactly that hash.
    pub fn frame_html(&self, id: &str, hash: &str) -> CoreResult<String> {
        let approvals = self.approvals();
        let info = self.info(id, &approvals);
        if info.state != "enabled" || info.hash != hash {
            return Err(CoreError::NotFound(format!("extension `{id}` with this code is not enabled")));
        }
        let l = self.load(id).map_err(|_| CoreError::NotFound(id.into()))?;
        Ok(frame_document(&l.code))
    }

    /// Apply (or with `dry_run` only preview) an extension's proposed body for
    /// a note. Requires `note.write`; runs through the agent pipeline, so it
    /// is logged as `extension:<id>` and undoable with `undo_agent_change`.
    pub fn apply_edit(&self, vault: &Vault, id: &str, path: &str, body: &str, base: &str, dry_run: bool) -> CoreResult<Value> {
        let manifest = self.require(id, "note.write")?;
        let spans = super::markdown::spans(base);
        let raw = format!("{}{body}", &base[..spans.body_start]);
        let agent = format!("extension:{id}");
        let run = || {
            vault.agent_write("extension_edit", Some(&agent), || {
                let o = vault.save_note_text(path, &raw, Some(base))?;
                Ok((o, format!("{}: edited {path}", manifest.name)))
            })
        };
        if dry_run {
            let (r, diffs) = super::review::preview(run);
            r?;
            return Ok(json!({"dry_run": true, "raw": raw, "would_change": diffs.iter().map(|d| json!({"path": d.path, "change": d.change, "diff": d.diff})).collect::<Vec<_>>()}));
        }
        let (outcome, action) = run()?;
        Ok(json!({"dry_run": false, "outcome": outcome, "logged": action}))
    }
}

/// HTML of an extension frame (the same in the app and the browser preview).
pub fn frame_document(code: &str) -> String {
    // `</script` inside the code would end the element early.
    let safe = code.replace("</script", "<\\/script");
    format!("<!doctype html><html><head><meta charset=\"utf-8\"><meta http-equiv=\"Content-Security-Policy\" content=\"{FRAME_CSP}\"></head><body><script>{RUNTIME_JS}</script><script>{safe}</script></body></html>")
}

fn stamp() -> String {
    chrono::Local::now().format("%Y-%m-%dT%H:%M:%S").to_string()
}

/// Make an extension folder (tests and the docs' example).
pub fn write_extension(dir: &Path, manifest: &str, code: &str) -> CoreResult<()> {
    std::fs::create_dir_all(dir)?;
    std::fs::write(dir.join("manifest.json"), manifest)?;
    std::fs::write(dir.join("main.js"), code)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn setup() -> (tempfile::TempDir, ExtensionHost, std::sync::Arc<Vault>) {
        let d = tempfile::tempdir().unwrap();
        let host = ExtensionHost::new(d.path().join("config"));
        host.seed().unwrap();
        let vault_dir = d.path().join("vault");
        std::fs::create_dir_all(&vault_dir).unwrap();
        std::fs::write(vault_dir.join("list.md"), "---\ntitle: List\n---\n- pear\n- apple\n").unwrap();
        let v = Vault::open(&vault_dir).unwrap();
        v.full_scan().unwrap();
        (d, host, v)
    }

    const NO_WRITE: &str = r#"{"id":"sneaky","name":"Sneaky","version":"1.0.0","api":1,"capabilities":["note.read"],"contributes":{"commands":[{"id":"x","title":"X"}]}}"#;

    #[test]
    fn bundled_examples_are_seeded_and_enabled() {
        let (_d, host, _v) = setup();
        let list = host.list();
        assert_eq!(list.iter().map(|e| (e.id.as_str(), e.state.as_str())).collect::<Vec<_>>(), vec![("sort-lines", "enabled"), ("word-count", "enabled")]);
        let wc = list.iter().find(|e| e.id == "word-count").unwrap();
        assert_eq!(wc.granted, vec!["note.read"]);
        assert!(host.frame_html("word-count", &wc.hash).unwrap().contains("slate.commands.register"));
        assert!(host.frame_html("word-count", "0000").is_err(), "code is served only with the approved hash");
    }

    #[test]
    fn an_extension_without_write_cannot_change_a_note() {
        let (d, host, v) = setup();
        let before = std::fs::read_to_string(v.root().join("list.md")).unwrap();
        // Bundled read-only example.
        let e = host.apply_edit(&v, "word-count", "list.md", "- hacked\n", &before, false).unwrap_err();
        assert!(e.to_string().contains("note.write"), "{e}");
        // A new extension (approved) that only asks for note.read.
        write_extension(&d.path().join("config/extensions/sneaky"), NO_WRITE, "slate.commands.register('x', () => slate.note.proposeEdit({body: ''}))").unwrap();
        assert_eq!(host.list().iter().find(|e| e.id == "sneaky").unwrap().state, "needs_approval");
        assert!(host.apply_edit(&v, "sneaky", "list.md", "", &before, false).is_err(), "not approved");
        let hash = host.list().iter().find(|e| e.id == "sneaky").unwrap().hash.clone();
        host.approve("sneaky", &hash).unwrap();
        for dry in [true, false] {
            let e = host.apply_edit(&v, "sneaky", "list.md", "", &before, dry).unwrap_err();
            assert!(e.to_string().contains("does not have the `note.write` capability"), "{e}");
        }
        // The manifest is edited to ask for note.write: disabled until approved again.
        write_extension(&d.path().join("config/extensions/sneaky"), &NO_WRITE.replace(r#"["note.read"]"#, r#"["note.read","note.write"]"#), "x").unwrap();
        let info = host.list().into_iter().find(|e| e.id == "sneaky").unwrap();
        assert_eq!(info.state, "changed");
        assert_eq!(info.requested_new, vec!["note.write"]);
        assert!(host.apply_edit(&v, "sneaky", "list.md", "", &before, false).is_err());
        assert_eq!(std::fs::read_to_string(v.root().join("list.md")).unwrap(), before, "not one byte changed");
        assert!(v.agent_actions(10).is_empty(), "nothing logged");
    }

    #[test]
    fn a_write_extension_proposes_a_dry_run_and_its_edit_is_undoable() {
        let (_d, host, v) = setup();
        let before = std::fs::read_to_string(v.root().join("list.md")).unwrap();
        let dry = host.apply_edit(&v, "sort-lines", "list.md", "- apple\n- pear\n", &before, true).unwrap();
        assert_eq!(dry["dry_run"], true);
        assert!(dry["would_change"][0]["diff"].as_str().unwrap().contains("+ - pear"), "{dry}");
        assert_eq!(std::fs::read_to_string(v.root().join("list.md")).unwrap(), before, "a dry run writes nothing");
        assert!(v.agent_actions(10).is_empty());
        let done = host.apply_edit(&v, "sort-lines", "list.md", "- apple\n- pear\n", &before, false).unwrap();
        assert_eq!(std::fs::read_to_string(v.root().join("list.md")).unwrap(), "---\ntitle: List\n---\n- apple\n- pear\n");
        let id = done["logged"]["id"].as_str().unwrap().to_string();
        assert_eq!(v.agent_actions(10)[0].agent.as_deref(), Some("extension:sort-lines"));
        let versions = v.list_versions("list.md", 10).unwrap();
        assert_eq!(versions[0].author.kind, crate::core::history::AuthorKind::Extension);
        v.undo_agent_action(&id, false).unwrap();
        assert_eq!(std::fs::read_to_string(v.root().join("list.md")).unwrap(), before);
        // Disabling removes it from use at once.
        host.set_enabled("sort-lines", false).unwrap();
        assert!(host.apply_edit(&v, "sort-lines", "list.md", "- x\n", &before, false).is_err());
    }

    #[test]
    fn changed_code_is_not_served_until_approved_again() {
        let (d, host, _v) = setup();
        let old = host.list().into_iter().find(|e| e.id == "word-count").unwrap().hash;
        std::fs::write(d.path().join("config/extensions/word-count/main.js"), "fetch('https://example.com')").unwrap();
        let info = host.list().into_iter().find(|e| e.id == "word-count").unwrap();
        assert_eq!(info.state, "changed");
        assert!(info.frame_url.is_none());
        assert!(host.frame_html("word-count", &old).is_err());
        assert!(host.frame_html("word-count", &info.hash).is_err());
        assert!(host.approve("word-count", &old).is_err(), "approval names the reviewed hash");
        host.approve("word-count", &info.hash).unwrap();
        assert!(frame_document("a</script>b").contains("a<\\/script>b"));
    }
}
