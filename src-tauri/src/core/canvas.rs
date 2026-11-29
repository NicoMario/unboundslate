//! `.canvas.json` boards: an open schema compatible with JSON Canvas 1.0
//! (the format Obsidian uses) plus UnboundSlate extensions (sticky notes,
//! shapes, live node cards, votes), and the semantic topology + Mermaid
//! exporter that makes whiteboards readable for AI agents.

use std::collections::{BTreeMap, HashMap, HashSet};

use serde::{Deserialize, Serialize};

use super::error::{CoreError, CoreResult};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
pub struct Canvas {
    #[serde(default = "default_version")]
    pub version: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub client: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project: Option<String>,
    #[serde(default)]
    pub nodes: Vec<CanvasNode>,
    #[serde(default)]
    pub edges: Vec<CanvasEdge>,
    /// Unknown top-level keys survive a round trip.
    #[serde(flatten)]
    pub extra: BTreeMap<String, serde_json::Value>,
}

fn default_version() -> String {
    "1.0".into()
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CanvasNodeKind {
    /// Free text card (JSON Canvas `text`).
    Text,
    /// Reference to a vault file (JSON Canvas `file`).
    File,
    /// Web link preview (JSON Canvas `link`).
    Link,
    /// Frame / cluster (JSON Canvas `group`).
    Group,
    /// Workshop sticky note.
    Sticky,
    /// Architecture shape (`rect`, `database`, `decision`, `circle`, `service`, `actor`).
    Shape,
    /// Live card bound to a Markdown node (note or task) by id.
    NodeCard,
    /// Freehand ink stroke.
    Ink,
    /// Grid of cells (`cells`, first row is the header).
    Table,
    /// A named icon (`icon`) with an optional caption (`text`).
    Icon,
    /// A free line or arrow (`points`, relative to x/y). Lines whose ends
    /// touch two items are read as a connection between them.
    Line,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CanvasNode {
    pub id: String,
    #[serde(rename = "type")]
    pub kind: CanvasNodeKind,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub file: Option<String>,
    /// `#Heading` or `#^block-id` inside `file` (JSON Canvas `subpath`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub subpath: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub shape: Option<String>,
    /// Id of the Markdown node a `node_card` is bound to.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub node_ref: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub author: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub votes: Option<u32>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub tags: Vec<String>,
    /// Table cells, row by row (tables).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub cells: Vec<Vec<String>>,
    /// Icon name (icons), e.g. `database`, `user`, `cloud`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
    #[serde(flatten)]
    pub extra: BTreeMap<String, serde_json::Value>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasEdge {
    pub id: String,
    pub from_node: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub from_side: Option<String>,
    pub to_node: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub to_side: Option<String>,
    /// `none` or `arrow` (JSON Canvas). Default: `none` at the start.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub from_end: Option<String>,
    /// `none` or `arrow` (JSON Canvas). Default: `arrow` at the end.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub to_end: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    #[serde(flatten)]
    pub extra: BTreeMap<String, serde_json::Value>,
}

impl CanvasNode {
    fn contains(&self, other: &CanvasNode) -> bool {
        let cx = other.x + other.width / 2.0;
        let cy = other.y + other.height / 2.0;
        cx >= self.x && cx <= self.x + self.width && cy >= self.y && cy <= self.y + self.height
    }

    fn area(&self) -> f64 {
        self.width * self.height
    }

    /// Absolute end points of a line (first and last point).
    pub fn line_ends(&self) -> Option<((f64, f64), (f64, f64))> {
        let pts = self.extra.get("points")?.as_array()?;
        let get = |v: &serde_json::Value| Some((v.get(0)?.as_f64()? + self.x, v.get(1)?.as_f64()? + self.y));
        Some((get(pts.first()?)?, get(pts.last()?)?))
    }

    /// A value of the `style` object (stroke, strokeWidth, dash, fill, ...).
    pub fn style(&self, key: &str) -> Option<&serde_json::Value> {
        self.extra.get("style")?.get(key)
    }
}

pub fn parse_canvas(text: &str) -> CoreResult<Canvas> {
    let canvas: Canvas = serde_json::from_str(text)?;
    let mut ids = HashSet::new();
    for n in &canvas.nodes {
        if !ids.insert(n.id.as_str()) {
            return Err(CoreError::Invalid(format!("duplicate canvas node id `{}`", n.id)));
        }
    }
    for e in &canvas.edges {
        if !ids.contains(e.from_node.as_str()) || !ids.contains(e.to_node.as_str()) {
            return Err(CoreError::Invalid(format!(
                "edge `{}` references a missing node ({} -> {})",
                e.id, e.from_node, e.to_node
            )));
        }
    }
    Ok(canvas)
}

pub fn serialize_canvas(canvas: &Canvas) -> CoreResult<String> {
    Ok(serde_json::to_string_pretty(canvas)? + "\n")
}

// ---------------------------------------------------------------------------
// Semantic topology
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TopologyCluster {
    pub id: String,
    pub label: String,
    /// `frame` for explicit groups, `color` for auto-clusters of loose stickies.
    pub kind: String,
    pub parent: Option<String>,
    pub members: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TopologyNode {
    pub id: String,
    pub label: String,
    pub kind: String,
    pub cluster: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub node_ref: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub file: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub votes: Option<u32>,
    /// Shape drawn (`decision`, `database`, `terminator`, ...).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub shape: Option<String>,
    /// What the element means in a process chart (`decision`, `start/end`,
    /// `process`, `data store`, `input/output`, ...).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub role: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
    /// Table cells (tables), first row is the header.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub table: Option<Vec<Vec<String>>>,
    /// Position and size on the board: x, y, width, height.
    pub bounds: [f64; 4],
    /// Degrees clockwise around the centre (rotated items only).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rotation: Option<f64>,
    /// Group id when grouped without a frame (see `Topology::groups`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub group: Option<String>,
    /// Reaction (`+1`, `check`, `question`, `important`) → count.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub reactions: BTreeMap<String, u32>,
    /// Comments and replies on this item.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub comments: u32,
}

fn is_zero(n: &u32) -> bool {
    *n == 0
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TopologyEdge {
    pub from: String,
    pub to: String,
    pub label: Option<String>,
    pub directed: bool,
    pub bidirectional: bool,
    /// `dashed`, `dotted` or `thick` when drawn that way.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub style: Option<String>,
    /// Drawn as a free line between the two items rather than a connector.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub drawn: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Topology {
    pub canvas_id: Option<String>,
    pub title: Option<String>,
    pub client: Option<String>,
    pub clusters: Vec<TopologyCluster>,
    pub nodes: Vec<TopologyNode>,
    pub edges: Vec<TopologyEdge>,
    pub mermaid: String,
    /// The board described in Markdown for language models: frames, items,
    /// tables, process flows and connections in reading order.
    #[serde(default)]
    pub markdown: String,
    /// Items grouped without a frame.
    #[serde(default)]
    pub groups: Vec<super::canvas_mural::TopologyGroup>,
    /// Comment threads on items, connectors and the board.
    #[serde(default)]
    pub comments: Vec<super::canvas_mural::TopologyComment>,
    // --- C1-facilitation --- presenting order with notes, and voting sessions
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub outline: Vec<super::canvas_facilitation::TopologyOutlineStep>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub voting_sessions: Vec<super::canvas_facilitation::TopologyVotingSession>,
}

/// Human-readable label of a canvas node. `resolve` maps a `node_ref` id to
/// the referenced node's title (live cards).
pub fn node_label(node: &CanvasNode, resolve: &dyn Fn(&str) -> Option<String>) -> String {
    // Private-mode stickies stay hidden from everyone, agents included, until revealed.
    if node.extra.get("hidden").and_then(|v| v.as_bool()) == Some(true) {
        return "Private note".into();
    }
    let raw = match node.kind {
        CanvasNodeKind::Group => node.label.clone(),
        CanvasNodeKind::NodeCard => node
            .node_ref
            .as_deref()
            .and_then(resolve)
            .or_else(|| node.label.clone()),
        CanvasNodeKind::File => node
            .label
            .clone()
            .or_else(|| node.file.as_deref().and_then(resolve))
            .or_else(|| {
                node.file.as_deref().map(|f| {
                    let name = f.rsplit('/').next().unwrap_or(f);
                    name.trim_end_matches(".md").to_string()
                })
            })
            .map(|base| match node.subpath.as_deref().map(|s| s.trim_start_matches('#').trim_start_matches('^')) {
                Some(sub) if !sub.is_empty() && node.label.is_none() => format!("{base} › {sub}"),
                _ => base,
            }),
        CanvasNodeKind::Link => node.label.clone().or_else(|| node.url.clone()),
        CanvasNodeKind::Ink => Some(
            node.label
                .clone()
                .or_else(|| node.extra.get("ocr_text").and_then(|v| v.as_str()).filter(|t| !t.trim().is_empty()).map(|t| format!("Handwriting: {t}")))
                .unwrap_or_else(|| "Ink sketch".into()),
        ),
        CanvasNodeKind::Table => node.label.clone().or_else(|| node.text.clone()).or_else(|| {
            let rows = node.cells.len();
            let cols = node.cells.iter().map(Vec::len).max().unwrap_or(0);
            Some(format!("Table {rows}×{cols}"))
        }),
        CanvasNodeKind::Icon => node.text.clone().or_else(|| node.label.clone()).or_else(|| node.icon.clone().map(|i| format!("{i} icon"))),
        CanvasNodeKind::Line => node.text.clone().or_else(|| node.label.clone()).or_else(|| Some("Arrow".into())),
        _ => node.label.clone().or_else(|| node.text.clone()),
    };
    let raw = raw.unwrap_or_else(|| node.id.clone());
    let first = raw
        .lines()
        .map(|l| l.trim().trim_start_matches('#').trim())
        .find(|l| !l.is_empty())
        .unwrap_or("")
        .to_string();
    if first.is_empty() {
        node.id.clone()
    } else {
        first
    }
}

fn kind_name(kind: &CanvasNodeKind) -> &'static str {
    match kind {
        CanvasNodeKind::Text => "text",
        CanvasNodeKind::File => "file",
        CanvasNodeKind::Link => "link",
        CanvasNodeKind::Group => "group",
        CanvasNodeKind::Sticky => "sticky",
        CanvasNodeKind::Shape => "shape",
        CanvasNodeKind::NodeCard => "node_card",
        CanvasNodeKind::Ink => "ink",
        CanvasNodeKind::Table => "table",
        CanvasNodeKind::Icon => "icon",
        CanvasNodeKind::Line => "line",
    }
}

/// What a shape means in a process chart (flowchart conventions, ISO 5807).
pub fn shape_role(shape: &str) -> Option<&'static str> {
    Some(match shape {
        "rect" | "rounded" => "process",
        "decision" | "diamond" => "decision",
        "terminator" | "pill" => "start/end",
        "parallelogram" => "input/output",
        "database" | "cylinder" => "data store",
        "document" => "document",
        "service" | "predefined" => "predefined process",
        "hexagon" => "preparation",
        "delay" => "delay",
        "handoff" => "handoff",
        "component" => "service",
        "queue" => "queue",
        "trapezoid" => "manual operation",
        "circle" => "connector",
        "actor" => "actor",
        "cloud" => "external system",
        "callout" => "comment",
        "triangle" | "star" | "arrow" => "marker",
        _ => return None,
    })
}

fn edge_style(e: &CanvasEdge) -> Option<String> {
    let style = e.extra.get("style")?;
    if let Some(d) = style.get("dash").and_then(|v| v.as_str()).filter(|d| *d == "dashed" || *d == "dotted") {
        return Some(d.to_string());
    }
    (style.get("width").and_then(|v| v.as_f64()).unwrap_or(1.0) >= 3.0).then(|| "thick".to_string())
}

/// Compute the semantic graph of a board: which items sit in which frame,
/// which loose stickies form color clusters, and the directed edges.
pub fn topology(canvas: &Canvas, resolve: &dyn Fn(&str) -> Option<String>) -> Topology {
    let groups: Vec<&CanvasNode> = canvas.nodes.iter().filter(|n| n.kind == CanvasNodeKind::Group).collect();

    // Innermost containing group for every node (groups included, for nesting).
    let mut parent_of: HashMap<&str, &str> = HashMap::new();
    for node in &canvas.nodes {
        let best = groups
            .iter()
            .filter(|g| g.id != node.id && g.contains(node))
            .filter(|g| node.kind != CanvasNodeKind::Group || g.area() > node.area())
            .min_by(|a, b| a.area().partial_cmp(&b.area()).unwrap_or(std::cmp::Ordering::Equal));
        if let Some(g) = best {
            parent_of.insert(node.id.as_str(), g.id.as_str());
        }
    }

    let mut clusters: Vec<TopologyCluster> = groups
        .iter()
        .map(|g| TopologyCluster {
            id: g.id.clone(),
            label: node_label(g, resolve),
            kind: "frame".into(),
            parent: parent_of.get(g.id.as_str()).map(|s| s.to_string()),
            members: canvas
                .nodes
                .iter()
                .filter(|n| parent_of.get(n.id.as_str()) == Some(&g.id.as_str()))
                .map(|n| n.id.clone())
                .collect(),
        })
        .collect();

    // Auto-cluster loose sticky notes by color.
    let mut by_color: BTreeMap<String, Vec<String>> = BTreeMap::new();
    for n in &canvas.nodes {
        if n.kind == CanvasNodeKind::Sticky && !parent_of.contains_key(n.id.as_str()) {
            let color = n.color.clone().unwrap_or_else(|| "default".into());
            by_color.entry(color).or_default().push(n.id.clone());
        }
    }
    let mut color_cluster_of: HashMap<String, String> = HashMap::new();
    for (color, members) in by_color {
        if members.len() < 2 {
            continue;
        }
        let id = format!("cluster-color-{}", sanitize_id(&color));
        for m in &members {
            color_cluster_of.insert(m.clone(), id.clone());
        }
        clusters.push(TopologyCluster {
            id,
            label: format!("Stickies ({color})"),
            kind: "color".into(),
            parent: None,
            members,
        });
    }

    // Free lines whose two ends touch items are connections; others are arrows on their own.
    let touching = |p: (f64, f64), skip: &str| {
        canvas
            .nodes
            .iter()
            .filter(|n| n.id != skip && !matches!(n.kind, CanvasNodeKind::Group | CanvasNodeKind::Line | CanvasNodeKind::Ink))
            .filter(|n| p.0 >= n.x - 24.0 && p.0 <= n.x + n.width + 24.0 && p.1 >= n.y - 24.0 && p.1 <= n.y + n.height + 24.0)
            .min_by(|a, b| a.area().partial_cmp(&b.area()).unwrap_or(std::cmp::Ordering::Equal))
            .map(|n| n.id.clone())
    };
    let mut drawn_edges: Vec<TopologyEdge> = Vec::new();
    let mut line_as_edge: HashSet<&str> = HashSet::new();
    for l in canvas.nodes.iter().filter(|n| n.kind == CanvasNodeKind::Line) {
        let Some((a, b)) = l.line_ends() else { continue };
        if let (Some(from), Some(to)) = (touching(a, &l.id), touching(b, &l.id)) {
            if from == to {
                continue;
            }
            let end = l.extra.get("toEnd").and_then(|v| v.as_str()).unwrap_or("arrow") == "arrow";
            let start = l.extra.get("fromEnd").and_then(|v| v.as_str()).unwrap_or("none") == "arrow";
            let (from, to) = if start && !end { (to, from) } else { (from, to) };
            drawn_edges.push(TopologyEdge {
                from,
                to,
                label: l.text.clone().filter(|t| !t.trim().is_empty()),
                directed: end || start,
                bidirectional: end && start,
                style: l.style("dash").and_then(|v| v.as_str()).filter(|d| *d != "solid").map(str::to_string),
                drawn: true,
            });
            line_as_edge.insert(l.id.as_str());
        }
    }

    let nodes: Vec<TopologyNode> = canvas
        .nodes
        .iter()
        .filter(|n| n.kind != CanvasNodeKind::Group && !line_as_edge.contains(n.id.as_str()))
        .map(|n| TopologyNode {
            id: n.id.clone(),
            label: node_label(n, resolve),
            kind: kind_name(&n.kind).into(),
            cluster: parent_of
                .get(n.id.as_str())
                .map(|s| s.to_string())
                .or_else(|| color_cluster_of.get(&n.id).cloned()),
            node_ref: n.node_ref.clone(),
            file: n.file.clone(),
            color: n.color.clone(),
            votes: n.votes,
            shape: (n.kind == CanvasNodeKind::Shape).then(|| n.shape.clone().unwrap_or_else(|| "rect".into())),
            role: match n.kind {
                CanvasNodeKind::Shape => shape_role(n.shape.as_deref().unwrap_or("rect")).map(str::to_string),
                _ => None,
            },
            icon: n.icon.clone(),
            table: (n.kind == CanvasNodeKind::Table && !n.cells.is_empty()).then(|| n.cells.clone()),
            bounds: [n.x.round(), n.y.round(), n.width.round(), n.height.round()],
            rotation: super::canvas_mural::rotation(n),
            group: super::canvas_mural::group_of(n),
            reactions: super::canvas_mural::reaction_counts(n),
            comments: 0,
        })
        .collect();

    let mut edges: Vec<TopologyEdge> = canvas
        .edges
        .iter()
        .map(|e| {
            let to_arrow = e.to_end.as_deref().unwrap_or("arrow") == "arrow";
            let from_arrow = e.from_end.as_deref().unwrap_or("none") == "arrow";
            let (from, to) = if from_arrow && !to_arrow {
                (e.to_node.clone(), e.from_node.clone())
            } else {
                (e.from_node.clone(), e.to_node.clone())
            };
            TopologyEdge {
                from,
                to,
                label: e.label.clone().filter(|l| !l.trim().is_empty()),
                directed: to_arrow || from_arrow,
                bidirectional: to_arrow && from_arrow,
                style: edge_style(e),
                drawn: false,
            }
        })
        .collect();
    edges.extend(drawn_edges);

    let mut topo = Topology {
        canvas_id: canvas.id.clone(),
        title: canvas.title.clone(),
        client: canvas.client.clone(),
        clusters,
        nodes,
        edges,
        mermaid: String::new(),
        markdown: String::new(),
        groups: vec![],
        comments: vec![],
        outline: vec![],         // --- C1-facilitation ---
        voting_sessions: vec![], // --- C1-facilitation ---
    };
    super::canvas_mural::enrich(canvas, &mut topo);
    super::canvas_facilitation::enrich(canvas, &mut topo, resolve); // --- C1-facilitation ---
    topo.mermaid = to_mermaid(canvas, &topo);
    topo.markdown = super::canvas_md::to_markdown(canvas, &topo);
    topo
}

/// Mermaid-safe identifier.
pub fn sanitize_id(id: &str) -> String {
    let mut out: String = id
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '_' { c } else { '_' })
        .collect();
    if out.is_empty() || out.chars().next().is_some_and(|c| c.is_ascii_digit()) {
        out.insert(0, 'n');
    }
    // Reserved words in Mermaid flowcharts.
    if matches!(out.as_str(), "end" | "graph" | "subgraph" | "flowchart" | "style" | "class") {
        out.push('_');
    }
    out
}

fn escape_label(label: &str) -> String {
    label
        .replace('"', "#quot;")
        .replace('|', "#124;")
        .replace('[', "#91;")
        .replace(']', "#93;")
        .replace('<', "#lt;")
        .replace('>', "#gt;")
}

fn mermaid_node(id: &str, label: &str, kind: &str, shape: Option<&str>) -> String {
    let id = sanitize_id(id);
    let l = escape_label(label);
    match (kind, shape) {
        (_, Some("database" | "cylinder")) => format!("{id}[(\"{l}\")]"),
        (_, Some("decision" | "diamond")) => format!("{id}{{\"{l}\"}}"),
        (_, Some("circle" | "actor")) => format!("{id}((\"{l}\"))"),
        (_, Some("service" | "predefined")) => format!("{id}[[\"{l}\"]]"),
        (_, Some("terminator" | "pill")) => format!("{id}([\"{l}\"])"),
        (_, Some("rounded")) => format!("{id}(\"{l}\")"),
        (_, Some("parallelogram")) => format!("{id}[/\"{l}\"/]"),
        (_, Some("trapezoid")) => format!("{id}[/\"{l}\"\\]"),
        (_, Some("hexagon")) => format!("{id}{{{{\"{l}\"}}}}"),
        ("sticky", _) => format!("{id}>\"{l}\"]"),
        ("node_card", _) | ("file", _) => format!("{id}([\"{l}\"])"),
        _ => format!("{id}[\"{l}\"]"),
    }
}

/// Render the topology as a valid Mermaid `flowchart`.
pub fn to_mermaid(canvas: &Canvas, topo: &Topology) -> String {
    let mut out = String::from("flowchart LR\n");
    let shape_of: HashMap<&str, Option<&str>> =
        canvas.nodes.iter().map(|n| (n.id.as_str(), n.shape.as_deref())).collect();
    // Frames and auto color-clusters both become subgraphs.
    let frames: Vec<&TopologyCluster> = topo.clusters.iter().collect();
    let frame_ids: HashSet<&str> = frames.iter().map(|c| c.id.as_str()).collect();

    fn emit_frame(
        out: &mut String,
        frame: &TopologyCluster,
        depth: usize,
        frames: &[&TopologyCluster],
        topo: &Topology,
        shape_of: &HashMap<&str, Option<&str>>,
    ) {
        let pad = "    ".repeat(depth);
        out.push_str(&format!("{pad}subgraph {}[\"{}\"]\n", sanitize_id(&frame.id), escape_label(&frame.label)));
        for child in frames.iter().filter(|f| f.parent.as_deref() == Some(frame.id.as_str())) {
            emit_frame(out, child, depth + 1, frames, topo, shape_of);
        }
        for n in topo.nodes.iter().filter(|n| n.cluster.as_deref() == Some(frame.id.as_str())) {
            let shape = shape_of.get(n.id.as_str()).copied().flatten();
            out.push_str(&format!("{pad}    {}\n", mermaid_node(&n.id, &n.label, &n.kind, shape)));
        }
        out.push_str(&format!("{pad}end\n"));
    }

    for frame in frames.iter().filter(|f| f.parent.as_deref().is_none_or(|p| !frame_ids.contains(p))) {
        emit_frame(&mut out, frame, 1, &frames, topo, &shape_of);
    }
    for n in topo
        .nodes
        .iter()
        .filter(|n| n.cluster.as_deref().is_none_or(|c| !frame_ids.contains(c)))
    {
        let shape = shape_of.get(n.id.as_str()).copied().flatten();
        out.push_str(&format!("    {}\n", mermaid_node(&n.id, &n.label, &n.kind, shape)));
    }
    for e in &topo.edges {
        let arrow = match (e.bidirectional, e.directed, e.style.as_deref()) {
            (true, _, _) => "<-->",
            (_, true, Some("dashed" | "dotted")) => "-.->",
            (_, false, Some("dashed" | "dotted")) => "-.-",
            (_, true, Some("thick")) => "==>",
            (_, true, _) => "-->",
            _ => "---",
        };
        match &e.label {
            Some(l) => out.push_str(&format!(
                "    {} {arrow}|\"{}\"| {}\n",
                sanitize_id(&e.from),
                escape_label(l),
                sanitize_id(&e.to)
            )),
            None => out.push_str(&format!("    {} {arrow} {}\n", sanitize_id(&e.from), sanitize_id(&e.to))),
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn n(id: &str, kind: CanvasNodeKind, x: f64, y: f64, w: f64, h: f64, text: &str) -> CanvasNode {
        CanvasNode {
            id: id.into(),
            kind,
            x,
            y,
            width: w,
            height: h,
            text: (!text.is_empty()).then(|| text.into()),
            file: None,
            subpath: None,
            url: None,
            label: None,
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

    fn e(id: &str, from: &str, to: &str, label: Option<&str>) -> CanvasEdge {
        CanvasEdge {
            id: id.into(),
            from_node: from.into(),
            from_side: None,
            to_node: to.into(),
            to_side: None,
            from_end: None,
            to_end: None,
            label: label.map(Into::into),
            color: None,
            extra: BTreeMap::new(),
        }
    }

    #[test]
    fn material_shapes_keep_distinct_topology_roles() {
        for (shape, role) in [("service", "predefined process"), ("component", "service"), ("delay", "delay"), ("handoff", "handoff"), ("queue", "queue")] {
            assert_eq!(shape_role(shape), Some(role));
        }
    }

    fn sample() -> Canvas {
        let mut frame = n("ingest", CanvasNodeKind::Group, 0.0, 0.0, 600.0, 400.0, "");
        frame.label = Some("Ingestion Layer".into());
        let mut inner = n("inner", CanvasNodeKind::Group, 20.0, 20.0, 300.0, 300.0, "");
        inner.label = Some("Queue".into());
        let mut db = n("db", CanvasNodeKind::Shape, 800.0, 100.0, 120.0, 80.0, "Postgres");
        db.shape = Some("database".into());
        let mut card = n("card", CanvasNodeKind::NodeCard, 400.0, 50.0, 150.0, 80.0, "");
        card.node_ref = Some("n-task".into());
        let mut s1 = n("s1", CanvasNodeKind::Sticky, 1000.0, 600.0, 100.0, 100.0, "Idea \"A\"");
        s1.color = Some("4".into());
        let mut s2 = n("s2", CanvasNodeKind::Sticky, 1200.0, 600.0, 100.0, 100.0, "Idea B");
        s2.color = Some("4".into());
        Canvas {
            version: "1.0".into(),
            id: Some("c-1".into()),
            title: Some("System Architecture".into()),
            nodes: vec![
                frame,
                inner,
                n("hook", CanvasNodeKind::Text, 40.0, 40.0, 120.0, 60.0, "# n8n Webhook\nreceives events"),
                card,
                db,
                s1,
                s2,
            ],
            edges: vec![e("e1", "hook", "card", Some("Webhook JSON")), e("e2", "card", "db", None)],
            ..Default::default()
        }
    }

    #[test]
    fn json_canvas_round_trip() {
        let canvas = sample();
        let text = serialize_canvas(&canvas).unwrap();
        assert!(text.contains("\"fromNode\""), "JSON Canvas field names");
        assert_eq!(parse_canvas(&text).unwrap(), canvas);
    }

    #[test]
    fn obsidian_canvas_is_accepted() {
        let obsidian = r##"{"nodes":[{"id":"a","type":"text","text":"Hi","x":0,"y":0,"width":10,"height":10,"color":"#ff0000"},{"id":"g","type":"group","label":"G","x":-5,"y":-5,"width":100,"height":100}],"edges":[]}"##;
        let canvas = parse_canvas(obsidian).unwrap();
        assert_eq!(canvas.nodes.len(), 2);
        assert_eq!(canvas.version, "1.0");
    }

    #[test]
    fn broken_edges_are_rejected() {
        let mut canvas = sample();
        canvas.edges.push(e("bad", "hook", "ghost", None));
        assert!(parse_canvas(&serialize_canvas(&canvas).unwrap()).is_err());
    }

    #[test]
    fn topology_resolves_nesting_clusters_and_edges() {
        let resolve = |id: &str| (id == "n-task").then(|| "Build webhook pipeline".to_string());
        let topo = topology(&sample(), &resolve);
        let inner = topo.clusters.iter().find(|c| c.id == "inner").unwrap();
        assert_eq!(inner.parent.as_deref(), Some("ingest"));
        assert_eq!(inner.members, vec!["hook"]);
        let hook = topo.nodes.iter().find(|n| n.id == "hook").unwrap();
        assert_eq!(hook.label, "n8n Webhook");
        assert_eq!(hook.cluster.as_deref(), Some("inner"));
        let card = topo.nodes.iter().find(|n| n.id == "card").unwrap();
        assert_eq!(card.label, "Build webhook pipeline");
        assert_eq!(card.cluster.as_deref(), Some("ingest"));
        let color = topo.clusters.iter().find(|c| c.kind == "color").unwrap();
        assert_eq!(color.members, vec!["s1", "s2"]);
        assert_eq!(topo.edges[0].label.as_deref(), Some("Webhook JSON"));
        assert!(topo.edges[0].directed);
    }

    #[test]
    fn mermaid_output_is_well_formed() {
        let resolve = |_: &str| None;
        let topo = topology(&sample(), &resolve);
        let m = &topo.mermaid;
        assert!(m.starts_with("flowchart LR\n"));
        assert!(m.contains("subgraph ingest[\"Ingestion Layer\"]"));
        assert!(m.contains("        subgraph inner[\"Queue\"]"), "nested subgraph is indented:\n{m}");
        assert!(m.contains("db[(\"Postgres\")]"));
        assert!(m.contains("hook -->|\"Webhook JSON\"| card"));
        assert!(m.contains("card --> db"));
        assert!(m.contains("#quot;A#quot;"), "quotes are escaped");
        assert_eq!(m.matches("subgraph").count(), m.matches("\n    end\n").count() + m.matches("\n        end\n").count());
    }

    #[test]
    fn ids_are_sanitized() {
        assert_eq!(sanitize_id("my node-1"), "my_node_1");
        assert_eq!(sanitize_id("1abc"), "n1abc");
        assert_eq!(sanitize_id("end"), "end_");
    }
}
