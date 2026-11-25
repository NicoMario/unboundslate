//! Non-destructive annotation layers for PDFs and images.
//!
//! The original asset is never modified. Highlights, ink strokes and margin
//! notes live in a sidecar file next to it: `assets/rfp.pdf` →
//! `assets/rfp.pdf.annotations.json`. Each highlight stores the text passage
//! it covers (captured from the PDF text layer when the user highlights), so
//! agents can read "what was marked" without rendering anything.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use super::error::CoreResult;

pub const SIDECAR_SUFFIX: &str = ".annotations.json";
pub const EXTRACT_HEADING: &str = "Extracted Highlights & Annotations";

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AnnotationKind {
    Highlight,
    Ink,
    MarginNote,
    TextCallout,
}

/// A rectangle in PDF user-space points (origin top-left of the page as rendered).
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Rect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Annotation {
    pub id: String,
    pub kind: AnnotationKind,
    /// 1-based page number (1 for images).
    #[serde(default = "one")]
    pub page: u32,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub rects: Vec<Rect>,
    /// SVG path data for ink strokes.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    /// The highlighted passage (for highlights).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    /// Typed comment or callout text.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
    /// Recognized handwriting for ink / margin notes. For ink, strokes that
    /// belong together are recognized as one note: the first stroke carries
    /// the text and lists the others in `ocr_of`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ocr_text: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub ocr_of: Vec<String>,
    /// Hash of the strokes the text was recognized from (to redo it when they change).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ocr_hash: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub author: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub created_at: Option<String>,
}

fn one() -> u32 {
    1
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
pub struct AnnotationLayer {
    #[serde(default = "layer_version")]
    pub version: u32,
    /// Vault-relative path of the annotated asset.
    pub asset: String,
    #[serde(default)]
    pub annotations: Vec<Annotation>,
}

fn layer_version() -> u32 {
    1
}

pub fn sidecar_path(asset: &Path) -> PathBuf {
    let mut s = asset.as_os_str().to_os_string();
    s.push(SIDECAR_SUFFIX);
    PathBuf::from(s)
}

pub fn is_sidecar(path: &Path) -> bool {
    path.to_string_lossy().ends_with(SIDECAR_SUFFIX)
}

pub fn parse_layer(text: &str) -> CoreResult<AnnotationLayer> {
    Ok(serde_json::from_str(text)?)
}

pub fn serialize_layer(layer: &AnnotationLayer) -> CoreResult<String> {
    Ok(serde_json::to_string_pretty(layer)? + "\n")
}

/// A flattened, agent-friendly view of one annotation.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ExtractedHighlight {
    pub asset: String,
    pub page: u32,
    pub kind: AnnotationKind,
    pub color: Option<String>,
    pub text: Option<String>,
    pub note: Option<String>,
    pub annotation_id: String,
}

pub fn extract(layer: &AnnotationLayer) -> Vec<ExtractedHighlight> {
    let mut out: Vec<ExtractedHighlight> = layer
        .annotations
        .iter()
        .filter_map(|a| {
            let text = a.text.clone().filter(|t| !t.trim().is_empty());
            let note = a
                .note
                .clone()
                .or_else(|| a.ocr_text.clone())
                .filter(|t| !t.trim().is_empty());
            if text.is_none() && note.is_none() {
                return None;
            }
            Some(ExtractedHighlight {
                asset: layer.asset.clone(),
                page: a.page,
                kind: a.kind.clone(),
                color: a.color.clone(),
                text,
                note,
                annotation_id: a.id.clone(),
            })
        })
        .collect();
    out.sort_by_key(|h| h.page);
    out
}

/// Human color name for common highlighter colors.
fn color_name(color: Option<&str>) -> &'static str {
    match color.map(|c| c.to_ascii_lowercase()) {
        Some(c) if c == "#f59e0b" || c == "yellow" || c == "amber" || c == "#ffd400" => "amber",
        Some(c) if c == "#10b981" || c == "green" => "green",
        Some(c) if c == "#38bdf8" || c == "blue" || c == "cyan" => "cyan",
        Some(c) if c == "#ef4444" || c == "red" => "red",
        Some(_) => "custom",
        None => "amber",
    }
}

/// Render highlights as the structured Markdown block agents read.
pub fn to_markdown(highlights: &[ExtractedHighlight]) -> String {
    if highlights.is_empty() {
        return "_No highlights or annotations yet._".into();
    }
    let mut out = String::new();
    let mut current_page = 0;
    for h in highlights {
        if h.page != current_page {
            if current_page != 0 {
                out.push('\n');
            }
            out.push_str(&format!("### Page {}\n\n", h.page));
            current_page = h.page;
        }
        match (&h.kind, &h.text, &h.note) {
            (AnnotationKind::Highlight, Some(t), note) => {
                out.push_str(&format!("- **Highlight ({})**: \"{}\"", color_name(h.color.as_deref()), t.trim()));
                if let Some(n) = note {
                    out.push_str(&format!(" — *Note:* {}", n.trim()));
                }
                out.push_str(&format!(" ^{}\n", block_id_for(&h.annotation_id)));
            }
            (kind, text, Some(n)) => {
                let label = match kind {
                    AnnotationKind::Ink => "Handwritten note (OCR)",
                    AnnotationKind::MarginNote => "Margin note",
                    AnnotationKind::TextCallout => "Callout",
                    AnnotationKind::Highlight => "Note",
                };
                out.push_str(&format!("- **{label}**: {}", n.trim()));
                if let Some(t) = text {
                    out.push_str(&format!(" (on \"{}\")", t.trim()));
                }
                out.push_str(&format!(" ^{}\n", block_id_for(&h.annotation_id)));
            }
            _ => {}
        }
    }
    out.trim_end().to_string()
}

fn block_id_for(annotation_id: &str) -> String {
    let clean: String = annotation_id
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c.to_ascii_lowercase() } else { '-' })
        .collect();
    format!("hl-{}", clean.trim_matches('-'))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn layer() -> AnnotationLayer {
        AnnotationLayer {
            version: 1,
            asset: "assets/rfp.pdf".into(),
            annotations: vec![
                Annotation {
                    id: "a2".into(),
                    kind: AnnotationKind::Ink,
                    page: 3,
                    rects: vec![],
                    path: Some("M0 0 L10 10".into()),
                    color: None,
                    text: None,
                    note: None,
                    ocr_text: Some("ask about SSO".into()),
                    ocr_of: vec![],
                    ocr_hash: None,
                    author: None,
                    created_at: None,
                },
                Annotation {
                    id: "a1".into(),
                    kind: AnnotationKind::Highlight,
                    page: 1,
                    rects: vec![Rect { x: 1.0, y: 2.0, width: 3.0, height: 4.0 }],
                    path: None,
                    color: Some("#F59E0B".into()),
                    text: Some("The system must sync within 3 seconds.".into()),
                    note: Some("Hard requirement".into()),
                    ocr_text: None,
                    ocr_of: vec![],
                    ocr_hash: None,
                    author: Some("Alex".into()),
                    created_at: None,
                },
                Annotation {
                    id: "empty".into(),
                    kind: AnnotationKind::Ink,
                    page: 2,
                    rects: vec![],
                    path: Some("M0 0".into()),
                    color: None,
                    text: None,
                    note: None,
                    ocr_text: None,
                    ocr_of: vec![],
                    ocr_hash: None,
                    author: None,
                    created_at: None,
                },
            ],
        }
    }

    #[test]
    fn sidecar_paths() {
        let p = sidecar_path(Path::new("assets/rfp.pdf"));
        assert_eq!(p, PathBuf::from("assets/rfp.pdf.annotations.json"));
        assert!(is_sidecar(&p));
    }

    #[test]
    fn extraction_sorts_and_skips_empty_strokes() {
        let hs = extract(&layer());
        assert_eq!(hs.len(), 2);
        assert_eq!(hs[0].page, 1);
        assert_eq!(hs[1].note.as_deref(), Some("ask about SSO"));
    }

    #[test]
    fn markdown_block_is_structured() {
        let md = to_markdown(&extract(&layer()));
        assert!(md.starts_with("### Page 1\n\n- **Highlight (amber)**: \"The system must sync within 3 seconds.\" — *Note:* Hard requirement ^hl-a1"));
        assert!(md.contains("### Page 3\n\n- **Handwritten note (OCR)**: ask about SSO ^hl-a2"));
    }

    #[test]
    fn layer_round_trip() {
        let l = layer();
        assert_eq!(parse_layer(&serialize_layer(&l).unwrap()).unwrap(), l);
    }
}
