//! `unboundslate-cli`: the command-line tool shipped next to the desktop app.
//! A console program on every OS (the app binary has no console on Windows),
//! with the same subcommands the app binary accepts. See docs/releases.md.

const HELP: &str = "\
UnboundSlate command-line tool

USAGE:
    unboundslate-cli <COMMAND> [OPTIONS]

COMMANDS:
    serve          Open the app in your browser (no window; local only)
    mcp            Run the MCP server for agents (stdio, or --http for HTTP/SSE/REST)
    import         Import Trello, Jira, Miro, Mural, Notion, ICS and other exports into a vault
    conventions    Scan a vault's conventions (--apply writes them)
    inspect        Check vault compatibility without opening it (--vault <folder>)
    storage        Show vault and index locations (--vault <folder>)
    check          Scan a vault and print index and timing figures as JSON
    version        Print the version

Run `unboundslate-cli <COMMAND> --help` for the options of a command.
";

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let rest = || args.iter().skip(1).cloned().collect::<Vec<_>>();
    let code = match args.first().map(String::as_str) {
        Some("mcp") => unboundslate_lib::cli::run_mcp(rest()),
        Some("import") => unboundslate_lib::cli::run_import(rest()),
        Some("conventions") => unboundslate_lib::cli::run_conventions(args.clone()),
        Some("serve") => unboundslate_lib::app::web::run_serve(rest()),
        Some(cmd @ ("inspect" | "storage")) => unboundslate_lib::cli::inspect_vault(cmd, &rest()),
        Some("check") => unboundslate_lib::cli::run_check(&rest()),
        Some("version" | "--version" | "-V") => {
            println!("unboundslate-cli {}", env!("CARGO_PKG_VERSION"));
            0
        }
        Some("help" | "--help" | "-h") => {
            print!("{HELP}");
            0
        }
        _ => {
            eprint!("{HELP}");
            2
        }
    };
    std::process::exit(code);
}
