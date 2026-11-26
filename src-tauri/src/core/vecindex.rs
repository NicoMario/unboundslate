//! In-memory ternary signatures of every passage vector (performance).
//!
//! Semantic search used to compute the cosine distance of the query to every
//! passage in SQLite and sort all of them (1.3 s at 25k notes, spilling the
//! sorter to disk). Now each passage vector is reduced to two bitmaps (the
//! dimensions where it is positive and where it is negative) plus its mean
//! absolute component. A query scores every passage against these, keeps the
//! best passages of the best notes, and only those are re-ranked with the
//! exact vectors from SQLite. A passage costs 2 bits per dimension plus a few
//! bytes (about 110 bytes for 384 dimensions, ~30 MB at 25,000 notes).

use std::collections::{HashMap, HashSet};

/// Number of 64-bit words of one bitmap for `dims` dimensions.
pub fn words_for(dims: usize) -> usize {
    dims.div_ceil(64)
}

/// Ternary signature of a vector: `words` words of "positive" bits followed
/// by `words` words of "negative" bits (zero components set neither), and the
/// mean absolute value of the non-zero components.
#[derive(Debug, Clone, PartialEq)]
pub struct Signature {
    pub bits: Vec<u64>,
    pub scale: f32,
}

pub fn signature(v: &[f32]) -> Signature {
    let words = words_for(v.len());
    let mut bits = vec![0u64; words * 2];
    let (mut sum, mut nnz) = (0f32, 0usize);
    for (d, x) in v.iter().enumerate() {
        if *x > 0.0 {
            bits[d / 64] |= 1 << (d % 64);
        } else if *x < 0.0 {
            bits[words + d / 64] |= 1 << (d % 64);
        }
        if *x != 0.0 {
            sum += x.abs();
            nnz += 1;
        }
    }
    Signature { bits, scale: if nnz == 0 { 0.0 } else { sum / nnz as f32 } }
}

pub fn sig_to_blob(sig: &Signature) -> Vec<u8> {
    let mut b: Vec<u8> = sig.bits.iter().flat_map(|w| w.to_le_bytes()).collect();
    b.extend_from_slice(&sig.scale.to_le_bytes());
    b
}

pub fn sig_from_blob(b: &[u8]) -> Signature {
    let n = b.len() / 8 * 8;
    let bits = b[..n].chunks_exact(8).map(|c| u64::from_le_bytes([c[0], c[1], c[2], c[3], c[4], c[5], c[6], c[7]])).collect();
    let scale = b.get(n..n + 4).map_or(1.0, |s| f32::from_le_bytes([s[0], s[1], s[2], s[3]]));
    Signature { bits, scale }
}

/// Passage vectors are stored as int8 with one f32 scale (a quarter of the
/// f32 size); exact re-ranking dequantizes them.
pub fn q8_to_blob(v: &[f32]) -> Vec<u8> {
    let max = v.iter().fold(0f32, |m, x| m.max(x.abs()));
    let scale = if max == 0.0 { 1.0 } else { max / 127.0 };
    let mut b: Vec<u8> = v.iter().map(|x| ((x / scale).round().clamp(-127.0, 127.0) as i8) as u8).collect();
    b.extend_from_slice(&scale.to_le_bytes());
    b
}

pub fn q8_from_blob(b: &[u8]) -> Vec<f32> {
    if b.len() < 4 {
        return Vec::new();
    }
    let (q, s) = b.split_at(b.len() - 4);
    let scale = f32::from_le_bytes([s[0], s[1], s[2], s[3]]);
    q.iter().map(|x| (*x as i8) as f32 * scale).collect()
}

/// How a query is compared with the signatures.
enum Query {
    /// Few non-zero dimensions (word hashing): exact query weights × the passage's signs.
    Sparse(Vec<(usize, u64, f32)>),
    /// Dense vectors (neural models): agreeing minus disagreeing signs.
    Dense(Vec<u64>),
}

impl Query {
    fn new(q: &[f32], words: usize) -> Self {
        let nnz = q.iter().filter(|x| **x != 0.0).count();
        // Very short queries: exact query weights (cheap with few dimensions).
        // Otherwise sign agreement with popcounts, ~10x faster per passage.
        if nnz <= 16 {
            Query::Sparse(q.iter().enumerate().filter(|(_, x)| **x != 0.0).map(|(d, x)| (d / 64, 1u64 << (d % 64), *x)).collect())
        } else {
            let mut s = signature(q).bits;
            s.resize(words * 2, 0);
            Query::Dense(s)
        }
    }

    #[inline]
    fn score(&self, s: &[u64], words: usize) -> f32 {
        let (sp, sn) = s.split_at(words);
        match self {
            Query::Sparse(dims) => {
                let mut acc = 0f32;
                for (w, m, x) in dims {
                    if sp[*w] & m != 0 {
                        acc += x;
                    } else if sn[*w] & m != 0 {
                        acc -= x;
                    }
                }
                acc
            }
            Query::Dense(q) => {
                let (qp, qn) = q.split_at(words);
                let mut agree = 0u32;
                let mut disagree = 0u32;
                for w in 0..words {
                    agree += (qp[w] & sp[w]).count_ones() + (qn[w] & sn[w]).count_ones();
                    disagree += (qp[w] & sn[w]).count_ones() + (qn[w] & sp[w]).count_ones();
                }
                agree as f32 - disagree as f32
            }
        }
    }
}

/// Signatures of all passages embedded with one model.
pub struct VecCache {
    pub model: String,
    words: usize,
    bits: Vec<u64>,
    scale: Vec<f32>,
    rowid: Vec<i64>,
    node: Vec<u32>,
    alive: Vec<bool>,
    node_ids: Vec<String>,
    node_idx: HashMap<String, u32>,
    node_slots: Vec<Vec<u32>>,
    dead: usize,
}

impl VecCache {
    pub fn new(model: &str, words: usize) -> Self {
        Self {
            model: model.to_string(),
            words,
            bits: Vec::new(),
            scale: Vec::new(),
            rowid: Vec::new(),
            node: Vec::new(),
            alive: Vec::new(),
            node_ids: Vec::new(),
            node_idx: HashMap::new(),
            node_slots: Vec::new(),
            dead: 0,
        }
    }

    pub fn words(&self) -> usize {
        self.words
    }

    pub fn len(&self) -> usize {
        self.rowid.len() - self.dead
    }

    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }

    /// Most of the slots are deleted: rebuild from the database instead.
    pub fn needs_compaction(&self) -> bool {
        self.dead > 50_000 && self.dead * 2 > self.rowid.len()
    }

    fn node_index(&mut self, id: &str) -> u32 {
        if let Some(i) = self.node_idx.get(id) {
            return *i;
        }
        let i = self.node_ids.len() as u32;
        self.node_ids.push(id.to_string());
        self.node_idx.insert(id.to_string(), i);
        self.node_slots.push(Vec::new());
        i
    }

    pub fn remove_node(&mut self, id: &str) {
        let Some(&n) = self.node_idx.get(id) else { return };
        for s in std::mem::take(&mut self.node_slots[n as usize]) {
            if self.alive[s as usize] {
                self.alive[s as usize] = false;
                self.dead += 1;
            }
        }
    }

    /// Add the passage `rowid` of `node_id`, or replace its signature.
    pub fn upsert(&mut self, node_id: &str, rowid: i64, sig: &Signature) {
        if self.words == 0 && self.rowid.is_empty() {
            self.words = sig.bits.len() / 2;
        }
        if sig.bits.len() != self.words * 2 || self.words == 0 {
            return;
        }
        let n = self.node_index(node_id);
        let w2 = self.words * 2;
        if let Some(&s) = self.node_slots[n as usize].iter().find(|s| self.rowid[**s as usize] == rowid) {
            self.bits[s as usize * w2..(s as usize + 1) * w2].copy_from_slice(&sig.bits);
            self.scale[s as usize] = sig.scale;
            return;
        }
        let s = self.rowid.len() as u32;
        self.bits.extend_from_slice(&sig.bits);
        self.scale.push(sig.scale);
        self.rowid.push(rowid);
        self.node.push(n);
        self.alive.push(true);
        self.node_slots[n as usize].push(s);
    }

    /// Passages (chunk rowids) worth re-ranking exactly: the `per_node` best
    /// passages of the `max_nodes` notes whose best passage scores highest.
    /// `allowed` restricts the search to some node ids (filters).
    pub fn candidates(&self, q: &[f32], allowed: Option<&HashSet<String>>, per_node: usize, max_nodes: usize) -> Vec<i64> {
        if self.rowid.is_empty() || self.words == 0 || words_for(q.len()) != self.words {
            return Vec::new();
        }
        let query = Query::new(q, self.words);
        let mask: Option<Vec<bool>> = allowed.map(|a| self.node_ids.iter().map(|id| a.contains(id)).collect());
        let per_node = per_node.clamp(1, 4);
        let mut best: Vec<[(f32, u32); 4]> = vec![[(f32::NEG_INFINITY, 0); 4]; self.node_ids.len()];
        let w2 = self.words * 2;
        for s in 0..self.rowid.len() {
            if !self.alive[s] {
                continue;
            }
            let n = self.node[s] as usize;
            if let Some(m) = &mask {
                if !m[n] {
                    continue;
                }
            }
            let sc = query.score(&self.bits[s * w2..(s + 1) * w2], self.words) * self.scale[s];
            let b = &mut best[n];
            if sc > b[per_node - 1].0 {
                let mut i = per_node - 1;
                while i > 0 && b[i - 1].0 < sc {
                    b[i] = b[i - 1];
                    i -= 1;
                }
                b[i] = (sc, s as u32);
            }
        }
        let mut nodes: Vec<usize> = (0..best.len()).filter(|n| best[*n][0].0 > f32::NEG_INFINITY).collect();
        if nodes.len() > max_nodes {
            nodes.select_nth_unstable_by(max_nodes - 1, |a, b| best[*b][0].0.total_cmp(&best[*a][0].0));
            nodes.truncate(max_nodes);
        }
        nodes
            .iter()
            .flat_map(|n| best[*n][..per_node].iter().filter(|(sc, _)| *sc > f32::NEG_INFINITY).map(|(_, s)| self.rowid[*s as usize]))
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn signatures_rank_similar_vectors_first() {
        let a = [0.5f32, -0.5, 0.0, 0.7];
        let b = [0.4f32, -0.6, 0.1, 0.6];
        let c = [-0.5f32, 0.5, 0.0, -0.7];
        let mut cache = VecCache::new("m", 1);
        cache.upsert("a", 1, &signature(&b));
        cache.upsert("c", 2, &signature(&c));
        assert_eq!(cache.candidates(&a, None, 1, 1), vec![1]);
        cache.remove_node("a");
        assert_eq!(cache.candidates(&a, None, 1, 5), vec![2]);
        assert_eq!(sig_from_blob(&sig_to_blob(&signature(&a))), signature(&a));
        let back = q8_from_blob(&q8_to_blob(&a));
        assert!(back.iter().zip(&a).all(|(x, y)| (x - y).abs() < 0.01), "{back:?}");
        let only_c: HashSet<String> = ["c".to_string()].into();
        assert_eq!(cache.candidates(&a, Some(&only_c), 2, 5), vec![2]);
        // Dense queries (neural models) use sign agreement.
        let dense: Vec<f32> = (0..200).map(|i| if i % 2 == 0 { 0.1 } else { -0.1 }).collect();
        let mut d = VecCache::new("d", 0);
        d.upsert("x", 7, &signature(&dense));
        d.upsert("y", 8, &signature(&dense.iter().map(|v| -v).collect::<Vec<_>>()));
        assert_eq!(d.candidates(&dense, None, 1, 1), vec![7]);
    }
}
