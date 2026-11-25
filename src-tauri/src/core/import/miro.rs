//! Miro importer: board items and connectors as returned by the Miro REST
//! API v2 (`GET /v2/boards/{id}/items` and `/connectors`), saved as one JSON
//! file (`{"board": …, "items": […], "connectors": […]}`, or the raw
//! `{"data": […]}` page with a `connectors.json` beside it).
//!
//! Result: one `.canvas.json` board. Frames → frames, sticky notes →
//! stickies (Miro colours → the six presets), shapes → our shape kinds,
//! text → text, cards → task notes shown as live cards, images and embeds →
//! link cards, connectors → edges with captions, route, dash, width and
//! arrowheads. Positions are converted from Miro's centre origin (relative
//! to the canvas or the parent frame) to top-left coordinates.

use std::collections::HashMap;
use std::path::Path;

use serde_json::{json, Value};

use super::plan::ImportPlan;
use super::util::{self, frontmatter, set, str_of};
use super::ImportOptions;
use crate::core::canvas::{Canvas, CanvasEdge, CanvasNode};
use crate::core::error::{CoreError, CoreResult};
use crate::core::node::{DueDate, Node, NodeType};
use crate::core::vault::slugify;

/// Build a canvas node from JSON (all optional fields by name).
pub(super) fn canvas_node(v: Value) -> CoreResult<CanvasNode> {
    serde_json::from_value(v).map_err(|e| CoreError::Invalid(format!("canvas node: {e}")))
}

pub(super) fn canvas_edge(v: Value) -> CoreResult<CanvasEdge> {
    serde_json::from_value(v).map_err(|e| CoreError::Invalid(format!("canvas edge: {e}")))
}

/// Round to the 8 px grid the board snaps to (keeps imported boards tidy).
pub(super) fn grid(v: f64) -> f64 {
    (v / 8.0).round() * 8.0
}

/// A canvas with frames first (drawn behind), dangling edges dropped.
pub(super) fn finish_canvas(plan: &mut ImportPlan, title: &str, seed: &str, source: &str, mut nodes: Vec<CanvasNode>, edges: Vec<CanvasEdge>) -> Canvas {
    nodes.sort_by_key(|n| n.kind != crate::core::canvas::CanvasNodeKind::Group);
    let ids: std::collections::HashSet<&str> = nodes.iter().map(|n| n.id.as_str()).collect();
    let before = edges.len();
    let edges: Vec<CanvasEdge> = edges.into_iter().filter(|e| ids.contains(e.from_node.as_str()) && ids.contains(e.to_node.as_str()) && e.from_node != e.to_node).collect();
    if edges.len() < before {
        plan.warn(format!("{} connectors were dropped because an end is an item that was not imported", before - edges.len()));
    }
    let mut extra = std::collections::BTreeMap::new();
    extra.insert("imported_from".to_string(), Value::from(source));
    Canvas {
        version: "1.0".into(),
        id: Some(crate::core::markdown::derive_id(seed)),
        title: Some(util::clean_title(title)),
        nodes,
        edges,
        extra,
        ..Default::default()
    }
}

/// Miro sticky colour names → JSON Canvas presets.
fn sticky_color(c: &str) -> Option<&'static str> {
    Some(match c {
        "light_yellow" | "yellow" => "3",
        "orange" => "2",
        "red" | "light_pink" | "pink" => "1",
        "light_green" | "green" | "dark_green" => "4",
        "cyan" | "light_blue" | "blue" | "dark_blue" => "5",
        "violet" => "6",
        c if c.starts_with('#') => return util::hex_to_preset(c),
        _ => return None,
    })
}

/// Miro shape names → our shape kinds (src/board/shapes.ts).
pub(super) fn shape_kind(s: &str) -> Option<&'static str> {
    Some(match s.to_ascii_lowercase().replace([' ', '-'], "_").as_str() {
        "rectangle" | "square" | "flow_chart_process" => "rect",
        "round_rectangle" | "rounded_rectangle" | "flow_chart_alternate_process" => "rounded",
        "circle" | "ellipse" | "oval" | "flow_chart_connector" => "circle",
        "triangle" => "triangle",
        "star" => "star",
        "right_arrow" | "left_arrow" | "left_right_arrow" | "arrow" => "arrow",
        "wedge_round_rectangle_callout" | "callout" | "speech_bubble" => "callout",
        "flow_chart_terminator" | "pill" | "terminator" => "terminator",
        "rhombus" | "diamond" | "flow_chart_decision" => "decision",
        "parallelogram" | "flow_chart_input_output" | "flow_chart_data" => "parallelogram",
        "flow_chart_document" | "flow_chart_multidocuments" | "document" => "document",
        "flow_chart_predefined_process" | "subprocess" => "service",
        "hexagon" | "flow_chart_preparation" | "octagon" | "pentagon" => "hexagon",
        "trapezoid" | "flow_chart_manual_operation" | "flow_chart_manual_input" => "trapezoid",
        "can" | "flow_chart_magnetic_disk" | "cylinder" | "flow_chart_online_storage" | "database" => "database",
        "cloud" => "cloud",
        "actor" | "person" | "user" => "actor",
        _ => return None,
    })
}

fn caps(cap: &str) -> &'static str {
    if cap.is_empty() || cap == "none" {
        "none"
    } else {
        "arrow"
    }
}

pub fn plan(source: &Path, dest: &str, opts: &ImportOptions) -> CoreResult<ImportPlan> {
    let raw: Value = serde_json::from_str(&std::fs::read_to_string(source)?).map_err(|e| CoreError::Invalid(format!("not JSON: {e}")))?;
    let items: Vec<Value> = raw.get("items").or_else(|| raw.get("data")).and_then(Value::as_array).cloned().or_else(|| raw.as_array().cloned()).ok_or_else(|| CoreError::Invalid("not a Miro export: `items` or `data` is missing".into()))?;
    let mut connectors: Vec<Value> = raw.get("connectors").and_then(|c| c.as_array().cloned().or_else(|| c.get("data").and_then(Value::as_array).cloned())).unwrap_or_default();
    if connectors.is_empty() {
        if let Some(side) = source.parent().map(|p| p.join("connectors.json")).filter(|p| p.is_file()) {
            let v: Value = serde_json::from_str(&std::fs::read_to_string(side)?)?;
            connectors = v.get("data").and_then(Value::as_array).cloned().or_else(|| v.as_array().cloned()).unwrap_or_default();
        }
    }
    // Items with type "connector" may also sit in the items list.
    connectors.extend(items.iter().filter(|i| str_of(i, "type") == "connector").cloned());
    let scale = opts.scale.unwrap_or(1.0).clamp(0.05, 20.0);
    let board = raw.get("board").cloned().unwrap_or(Value::Null);
    let stem = source.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_else(|| "Miro board".into());
    let title = [str_of(&board, "name"), str_of(&raw, "name")].into_iter().find(|s| !s.is_empty()).map(str::to_string).unwrap_or(stem);
    let board_id = [str_of(&board, "id"), str_of(&raw, "id")].into_iter().find(|s| !s.is_empty()).unwrap_or(&title).to_string();
    let mut plan = ImportPlan::default();

    // Absolute top-left of every item (frames first, children relative to them).
    let by_id: HashMap<&str, &Value> = items.iter().map(|i| (str_of(i, "id"), i)).collect();
    fn size(i: &Value) -> (f64, f64) {
        let w = util::num_of(&i["geometry"], "width").unwrap_or(200.0);
        let h = util::num_of(&i["geometry"], "height").unwrap_or(match str_of(i, "type") {
            "text" => 60.0,
            _ => w,
        });
        (w, h)
    }
    fn top_left(i: &Value, by_id: &HashMap<&str, &Value>, depth: usize) -> (f64, f64) {
        let (w, h) = size(i);
        let p = &i["position"];
        let (mut x, mut y) = (util::num_of(p, "x").unwrap_or(0.0), util::num_of(p, "y").unwrap_or(0.0));
        if str_of(p, "origin") != "top_left" {
            x -= w / 2.0;
            y -= h / 2.0;
        }
        let parent = i.pointer("/parent/id").and_then(Value::as_str).and_then(|id| by_id.get(id));
        if let (Some(parent), true) = (parent, depth < 8 && str_of(p, "relativeTo") == "parent_top_left") {
            let (px, py) = top_left(parent, by_id, depth + 1);
            x += px;
            y += py;
        }
        (x, y)
    }

    let mut nodes = Vec::new();
    let mut skipped: HashMap<String, usize> = HashMap::new();
    let cards_folder = format!("{dest}/{}", slugify(&title));
    for item in &items {
        let kind = str_of(item, "type");
        if kind == "connector" {
            continue;
        }
        let id = format!("miro-{}", str_of(item, "id"));
        let (x, y) = top_left(item, &by_id, 0);
        let (w, h) = size(item);
        let base = json!({ "id": id, "x": grid(x * scale), "y": grid(y * scale), "width": grid((w * scale).max(16.0)), "height": grid((h * scale).max(16.0)) });
        let data = &item["data"];
        let style = &item["style"];
        let content = util::html_to_text(str_of(data, "content"));
        let mut v = base.clone();
        let o = v.as_object_mut().expect("object");
        match kind {
            "frame" => {
                o.insert("type".into(), "group".into());
                o.insert("label".into(), util::clean_title(if str_of(data, "title").is_empty() { "Frame" } else { str_of(data, "title") }).into());
                if let Some(c) = util::hex_to_preset(str_of(style, "fillColor")) {
                    o.insert("color".into(), c.into());
                }
            }
            "sticky_note" => {
                o.insert("type".into(), "sticky".into());
                o.insert("text".into(), content.into());
                let c = str_of(style, "fillColor");
                match sticky_color(c) {
                    Some(p) => {
                        o.insert("color".into(), p.into());
                    }
                    None if !c.is_empty() => {
                        o.insert("source_color".into(), c.into());
                    }
                    None => {}
                }
                if let Some(tags) = item.get("tagIds").and_then(Value::as_array).filter(|t| !t.is_empty()) {
                    plan.warn(format!("Sticky tags are ids in the items API ({} found); they are not imported", tags.len()));
                }
            }
            "shape" => {
                let s = str_of(data, "shape");
                let mapped = shape_kind(s);
                if mapped.is_none() {
                    plan.warn(format!("Miro shape `{s}` has no equivalent; drawn as a box"));
                }
                o.insert("type".into(), "shape".into());
                o.insert("shape".into(), mapped.unwrap_or("rect").into());
                o.insert("text".into(), content.into());
                let mut st = serde_json::Map::new();
                if let Some(fill) = util::hex6(str_of(style, "fillColor")).filter(|f| f != "#FFFFFF") {
                    st.insert("fill".into(), "tint".into());
                    if let Some(p) = util::hex_to_preset(&fill) {
                        o.insert("color".into(), p.into());
                    } else {
                        st.insert("stroke".into(), fill.into());
                    }
                }
                if let Some(wd) = util::num_of(style, "borderWidth").filter(|w| *w > 1.0) {
                    st.insert("strokeWidth".into(), json!(wd.min(6.0)));
                }
                match str_of(style, "borderStyle") {
                    "dashed" => {
                        st.insert("dash".into(), "dashed".into());
                    }
                    "dotted" => {
                        st.insert("dash".into(), "dotted".into());
                    }
                    _ => {}
                }
                if !st.is_empty() {
                    o.insert("style".into(), Value::Object(st));
                }
            }
            "text" => {
                o.insert("type".into(), "text".into());
                o.insert("text".into(), content.into());
            }
            "card" | "app_card" => {
                let card_title = util::clean_title(if str_of(data, "title").is_empty() { &content } else { str_of(data, "title") });
                let card_title = util::html_to_text(&card_title);
                let mut fm = frontmatter(&card_title, NodeType::Task, &format!("miro:{board_id}:{}", str_of(item, "id")), "miro");
                fm.status = Some("todo".into());
                fm.due_date = data.get("dueDate").and_then(Value::as_str).and_then(util::instant_local).map(DueDate::DateTime);
                set(&mut fm, "miro_board", title.clone());
                let desc = util::html_to_text(str_of(data, "description"));
                let node_id = fm.id.clone();
                let path = plan.unique_path(&cards_folder, &card_title, ".md");
                plan.add_node(path, "task", &Node::new(fm, format!("# {card_title}\n\n{desc}\n").replace("\n\n\n", "\n")))?;
                o.insert("type".into(), "node_card".into());
                o.insert("node_ref".into(), node_id.into());
            }
            "image" => {
                o.insert("type".into(), "link".into());
                o.insert("url".into(), str_of(data, "imageUrl").into());
                o.insert("label".into(), (if str_of(data, "title").is_empty() { "Image" } else { str_of(data, "title") }).into());
                *skipped.entry("image files (kept as links; the API serves them only with a token)".into()).or_default() += 1;
            }
            "embed" | "document" | "preview" => {
                let url = [str_of(data, "url"), str_of(data, "documentUrl"), str_of(data, "previewUrl")].into_iter().find(|u| !u.is_empty()).unwrap_or("");
                o.insert("type".into(), "link".into());
                o.insert("url".into(), url.into());
                if !str_of(data, "title").is_empty() {
                    o.insert("label".into(), str_of(data, "title").into());
                }
            }
            other => {
                *skipped.entry(format!("`{other}` items")).or_default() += 1;
                continue;
            }
        }
        if let Some(r) = item.pointer("/geometry/rotation").and_then(Value::as_f64).filter(|r| r.abs() > 0.5) {
            o.insert("rotation".into(), json!(r));
            plan.warn("Rotated items are imported upright; the angle is kept as `rotation`");
        }
        nodes.push(canvas_node(v)?);
    }
    for (what, n) in skipped {
        plan.warn(format!("{n} {what} not imported one to one"));
    }

    let mut edges = Vec::new();
    for c in &connectors {
        let (Some(from), Some(to)) = (c.pointer("/startItem/id").and_then(Value::as_str), c.pointer("/endItem/id").and_then(Value::as_str)) else {
            plan.warn("Connectors without both ends (free lines) are not imported");
            continue;
        };
        let style = &c["style"];
        let mut st = serde_json::Map::new();
        st.insert("route".into(), match str_of(c, "shape") { "straight" => "straight", "elbowed" => "elbow", _ => "curved" }.into());
        match str_of(style, "strokeStyle") {
            "dashed" => {
                st.insert("dash".into(), "dashed".into());
            }
            "dotted" => {
                st.insert("dash".into(), "dotted".into());
            }
            _ => {}
        }
        if let Some(wd) = util::num_of(style, "strokeWidth").filter(|w| *w > 1.0) {
            st.insert("width".into(), json!(wd.min(6.0)));
        }
        let label: Vec<String> = c.get("captions").and_then(Value::as_array).into_iter().flatten().map(|cap| util::html_to_text(str_of(cap, "content"))).filter(|t| !t.is_empty()).collect();
        let mut e = json!({
            "id": format!("miro-{}", str_of(c, "id")),
            "fromNode": format!("miro-{from}"),
            "toNode": format!("miro-{to}"),
            "fromEnd": caps(str_of(style, "startStrokeCap")),
            "toEnd": if style.get("endStrokeCap").is_some() { caps(str_of(style, "endStrokeCap")) } else { "arrow" },
            "style": st,
        });
        let eo = e.as_object_mut().expect("object");
        for (key, side) in [("fromSide", "/startItem/snapTo"), ("toSide", "/endItem/snapTo")] {
            if let Some(s) = c.pointer(side).and_then(Value::as_str).filter(|s| matches!(*s, "top" | "right" | "bottom" | "left")) {
                eo.insert(key.into(), s.into());
            }
        }
        if !label.is_empty() {
            eo.insert("label".into(), label.join(" ").into());
        }
        if let Some(color) = util::hex6(str_of(style, "strokeColor")).filter(|c| c != "#1A1A1A" && c != "#000000") {
            eo.insert("color".into(), color.into());
        }
        edges.push(canvas_edge(e)?);
    }

    let canvas = finish_canvas(&mut plan, &title, &format!("miro:{board_id}"), "miro", nodes, edges);
    let path = plan.unique_path(dest, &title, ".canvas.json");
    plan.add_canvas(path, &canvas)?;
    Ok(plan)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::canvas::CanvasNodeKind;
    use crate::core::import::{apply, fixtures, Content};
    use crate::core::vault::Vault;

    #[test]
    fn miro_board_becomes_a_canvas() {
        let plan = plan(&fixtures::path("miro/board.json"), "imported/miro", &ImportOptions::default()).unwrap();
        let file = plan.files.iter().find(|f| f.kind == "canvas").unwrap();
        assert_eq!(file.path, "imported/miro/onboarding-flow.canvas.json");
        let Content::Text(t) = &file.content else { panic!() };
        let c = crate::core::canvas::parse_canvas(t).unwrap();
        let node = |id: &str| c.nodes.iter().find(|n| n.id == format!("miro-{id}")).unwrap();
        assert_eq!(c.nodes[0].kind, CanvasNodeKind::Group, "frames first");
        let frame = node("3458764500000000001");
        assert_eq!((frame.x, frame.y, frame.label.as_deref()), (-600.0, -400.0, Some("Signup")));
        let start = node("3458764500000000002");
        assert_eq!((start.kind.clone(), start.shape.as_deref(), start.text.as_deref()), (CanvasNodeKind::Shape, Some("terminator"), Some("Visitor lands")));
        assert_eq!((start.x, start.y), (-504.0, -40.0), "parent_top_left + centre origin");
        assert_eq!(node("3458764500000000003").shape.as_deref(), Some("decision"));
        assert_eq!(node("3458764500000000004").shape.as_deref(), Some("database"));
        let sticky = node("3458764500000000005");
        assert_eq!((sticky.text.as_deref(), sticky.color.as_deref()), (Some("Ask for email only"), Some("3")));
        assert_eq!(node("3458764500000000006").color.as_deref(), Some("6"));
        assert_eq!(node("3458764500000000007").text.as_deref(), Some("Draft & ideas"));
        let card = node("3458764500000000008");
        assert_eq!(card.kind, CanvasNodeKind::NodeCard);
        assert_eq!(node("3458764500000000009").kind, CanvasNodeKind::Link);
        assert!(c.nodes.iter().all(|n| n.id != "miro-3458764500000000011"), "mindmap nodes are skipped");

        assert_eq!(c.edges.len(), 2, "the connector to the skipped item is dropped");
        let e = &c.edges[0];
        assert_eq!((e.from_side.as_deref(), e.to_side.as_deref(), e.to_end.as_deref()), (Some("right"), Some("left"), Some("arrow")));
        assert_eq!(e.extra["style"]["route"], "elbow");
        let yes = &c.edges[1];
        assert_eq!((yes.label.as_deref(), yes.from_end.as_deref()), (Some("yes"), Some("arrow")));
        assert_eq!(yes.extra["style"]["dash"], "dashed");
        assert!(plan.warnings.iter().any(|w| w.contains("mindmap_node")), "{:?}", plan.warnings);

        // The card's task note and the board land in the vault; agents read the flow.
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::open_ephemeral(dir.path()).unwrap();
        let r = apply(&vault, &plan).unwrap();
        assert_eq!((r.canvases, r.notes), (1, 1), "{r:?}");
        let (_, topo) = vault.canvas_topology("Onboarding flow").unwrap();
        assert!(topo.markdown.contains("Has account?"), "{}", topo.markdown);
        assert!(topo.markdown.contains("Build the signup form"), "live card resolves to its note:\n{}", topo.markdown);
    }

    #[test]
    fn scale_option_scales_positions() {
        let opts = ImportOptions { scale: Some(0.5), ..Default::default() };
        let plan = plan(&fixtures::path("miro/board.json"), "m", &opts).unwrap();
        let Content::Text(t) = &plan.files.iter().find(|f| f.kind == "canvas").unwrap().content else { panic!() };
        let c = crate::core::canvas::parse_canvas(t).unwrap();
        let frame = c.nodes.iter().find(|n| n.id == "miro-3458764500000000001").unwrap();
        assert_eq!((frame.x, frame.width), (-304.0, 600.0));
    }
}
