//! --- content ---
//! AI-native board actions that run on the device: cluster stickies by topic,
//! turn a board into a spec, a backlog or a Markdown note, and summarise it.
//!
//! * **Clustering** uses the on-device embedding model (EmbeddingGemma) when
//!   it is installed, else a lexical method: TF-IDF vectors over the sticky
//!   texts and spherical k-means (cosine) with k chosen by the silhouette.
//!   Labels always come from the terms most characteristic of a cluster
//!   (mean TF-IDF inside minus outside), shown in their most frequent spelling.
//! * **Notes** (spec, backlog, checklist, summary, markdown) are planned
//!   first; a dry run lists every file that would be written. The real run
//!   writes the notes and stores a link on each source sticky (`links`).
//! * Agents reach both through the MCP tools `cluster_board` and
//!   `board_to_notes`; the app through Tauri commands. Writes go through
//!   `Vault::agent_write`, so they are journaled, logged and undoable.
//!
//! Everything here is deterministic: the same board gives the same plan.

use std::collections::{BTreeMap, HashMap, HashSet};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use super::canvas::{Canvas, CanvasNode, CanvasNodeKind};
use super::embedding::{self, Embedder};
use super::error::{CoreError, CoreResult};
use super::node::{Frontmatter, Node, NodeType};
use super::vault::{TaskInput, Vault};

// ---------------------------------------------------------------------------
// Board reading helpers

/// A prompt sticky from a template (faded example text, not content).
pub fn is_prompt(n: &CanvasNode) -> bool {
    n.extra.get("prompt").and_then(Value::as_bool) == Some(true)
}

fn text_of(n: &CanvasNode) -> Option<String> {
    let t = match n.kind {
        CanvasNodeKind::Group => n.label.clone(),
        _ => n.text.clone(),
    }?;
    let t = t.trim().to_string();
    (!t.is_empty()).then_some(t)
}

pub(super) fn is_content_sticky(n: &CanvasNode) -> bool {
    n.kind == CanvasNodeKind::Sticky && !is_prompt(n) && text_of(n).is_some() && n.extra.get("hidden").and_then(Value::as_bool) != Some(true)
}

fn centre(n: &CanvasNode) -> (f64, f64) {
    (n.x + n.width / 2.0, n.y + n.height / 2.0)
}

fn inside(frame: &CanvasNode, n: &CanvasNode) -> bool {
    let (cx, cy) = centre(n);
    cx >= frame.x && cx <= frame.x + frame.width && cy >= frame.y && cy <= frame.y + frame.height
}

/// The smallest frame whose box holds the centre of `n`.
pub fn frame_of<'a>(c: &'a Canvas, n: &CanvasNode) -> Option<&'a CanvasNode> {
    c.nodes
        .iter()
        .filter(|f| f.kind == CanvasNodeKind::Group && f.id != n.id && inside(f, n) && f.width * f.height > n.width * n.height)
        .min_by(|a, b| (a.width * a.height).total_cmp(&(b.width * b.height)))
}

/// Frames in reading order (rows top to bottom, then left to right).
fn frames_in_order(c: &Canvas) -> Vec<&CanvasNode> {
    let mut f: Vec<&CanvasNode> = c.nodes.iter().filter(|n| n.kind == CanvasNodeKind::Group).collect();
    f.sort_by(|a, b| if (a.y - b.y).abs() < 120.0 { a.x.total_cmp(&b.x) } else { a.y.total_cmp(&b.y) });
    f
}

fn reading_order(a: &CanvasNode, b: &CanvasNode) -> std::cmp::Ordering {
    if (a.y - b.y).abs() < a.height.min(b.height) / 2.0 {
        a.x.total_cmp(&b.x)
    } else {
        a.y.total_cmp(&b.y)
    }
}

fn votes(n: &CanvasNode) -> u32 {
    n.votes.unwrap_or(0)
}

fn reactions(n: &CanvasNode) -> BTreeMap<String, usize> {
    n.extra
        .get("reactions")
        .and_then(Value::as_object)
        .map(|o| o.iter().map(|(k, v)| (k.clone(), v.as_array().map_or(0, Vec::len))).filter(|(_, c)| *c > 0).collect())
        .unwrap_or_default()
}

/// Stickies addressed by `targets` (ids, or frames meaning the stickies in
/// them); all content stickies when `targets` is empty.
pub fn target_stickies<'a>(c: &'a Canvas, targets: &[String]) -> CoreResult<Vec<&'a CanvasNode>> {
    if targets.is_empty() {
        return Ok(c.nodes.iter().filter(|n| is_content_sticky(n)).collect());
    }
    let mut out: Vec<&CanvasNode> = Vec::new();
    let mut seen = HashSet::new();
    for t in targets {
        let n = c
            .nodes
            .iter()
            .find(|n| &n.id == t)
            .or_else(|| c.nodes.iter().find(|n| text_of(n).is_some_and(|x| x.eq_ignore_ascii_case(t.trim()))))
            .ok_or_else(|| CoreError::NotFound(format!("board item `{t}`")))?;
        if n.kind == CanvasNodeKind::Group {
            for m in c.nodes.iter().filter(|m| m.id != n.id && is_content_sticky(m) && frame_of(c, m).is_some_and(|f| f.id == n.id || inside(n, m))) {
                if seen.insert(m.id.clone()) {
                    out.push(m);
                }
            }
        } else if is_content_sticky(n) && seen.insert(n.id.clone()) {
            out.push(n);
        }
    }
    Ok(out)
}

// ---------------------------------------------------------------------------
// Lexical vectors (TF-IDF)

const EXTRA_STOP: &[&str] = &[
    "we", "they", "them", "their", "there", "what", "when", "which", "who", "how", "why", "would", "could", "should", "need", "want", "more", "less", "very",
    "really", "just", "also", "get", "got", "make", "lot", "much", "many", "some", "any", "one", "two", "too", "than", "then", "out", "about", "over", "only",
    "user", "customer", "people", "thing", "way", "think", "feel", "like", "good", "bad", "better", "new", "use", "der", "die", "das", "und", "ist", "nicht",
    "mit", "ein", "eine", "zu", "von", "für", "auf", "den", "dem", "sich", "auch", "wir", "es", "im", "bei", "noch", "mehr", "sehr",
];

fn terms(text: &str) -> Vec<(String, String)> {
    // (stem, surface)
    text.split(|c: char| !c.is_alphanumeric())
        .filter(|t| t.chars().count() >= 3 && !t.chars().all(|c| c.is_ascii_digit()))
        .map(|t| t.to_lowercase())
        .filter(|t| !EXTRA_STOP.contains(&t.as_str()))
        .filter_map(|t| {
            let stem = embedding::tokenize(&t).into_iter().next()?;
            (!EXTRA_STOP.contains(&stem.as_str())).then_some((stem, t))
        })
        .collect()
}

pub struct Tfidf {
    pub vocab: Vec<String>,
    /// Normalised dense vectors, one per text.
    pub vecs: Vec<Vec<f32>>,
    /// Most frequent spelling of each stem.
    pub surface: HashMap<String, String>,
}

pub fn tfidf(texts: &[String]) -> Tfidf {
    let docs: Vec<Vec<(String, String)>> = texts.iter().map(|t| terms(t)).collect();
    let mut df: BTreeMap<String, usize> = BTreeMap::new();
    let mut spell: HashMap<String, HashMap<String, usize>> = HashMap::new();
    for d in &docs {
        let mut seen = HashSet::new();
        for (s, w) in d {
            *spell.entry(s.clone()).or_default().entry(w.clone()).or_default() += 1;
            if seen.insert(s.clone()) {
                *df.entry(s.clone()).or_default() += 1;
            }
        }
    }
    let n = texts.len().max(1) as f32;
    // Terms in a single sticky cannot join two stickies; terms in nearly all say nothing.
    let vocab: Vec<String> = df.iter().filter(|(_, c)| **c >= 2 && (**c as f32) < if n < 10.0 { n } else { n * 0.6 }).map(|(t, _)| t.clone()).collect();
    let pos: HashMap<&str, usize> = vocab.iter().enumerate().map(|(i, t)| (t.as_str(), i)).collect();
    let vecs = docs
        .iter()
        .map(|d| {
            let mut v = vec![0f32; vocab.len()];
            for (s, _) in d {
                if let Some(&i) = pos.get(s.as_str()) {
                    v[i] += 1.0;
                }
            }
            for (i, x) in v.iter_mut().enumerate() {
                if *x > 0.0 {
                    let idf = (n / df[&vocab[i]] as f32).ln() + 1.0;
                    *x = (1.0 + x.ln()) * idf;
                }
            }
            embedding::normalize(&mut v);
            v
        })
        .collect();
    let surface = spell
        .into_iter()
        .map(|(s, m)| {
            let best = m.into_iter().max_by(|a, b| a.1.cmp(&b.1).then(b.0.cmp(&a.0))).map(|(w, _)| w).unwrap_or_else(|| s.clone());
            (s, best)
        })
        .collect();
    Tfidf { vocab, vecs, surface }
}

// ---------------------------------------------------------------------------
// Spherical k-means with silhouette-chosen k

fn dot(a: &[f32], b: &[f32]) -> f32 {
    embedding::cosine(a, b)
}

/// Small deterministic generator (no extra dependency, same result every run).
struct Lcg(u64);
impl Lcg {
    fn next(&mut self) -> f64 {
        self.0 = self.0.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
        ((self.0 >> 11) as f64) / ((1u64 << 53) as f64)
    }
}

fn kmeans_once(vecs: &[Vec<f32>], k: usize, seed: u64) -> (Vec<usize>, f32) {
    let n = vecs.len();
    let dim = vecs[0].len();
    let mut rng = Lcg(seed);
    // k-means++ seeding on cosine distance.
    let mut centres: Vec<Vec<f32>> = vec![vecs[(rng.next() * n as f64) as usize % n].clone()];
    while centres.len() < k {
        let d: Vec<f64> = vecs.iter().map(|v| centres.iter().map(|c| (1.0 - dot(v, c)).max(0.0) as f64).fold(f64::MAX, f64::min).powi(2)).collect();
        let total: f64 = d.iter().sum();
        if total <= 0.0 {
            break;
        }
        let mut r = rng.next() * total;
        let mut pick = n - 1;
        for (i, x) in d.iter().enumerate() {
            r -= x;
            if r <= 0.0 {
                pick = i;
                break;
            }
        }
        centres.push(vecs[pick].clone());
    }
    let k = centres.len();
    let mut assign = vec![0usize; n];
    for _ in 0..40 {
        let mut changed = false;
        for (i, v) in vecs.iter().enumerate() {
            let best = (0..k).max_by(|&a, &b| dot(v, &centres[a]).total_cmp(&dot(v, &centres[b])).then(b.cmp(&a))).unwrap_or(0);
            if assign[i] != best {
                assign[i] = best;
                changed = true;
            }
        }
        for (c, centre) in centres.iter_mut().enumerate() {
            let mut m = vec![0f32; dim];
            let mut count = 0;
            for (i, v) in vecs.iter().enumerate().filter(|(i, _)| assign[*i] == c) {
                let _ = i;
                for (x, y) in m.iter_mut().zip(v) {
                    *x += y;
                }
                count += 1;
            }
            if count > 0 {
                embedding::normalize(&mut m);
                *centre = m;
            }
        }
        if !changed {
            break;
        }
    }
    let cohesion: f32 = vecs.iter().enumerate().map(|(i, v)| dot(v, &centres[assign[i]])).sum();
    (assign, cohesion)
}

fn kmeans(vecs: &[Vec<f32>], k: usize) -> Vec<usize> {
    (0..4u64).map(|s| kmeans_once(vecs, k, 0x5eed + s * 7919)).max_by(|a, b| a.1.total_cmp(&b.1)).map(|r| r.0).unwrap_or_default()
}

/// Mean silhouette (cosine distance) of an assignment; `sim` is the
/// pairwise similarity matrix (computed once for every k).
pub fn silhouette(sim: &[Vec<f32>], assign: &[usize], k: usize) -> f32 {
    let n = sim.len();
    if k < 2 || n < 3 {
        return 0.0;
    }
    let mut sum = 0.0;
    let mut dist = vec![0f32; k];
    let mut cnt = vec![0usize; k];
    for i in 0..n {
        dist.iter_mut().for_each(|d| *d = 0.0);
        cnt.iter_mut().for_each(|c| *c = 0);
        for j in 0..n {
            if i != j {
                dist[assign[j]] += 1.0 - sim[i][j];
                cnt[assign[j]] += 1;
            }
        }
        let own = assign[i];
        if cnt[own] == 0 {
            continue;
        }
        let a = dist[own] / cnt[own] as f32;
        let b = (0..k).filter(|&c| c != own && cnt[c] > 0).map(|c| dist[c] / cnt[c] as f32).fold(f32::MAX, f32::min);
        if b == f32::MAX {
            continue;
        }
        sum += (b - a) / a.max(b).max(1e-6);
    }
    sum / n as f32
}

/// Assign every vector to one of `k` groups (k chosen when `None`).
pub fn cluster_vectors(vecs: &[Vec<f32>], k: Option<usize>) -> (usize, Vec<usize>) {
    let n = vecs.len();
    if n == 0 {
        return (0, vec![]);
    }
    if vecs[0].is_empty() || n < 3 {
        return (1, vec![0; n]);
    }
    if let Some(k) = k {
        let k = k.clamp(1, n);
        return (k, kmeans(vecs, k));
    }
    let kmax = (n / 3).clamp(2, 10);
    let sim: Vec<Vec<f32>> = vecs.iter().map(|a| vecs.iter().map(|b| dot(a, b)).collect()).collect();
    let mut best = (2, kmeans(vecs, 2), f32::MIN);
    for k in 2..=kmax {
        let a = kmeans(vecs, k);
        let s = silhouette(&sim, &a, k);
        if s > best.2 + 0.005 {
            best = (k, a, s);
        }
    }
    (best.0, best.1)
}

// ---------------------------------------------------------------------------
// Cluster plan

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ClusterGroup {
    pub label: String,
    /// Most characteristic terms (why these stickies belong together).
    pub terms: Vec<String>,
    pub members: Vec<String>,
    /// Id of the frame this group becomes.
    pub frame: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Move {
    pub id: String,
    pub x: f64,
    pub y: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ClusterPlan {
    /// `semantic (<model>)` or `lexical (TF-IDF + k-means)`.
    pub method: String,
    pub groups: Vec<ClusterGroup>,
    /// Frames to add (in front of the board's nodes so they stay behind).
    pub frames: Vec<CanvasNode>,
    pub moves: Vec<Move>,
    /// Stickies without words to cluster on (left where they are).
    pub skipped: Vec<String>,
    pub millis: u64,
}

/// Cluster labels: the two or three terms whose mean weight in the group
/// exceeds their mean weight elsewhere by the most.
fn labels(t: &Tfidf, assign: &[usize], k: usize) -> Vec<Vec<String>> {
    (0..k)
        .map(|c| {
            let inn: Vec<usize> = (0..assign.len()).filter(|&i| assign[i] == c).collect();
            let out: Vec<usize> = (0..assign.len()).filter(|&i| assign[i] != c).collect();
            let mean = |ids: &[usize], j: usize| if ids.is_empty() { 0.0 } else { ids.iter().map(|&i| t.vecs[i][j]).sum::<f32>() / ids.len() as f32 };
            let mut scored: Vec<(f32, usize)> = (0..t.vocab.len()).map(|j| (mean(&inn, j) - mean(&out, j), j)).filter(|(s, _)| *s > 0.0).collect();
            scored.sort_by(|a, b| b.0.total_cmp(&a.0).then(a.1.cmp(&b.1)));
            scored.iter().take(3).map(|(_, j)| t.surface.get(&t.vocab[*j]).cloned().unwrap_or_else(|| t.vocab[*j].clone())).collect()
        })
        .collect()
}

fn cap(s: &str) -> String {
    let mut c = s.chars();
    c.next().map(|f| f.to_uppercase().collect::<String>() + c.as_str()).unwrap_or_default()
}

const GAP: f64 = 24.0;
const PAD: f64 = 32.0;
const FRAME_GAP: f64 = 96.0;

fn overlaps(a: (f64, f64, f64, f64), n: &CanvasNode) -> bool {
    a.0 < n.x + n.width && n.x < a.0 + a.2 && a.1 < n.y + n.height && n.y < a.1 + a.3
}

/// Plan clusters for the stickies in `targets` (all stickies when empty).
/// `embedder` is used when given (the on-device model); else TF-IDF.
pub fn cluster_plan(c: &Canvas, targets: &[String], k: Option<usize>, embedder: Option<&dyn Embedder>) -> CoreResult<ClusterPlan> {
    let started = std::time::Instant::now();
    let stickies = target_stickies(c, targets)?;
    let texts: Vec<String> = stickies.iter().map(|n| text_of(n).unwrap_or_default()).collect();
    let t = tfidf(&texts);
    let (method, vecs) = match embedder {
        Some(e) => (format!("semantic ({})", e.name()), e.embed_batch(&texts)),
        None => ("lexical (TF-IDF + k-means)".to_string(), t.vecs.clone()),
    };
    // Stickies with no shared term (lexical) are left out instead of forming noise.
    let (keep, skipped): (Vec<usize>, Vec<usize>) = (0..stickies.len()).partition(|&i| vecs[i].iter().any(|x| *x != 0.0));
    if keep.len() < 2 {
        return Err(CoreError::Invalid("clustering needs at least two stickies with text that share words".into()));
    }
    let kv: Vec<Vec<f32>> = keep.iter().map(|&i| vecs[i].clone()).collect();
    let (kk, a) = cluster_vectors(&kv, k);
    let mut assign = vec![usize::MAX; stickies.len()];
    for (p, &i) in keep.iter().enumerate() {
        assign[i] = a[p];
    }
    let tl = Tfidf { vocab: t.vocab.clone(), vecs: keep.iter().map(|&i| t.vecs[i].clone()).collect(), surface: t.surface.clone() };
    let terms_by = labels(&tl, &a, kk);
    // Groups, largest first; members in their current reading order.
    let mut groups: Vec<(Vec<&CanvasNode>, Vec<String>)> = (0..kk)
        .map(|g| {
            let mut m: Vec<&CanvasNode> = (0..stickies.len()).filter(|&i| assign[i] == g).map(|i| stickies[i]).collect();
            m.sort_by(|a, b| reading_order(a, b));
            (m, terms_by[g].clone())
        })
        .filter(|(m, _)| !m.is_empty())
        .collect();
    groups.sort_by(|a, b| b.0.len().cmp(&a.0.len()).then(a.1.cmp(&b.1)));
    // Layout: frames in rows, each a grid of its stickies.
    let members: HashSet<&str> = groups.iter().flat_map(|g| g.0.iter().map(|n| n.id.as_str())).collect();
    let sel: Vec<&CanvasNode> = groups.iter().flat_map(|g| g.0.iter().copied()).collect();
    let ox = sel.iter().map(|n| n.x).fold(f64::MAX, f64::min);
    let oy = sel.iter().map(|n| n.y).fold(f64::MAX, f64::min);
    let per_row = (groups.len() as f64).sqrt().ceil().max(1.0) as usize;
    let mut sizes = Vec::new();
    for (m, _) in &groups {
        let cw = m.iter().map(|n| n.width).fold(0.0, f64::max);
        let ch = m.iter().map(|n| n.height).fold(0.0, f64::max);
        let cols = (m.len() as f64).sqrt().ceil().clamp(1.0, 6.0) as usize;
        let rows = m.len().div_ceil(cols);
        sizes.push((cols, cw, ch, PAD * 2.0 + cols as f64 * cw + (cols - 1) as f64 * GAP, PAD * 2.0 + rows as f64 * ch + (rows - 1) as f64 * GAP));
    }
    let place = |ox: f64, oy: f64| -> Vec<(f64, f64)> {
        let mut out = Vec::new();
        let (mut x, mut y, mut row_h) = (ox, oy, 0.0f64);
        for (i, s) in sizes.iter().enumerate() {
            if i > 0 && i % per_row == 0 {
                x = ox;
                y += row_h + FRAME_GAP;
                row_h = 0.0;
            }
            out.push((x, y));
            x += s.3 + FRAME_GAP;
            row_h = row_h.max(s.4);
        }
        out
    };
    let snap = |v: f64| (v / 8.0).round() * 8.0;
    let mut spots = place(snap(ox), snap(oy));
    let others: Vec<&CanvasNode> = c.nodes.iter().filter(|n| !members.contains(n.id.as_str()) && n.kind != CanvasNodeKind::Group).collect();
    let clash = |spots: &[(f64, f64)]| spots.iter().zip(&sizes).any(|(p, s)| others.iter().any(|o| overlaps((p.0, p.1 - 40.0, s.3, s.4 + 40.0), o)));
    if clash(&spots) {
        // Into free space right of the board.
        let right = c.nodes.iter().map(|n| n.x + n.width).fold(f64::MIN, f64::max);
        let top = c.nodes.iter().map(|n| n.y).fold(f64::MAX, f64::min);
        spots = place(snap(right + 160.0), snap(top));
    }
    let mut taken: HashSet<String> = c.nodes.iter().map(|n| n.id.clone()).collect();
    let mut frames = Vec::new();
    let mut moves = Vec::new();
    let mut out_groups = Vec::new();
    for (gi, ((m, terms), (fx, fy))) in groups.iter().zip(&spots).enumerate() {
        let (cols, cw, ch, w, h) = sizes[gi];
        let mut id = format!("cluster-{}", gi + 1);
        let mut n = 1;
        while taken.contains(&id) {
            n += 1;
            id = format!("cluster-{}-{n}", gi + 1);
        }
        taken.insert(id.clone());
        let label = if terms.is_empty() { format!("Group {}", gi + 1) } else { terms.iter().take(2).map(|s| cap(s)).collect::<Vec<_>>().join(" · ") };
        let mut extra = BTreeMap::new();
        extra.insert("cluster".to_string(), json!({ "terms": terms, "method": method }));
        frames.push(CanvasNode {
            id: id.clone(),
            kind: CanvasNodeKind::Group,
            x: *fx,
            y: *fy,
            width: w,
            height: h,
            text: None,
            file: None,
            subpath: None,
            url: None,
            label: Some(label.clone()),
            color: None,
            shape: None,
            node_ref: None,
            author: None,
            votes: None,
            tags: vec![],
            cells: vec![],
            icon: None,
            extra,
        });
        for (i, s) in m.iter().enumerate() {
            let (col, row) = (i % cols, i / cols);
            moves.push(Move { id: s.id.clone(), x: fx + PAD + col as f64 * (cw + GAP), y: fy + PAD + row as f64 * (ch + GAP) });
        }
        out_groups.push(ClusterGroup { label, terms: terms.clone(), members: m.iter().map(|n| n.id.clone()).collect(), frame: id });
    }
    Ok(ClusterPlan {
        method,
        groups: out_groups,
        frames,
        moves,
        skipped: skipped.iter().map(|&i| stickies[i].id.clone()).collect(),
        millis: started.elapsed().as_millis() as u64,
    })
}

/// The board with a plan applied: frames behind everything, stickies moved.
pub fn apply_cluster_plan(c: &Canvas, plan: &ClusterPlan) -> Canvas {
    let mut out = c.clone();
    let pos: HashMap<&str, (f64, f64)> = plan.moves.iter().map(|m| (m.id.as_str(), (m.x, m.y))).collect();
    for n in out.nodes.iter_mut() {
        if let Some((x, y)) = pos.get(n.id.as_str()) {
            n.x = *x;
            n.y = *y;
        }
    }
    let mut nodes = plan.frames.clone();
    nodes.extend(out.nodes);
    out.nodes = nodes;
    out
}

// ---------------------------------------------------------------------------
// Board → notes

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ClusterInput {
    pub canvas: String,
    #[serde(default)]
    pub targets: Vec<String>,
    pub k: Option<usize>,
    /// `auto` (default: the on-device model when installed), `lexical` or `semantic`.
    pub method: Option<String>,
    #[serde(default)]
    pub dry_run: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ClusterResult {
    pub path: String,
    pub dry_run: bool,
    pub plan: ClusterPlan,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct BoardNotesInput {
    pub canvas: String,
    /// `spec`, `backlog` (one task per sticky), `checklist` (one note of
    /// `- [ ]` lines), `summary` or `markdown`.
    pub kind: String,
    #[serde(default)]
    pub targets: Vec<String>,
    pub title: Option<String>,
    pub folder: Option<String>,
    #[serde(default)]
    pub dry_run: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PlannedNote {
    pub path: String,
    pub title: String,
    /// Source sticky (backlog).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct BoardNotesResult {
    pub kind: String,
    pub board: String,
    pub dry_run: bool,
    /// The files written (or that would be written).
    pub created: Vec<PlannedNote>,
    /// Stickies that get a link to what was made from them.
    pub linked: usize,
    /// Body of a single note (spec, checklist, summary, markdown).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub markdown: Option<String>,
}

fn one_line(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// A task title from a sticky: first line, no characters file names dislike.
fn task_title(s: &str) -> String {
    let first = s.lines().map(str::trim).find(|l| !l.is_empty()).unwrap_or("Untitled");
    let clean: String = first.chars().map(|c| if "/\\:*?\"<>|#^[]".contains(c) { ' ' } else { c }).collect();
    let clean = one_line(&clean);
    if clean.chars().count() > 80 {
        format!("{}…", clean.chars().take(79).collect::<String>().trim_end())
    } else if clean.is_empty() {
        "Untitled".into()
    } else {
        clean
    }
}

fn item_line(n: &CanvasNode) -> String {
    let mut s = one_line(&text_of(n).unwrap_or_default());
    let v = votes(n);
    if v > 0 {
        s.push_str(&format!(" ({v} vote{})", if v == 1 { "" } else { "s" }));
    }
    s
}

/// Spec: one section per frame in reading order, items by votes then position.
pub fn spec_markdown(c: &Canvas, board_title: &str) -> String {
    let mut out = format!("# {board_title} · spec\n\nWritten from the board [[{board_title}]]. Each section is a frame of the board; items are ordered by votes, then by where they sit.\n");
    let mut placed = HashSet::new();
    let items = |f: Option<&CanvasNode>| -> Vec<&CanvasNode> {
        let mut v: Vec<&CanvasNode> = c
            .nodes
            .iter()
            .filter(|n| matches!(n.kind, CanvasNodeKind::Sticky | CanvasNodeKind::Text | CanvasNodeKind::Shape) && !is_prompt(n) && text_of(n).is_some())
            .filter(|n| frame_of(c, n).map(|x| x.id.as_str()) == f.map(|x| x.id.as_str()))
            .collect();
        v.sort_by(|a, b| votes(b).cmp(&votes(a)).then(reading_order(a, b)));
        v
    };
    for f in frames_in_order(c) {
        let its = items(Some(f));
        out.push_str(&format!("\n## {}\n\n", one_line(&text_of(f).unwrap_or_else(|| "Frame".into()))));
        if its.is_empty() {
            out.push_str("_Nothing here yet._\n");
        }
        for n in its {
            placed.insert(n.id.clone());
            out.push_str(&format!("- {}\n", item_line(n)));
        }
    }
    let rest = items(None);
    if !rest.is_empty() {
        out.push_str("\n## Other items\n\n");
        for n in rest {
            out.push_str(&format!("- {}\n", item_line(n)));
        }
    }
    let byid: HashMap<&str, &CanvasNode> = c.nodes.iter().map(|n| (n.id.as_str(), n)).collect();
    let flows: Vec<String> = c
        .edges
        .iter()
        .filter_map(|e| {
            let a = text_of(byid.get(e.from_node.as_str())?)?;
            let b = text_of(byid.get(e.to_node.as_str())?)?;
            Some(format!("- {} → {}{}", one_line(&a), one_line(&b), e.label.as_deref().map(|l| format!(" ({l})")).unwrap_or_default()))
        })
        .collect();
    if !flows.is_empty() {
        out.push_str("\n## Connections\n\n");
        out.push_str(&flows.join("\n"));
        out.push('\n');
    }
    out
}

/// A deterministic extractive summary: themes, top votes, reactions,
/// decisions, open questions and open comments.
pub fn summary_markdown(c: &Canvas, board_title: &str) -> String {
    let stickies: Vec<&CanvasNode> = c.nodes.iter().filter(|n| is_content_sticky(n)).collect();
    let mut out = format!("# {board_title} · summary\n\nAn extractive summary of the board [[{board_title}]]: {} stickies in {} frames.\n", stickies.len(), c.nodes.iter().filter(|n| n.kind == CanvasNodeKind::Group).count());
    // Themes: frames with their size and characteristic terms.
    let frames = frames_in_order(c);
    if !frames.is_empty() {
        out.push_str("\n## Themes\n\n");
        let texts: Vec<String> = frames.iter().map(|f| stickies.iter().filter(|s| frame_of(c, s).is_some_and(|x| x.id == f.id)).filter_map(|s| text_of(s)).collect::<Vec<_>>().join("\n")).collect();
        let t = tfidf(&texts);
        let assign: Vec<usize> = (0..frames.len()).collect();
        let terms = labels(&t, &assign, frames.len());
        for (i, f) in frames.iter().enumerate() {
            let count = stickies.iter().filter(|s| frame_of(c, s).is_some_and(|x| x.id == f.id)).count();
            let tt = f.extra.get("cluster").and_then(|v| v.get("terms")).and_then(Value::as_array).map(|a| a.iter().filter_map(Value::as_str).map(str::to_string).collect::<Vec<_>>()).unwrap_or_else(|| terms[i].clone());
            out.push_str(&format!("- **{}** · {count} {}{}\n", one_line(&text_of(f).unwrap_or_else(|| "Frame".into())), if count == 1 { "sticky" } else { "stickies" }, if tt.is_empty() { String::new() } else { format!(" · {}", tt.join(", ")) }));
        }
    }
    let mut top: Vec<&&CanvasNode> = stickies.iter().filter(|n| votes(n) > 0).collect();
    top.sort_by(|a, b| votes(b).cmp(&votes(a)).then(reading_order(a, b)));
    if !top.is_empty() {
        out.push_str("\n## Top voted\n\n");
        for n in top.iter().take(5) {
            out.push_str(&format!("1. {}\n", item_line(n)));
        }
    }
    let mut reacted: Vec<(&&CanvasNode, usize)> = stickies.iter().map(|n| (n, reactions(n).values().sum::<usize>())).filter(|(_, r)| *r > 0).collect();
    reacted.sort_by(|a, b| b.1.cmp(&a.1).then(reading_order(a.0, b.0)));
    if !reacted.is_empty() {
        out.push_str("\n## Most reactions\n\n");
        for (n, r) in reacted.iter().take(5) {
            out.push_str(&format!("- {} ({r} reaction{})\n", one_line(&text_of(n).unwrap_or_default()), if *r == 1 { "" } else { "s" }));
        }
    }
    // Decisions: decision shapes, items tagged `decision`, and stickies marked ✓ or important.
    let decisions: Vec<&CanvasNode> = c
        .nodes
        .iter()
        .filter(|n| !is_prompt(n) && text_of(n).is_some())
        .filter(|n| {
            (n.kind == CanvasNodeKind::Shape && n.shape.as_deref() == Some("decision"))
                || n.tags.iter().any(|t| t.trim_start_matches('#').eq_ignore_ascii_case("decision"))
                || frame_of(c, n).and_then(text_of).is_some_and(|l| l.to_lowercase().contains("decision"))
                || (n.kind == CanvasNodeKind::Sticky && (reactions(n).contains_key("check") || reactions(n).contains_key("important")))
        })
        .collect();
    if !decisions.is_empty() {
        out.push_str("\n## Decisions\n\n");
        for n in decisions {
            out.push_str(&format!("- {}\n", one_line(&text_of(n).unwrap_or_default())));
        }
    }
    let questions: Vec<&&CanvasNode> = stickies.iter().filter(|n| text_of(n).is_some_and(|t| t.trim_end().ends_with('?')) || reactions(n).contains_key("question")).collect();
    if !questions.is_empty() {
        out.push_str("\n## Open questions\n\n");
        for n in questions {
            out.push_str(&format!("- {}\n", one_line(&text_of(n).unwrap_or_default())));
        }
    }
    let open: Vec<String> = c
        .extra
        .get("comments")
        .and_then(Value::as_array)
        .map(|a| a.iter().filter(|t| t.get("resolved").and_then(Value::as_bool) != Some(true)).filter_map(|t| Some(format!("- {}: {}", t.get("author")?.as_str()?, one_line(t.get("text")?.as_str()?)))).collect())
        .unwrap_or_default();
    if !open.is_empty() {
        out.push_str("\n## Open comments\n\n");
        out.push_str(&open.join("\n"));
        out.push('\n');
    }
    out
}

pub(super) fn add_link(n: &mut CanvasNode, link: Value) {
    let list = n.extra.entry("links".to_string()).or_insert_with(|| json!([]));
    if let Some(a) = list.as_array_mut() {
        if !a.contains(&link) {
            a.push(link);
        }
    } else {
        *list = json!([link]);
    }
}

impl Vault {
    fn board_embedder(&self, method: Option<&str>) -> CoreResult<Option<std::sync::Arc<dyn Embedder>>> {
        let e = self.index.embedder_handle();
        let neural = e.name() != embedding::HashingEmbedder.name();
        match method.unwrap_or("auto") {
            "lexical" => Ok(None),
            "semantic" if !neural => Err(CoreError::Invalid("the on-device embedding model is not installed (Settings → Agents → semantic search); use method `lexical` or `auto`".into())),
            "semantic" | "auto" => Ok(neural.then_some(e)),
            other => Err(CoreError::Invalid(format!("unknown method `{other}`; use auto, lexical or semantic"))),
        }
    }

    /// Cluster stickies into labelled frames (dry run: the plan only).
    pub fn board_cluster(&self, input: &ClusterInput) -> CoreResult<(ClusterResult, String)> {
        let b = self.board(&input.canvas)?;
        super::board::writable_board(&b.path)?;
        let e = self.board_embedder(input.method.as_deref())?;
        let plan = cluster_plan(&b.canvas, &input.targets, input.k, e.as_deref())?;
        let title = b.canvas.title.clone().unwrap_or_else(|| b.path.clone());
        let summary = format!(
            "Clustered {} stickies on “{title}” into {} frames: {}",
            plan.moves.len(),
            plan.groups.len(),
            plan.groups.iter().map(|g| g.label.as_str()).collect::<Vec<_>>().join(", ")
        );
        if input.dry_run {
            return Ok((ClusterResult { path: b.path, dry_run: true, plan }, summary));
        }
        let next = apply_cluster_plan(&b.canvas, &plan);
        let saved = self.save_board(&b.path, &next)?;
        Ok((ClusterResult { path: saved.path, dry_run: false, plan }, summary))
    }

    /// The extractive summary of a board (Markdown, nothing written).
    pub fn board_summary(&self, reference: &str) -> CoreResult<String> {
        let b = self.board(reference)?;
        let title = b.canvas.title.clone().unwrap_or_else(|| b.path.clone());
        Ok(summary_markdown(&b.canvas, &title))
    }

    pub(super) fn note_path(&self, client: Option<&str>, title: &str, folder: Option<&str>, taken: &HashSet<String>) -> CoreResult<String> {
        let mut rel = self.conventional_path("note", client, title, folder)?;
        let mut n = 1;
        while taken.contains(&rel) {
            n += 1;
            rel = self.conventional_path("note", client, &format!("{title} {n}"), folder)?;
        }
        Ok(rel)
    }

    /// Spec, backlog, checklist, summary or Markdown note from a board.
    pub fn board_to_notes(&self, input: &BoardNotesInput) -> CoreResult<(BoardNotesResult, String)> {
        let b = self.board(&input.canvas)?;
        let title = b.canvas.title.clone().unwrap_or_else(|| b.path.clone());
        let client = b.canvas.client.clone();
        let folder = input.folder.as_deref().map(|f| f.trim_matches('/')).filter(|f| !f.is_empty());
        if let Some(f) = folder {
            if f.split('/').any(|s| s == ".." || s.starts_with('.')) {
                return Err(CoreError::Invalid(format!("folder `{f}` is not allowed")));
            }
        }
        let kind = input.kind.trim().to_lowercase();
        let mut canvas = b.canvas.clone();
        let mut created = Vec::new();
        let mut linked = 0;
        let mut markdown = None;
        let mut taken = HashSet::new();
        match kind.as_str() {
            "backlog" => {
                let stickies: Vec<CanvasNode> = target_stickies(&b.canvas, &input.targets)?.into_iter().cloned().collect();
                if stickies.is_empty() {
                    return Err(CoreError::Invalid("no stickies with text to turn into tasks".into()));
                }
                for s in &stickies {
                    let text = text_of(s).unwrap_or_default();
                    let t = task_title(&text);
                    let area = frame_of(&b.canvas, s).and_then(text_of).map(|f| format!(" · {}", one_line(&f))).unwrap_or_default();
                    let body = format!("# {t}\n\nFrom the board [[{title}]]{area} (sticky `{}`).\n\n> {}\n", s.id, text.lines().collect::<Vec<_>>().join("\n> "));
                    let task = TaskInput {
                        title: Some(t.clone()),
                        client: client.clone(),
                        folder: folder.map(str::to_string),
                        tags: Some(vec!["board".into()]),
                        body: Some(body),
                        ..Default::default()
                    };
                    let (first, _, node) = self.plan_task(task)?;
                    // Two stickies with the same first line: number the second file.
                    let mut rel = first.clone();
                    let mut n = 1;
                    while taken.contains(&rel) || (n > 1 && self.abs_path(&rel)?.exists()) {
                        n += 1;
                        rel = format!("{}-{n}.md", first.trim_end_matches(".md"));
                    }
                    taken.insert(rel.clone());
                    if !input.dry_run {
                        let id = self.write_node(&rel, &node)?;
                        if let Some(m) = canvas.nodes.iter_mut().find(|m| m.id == s.id) {
                            add_link(m, json!({"kind": "task", "id": id, "path": rel}));
                        }
                    }
                    linked += 1;
                    created.push(PlannedNote { path: rel, title: t, source: Some(s.id.clone()) });
                }
            }
            "checklist" | "spec" | "summary" | "markdown" => {
                let label = match kind.as_str() {
                    "checklist" => "backlog",
                    k => k,
                };
                let note_title = input.title.clone().filter(|t| !t.trim().is_empty()).unwrap_or_else(|| format!("{title} {label}"));
                let mut sources = Vec::new();
                let body = match kind.as_str() {
                    "checklist" => {
                        let stickies = target_stickies(&b.canvas, &input.targets)?;
                        if stickies.is_empty() {
                            return Err(CoreError::Invalid("no stickies with text to turn into tasks".into()));
                        }
                        let mut s = format!("# {note_title}\n\nFrom the board [[{title}]].\n\n");
                        for n in stickies {
                            s.push_str(&format!("- [ ] {}\n", one_line(&text_of(n).unwrap_or_default())));
                            sources.push(n.id.clone());
                        }
                        s
                    }
                    "spec" => spec_markdown(&b.canvas, &title).replacen(&format!("# {title} · spec"), &format!("# {note_title}"), 1),
                    "summary" => summary_markdown(&b.canvas, &title).replacen(&format!("# {title} · summary"), &format!("# {note_title}"), 1),
                    _ => format!("# {note_title}\n\nThe board [[{title}]] as agents read it.\n\n{}", b.topology.markdown),
                };
                let rel = self.note_path(client.as_deref(), &note_title, folder, &taken)?;
                if !input.dry_run {
                    let mut fm = Frontmatter::new(note_title.clone(), NodeType::Note);
                    self.conventions().write_client(&mut fm, client.as_deref());
                    fm.tags = vec!["board".into(), label.to_string()];
                    let id = self.write_node(&rel, &Node::new(fm, body.clone()))?;
                    for sid in &sources {
                        if let Some(m) = canvas.nodes.iter_mut().find(|m| &m.id == sid) {
                            add_link(m, json!({"kind": label, "id": id, "path": rel}));
                        }
                    }
                }
                linked = sources.len();
                created.push(PlannedNote { path: rel, title: note_title, source: None });
                markdown = Some(body);
            }
            other => return Err(CoreError::Invalid(format!("unknown kind `{other}`; use spec, backlog, checklist, summary or markdown"))),
        }
        if !input.dry_run && linked > 0 {
            self.save_board(&b.path, &canvas)?;
        }
        let summary = match kind.as_str() {
            "backlog" => format!("Made {} tasks from the board “{title}”", created.len()),
            _ => format!("Wrote the {kind} of the board “{title}” to {}", created.first().map(|c| c.path.as_str()).unwrap_or("")),
        };
        Ok((BoardNotesResult { kind, board: b.path, dry_run: input.dry_run, created, linked, markdown }, summary))
    }

    // -----------------------------------------------------------------------
    // User board templates: `templates/boards/*.canvas.json`

    /// Save a board (or part of one) as a template the picker offers.
    /// `meta` holds name, category, purpose, minutes, group and steps.
    pub fn save_board_template(&self, meta: &Value, canvas: &Canvas) -> CoreResult<(String, String)> {
        let name = meta.get("name").and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()).ok_or_else(|| CoreError::Invalid("a template needs a `name`".into()))?;
        if canvas.nodes.is_empty() {
            return Err(CoreError::Invalid("the template has no items".into()));
        }
        let path = self.unique_path(TEMPLATE_DIR, name, super::board::CANVAS_EXT)?;
        let mut c = canvas.clone();
        c.title = Some(name.to_string());
        c.id = Some(format!("template-{}", &uuid::Uuid::new_v4().simple().to_string()[..10]));
        // Votes, reactions, comments and authors are the session's, not the template's.
        c.extra.remove("comments");
        c.extra.remove("workshops");
        for n in c.nodes.iter_mut() {
            n.votes = None;
            n.author = None;
            n.extra.remove("reactions");
            n.extra.remove("links");
        }
        c.extra.insert("template".into(), meta.clone());
        let text = super::canvas::serialize_canvas(&c)?;
        self.write_file(&path, &text)?;
        Ok((path.clone(), format!("Saved the board template “{name}” as {path}")))
    }

    /// Templates saved in the vault (meta + nodes + edges).
    pub fn board_templates(&self) -> Vec<Value> {
        let Ok(dir) = self.abs_path(TEMPLATE_DIR) else { return vec![] };
        let Ok(rd) = std::fs::read_dir(&dir) else { return vec![] };
        let mut out: Vec<Value> = rd
            .filter_map(Result::ok)
            .filter(|e| e.file_name().to_string_lossy().ends_with(super::board::CANVAS_EXT))
            .filter_map(|e| {
                let text = std::fs::read_to_string(e.path()).ok()?;
                let c = super::canvas::parse_canvas(&text).ok()?;
                let rel = format!("{TEMPLATE_DIR}/{}", e.file_name().to_string_lossy());
                Some(json!({ "path": rel, "meta": c.extra.get("template").cloned().unwrap_or(json!({"name": c.title})), "nodes": c.nodes, "edges": c.edges }))
            })
            .collect();
        out.sort_by(|a, b| a["path"].as_str().cmp(&b["path"].as_str()));
        out
    }
}

/// Folder of user board templates (indexed like boards; the Canvas screen hides them).
pub const TEMPLATE_DIR: &str = "templates/boards";

// ---------------------------------------------------------------------------

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    pub fn sticky(id: &str, text: &str, x: f64, y: f64) -> CanvasNode {
        serde_json::from_value(json!({"id": id, "type": "sticky", "text": text, "x": x, "y": y, "width": 200, "height": 200})).unwrap()
    }

    pub const TOPICS: [&[&str]; 5] = [
        &["price", "invoice", "discount", "subscription", "billing", "refund", "pricing", "payment"],
        &["onboarding", "signup", "tutorial", "welcome", "setup", "walkthrough", "registration", "checklist"],
        &["slow", "loading", "latency", "speed", "lag", "crash", "memory", "timeout"],
        &["support", "ticket", "chat", "response", "helpdesk", "hotline", "escalation", "answer"],
        &["mobile", "android", "iphone", "tablet", "offline", "push", "notification", "touch"],
    ];
    const FILLER: &[&str] = &["customers", "really", "want", "better", "need", "more", "users", "think", "should", "team", "often", "today", "week"];

    /// 200 stickies, 40 per topic, each mixing 2–3 topic words with filler.
    pub fn fixture() -> (Canvas, Vec<usize>) {
        let mut rng = Lcg(42);
        let mut nodes = Vec::new();
        let mut truth = Vec::new();
        for i in 0..200 {
            let t = i % 5;
            let mut words: Vec<&str> = Vec::new();
            let topical = 2 + (rng.next() * 2.0) as usize;
            for _ in 0..topical {
                words.push(TOPICS[t][(rng.next() * 8.0) as usize % 8]);
            }
            for _ in 0..(2 + (rng.next() * 3.0) as usize) {
                words.push(FILLER[(rng.next() * FILLER.len() as f64) as usize % FILLER.len()]);
            }
            // Shuffle a little.
            let len = words.len();
            words.rotate_left((rng.next() * len as f64) as usize % len);
            nodes.push(sticky(&format!("s{i}"), &words.join(" "), (i % 20) as f64 * 220.0, (i / 20) as f64 * 220.0));
            truth.push(t);
        }
        (Canvas { version: "1.0".into(), title: Some("Feedback wall".into()), nodes, ..Default::default() }, truth)
    }

    pub fn purity(plan: &ClusterPlan, truth: &[usize]) -> f64 {
        let mut right = 0;
        let mut total = 0;
        for g in &plan.groups {
            let mut count = [0usize; 5];
            for m in &g.members {
                count[truth[m[1..].parse::<usize>().unwrap()]] += 1;
            }
            right += count.iter().max().unwrap();
            total += g.members.len();
        }
        right as f64 / total as f64
    }

    #[test]
    fn lexical_clustering_finds_the_five_topics_fast() {
        let (c, truth) = fixture();
        let started = std::time::Instant::now();
        let plan = cluster_plan(&c, &[], None, None).unwrap();
        let ms = started.elapsed().as_millis();
        let p = purity(&plan, &truth);
        eprintln!("clusters={} purity={p:.3} ms={ms} labels={:?}", plan.groups.len(), plan.groups.iter().map(|g| &g.label).collect::<Vec<_>>());
        assert!(p >= 0.8, "purity {p}");
        // The budget is for release builds; unoptimised test builds on shared
        // CI runners take about twice as long (Windows CI: 1 053 ms).
        let budget = if cfg!(debug_assertions) { 3000 } else { 1000 };
        assert!(ms < budget, "{ms} ms");
        assert_eq!(plan.groups.len(), 5);
        assert_eq!(plan.moves.len(), 200);
        // Labels use the topic words, spelled as on the stickies.
        for g in &plan.groups {
            assert!(TOPICS.iter().any(|t| g.terms.iter().take(2).all(|w| t.contains(&w.as_str()))), "{:?}", g.terms);
        }
    }

    #[test]
    fn clustering_is_deterministic_and_lays_out_without_overlap() {
        let (c, _) = fixture();
        let a = cluster_plan(&c, &[], Some(5), None).unwrap();
        let b = cluster_plan(&c, &[], Some(5), None).unwrap();
        assert_eq!(a.groups, b.groups);
        let next = apply_cluster_plan(&c, &a);
        let stickies: Vec<&CanvasNode> = next.nodes.iter().filter(|n| n.kind == CanvasNodeKind::Sticky).collect();
        for (i, x) in stickies.iter().enumerate() {
            for y in &stickies[i + 1..] {
                assert!(!overlaps((x.x, x.y, x.width, x.height), y), "{} overlaps {}", x.id, y.id);
            }
            // Each sticky sits in the frame of its group.
            let f = frame_of(&next, x).expect("in a frame");
            let g = a.groups.iter().find(|g| g.frame == f.id).unwrap();
            assert!(g.members.contains(&x.id));
        }
        let frames: Vec<&CanvasNode> = next.nodes.iter().filter(|n| n.kind == CanvasNodeKind::Group).collect();
        for (i, x) in frames.iter().enumerate() {
            for y in &frames[i + 1..] {
                assert!(!overlaps((x.x, x.y, x.width, x.height), y));
            }
        }
        // The plan round-trips through the canvas format.
        super::super::canvas::parse_canvas(&super::super::canvas::serialize_canvas(&next).unwrap()).unwrap();
    }

    #[test]
    fn prompts_and_targets() {
        let mut c = fixture().0;
        c.nodes[0].extra.insert("prompt".into(), json!(true));
        assert_eq!(target_stickies(&c, &[]).unwrap().len(), 199);
        assert_eq!(target_stickies(&c, &["s1".into(), "s2".into()]).unwrap().len(), 2);
        assert!(target_stickies(&c, &["nope".into()]).is_err());
        assert_eq!(task_title("Fix the /login: page?\nmore"), "Fix the login page");
        assert!(task_title(&"x".repeat(200)).chars().count() <= 80);
    }

    #[test]
    fn spec_and_summary_follow_frames_votes_and_marks() {
        let mut c: Canvas = serde_json::from_value(json!({"version": "1.0", "title": "Kickoff", "nodes": [
            {"id": "f1", "type": "group", "label": "Goals", "x": 0, "y": 0, "width": 600, "height": 400},
            {"id": "f2", "type": "group", "label": "Decisions", "x": 700, "y": 0, "width": 600, "height": 400},
            {"id": "a", "type": "sticky", "text": "Ship the beta", "x": 20, "y": 40, "width": 200, "height": 200, "votes": 1},
            {"id": "b", "type": "sticky", "text": "Grow revenue", "x": 300, "y": 40, "width": 200, "height": 200, "votes": 4},
            {"id": "p", "type": "sticky", "text": "e.g. a goal", "x": 20, "y": 300, "width": 80, "height": 80, "prompt": true},
            {"id": "d", "type": "sticky", "text": "Use Postgres", "x": 720, "y": 40, "width": 200, "height": 200},
            {"id": "q", "type": "sticky", "text": "Who owns billing?", "x": 1400, "y": 40, "width": 200, "height": 200, "reactions": {"+1": ["Ana", "Ben"]}}
        ], "edges": [{"id": "e", "fromNode": "a", "toNode": "b", "label": "enables"}]})).unwrap();
        let spec = spec_markdown(&c, "Kickoff");
        let goals = spec.find("## Goals").unwrap();
        assert!(spec[goals..].find("Grow revenue (4 votes)").unwrap() < spec[goals..].find("Ship the beta").unwrap());
        assert!(!spec.contains("e.g. a goal"));
        assert!(spec.contains("## Other items\n\n- Who owns billing?"));
        assert!(spec.contains("Ship the beta → Grow revenue (enables)"));
        c.nodes.retain(|n| n.id != "e");
        let s = summary_markdown(&c, "Kickoff");
        assert!(s.contains("## Top voted\n\n1. Grow revenue (4 votes)"));
        assert!(s.contains("## Decisions\n\n- Use Postgres"));
        assert!(s.contains("## Open questions\n\n- Who owns billing?"));
        assert!(s.contains("## Most reactions"));
    }

    fn vault_with_board(n: usize) -> (tempfile::TempDir, std::sync::Arc<Vault>, String) {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::open_ephemeral(dir.path()).unwrap();
        v.full_scan().unwrap();
        let b = v.create_board("Retro Nordlicht", "boards", Some("Nordlicht")).unwrap();
        let mut c = b.canvas.clone();
        for i in 0..n {
            c.nodes.push(sticky(&format!("s{i}"), &format!("Action item {i}: {} {}", TOPICS[i % 2][0], TOPICS[i % 2][1 + i % 3]), (i % 5) as f64 * 240.0, (i / 5) as f64 * 240.0));
        }
        v.save_board(&b.path, &c).unwrap();
        (dir, v, b.path)
    }

    #[test]
    fn backlog_dry_run_then_real_then_undo() {
        let (_d, v, path) = vault_with_board(20);
        let input = BoardNotesInput { canvas: path.clone(), kind: "backlog".into(), targets: vec![], title: None, folder: None, dry_run: true };
        let (dry, action) = v.agent_write("board_to_notes", Some("test"), || v.board_to_notes(&input)).unwrap();
        assert!(action.is_none(), "a dry run writes and logs nothing");
        assert_eq!(dry.created.len(), 20);
        let paths: HashSet<&str> = dry.created.iter().map(|c| c.path.as_str()).collect();
        assert_eq!(paths.len(), 20, "unique paths");
        for c in &dry.created {
            assert!(!v.abs_path(&c.path).unwrap().exists());
        }
        let real = BoardNotesInput { dry_run: false, ..input };
        let (r, action) = v.agent_write("board_to_notes", Some("test"), || v.board_to_notes(&real)).unwrap();
        let action = action.expect("logged");
        assert_eq!(r.created.len(), 20);
        assert_eq!(dry.created.iter().map(|c| &c.path).collect::<Vec<_>>(), r.created.iter().map(|c| &c.path).collect::<Vec<_>>(), "the dry run listed exactly what was made");
        for c in &r.created {
            let text = std::fs::read_to_string(v.abs_path(&c.path).unwrap()).unwrap();
            assert!(text.contains("type: task") && text.contains("[[Retro Nordlicht]]"), "{text}");
        }
        let board = v.board(&path).unwrap();
        let linked = board.canvas.nodes.iter().filter(|n| n.extra.contains_key("links")).count();
        assert_eq!(linked, 20, "every sticky links to its task");
        assert_eq!(action.files.len(), 21);
        v.undo_agent_action(&action.id, false).unwrap();
        for c in &r.created {
            assert!(!v.abs_path(&c.path).unwrap().exists(), "{} removed by undo", c.path);
        }
        let board = v.board(&path).unwrap();
        assert!(board.canvas.nodes.iter().all(|n| !n.extra.contains_key("links")), "the board is back as it was");
    }

    #[test]
    fn spec_checklist_and_cluster_through_the_log() {
        let (_d, v, path) = vault_with_board(6);
        let spec = BoardNotesInput { canvas: path.clone(), kind: "spec".into(), targets: vec![], title: None, folder: Some("notes".into()), dry_run: false };
        let (r, a) = v.agent_write("board_to_notes", None, || v.board_to_notes(&spec)).unwrap();
        assert_eq!(r.created[0].path, "notes/retro-nordlicht-spec.md");
        assert!(a.is_some());
        let check = BoardNotesInput { kind: "checklist".into(), targets: vec!["s0".into(), "s1".into()], ..spec.clone() };
        let (r, _) = v.agent_write("board_to_notes", None, || v.board_to_notes(&check)).unwrap();
        assert_eq!(r.markdown.unwrap().matches("- [ ]").count(), 2);
        assert_eq!(r.linked, 2);
        let bad = BoardNotesInput { folder: Some("../out".into()), ..spec };
        assert!(v.board_to_notes(&bad).is_err());
        let ci = ClusterInput { canvas: path.clone(), targets: vec![], k: Some(2), method: Some("lexical".into()), dry_run: false };
        let before = v.board(&path).unwrap().canvas;
        let (r, a) = v.agent_write("cluster_board", None, || v.board_cluster(&ci)).unwrap();
        assert_eq!(r.plan.groups.iter().map(|g| g.members.len()).sum::<usize>(), 6);
        assert_eq!(v.board(&path).unwrap().canvas.nodes.iter().filter(|n| n.kind == CanvasNodeKind::Group).count(), r.plan.groups.len());
        v.undo_agent_action(&a.unwrap().id, false).unwrap();
        assert_eq!(v.board(&path).unwrap().canvas.nodes.len(), before.nodes.len());
    }

    #[test]
    fn user_templates_round_trip() {
        let (_d, v, path) = vault_with_board(3);
        let mut c = v.board(&path).unwrap().canvas;
        c.nodes[0].votes = Some(3);
        let (p, _) = v.save_board_template(&json!({"name": "Our retro", "category": "Retrospective", "minutes": 30}), &c).unwrap();
        assert_eq!(p, "templates/boards/our-retro.canvas.json");
        let list = v.board_templates();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0]["meta"]["category"], "Retrospective");
        assert!(list[0]["nodes"][0].get("votes").is_none());
        assert!(v.save_board_template(&json!({}), &c).is_err());
    }
}
