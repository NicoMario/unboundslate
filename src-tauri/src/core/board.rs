//! Editing boards (`.canvas.json`) and the Doc ↔ Canvas bridge (Phase 4).
//!
//! * `board` / `save_board` / `create_board`: the interactive canvas reads the
//!   file as written and saves it back validated; the index and the topology
//!   (what agents read) follow on every save.
//! * `doc_board`: Doc → Canvas. A note gets a board with one frame per
//!   section; each frame holds a live `file` card (`subpath: #Heading`), so
//!   the canvas shows the document's current text. Sections added later
//!   appear as new frames the next time the board is opened.
//! * `card_to_doc`: Canvas → Doc. A sticky or text card becomes a paragraph
//!   with a block id in the section of the frame it sits in, and the card
//!   turns into a live reference to that block (`subpath: #^card-…`).

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::json;

use super::canvas::{self, Canvas, CanvasNode, CanvasNodeKind, Topology};
use super::error::{CoreError, CoreResult};
use super::index::NodeFilter;
use super::markdown;
use super::vault::Vault;

pub const CANVAS_EXT: &str = ".canvas.json";

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct BoardDoc {
    pub path: String,
    pub id: String,
    pub canvas: Canvas,
    pub topology: Topology,
    /// Vault path of the note this board mirrors (Doc ↔ Canvas), if any.
    pub doc: Option<String>,
    // --- data safety ---
    /// Set by a save that met a conflicting change on disk: the other
    /// version of the board, kept as its own file.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub conflict_copy: Option<String>,
}

fn frame(id: String, label: &str, x: f64, y: f64, w: f64, h: f64) -> CanvasNode {
    CanvasNode {
        id,
        kind: CanvasNodeKind::Group,
        x,
        y,
        width: w,
        height: h,
        text: None,
        file: None,
        subpath: None,
        url: None,
        label: Some(label.to_string()),
        color: None,
        shape: None,
        node_ref: None,
        author: None,
        votes: None,
        tags: vec![],
        cells: vec![],
        icon: None,
        extra: BTreeMap::new(),
    }
}

fn file_card(id: String, file: &str, subpath: Option<String>, x: f64, y: f64, w: f64, h: f64) -> CanvasNode {
    CanvasNode { kind: CanvasNodeKind::File, file: Some(file.to_string()), subpath, label: None, ..frame(id, "", x, y, w, h) }
}

/// `## Heading` sections of a body (level 2, else level 3), outside code fences.
pub fn sections(body: &str) -> Vec<String> {
    let mut by_level: BTreeMap<usize, Vec<String>> = BTreeMap::new();
    let mut fence = false;
    for line in body.lines() {
        let t = line.trim_start();
        if t.starts_with("```") || t.starts_with("~~~") {
            fence = !fence;
            continue;
        }
        if fence {
            continue;
        }
        let hashes = t.chars().take_while(|c| *c == '#').count();
        if (2..=3).contains(&hashes) && t[hashes..].starts_with(' ') {
            let text = t[hashes..].trim().trim_end_matches('#').trim().to_string();
            if !text.is_empty() {
                by_level.entry(hashes).or_default().push(text);
            }
        }
    }
    by_level.into_values().next().unwrap_or_default()
}

/// Insert `paragraph` at the end of the section under `heading` (or at the end).
pub fn insert_into_section(body: &str, heading: Option<&str>, paragraph: &str) -> String {
    let lines: Vec<&str> = body.lines().collect();
    let level_of = |l: &str| {
        let t = l.trim_start();
        let h = t.chars().take_while(|c| *c == '#').count();
        ((1..=6).contains(&h) && t[h..].starts_with(' ')).then_some(h)
    };
    let mut insert_at = lines.len();
    if let Some(h) = heading {
        let mut fence = false;
        let mut found: Option<(usize, usize)> = None;
        for (i, l) in lines.iter().enumerate() {
            let t = l.trim_start();
            if t.starts_with("```") || t.starts_with("~~~") {
                fence = !fence;
            }
            if fence {
                continue;
            }
            if let Some(level) = level_of(l) {
                match found {
                    None if l.trim_start()[level..].trim().eq_ignore_ascii_case(h.trim()) => found = Some((i, level)),
                    Some((_, lvl)) if level <= lvl => {
                        insert_at = i;
                        break;
                    }
                    _ => {}
                }
            }
        }
        if found.is_none() {
            insert_at = lines.len();
        }
    }
    // Step back over blank lines so the paragraph joins the section.
    let mut at = insert_at;
    while at > 0 && lines[at - 1].trim().is_empty() {
        at -= 1;
    }
    let mut out: Vec<String> = lines[..at].iter().map(|s| s.to_string()).collect();
    if !out.is_empty() {
        out.push(String::new());
    }
    out.push(paragraph.to_string());
    if at < lines.len() {
        out.push(String::new());
        out.extend(lines[at..].iter().skip_while(|l| l.trim().is_empty()).map(|s| s.to_string()));
    }
    let mut text = out.join("\n");
    text.push('\n');
    text
}

// --- agent tooling ---
/// Boards that may be written: `.canvas.json`, and Obsidian `.canvas` files
/// when the person opted in. Excalidraw drawings are read-only.
pub(crate) fn writable_board(path: &str) -> CoreResult<()> {
    // --- agent tooling --- Obsidian canvases only when the person opted in; Excalidraw never
    let obsidian = super::excalidraw::board_format(path) == Some(super::excalidraw::BoardFormat::ObsidianCanvas);
    if obsidian && !super::review::obsidian_canvas_writes() {
        return Err(CoreError::Invalid(format!(
        "`{path}` is an Obsidian canvas and read-only here, so Obsidian keeps opening it. Enable \"Agents may edit Obsidian .canvas files\" under Agents, or create a new board (edit_canvas with `title`)."
        )));
    }
    if super::excalidraw::board_format(path) == Some(super::excalidraw::BoardFormat::Excalidraw) {
        return Err(CoreError::Invalid(format!("`{path}` is an Excalidraw drawing and read-only; create a new board (edit_canvas with `title`) instead")));
    }
    if !path.ends_with(CANVAS_EXT) && !obsidian {
        return Err(CoreError::Invalid(format!("`{path}` is not a .canvas.json file")));
    }
    Ok(())
}

impl Vault {
    /// A board as written on disk, with its topology.
    pub fn board(&self, reference: &str) -> CoreResult<BoardDoc> {
        let mut node = self.index.resolve(reference)?.ok_or_else(|| CoreError::NotFound(reference.to_string()))?;
        if node.kind != "canvas" {
            // A note and its board often share a name: prefer the board
            // with that title, else the one next to the note (`x.md` → `x.canvas.json`).
            let r = reference.trim().to_lowercase();
            let boards = self.index.list_all(&NodeFilter { kind: Some("canvas".into()), ..Default::default() })?; // --- performance --- no row cap
            node = boards
                .into_iter()
                .find(|b| b.title.to_lowercase() == r || node.path.trim_end_matches(".md") == b.path.trim_end_matches(CANVAS_EXT))
                .ok_or_else(|| CoreError::Invalid(format!("`{}` is not a canvas", node.title)))?;
        }
        let text = std::fs::read_to_string(self.abs_path(&node.path)?)?;
        let canvas = super::excalidraw::parse_board(&node.path, &text)?; // --- agent tooling ---
        let topology = self.index.canvas(&node.id)?.map(|(_, t)| t).ok_or_else(|| CoreError::NotFound(node.id.clone()))?;
        let doc = canvas.extra.get("doc").and_then(|v| v.as_str()).map(str::to_string);
        Ok(BoardDoc { path: node.path, id: node.id, canvas, topology, doc, conflict_copy: None })
    }

    /// Validate and write a board, then return it re-read with a fresh topology.
    pub fn save_board(&self, path: &str, canvas: &Canvas) -> CoreResult<BoardDoc> {
        writable_board(path)?; // --- agent tooling ---
        for n in &canvas.nodes {
            if !(n.x.is_finite() && n.y.is_finite() && n.width > 0.0 && n.height > 0.0) {
                return Err(CoreError::Invalid(format!("canvas node `{}` has an invalid position or size", n.id)));
            }
        }
        let text = canvas::serialize_canvas(canvas)?;
        canvas::parse_canvas(&text)?; // ids unique, edges point at nodes
        let abs = self.write_file(path, &text)?;
        // An unchanged file is not re-indexed; it is already in the index.
        let id = match self.index_file(&abs)? {
            Some(id) => id,
            None => self.index.resolve(path)?.map(|n| n.id).ok_or_else(|| CoreError::Invalid(format!("`{path}` was not indexed")))?,
        };
        self.board(&id)
    }

    pub fn create_board(&self, title: &str, folder: &str, client: Option<&str>) -> CoreResult<BoardDoc> {
        markdown::ensure_valid_title(title)?;
        let path = self.unique_path(folder, title, CANVAS_EXT)?;
        let canvas = Canvas {
            version: "1.0".into(),
            id: Some(format!("canvas-{}", &uuid::Uuid::new_v4().simple().to_string()[..10])),
            title: Some(title.to_string()),
            client: client.map(str::to_string),
            ..Default::default()
        };
        self.save_board(&path, &canvas)
    }

    /// Doc → Canvas: open (or create) the board that mirrors a note, adding a
    /// frame with a live section card for every section not on it yet.
    pub fn doc_board(&self, note_ref: &str) -> CoreResult<BoardDoc> {
        let (summary, mut note) = self.read_node(note_ref)?;
        let linked = note
            .frontmatter
            .extra
            .get("canvas")
            .and_then(|v| v.as_str())
            .map(str::to_string)
            .filter(|p| self.abs_path(p).map(|a| a.exists()).unwrap_or(false));
        let (path, mut canvas) = match &linked {
            Some(p) => (p.clone(), canvas::parse_canvas(&std::fs::read_to_string(self.abs_path(p)?)?)?),
            None => {
                let folder = summary.path.rsplit_once('/').map(|(f, _)| f.to_string()).unwrap_or_default();
                let stem = summary.path.rsplit('/').next().unwrap_or(&summary.path).trim_end_matches(".md").to_string();
                let path = self.unique_path(&folder, &stem, CANVAS_EXT)?;
                let mut c = Canvas {
                    version: "1.0".into(),
                    id: Some(format!("canvas-{}", summary.id)),
                    title: Some(format!("{} (board)", summary.title)),
                    client: summary.client.clone(),
                    project: summary.project.clone(),
                    ..Default::default()
                };
                c.extra.insert("doc".into(), json!(summary.path));
                (path, c)
            }
        };

        let mut heads = sections(&note.body);
        let whole_page = heads.is_empty();
        if whole_page {
            heads = vec![summary.title.clone()];
        }
        let has_frame = |c: &Canvas, h: &str| {
            c.nodes.iter().any(|n| {
                n.kind == CanvasNodeKind::Group
                    && (n.extra.get("heading").and_then(|v| v.as_str()) == Some(h) || n.label.as_deref().is_some_and(|l| l.eq_ignore_ascii_case(h)))
            })
        };
        let mut x = canvas.nodes.iter().map(|n| n.x + n.width).fold(f64::NEG_INFINITY, f64::max);
        x = if x.is_finite() { x + 80.0 } else { 0.0 };
        for h in heads {
            if has_frame(&canvas, &h) {
                continue;
            }
            let fid = format!("frame-{}", canvas::sanitize_id(&h).to_lowercase());
            let fid = if canvas.nodes.iter().any(|n| n.id == fid) { format!("{fid}-{}", canvas.nodes.len()) } else { fid };
            let mut f = frame(fid.clone(), &h, x, 0.0, 440.0, 360.0);
            f.extra.insert("heading".into(), json!(h));
            canvas.nodes.push(f);
            let subpath = (!whole_page).then(|| format!("#{h}"));
            canvas.nodes.push(file_card(format!("{fid}-card"), &summary.path, subpath, x + 30.0, 56.0, 380.0, 270.0));
            x += 520.0;
        }

        if linked.is_none() {
            note.frontmatter.extra.insert("canvas".into(), serde_yaml::Value::String(path.clone()));
            self.write_node(&summary.path, &note)?;
        }
        self.save_board(&path, &canvas)
    }

    /// Canvas → Doc: move a sticky or text card into the linked note.
    pub fn card_to_doc(&self, board_path: &str, node_id: &str) -> CoreResult<BoardDoc> {
        let mut board = self.board(board_path)?;
        let doc = board.doc.clone().ok_or_else(|| CoreError::Invalid("this board is not linked to a document".into()))?;
        let card = board
            .canvas
            .nodes
            .iter()
            .find(|n| n.id == node_id)
            .cloned()
            .ok_or_else(|| CoreError::NotFound(format!("card `{node_id}`")))?;
        if !matches!(card.kind, CanvasNodeKind::Sticky | CanvasNodeKind::Text | CanvasNodeKind::Shape) {
            return Err(CoreError::Invalid("only sticky notes, text and shapes can move into the document".into()));
        }
        let text = card.text.clone().unwrap_or_default().trim().replace('\n', " ");
        if text.is_empty() {
            return Err(CoreError::Invalid("the card is empty".into()));
        }
        // The innermost frame that contains the card names the section.
        let (cx, cy) = (card.x + card.width / 2.0, card.y + card.height / 2.0);
        let heading = board
            .canvas
            .nodes
            .iter()
            .filter(|g| g.kind == CanvasNodeKind::Group && cx >= g.x && cx <= g.x + g.width && cy >= g.y && cy <= g.y + g.height)
            .min_by(|a, b| (a.width * a.height).total_cmp(&(b.width * b.height)))
            .and_then(|g| g.extra.get("heading").and_then(|v| v.as_str()).map(str::to_string).or_else(|| g.label.clone()));

        let (summary, mut note) = self.read_node(&doc)?;
        let existing: Vec<String> = markdown::extract_blocks(&note.body).into_iter().map(|b| b.id).collect();
        let base = format!("card-{}", canvas::sanitize_id(&card.id).to_lowercase().replace('_', "-"));
        let mut block = base.clone();
        let mut n = 1;
        while existing.contains(&block) {
            block = format!("{base}-{n}");
            n += 1;
        }
        note.body = insert_into_section(&note.body, heading.as_deref(), &format!("{text} ^{block}"));
        self.write_node(&summary.path, &note)?;

        if let Some(c) = board.canvas.nodes.iter_mut().find(|n| n.id == node_id) {
            c.kind = CanvasNodeKind::File;
            c.file = Some(summary.path.clone());
            c.subpath = Some(format!("#^{block}"));
            c.text = None;
            c.shape = None;
        }
        board = self.save_board(&board.path, &board.canvas)?;
        Ok(board)
    }

    /// Boards that mirror a note (`doc` key), for the Doc ↔ Canvas toggle.
    pub fn boards_for_doc(&self, note_path: &str) -> CoreResult<Vec<String>> {
        let mut out = Vec::new();
        for n in self.index.list_all(&NodeFilter { kind: Some("canvas".into()), ..Default::default() })? { // --- performance --- no row cap
            if let Some((c, _)) = self.index.canvas(&n.id)? {
                if c.extra.get("doc").and_then(|v| v.as_str()) == Some(note_path) {
                    out.push(n.path);
                }
            }
        }
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::demo;

    fn demo_vault() -> (tempfile::TempDir, std::sync::Arc<Vault>) {
        let dir = tempfile::tempdir().unwrap();
        demo::write_demo_vault(dir.path()).unwrap();
        let v = Vault::open_ephemeral(dir.path()).unwrap();
        v.full_scan().unwrap();
        (dir, v)
    }

    #[test]
    fn sections_and_insertion() {
        let body = "# T\n\n## A\n\nOne.\n\n```\n## not a heading\n```\n\n## B\n\nTwo.\n";
        assert_eq!(sections(body), vec!["A", "B"]);
        let out = insert_into_section(body, Some("A"), "New ^card-x");
        // The fenced block belongs to section A, so the paragraph follows it.
        assert!(out.contains("```\n\nNew ^card-x\n\n## B"), "{out}");
        let end = insert_into_section(body, Some("Missing"), "Tail");
        assert!(end.ends_with("Two.\n\nTail\n"), "{end}");
        assert_eq!(sections("# Only\n\n### Deep\n"), vec!["Deep"]);
    }

    #[test]
    fn save_validates_and_reindexes() {
        let (_d, v) = demo_vault();
        let mut b = v.board("System Architecture").unwrap();
        assert!(b.topology.mermaid.starts_with("flowchart"));
        let mut sticky = b.canvas.nodes.iter().find(|n| n.kind == CanvasNodeKind::Sticky).unwrap().clone();
        sticky.id = "s-new".into();
        sticky.text = Some("Idea: replay queue".into());
        b.canvas.nodes.push(sticky);
        let saved = v.save_board(&b.path, &b.canvas).unwrap();
        assert!(saved.topology.nodes.iter().any(|n| n.label == "Idea: replay queue"));
        let mut bad = saved.canvas.clone();
        bad.nodes.push(bad.nodes[0].clone());
        assert!(v.save_board(&b.path, &bad).is_err(), "duplicate ids are rejected");
        assert!(v.save_board("notes/x.md", &saved.canvas).is_err());
        let created = v.create_board("Retro board", "boards", Some("Acme Corp")).unwrap();
        assert_eq!(created.path, "boards/retro-board.canvas.json");
    }

    #[test]
    fn private_stickies_stay_hidden_from_agents() {
        let (_d, v) = demo_vault();
        let mut b = v.board("System Architecture").unwrap();
        for n in b.canvas.nodes.iter_mut().filter(|n| n.kind == CanvasNodeKind::Sticky) {
            n.extra.insert("hidden".into(), json!(true));
        }
        let saved = v.save_board(&b.path, &b.canvas).unwrap();
        assert!(!saved.topology.mermaid.contains("CDC"));
        assert!(saved.topology.mermaid.contains("Private note"));
    }

    #[test]
    fn doc_to_canvas_and_back() {
        let (dir, v) = demo_vault();
        let b = v.doc_board("Architecture Workshop").unwrap();
        assert_eq!(b.path, "clients/acme-corp/architecture-workshop-1.canvas.json", "the existing board is not taken over");
        assert_eq!(b.doc.as_deref(), Some("clients/acme-corp/architecture-workshop.md"));
        let frames: Vec<_> = b.canvas.nodes.iter().filter(|n| n.kind == CanvasNodeKind::Group).filter_map(|n| n.label.clone()).collect();
        assert_eq!(frames, vec!["Data Flow", "Hosting", "Decisions"]);
        assert!(b.canvas.nodes.iter().any(|n| n.subpath.as_deref() == Some("#Hosting")));
        let note = std::fs::read_to_string(dir.path().join("clients/acme-corp/architecture-workshop.md")).unwrap();
        assert!(note.contains("canvas: clients/acme-corp/architecture-workshop-1.canvas.json"));

        // Idempotent, and new sections show up as new frames.
        assert_eq!(v.doc_board("Architecture Workshop").unwrap().canvas.nodes.len(), 6);
        let (s, mut n) = v.read_node("Architecture Workshop").unwrap();
        n.body.push_str("\n## Open questions\n\nWho runs n8n?\n");
        v.write_node(&s.path, &n).unwrap();
        let b = v.doc_board("Architecture Workshop").unwrap();
        assert_eq!(b.canvas.nodes.len(), 8);
        assert!(v.boards_for_doc(&s.path).unwrap().contains(&b.path));

        // A sticky in the "Hosting" frame moves into that section.
        let mut canvas = b.canvas.clone();
        let host = canvas.nodes.iter().find(|n| n.label.as_deref() == Some("Hosting")).unwrap().clone();
        let mut sticky = frame("st-1".into(), "", host.x + 40.0, host.y + 200.0, 200.0, 100.0);
        sticky.kind = CanvasNodeKind::Sticky;
        sticky.label = None;
        sticky.text = Some("Use two availability zones".into());
        canvas.nodes.push(sticky);
        v.save_board(&b.path, &canvas).unwrap();
        let after = v.card_to_doc(&b.path, "st-1").unwrap();
        let card = after.canvas.nodes.iter().find(|n| n.id == "st-1").unwrap();
        assert_eq!(card.kind, CanvasNodeKind::File);
        assert_eq!(card.subpath.as_deref(), Some("#^card-st-1"));
        let note = std::fs::read_to_string(dir.path().join(&s.path)).unwrap();
        let hosting = note.find("## Hosting").unwrap();
        let para = note.find("Use two availability zones ^card-st-1").unwrap();
        assert!(para > hosting && para < note.find("## Decisions").unwrap(), "{note}");
        assert!(v.card_to_doc(&b.path, "st-1").is_err(), "a file card cannot move again");
    }
}
