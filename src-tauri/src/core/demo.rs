//! Built-in demo workspace: an AI-first agency with two clients, linked
//! architecture notes, an annotated sample PDF, a Kanban backlog with GitHub
//! issue links, an architecture canvas with live Mermaid output and
//! scheduled time-blocks. Written on first launch when no vault is chosen.

use std::path::Path;

use include_dir::{include_dir, Dir};

use super::error::CoreResult;

static DEMO: Dir<'_> = include_dir!("$CARGO_MANIFEST_DIR/resources/demo-vault");

pub const SAMPLE_PDF: &str = "assets/acme-rfp.pdf";

/// Write the demo vault into `target` (existing files are never overwritten).
/// Returns the number of files written.
pub fn write_demo_vault(target: &Path) -> CoreResult<usize> {
    std::fs::create_dir_all(target)?;
    let mut written = 0;
    written += write_dir(&DEMO, target)?;
    let pdf = target.join(SAMPLE_PDF);
    if !pdf.exists() {
        if let Some(parent) = pdf.parent() {
            std::fs::create_dir_all(parent)?;
        }
        std::fs::write(&pdf, sample_pdf())?;
        written += 1;
    }
    // --- work (Trello/Jira) --- example automation rules (`.unboundslate/` is not in git)
    let rules = target.join(super::vault::META_DIR).join(super::automation::FILE);
    if !rules.exists() {
        std::fs::create_dir_all(rules.parent().expect("meta dir"))?;
        std::fs::write(&rules, DEMO_AUTOMATIONS)?;
        written += 1;
    }
    Ok(written)
}

// --- work (Trello/Jira) ---
const DEMO_AUTOMATIONS: &str = r#"{
  "rules": [
    {
      "id": "r-demo-merged",
      "name": "Merged PR closes the task",
      "enabled": true,
      "trigger": { "kind": "pr_merged" },
      "actions": [{ "kind": "set_status", "value": "done" }]
    },
    {
      "id": "r-demo-shipped",
      "name": "Done Acme work is shipped",
      "enabled": true,
      "trigger": { "kind": "status_changed", "to": "done" },
      "conditions": { "client": "Acme Corp" },
      "actions": [
        { "kind": "add_tag", "value": "shipped" },
        { "kind": "append_checklist", "text": "Mention in the weekly client update" }
      ]
    },
    {
      "id": "r-demo-late",
      "name": "Flag late work",
      "enabled": false,
      "trigger": { "kind": "due_passed" },
      "actions": [{ "kind": "add_tag", "value": "late" }]
    }
  ]
}
"#;

fn write_dir(dir: &Dir<'_>, target: &Path) -> CoreResult<usize> {
    let mut n = 0;
    for file in dir.files() {
        let out = target.join(file.path());
        if out.exists() {
            continue;
        }
        if let Some(parent) = out.parent() {
            std::fs::create_dir_all(parent)?;
        }
        std::fs::write(&out, file.contents())?;
        n += 1;
    }
    for sub in dir.dirs() {
        n += write_dir(sub, target)?;
    }
    Ok(n)
}

/// The text lines of each page of the sample RFP (also used by tests).
pub const SAMPLE_PDF_PAGES: &[&[&str]] = &[
    &[
        "Acme Corp - Request for Proposal: Event Platform",
        "1. Context",
        "Acme runs 40 regional webshops that emit order and inventory events.",
        "2. Requirements",
        "R1: Events must reach the data warehouse within 3 seconds.",
        "R2: All integrations must authenticate via SSO (Azure AD).",
        "R3: The platform must run in an EU data center.",
    ],
    &[
        "3. Integrations",
        "Order events are delivered as webhook JSON to an n8n workflow.",
        "Inventory updates are polled every 5 minutes from the ERP.",
        "4. Timeline",
        "Pilot go-live is planned for 15 January 2027.",
    ],
];

/// Generate a small, valid two-page PDF (Helvetica text) without any dependency.
pub fn sample_pdf() -> Vec<u8> {
    fn esc(s: &str) -> String {
        s.replace('\\', "\\\\").replace('(', "\\(").replace(')', "\\)")
    }
    let mut objects: Vec<String> = Vec::new();
    let page_count = SAMPLE_PDF_PAGES.len();
    // 1: catalog, 2: pages, 3: font, then (page, content) pairs.
    objects.push("<< /Type /Catalog /Pages 2 0 R >>".into());
    let kids: Vec<String> = (0..page_count).map(|i| format!("{} 0 R", 4 + i * 2)).collect();
    objects.push(format!("<< /Type /Pages /Kids [{}] /Count {page_count} >>", kids.join(" ")));
    objects.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>".into());
    for (i, lines) in SAMPLE_PDF_PAGES.iter().enumerate() {
        let mut stream = String::from("BT\n/F1 18 Tf\n72 760 Td\n");
        for (j, line) in lines.iter().enumerate() {
            if j == 1 {
                stream.push_str("/F1 11 Tf\n");
            }
            stream.push_str(&format!("({}) Tj\n0 -24 Td\n", esc(line)));
        }
        stream.push_str("ET\n");
        objects.push(format!(
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents {} 0 R >>",
            5 + i * 2
        ));
        objects.push(format!("<< /Length {} >>\nstream\n{stream}endstream", stream.len()));
    }
    let mut out = String::from("%PDF-1.4\n");
    let mut offsets = Vec::new();
    for (i, obj) in objects.iter().enumerate() {
        offsets.push(out.len());
        out.push_str(&format!("{} 0 obj\n{obj}\nendobj\n", i + 1));
    }
    let xref = out.len();
    out.push_str(&format!("xref\n0 {}\n0000000000 65535 f \n", objects.len() + 1));
    for o in offsets {
        out.push_str(&format!("{o:010} 00000 n \n"));
    }
    out.push_str(&format!("trailer\n<< /Size {} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n", objects.len() + 1));
    out.into_bytes()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::Vault;

    #[test]
    fn demo_vault_indexes_cleanly() {
        let dir = tempfile::tempdir().unwrap();
        let n = write_demo_vault(dir.path()).unwrap();
        assert!(n > 10, "wrote {n} files");
        assert_eq!(write_demo_vault(dir.path()).unwrap(), 0, "never overwrites");
        let vault = Vault::open_ephemeral(dir.path()).unwrap();
        let report = vault.full_scan().unwrap();
        assert!(report.errors.is_empty(), "{:?}", report.errors);
        let stats = vault.index.stats().unwrap();
        assert_eq!(stats.unresolved_links, 0, "all demo links resolve: {:?}", vault.index.unresolved().unwrap());
        assert!(stats.canvases >= 1 && stats.tasks >= 6 && stats.annotation_layers >= 1, "{stats:?}");
        let clients = vault.index.clients().unwrap();
        assert!(clients.len() >= 2);
    }

    #[test]
    fn sample_pdf_is_well_formed() {
        let pdf = sample_pdf();
        let text = String::from_utf8(pdf).unwrap();
        assert!(text.starts_with("%PDF-1.4"));
        let startxref: usize = text.rsplit("startxref\n").next().unwrap().lines().next().unwrap().parse().unwrap();
        assert_eq!(&text[startxref..startxref + 4], "xref");
        assert!(text.contains("R1: Events must reach the data warehouse within 3 seconds."));
    }
}
