//! --- engine ---
//! Board rendering benchmark in the real app window (debug builds only).
//!
//! `UNBOUNDSLATE_BENCH=<results.json>` makes a debug build open the first
//! board of the vault, run the in-page benchmark (src/board/engine/bench.ts)
//! in the WKWebView and write the frame statistics to that file. Release
//! builds ignore the variable: both commands answer as if it were unset.

use tauri::{LogicalSize, WebviewWindow};

fn target() -> Option<String> {
    if !cfg!(debug_assertions) {
        return None;
    }
    std::env::var("UNBOUNDSLATE_BENCH").ok().filter(|s| !s.trim().is_empty())
}

/// The results path when a benchmark run was requested. Sizes the window to
/// 1440 × 900 points so runs are comparable, and keeps it in front: WebKit
/// stops animation frames for a covered window, which would stall the run.
#[tauri::command]
pub fn bench_config(window: WebviewWindow) -> Option<String> {
    let path = target()?;
    let _ = window.set_size(LogicalSize::new(1440.0, 900.0));
    let _ = window.set_always_on_top(true);
    let _ = window.set_focus();
    Some(path)
}

/// Write the benchmark results (JSON text) to the requested path.
#[tauri::command]
pub fn bench_write(text: String) -> Result<(), String> {
    let path = target().ok_or_else(|| "no benchmark run was requested".to_string())?;
    std::fs::write(&path, text).map_err(|e| format!("{path}: {e}"))
}

#[cfg(test)]
mod tests {
    #[test]
    fn writes_only_when_requested() {
        // The variable is not set in tests: nothing is written.
        if std::env::var_os("UNBOUNDSLATE_BENCH").is_none() {
            assert!(super::bench_write("{}".into()).is_err());
        }
    }
}
