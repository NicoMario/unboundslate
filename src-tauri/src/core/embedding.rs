//! Local text embeddings.
//!
//! Two embedders share the [`Embedder`] trait and the 384-dimension vector
//! space of the index:
//!
//! - [`HashingEmbedder`]: deterministic feature hashing (unigrams + bigrams).
//!   No model, instant, matches shared *words*. Used until the semantic
//!   model is installed, and in tests.
//! - `neural::NeuralEmbedder`: EmbeddingGemma 300M (int8 ONNX) run locally
//!   with ONNX Runtime. Matches *meaning* across 100+ languages ("Bestellungen
//!   aus dem Onlineshop übernehmen" finds "Shopify order sync"). Downloaded
//!   once on request; afterwards fully offline.
//!
//! Text is embedded per passage ([`chunk_text`]) so long notes and PDFs are
//! found by the paragraph that matches, and that paragraph is the snippet.

/// Dimensions of the word-hashing vectors (the neural model has its own).
pub const DIMENSIONS: usize = 384;

pub trait Embedder: Send + Sync {
    fn embed(&self, text: &str) -> Vec<f32>;
    fn name(&self) -> &'static str;

    fn embed_batch(&self, texts: &[String]) -> Vec<Vec<f32>> {
        texts.iter().map(|t| self.embed(t)).collect()
    }

    /// Queries may need a different prompt than passages (e5-style models).
    fn embed_query(&self, text: &str) -> Vec<f32> {
        self.embed(text)
    }

    /// Fast embedders run inline while indexing; slow ones in the background.
    fn is_fast(&self) -> bool {
        true
    }

    /// The text a passage is embedded as; the node title gives it context.
    fn passage(&self, title: &str, chunk: &str) -> String {
        passage(title, chunk)
    }

    /// Cosine similarity below which a semantic hit is noise.
    fn min_score(&self) -> f32 {
        0.08
    }
}

const CHUNK_CHARS: usize = 480;
const MAX_CHUNKS: usize = 400;

/// Split text into passages of about [`CHUNK_CHARS`] characters along
/// paragraphs, then sentences. Always returns at least one (possibly empty) passage.
pub fn chunk_text(text: &str) -> Vec<String> {
    // --- data safety --- likely secrets never go into stored chunks or snippets.
    let masked = super::secret_scan::mask(text);
    let text = masked.as_str();
    let mut pieces: Vec<String> = Vec::new();
    for para in text.split("\n\n").flat_map(|p| p.split('\n')).map(str::trim).filter(|p| !p.is_empty()) {
        if para.chars().count() <= CHUNK_CHARS {
            pieces.push(para.to_string());
            continue;
        }
        let mut cur = String::new();
        for sentence in para.split_inclusive(['.', '!', '?', ';']) {
            for word in sentence.split_inclusive(' ') {
                if cur.chars().count() + word.chars().count() > CHUNK_CHARS && !cur.is_empty() {
                    pieces.push(cur.trim().to_string());
                    cur.clear();
                }
                cur.push_str(word);
            }
            if cur.chars().count() > CHUNK_CHARS * 2 / 3 {
                pieces.push(cur.trim().to_string());
                cur.clear();
            }
        }
        if !cur.trim().is_empty() {
            pieces.push(cur.trim().to_string());
        }
    }
    // Merge short neighbours (headings, list items) into one passage.
    let mut out: Vec<String> = Vec::new();
    for p in pieces {
        match out.last_mut() {
            Some(last) if last.chars().count() + p.chars().count() < CHUNK_CHARS => {
                last.push('\n');
                last.push_str(&p);
            }
            _ => out.push(p),
        }
        if out.len() >= MAX_CHUNKS {
            break;
        }
    }
    if out.is_empty() {
        out.push(String::new());
    }
    out
}

/// Default passage text: `Title: chunk`.
pub fn passage(title: &str, chunk: &str) -> String {
    if chunk.is_empty() {
        title.to_string()
    } else {
        format!("{title}: {chunk}")
    }
}

/// At most `max` characters of `text` on one line, cut at a word.
pub fn excerpt(text: &str, max: usize) -> String {
    let flat = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if flat.chars().count() <= max {
        return flat;
    }
    let cut: String = flat.chars().take(max).collect();
    let cut = cut.rsplit_once(' ').map_or(cut.as_str(), |(a, _)| a).to_string();
    format!("{cut}…")
}

#[derive(Debug, Default, Clone, Copy)]
pub struct HashingEmbedder;

fn fnv1a(bytes: &[u8]) -> u64 {
    let mut hash: u64 = 0xcbf29ce484222325;
    for b in bytes {
        hash ^= *b as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    hash
}

const STOPWORDS: &[&str] = &[
    "the", "and", "for", "with", "that", "this", "from", "are", "was", "will", "have", "has", "into", "our",
    "your", "you", "but", "not", "all", "can", "its", "it's", "of", "to", "in", "on", "a", "an", "is", "be",
    "as", "at", "by", "or", "we", "it", "if", "so", "do",
];

pub fn tokenize(text: &str) -> Vec<String> {
    text.split(|c: char| !c.is_alphanumeric())
        .filter(|t| t.chars().count() >= 2)
        .map(|t| t.to_lowercase())
        .filter(|t| !STOPWORDS.contains(&t.as_str()))
        .map(|t| light_stem(&t))
        .collect()
}

/// Very small English suffix stripper so "tasks"/"task" and "syncing"/"sync" meet.
fn light_stem(t: &str) -> String {
    for suffix in ["ing", "ies", "es", "s", "ed"] {
        if t.len() > suffix.len() + 3 {
            if let Some(stem) = t.strip_suffix(suffix) {
                return if suffix == "ies" { format!("{stem}y") } else { stem.to_string() };
            }
        }
    }
    t.to_string()
}

impl Embedder for HashingEmbedder {
    fn embed(&self, text: &str) -> Vec<f32> {
        let tokens = tokenize(text);
        let mut v = vec![0f32; DIMENSIONS];
        let mut add = |feature: &str, weight: f32| {
            let h = fnv1a(feature.as_bytes());
            let idx = (h % DIMENSIONS as u64) as usize;
            let sign = if (h >> 63) & 1 == 0 { 1.0 } else { -1.0 };
            v[idx] += sign * weight;
        };
        for t in &tokens {
            add(t, 1.0);
        }
        for pair in tokens.windows(2) {
            add(&format!("{} {}", pair[0], pair[1]), 0.5);
        }
        // Sub-linear term frequency.
        for x in v.iter_mut() {
            *x = x.signum() * (1.0 + x.abs()).ln();
        }
        normalize(&mut v);
        v
    }

    fn name(&self) -> &'static str {
        "hashing-v1"
    }
}

pub fn normalize(v: &mut [f32]) {
    let norm = v.iter().map(|x| x * x).sum::<f32>().sqrt();
    if norm > 0.0 {
        for x in v.iter_mut() {
            *x /= norm;
        }
    }
}

pub fn cosine(a: &[f32], b: &[f32]) -> f32 {
    a.iter().zip(b).map(|(x, y)| x * y).sum()
}

pub fn to_blob(v: &[f32]) -> Vec<u8> {
    v.iter().flat_map(|x| x.to_le_bytes()).collect()
}

pub fn from_blob(b: &[u8]) -> Vec<f32> {
    b.as_chunks::<4>().0.iter().map(|c| f32::from_le_bytes(*c)).collect()
}

#[cfg(feature = "semantic")]
pub mod neural {
    //! The local multilingual sentence-transformer (ONNX Runtime via fastembed).

    use std::path::{Path, PathBuf};
    use std::sync::Mutex;

    use fastembed::{EmbeddingModel, InitOptions, TextEmbedding};

    use super::{normalize, Embedder};

    /// Google EmbeddingGemma 300M, int8 ONNX (onnx-community/embeddinggemma-300m-ONNX),
    /// 768 dimensions, 100+ languages. Licence: Gemma Terms of Use.
    pub const MODEL_NAME: &str = "embeddinggemma-300m-q";
    /// Approximate download size, shown before installing.
    pub const DOWNLOAD_MB: u32 = 330;
    pub const LICENSE: &str = "Gemma Terms of Use (https://ai.google.dev/gemma/terms)";

    pub struct NeuralEmbedder {
        model: Mutex<TextEmbedding>,
    }

    fn marker(models_dir: &Path) -> PathBuf {
        models_dir.join(format!(".installed-{MODEL_NAME}"))
    }

    /// Whether the model files were downloaded before (no network needed).
    pub fn installed(models_dir: &Path) -> bool {
        marker(models_dir).exists()
    }

    impl NeuralEmbedder {
        /// Load the model from `models_dir`. With `download` it is fetched
        /// from Hugging Face first if missing; without it, a missing model is an error.
        pub fn load(models_dir: &Path, download: bool) -> Result<Self, String> {
            if !download && !installed(models_dir) {
                return Err("the semantic model is not installed".into());
            }
            std::fs::create_dir_all(models_dir).map_err(|e| e.to_string())?;
            // --- performance --- passages are ~480 characters: 512 tokens is plenty
            // (ONNX Runtime sizes its buffers by it); half the cores at most, so
            // background embedding leaves the app and the search responsive.
            let threads = std::thread::available_parallelism().map_or(2, |n| (n.get() / 2).clamp(1, 4));
            let options = InitOptions::new(EmbeddingModel::EmbeddingGemma300MQ)
                .with_cache_dir(models_dir.to_path_buf())
                .with_show_download_progress(false)
                .with_max_length(512)
                .with_intra_threads(threads);
            let model = TextEmbedding::try_new(options).map_err(|e| format!("loading the semantic model failed: {e}"))?;
            std::fs::write(marker(models_dir), MODEL_NAME).map_err(|e| e.to_string())?;
            Ok(Self { model: Mutex::new(model) })
        }
    }

    impl NeuralEmbedder {
        fn raw(&self, texts: Vec<String>) -> Vec<Vec<f32>> {
            let n = texts.len();
            let mut model = self.model.lock().unwrap_or_else(|p| p.into_inner());
            // --- performance --- small batches: a search waits for at most one of them
            match model.embed(texts, Some(8)) {
                Ok(mut vs) => {
                    for v in vs.iter_mut() {
                        normalize(v);
                    }
                    vs
                }
                Err(e) => {
                    tracing::warn!("embedding failed: {e}");
                    (0..n).map(|_| vec![0.0; 768]).collect()
                }
            }
        }
    }

    impl Embedder for NeuralEmbedder {
        fn embed(&self, text: &str) -> Vec<f32> {
            self.raw(vec![self.passage("", text)]).pop().unwrap_or_else(|| vec![0.0; 768])
        }

        fn embed_query(&self, text: &str) -> Vec<f32> {
            self.raw(vec![format!("task: search result | query: {text}")]).pop().unwrap_or_else(|| vec![0.0; 768])
        }

        fn embed_batch(&self, texts: &[String]) -> Vec<Vec<f32>> {
            self.raw(texts.to_vec())
        }

        /// EmbeddingGemma's document prompt.
        fn passage(&self, title: &str, chunk: &str) -> String {
            let title = if title.trim().is_empty() { "none" } else { title.trim() };
            format!("title: {title} | text: {chunk}")
        }

        fn name(&self) -> &'static str {
            MODEL_NAME
        }

        fn is_fast(&self) -> bool {
            false
        }

        fn min_score(&self) -> f32 {
            0.15
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn chunks_follow_paragraphs_and_stay_short() {
        let long = "Sentence one is here. ".repeat(60);
        let text = format!("# Title\n\nShort intro.\n\n{long}\n\nTail.");
        let chunks = chunk_text(&text);
        assert!(chunks.len() >= 3, "{chunks:?}");
        assert!(chunks.iter().all(|c| c.chars().count() <= CHUNK_CHARS + 40), "{chunks:?}");
        assert!(chunks[0].starts_with("# Title\nShort intro."), "short pieces merge: {chunks:?}");
        assert_eq!(chunk_text(""), vec![String::new()]);
        assert_eq!(excerpt("a b c d e", 5), "a b…");
    }

    #[test]
    fn similar_texts_score_higher() {
        let e = HashingEmbedder;
        let q = e.embed("webhook pipeline for n8n events");
        let close = e.embed("The n8n webhook pipeline ingests events into Postgres");
        let far = e.embed("Quarterly tax filing and invoice deadlines");
        assert!(cosine(&q, &close) > cosine(&q, &far) + 0.2);
    }

    #[test]
    fn blob_round_trip_and_unit_norm() {
        let v = HashingEmbedder.embed("hello world");
        let norm: f32 = v.iter().map(|x| x * x).sum();
        assert!((norm - 1.0).abs() < 1e-4);
        assert_eq!(from_blob(&to_blob(&v)), v);
    }

    #[test]
    fn empty_text_is_zero_vector() {
        assert!(HashingEmbedder.embed("").iter().all(|x| *x == 0.0));
    }

    // --- deps-dec --- a fastembed or ONNX Runtime upgrade must give the same
    // vectors, or indexes built before it would mix two vector spaces.
    // Run by hand (downloads the model once, about 330 MB):
    //   US_MODEL_DIR=/tmp/m US_VECTORS=/tmp/v.json cargo test --lib neural_vectors -- --ignored
    // The first run writes the reference, a run after the upgrade compares.
    #[cfg(feature = "semantic")]
    #[test]
    #[ignore]
    fn neural_vectors_match_the_reference() {
        let (Some(dir), Some(file)) = (std::env::var_os("US_MODEL_DIR"), std::env::var_os("US_VECTORS")) else {
            return;
        };
        let model = neural::NeuralEmbedder::load(std::path::Path::new(&dir), true).unwrap();
        let texts = ["Acme Corp webhook ingestion pipeline", "Bestellungen aus dem Onlineshop übernehmen", "Globex Retail weekly review"].map(String::from);
        let now: Vec<Vec<f32>> = model.embed_batch(&texts);
        let file = std::path::Path::new(&file);
        if !file.exists() {
            std::fs::write(file, serde_json::to_vec(&now).unwrap()).unwrap();
            return;
        }
        let before: Vec<Vec<f32>> = serde_json::from_slice(&std::fs::read(file).unwrap()).unwrap();
        for (a, b) in before.iter().zip(&now) {
            assert_eq!(a.len(), b.len(), "dimensions changed");
            let cos: f32 = a.iter().zip(b).map(|(x, y)| x * y).sum::<f32>() / (a.iter().map(|x| x * x).sum::<f32>().sqrt() * b.iter().map(|x| x * x).sum::<f32>().sqrt());
            assert!(cos > 0.999, "vectors differ: cosine {cos}");
        }
    }
}
