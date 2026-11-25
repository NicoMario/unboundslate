//! Standalone headless MCP server (stdio by default, `--http` for HTTP/SSE/REST).

fn main() {
    std::process::exit(unboundslate_lib::cli::run_mcp(std::env::args().skip(1)));
}
