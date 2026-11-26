//! Built-in Model Context Protocol server.
//!
//! The same [`McpServer`](protocol::McpServer) answers over three transports:
//! stdio (for Claude Code, Cursor, Claude Desktop), Streamable HTTP (`POST /mcp`)
//! and the legacy HTTP+SSE transport (`GET /sse`) used by n8n. A REST API on
//! the same port exposes the tools to plain HTTP clients.

pub mod http;
pub mod protocol;
pub mod stdio;
pub mod tools;
// --- agent tooling ---
pub mod agent_tools;
pub mod budget;
pub mod scopes;
// --- content ---
pub mod board_tools;

pub use http::{serve_http, HttpConfig};
pub use protocol::McpServer;
pub use stdio::serve_stdio;

/// Default port of the local HTTP/SSE server.
pub const DEFAULT_PORT: u16 = 4317;
// --- history ---
pub mod note_tools;
