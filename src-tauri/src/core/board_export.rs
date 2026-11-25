//! Board export to PDF: the canvas renders one SVG per page (one page per
//! frame, in presenting order, or the whole board), and this turns them into
//! a single vector PDF with svg2pdf (text kept as text where fonts allow).

use std::collections::HashMap;
use std::sync::Arc;

use once_cell::sync::Lazy;
use pdf_writer::{Content, Finish, Name, Pdf, Rect, Ref};
use svg2pdf::usvg;

use super::error::{CoreError, CoreResult};

/// System fonts, loaded once (Geist falls back to the system sans-serif).
static FONTS: Lazy<Arc<usvg::fontdb::Database>> = Lazy::new(|| {
    let mut db = usvg::fontdb::Database::new();
    db.load_system_fonts();
    db.set_sans_serif_family("Helvetica Neue");
    Arc::new(db)
});

/// PDF pages are limited to 14 400 pt per side; larger pages are scaled down.
const MAX_SIDE: f32 = 14_400.0;

/// Convert SVG documents to one PDF with a page per SVG (1 px = 1 pt).
pub fn svg_pages_to_pdf(pages: &[String]) -> CoreResult<Vec<u8>> {
    if pages.is_empty() {
        return Err(CoreError::Invalid("nothing to export".into()));
    }
    let options = usvg::Options { fontdb: FONTS.clone(), font_family: "Helvetica Neue".into(), ..Default::default() };

    let mut alloc = Ref::new(1);
    let catalog_id = alloc.bump();
    let tree_id = alloc.bump();
    let mut pdf = Pdf::new();
    let mut page_ids = Vec::new();
    let mut chunks = Vec::new();
    for (i, svg) in pages.iter().enumerate() {
        let tree = usvg::Tree::from_str(svg, &options).map_err(|e| CoreError::Invalid(format!("page {}: {e}", i + 1)))?;
        let (chunk, svg_id) = svg2pdf::to_chunk(&tree, svg2pdf::ConversionOptions::default()).map_err(|e| CoreError::Invalid(format!("page {}: {e}", i + 1)))?;
        let mut map = HashMap::new();
        let chunk = chunk.renumber(|old| *map.entry(old).or_insert_with(|| alloc.bump()));
        let svg_id = map[&svg_id];
        let size = tree.size();
        let scale = (MAX_SIDE / size.width().max(size.height())).min(1.0);
        let (w, h) = (size.width() * scale, size.height() * scale);
        let page_id = alloc.bump();
        let content_id = alloc.bump();
        let name = format!("S{i}");
        let mut page = pdf.page(page_id);
        page.media_box(Rect::new(0.0, 0.0, w, h));
        page.parent(tree_id);
        page.contents(content_id);
        page.resources().x_objects().pair(Name(name.as_bytes()), svg_id);
        page.finish();
        let mut content = Content::new();
        content.transform([w, 0.0, 0.0, h, 0.0, 0.0]).x_object(Name(name.as_bytes()));
        pdf.stream(content_id, &content.finish());
        page_ids.push(page_id);
        chunks.push(chunk);
    }
    pdf.catalog(catalog_id).pages(tree_id);
    pdf.pages(tree_id).kids(page_ids.iter().copied()).count(page_ids.len() as i32);
    for c in &chunks {
        pdf.extend(c);
    }
    Ok(pdf.finish())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn one_page_per_svg() {
        let a = r##"<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300" viewBox="0 0 400 300"><rect width="400" height="300" fill="#0C0E11"/><rect x="20" y="20" width="160" height="100" fill="#F5A524" transform="rotate(15 100 70)"/><text x="40" y="60" font-family="Geist, sans-serif" font-size="16" fill="#F2F3F5">Idea</text></svg>"##;
        let b = r##"<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600"><path d="M0 0 L800 600" stroke="#38BDF8"/></svg>"##;
        let pdf = svg_pages_to_pdf(&[a.into(), b.into()]).unwrap();
        let text = String::from_utf8_lossy(&pdf);
        assert!(text.starts_with("%PDF-"));
        assert!(text.contains("/Count 2"), "two pages");
        assert!(text.contains("/MediaBox [0 0 800 600]"), "page size follows the SVG");
        assert!(svg_pages_to_pdf(&[]).is_err());
        assert!(svg_pages_to_pdf(&["<nope".into()]).is_err());
    }
}
