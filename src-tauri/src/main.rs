// Prevents an additional console window on Windows in release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    // `UnboundSlate.app/Contents/MacOS/unboundslate mcp …` runs the headless MCP server.
    if args.first().map(String::as_str) == Some("mcp") {
        std::process::exit(unboundslate_lib::cli::run_mcp(args));
    }
    // `unboundslate import --format trello --source board.json --dest boards`
    if args.first().map(String::as_str) == Some("import") {
        std::process::exit(unboundslate_lib::cli::run_import(args));
    }
    // --- conventions/ux --- `unboundslate conventions --vault <path> [--apply]`
    if args.first().map(String::as_str) == Some("conventions") {
        std::process::exit(unboundslate_lib::cli::run_conventions(args));
    }
    // --- web --- `unboundslate serve`: the UI in the browser (see unboundslate-cli)
    if args.first().map(String::as_str) == Some("serve") {
        std::process::exit(unboundslate_lib::app::web::run_serve(args));
    }
    unboundslate_lib::run();
}
