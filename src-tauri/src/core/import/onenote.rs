//! OneNote importer.
//!
//! OneNote's native `.one` format is proprietary and undocumented, so this
//! importer reads an **exported** notebook: a folder tree of HTML pages, as
//! produced by the Microsoft Graph API (`GET /me/onenote/pages/{id}/content`),
//! by OneNote export tools, or as Markdown from `onenote-md-exporter`.
//!
//! The folder tree maps onto the OneNote hierarchy:
//! `Notebook/[Section Group/…]/Section/Page.html` → frontmatter keys
//! `notebook`, `section_groups`, `section`. Pages become Markdown notes;
//! Graph `data-tag="to-do"` paragraphs become `- [ ]` checkboxes; images and
//! attachments are copied to `assets/onenote/…` and links are rewritten.

use std::path::Path;

use once_cell::sync::Lazy;
use regex::Regex;
use walkdir::WalkDir;

use super::ImportReport;
use crate::core::error::{CoreError, CoreResult};
use crate::core::markdown;
use crate::core::node::{Frontmatter, Node, NodeType};
use crate::core::vault::{slugify, Vault};

static TITLE_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?is)<title[^>]*>(.*?)</title>").expect("regex"));
static CREATED_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r#"(?is)<meta\s+name="created"\s+content="([^"]+)""#).expect("regex"));
static TODO_RE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r#"(?is)<(p|li|span)([^>]*)data-tag="to-do(:completed)?"([^>]*)>(.*?)</(p|li|span)>"#).expect("regex")
});
static SRC_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r#"(?i)(src|href|data)="([^"]+)""#).expect("regex"));
static HEAD_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?is)<head[^>]*>.*?</head>").expect("regex"));

/// Turn Graph to-do tags into marker text that survives HTML→Markdown conversion.
fn mark_todos(html: &str) -> String {
    TODO_RE
        .replace_all(html, |c: &regex::Captures<'_>| {
            let done = c.get(3).is_some();
            format!("<p>UNBOUNDSLATE_TODO_{} {}</p>", if done { "X" } else { "O" }, &c[5])
        })
        .to_string()
}

fn finish_todos(md: &str) -> String {
    md.lines()
        .map(|l| {
            let t = l.trim_start();
            if let Some(rest) = t.strip_prefix("UNBOUNDSLATE\\_TODO\\_X ").or_else(|| t.strip_prefix("UNBOUNDSLATE_TODO_X ")) {
                format!("- [x] {rest}")
            } else if let Some(rest) = t.strip_prefix("UNBOUNDSLATE\\_TODO\\_O ").or_else(|| t.strip_prefix("UNBOUNDSLATE_TODO_O ")) {
                format!("- [ ] {rest}")
            } else {
                l.to_string()
            }
        })
        .collect::<Vec<_>>()
        .join("\n")
}

fn decode_entities(s: &str) -> String {
    s.replace("&amp;", "&").replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&#39;", "'")
}

/// Convert one exported OneNote HTML page to Markdown.
pub fn html_page_to_markdown(html: &str) -> String {
    let body = HEAD_RE.replace(html, "");
    let md = htmd::convert(&mark_todos(&body)).unwrap_or_else(|_| body.to_string());
    let md = finish_todos(&md);
    md.trim().to_string() + "\n"
}

pub fn import(source: &Path, vault: &Vault, dest_folder: &str) -> CoreResult<ImportReport> {
    if !source.is_dir() {
        return Err(CoreError::NotFound(format!("OneNote export {}", source.display())));
    }
    let source = crate::core::platform::canonicalize(source)?; // --- windows ---
    let dest = dest_folder.trim_matches('/');
    let dest = if dest.is_empty() { "onenote".to_string() } else { dest.to_string() };
    let mut report = ImportReport::default();

    for entry in WalkDir::new(&source).into_iter().filter_map(Result::ok).filter(|e| e.file_type().is_file()) {
        let path = entry.path();
        let ext = path.extension().map(|e| e.to_string_lossy().to_ascii_lowercase()).unwrap_or_default();
        if !matches!(ext.as_str(), "html" | "htm" | "md") {
            continue;
        }
        let rel_src = path.strip_prefix(&source).map_err(|_| CoreError::PathEscape(path.display().to_string()))?;
        if let Err(e) = import_page(&source, path, rel_src, &ext, vault, &dest, &mut report) {
            report.errors.push((rel_src.display().to_string(), e.to_string()));
        }
    }
    Ok(report)
}

fn import_page(
    source: &Path,
    path: &Path,
    rel_src: &Path,
    ext: &str,
    vault: &Vault,
    dest: &str,
    report: &mut ImportReport,
) -> CoreResult<()> {
    let parts: Vec<String> = rel_src
        .parent()
        .map(|p| p.components().map(|c| c.as_os_str().to_string_lossy().to_string()).collect())
        .unwrap_or_default();
    let stem = path.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_else(|| "Page".into());
    let raw = std::fs::read_to_string(path)?;
    let page_folder = parts.iter().map(|p| slugify(p)).collect::<Vec<_>>().join("/");
    let asset_folder = format!("assets/onenote/{}", if page_folder.is_empty() { "root".into() } else { page_folder.clone() });

    let (title, created, mut body) = if ext == "md" {
        let node = markdown::parse_node(&raw, &stem)?;
        (node.frontmatter.title.clone(), None, node.body)
    } else {
        // Copy referenced local resources and rewrite their links before conversion.
        let html = SRC_RE
            .replace_all(&raw, |c: &regex::Captures<'_>| {
                let attr = &c[1];
                let url = decode_entities(&c[2]);
                if url.contains("://") || url.starts_with('#') || url.starts_with("data:") || url.starts_with("mailto:") {
                    return c[0].to_string();
                }
                let resource = path.parent().unwrap_or(source).join(&url);
                match crate::core::platform::canonicalize(&resource) { // --- windows ---
                    Ok(res) if res.starts_with(source) && res.is_file() => {
                        let name = res.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
                        let target_rel = format!("{asset_folder}/{name}");
                        if let Ok(abs) = vault.abs_path(&target_rel) {
                            if !abs.exists() {
                                if let Some(parent) = abs.parent() {
                                    let _ = std::fs::create_dir_all(parent);
                                }
                                if std::fs::copy(&res, &abs).is_ok() {
                                    report.attachments += 1;
                                }
                            }
                        }
                        format!("{attr}=\"/{target_rel}\"")
                    }
                    _ => c[0].to_string(),
                }
            })
            .to_string();
        let title = TITLE_RE
            .captures(&html)
            .map(|c| decode_entities(c[1].trim()))
            .filter(|t| !t.is_empty())
            .unwrap_or_else(|| stem.clone());
        let created = CREATED_RE.captures(&html).map(|c| c[1].to_string());
        (title, created, html_page_to_markdown(&html))
    };
    if !body.trim_start().starts_with("# ") {
        body = format!("# {title}\n\n{body}");
    }

    let folder = if page_folder.is_empty() { dest.to_string() } else { format!("{dest}/{page_folder}") };
    let target = format!("{folder}/{}.md", slugify(&title));
    if vault.abs_path(&target)?.exists() {
        report.skipped.push(target);
        return Ok(());
    }
    let mut fm = Frontmatter::new(title, NodeType::Note);
    fm.id = markdown::derive_id(&format!("onenote:{}", rel_src.display()));
    let extra = &mut fm.extra;
    extra.insert("imported_from".into(), "onenote".into());
    if let Some(notebook) = parts.first() {
        extra.insert("notebook".into(), notebook.clone().into());
    }
    if parts.len() >= 2 {
        extra.insert("section".into(), parts[parts.len() - 1].clone().into());
    }
    if parts.len() >= 3 {
        let groups: Vec<serde_yaml::Value> = parts[1..parts.len() - 1].iter().map(|g| g.clone().into()).collect();
        extra.insert("section_groups".into(), serde_yaml::Value::Sequence(groups));
    }
    if let Some(c) = created {
        extra.insert("created".into(), c.into());
    }
    vault.write_node(&target, &Node::new(fm, body))?;
    report.notes += 1;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    const PAGE: &str = r#"<html><head><title>Kickoff &amp; Scope</title><meta name="created" content="2026-03-01T09:00:00Z" /></head>
<body><h1>Kickoff</h1><p>Agenda for <b>Acme</b>.</p>
<p data-tag="to-do">Send NDA</p><p data-tag="to-do:completed">Book room</p>
<img src="resources/whiteboard.png" alt="board" /></body></html>"#;

    #[test]
    fn converts_html_pages() {
        let md = html_page_to_markdown(PAGE);
        assert!(md.contains("# Kickoff"));
        assert!(md.contains("**Acme**"));
        assert!(md.contains("- [ ] Send NDA"), "{md}");
        assert!(md.contains("- [x] Book room"), "{md}");
        assert!(!md.contains("<title>"));
    }

    #[test]
    fn imports_hierarchy_and_resources() {
        let src = tempfile::tempdir().unwrap();
        let dst = tempfile::tempdir().unwrap();
        let section = src.path().join("Work/Clients/Acme");
        std::fs::create_dir_all(section.join("resources")).unwrap();
        std::fs::write(section.join("Kickoff.html"), PAGE).unwrap();
        std::fs::write(section.join("resources/whiteboard.png"), b"png").unwrap();
        std::fs::write(src.path().join("Work/Loose.md"), "Plain markdown page").unwrap();

        let vault = Vault::open_ephemeral(dst.path()).unwrap();
        let report = import(src.path(), &vault, "").unwrap();
        assert_eq!((report.notes, report.attachments), (2, 1), "{report:?}");
        let page = std::fs::read_to_string(dst.path().join("onenote/work/clients/acme/kickoff-scope.md")).unwrap();
        assert!(page.contains("title: Kickoff & Scope"));
        assert!(page.contains("notebook: Work"));
        assert!(page.contains("section: Acme"));
        assert!(page.contains("- Clients"), "section groups: {page}");
        assert!(page.contains("/assets/onenote/work/clients/acme/whiteboard.png"));
        assert!(dst.path().join("assets/onenote/work/clients/acme/whiteboard.png").exists());
        let ctx = vault.node_context("Kickoff & Scope").unwrap();
        assert_eq!(ctx.frontmatter["notebook"], "Work");
    }
}
