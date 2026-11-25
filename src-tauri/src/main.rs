// Prevents an additional console window on Windows in release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    // `UnboundSlate.app/Contents/MacOS/unboundslate mcp …` runs the headless MCP server.
    if args.first().map(String::as_str) == Some("mcp") {
        std::process::exit(unboundslate_lib::cli::run_mcp(args));
    }
    unboundslate_lib::run();
}
