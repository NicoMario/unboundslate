//! Opt-in workshop proposals and a two-record synthesis on ordinary vault files.
use super::board::{writable_board, BoardDoc};
use super::board_ai::{add_link, frame_of, is_content_sticky};
use super::canvas::{Canvas, CanvasNode};
use super::error::{CoreError, CoreResult};
use super::node::{Frontmatter, Node, NodeType};
use super::vault::{TaskInput, Vault};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashSet;

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Row {
    pub label: String,
    pub members: Vec<String>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Suggest {
    pub canvas: String,
    pub kind: String,
    pub rows: Vec<Row>,
    #[serde(default)]
    pub dry_run: bool,
}

impl Vault {
    pub fn propose_workshop(
        &self,
        input: &Suggest,
        agent: Option<&str>,
    ) -> CoreResult<(Value, String)> {
        let mut b = self.board(&input.canvas)?;
        writable_board(&b.path)?;
        if let Some(scope) = super::review::current_scope().filter(|s| !s.allows(&b.path)) {
            return Err(super::review::scope_error(&b.path, &scope));
        }
        if !matches!(input.kind.as_str(), "group" | "action") || input.rows.is_empty() {
            return Err(CoreError::Invalid("Supply group or action rows".into()));
        }
        if !b.canvas.extra.contains_key("workshopScript") {
            return Err(CoreError::Invalid(
                "Open a guided workshop board to review proposals".into(),
            ));
        }
        let mut before = Vec::new();
        let mut seen = HashSet::new();
        for row in &input.rows {
            if row.label.trim().is_empty() || row.members.is_empty() {
                return Err(CoreError::Invalid(
                    "Each row needs a label and source stickies".into(),
                ));
            }
            for id in &row.members {
                let n = b
                    .canvas
                    .nodes
                    .iter()
                    .find(|n| &n.id == id && is_content_sticky(n))
                    .ok_or_else(|| CoreError::Invalid(format!("Missing public sticky {id}")))?;
                if !seen.insert(id) {
                    if input.kind == "group" {
                        return Err(CoreError::Invalid(format!("Duplicate member {id}")));
                    }
                    continue;
                }
                before.push(json!({"id":id,"text":n.text,"x":n.x,"y":n.y,"width":n.width,"height":n.height}));
            }
        }
        let p = json!({"source":format!("MCP · {}",agent.unwrap_or("Agent")), "kind":input.kind,"rows":input.rows,"before":before});
        let key = format!("workshopProposal-{}", uuid::Uuid::new_v4());
        if !input.dry_run {
            b.canvas.extra.insert(key.clone(), p.clone());
            self.save_board(&b.path, &b.canvas)?;
        }
        Ok((
            json!({"board":b.path,"add":{key:p},"dry_run":input.dry_run}),
            "Submitted workshop proposal for review".into(),
        ))
    }

    /// The review was edited on the wall. Compare under the journal's vault lock.
    pub fn review_workshop(
        &self,
        path: &str,
        base: &Canvas,
        next: &Canvas,
    ) -> CoreResult<(BoardDoc, String)> {
        let b = self.board(path)?;
        if &b.canvas != base {
            return Err(CoreError::Invalid(
                "Die Wand wurde geändert. Vorschau erneut prüfen.".into(),
            ));
        }
        Ok((
            self.save_board(&b.path, next)?,
            "Reviewed workshop proposal".into(),
        ))
    }
}

#[derive(Deserialize, Serialize, Clone)]
#[serde(deny_unknown_fields)]
pub struct Selection {
    pub quotes: Vec<String>,
    pub cause: String,
    pub label: String,
    pub title: String,
    pub sources: Vec<String>,
}
#[derive(Deserialize, Serialize, Clone)]
#[serde(deny_unknown_fields)]
pub struct Finish {
    pub decision: Selection,
    pub task: Selection,
    pub owner: String,
}
#[derive(Deserialize, Serialize, Clone)]
pub struct Record {
    pub id: String,
    pub path: String,
    pub title: String,
    pub cause: String,
    pub sources: Vec<String>,
}
#[derive(Deserialize, Serialize, Clone)]
pub struct Results {
    pub decision: Record,
    pub task: Record,
    pub owner: String,
}

impl Vault {
    pub fn finish_workshop(
        &self,
        path: &str,
        input: &Finish,
        dry: bool,
    ) -> CoreResult<(Results, String)> {
        let mut b = self.board(path)?;
        writable_board(&b.path)?;
        if let Some(r) = b.canvas.extra.get("workshopResults") {
            return Ok((
                serde_json::from_value(r.clone())?,
                "Opened existing workshop results".into(),
            ));
        }
        if input.decision.cause == input.task.cause || input.owner.trim().is_empty() {
            return Err(CoreError::Invalid(
                "Choose two distinct causes and an owner".into(),
            ));
        }
        let prepare = |s: &Selection, kind: &str| -> CoreResult<(Record, Node, bool)> {
            let frame = b
                .canvas
                .nodes
                .iter()
                .find(|f| f.id == s.cause && f.label.as_deref() == Some(&s.label))
                .ok_or_else(|| CoreError::Invalid("Cause changed since review".into()))?;
            let members: Vec<_> = b
                .canvas
                .nodes
                .iter()
                .filter(|n| {
                    is_content_sticky(n) && frame_of(&b.canvas, n).is_some_and(|f| f.id == frame.id)
                })
                .collect();
            if members.is_empty()
                || s.title.trim().is_empty()
                || members.len() != s.sources.len()
                || s.quotes.len() != s.sources.len()
                || !s.sources.iter().zip(&s.quotes).all(|(id, quote)| {
                    members
                        .iter()
                        .any(|n| &n.id == id && n.text.as_ref() == Some(quote))
                })
                || !members.iter().all(|n| s.sources.contains(&n.id))
            {
                return Err(CoreError::Invalid(
                    "Source contributions changed since review".into(),
                ));
            }
            let board_title = b.canvas.title.as_deref().unwrap_or(&b.path);
            let mut body = format!(
                "# {}\n\n{} · [[{}]]\n\n## Ursprungsbeiträge\n\n",
                s.title, s.label, board_title
            );
            for n in members {
                body.push_str(&format!(
                    "- {} — [[{}#^{}|Beitrag auf der Wand]]\n",
                    n.text.as_deref().unwrap_or_default(),
                    b.path,
                    n.id
                ));
            }
            let mut node;
            let dest;
            if kind == "task" {
                (dest, _, node) = self.plan_task(TaskInput {
                    title: Some(s.title.clone()),
                    client: b.canvas.client.clone(),
                    body: Some(body),
                    tags: Some(vec!["workshop".into()]),
                    ..Default::default()
                })?;
                node.frontmatter
                    .extra
                    .insert("assignee".into(), input.owner.trim().into());
            } else {
                dest =
                    self.note_path(b.canvas.client.as_deref(), &s.title, None, &HashSet::new())?;
                let mut fm = Frontmatter::new(&s.title, NodeType::Note);
                self.conventions()
                    .write_client(&mut fm, b.canvas.client.as_deref());
                fm.tags = vec!["decision".into(), "workshop".into()];
                node = Node::new(fm, body);
            }
            // Stable identity also recovers an interrupted run after either Markdown write.
            let id = format!("workshop-{}-{kind}", b.id);
            node.frontmatter.id = id.clone();
            node.frontmatter
                .extra
                .insert("workshop_board".into(), b.id.clone().into());
            node.frontmatter.extra.insert(
                "workshop_sources".into(),
                serde_yaml::to_value(&s.sources).map_err(|e| CoreError::Invalid(e.to_string()))?,
            );
            let existing = match self.read_node(&id) {
                Ok(pair) if pair.0.id == id => Some(pair),
                Ok(_) | Err(CoreError::NotFound(_)) => None,
                Err(e) => return Err(e),
            };
            let exists = existing.is_some();
            let path = if let Some((summary, prior)) = existing {
                if prior.frontmatter.extra.get("workshop_board")
                    != node.frontmatter.extra.get("workshop_board")
                    || prior.frontmatter.extra.get("workshop_sources")
                        != node.frontmatter.extra.get("workshop_sources")
                    || prior.frontmatter.title != s.title
                    || prior.frontmatter.extra.get("assignee")
                        != node.frontmatter.extra.get("assignee")
                {
                    return Err(CoreError::Invalid(
                        "Earlier partial close differs. Review or undo it in Agents.".into(),
                    ));
                }
                summary.path
            } else {
                dest
            };
            Ok((
                Record {
                    id,
                    path,
                    title: s.title.clone(),
                    cause: s.cause.clone(),
                    sources: s.sources.clone(),
                },
                node,
                exists,
            ))
        };
        let (decision, d, de) = prepare(&input.decision, "decision")?;
        let (task, t, te) = prepare(&input.task, "task")?;
        if decision.path == task.path {
            return Err(CoreError::Invalid("Choose distinct record titles".into()));
        }
        let result = Results {
            decision,
            task,
            owner: input.owner.trim().into(),
        };
        if !dry {
            let x = b
                .canvas
                .nodes
                .iter()
                .map(|n| n.x + n.width)
                .fold(0.0, f64::max)
                + 80.0;
            for (i, (r, node, exists, kind)) in [
                (&result.decision, d, de, "decision"),
                (&result.task, t, te, "task"),
            ]
            .into_iter()
            .enumerate()
            {
                if !exists {
                    self.write_node(&r.path, &node)?;
                }
                for n in b
                    .canvas
                    .nodes
                    .iter_mut()
                    .filter(|n| r.sources.contains(&n.id))
                {
                    add_link(n, json!({"kind":kind,"id":r.id,"path":r.path}));
                }
                let card: CanvasNode = serde_json::from_value(
                    json!({"id":uuid::Uuid::new_v4().to_string(),"type":"node_card","node_ref":r.id,"text":r.title,"x":x,"y":i*170,"width":340,"height":142}),
                )?;
                b.canvas.nodes.push(card);
            }
            // Close the clock and freeze this workshop's vote in the same undo entry.
            let vote = b
                .canvas
                .extra
                .get("workshopScript")
                .and_then(|s| s["vote"].as_str())
                .map(str::to_owned);
            if let Some(script) = b.canvas.extra.get_mut("workshopScript") {
                script["endsAt"] = Value::Null;
            }
            if let Some(vote) = vote {
                let tally = super::canvas_facilitation::topology_sessions(&b.canvas, &|_| None)
                    .into_iter()
                    .find(|s| s.id == vote);
                if let (Some(tally), Some(sessions)) = (
                    tally,
                    b.canvas
                        .extra
                        .get_mut("votingSessions")
                        .and_then(Value::as_array_mut),
                ) {
                    if let Some(session) = sessions
                        .iter_mut()
                        .find(|s| s["id"] == vote && s["endedAt"].is_null())
                    {
                        session["endedAt"] = json!(chrono::Local::now().to_rfc3339());
                        session["results"] = serde_json::to_value(tally.results)?;
                    }
                }
            }
            b.canvas
                .extra
                .insert("workshopResults".into(), serde_json::to_value(&result)?);
            self.save_board(&b.path, &b.canvas)?;
        }
        Ok((
            result,
            "Recorded workshop decision and assigned task".into(),
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::review::Scope;
    use crate::mcp::tools::{call, call_ctx, CallContext};

    fn fixture() -> (tempfile::TempDir, std::sync::Arc<Vault>, BoardDoc) {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::open_ephemeral(dir.path()).unwrap();
        let mut b = v.create_board("Approval workshop", "boards", None).unwrap();
        b.canvas.extra.insert(
            "workshopScript".into(),
            json!({"vote":"vote-1","endsAt":60_000}),
        );
        b.canvas.extra.insert("votingSessions".into(),json!([{"id":"vote-1","topic":"Choose","startedAt":"2026-11-28T11:00:00","votesPerPerson":2,"votes":{"g0":{"v1":1},"g1":{"v1":1}}}]));
        for i in 0..2 {
            b.canvas.nodes.push(serde_json::from_value(json!({"id":format!("g{i}"),"label":format!("Cause {i}"),"type":"group","x":i*400,"y":0,"width":360,"height":420})).unwrap());
            for k in 0..6 {
                b.canvas.nodes.push(serde_json::from_value(json!({"id":format!("s{i}-{k}"),"text":format!("Observation {i}-{k}"),"type":"sticky","x":i*400+20,"y":20+k*60,"width":120,"height":50})).unwrap());
            }
        }
        v.save_board(&b.path, &b.canvas).unwrap();
        (dir, v, b)
    }

    #[test]
    fn proposal_inbox_is_scoped_previewable_undoable_and_review_detects_a_new_edit() {
        let (_dir, v, b) = fixture();
        for kind in ["group", "action"] {
            let args = json!({"canvas":b.path,"kind":kind,"rows":[{"label":"Review handoff","members":["s0-1","s0-2"]}]});
            let mut dry = args.clone();
            dry["dry_run"] = json!(true);
            assert!(call(&v, "propose_workshop", &dry, true, None).is_err());
            let scope = Scope {
                name: "reviewer".into(),
                write: vec!["elsewhere/**".into()],
            };
            for input in [&dry, &args] {
                assert!(call_ctx(
                    &v,
                    "propose_workshop",
                    input,
                    &CallContext {
                        read_only: false,
                        agent: Some("reviewer"),
                        scope: Some(&scope)
                    }
                )
                .is_err());
            }
            let mut bad = args.clone();
            bad["rows"][0]["extra"] = json!(true);
            assert!(call(&v, "propose_workshop", &bad, false, None).is_err());
            let preview = call(&v, "propose_workshop", &dry, false, Some("reviewer")).unwrap();
            assert!(preview["logged"].is_null());
            assert_eq!(b.canvas, v.board(&b.path).unwrap().canvas);
            let result = call(&v, "propose_workshop", &args, false, Some("reviewer")).unwrap();
            let submitted = v.board(&b.path).unwrap();
            assert_eq!(submitted.canvas.nodes, b.canvas.nodes);
            let (key, p) = submitted
                .canvas
                .extra
                .iter()
                .find(|(key, _)| key.starts_with("workshopProposal-"))
                .unwrap();
            assert_eq!(p["before"][1]["text"], "Observation 0-2");
            assert_eq!(p["source"], "MCP · reviewer");
            let mut discard = submitted.canvas.clone();
            discard.extra.remove(key);
            let (_, review) = v
                .agent_write("workshop_review", Some("Facilitator"), || {
                    v.review_workshop(&b.path, &submitted.canvas, &discard)
                })
                .unwrap();
            assert_eq!(discard, b.canvas);
            v.undo_agent_action(&review.unwrap().id, false).unwrap();
            v.undo_agent_action(result["logged"]["id"].as_str().unwrap(), false)
                .unwrap();
        }
        let mut human = b.canvas.clone();
        human.nodes[1].text = Some("Edited by the group".into());
        v.save_board(&b.path, &human).unwrap();
        assert!(v.review_workshop(&b.path, &b.canvas, &b.canvas).is_err());
        assert_eq!(v.board(&b.path).unwrap().canvas, human);
    }

    #[test]
    fn repeated_close_reuses_both_records_with_actual_sources_and_live_work_status() {
        let (_dir, v, b) = fixture();
        let selection = |i| Selection {
            quotes: (0..6).map(|k| format!("Observation {i}-{k}")).collect(),
            cause: format!("g{i}"),
            label: format!("Cause {i}"),
            title: format!("Outcome {i}"),
            sources: (0..6).map(|k| format!("s{i}-{k}")).collect(),
        };
        let input = Finish {
            decision: selection(0),
            task: selection(1),
            owner: "Alex Morgan".into(),
        };
        let (dry, _) = v.finish_workshop(&b.path, &input, true).unwrap();
        assert!(!v.abs_path(&dry.task.path).unwrap().exists());
        let mut stale = input.clone();
        stale.task.sources.pop();
        assert!(v.finish_workshop(&b.path, &stale, false).is_err());
        let run = || {
            v.agent_write("workshop_finish", Some("Facilitator"), || {
                v.finish_workshop(&b.path, &input, false)
            })
            .unwrap()
        };
        let ((r, first), (other, second)) = std::thread::scope(|s| {
            let a = s.spawn(run);
            let b = s.spawn(run);
            (a.join().unwrap(), b.join().unwrap())
        });
        assert_eq!(r.task.id, other.task.id);
        assert_ne!(first.is_some(), second.is_some());
        let finished = v.board(&b.path).unwrap();
        assert!(finished.canvas.extra["workshopScript"]["endsAt"].is_null());
        assert!(finished.canvas.extra["votingSessions"][0]["endedAt"].is_string());
        let close = first.or(second).unwrap();
        v.undo_agent_action(&close.id, false).unwrap();
        assert_eq!(v.board(&b.path).unwrap().canvas, b.canvas);
        assert!(!v.abs_path(&r.task.path).unwrap().exists());
        assert!(!v.abs_path(&r.decision.path).unwrap().exists());
        run();
        for record in [&r.decision, &r.task] {
            let (_, n) = v.read_node(&record.id).unwrap();
            for id in &record.sources {
                assert!(n.body.contains(&format!("{}#^{id}|", b.path)));
            }
        }
        assert_eq!(
            v.read_node(&r.task.id).unwrap().1.frontmatter.extra["assignee"].as_str(),
            Some("Alex Morgan")
        );
        v.upsert_task(TaskInput {
            id: Some(r.task.id.clone()),
            status: Some("done".into()),
            ..Default::default()
        })
        .unwrap();
        let (again, action) = run();
        assert!(action.is_none());
        assert_eq!(r.decision.path, again.decision.path);
        let canvas = v.board(&b.path).unwrap().canvas;
        let cards: Vec<_> = canvas
            .nodes
            .iter()
            .filter_map(|n| n.node_ref.as_ref())
            .collect();
        assert_eq!(cards.len(), 2);
        let (live, _) = v.read_node(cards[1]).unwrap();
        assert_eq!(live.id, r.task.id);
        assert_eq!(live.status.as_deref(), Some("done"));
    }
}
