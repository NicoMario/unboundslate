//! A whiteboard described in Markdown for language models.
//!
//! Exports of other whiteboard tools are pictures (PDF, PNG) or HTML in which
//! the relations are lost. This text keeps them: which frame an item sits in
//! and where on the board, tables as Markdown tables, process charts as
//! numbered flows with their branches, every connection with its label, and
//! the votes. Agents read it through `get_canvas_topology` (`markdown`).

use std::collections::{HashMap, HashSet};

use super::canvas::{Canvas, CanvasNode, CanvasNodeKind, Topology, TopologyCluster, TopologyNode};

fn color_name(c: &str) -> String {
    match c {
        "1" => "red".into(),
        "2" => "orange".into(),
        "3" => "amber".into(),
        "4" => "green".into(),
        "5" => "blue".into(),
        "6" => "purple".into(),
        other => other.to_string(),
    }
}

fn md_cell(s: &str) -> String {
    s.replace('|', "\\|").replace('\n', " ").trim().to_string()
}

/// A Markdown table; the first row is the header.
pub fn table_md(cells: &[Vec<String>], indent: &str) -> String {
    let cols = cells.iter().map(Vec::len).max().unwrap_or(0);
    if cols == 0 {
        return String::new();
    }
    let row = |r: &Vec<String>| {
        let mut parts: Vec<String> = r.iter().map(|c| md_cell(c)).collect();
        parts.resize(cols, String::new());
        format!("{indent}| {} |", parts.join(" | "))
    };
    let mut out = vec![row(&cells[0]), format!("{indent}|{}", " --- |".repeat(cols))];
    out.extend(cells[1..].iter().map(row));
    out.join("\n")
}

fn describe(n: &TopologyNode, node: Option<&CanvasNode>) -> String {
    let color = n.color.as_deref().map(color_name);
    let what = match n.kind.as_str() {
        "sticky" => format!("Sticky note{}", color.map(|c| format!(" ({c})")).unwrap_or_default()),
        "text" => "Text".into(),
        "shape" => {
            let shape = n.shape.as_deref().unwrap_or("rect");
            match n.role.as_deref() {
                Some(role) if role != shape => format!("{} ({shape})", capitalize(role)),
                _ => capitalize(shape),
            }
        }
        "node_card" => "Live card".into(),
        "file" => {
            let f = n.file.as_deref().unwrap_or("");
            if is_image(f) {
                format!("Image `{f}`")
            } else {
                format!("Document `{f}`")
            }
        }
        "link" => "Link".into(),
        "icon" => format!("Icon “{}”", n.icon.as_deref().unwrap_or("?")),
        "table" => "Table".into(),
        "ink" => "Drawing".into(),
        "line" if n.label == "Arrow" => return "Free arrow (not connected)".into(),
        "line" => "Arrow".into(),
        other => capitalize(other),
    };
    let mut s = format!("{what}: {}", n.label);
    if n.kind == "link" {
        if let Some(url) = node.and_then(|x| x.url.as_deref()) {
            s.push_str(&format!(" <{url}>"));
        }
    }
    if let Some(v) = n.votes.filter(|v| *v > 0) {
        s.push_str(&format!(" ({v} vote{})", if v == 1 { "" } else { "s" }));
    }
    if let Some(node) = node {
        let tags: Vec<&str> = node.tags.iter().map(String::as_str).collect();
        if !tags.is_empty() {
            s.push_str(&format!(" #{}", tags.join(" #")));
        }
        if let Some(a) = node.author.as_deref() {
            s.push_str(&format!(" — by {a}"));
        }
        // Multi-line text keeps its other lines.
        if matches!(node.kind, CanvasNodeKind::Sticky | CanvasNodeKind::Text | CanvasNodeKind::Shape) {
            let rest: Vec<&str> = node.text.as_deref().unwrap_or("").lines().skip(1).map(str::trim).filter(|l| !l.is_empty()).collect();
            if !rest.is_empty() && n.label != "Private note" {
                s.push_str(&format!(" — {}", rest.join(" / ")));
            }
        }
        s.push_str(&super::canvas_mural::item_suffix(node, n.comments));
    }
    s
}

fn is_image(f: &str) -> bool {
    let f = f.to_ascii_lowercase();
    [".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".heic"].iter().any(|e| f.ends_with(e))
}

fn capitalize(s: &str) -> String {
    let mut c = s.chars();
    c.next().map(|f| f.to_uppercase().collect::<String>() + c.as_str()).unwrap_or_default()
}

/// Rows top to bottom, then left to right.
fn reading_order(items: &mut [&TopologyNode]) {
    items.sort_by(|a, b| {
        let (ay, by) = (a.bounds[1] + a.bounds[3] / 2.0, b.bounds[1] + b.bounds[3] / 2.0);
        if (ay - by).abs() < 60.0 {
            a.bounds[0].partial_cmp(&b.bounds[0]).unwrap_or(std::cmp::Ordering::Equal)
        } else {
            ay.partial_cmp(&by).unwrap_or(std::cmp::Ordering::Equal)
        }
    });
}

struct Area {
    x0: f64,
    y0: f64,
    w: f64,
    h: f64,
}

impl Area {
    fn place(&self, x: f64, y: f64, w: f64, h: f64) -> String {
        if self.w <= 0.0 || self.h <= 0.0 {
            return String::new();
        }
        let fx = ((x + w / 2.0) - self.x0) / self.w;
        let fy = ((y + h / 2.0) - self.y0) / self.h;
        let col = if fx < 0.34 { "left" } else if fx > 0.66 { "right" } else { "centre" };
        let row = if fy < 0.34 { "top" } else if fy > 0.66 { "bottom" } else { "middle" };
        match (row, col) {
            ("middle", "centre") => "centre".into(),
            ("middle", c) => c.into(),
            (r, "centre") => r.into(),
            (r, c) => format!("{r} {c}"),
        }
    }
}

pub fn to_markdown(canvas: &Canvas, topo: &Topology) -> String {
    let by_id: HashMap<&str, &CanvasNode> = canvas.nodes.iter().map(|n| (n.id.as_str(), n)).collect();
    let label_of: HashMap<&str, &str> = topo
        .nodes
        .iter()
        .map(|n| (n.id.as_str(), n.label.as_str()))
        .chain(topo.clusters.iter().map(|c| (c.id.as_str(), c.label.as_str())))
        .collect();
    let frames: Vec<&TopologyCluster> = topo.clusters.iter().filter(|c| c.kind == "frame").collect();
    let frame_ids: HashSet<&str> = frames.iter().map(|c| c.id.as_str()).collect();
    let (x0, y0, x1, y1) = canvas.nodes.iter().fold((f64::MAX, f64::MAX, f64::MIN, f64::MIN), |(a, b, c, d), n| {
        (a.min(n.x), b.min(n.y), c.max(n.x + n.width), d.max(n.y + n.height))
    });
    let area = Area { x0, y0, w: x1 - x0, h: y1 - y0 };

    let mut out = format!("# Board “{}”\n\n", topo.title.as_deref().unwrap_or("Untitled"));
    let mut meta = vec![];
    if let Some(c) = &topo.client {
        meta.push(format!("Client: {c}"));
    }
    meta.push(format!("{} frames", frames.len()));
    meta.push(format!("{} items", topo.nodes.len()));
    meta.push(format!("{} connections", topo.edges.len()));
    out.push_str(&meta.join(" · "));
    out.push_str("\n\nItems are listed in reading order (top to bottom, left to right); positions refer to the whole board.\n");

    fn frame_section(
        out: &mut String,
        f: &TopologyCluster,
        depth: usize,
        frames: &[&TopologyCluster],
        topo: &Topology,
        by_id: &HashMap<&str, &CanvasNode>,
        area: &Area,
    ) {
        let hashes = "#".repeat((depth + 2).min(6));
        let place = by_id.get(f.id.as_str()).map(|g| area.place(g.x, g.y, g.width, g.height)).unwrap_or_default();
        let template = by_id
            .get(f.id.as_str())
            .and_then(|g| g.extra.get("template"))
            .and_then(|v| v.as_str())
            .map(|t| format!(", part of the “{t}” template"))
            .unwrap_or_default();
        let mut items: Vec<&TopologyNode> = topo.nodes.iter().filter(|n| n.cluster.as_deref() == Some(f.id.as_str())).collect();
        reading_order(&mut items);
        out.push_str(&format!(
            "\n{hashes} Frame “{}”{}{template}\n\n",
            f.label,
            if place.is_empty() { String::new() } else { format!(" ({place})") }
        ));
        if items.is_empty() && !frames.iter().any(|c| c.parent.as_deref() == Some(f.id.as_str())) {
            out.push_str("(empty)\n");
        }
        for n in items {
            item_line(out, n, by_id, "");
        }
        for child in frames.iter().filter(|c| c.parent.as_deref() == Some(f.id.as_str())) {
            frame_section(out, child, depth + 1, frames, topo, by_id, area);
        }
    }

    fn item_line(out: &mut String, n: &TopologyNode, by_id: &HashMap<&str, &CanvasNode>, indent: &str) {
        out.push_str(&format!("{indent}- {}\n", describe(n, by_id.get(n.id.as_str()).copied())));
        if let Some(t) = &n.table {
            out.push('\n');
            out.push_str(&table_md(t, &format!("{indent}  ")));
            out.push_str("\n\n");
        }
    }

    let mut top: Vec<&&TopologyCluster> = frames.iter().filter(|f| f.parent.as_deref().is_none_or(|p| !frame_ids.contains(p))).collect();
    top.sort_by(|a, b| {
        let (ga, gb) = (by_id.get(a.id.as_str()), by_id.get(b.id.as_str()));
        match (ga, gb) {
            (Some(a), Some(b)) if (a.y - b.y).abs() < 120.0 => a.x.partial_cmp(&b.x).unwrap_or(std::cmp::Ordering::Equal),
            (Some(a), Some(b)) => a.y.partial_cmp(&b.y).unwrap_or(std::cmp::Ordering::Equal),
            _ => std::cmp::Ordering::Equal,
        }
    });
    for f in top {
        frame_section(&mut out, f, 0, &frames, topo, &by_id, &area);
    }

    let mut loose: Vec<&TopologyNode> = topo.nodes.iter().filter(|n| n.cluster.as_deref().is_none_or(|c| !frame_ids.contains(c))).collect();
    if !loose.is_empty() {
        reading_order(&mut loose);
        out.push_str(if frames.is_empty() { "\n## Items\n\n" } else { "\n## Outside frames\n\n" });
        // Loose stickies of one colour form a group.
        let mut done: HashSet<&str> = HashSet::new();
        for c in topo.clusters.iter().filter(|c| c.kind == "color") {
            out.push_str(&format!("- Group of {} {} sticky notes:\n", c.members.len(), color_name(c.label.trim_start_matches("Stickies (").trim_end_matches(')'))));
            for m in &c.members {
                if let Some(n) = loose.iter().find(|n| &n.id == m) {
                    item_line(&mut out, n, &by_id, "  ");
                    done.insert(n.id.as_str());
                }
            }
        }
        for n in loose.into_iter().filter(|n| !done.contains(n.id.as_str())) {
            let place = area.place(n.bounds[0], n.bounds[1], n.bounds[2], n.bounds[3]);
            let mut line = describe(n, by_id.get(n.id.as_str()).copied());
            if !place.is_empty() {
                line.push_str(&format!(" [{place}]"));
            }
            out.push_str(&format!("- {line}\n"));
            if let Some(t) = &n.table {
                out.push('\n');
                out.push_str(&table_md(t, "  "));
                out.push_str("\n\n");
            }
        }
    }

    let flows = process_flows(topo, &label_of);
    if !flows.is_empty() {
        out.push_str("\n## Process flows\n\nFollowing the arrows from each starting point:\n\n");
        out.push_str(&flows);
    }

    if !topo.edges.is_empty() {
        out.push_str("\n## Connections\n\n");
        for e in &topo.edges {
            let a = label_of.get(e.from.as_str()).copied().unwrap_or(&e.from);
            let b = label_of.get(e.to.as_str()).copied().unwrap_or(&e.to);
            let arrow = if e.bidirectional {
                "↔"
            } else if e.directed {
                "→"
            } else {
                "—"
            };
            let mut line = format!("- {a} {arrow} {b}");
            if let Some(l) = &e.label {
                line.push_str(&format!(": “{l}”"));
            }
            let mut notes = vec![];
            if let Some(s) = &e.style {
                notes.push(s.clone());
            }
            if e.drawn {
                notes.push("drawn arrow".into());
            }
            if !notes.is_empty() {
                line.push_str(&format!(" ({})", notes.join(", ")));
            }
            out.push_str(&line);
            out.push('\n');
        }
    }

    out.push_str(&super::canvas_mural::markdown_sections(topo));
    out.push_str(&super::canvas_facilitation::markdown_sections(topo)); // --- C1-facilitation ---

    let mut voted: Vec<&TopologyNode> = topo.nodes.iter().filter(|n| n.votes.unwrap_or(0) > 0).collect();
    if !voted.is_empty() {
        voted.sort_by_key(|n| std::cmp::Reverse(n.votes));
        out.push_str("\n## Votes\n\n");
        for (i, n) in voted.iter().enumerate() {
            out.push_str(&format!("{}. {} — {} vote{}\n", i + 1, n.label, n.votes.unwrap_or(0), if n.votes == Some(1) { "" } else { "s" }));
        }
    }
    out.trim_end().to_string() + "\n"
}

/// Process charts as numbered flows. A flow starts at an item with outgoing
/// but no incoming arrows (start/end shapes first) and follows the arrows;
/// branches (decisions, forks) are listed with their labels.
fn process_flows(topo: &Topology, label_of: &HashMap<&str, &str>) -> String {
    let role: HashMap<&str, &str> = topo.nodes.iter().filter_map(|n| n.role.as_deref().map(|r| (n.id.as_str(), r))).collect();
    // Dashed links and arrows into data stores or documents are data access,
    // not steps; they stay under Connections.
    let directed: Vec<_> = topo
        .edges
        .iter()
        .filter(|e| e.directed && !e.bidirectional)
        .filter(|e| e.style.as_deref().is_none_or(|s| s == "thick"))
        .filter(|e| !matches!(role.get(e.to.as_str()), Some(&"data store") | Some(&"document")))
        .collect();
    if directed.len() < 2 {
        return String::new();
    }
    let mut out_edges: HashMap<&str, Vec<(&str, Option<&str>)>> = HashMap::new();
    let mut has_in: HashSet<&str> = HashSet::new();
    for e in &directed {
        out_edges.entry(e.from.as_str()).or_default().push((e.to.as_str(), e.label.as_deref()));
        has_in.insert(e.to.as_str());
    }
    let mut starts: Vec<&str> = out_edges.keys().copied().filter(|n| !has_in.contains(n)).collect();
    starts.sort_by_key(|s| (role.get(s) != Some(&"start/end"), label_of.get(s).copied().unwrap_or(s)));
    if starts.is_empty() {
        // A cycle only: start anywhere.
        if let Some(first) = directed.first() {
            starts.push(first.from.as_str());
        }
    }
    let name = |id: &str| -> String {
        let l = label_of.get(id).copied().unwrap_or(id);
        match role.get(id) {
            Some(r) if *r != "process" => format!("{l} ({r})"),
            _ => l.to_string(),
        }
    };
    let mut seen: HashSet<&str> = HashSet::new();
    let mut out = String::new();
    #[allow(clippy::too_many_arguments)]
    fn walk<'a>(
        id: &'a str,
        depth: usize,
        out_edges: &HashMap<&'a str, Vec<(&'a str, Option<&'a str>)>>,
        seen: &mut HashSet<&'a str>,
        name: &dyn Fn(&str) -> String,
        out: &mut String,
        step: &mut usize,
        indent: &str,
    ) {
        if depth > 40 {
            return;
        }
        if !seen.insert(id) {
            out.push_str(&format!("{indent}   → continues at {} (above)\n", name(id)));
            return;
        }
        *step += 1;
        out.push_str(&format!("{indent}{}. {}\n", step, name(id)));
        let next = out_edges.get(id).cloned().unwrap_or_default();
        match next.as_slice() {
            [] => {}
            [(to, label)] => {
                if let Some(l) = label {
                    out.push_str(&format!("{indent}   → “{l}”\n"));
                }
                walk(to, depth + 1, out_edges, seen, name, out, step, indent);
            }
            many => {
                for (to, label) in many {
                    match label {
                        Some(l) => out.push_str(&format!("{indent}   - “{l}” → {}\n", name(to))),
                        None => out.push_str(&format!("{indent}   - → {}\n", name(to))),
                    }
                }
                for (to, _) in many {
                    let mut sub = 0;
                    if !seen.contains(to) {
                        out.push_str(&format!("{indent}   Branch to {}:\n", name(to)));
                        walk(to, depth + 1, out_edges, seen, name, out, &mut sub, &format!("{indent}   "));
                    }
                }
            }
        }
    }
    for (i, s) in starts.iter().enumerate() {
        if seen.contains(s) {
            continue;
        }
        out.push_str(&format!("**Flow {}** from {}:\n\n", i + 1, name(s)));
        let mut step = 0;
        walk(s, 0, &out_edges, &mut seen, &name, &mut out, &mut step, "");
        out.push('\n');
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::canvas::{parse_canvas, topology};

    const BOARD: &str = r##"{
      "title": "Order handling",
      "client": "Acme Corp",
      "nodes": [
        {"id":"f1","type":"group","label":"Retro: Went well","x":0,"y":0,"width":400,"height":300,"template":"Retrospective"},
        {"id":"s1","type":"sticky","text":"Fast deploys\nthanks to CI","x":20,"y":40,"width":160,"height":100,"color":"4","votes":3,"tags":["devops"]},
        {"id":"t1","type":"table","label":"Owners","cells":[["Area","Owner"],["Billing","Ana"],["Shipping","Ben | Co"]],"x":1000,"y":0,"width":300,"height":120},
        {"id":"a","type":"shape","shape":"terminator","text":"Order received","x":0,"y":500,"width":160,"height":60},
        {"id":"b","type":"shape","shape":"rect","text":"Check stock","x":250,"y":500,"width":160,"height":60},
        {"id":"c","type":"shape","shape":"decision","text":"In stock?","x":500,"y":500,"width":160,"height":80},
        {"id":"d","type":"shape","shape":"rect","text":"Ship","x":750,"y":450,"width":160,"height":60},
        {"id":"e","type":"shape","shape":"rect","text":"Back-order","x":750,"y":600,"width":160,"height":60},
        {"id":"db","type":"shape","shape":"database","text":"ERP","x":250,"y":700,"width":120,"height":80},
        {"id":"i1","type":"icon","icon":"truck","text":"Carrier","x":1000,"y":450,"width":64,"height":80},
        {"id":"l1","type":"line","text":"pickup","points":[[0,0],[70,0]],"x":915,"y":480,"width":70,"height":4},
        {"id":"l2","type":"line","points":[[0,0],[100,40]],"x":1400,"y":900,"width":100,"height":40}
      ],
      "edges": [
        {"id":"e1","fromNode":"a","toNode":"b"},
        {"id":"e2","fromNode":"b","toNode":"c"},
        {"id":"e3","fromNode":"c","toNode":"d","label":"yes"},
        {"id":"e4","fromNode":"c","toNode":"e","label":"no"},
        {"id":"e5","fromNode":"b","toNode":"db","label":"reads","style":{"dash":"dashed"}}
      ]
    }"##;

    fn md() -> (Topology, String) {
        let c = parse_canvas(BOARD).unwrap();
        let t = topology(&c, &|_| None);
        let m = t.markdown.clone();
        (t, m)
    }

    #[test]
    fn frames_items_tables_and_positions() {
        let (_, m) = md();
        assert!(m.starts_with("# Board “Order handling”\n\nClient: Acme Corp · 1 frames"), "{m}");
        assert!(m.contains("## Frame “Retro: Went well” (top left), part of the “Retrospective” template"), "{m}");
        assert!(m.contains("- Sticky note (green): Fast deploys (3 votes) #devops — thanks to CI"), "{m}");
        assert!(m.contains("| Area | Owner |\n  | --- | --- |\n  | Billing | Ana |\n  | Shipping | Ben \\| Co |"), "{m}");
        assert!(m.contains("- Icon “truck”: Carrier"), "{m}");
        assert!(m.contains("- Data store (database): ERP"), "{m}");
    }

    #[test]
    fn process_flow_follows_arrows_and_branches() {
        let (_, m) = md();
        assert!(m.contains("**Flow 1** from Order received (start/end):"), "{m}");
        assert!(m.contains("1. Order received (start/end)\n2. Check stock\n"), "{m}");
        assert!(m.contains("1. Order received (start/end)\n2. Check stock\n3. In stock? (decision)\n   - “yes” → Ship\n   - “no” → Back-order\n"), "{m}");
        assert!(!m.contains("→ ERP (data store)\n   Branch"), "data access is not a step:\n{m}");
    }

    #[test]
    fn connections_keep_labels_styles_and_drawn_arrows() {
        let (t, m) = md();
        assert!(m.contains("- Check stock → ERP: “reads” (dashed)"), "{m}");
        assert!(m.contains("- Ship → Carrier: “pickup” (drawn arrow)"), "a line between two items is a connection:\n{m}");
        assert!(m.contains("- Free arrow (not connected)"), "a free line stays an item:\n{m}");
        assert!(t.mermaid.contains("b -.->|\"reads\"| db"), "{}", t.mermaid);
        assert!(t.mermaid.contains("a([\"Order received\"])"), "{}", t.mermaid);
        assert!(m.contains("## Votes\n\n1. Fast deploys — 3 votes"), "{m}");
    }
}
