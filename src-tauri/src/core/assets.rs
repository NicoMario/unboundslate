//! Text extraction from binary assets so PDFs are searchable and readable
//! by agents. Images and audio carry no text until OCR / transcription runs.

use std::path::Path;

/// Maximum characters of extracted text kept in the index per asset.
const MAX_TEXT: usize = 200_000;

/// Plain text of a PDF, one block per page (`[page N]` markers), or an
/// empty string for other assets / unreadable files.
pub fn extract_text(path: &Path, node_type: &str) -> String {
    if node_type != "pdf" {
        return String::new();
    }
    match pdf_pages(path) {
        Ok(pages) => {
            let mut out = String::new();
            for (n, text) in pages {
                out.push_str(&format!("[page {n}]\n{}\n\n", text.trim()));
                if out.len() > MAX_TEXT {
                    break;
                }
            }
            out.chars().take(MAX_TEXT).collect()
        }
        Err(e) => {
            tracing::warn!("cannot extract text from {}: {e}", path.display());
            String::new()
        }
    }
}

/// `(page number, text)` for every page of a PDF.
pub fn pdf_pages(path: &Path) -> Result<Vec<(u32, String)>, String> {
    let doc = lopdf::Document::load(path).map_err(|e| e.to_string())?;
    let mut pages = Vec::new();
    for (number, _) in doc.get_pages() {
        let text = doc.extract_text(&[number]).unwrap_or_default();
        pages.push((number, text));
    }
    Ok(pages)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_text_from_generated_pdf() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("rfp.pdf");
        std::fs::write(&p, crate::core::demo::sample_pdf()).unwrap();
        let text = extract_text(&p, "pdf");
        assert!(text.contains("[page 1]") && text.contains("[page 2]"), "{text}");
        assert!(text.contains("SSO"), "{text}");
        assert!(extract_text(&p, "image").is_empty());
    }
}
