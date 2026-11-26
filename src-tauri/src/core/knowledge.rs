//! Read models and writes for the knowledge UI (Phase 2): the outline of a
//! note (for `[[Note#` autocomplete), live resolution of one embed (for
//! transclusions inserted in the editor before they are saved), the
//! knowledge graph, and saving a PDF annotation layer from the viewer.

use std::collections::{HashMap, HashSet};

use serde::{Deserialize, Serialize};

use super::annotations::{self, AnnotationLayer};
use super::error::{CoreError, CoreResult};
use super::index::{NodeFilter, NodeSummary};
use super::markdown;
use super::vault::{classify, FileKind, Transclusion, Vault};

/// Headings and block ids of one note.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Outline {
    pub node: NodeSummary,
    pub headings: Vec<OutlineHeading>,
    pub blocks: Vec<markdown::Block>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct OutlineHeading {
    pub level: u8,
    pub text: String,
    pub line: usize,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GraphNode {
    #[serde(flatten)]
    pub node: NodeSummary,
    /// Number of distinct neighbours (in + out).
    pub degree: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct GraphEdge {
    pub from: String,
    pub to: String,
    /// `link`, `embed` or `relation:<type>`.
    pub kind: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct KnowledgeGraph {
    pub nodes: Vec<GraphNode>,
    pub edges: Vec<GraphEdge>,
    // --- performance --- explicit sampling instead of a silent cap
    /// Nodes and edges in scope before sampling.
    #[serde(default)]
    pub total_nodes: usize,
    #[serde(default)]
    pub total_edges: usize,
    /// `true` when only the best-connected `max_nodes` nodes are returned.
    #[serde(default)]
    pub sampled: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SavedAnnotations {
    pub layer: AnnotationLayer,
    /// The generated `## Extracted Highlights & Annotations` block.
    pub markdown: String,
    /// Ids of the notes whose highlight block was rewritten.
    pub updated_notes: Vec<String>,
}

fn headings_of(body: &str) -> Vec<OutlineHeading> {
    let mut out = Vec::new();
    let mut in_fence = false;
    for (i, line) in body.lines().enumerate() {
        let t = line.trim_start();
        if t.starts_with("```") || t.starts_with("~~~") {
            in_fence = !in_fence;
            continue;
        }
        if in_fence {
            continue;
        }
        let hashes = t.chars().take_while(|c| *c == '#').count();
        if (1..=6).contains(&hashes) && t[hashes..].starts_with(' ') {
            let text = t[hashes..].trim().trim_end_matches('#').trim().to_string();
            if !text.is_empty() {
                out.push(OutlineHeading { level: hashes as u8, text, line: i + 1 });
            }
        }
    }
    out
}

impl Vault {
    pub fn outline(&self, reference: &str) -> CoreResult<Outline> {
        let node = self.index.resolve(reference)?.ok_or_else(|| CoreError::NotFound(reference.to_string()))?;
        let body = self.index.body(&node.id)?.unwrap_or_default();
        let (headings, blocks) = if node.kind == "markdown" {
            (headings_of(&body), markdown::extract_blocks(&body))
        } else {
            (vec![], vec![])
        };
        Ok(Outline { node, headings, blocks })
    }

    /// Resolve one embed, given the inside of `![[…]]` (`Note#^block`, `Note#Heading`, `assets/x.pdf`).
    pub fn resolve_embed(&self, inner: &str) -> CoreResult<Transclusion> {
        let inner = inner.trim().trim_start_matches("![[").trim_end_matches("]]");
        if inner.is_empty() || inner.contains('\n') || inner.contains("]]") {
            return Err(CoreError::Invalid(format!("embed `{inner}`")));
        }
        self.transclusions(&format!("![[{inner}]]"), "")
            .pop()
            .ok_or_else(|| CoreError::Invalid(format!("embed `{inner}`")))
    }

    /// All nodes and the link / embed / relation edges between them.
    /// `client` limits the graph to one client's nodes plus the nodes they link to.
    pub fn knowledge_graph(&self, client: Option<&str>) -> CoreResult<KnowledgeGraph> {
        self.knowledge_graph_sampled(client, None)
    }

    // --- performance ---
    /// The graph, or with `max_nodes` only that many of the best-connected
    /// nodes and the edges between them (`sampled` says so).
    pub fn knowledge_graph_sampled(&self, client: Option<&str>, max_nodes: Option<usize>) -> CoreResult<KnowledgeGraph> {
        let all = self.index.list_all(&NodeFilter { ..Default::default() })?; // --- performance --- no row cap
        let mut edges: Vec<GraphEdge> = self
            .index
            .graph_edges()?
            .into_iter()
            .map(|(from, to, kind)| GraphEdge { from, to, kind })
            .collect();
        edges.sort_by(|a, b| (&a.from, &a.to, &a.kind).cmp(&(&b.from, &b.to, &b.kind)));
        edges.dedup();

        let keep: HashSet<String> = match client.map(str::trim).filter(|c| !c.is_empty()) {
            None => all.iter().map(|n| n.id.clone()).collect(),
            Some(c) => {
                let own: HashSet<String> = all
                    .iter()
                    .filter(|n| n.client.as_deref().is_some_and(|x| x.eq_ignore_ascii_case(c)))
                    .map(|n| n.id.clone())
                    .collect();
                let mut keep = own.clone();
                for e in &edges {
                    if own.contains(&e.from) {
                        keep.insert(e.to.clone());
                    }
                    if own.contains(&e.to) {
                        keep.insert(e.from.clone());
                    }
                }
                keep
            }
        };
        edges.retain(|e| keep.contains(&e.from) && keep.contains(&e.to));

        let mut neighbours: HashMap<&str, HashSet<&str>> = HashMap::new();
        for e in &edges {
            neighbours.entry(&e.from).or_default().insert(&e.to);
            neighbours.entry(&e.to).or_default().insert(&e.from);
        }
        let nodes = all
            .iter()
            .filter(|n| keep.contains(&n.id))
            .map(|n| GraphNode {
                degree: neighbours.get(n.id.as_str()).map_or(0, |s| s.len() as u32),
                node: n.clone(),
            })
            .collect();
        let mut nodes: Vec<GraphNode> = nodes;
        let (total_nodes, total_edges) = (nodes.len(), edges.len());
        let mut sampled = false;
        if let Some(max) = max_nodes.filter(|m| *m < nodes.len()) {
            nodes.sort_by(|a, b| b.degree.cmp(&a.degree).then_with(|| a.node.id.cmp(&b.node.id)));
            nodes.truncate(max);
            let ids: HashSet<&str> = nodes.iter().map(|n| n.node.id.as_str()).collect();
            edges.retain(|e| ids.contains(e.from.as_str()) && ids.contains(e.to.as_str()));
            sampled = true;
        }
        Ok(KnowledgeGraph { nodes, edges, total_nodes, total_edges, sampled })
    }

    /// Validate and write an annotation layer from the PDF viewer, then
    /// rewrite the highlight block of every note that embeds the asset.
    pub fn save_annotations(&self, mut layer: AnnotationLayer) -> CoreResult<SavedAnnotations> {
        let _write = self.write_lock()?; // --- data safety --- (lock order: write, then annotation)
        let abs = self.abs_path(&layer.asset)?;
        if !abs.is_file() || classify(&abs) != FileKind::Asset {
            return Err(CoreError::Invalid(format!("`{}` is not a PDF or image in this vault", layer.asset)));
        }
        let mut seen = HashSet::new();
        for a in &layer.annotations {
            if a.id.trim().is_empty() || !seen.insert(a.id.as_str()) {
                return Err(CoreError::Invalid(format!("annotation id `{}` is empty or duplicated", a.id)));
            }
            if a.page == 0 {
                return Err(CoreError::Invalid(format!("annotation `{}`: pages start at 1", a.id)));
            }
            if a.rects.iter().any(|r| !(r.x.is_finite() && r.y.is_finite() && r.width >= 0.0 && r.height >= 0.0)) {
                return Err(CoreError::Invalid(format!("annotation `{}`: invalid rectangle", a.id)));
            }
        }
        layer.version = layer.version.max(1);
        layer.annotations.sort_by(|a, b| a.page.cmp(&b.page).then_with(|| first_y(a).total_cmp(&first_y(b))));
        let _guard = self.annotation_lock.lock().unwrap_or_else(|p| p.into_inner());
        // Keep recognized handwriting the viewer did not know about yet.
        if let Ok(current) = self.annotation_layer(&layer.asset) {
            for a in layer.annotations.iter_mut().filter(|a| a.ocr_hash.is_none() && a.ocr_text.is_none()) {
                if let Some(c) = current.annotations.iter().find(|c| c.id == a.id && c.path == a.path && c.ocr_hash.is_some()) {
                    a.ocr_text = c.ocr_text.clone();
                    a.ocr_of = c.ocr_of.clone();
                    a.ocr_hash = c.ocr_hash.clone();
                }
            }
        }
        self.save_annotation_layer(&layer)?;
        drop(_guard);
        let updated_notes = self.sync_highlight_blocks(&layer.asset)?;
        let markdown = annotations::to_markdown(&annotations::extract(&layer));
        Ok(SavedAnnotations { layer, markdown, updated_notes })
    }
}

fn first_y(a: &annotations::Annotation) -> f64 {
    a.rects.first().map_or(f64::MAX, |r| r.y)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::annotations::{Annotation, AnnotationKind, Rect};
    use crate::core::demo;

    fn demo_vault() -> (tempfile::TempDir, std::sync::Arc<Vault>) {
        let dir = tempfile::tempdir().unwrap();
        demo::write_demo_vault(dir.path()).unwrap();
        let v = Vault::open_ephemeral(dir.path()).unwrap();
        v.full_scan().unwrap();
        (dir, v)
    }

    #[test]
    fn outline_lists_headings_and_blocks() {
        let (_d, v) = demo_vault();
        let o = v.outline("Architecture Workshop").unwrap();
        assert!(o.headings.iter().any(|h| h.text == "Data Flow" && h.level == 2));
        assert!(o.blocks.iter().any(|b| b.id == "ingest-flow"));
    }

    #[test]
    fn embeds_resolve_live() {
        let (_d, v) = demo_vault();
        let t = v.resolve_embed("Architecture Workshop#^eu-hosting").unwrap();
        assert!(t.content.unwrap().contains("Frankfurt"));
        let h = v.resolve_embed("![[Architecture Workshop#Hosting]]").unwrap();
        assert!(h.content.unwrap().contains("EU"));
        assert!(v.resolve_embed("Missing note").unwrap().target_id.is_none());
        assert!(v.resolve_embed("a]]b").is_err());
    }

    #[test]
    fn graph_has_edges_and_client_scope() {
        let (_d, v) = demo_vault();
        let g = v.knowledge_graph(None).unwrap();
        assert!(g.edges.iter().any(|e| e.from == "demo-welcome" && e.kind == "link"));
        assert!(g.nodes.iter().find(|n| n.node.id == "demo-welcome").unwrap().degree >= 4);
        let acme = v.knowledge_graph(Some("Acme Corp")).unwrap();
        assert!(acme.nodes.len() < g.nodes.len());
        assert!(acme.nodes.iter().all(|n| n.node.client.as_deref() != Some("Globex Retail") || acme.edges.iter().any(|e| e.from == n.node.id || e.to == n.node.id)));
    }

    #[test]
    fn saving_annotations_updates_embedding_notes() {
        let (dir, v) = demo_vault();
        let mut layer = v.annotation_layer(demo::SAMPLE_PDF).unwrap();
        layer.annotations.push(Annotation {
            id: "hl-new".into(),
            kind: AnnotationKind::Highlight,
            page: 2,
            rects: vec![Rect { x: 72.0, y: 70.0, width: 300.0, height: 13.0 }],
            path: None,
            color: Some("#F5A524".into()),
            text: Some("Inventory updates are polled every 5 minutes from the ERP.".into()),
            note: None,
            ocr_text: None,
            ocr_of: vec![],
            ocr_hash: None,
            author: None,
            created_at: None,
        });
        let saved = v.save_annotations(layer.clone()).unwrap();
        assert_eq!(saved.updated_notes, vec!["acme-rfp-review".to_string()]);
        let note = std::fs::read_to_string(dir.path().join("clients/acme-corp/rfp-review.md")).unwrap();
        assert!(note.contains("polled every 5 minutes"), "{note}");
        assert!(dir.path().join("assets/acme-rfp.pdf.annotations.json").exists());

        layer.annotations.push(layer.annotations[0].clone());
        assert!(v.save_annotations(layer).is_err(), "duplicate ids are rejected");
        let bad = AnnotationLayer { version: 1, asset: "Welcome.md".into(), annotations: vec![] };
        assert!(v.save_annotations(bad).is_err(), "only assets carry layers");
    }
}
