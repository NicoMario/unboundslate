#![recursion_limit = "512"]
//! UnboundSlate — AI-first knowledge, infinite canvas & project OS.
//!
//! * [`core`]: the node engine (pure Rust, no UI dependencies).
//! * [`mcp`]: the built-in Model Context Protocol server + REST API.
//! * [`app`]: the Tauri v2 desktop shell.
//! * [`cli`]: the headless `mcp` entry point.
//! * [`semantic`]: the local semantic search model.

pub mod app;
pub mod cli;
pub mod config;
pub mod core;
pub mod mcp;
pub mod semantic;

pub use app::run;
