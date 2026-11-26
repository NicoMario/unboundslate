//! Facilitation on a board (C1-facilitation): the presentation outline and
//! voting sessions, stored as open JSON Canvas extensions next to `nodes`.
//!
//! - **Outline**: a board-level `outline` list `[{frame, notes, hidden}]`
//!   that sets the order of the frames when presenting, carries facilitator
//!   notes per step and hides steps until they are revealed. Frames missing
//!   from the list follow in reading order; entries for deleted frames are
//!   ignored.
//! - **Voting sessions**: a board-level `votingSessions` list. A session has
//!   a topic, votes per person, a scope (whole board or some frames), whether
//!   it is anonymous and whether only stickies count, the ballots (`votes`:
//!   item → voter → count) while it runs and the frozen `results` once it
//!   ended. Anonymous sessions keep opaque voter keys only.
//!
//! Agents read both through the topology (`outline`, `voting_sessions`) and
//! the Markdown description (`## Outline`, `## Voting sessions`). The editor
//! writes them (src/board/facilitation/); agents only read them.

use std::collections::{BTreeMap, HashMap};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::canvas::{node_label, Canvas, CanvasNode, CanvasNodeKind, Topology};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
pub struct OutlineEntry {
    pub frame: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub notes: Option<String>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub hidden: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct StoredResult {
    pub node: String,
    #[serde(default)]
    pub label: String,
    #[serde(default)]
    pub votes: u32,
    #[serde(default)]
    pub voters: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VotingSession {
    pub id: String,
    #[serde(default)]
    pub topic: String,
    #[serde(default = "default_votes")]
    pub votes_per_person: u32,
    /// Frame ids; empty = the whole board.
    #[serde(default)]
    pub scope: Vec<String>,
    #[serde(default)]
    pub anonymous: bool,
    #[serde(default)]
    pub only_stickies: bool,
    #[serde(default)]
    pub started_at: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ended_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub by: Option<String>,
    /// item id → voter key → votes.
    #[serde(default)]
    pub votes: BTreeMap<String, BTreeMap<String, u32>>,
    /// Frozen when the session ended (labels survive deleted items).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub results: Vec<StoredResult>,
}

fn default_votes() -> u32 {
    3
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TopologyOutlineStep {
    /// 1-based position when presenting.
    pub step: u32,
    pub frame: String,
    pub label: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub notes: Option<String>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub hidden: bool,
    /// Items inside the frame.
    pub items: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TopologyVoteResult {
    pub node: String,
    pub label: String,
    pub votes: u32,
    pub voters: u32,
    /// Who voted (named sessions only; never for anonymous ones).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub by: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TopologyVotingSession {
    pub id: String,
    pub topic: String,
    /// `live` or `ended`.
    pub status: String,
    pub votes_per_person: u32,
    /// Frame labels; empty = whole board.
    pub scope: Vec<String>,
    pub anonymous: bool,
    pub only_stickies: bool,
    pub started_at: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ended_at: Option<String>,
    pub total_votes: u32,
    pub voters: u32,
    /// Ranked, most votes first.
    pub results: Vec<TopologyVoteResult>,
}

pub fn outline_entries(canvas: &Canvas) -> Vec<OutlineEntry> {
    canvas
        .extra
        .get("outline")
        .and_then(|v| serde_json::from_value::<Vec<OutlineEntry>>(v.clone()).ok())
        .unwrap_or_default()
}

pub fn voting_sessions(canvas: &Canvas) -> Vec<VotingSession> {
    let Some(Value::Array(list)) = canvas.extra.get("votingSessions") else { return vec![] };
    // One malformed session must not hide the others.
    list.iter().filter_map(|v| serde_json::from_value::<VotingSession>(v.clone()).ok()).collect()
}

/// Frames in reading order (rows, then left to right), as the editor sorts them.
fn reading_order(canvas: &Canvas) -> Vec<&CanvasNode> {
    let mut frames: Vec<&CanvasNode> = canvas.nodes.iter().filter(|n| n.kind == CanvasNodeKind::Group).collect();
    frames.sort_by(|a, b| {
        if (a.y - b.y).abs() < 120.0 {
            a.x.partial_cmp(&b.x).unwrap_or(std::cmp::Ordering::Equal)
        } else {
            a.y.partial_cmp(&b.y).unwrap_or(std::cmp::Ordering::Equal)
        }
    });
    frames
}

fn inside(frame: &CanvasNode, n: &CanvasNode) -> bool {
    let (cx, cy) = (n.x + n.width / 2.0, n.y + n.height / 2.0);
    n.id != frame.id && cx >= frame.x && cx <= frame.x + frame.width && cy >= frame.y && cy <= frame.y + frame.height
}

/// The presenting order: stored steps first (existing frames only), then
/// the remaining frames in reading order.
pub fn resolved_outline(canvas: &Canvas, resolve: &dyn Fn(&str) -> Option<String>) -> Vec<TopologyOutlineStep> {
    let frames = reading_order(canvas);
    let by_id: HashMap<&str, &CanvasNode> = frames.iter().map(|f| (f.id.as_str(), *f)).collect();
    let mut seen = std::collections::HashSet::new();
    let mut steps: Vec<(&CanvasNode, OutlineEntry)> = vec![];
    for e in outline_entries(canvas) {
        if let Some(f) = by_id.get(e.frame.as_str()) {
            if seen.insert(f.id.as_str()) {
                steps.push((f, e));
            }
        }
    }
    for f in &frames {
        if seen.insert(f.id.as_str()) {
            steps.push((f, OutlineEntry { frame: f.id.clone(), ..Default::default() }));
        }
    }
    steps
        .into_iter()
        .enumerate()
        .map(|(i, (f, e))| TopologyOutlineStep {
            step: i as u32 + 1,
            frame: f.id.clone(),
            label: node_label(f, resolve),
            notes: e.notes.filter(|s| !s.trim().is_empty()),
            hidden: e.hidden,
            items: canvas.nodes.iter().filter(|n| inside(f, n)).count() as u32,
        })
        .collect()
}

pub fn topology_sessions(canvas: &Canvas, resolve: &dyn Fn(&str) -> Option<String>) -> Vec<TopologyVotingSession> {
    let nodes: HashMap<&str, &CanvasNode> = canvas.nodes.iter().map(|n| (n.id.as_str(), n)).collect();
    voting_sessions(canvas)
        .into_iter()
        .map(|s| {
            let stored: HashMap<&str, &StoredResult> = s.results.iter().map(|r| (r.node.as_str(), r)).collect();
            let mut ids: Vec<&String> = s.votes.keys().collect();
            for r in &s.results {
                if !s.votes.contains_key(&r.node) {
                    ids.push(&r.node);
                }
            }
            let mut voters_all = std::collections::BTreeSet::new();
            let mut results: Vec<TopologyVoteResult> = ids
                .into_iter()
                .filter_map(|id| {
                    let ballots = s.votes.get(id);
                    let (votes, voters, by) = match ballots {
                        Some(b) => {
                            let named: Vec<String> = b.iter().filter(|(_, c)| **c > 0).map(|(k, _)| k.clone()).collect();
                            voters_all.extend(named.iter().cloned());
                            (b.values().sum::<u32>(), named.len() as u32, if s.anonymous { vec![] } else { named })
                        }
                        None => {
                            let r = stored.get(id.as_str())?;
                            (r.votes, r.voters, vec![])
                        }
                    };
                    if votes == 0 {
                        return None;
                    }
                    let label = match nodes.get(id.as_str()) {
                        Some(n) => node_label(n, resolve),
                        None => stored.get(id.as_str()).map(|r| format!("{} (deleted)", r.label)).unwrap_or_else(|| "Deleted item".into()),
                    };
                    Some(TopologyVoteResult { node: id.clone(), label, votes, voters, by })
                })
                .collect();
            results.sort_by(|a, b| b.votes.cmp(&a.votes).then(b.voters.cmp(&a.voters)).then(a.label.cmp(&b.label)));
            let scope = s
                .scope
                .iter()
                .filter_map(|f| nodes.get(f.as_str()).map(|n| node_label(n, resolve)))
                .collect();
            TopologyVotingSession {
                id: s.id.clone(),
                topic: if s.topic.trim().is_empty() { "Vote".into() } else { s.topic.clone() },
                status: if s.ended_at.is_some() { "ended".into() } else { "live".into() },
                votes_per_person: s.votes_per_person,
                scope,
                anonymous: s.anonymous,
                only_stickies: s.only_stickies,
                started_at: s.started_at.clone(),
                ended_at: s.ended_at.clone(),
                total_votes: results.iter().map(|r| r.votes).sum(),
                voters: if voters_all.is_empty() { results.iter().map(|r| r.voters).max().unwrap_or(0) } else { voters_all.len() as u32 },
                results,
            }
        })
        .collect()
}

/// Fill `outline` and `voting_sessions` of the topology.
pub fn enrich(canvas: &Canvas, topo: &mut Topology, resolve: &dyn Fn(&str) -> Option<String>) {
    topo.outline = if canvas.extra.contains_key("outline") { resolved_outline(canvas, resolve) } else { vec![] };
    topo.voting_sessions = topology_sessions(canvas, resolve);
}

fn when(at: &str) -> String {
    at.replace('T', " ").chars().take(16).collect()
}

/// `## Outline` and `## Voting sessions` for the Markdown description.
pub fn markdown_sections(topo: &Topology) -> String {
    let mut out = String::new();
    if !topo.outline.is_empty() {
        out.push_str("\n## Outline\n\nThe order in which the facilitator presents the frames.\n\n");
        for s in &topo.outline {
            let mut line = format!("{}. {}", s.step, s.label);
            if s.hidden {
                line.push_str(" (hidden until revealed)");
            }
            line.push_str(&format!(" — {} item{}", s.items, if s.items == 1 { "" } else { "s" }));
            out.push_str(&line);
            out.push('\n');
            if let Some(n) = &s.notes {
                for l in n.lines().filter(|l| !l.trim().is_empty()) {
                    out.push_str(&format!("   - Facilitator note: {}\n", l.trim()));
                }
            }
        }
    }
    if !topo.voting_sessions.is_empty() {
        out.push_str("\n## Voting sessions\n");
        for s in &topo.voting_sessions {
            out.push_str(&format!("\n### {}\n\n", s.topic));
            let mut facts = vec![
                if s.status == "ended" {
                    format!("Ended {}", s.ended_at.as_deref().map(when).unwrap_or_default())
                } else {
                    format!("Live since {}", when(&s.started_at))
                },
                format!("{} vote{} per person", s.votes_per_person, if s.votes_per_person == 1 { "" } else { "s" }),
                if s.scope.is_empty() { "whole board".into() } else { format!("in {}", s.scope.join(", ")) },
            ];
            if s.only_stickies {
                facts.push("stickies only".into());
            }
            if s.anonymous {
                facts.push("anonymous".into());
            }
            facts.push(format!("{} vote{} from {} voter{}", s.total_votes, if s.total_votes == 1 { "" } else { "s" }, s.voters, if s.voters == 1 { "" } else { "s" }));
            out.push_str(&facts.join(" · "));
            out.push_str(".\n\n");
            if s.results.is_empty() {
                out.push_str("No votes yet.\n");
            }
            for (i, r) in s.results.iter().enumerate() {
                let mut line = format!("{}. {} — {} vote{}", i + 1, r.label, r.votes, if r.votes == 1 { "" } else { "s" });
                if r.voters > 1 || !r.by.is_empty() {
                    line.push_str(&format!(" from {} voter{}", r.voters, if r.voters == 1 { "" } else { "s" }));
                }
                if !r.by.is_empty() {
                    line.push_str(&format!(" ({})", r.by.join(", ")));
                }
                out.push_str(&line);
                out.push('\n');
            }
        }
    }
    out
}

pub fn schema() -> Value {
    serde_json::json!({
        "outline": "board-level `outline`: [{frame, notes, hidden}] — presenting order of the frames, facilitator notes, steps hidden until revealed; frames not listed follow in reading order",
        "votingSessions": "board-level `votingSessions`: [{id, topic, votesPerPerson, scope (frame ids, empty = whole board), anonymous, onlyStickies, startedAt, endedAt, by, votes {item: {voter: n}}, results [{node, label, votes, voters}]}]",
        "reading": "get_canvas_topology returns `outline` and `voting_sessions` (ranked results); the markdown has `## Outline` and `## Voting sessions`. Agents read these; the facilitator runs them in the app."
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::canvas::{parse_canvas, serialize_canvas, topology};

    const BOARD: &str = r##"{
      "title": "Workshop",
      "nodes": [
        {"id":"f1","type":"group","label":"Welcome","x":0,"y":0,"width":600,"height":400},
        {"id":"f2","type":"group","label":"Ideas","x":700,"y":0,"width":800,"height":400},
        {"id":"f3","type":"group","label":"Next steps","x":0,"y":600,"width":600,"height":400},
        {"id":"s1","type":"sticky","text":"Faster onboarding","x":720,"y":40,"width":200,"height":200,"author":"Alex"},
        {"id":"s2","type":"sticky","text":"Self-service reports","x":960,"y":40,"width":200,"height":200},
        {"id":"s3","type":"sticky","text":"Secret idea","x":1200,"y":40,"width":200,"height":200,"hidden":true}
      ],
      "edges": [],
      "outline": [
        {"frame":"f2","notes":"Ask for one idea per sticky.\nTen minutes, private mode.","hidden":true},
        {"frame":"gone"},
        {"frame":"f1"}
      ],
      "votingSessions": [
        {"id":"vote-1","topic":"What matters most?","votesPerPerson":3,"scope":["f2"],"anonymous":true,"onlyStickies":true,
         "startedAt":"2026-11-26T10:00:00","endedAt":"2026-11-26T10:06:00","by":"Alex",
         "votes":{"s1":{"v1":2,"v2":1},"s2":{"v2":1},"s3":{"v1":1}},
         "results":[{"node":"s1","label":"Faster onboarding","votes":3,"voters":2},{"node":"old","label":"Removed idea","votes":2,"voters":1}]},
        {"id":"vote-2","topic":"Pick a date","votesPerPerson":1,"startedAt":"2026-11-26T11:00:00",
         "votes":{"s2":{"Alex":1,"Sam":1}}},
        {"id":"broken","votesPerPerson":"many"}
      ]
    }"##;

    #[test]
    fn outline_orders_frames_and_appends_the_rest() {
        let c = parse_canvas(BOARD).unwrap();
        let t = topology(&c, &|_| None);
        let order: Vec<&str> = t.outline.iter().map(|s| s.frame.as_str()).collect();
        assert_eq!(order, vec!["f2", "f1", "f3"], "stored order, deleted frame dropped, rest in reading order");
        assert!(t.outline[0].hidden);
        assert_eq!(t.outline[0].items, 3);
        assert_eq!(t.outline[0].notes.as_deref(), Some("Ask for one idea per sticky.\nTen minutes, private mode."));
        assert_eq!(t.outline[2].step, 3);
    }

    #[test]
    fn no_outline_extension_means_no_outline_in_the_topology() {
        let c = parse_canvas(r#"{"nodes":[{"id":"f1","type":"group","label":"A","x":0,"y":0,"width":10,"height":10}],"edges":[]}"#).unwrap();
        assert!(topology(&c, &|_| None).outline.is_empty());
    }

    #[test]
    fn voting_sessions_rank_results_and_keep_anonymity() {
        let c = parse_canvas(BOARD).unwrap();
        let t = topology(&c, &|_| None);
        assert_eq!(t.voting_sessions.len(), 2, "the malformed session is skipped");
        let s = &t.voting_sessions[0];
        assert_eq!(s.status, "ended");
        assert_eq!(s.scope, vec!["Ideas"]);
        assert_eq!(s.total_votes, 7);
        assert_eq!(s.voters, 2);
        assert_eq!(s.results[0].label, "Faster onboarding");
        assert_eq!(s.results[0].votes, 3);
        assert_eq!(s.results[0].voters, 2);
        assert!(s.results.iter().all(|r| r.by.is_empty()), "anonymous: no voter keys");
        assert!(s.results.iter().any(|r| r.label == "Private note"), "hidden stickies stay private");
        assert!(s.results.iter().any(|r| r.label == "Removed idea (deleted)"));
        let live = &t.voting_sessions[1];
        assert_eq!(live.status, "live");
        assert_eq!(live.results[0].by, vec!["Alex", "Sam"]);
        assert_eq!(live.voters, 2);
    }

    #[test]
    fn markdown_describes_outline_and_votes_for_agents() {
        let c = parse_canvas(BOARD).unwrap();
        let m = topology(&c, &|_| None).markdown;
        assert!(m.contains("## Outline\n\nThe order in which the facilitator presents the frames.\n\n1. Ideas (hidden until revealed) — 3 items\n   - Facilitator note: Ask for one idea per sticky.\n   - Facilitator note: Ten minutes, private mode.\n2. Welcome — 0 items\n3. Next steps — 0 items"), "{m}");
        assert!(m.contains("## Voting sessions\n\n### What matters most?\n\nEnded 2026-11-26 10:06 · 3 votes per person · in Ideas · stickies only · anonymous · 7 votes from 2 voters.\n\n1. Faster onboarding — 3 votes from 2 voters\n"), "{m}");
        assert!(m.contains("### Pick a date\n\nLive since 2026-11-26 11:00 · 1 vote per person · whole board · 2 votes from 2 voters.\n\n1. Self-service reports — 2 votes from 2 voters (Alex, Sam)"), "{m}");
        assert!(!m.contains("v1") && !m.contains("v2"), "anonymous voter keys never reach agents: {m}");
    }

    #[test]
    fn extensions_survive_a_round_trip() {
        let c = parse_canvas(BOARD).unwrap();
        let text = serialize_canvas(&c).unwrap();
        assert!(text.contains("\"outline\"") && text.contains("\"votingSessions\"") && text.contains("\"votesPerPerson\""));
        let again = parse_canvas(&text).unwrap();
        assert_eq!(voting_sessions(&again).len(), 2);
        assert_eq!(outline_entries(&again).len(), 3);
    }
}
