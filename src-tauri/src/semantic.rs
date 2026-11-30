//! The local semantic model: installed once into the config directory
//! (`<config>/models`, never into the vault), loaded in the background on
//! start, and attached to every opened vault. A worker thread per vault
//! embeds the passages the model has not seen yet.

use std::path::PathBuf;
use std::sync::{Arc, Mutex};
#[cfg(feature = "semantic")]
use std::sync::Weak;

use serde::{Deserialize, Serialize};

use crate::config;
use crate::core::Vault;

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct SemanticStatus {
    /// The build includes the neural embedder.
    pub available: bool,
    /// The model files are on this Mac.
    pub installed: bool,
    /// The open vault searches with the neural model.
    pub active: bool,
    /// Downloading or loading right now.
    pub busy: bool,
    pub model: String,
    pub download_mb: u32,
    /// Passages embedded with the active model / all passages.
    pub embedded: u32,
    pub total: u32,
    pub error: Option<String>,
}

pub fn models_dir() -> PathBuf {
    config::config_dir().join("models")
}

#[derive(Default)]
struct State {
    busy: bool,
    error: Option<String>,
    #[cfg(feature = "semantic")]
    model: Option<Arc<crate::core::embedding::neural::NeuralEmbedder>>,
    #[cfg(feature = "semantic")] // --- release --- only the neural model starts workers
    workers: Vec<Weak<Vault>>,
}

static STATE: Mutex<Option<State>> = Mutex::new(None);

fn with_state<R>(f: impl FnOnce(&mut State) -> R) -> R {
    let mut g = STATE.lock().unwrap_or_else(|p| p.into_inner());
    f(g.get_or_insert_with(State::default))
}

pub fn status(vault: &Vault) -> SemanticStatus {
    let idx = vault.index.embedding_status().ok();
    let (busy, error) = with_state(|s| (s.busy, s.error.clone()));
    #[cfg(feature = "semantic")]
    {
        use crate::core::embedding::neural;
        SemanticStatus {
            available: true,
            installed: neural::installed(&models_dir()),
            active: vault.index.embedder_name() == neural::MODEL_NAME,
            busy,
            model: neural::MODEL_NAME.into(),
            download_mb: neural::DOWNLOAD_MB,
            embedded: idx.as_ref().map_or(0, |s| s.embedded),
            total: idx.as_ref().map_or(0, |s| s.total),
            error,
        }
    }
    #[cfg(not(feature = "semantic"))]
    {
        SemanticStatus {
            available: false,
            busy,
            model: vault.index.embedder_name().into(),
            embedded: idx.as_ref().map_or(0, |s| s.embedded),
            total: idx.as_ref().map_or(0, |s| s.total),
            error,
            ..Default::default()
        }
    }
}

/// Embed pending passages of `vault` in the background until it is closed.
#[cfg(feature = "semantic")] // --- release --- builds without ONNX Runtime (Intel Mac)
fn start_worker(vault: &Arc<Vault>) {
    let fresh = with_state(|s| {
        s.workers.retain(|w| w.strong_count() > 0);
        if s.workers.iter().any(|w| std::ptr::eq(w.as_ptr(), Arc::as_ptr(vault))) {
            false
        } else {
            s.workers.push(Arc::downgrade(vault));
            true
        }
    });
    if !fresh {
        return;
    }
    let weak = Arc::downgrade(vault);
    std::thread::spawn(move || loop {
        let Some(v) = weak.upgrade() else { break };
        // --- performance --- 8 passages (~0.4 s) per model call, so a query never waits long
        let done = v.index.embed_pending(8).unwrap_or_else(|e| {
            tracing::warn!("embedding: {e}");
            0
        });
        drop(v);
        if done == 0 {
            std::thread::sleep(std::time::Duration::from_millis(1500));
        }
    });
}

/// Attach the model to `vault` if it is installed (loads it once, in the background).
pub fn attach_if_installed(vault: Arc<Vault>) {
    #[cfg(feature = "semantic")]
    {
        if !crate::core::embedding::neural::installed(&models_dir()) {
            return;
        }
        std::thread::spawn(move || {
            if let Err(e) = load_and_attach(&vault, false) {
                tracing::warn!("semantic model: {e}");
            }
        });
    }
    #[cfg(not(feature = "semantic"))]
    let _ = vault;
}

/// Download (if needed), load and attach the model. Blocks; call it off the UI thread.
pub fn install(vault: &Arc<Vault>) -> Result<SemanticStatus, String> {
    #[cfg(feature = "semantic")]
    {
        load_and_attach(vault, true)?;
        Ok(status(vault))
    }
    #[cfg(not(feature = "semantic"))]
    {
        let _ = vault;
        Err("this build has no semantic model".into())
    }
}

#[cfg(feature = "semantic")]
fn load_and_attach(vault: &Arc<Vault>, download: bool) -> Result<(), String> {
    use crate::core::embedding::neural::NeuralEmbedder;
    let existing = with_state(|s| s.model.clone());
    let model = match existing {
        Some(m) => m,
        None => {
            if with_state(|s| std::mem::replace(&mut s.busy, true)) {
                return Err("the semantic model is already being loaded".into());
            }
            let loaded = NeuralEmbedder::load(&models_dir(), download).map(Arc::new);
            with_state(|s| {
                s.busy = false;
                s.error = loaded.as_ref().err().cloned();
                if let Ok(m) = &loaded {
                    s.model = Some(m.clone());
                }
            });
            loaded?
        }
    };
    vault.index.set_embedder(model);
    start_worker(vault);
    Ok(())
}
