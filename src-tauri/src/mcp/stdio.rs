//! MCP stdio transport: newline-delimited JSON-RPC on stdin/stdout.
//! Logs go to stderr so they never corrupt the protocol stream.

use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};

use super::protocol::McpServer;

pub async fn serve_stdio(server: McpServer) -> std::io::Result<()> {
    let stdin = BufReader::new(tokio::io::stdin());
    let mut stdout = tokio::io::stdout();
    let mut lines = stdin.lines();
    while let Some(line) = lines.next_line().await? {
        if line.trim().is_empty() {
            continue;
        }
        let s = server.clone();
        let response = tokio::task::spawn_blocking(move || s.handle_text(&line))
            .await
            .map_err(std::io::Error::other)?;
        if let Some(text) = response {
            stdout.write_all(text.as_bytes()).await?;
            stdout.write_all(b"\n").await?;
            stdout.flush().await?;
        }
    }
    Ok(())
}
