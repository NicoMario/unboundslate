//! Local, dependency-free text embeddings.
//!
//! Phase 1 ships a deterministic feature-hashing embedding (unigrams +
//! bigrams, signed hashing, sub-linear TF, L2 normalized). It runs fully
//! offline, needs no model download and is good at "find notes about the
//! same things" queries. The `Embedder` trait lets a neural model (e.g. a
//! local ONNX sentence-transformer) replace it without touching the index.

pub const DIMENSIONS: usize = 384;

pub trait Embedder: Send + Sync {
    fn embed(&self, text: &str) -> Vec<f32>;
    fn name(&self) -> &'static str;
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
    b.chunks_exact(4).map(|c| f32::from_le_bytes([c[0], c[1], c[2], c[3]])).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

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
}
