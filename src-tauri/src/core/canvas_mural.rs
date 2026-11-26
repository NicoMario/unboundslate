//! Mural / Miro collaboration features on `.canvas.json` boards, stored as
//! open JSON Canvas extensions and described for agents:
//!
//! - **Comments**: a board-level `comments` list of threads. A thread has a
//!   `target` (node or connector id; none for a comment pinned to the board
//!   at `x`/`y`), `author`, `at` (local time), `text`, `resolved` and
//!   `replies` (`author`, `at`, `text`).
//! - **Reactions** on nodes: `reactions` maps a reaction (`+1`, `check`,
//!   `question`, `important`) to the people who reacted.
//! - **Rotation**: `rotation` in degrees, clockwise around the centre.
//! - **Groups** without a frame: nodes sharing a `group` id move and are
//!   selected together.
//!
//! The topology carries all of it (`groups`, `comments`, per node `rotation`,
//! `group`, `reactions`, `comments`), the Markdown description lists it, and
//! `edit_canvas` changes it through [`MuralOp`].

use std::collections::{BTreeMap, HashMap};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use super::canvas::{Canvas, CanvasNode, Topology};
use super::error::{CoreError, CoreResult};

/// The fixed reaction set: stored key and the glyph people see.
pub const REACTIONS: &[(&str, &str)] = &[("+1", "+1"), ("check", "✓"), ("question", "?"), ("important", "!")];

/// Map what an agent or a person typed (`+1`, `👍`, `✓`, `check`, `?`, ...) to a stored key.
pub fn reaction_key(input: &str) -> Option<&'static str> {
    let t = input.trim().to_ascii_lowercase();
    Some(match t.as_str() {
        "+1" | "plus" | "plus-one" | "plusone" | "like" | "agree" | "thumbsup" | "thumbs-up" | "👍" => "+1",
        "check" | "✓" | "✔" | "done" | "yes" | "ok" | "tick" => "check",
        "question" | "?" | "unclear" => "question",
        "important" | "!" | "exclamation" | "attention" => "important",
        _ => return None,
    })
}

pub fn reaction_glyph(key: &str) -> &str {
    REACTIONS.iter().find(|(k, _)| *k == key).map(|(_, g)| *g).unwrap_or(key)
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CommentReply {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub author: String,
    #[serde(default)]
    pub at: String,
    pub text: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Comment {
    pub id: String,
    /// Node or connector id; `None` for a comment pinned to the board.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub x: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub y: Option<f64>,
    #[serde(default)]
    pub author: String,
    #[serde(default)]
    pub at: String,
    pub text: String,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub resolved: bool,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub replies: Vec<CommentReply>,
}

/// A comment thread as agents read it in the topology.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TopologyComment {
    pub id: String,
    pub target: Option<String>,
    /// Label of the commented item (`None` for board comments).
    pub target_label: Option<String>,
    pub author: String,
    pub at: String,
    pub text: String,
    pub resolved: bool,
    pub replies: Vec<CommentReply>,
}

/// Items grouped without a frame.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TopologyGroup {
    pub id: String,
    pub label: String,
    pub members: Vec<String>,
}

pub fn comments(canvas: &Canvas) -> Vec<Comment> {
    canvas
        .extra
        .get("comments")
        .and_then(|v| v.as_array())
        .map(|a| a.iter().filter_map(|c| serde_json::from_value(c.clone()).ok()).collect())
        .unwrap_or_default()
}

pub fn set_comments(canvas: &mut Canvas, list: &[Comment]) {
    if list.is_empty() {
        canvas.extra.remove("comments");
    } else {
        canvas.extra.insert("comments".into(), serde_json::to_value(list).unwrap_or(Value::Null));
    }
}

/// Rotation in degrees (−180, 180], `None` when not rotated.
pub fn rotation(n: &CanvasNode) -> Option<f64> {
    let r = n.extra.get("rotation")?.as_f64()?;
    let mut r = r % 360.0;
    if r > 180.0 {
        r -= 360.0;
    }
    if r <= -180.0 {
        r += 360.0;
    }
    (r.abs() > 0.05).then(|| (r * 10.0).round() / 10.0)
}

pub fn group_of(n: &CanvasNode) -> Option<String> {
    n.extra.get("group").and_then(|v| v.as_str()).filter(|g| !g.is_empty()).map(str::to_string)
}

/// Reaction key → people who reacted.
pub fn reactions(n: &CanvasNode) -> BTreeMap<String, Vec<String>> {
    let Some(obj) = n.extra.get("reactions").and_then(|v| v.as_object()) else { return BTreeMap::new() };
    obj.iter()
        .filter_map(|(k, v)| {
            let who: Vec<String> = match v {
                Value::Array(a) => a.iter().filter_map(|x| x.as_str().map(str::to_string)).collect(),
                // A plain count is accepted too.
                Value::Number(c) => (0..c.as_u64().unwrap_or(0).min(999)).map(|_| String::new()).collect(),
                _ => vec![],
            };
            (!who.is_empty()).then(|| (k.clone(), who))
        })
        .collect()
}

pub fn reaction_counts(n: &CanvasNode) -> BTreeMap<String, u32> {
    reactions(n).into_iter().map(|(k, v)| (k, v.len() as u32)).collect()
}

/// "+1 ×2 (Alex, Ana), ? ×1" in the fixed order.
pub fn reactions_text(n: &CanvasNode) -> Option<String> {
    let r = reactions(n);
    if r.is_empty() {
        return None;
    }
    let mut keys: Vec<&String> = r.keys().collect();
    keys.sort_by_key(|k| REACTIONS.iter().position(|(x, _)| x == k).unwrap_or(99));
    let parts: Vec<String> = keys
        .into_iter()
        .map(|k| {
            let who: Vec<&str> = r[k].iter().map(String::as_str).filter(|w| !w.is_empty()).collect();
            let names = if who.is_empty() { String::new() } else { format!(" ({})", who.join(", ")) };
            format!("{} ×{}{names}", reaction_glyph(k), r[k].len())
        })
        .collect();
    Some(parts.join(", "))
}

/// Fill the Mural parts of a topology (called by `canvas::topology`).
pub fn enrich(canvas: &Canvas, topo: &mut Topology) {
    let label: HashMap<String, String> = topo.nodes.iter().map(|n| (n.id.clone(), n.label.clone())).collect();
    let mut groups: Vec<TopologyGroup> = Vec::new();
    for n in &topo.nodes {
        let Some(g) = &n.group else { continue };
        match groups.iter_mut().find(|x| &x.id == g) {
            Some(x) => x.members.push(n.id.clone()),
            None => groups.push(TopologyGroup { id: g.clone(), label: String::new(), members: vec![n.id.clone()] }),
        }
    }
    for g in &mut groups {
        let names: Vec<&str> = g.members.iter().filter_map(|m| label.get(m).map(String::as_str)).take(4).collect();
        let more = if g.members.len() > 4 { format!(" and {} more", g.members.len() - 4) } else { String::new() };
        g.label = format!("Group of {} items: {}{more}", g.members.len(), names.join(", "));
    }
    topo.groups = groups;

    let edge_label = |id: &str| -> Option<String> {
        let e = canvas.edges.iter().find(|e| e.id == id)?;
        let a = label.get(&e.from_node).cloned().unwrap_or_else(|| e.from_node.clone());
        let b = label.get(&e.to_node).cloned().unwrap_or_else(|| e.to_node.clone());
        Some(format!("connector {a} → {b}"))
    };
    let list = comments(canvas);
    let mut count: HashMap<&str, u32> = HashMap::new();
    for c in &list {
        if let Some(t) = c.target.as_deref() {
            *count.entry(t).or_default() += 1 + c.replies.len() as u32;
        }
    }
    for n in &mut topo.nodes {
        n.comments = count.get(n.id.as_str()).copied().unwrap_or(0);
    }
    topo.comments = list
        .iter()
        .map(|c| TopologyComment {
            id: c.id.clone(),
            target: c.target.clone(),
            target_label: c.target.as_deref().map(|t| {
                label
                    .get(t)
                    .cloned()
                    .or_else(|| canvas.nodes.iter().find(|n| n.id == t).and_then(|n| n.label.clone()))
                    .or_else(|| edge_label(t))
                    .unwrap_or_else(|| "a removed item".into())
            }),
            author: c.author.clone(),
            at: c.at.clone(),
            text: c.text.clone(),
            resolved: c.resolved,
            replies: c.replies.clone(),
        })
        .collect();
}

fn when(at: &str) -> String {
    // 2026-11-25T09:40:00 → 2026-11-25 09:40
    let t = at.replacen('T', " ", 1);
    t.get(..16).map(str::to_string).unwrap_or(t)
}

fn byline(author: &str, at: &str) -> String {
    match (author.trim(), at.trim()) {
        ("", "") => String::new(),
        (a, "") => format!(" — {a}"),
        ("", t) => format!(" — {}", when(t)),
        (a, t) => format!(" — {a}, {}", when(t)),
    }
}

/// Extra words for one item line: rotation, reactions, comment count.
pub fn item_suffix(node: &CanvasNode, comments: u32) -> String {
    let mut s = String::new();
    if let Some(r) = rotation(node) {
        s.push_str(&format!(" (rotated {r}°)"));
    }
    if let Some(r) = reactions_text(node) {
        s.push_str(&format!(" [reactions: {r}]"));
    }
    if comments > 0 {
        s.push_str(&format!(" — {comments} comment{}", if comments == 1 { "" } else { "s" }));
    }
    s
}

/// The "Groups" and "Comments" sections of the Markdown description.
pub fn markdown_sections(topo: &Topology) -> String {
    let mut out = String::new();
    if !topo.groups.is_empty() {
        out.push_str("\n## Groups\n\nItems grouped without a frame; they move and are selected together.\n\n");
        let label: HashMap<&str, &str> = topo.nodes.iter().map(|n| (n.id.as_str(), n.label.as_str())).collect();
        for g in &topo.groups {
            let names: Vec<&str> = g.members.iter().filter_map(|m| label.get(m.as_str()).copied()).collect();
            out.push_str(&format!("- Group of {} items: {}\n", g.members.len(), names.join(" · ")));
        }
    }
    if !topo.comments.is_empty() {
        let open = topo.comments.iter().filter(|c| !c.resolved).count();
        out.push_str(&format!("\n## Comments\n\n{open} open, {} resolved.\n\n", topo.comments.len() - open));
        let mut sorted: Vec<&TopologyComment> = topo.comments.iter().collect();
        sorted.sort_by_key(|c| c.resolved);
        for c in sorted {
            let on = match &c.target_label {
                Some(l) => format!("On “{l}”"),
                None => "On the board".into(),
            };
            let resolved = if c.resolved { " (resolved)" } else { "" };
            out.push_str(&format!("- {on}{}: {}{resolved}\n", byline(&c.author, &c.at), c.text.trim().replace('\n', " / ")));
            for r in &c.replies {
                out.push_str(&format!("  - Reply{}: {}\n", byline(&r.author, &r.at), r.text.trim().replace('\n', " / ")));
            }
        }
    }
    out
}

// ---------------------------------------------------------------------------
// edit_canvas operations

/// Operations of `edit_canvas` for comments, reactions, rotation and groups.
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum MuralOp {
    /// Start a comment thread on `target` (or on the board), or reply to one (`reply_to`).
    Comment {
        target: Option<String>,
        text: String,
        author: Option<String>,
        /// Comment id to reply to.
        reply_to: Option<String>,
        id: Option<String>,
        x: Option<f64>,
        y: Option<f64>,
    },
    /// Mark a thread resolved (default) or open again.
    ResolveComment { comment: String, resolved: Option<bool> },
    /// Add (or with `remove`, take back) a reaction on a node.
    React {
        target: String,
        reaction: String,
        author: Option<String>,
        #[serde(default)]
        remove: bool,
    },
    /// Group nodes without a frame.
    Group { targets: Vec<String>, id: Option<String> },
    /// Dissolve the group of `target` (a member or the group id).
    Ungroup { target: String },
    /// Set the rotation of a node in degrees (clockwise).
    Rotate { target: String, degrees: f64 },
}

fn local_now() -> String {
    chrono::Local::now().format("%Y-%m-%dT%H:%M:%S").to_string()
}

fn short_id(prefix: &str) -> String {
    format!("{prefix}-{}", &uuid::Uuid::new_v4().simple().to_string()[..8])
}

/// Apply one op. `find` resolves a node reference (id, own id, text) to its
/// index; `ids` maps the caller's own ids. Returns what changed in words.
pub fn apply(
    c: &mut Canvas,
    op: &MuralOp,
    find: &dyn Fn(&Canvas, &str) -> CoreResult<usize>,
    ids: &mut BTreeMap<String, String>,
    k: usize,
) -> CoreResult<&'static str> {
    match op {
        MuralOp::Comment { target, text, author, reply_to, id, x, y } => {
            if text.trim().is_empty() {
                return Err(CoreError::Invalid(format!("op {k}: a comment needs `text`")));
            }
            let author = author.clone().filter(|a| !a.trim().is_empty()).unwrap_or_else(|| "Agent".into());
            let mut list = comments(c);
            if let Some(parent) = reply_to {
                let pid = ids.get(parent).cloned().unwrap_or_else(|| parent.clone());
                let thread = list.iter_mut().find(|t| t.id == pid).ok_or_else(|| CoreError::NotFound(format!("comment `{parent}`")))?;
                let rid = short_id("reply");
                thread.replies.push(CommentReply { id: rid.clone(), author, at: local_now(), text: text.trim().to_string() });
                ids.insert(id.clone().unwrap_or_else(|| k.to_string()), rid);
                set_comments(c, &list);
                return Ok("commented");
            }
            let target_id = match target.as_deref().map(str::trim).filter(|t| !t.is_empty()) {
                Some(t) => {
                    let t2 = ids.get(t).cloned().unwrap_or_else(|| t.to_string());
                    if c.edges.iter().any(|e| e.id == t2) {
                        Some(t2)
                    } else {
                        Some(c.nodes[find(c, t)?].id.clone())
                    }
                }
                None => None,
            };
            let cid = id
                .as_deref()
                .map(super::canvas::sanitize_id)
                .filter(|w| !list.iter().any(|t| &t.id == w))
                .unwrap_or_else(|| short_id("comment"));
            ids.insert(id.clone().unwrap_or_else(|| k.to_string()), cid.clone());
            let (x, y) = if target_id.is_none() { (Some(x.unwrap_or(0.0)), Some(y.unwrap_or(0.0))) } else { (None, None) };
            list.push(Comment { id: cid, target: target_id, x, y, author, at: local_now(), text: text.trim().to_string(), resolved: false, replies: vec![] });
            set_comments(c, &list);
            Ok("commented")
        }
        MuralOp::ResolveComment { comment, resolved } => {
            let cid = ids.get(comment).cloned().unwrap_or_else(|| comment.clone());
            let mut list = comments(c);
            let t = list.iter_mut().find(|t| t.id == cid).ok_or_else(|| CoreError::NotFound(format!("comment `{comment}`")))?;
            t.resolved = resolved.unwrap_or(true);
            set_comments(c, &list);
            Ok("updated")
        }
        MuralOp::React { target, reaction, author, remove } => {
            let key = reaction_key(reaction).ok_or_else(|| {
                CoreError::Invalid(format!("op {k}: unknown reaction `{reaction}`; use one of +1, check, question, important"))
            })?;
            let i = find(c, target)?;
            let who = author.clone().filter(|a| !a.trim().is_empty()).unwrap_or_else(|| "Agent".into());
            let n = &mut c.nodes[i];
            let mut r = reactions(n);
            let list = r.entry(key.to_string()).or_default();
            if *remove {
                if let Some(p) = list.iter().position(|w| *w == who) {
                    list.remove(p);
                }
            } else if !list.contains(&who) {
                list.push(who);
            }
            r.retain(|_, v| !v.is_empty());
            if r.is_empty() {
                n.extra.remove("reactions");
            } else {
                n.extra.insert("reactions".into(), json!(r));
            }
            Ok("updated")
        }
        MuralOp::Group { targets, id } => {
            if targets.len() < 2 {
                return Err(CoreError::Invalid(format!("op {k}: a group needs at least two `targets`")));
            }
            let idx: Vec<usize> = targets.iter().map(|t| find(c, t)).collect::<CoreResult<_>>()?;
            let gid = id.clone().map(|g| super::canvas::sanitize_id(&g)).unwrap_or_else(|| short_id("group"));
            ids.insert(id.clone().unwrap_or_else(|| k.to_string()), gid.clone());
            for i in idx {
                c.nodes[i].extra.insert("group".into(), json!(gid));
            }
            Ok("updated")
        }
        MuralOp::Ungroup { target } => {
            let t = ids.get(target).cloned().unwrap_or_else(|| target.clone());
            let gid = if c.nodes.iter().any(|n| group_of(n).as_deref() == Some(t.as_str())) {
                t
            } else {
                let i = find(c, target)?;
                group_of(&c.nodes[i]).ok_or_else(|| CoreError::Invalid(format!("`{target}` is not in a group")))?
            };
            for n in &mut c.nodes {
                if group_of(n).as_deref() == Some(gid.as_str()) {
                    n.extra.remove("group");
                }
            }
            Ok("updated")
        }
        MuralOp::Rotate { target, degrees } => {
            let i = find(c, target)?;
            let n = &mut c.nodes[i];
            let d = degrees % 360.0;
            if d.abs() < 0.05 {
                n.extra.remove("rotation");
            } else {
                n.extra.insert("rotation".into(), json!((d * 10.0).round() / 10.0));
            }
            Ok("updated")
        }
    }
}

/// The `canvas.mural` part of `get_schema`.
pub fn schema() -> Value {
    json!({
        "comments": "board-level `comments`: threads {id, target (node or connector id; omit for a board comment at x/y), author, at, text, resolved, replies [{author, at, text}]}",
        "reactions": "node `reactions`: {\"+1\" | \"check\" | \"question\" | \"important\": [people]}, shown as +1 ✓ ? !",
        "rotation": "node `rotation`: degrees clockwise around the centre",
        "group": "node `group`: nodes with the same id are grouped (no frame); they move together",
        "ops": {
            "comment": "{op: comment, target?, text, author?, reply_to?} starts a thread on an item or the board, or replies",
            "resolve_comment": "{op: resolve_comment, comment, resolved?: true}",
            "react": "{op: react, target, reaction: +1|check|question|important, remove?: false}",
            "group": "{op: group, targets: [node, ...], id?}",
            "ungroup": "{op: ungroup, target: member or group id}",
            "rotate": "{op: rotate, target, degrees}"
        },
        "reading": "the Markdown description lists Groups and Comments sections and, per item, rotation, reactions and comment count"
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::canvas::{parse_canvas, topology};

    const BOARD: &str = r##"{
      "title": "Retro",
      "nodes": [
        {"id":"a","type":"sticky","text":"Fast deploys","x":0,"y":0,"width":200,"height":140,"reactions":{"+1":["Alex","Ana"],"question":["Ben"]},"group":"g1"},
        {"id":"b","type":"sticky","text":"Flaky tests","x":240,"y":0,"width":200,"height":140,"group":"g1","rotation":-15},
        {"id":"c","type":"shape","shape":"decision","text":"Ship?","x":600,"y":0,"width":160,"height":100,"rotation":390}
      ],
      "edges": [{"id":"e1","fromNode":"a","toNode":"c"}],
      "comments": [
        {"id":"k1","target":"a","author":"Alex","at":"2026-11-25T09:40:00","text":"Can we measure this?","replies":[{"id":"r1","author":"Ana","at":"2026-11-25T09:45:00","text":"Yes, with DORA metrics."}]},
        {"id":"k2","x":10,"y":400,"author":"Ben","at":"2026-11-25T10:00:00","text":"Board looks good","resolved":true},
        {"id":"k3","target":"e1","author":"Ana","at":"2026-11-25T10:01:00","text":"Why this arrow?"}
      ]
    }"##;

    #[test]
    fn topology_carries_comments_reactions_groups_and_rotation() {
        let c = parse_canvas(BOARD).unwrap();
        let t = topology(&c, &|_| None);
        let a = t.nodes.iter().find(|n| n.id == "a").unwrap();
        assert_eq!(a.reactions.get("+1"), Some(&2));
        assert_eq!(a.comments, 2, "thread plus reply");
        assert_eq!(a.group.as_deref(), Some("g1"));
        let b = t.nodes.iter().find(|n| n.id == "b").unwrap();
        assert_eq!(b.rotation, Some(-15.0));
        assert_eq!(t.nodes.iter().find(|n| n.id == "c").unwrap().rotation, Some(30.0), "390° is 30°");
        assert_eq!(t.groups.len(), 1);
        assert_eq!(t.groups[0].members, vec!["a", "b"]);
        assert!(t.groups[0].label.starts_with("Group of 2 items: Fast deploys, Flaky tests"));
        assert_eq!(t.comments.len(), 3);
        assert_eq!(t.comments[0].target_label.as_deref(), Some("Fast deploys"));
        assert_eq!(t.comments[1].target_label, None);
        assert_eq!(t.comments[2].target_label.as_deref(), Some("connector Fast deploys → Ship?"));
        // Round trip keeps the extensions.
        let text = crate::core::canvas::serialize_canvas(&c).unwrap();
        assert!(text.contains("\"reactions\"") && text.contains("\"comments\"") && text.contains("\"rotation\""));
    }

    #[test]
    fn markdown_lists_groups_comments_and_item_details() {
        let c = parse_canvas(BOARD).unwrap();
        let m = topology(&c, &|_| None).markdown;
        assert!(m.contains("Fast deploys [reactions: +1 ×2 (Alex, Ana), ? ×1 (Ben)] — 2 comments"), "{m}");
        assert!(m.contains("Flaky tests (rotated -15°)"), "{m}");
        assert!(m.contains("## Groups\n\nItems grouped without a frame; they move and are selected together.\n\n- Group of 2 items: Fast deploys · Flaky tests"), "{m}");
        assert!(m.contains("## Comments\n\n2 open, 1 resolved."), "{m}");
        assert!(m.contains("- On “Fast deploys” — Alex, 2026-11-25 09:40: Can we measure this?\n  - Reply — Ana, 2026-11-25 09:45: Yes, with DORA metrics."), "{m}");
        assert!(m.contains("- On the board — Ben, 2026-11-25 10:00: Board looks good (resolved)"), "{m}");
        assert!(m.contains("On “connector Fast deploys → Ship?”"), "{m}");
    }

    #[test]
    fn ops_comment_react_group_rotate() {
        let mut c = parse_canvas(BOARD).unwrap();
        let find = |c: &Canvas, t: &str| c.nodes.iter().position(|n| n.id == t || n.text.as_deref() == Some(t)).ok_or_else(|| CoreError::NotFound(t.into()));
        let mut ids = BTreeMap::new();
        let ops: Vec<MuralOp> = serde_json::from_value(json!([
            {"op": "comment", "target": "Ship?", "text": "Who decides?", "id": "q"},
            {"op": "comment", "reply_to": "q", "text": "The PO", "author": "Alex"},
            {"op": "resolve_comment", "comment": "q"},
            {"op": "react", "target": "c", "reaction": "✓"},
            {"op": "react", "target": "a", "reaction": "+1", "author": "Alex", "remove": true},
            {"op": "ungroup", "target": "a"},
            {"op": "group", "targets": ["b", "c"], "id": "pair"},
            {"op": "rotate", "target": "b", "degrees": 0}
        ]))
        .unwrap();
        for (k, op) in ops.iter().enumerate() {
            apply(&mut c, op, &find, &mut ids, k).unwrap();
        }
        let t = topology(&c, &|_| None);
        let q = t.comments.iter().find(|x| x.text == "Who decides?").unwrap();
        assert!(q.resolved && q.replies.len() == 1 && q.author == "Agent");
        assert_eq!(t.nodes[2].reactions.get("check"), Some(&1));
        assert_eq!(t.nodes[0].reactions.get("+1"), Some(&1), "Alex took their +1 back");
        assert_eq!(t.nodes[0].group, None);
        assert_eq!(t.groups[0].members, vec!["b", "c"]);
        assert_eq!(t.nodes[1].rotation, None);
        let bad: MuralOp = serde_json::from_value(json!({"op": "react", "target": "a", "reaction": "party"})).unwrap();
        assert!(apply(&mut c, &bad, &find, &mut ids, 9).is_err());
    }

    #[test]
    fn edit_canvas_accepts_mural_ops_next_to_the_others() {
        use crate::core::agent::{CanvasEditInput, CanvasOp};
        let input: CanvasEditInput = serde_json::from_value(json!({"canvas": "x", "ops": [
            {"op": "add", "text": "A"},
            {"op": "rotate", "target": "A", "degrees": 15},
            {"op": "comment", "target": "A", "text": "Hi"},
            {"op": "remove", "target": "A"}
        ]}))
        .unwrap();
        assert!(matches!(input.ops[0], CanvasOp::Add(_)));
        assert!(matches!(input.ops[1], CanvasOp::Mural(MuralOp::Rotate { .. })));
        assert!(matches!(input.ops[2], CanvasOp::Mural(MuralOp::Comment { .. })));
        assert!(matches!(input.ops[3], CanvasOp::Remove { .. }));
        assert!(serde_json::from_value::<CanvasEditInput>(json!({"ops": [{"op": "dance"}]})).is_err());
    }
}
