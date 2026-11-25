//! Mural importer: the widgets of a mural as returned by the Mural public
//! API (`GET /api/public/v1/murals/{id}/widgets`, saved as JSON; the
//! `value` array or a bare array) or the CSV of sticky notes.
//!
//! JSON → one `.canvas.json`: areas → frames, sticky notes → stickies
//! (colour → nearest preset), shapes → our shape kinds, text → text,
//! arrows with both ends attached → connectors with labels, free arrows →
//! lines, images → link cards, comments → stickies tagged `comment`, icons →
//! icons. Child widgets are positioned relative to their area, so they are
//! moved to absolute coordinates. Sizes are scaled by 1.5 by default
//! (Mural's 138 px stickies come out at about our 208 px).
//!
//! CSV → stickies laid out in a grid, one frame per area column value.

use std::collections::HashMap;
use std::path::Path;

use serde_json::{json, Value};

use super::miro::{canvas_edge, canvas_node, finish_canvas, grid, shape_kind};
use super::plan::ImportPlan;
use super::util::{self, str_of};
use super::ImportOptions;
use crate::core::error::{CoreError, CoreResult};

pub fn plan(source: &Path, dest: &str, opts: &ImportOptions) -> CoreResult<ImportPlan> {
    if source.extension().is_some_and(|e| e.eq_ignore_ascii_case("csv")) {
        plan_csv(source, dest, opts)
    } else {
        plan_json(source, dest, opts)
    }
}

fn author(w: &Value) -> Option<String> {
    let c = w.get("createdBy")?;
    let name = format!("{} {}", str_of(c, "firstName"), str_of(c, "lastName")).trim().to_string();
    Some(if name.is_empty() { str_of(c, "alias").to_string() } else { name }).filter(|n| !n.is_empty())
}

fn plan_json(source: &Path, dest: &str, opts: &ImportOptions) -> CoreResult<ImportPlan> {
    let raw: Value = serde_json::from_str(&std::fs::read_to_string(source)?).map_err(|e| CoreError::Invalid(format!("not JSON: {e}")))?;
    let widgets: Vec<Value> = ["value", "widgets", "data"]
        .iter()
        .find_map(|k| raw.get(*k).and_then(Value::as_array).cloned())
        .or_else(|| raw.as_array().cloned())
        .ok_or_else(|| CoreError::Invalid("not a Mural export: the `value` list of widgets is missing".into()))?;
    let scale = opts.scale.unwrap_or(1.5).clamp(0.05, 20.0);
    let mural = raw.get("mural").cloned().unwrap_or(Value::Null);
    let stem = source.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_else(|| "Mural".into());
    let title = [str_of(&mural, "title"), str_of(&raw, "title")].into_iter().find(|s| !s.is_empty()).map(str::to_string).unwrap_or(stem);
    let mural_id = [str_of(&mural, "id"), str_of(&raw, "id")].into_iter().find(|s| !s.is_empty()).unwrap_or(&title).to_string();
    let mut plan = ImportPlan::default();

    let by_id: HashMap<&str, &Value> = widgets.iter().map(|w| (str_of(w, "id"), w)).collect();
    fn abs(w: &Value, by_id: &HashMap<&str, &Value>, depth: usize) -> (f64, f64) {
        let (mut x, mut y) = (util::num_of(w, "x").unwrap_or(0.0), util::num_of(w, "y").unwrap_or(0.0));
        if let Some(p) = w.get("parentId").and_then(Value::as_str).and_then(|id| by_id.get(id)).filter(|_| depth < 8) {
            let (px, py) = abs(p, by_id, depth + 1);
            x += px;
            y += py;
        }
        (x, y)
    }

    let mut nodes = Vec::new();
    let mut edges = Vec::new();
    let mut skipped: HashMap<String, usize> = HashMap::new();
    for w in &widgets {
        let kind = str_of(w, "type");
        let id = format!("mural-{}", str_of(w, "id"));
        let (x, y) = abs(w, &by_id, 0);
        let (wd, ht) = (util::num_of(w, "width").unwrap_or(138.0), util::num_of(w, "height").unwrap_or(138.0));
        let mut v = json!({ "id": id, "x": grid(x * scale), "y": grid(y * scale), "width": grid((wd * scale).max(16.0)), "height": grid((ht * scale).max(16.0)) });
        let o = v.as_object_mut().expect("object");
        let style = &w["style"];
        let text = if str_of(w, "text").is_empty() { util::html_to_text(str_of(w, "htmlText")) } else { str_of(w, "text").trim().to_string() };
        let preset = util::hex_to_preset(str_of(style, "backgroundColor"));
        match kind {
            "area" => {
                o.insert("type".into(), "group".into());
                o.insert("label".into(), util::clean_title(if str_of(w, "title").is_empty() { "Area" } else { str_of(w, "title") }).into());
                if let Some(c) = util::hex_to_preset(str_of(style, "borderColor")).or(preset) {
                    o.insert("color".into(), c.into());
                }
            }
            "sticky note" | "sticky_note" | "sticky" => {
                o.insert("type".into(), "sticky".into());
                let title = str_of(w, "title").trim();
                o.insert("text".into(), (if title.is_empty() { text } else { format!("{title}\n{text}") }).into());
                match preset {
                    Some(p) => {
                        o.insert("color".into(), p.into());
                    }
                    None => {
                        if let Some(h) = util::hex6(str_of(style, "backgroundColor")) {
                            o.insert("source_color".into(), h.into());
                        }
                    }
                }
                if let Some(a) = author(w) {
                    o.insert("author".into(), a.into());
                }
                if w["hidden"] == true {
                    o.insert("hidden".into(), true.into());
                }
                if let Some(tags) = w.get("tags").and_then(Value::as_array).filter(|t| !t.is_empty()) {
                    plan.warn(format!("Sticky tags are ids in the widgets API ({} found); use the CSV export to keep tag names", tags.len()));
                }
            }
            "shape" => {
                let s = str_of(w, "shape");
                let mapped = shape_kind(s);
                if mapped.is_none() {
                    plan.warn(format!("Mural shape `{s}` has no equivalent; drawn as a box"));
                }
                o.insert("type".into(), "shape".into());
                o.insert("shape".into(), mapped.unwrap_or("rect").into());
                o.insert("text".into(), text.into());
                if let Some(p) = preset {
                    o.insert("color".into(), p.into());
                }
                let mut st = serde_json::Map::new();
                if preset.is_some() {
                    st.insert("fill".into(), "tint".into());
                }
                if let Some(d) = Some(str_of(style, "borderStyle")).filter(|d| *d == "dashed" || *d == "dotted") {
                    st.insert("dash".into(), d.into());
                }
                if !st.is_empty() {
                    o.insert("style".into(), Value::Object(st));
                }
            }
            "text" => {
                o.insert("type".into(), "text".into());
                o.insert("text".into(), text.into());
            }
            "comment" => {
                o.insert("type".into(), "sticky".into());
                o.insert("text".into(), [str_of(w, "message"), str_of(w, "text")].into_iter().find(|s| !s.is_empty()).unwrap_or("Comment").into());
                o.insert("tags".into(), json!(["comment"]));
                o.insert("width".into(), json!(208.0));
                o.insert("height".into(), json!(144.0));
            }
            "image" | "file" => {
                o.insert("type".into(), "link".into());
                o.insert("url".into(), [str_of(w, "url"), str_of(w, "link"), str_of(w, "viewLink")].into_iter().find(|s| !s.is_empty()).unwrap_or("").into());
                o.insert("label".into(), (if str_of(w, "title").is_empty() { "Image" } else { str_of(w, "title") }).into());
                *skipped.entry("images and files (kept as links)".into()).or_default() += 1;
            }
            "icon" => {
                o.insert("type".into(), "icon".into());
                o.insert("icon".into(), (if str_of(w, "name").is_empty() { "star" } else { str_of(w, "name") }).into());
                o.insert("width".into(), json!(96.0));
                o.insert("height".into(), json!(112.0));
            }
            "arrow" => {
                let tip = str_of(w, "tip");
                let (from_end, to_end) = match tip {
                    "double" => ("arrow", "arrow"),
                    "no tip" | "none" => ("none", "none"),
                    _ => ("none", "arrow"),
                };
                let label: Vec<&str> = w.pointer("/label/labels").and_then(Value::as_array).into_iter().flatten().map(|l| str_of(l, "text")).filter(|t| !t.is_empty()).collect();
                let dash = Some(str_of(style, "strokeStyle")).filter(|d| *d == "dashed" || *d == "dotted");
                let width = util::num_of(style, "strokeWidth").filter(|x| *x > 1.0).map(|x| x.min(6.0));
                match (w.get("startRefId").and_then(Value::as_str), w.get("endRefId").and_then(Value::as_str)) {
                    (Some(a), Some(b)) if !a.is_empty() && !b.is_empty() => {
                        let mut st = serde_json::Map::new();
                        st.insert("route".into(), match str_of(w, "arrowType") { "straight" => "straight", "orthogonal" => "elbow", _ => "curved" }.into());
                        if let Some(d) = dash {
                            st.insert("dash".into(), d.into());
                        }
                        if let Some(x) = width {
                            st.insert("width".into(), json!(x));
                        }
                        let mut e = json!({ "id": id, "fromNode": format!("mural-{a}"), "toNode": format!("mural-{b}"), "fromEnd": from_end, "toEnd": to_end, "style": st });
                        if !label.is_empty() {
                            e["label"] = label.join(" ").into();
                        }
                        edges.push(canvas_edge(e)?);
                        continue;
                    }
                    _ => {
                        let pts: Vec<Value> = w.get("points").and_then(Value::as_array).into_iter().flatten().map(|p| json!([grid(util::num_of(p, "x").unwrap_or(0.0) * scale), grid(util::num_of(p, "y").unwrap_or(0.0) * scale)])).collect();
                        let pts = if pts.len() >= 2 { pts } else { vec![json!([0.0, 0.0]), json!([grid(wd * scale), grid(ht * scale)])] };
                        o.insert("type".into(), "line".into());
                        o.insert("points".into(), Value::Array(pts));
                        o.insert("fromEnd".into(), from_end.into());
                        o.insert("toEnd".into(), to_end.into());
                        let mut st = serde_json::Map::new();
                        if let Some(d) = dash {
                            st.insert("dash".into(), d.into());
                        }
                        if let Some(x) = width {
                            st.insert("strokeWidth".into(), json!(x));
                        }
                        o.insert("style".into(), Value::Object(st));
                        if !label.is_empty() {
                            o.insert("text".into(), label.join(" ").into());
                        }
                    }
                }
            }
            other => {
                *skipped.entry(format!("`{other}` widgets")).or_default() += 1;
                continue;
            }
        }
        if util::num_of(w, "rotation").is_some_and(|r| r.abs() > 0.5 && kind != "arrow") {
            o.insert("rotation".into(), json!(util::num_of(w, "rotation")));
            plan.warn("Rotated widgets are imported upright; the angle is kept as `rotation`");
        }
        nodes.push(canvas_node(v)?);
    }
    for (what, n) in skipped {
        plan.warn(format!("{n} {what} not imported one to one"));
    }
    let canvas = finish_canvas(&mut plan, &title, &format!("mural:{mural_id}"), "mural", nodes, edges);
    let path = plan.unique_path(dest, &title, ".canvas.json");
    plan.add_canvas(path, &canvas)?;
    Ok(plan)
}

/// The sticky-note CSV: columns are found by name (text, area, colour, tags, author).
fn plan_csv(source: &Path, dest: &str, opts: &ImportOptions) -> CoreResult<ImportPlan> {
    let mut rdr = csv::ReaderBuilder::new().flexible(true).from_path(source).map_err(|e| CoreError::Invalid(format!("cannot read the CSV: {e}")))?;
    let headers: Vec<String> = rdr.headers().map_err(|e| CoreError::Invalid(e.to_string()))?.iter().map(|h| h.trim().trim_start_matches('\u{feff}').to_ascii_lowercase()).collect();
    let col = |names: &[&str]| headers.iter().position(|h| names.contains(&h.as_str()));
    let text_col = col(&["text", "content", "sticky note", "note", "sticky"]).ok_or_else(|| CoreError::Invalid("the CSV has no `Text` column".into()))?;
    let area_col = col(&["area", "area title", "frame", "group"]);
    let color_col = col(&["color", "colour", "background color", "sticky color"]);
    let tags_col = col(&["tags", "tag"]);
    let author_col = col(&["created by", "author", "creator"]);
    let scale = opts.scale.unwrap_or(1.0).clamp(0.05, 20.0);

    let mut areas: Vec<(String, Vec<csv::StringRecord>)> = Vec::new();
    for rec in rdr.records() {
        let rec = rec.map_err(|e| CoreError::Invalid(format!("CSV: {e}")))?;
        if rec.get(text_col).is_none_or(|t| t.trim().is_empty()) {
            continue;
        }
        let area = area_col.and_then(|c| rec.get(c)).unwrap_or("").trim().to_string();
        match areas.iter_mut().find(|(a, _)| *a == area) {
            Some((_, v)) => v.push(rec),
            None => areas.push((area, vec![rec])),
        }
    }
    let title = source.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_else(|| "Mural stickies".into());
    let mut plan = ImportPlan::default();
    let (sw, sh, gap, per_row) = (208.0 * scale, 144.0 * scale, 24.0 * scale, 3usize);
    let mut nodes = Vec::new();
    let mut x0 = 0.0;
    let mut n = 0;
    for (area, recs) in &areas {
        let rows = recs.len().div_ceil(per_row);
        let fw = per_row as f64 * (sw + gap) + gap;
        let fh = rows as f64 * (sh + gap) + gap + 48.0;
        if !area.is_empty() {
            nodes.push(canvas_node(json!({ "id": format!("mural-area-{n}"), "type": "group", "label": area, "x": grid(x0), "y": 0.0, "width": grid(fw), "height": grid(fh) }))?);
        }
        for (i, rec) in recs.iter().enumerate() {
            n += 1;
            let (cx, cy) = (x0 + gap + (i % per_row) as f64 * (sw + gap), 48.0 + gap + (i / per_row) as f64 * (sh + gap));
            let mut v = json!({ "id": format!("mural-sticky-{n}"), "type": "sticky", "text": rec.get(text_col).unwrap_or("").trim(), "x": grid(cx), "y": grid(cy), "width": grid(sw), "height": grid(sh) });
            if let Some(c) = color_col.and_then(|c| rec.get(c)).and_then(util::hex_to_preset) {
                v["color"] = c.into();
            }
            let tags: Vec<String> = tags_col.and_then(|c| rec.get(c)).unwrap_or("").split([',', ';']).map(|t| t.trim().trim_start_matches('#').to_string()).filter(|t| !t.is_empty()).collect();
            if !tags.is_empty() {
                v["tags"] = json!(tags);
            }
            if let Some(a) = author_col.and_then(|c| rec.get(c)).map(str::trim).filter(|a| !a.is_empty()) {
                v["author"] = a.into();
            }
            nodes.push(canvas_node(v)?);
        }
        x0 += fw + 96.0 * scale;
    }
    if n == 0 {
        return Err(CoreError::Invalid("the CSV has no sticky notes".into()));
    }
    plan.warn("The CSV holds no positions or connections; stickies are laid out in a grid per area");
    let canvas = finish_canvas(&mut plan, &title, &format!("mural-csv:{}", source.display()), "mural", nodes, vec![]);
    let path = plan.unique_path(dest, &title, ".canvas.json");
    plan.add_canvas(path, &canvas)?;
    Ok(plan)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::canvas::{parse_canvas, Canvas, CanvasNodeKind};
    use crate::core::import::{fixtures, Content};

    fn canvas_of(plan: &ImportPlan) -> Canvas {
        let Content::Text(t) = &plan.files.iter().find(|f| f.kind == "canvas").unwrap().content else { panic!() };
        parse_canvas(t).unwrap()
    }

    #[test]
    fn widgets_become_a_canvas() {
        let plan = plan(&fixtures::path("mural/mural.json"), "imported/mural", &ImportOptions::default()).unwrap();
        assert_eq!(plan.files[0].path, "imported/mural/sprint-retro.canvas.json");
        let c = canvas_of(&plan);
        let node = |id: &str| c.nodes.iter().find(|n| n.id == format!("mural-0-17000000000{id}")).unwrap_or_else(|| panic!("{id}"));
        let area = node("01");
        assert_eq!((area.kind.clone(), area.label.as_deref(), area.color.as_deref(), area.width), (CanvasNodeKind::Group, Some("Went well"), Some("4"), 904.0));
        let s = node("05");
        assert_eq!((s.x, s.y), (grid(740.0 * 1.5), grid(80.0 * 1.5)), "child of the second area, absolute");
        assert_eq!((s.color.as_deref(), s.text.as_deref()), (Some("1"), Some("Too many meetings")));
        assert_eq!(s.extra["rotation"], 8.0);
        assert_eq!(node("03").author.as_deref(), Some("Ana Example"));
        assert_eq!(node("04").color.as_deref(), Some("3"));
        let shape = node("06");
        assert_eq!((shape.shape.as_deref(), shape.color.as_deref()), (Some("decision"), Some("5")));
        assert_eq!(shape.style("dash").and_then(|d| d.as_str()), Some("dashed"));
        assert_eq!(node("07").kind, CanvasNodeKind::Text);
        let line = node("09");
        assert_eq!((line.kind.clone(), line.extra["fromEnd"].as_str(), line.extra["toEnd"].as_str()), (CanvasNodeKind::Line, Some("arrow"), Some("arrow")));
        assert_eq!(node("10").kind, CanvasNodeKind::Link);
        assert_eq!(node("11").tags, vec!["comment"]);
        assert_eq!(node("12").icon.as_deref(), Some("heart"));
        assert_eq!(c.edges.len(), 1);
        let e = &c.edges[0];
        assert_eq!((e.from_node.as_str(), e.to_node.as_str(), e.label.as_deref()), ("mural-0-1700000000003", "mural-0-1700000000005", Some("caused by")));
        assert_eq!(e.extra["style"]["route"], "elbow");
        assert_eq!((e.from_end.as_deref(), e.to_end.as_deref()), (Some("none"), Some("arrow")));
    }

    #[test]
    fn sticky_csv_is_laid_out_per_area() {
        let plan = plan(&fixtures::path("mural/stickies.csv"), "imported/mural", &ImportOptions::default()).unwrap();
        let c = canvas_of(&plan);
        let frames: Vec<_> = c.nodes.iter().filter(|n| n.kind == CanvasNodeKind::Group).map(|n| n.label.clone().unwrap()).collect();
        assert_eq!(frames, ["Went well", "To improve", "Ideas"]);
        let stickies: Vec<_> = c.nodes.iter().filter(|n| n.kind == CanvasNodeKind::Sticky).collect();
        assert_eq!(stickies.len(), 6);
        assert_eq!(stickies[0].tags, vec!["team", "focus"]);
        assert_eq!(stickies[0].color.as_deref(), Some("4"));
        assert_eq!(stickies[2].text.as_deref(), Some("Flaky tests, again"));
        // Every sticky with an area sits inside its frame.
        let topo = crate::core::canvas::topology(&c, &|_| None);
        let went_well = topo.clusters.iter().find(|k| k.label == "Went well").unwrap();
        assert_eq!(went_well.members.len(), 2);
    }
}
