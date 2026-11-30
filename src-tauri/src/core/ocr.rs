//! Text recognition for handwriting and images.
//!
//! Ink strokes on a PDF page are grouped into notes (strokes close to each
//! other belong together), each note is rendered black on white with
//! tiny-skia, and the system recognizer reads it. On macOS that is the
//! Vision framework (`VNRecognizeTextRequest`, accurate level, German and
//! English, language correction), which runs on the device. Screenshots and
//! other images in the vault are read the same way so their text is indexed.
//!
//! --- windows --- Windows (and Linux) have no recognizer yet: `system()` is
//! `None`, nothing is recognized, nothing fails, and `get_schema` / Settings
//! say so (`platform.ocr.available = false`, core/platform.rs). Windows.Media.Ocr
//! is the planned engine (docs/platforms.md).

use std::collections::BTreeMap;
use std::sync::Arc;

use super::annotations::{Annotation, AnnotationKind, AnnotationLayer, Rect};
use super::index::content_hash;

pub trait TextRecognizer: Send + Sync {
    /// Lines of text recognized in an encoded image (PNG, JPEG, HEIC, ...).
    fn recognize(&self, image: &[u8]) -> Result<Vec<String>, String>;
    fn name(&self) -> &'static str;
}

/// The recognizer of this operating system, if there is one.
pub fn system() -> Option<Arc<dyn TextRecognizer>> {
    #[cfg(target_os = "macos")]
    {
        Some(Arc::new(vision::VisionRecognizer))
    }
    #[cfg(not(target_os = "macos"))]
    {
        None
    }
}

#[cfg(target_os = "macos")]
mod vision {
    use objc2::rc::Retained;
    use objc2::AllocAnyThread;
    use objc2_foundation::{NSArray, NSData, NSDictionary, NSString};
    use objc2_vision::{VNImageRequestHandler, VNRecognizeTextRequest, VNRequest, VNRequestTextRecognitionLevel};

    pub struct VisionRecognizer;

    impl super::TextRecognizer for VisionRecognizer {
        fn recognize(&self, image: &[u8]) -> Result<Vec<String>, String> {
            // Vision fails intermittently when several requests run at once: one at a time.
            static VISION: std::sync::Mutex<()> = std::sync::Mutex::new(());
            let _one = VISION.lock().unwrap_or_else(|p| p.into_inner());
            objc2::rc::autoreleasepool(|_| {
                let data = NSData::with_bytes(image);
                let handler = VNImageRequestHandler::initWithData_options(VNImageRequestHandler::alloc(), &data, &NSDictionary::new());
                let request = VNRecognizeTextRequest::new();
                request.setRecognitionLevel(VNRequestTextRecognitionLevel::Accurate);
                request.setUsesLanguageCorrection(true);
                request.setRecognitionLanguages(&NSArray::from_retained_slice(&[NSString::from_str("de-DE"), NSString::from_str("en-US")]));
                let as_request: Retained<VNRequest> = Retained::into_super(Retained::into_super(request.clone()));
                handler
                    .performRequests_error(&NSArray::from_retained_slice(&[as_request]))
                    .map_err(|e| format!("text recognition failed: {}", e.localizedDescription()))?;
                let mut lines = Vec::new();
                if let Some(results) = request.results() {
                    for observation in results.iter() {
                        if let Some(best) = observation.topCandidates(1).iter().next() {
                            lines.push(best.string().to_string());
                        }
                    }
                }
                Ok(lines)
            })
        }

        fn name(&self) -> &'static str {
            "apple-vision"
        }
    }
}

/// Points of every sub-path in SVG path data made of `M` and `L` commands
/// (what the PDF pen writes).
pub fn parse_path(d: &str) -> Vec<Vec<(f32, f32)>> {
    let mut paths: Vec<Vec<(f32, f32)>> = Vec::new();
    let mut nums: Vec<f32> = Vec::new();
    let mut cmd = 'M';
    let flush = |cmd: char, nums: &mut Vec<f32>, paths: &mut Vec<Vec<(f32, f32)>>| {
        for (i, pair) in nums.as_chunks::<2>().0.iter().enumerate() {
            if (cmd == 'M' && i == 0) || paths.is_empty() {
                paths.push(Vec::new());
            }
            if let Some(p) = paths.last_mut() {
                p.push((pair[0], pair[1]));
            }
        }
        nums.clear();
    };
    let mut token = String::new();
    for c in d.chars().chain(std::iter::once(' ')) {
        if c.is_ascii_alphabetic() && c != 'e' && c != 'E' {
            if !token.is_empty() {
                nums.extend(token.parse::<f32>().ok());
                token.clear();
            }
            flush(cmd, &mut nums, &mut paths);
            cmd = c.to_ascii_uppercase();
        } else if c == ' ' || c == ',' || (c == '-' && !token.is_empty() && !token.ends_with(['e', 'E'])) {
            if !token.is_empty() {
                nums.extend(token.parse::<f32>().ok());
                token.clear();
            }
            if c == '-' {
                token.push(c);
            }
        } else {
            token.push(c);
        }
    }
    flush(cmd, &mut nums, &mut paths);
    paths.retain(|p| !p.is_empty());
    paths
}

fn bbox(a: &Annotation) -> Option<Rect> {
    if let Some(r) = a.rects.first() {
        return Some(*r);
    }
    let pts: Vec<(f32, f32)> = parse_path(a.path.as_deref()?).into_iter().flatten().collect();
    let (x0, x1) = pts.iter().fold((f32::MAX, f32::MIN), |(a, b), p| (a.min(p.0), b.max(p.0)));
    let (y0, y1) = pts.iter().fold((f32::MAX, f32::MIN), |(a, b), p| (a.min(p.1), b.max(p.1)));
    (!pts.is_empty()).then_some(Rect { x: x0 as f64, y: y0 as f64, width: (x1 - x0) as f64, height: (y1 - y0) as f64 })
}

/// Indices of ink strokes grouped into notes, per page: strokes whose boxes
/// come within `gap` points of each other belong to the same note.
pub fn group_ink(annotations: &[Annotation], gap: f64) -> Vec<Vec<usize>> {
    let ink: Vec<(usize, u32, Rect)> = annotations
        .iter()
        .enumerate()
        .filter(|(_, a)| a.kind == AnnotationKind::Ink && a.path.is_some())
        .filter_map(|(i, a)| bbox(a).map(|r| (i, a.page, r)))
        .collect();
    let mut parent: Vec<usize> = (0..ink.len()).collect();
    fn find(p: &mut [usize], i: usize) -> usize {
        let mut r = i;
        while p[r] != r {
            p[r] = p[p[r]];
            r = p[r];
        }
        r
    }
    let near = |a: &Rect, b: &Rect| {
        a.x - gap < b.x + b.width && b.x - gap < a.x + a.width && a.y - gap < b.y + b.height && b.y - gap < a.y + a.height
    };
    for i in 0..ink.len() {
        for j in i + 1..ink.len() {
            if ink[i].1 == ink[j].1 && near(&ink[i].2, &ink[j].2) {
                let (a, b) = (find(&mut parent, i), find(&mut parent, j));
                parent[a.max(b)] = a.min(b);
            }
        }
    }
    let mut groups: BTreeMap<usize, Vec<usize>> = BTreeMap::new();
    for (k, item) in ink.iter().enumerate() {
        let root = find(&mut parent, k);
        groups.entry(root).or_default().push(item.0);
    }
    groups.into_values().collect()
}

/// Render strokes black on white, scaled so the writing is large enough to read.
pub fn render_strokes(paths: &[&str]) -> Option<Vec<u8>> {
    use tiny_skia::{Color, LineCap, LineJoin, Paint, PathBuilder, Pixmap, Stroke, Transform};
    let strokes: Vec<Vec<(f32, f32)>> = paths.iter().flat_map(|d| parse_path(d)).collect();
    let pts: Vec<(f32, f32)> = strokes.iter().flatten().copied().collect();
    if pts.is_empty() {
        return None;
    }
    let (x0, x1) = pts.iter().fold((f32::MAX, f32::MIN), |(a, b), p| (a.min(p.0), b.max(p.0)));
    let (y0, y1) = pts.iter().fold((f32::MAX, f32::MIN), |(a, b), p| (a.min(p.1), b.max(p.1)));
    let (w, h) = ((x1 - x0).max(1.0), (y1 - y0).max(1.0));
    let scale = (160.0 / h).clamp(1.5, 12.0).min(3000.0 / w);
    let pad = 32.0;
    let (pw, ph) = ((w * scale + 2.0 * pad).ceil() as u32, (h * scale + 2.0 * pad).ceil() as u32);
    let mut pixmap = Pixmap::new(pw, ph)?;
    pixmap.fill(Color::WHITE);
    let mut paint = Paint::default();
    paint.set_color(Color::BLACK);
    paint.anti_alias = true;
    let stroke = Stroke { width: (2.2 * scale).clamp(3.0, 14.0), line_cap: LineCap::Round, line_join: LineJoin::Round, ..Default::default() };
    for s in &strokes {
        let mut pb = PathBuilder::new();
        let map = |p: &(f32, f32)| ((p.0 - x0) * scale + pad, (p.1 - y0) * scale + pad);
        let first = map(&s[0]);
        pb.move_to(first.0, first.1);
        if s.len() == 1 {
            pb.line_to(first.0 + 0.5, first.1 + 0.5);
        }
        for p in &s[1..] {
            let q = map(p);
            pb.line_to(q.0, q.1);
        }
        if let Some(path) = pb.finish() {
            pixmap.stroke_path(&path, &paint, &stroke, Transform::identity(), None);
        }
    }
    pixmap.encode_png().ok()
}

/// Recognize the handwriting of every ink note in `layer` whose strokes
/// changed since the last run. Returns whether the layer changed.
pub fn recognize_layer(layer: &mut AnnotationLayer, rec: &dyn TextRecognizer) -> bool {
    let groups = group_ink(&layer.annotations, 18.0);
    let mut changed = false;
    for g in groups {
        let mut members = g.clone();
        members.sort_by(|a, b| {
            let (x, y) = (&layer.annotations[*a], &layer.annotations[*b]);
            x.created_at.cmp(&y.created_at).then(x.id.cmp(&y.id))
        });
        let leader = members[0];
        let fingerprint: String = members
            .iter()
            .map(|i| format!("{}:{}", layer.annotations[*i].id, layer.annotations[*i].path.as_deref().unwrap_or("")))
            .collect::<Vec<_>>()
            .join("|");
        let hash = content_hash(&fingerprint);
        if layer.annotations[leader].ocr_hash.as_deref() == Some(hash.as_str())
            && members[1..].iter().all(|i| layer.annotations[*i].ocr_text.is_none())
        {
            continue;
        }
        // Text that did not come from us (typed in, imported) is kept.
        if members.iter().any(|i| layer.annotations[*i].ocr_text.is_some() && layer.annotations[*i].ocr_hash.is_none()) {
            continue;
        }
        let paths: Vec<&str> = members.iter().filter_map(|i| layer.annotations[*i].path.as_deref()).collect();
        let text = render_strokes(&paths).and_then(|png| match rec.recognize(&png) {
            Ok(lines) => Some(lines.join(" ").trim().to_string()),
            Err(e) => {
                tracing::warn!("handwriting: {e}");
                #[cfg(test)]
                eprintln!("OCR error: {e}");
                None
            }
        });
        let Some(text) = text else { continue };
        let others: Vec<String> = members[1..].iter().map(|i| layer.annotations[*i].id.clone()).collect();
        for i in &members[1..] {
            let a = &mut layer.annotations[*i];
            a.ocr_text = None;
            a.ocr_of.clear();
            a.ocr_hash = None;
        }
        let a = &mut layer.annotations[leader];
        a.ocr_text = (!text.is_empty()).then_some(text);
        a.ocr_of = others;
        a.ocr_hash = Some(hash);
        changed = true;
    }
    changed
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ink(id: &str, page: u32, d: &str) -> Annotation {
        Annotation {
            id: id.into(),
            kind: AnnotationKind::Ink,
            page,
            rects: vec![],
            path: Some(d.into()),
            color: None,
            text: None,
            note: None,
            ocr_text: None,
            ocr_of: vec![],
            ocr_hash: None,
            author: None,
            created_at: Some(format!("2026-11-25T10:00:0{}", id.len())),
        }
    }

    #[test]
    fn parses_pen_paths() {
        assert_eq!(parse_path("M1 2 L3 4 L5.5 -6"), vec![vec![(1.0, 2.0), (3.0, 4.0), (5.5, -6.0)]]);
        assert_eq!(parse_path("M0 0 L1 1 M5 5 L6 6").len(), 2);
        assert_eq!(parse_path("M1,2L3,4"), vec![vec![(1.0, 2.0), (3.0, 4.0)]]);
    }

    #[test]
    fn strokes_close_together_form_one_note() {
        let a = vec![
            ink("a", 1, "M10 10 L20 20"),
            ink("b", 1, "M25 10 L35 20"),
            ink("c", 1, "M300 300 L310 310"),
            ink("d", 2, "M10 10 L20 20"),
        ];
        let mut g = group_ink(&a, 18.0);
        g.sort();
        assert_eq!(g, vec![vec![0, 1], vec![2], vec![3]]);
        assert!(render_strokes(&["M10 10 L20 20"]).unwrap().starts_with(&[0x89, b'P', b'N', b'G']));
    }

    /// Block capitals drawn as strokes, like a pen would.
    #[cfg(target_os = "macos")] // --- windows --- only the Vision tests draw letters
    fn letters(word: &str, x0: f32, y0: f32, size: f32) -> Vec<String> {
        let mut out = Vec::new();
        let mut x = x0;
        let s = size;
        for ch in word.chars() {
            let segs: Vec<Vec<(f32, f32)>> = match ch {
                'H' => vec![vec![(0.0, 0.0), (0.0, 1.0)], vec![(0.6, 0.0), (0.6, 1.0)], vec![(0.0, 0.5), (0.6, 0.5)]],
                'E' => vec![vec![(0.6, 0.0), (0.0, 0.0), (0.0, 1.0), (0.6, 1.0)], vec![(0.0, 0.5), (0.45, 0.5)]],
                'L' => vec![vec![(0.0, 0.0), (0.0, 1.0), (0.55, 1.0)]],
                'T' => vec![vec![(0.0, 0.0), (0.7, 0.0)], vec![(0.35, 0.0), (0.35, 1.0)]],
                'O' => vec![(0..=24).map(|k| {
                    let t = k as f32 / 24.0 * std::f32::consts::TAU;
                    (0.32 + 0.32 * t.cos(), 0.5 + 0.5 * t.sin())
                }).collect()],
                'S' => vec![vec![(0.6, 0.1), (0.3, 0.0), (0.05, 0.15), (0.1, 0.4), (0.5, 0.55), (0.6, 0.8), (0.35, 1.0), (0.0, 0.9)]],
                _ => vec![],
            };
            for seg in segs {
                let d: Vec<String> = seg
                    .iter()
                    .enumerate()
                    .map(|(i, (px, py))| format!("{}{:.1} {:.1}", if i == 0 { "M" } else { "L" }, x + px * s, y0 + py * s))
                    .collect();
                out.push(d.join(" "));
            }
            x += s * 0.9;
        }
        out
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn vision_reads_pen_strokes() {
        let rec = system().expect("Vision on macOS");
        let mut layer = AnnotationLayer { version: 1, asset: "a.pdf".into(), annotations: vec![] };
        for (i, d) in letters("HELLO", 100.0, 200.0, 14.0).into_iter().enumerate() {
            layer.annotations.push(ink(&format!("s{i:02}"), 1, &d));
        }
        for (i, d) in letters("TEST", 100.0, 500.0, 14.0).into_iter().enumerate() {
            layer.annotations.push(ink(&format!("t{i:02}"), 1, &d));
        }
        assert!(recognize_layer(&mut layer, rec.as_ref()));
        let texts: Vec<String> = layer.annotations.iter().filter_map(|a| a.ocr_text.clone()).collect();
        assert_eq!(texts.len(), 2, "two notes: {texts:?}");
        assert!(texts.iter().any(|t| t.eq_ignore_ascii_case("hello")), "{texts:?}");
        assert!(texts.iter().any(|t| t.eq_ignore_ascii_case("test")), "{texts:?}");
        assert!(!recognize_layer(&mut layer, rec.as_ref()), "unchanged strokes are not read again");
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn handwriting_reaches_the_note_agents_read() {
        let dir = tempfile::tempdir().unwrap();
        crate::core::demo::write_demo_vault(dir.path()).unwrap();
        let v = crate::core::Vault::open_ephemeral(dir.path()).unwrap();
        v.full_scan().unwrap();
        v.set_recognizer(system());
        let asset = crate::core::demo::SAMPLE_PDF;
        let mut layer = v.annotation_layer(asset).unwrap();
        let typed = layer.annotations.iter().filter(|a| a.ocr_text.is_some()).count();
        for (i, d) in letters("HELLO", 300.0, 600.0, 14.0).into_iter().enumerate() {
            layer.annotations.push(ink(&format!("pen{i:02}"), 2, &d));
        }
        v.save_annotations(layer).unwrap();
        assert!(v.recognize_handwriting(asset).unwrap());
        let layer = v.annotation_layer(asset).unwrap();
        assert_eq!(layer.annotations.iter().filter(|a| a.ocr_text.is_some()).count(), typed + 1, "existing OCR text is kept");
        let note = std::fs::read_to_string(dir.path().join("clients/acme-corp/rfp-review.md")).unwrap();
        assert!(note.to_lowercase().contains("handwritten note (ocr)**: hello"), "{note}");
        // A later save from the viewer (which never saw the OCR result) keeps it.
        let mut stale = layer.clone();
        for a in stale.annotations.iter_mut() {
            if a.ocr_hash.is_some() {
                a.ocr_text = None;
                a.ocr_of.clear();
                a.ocr_hash = None;
            }
        }
        let saved = v.save_annotations(stale).unwrap();
        assert!(saved.markdown.to_lowercase().contains("hello"), "{}", saved.markdown);
        assert!(!v.recognize_handwriting(asset).unwrap());
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn text_in_images_is_searchable() {
        let dir = tempfile::tempdir().unwrap();
        let png = render_strokes(&letters("HELLO", 0.0, 0.0, 30.0).iter().map(String::as_str).collect::<Vec<_>>()).unwrap();
        std::fs::create_dir_all(dir.path().join("assets")).unwrap();
        std::fs::write(dir.path().join("assets/whiteboard-photo.png"), png).unwrap();
        let v = crate::core::Vault::open_ephemeral(dir.path()).unwrap();
        v.set_recognizer(system());
        v.full_scan().unwrap();
        let filter = crate::core::index::NodeFilter { limit: Some(5), ..Default::default() };
        let hits = v.index.search("hello", &filter, crate::core::index::SearchMode::Fulltext).unwrap();
        assert_eq!(hits.first().map(|h| h.path.as_str()), Some("assets/whiteboard-photo.png"));
    }
}

