//! Boards from other tools, read-only: Obsidian Excalidraw drawings
//! (`*.excalidraw.md` with a plain or LZ-String-compressed JSON scene, and raw
//! `*.excalidraw` files) and Obsidian's own JSON Canvas files (`*.canvas`).
//!
//! An Excalidraw scene is turned into a [`Canvas`] so that the same topology,
//! Mermaid and Markdown description as for UnboundSlate boards apply:
//! rectangles/ellipses/diamonds become shapes with their bound text, free
//! text becomes text items, frames become frames, and arrows bound to two
//! elements become connections (with their label). Freehand strokes and unbound lines become editable paths.
//! Deleted elements are skipped.

use serde_json::Value;

use super::canvas::{self, Canvas, CanvasEdge, CanvasNode, CanvasNodeKind};
use super::error::{CoreError, CoreResult};

/// Which board format a path holds.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BoardFormat {
    /// UnboundSlate `.canvas.json` (read and write).
    Slate,
    /// Obsidian JSON Canvas `.canvas` (read; writes only when opted in).
    ObsidianCanvas,
    /// Obsidian Excalidraw `.excalidraw.md` / `.excalidraw` (read only).
    Excalidraw,
}

pub fn board_format(path: &str) -> Option<BoardFormat> {
    let lower = path.to_lowercase();
    if lower.ends_with(".canvas.json") {
        Some(BoardFormat::Slate)
    } else if lower.ends_with(".canvas") {
        Some(BoardFormat::ObsidianCanvas)
    } else if lower.ends_with(".excalidraw.md") || lower.ends_with(".excalidraw") {
        Some(BoardFormat::Excalidraw)
    } else {
        None
    }
}

/// Parse any supported board file into a canvas.
pub fn parse_board(path: &str, text: &str) -> CoreResult<Canvas> {
    match board_format(path) {
        Some(BoardFormat::Excalidraw) => {
            let mut c = scene_to_canvas(&scene_json(text)?)?;
            let name = path.rsplit('/').next().unwrap_or(path);
            let stem = name.trim_end_matches(".md").trim_end_matches(".excalidraw");
            c.title = Some(stem.to_string());
            c.extra.insert("source_format".into(), Value::String("excalidraw".into()));
            Ok(c)
        }
        Some(BoardFormat::ObsidianCanvas) => {
            let mut c = canvas::parse_canvas(text)?;
            if c.title.is_none() {
                let name = path.rsplit('/').next().unwrap_or(path);
                c.title = Some(name.trim_end_matches(".canvas").to_string());
            }
            Ok(c)
        }
        _ => canvas::parse_canvas(text),
    }
}

impl super::Vault {
    /// Copy the supported geometry into a native board beside the drawing.
    /// The expected canvas binds the copy to the preview the user actually saw.
    pub fn copy_drawing(&self, path: &str, expected: &Canvas) -> CoreResult<super::board::BoardDoc> {
        let _guard = self.write_lock()?;
        if !matches!(board_format(path), Some(BoardFormat::Excalidraw | BoardFormat::ObsidianCanvas)) {
            return Err(CoreError::Invalid("Select an Excalidraw or JSON Canvas file".into()));
        }
        let text = self.read_tracked(path)?;
        let mut canvas = parse_board(path, &text)?;
        if &canvas != expected {
            return Err(CoreError::Conflict("The drawing changed. Reopen its preview.".into()));
        }
        let title = format!("{} editable", canvas.title.as_deref().unwrap_or("Drawing"));
        let dest = self.unique_path(path.rsplit_once('/').map_or("", |(dir, _)| dir), &title, ".canvas.json")?;
        self.note_absent(&dest);
        canvas.title = Some(title);
        canvas.id = Some(format!("canvas-{}", uuid::Uuid::new_v4()));
        canvas.extra.remove("source_format");
        self.save_board(&dest, &canvas)
    }
}

/// The Excalidraw scene JSON from a `.excalidraw.md` (```json or
/// ```compressed-json block) or a raw `.excalidraw` file.
pub fn scene_json(text: &str) -> CoreResult<Value> {
    let trimmed = text.trim_start_matches('\u{feff}').trim_start();
    if trimmed.starts_with('{') {
        return Ok(serde_json::from_str(trimmed)?);
    }
    for (fence, compressed) in [("```compressed-json", true), ("```json", false)] {
        if let Some(start) = text.find(fence) {
            let rest = &text[start + fence.len()..];
            let end = rest.find("```").ok_or_else(|| CoreError::Invalid("Excalidraw drawing block is not closed".into()))?;
            let block = &rest[..end];
            let json = if compressed {
                let packed: String = block.chars().filter(|c| !c.is_whitespace()).collect();
                decompress_from_base64(&packed).ok_or_else(|| CoreError::Invalid("Excalidraw drawing cannot be decompressed".into()))?
            } else {
                block.to_string()
            };
            return Ok(serde_json::from_str(json.trim())?);
        }
    }
    // A drawing that was never opened in the plugin has no scene yet.
    Ok(serde_json::json!({"type": "excalidraw", "elements": []}))
}

fn num(v: &Value, key: &str) -> f64 {
    v.get(key).and_then(Value::as_f64).filter(|x| x.is_finite()).unwrap_or(0.0)
}

fn s<'a>(v: &'a Value, key: &str) -> Option<&'a str> {
    v.get(key).and_then(Value::as_str)
}

fn color_of(v: &Value) -> Option<String> {
    let bg = s(v, "backgroundColor").filter(|c| *c != "transparent" && !c.is_empty())?;
    Some(bg.to_string())
}

/// Convert the elements of an Excalidraw scene into a canvas.
pub fn scene_to_canvas(scene: &Value) -> CoreResult<Canvas> {
    let empty = vec![];
    let elements: Vec<&Value> = scene
        .get("elements")
        .and_then(Value::as_array)
        .unwrap_or(&empty)
        .iter()
        .filter(|e| e.get("isDeleted").and_then(Value::as_bool) != Some(true))
        .collect();
    let id_of = |e: &Value| s(e, "id").unwrap_or("").to_string();
    // Text bound to a container (shape or arrow) is that container's label.
    let mut bound: std::collections::HashMap<String, String> = Default::default();
    for e in &elements {
        if s(e, "type") == Some("text") {
            if let Some(c) = s(e, "containerId") {
                let t = s(e, "originalText").or(s(e, "text")).unwrap_or("").trim().to_string();
                if !t.is_empty() {
                    bound.entry(c.to_string()).and_modify(|x| {
                        x.push('\n');
                        x.push_str(&t);
                    }).or_insert(t);
                }
            }
        }
    }
    let mut nodes: Vec<CanvasNode> = Vec::new();
    let mut edges: Vec<CanvasEdge> = Vec::new();
    let node = |e: &Value, kind: CanvasNodeKind| CanvasNode {
        id: id_of(e),
        kind,
        x: num(e, "x"),
        y: num(e, "y"),
        width: num(e, "width").abs().max(1.0),
        height: num(e, "height").abs().max(1.0),
        text: None,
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
        extra: Default::default(),
    };
    for e in &elements {
        let id = id_of(e);
        if id.is_empty() {
            continue;
        }
        match s(e, "type").unwrap_or("") {
            "rectangle" | "ellipse" | "diamond" => {
                let mut n = node(e, CanvasNodeKind::Shape);
                n.shape = Some(
                    match s(e, "type") {
                        Some("ellipse") => "circle",
                        Some("diamond") => "decision",
                        _ => "rect",
                    }
                    .into(),
                );
                n.text = bound.get(&id).cloned();
                n.color = color_of(e);
                nodes.push(n);
            }
            "text" if s(e, "containerId").is_none() => {
                let t = s(e, "originalText").or(s(e, "text")).unwrap_or("").trim().to_string();
                if t.is_empty() {
                    continue;
                }
                let mut n = node(e, CanvasNodeKind::Text);
                n.text = Some(t);
                nodes.push(n);
            }
            "frame" | "magicframe" => {
                let mut n = node(e, CanvasNodeKind::Group);
                n.label = Some(s(e, "name").filter(|x| !x.trim().is_empty()).unwrap_or("Frame").to_string());
                nodes.push(n);
            }
            "freedraw" | "line" | "arrow" if !(e.pointer("/startBinding/elementId").is_some() && e.pointer("/endBinding/elementId").is_some()) => {
                let points: Vec<[f64; 2]> = e.get("points").and_then(Value::as_array).into_iter().flatten()
                    .filter_map(|p| Some([p.get(0)?.as_f64()?, p.get(1)?.as_f64()?])).collect();
                if points.len() < 2 { continue; }
                let ink = s(e, "type") == Some("freedraw");
                let mut n = node(e, if ink { CanvasNodeKind::Ink } else { CanvasNodeKind::Line });
                let (min_x, min_y) = points.iter().fold((f64::INFINITY, f64::INFINITY), |(x, y), p| (x.min(p[0]), y.min(p[1])));
                let points: Vec<_> = points.iter().map(|p| [p[0] - min_x, p[1] - min_y]).collect();
                n.x += min_x;
                n.y += min_y;
                n.width = points.iter().map(|p| p[0]).fold(1.0, f64::max);
                n.height = points.iter().map(|p| p[1]).fold(1.0, f64::max);
                n.color = s(e, "strokeColor").map(str::to_string);
                n.extra.insert("style".into(), serde_json::json!({"strokeWidth":num(e, "strokeWidth").clamp(1.0, 64.0)}));
                if ink {
                    let path = points.iter().enumerate().map(|(i, [x, y])| format!("{}{x} {y}", if i == 0 { "M" } else { "L" })).collect::<Vec<_>>().join(" ");
                    n.extra.insert("path".into(), Value::String(path));
                } else {
                    n.extra.insert("points".into(), serde_json::json!(points));
                    for (field, key) in [("startArrowhead","fromEnd"), ("endArrowhead","toEnd")] {
                        n.extra.insert(key.into(), serde_json::json!(if s(e, field).is_some() { "arrow" } else { "none" }));
                    }
                    n.text = bound.get(&id).cloned();
                }
                nodes.push(n);
            }
            "image" => {
                let mut n = node(e, CanvasNodeKind::Text);
                n.text = Some(bound.get(&id).cloned().unwrap_or_else(|| "(image)".into()));
                nodes.push(n);
            }
            "embeddable" | "iframe" => {
                let mut n = node(e, CanvasNodeKind::Link);
                n.url = s(e, "link").map(str::to_string);
                nodes.push(n);
            }
            _ => {}
        }
    }
    let known: std::collections::HashSet<String> = nodes.iter().map(|n| n.id.clone()).collect();
    for e in &elements {
        if !matches!(s(e, "type"), Some("arrow") | Some("line")) {
            continue;
        }
        let end = |k: &str| e.get(k).and_then(|b| b.get("elementId")).and_then(Value::as_str).map(str::to_string);
        let (Some(from), Some(to)) = (end("startBinding"), end("endBinding")) else { continue };
        if !known.contains(&from) || !known.contains(&to) || from == to {
            continue;
        }
        let arrow = |k: &str| e.get(k).is_some_and(|v| !v.is_null());
        edges.push(CanvasEdge {
            id: id_of(e),
            from_node: from,
            from_side: None,
            to_node: to,
            to_side: None,
            from_end: Some(if arrow("startArrowhead") { "arrow" } else { "none" }.into()),
            to_end: Some(if arrow("endArrowhead") { "arrow" } else { "none" }.into()),
            label: bound.get(&id_of(e)).cloned(),
            color: None,
            extra: Default::default(),
        });
    }
    // Excalidraw ids are unique; guard against hand-edited files anyway.
    let mut seen = std::collections::HashSet::new();
    nodes.retain(|n| seen.insert(n.id.clone()));
    Ok(Canvas { version: "1.0".into(), nodes, edges, ..Default::default() })
}

// ---------------------------------------------------------------------------
// LZ-String (https://github.com/pieroxy/lz-string), base64 variant, as used
// by the Obsidian Excalidraw plugin for `compressed-json` blocks.

const KEY_BASE64: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=";

/// `LZString.decompressFromBase64`. None when the input is not valid.
pub fn decompress_from_base64(input: &str) -> Option<String> {
    if input.is_empty() {
        return Some(String::new());
    }
    let values: Vec<u32> = input.bytes().map(|b| KEY_BASE64.iter().position(|k| *k == b).map(|p| p as u32)).collect::<Option<_>>()?;
    decompress(&values, 32).map(|u| String::from_utf16_lossy(&u))
}

fn decompress(values: &[u32], reset: u32) -> Option<Vec<u16>> {
    let mut dict: Vec<Vec<u16>> = (0..3u16).map(|i| vec![i]).collect();
    let (mut val, mut position, mut index) = (values[0], reset, 1usize);
    let mut read = |bits: u32| -> u32 {
        let mut out = 0;
        let mut power = 1u32;
        for _ in 0..bits {
            let b = val & position;
            position >>= 1;
            if position == 0 {
                position = reset;
                val = values.get(index).copied().unwrap_or(0);
                index += 1;
            }
            if b > 0 {
                out |= power;
            }
            power <<= 1;
        }
        out
    };
    let first = match read(2) {
        0 => read(8) as u16,
        1 => read(16) as u16,
        _ => return Some(vec![]),
    };
    dict.push(vec![first]);
    let mut w = vec![first];
    let mut result = w.clone();
    let (mut enlarge_in, mut num_bits) = (4u32, 3u32);
    loop {
        if result.len() > 50_000_000 {
            return None;
        }
        let mut c = read(num_bits) as usize;
        match c {
            0 | 1 => {
                let ch = read(if c == 0 { 8 } else { 16 }) as u16;
                dict.push(vec![ch]);
                c = dict.len() - 1;
                enlarge_in -= 1;
            }
            2 => return Some(result),
            _ => {}
        }
        if enlarge_in == 0 {
            enlarge_in = 1 << num_bits;
            num_bits += 1;
        }
        let entry = if c < dict.len() {
            dict[c].clone()
        } else if c == dict.len() {
            let mut e = w.clone();
            e.push(w[0]);
            e
        } else {
            return None;
        };
        result.extend_from_slice(&entry);
        let mut add = w.clone();
        add.push(entry[0]);
        dict.push(add);
        enlarge_in -= 1;
        w = entry;
        if enlarge_in == 0 {
            enlarge_in = 1 << num_bits;
            num_bits += 1;
        }
    }
}

/// `LZString.compressToBase64` (used by the tests and fixture generators).
pub fn compress_to_base64(input: &str) -> String {
    let units: Vec<u16> = input.encode_utf16().collect();
    let mut out = compress(&units, 6, |v| KEY_BASE64[v as usize] as char);
    match out.len() % 4 {
        1 => out.push_str("==="),
        2 => out.push_str("=="),
        3 => out.push('='),
        _ => {}
    }
    out
}

fn compress(input: &[u16], bits_per_char: u32, to_char: impl Fn(u32) -> char) -> String {
    use std::collections::{HashMap, HashSet};
    let mut dict: HashMap<Vec<u16>, u32> = HashMap::new();
    let mut to_create: HashSet<Vec<u16>> = HashSet::new();
    let (mut dict_size, mut num_bits, mut enlarge_in) = (3u32, 2u32, 2u32);
    let mut w: Vec<u16> = Vec::new();
    let mut out = String::new();
    let (mut data_val, mut data_pos) = (0u32, 0u32);
    let emit = |bit: u32, data_val: &mut u32, data_pos: &mut u32, out: &mut String| {
        *data_val = (*data_val << 1) | bit;
        if *data_pos == bits_per_char - 1 {
            *data_pos = 0;
            out.push(to_char(*data_val));
            *data_val = 0;
        } else {
            *data_pos += 1;
        }
    };
    let write_w = |w: &Vec<u16>, dict: &HashMap<Vec<u16>, u32>, to_create: &mut HashSet<Vec<u16>>, num_bits: &mut u32, enlarge_in: &mut u32, dv: &mut u32, dp: &mut u32, out: &mut String| {
        if to_create.contains(w) {
            let code = w[0] as u32;
            if code < 256 {
                for _ in 0..*num_bits {
                    emit(0, dv, dp, out);
                }
                let mut v = code;
                for _ in 0..8 {
                    emit(v & 1, dv, dp, out);
                    v >>= 1;
                }
            } else {
                let mut v = 1;
                for _ in 0..*num_bits {
                    emit(v, dv, dp, out);
                    v = 0;
                }
                let mut v = code;
                for _ in 0..16 {
                    emit(v & 1, dv, dp, out);
                    v >>= 1;
                }
            }
            *enlarge_in -= 1;
            if *enlarge_in == 0 {
                *enlarge_in = 1 << *num_bits;
                *num_bits += 1;
            }
            to_create.remove(w);
        } else {
            let mut v = dict[w];
            for _ in 0..*num_bits {
                emit(v & 1, dv, dp, out);
                v >>= 1;
            }
        }
        *enlarge_in -= 1;
        if *enlarge_in == 0 {
            *enlarge_in = 1 << *num_bits;
            *num_bits += 1;
        }
    };
    for &c in input {
        let key = vec![c];
        if !dict.contains_key(&key) {
            dict.insert(key.clone(), dict_size);
            dict_size += 1;
            to_create.insert(key);
        }
        let mut wc = w.clone();
        wc.push(c);
        if dict.contains_key(&wc) {
            w = wc;
        } else {
            write_w(&w, &dict, &mut to_create, &mut num_bits, &mut enlarge_in, &mut data_val, &mut data_pos, &mut out);
            dict.insert(wc, dict_size);
            dict_size += 1;
            w = vec![c];
        }
    }
    if !w.is_empty() {
        write_w(&w, &dict, &mut to_create, &mut num_bits, &mut enlarge_in, &mut data_val, &mut data_pos, &mut out);
    }
    let mut v = 2;
    for _ in 0..num_bits {
        emit(v & 1, &mut data_val, &mut data_pos, &mut out);
        v >>= 1;
    }
    loop {
        data_val <<= 1;
        if data_pos == bits_per_char - 1 {
            out.push(to_char(data_val));
            break;
        }
        data_pos += 1;
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A synthetic workshop drawing: a frame with two boxes joined by a
    /// labelled arrow, one free text, one deleted element.
    pub(crate) fn synthetic_scene() -> Value {
        serde_json::json!({
            "type": "excalidraw", "version": 2, "source": "https://github.com/zsviczian/obsidian-excalidraw-plugin",
            "elements": [
                {"id": "fr1", "type": "frame", "x": 0, "y": 0, "width": 800, "height": 400, "name": "Ist-Prozess"},
                {"id": "r1", "type": "rectangle", "x": 40, "y": 80, "width": 200, "height": 80, "backgroundColor": "#ffec99", "frameId": "fr1", "boundElements": [{"id": "t1", "type": "text"}]},
                {"id": "t1", "type": "text", "x": 50, "y": 100, "width": 180, "height": 25, "text": "Rechnung kommt\nper Mail", "originalText": "Rechnung kommt per Mail", "containerId": "r1"},
                {"id": "d1", "type": "diamond", "x": 400, "y": 80, "width": 160, "height": 120, "frameId": "fr1"},
                {"id": "t2", "type": "text", "x": 420, "y": 120, "width": 120, "height": 25, "text": "Freigabe?", "containerId": "d1"},
                {"id": "a1", "type": "arrow", "x": 240, "y": 120, "width": 160, "height": 0, "startBinding": {"elementId": "r1"}, "endBinding": {"elementId": "d1"}, "startArrowhead": null, "endArrowhead": "arrow"},
                {"id": "t3", "type": "text", "x": 300, "y": 100, "width": 60, "height": 20, "text": "prüfen", "containerId": "a1"},
                {"id": "n1", "type": "text", "x": 40, "y": 300, "width": 300, "height": 25, "text": "Offen: Wer gibt frei?"},
                {"id": "gone", "type": "rectangle", "x": 0, "y": 0, "width": 10, "height": 10, "isDeleted": true}
            ],
            "appState": {"viewBackgroundColor": "#ffffff"}
        })
    }

    fn excalidraw_md(scene: &Value, compressed: bool) -> String {
        let json = serde_json::to_string(scene).unwrap();
        let block = if compressed {
            // The plugin wraps the base64 text; whitespace must be ignored.
            let packed = compress_to_base64(&json);
            let lines: Vec<String> = packed.as_bytes().chunks(64).map(|c| String::from_utf8(c.to_vec()).unwrap()).collect();
            format!("```compressed-json\n{}\n```", lines.join("\n"))
        } else {
            format!("```json\n{json}\n```")
        };
        format!("---\nexcalidraw-plugin: parsed\ntags: [excalidraw]\n---\n==⚠  Switch to EXCALIDRAW VIEW in the MORE OPTIONS menu of this document. ⚠==\n\n# Excalidraw Data\n## Text Elements\nRechnung kommt per Mail ^t1\n\n%%\n## Drawing\n{block}\n%%\n")
    }

    #[test]
    fn lz_string_round_trips_and_matches_the_reference() {
        for text in ["", "a", "hello hello hello", "Prüfung – Übersicht ✓ 日本", &"abc".repeat(500)] {
            let packed = compress_to_base64(text);
            assert_eq!(decompress_from_base64(&packed).as_deref(), Some(text), "{text}");
        }
        // Vector produced by lz-string 1.5.0 (`LZString.compressToBase64`).
        assert_eq!(compress_to_base64("Hello, world!"), "BIUwNmD2A0AEDukBOYAmBCIA");
        assert_eq!(compress_to_base64("Prüfung – Übersicht ✓ 日本"), "AoJwPwZgrgdg5gAkMgECA7AjApiAzgSwGMALAFwUGRyBQU9NAacyA===");
        assert_eq!(decompress_from_base64("N4IghiBcDaCMA0AmeBmAuvEAjKIAeAngF4AEhp5IAvkA").as_deref(), Some(r#"{"a":[1,2,3],"b":"xyz xyz xyz"}"#));
        assert!(decompress_from_base64("!!").is_none());
    }

    #[test]
    fn excalidraw_drawings_become_boards() {
        for compressed in [true, false] {
            let md = excalidraw_md(&synthetic_scene(), compressed);
            let c = parse_board("Workshops/Ist-Prozess.excalidraw.md", &md).unwrap();
            assert_eq!(c.title.as_deref(), Some("Ist-Prozess"));
            assert_eq!(c.nodes.len(), 4, "frame, two shapes, free text; deleted skipped");
            let box1 = c.nodes.iter().find(|n| n.id == "r1").unwrap();
            assert_eq!(box1.text.as_deref(), Some("Rechnung kommt per Mail"));
            assert_eq!(c.nodes.iter().find(|n| n.id == "d1").unwrap().shape.as_deref(), Some("decision"));
            assert_eq!(c.edges.len(), 1);
            assert_eq!(c.edges[0].label.as_deref(), Some("prüfen"));
            let topo = canvas::topology(&c, &|_| None);
            assert!(topo.markdown.contains("Ist-Prozess"), "{}", topo.markdown);
            assert!(topo.markdown.contains("Freigabe?"), "{}", topo.markdown);
            assert!(topo.mermaid.contains("prüfen"), "{}", topo.mermaid);
            let frame = topo.clusters.iter().find(|k| k.label == "Ist-Prozess").unwrap();
            assert!(frame.members.iter().any(|m| m == "r1"));
        }
        // A drawing that was never opened has no scene: an empty board, not an error.
        let empty = parse_board("x.excalidraw.md", "---\nexcalidraw-plugin: parsed\n---\n").unwrap();
        assert!(empty.nodes.is_empty());
        // Raw .excalidraw JSON.
        let raw = serde_json::to_string(&synthetic_scene()).unwrap();
        assert_eq!(parse_board("x.excalidraw", &raw).unwrap().edges.len(), 1);
    }

    #[test]
    fn obsidian_canvas_files_are_read_as_json_canvas() {
        let text = r##"{"nodes":[{"id":"a","type":"text","text":"Backup täglich","x":0,"y":0,"width":200,"height":60},
            {"id":"g","type":"group","label":"NAS","x":-20,"y":-40,"width":500,"height":200},
            {"id":"b","type":"file","file":"Notes/Restore.md","x":260,"y":0,"width":200,"height":60}],
            "edges":[{"id":"e","fromNode":"a","toNode":"b","label":"prüft"}]}"##;
        let c = parse_board("90 Ablage/Sicherungsplan.canvas", text).unwrap();
        assert_eq!(c.title.as_deref(), Some("Sicherungsplan"));
        let topo = canvas::topology(&c, &|_| None);
        assert!(topo.markdown.contains("NAS") && topo.markdown.contains("prüft"), "{}", topo.markdown);
        assert_eq!(board_format("a/b.canvas"), Some(BoardFormat::ObsidianCanvas));
        assert_eq!(board_format("a/b.canvas.json"), Some(BoardFormat::Slate));
        assert_eq!(board_format("a/b.Excalidraw.md"), Some(BoardFormat::Excalidraw));
        assert_eq!(board_format("a/b.md"), None);
    }
}
