//! Standalone headless MCP server (stdio by default, `--http` for HTTP/SSE/REST).

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    // --- conventions/ux --- `unboundslate-mcp conventions --vault <path> [--apply]`
    if args.first().map(String::as_str) == Some("conventions") {
        std::process::exit(unboundslate_lib::cli::run_conventions(args));
    }
    std::process::exit(unboundslate_lib::cli::run_mcp(args));
}
