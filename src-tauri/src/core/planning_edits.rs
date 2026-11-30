//! Desktop review and apply. A batch compares the exact reviewed file revisions
//! under the vault lock, validates all edits first and records a single undo.
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::collections::{BTreeMap, BTreeSet};

use super::agent::NoteInput;
use super::index::content_hash;
use super::node::Relation;
use super::{CoreError, CoreResult, Vault};

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct PlanningEdit {
    pub id: String,
    pub fields: Map<String, Value>,
}

#[derive(Serialize)]
pub struct FilePreview {
    path: String,
    title: String,
    diff: String,
    revision: String,
}

impl Vault {
    pub fn edit_plan(&self, edits: &[PlanningEdit], reviewed: Option<&str>) -> CoreResult<Value> {
        let _lock = self.write_lock()?;
        let mut inputs = BTreeMap::new();
        let mut parents = BTreeSet::new();
        let mut seen = BTreeSet::new();
        let mut cycles = BTreeSet::new();
        if edits
            .iter()
            .any(|e| e.fields.get("cycle").is_some_and(|v| !v.is_null()))
        {
            for n in self.planning_cycles()? {
                cycles.insert(super::cycle_plan::cycle_date(&n.path)?.to_string());
            }
        }
        for edit in edits {
            if !seen.insert(&edit.id) {
                return Err(CoreError::Invalid("Duplicate task in selection".into()));
            }
            let (task, node) = self.read_node(&edit.id)?;
            if task.id != edit.id
                || !matches!(
                    task.node_type.as_str(),
                    "story" | "task" | "bug" | "subtask" | "milestone"
                )
            {
                return Err(CoreError::Invalid("Choose a task note".into()));
            }
            let mut fields = edit.fields.clone();
            let client = fields
                .remove("client")
                .map(|v| {
                    v.as_str()
                        .map(str::to_owned)
                        .ok_or_else(|| CoreError::Invalid("Client must be a name".into()))
                })
                .transpose()?;
            if let Some(epic) = fields.remove("parent") {
                let target = epic
                    .as_str()
                    .ok_or_else(|| CoreError::Invalid("Choose an epic".into()))?;
                let epic = self
                    .index
                    .get_summary(target)?
                    .filter(|n| n.node_type == "epic")
                    .ok_or_else(|| CoreError::Invalid("Epic no longer exists".into()))?;
                if epic.client.as_deref().is_some_and(|c| {
                    !c.eq_ignore_ascii_case(
                        client
                            .as_deref()
                            .or(task.client.as_deref())
                            .unwrap_or_default(),
                    )
                }) {
                    return Err(CoreError::Invalid(
                        "Choose an epic for the task's client".into(),
                    ));
                }
                let mut relations = node.frontmatter.relations;
                relations.retain(|r| r.kind != "parent");
                relations.push(Relation::new("parent", epic.id));
                fields.insert("relations".into(), json!(relations));
                parents.insert(task.id.clone());
            } else if fields.contains_key("relations") {
                return Err(CoreError::Invalid("Use parent to assign an epic".into()));
            }
            for (key, value) in &fields {
                let valid = match key.as_str() {
                    "triage" => matches!(value.as_str(), Some("backlog" | "deferred" | "inbox")),
                    "rank" => value.as_str().is_some_and(|s| {
                        !s.is_empty() && s.bytes().all(|b| b.is_ascii_alphanumeric())
                    }),
                    "cycle" => {
                        value.is_null() || value.as_str().is_some_and(|s| cycles.contains(s))
                    }
                    "duration_minutes" => {
                        value.is_null()
                            || value
                                .as_u64()
                                .is_some_and(|n| n > 0 && n <= u32::MAX as u64)
                    }
                    "status" => value == "done",
                    "relations" => true,
                    _ => false,
                };
                if !valid {
                    return Err(CoreError::Invalid(format!("Invalid planning field {key}")));
                }
            }
            inputs.insert(
                task.path.clone(),
                NoteInput {
                    r#ref: Some(task.path),
                    fields: Some(fields),
                    client,
                    ..Default::default()
                },
            );
        }
        // The Outline accepts parent links on either end. Remove inverse child
        // links as part of the same reviewed batch when reparenting a task.
        if !parents.is_empty() {
            let mut inverse = BTreeMap::<String, BTreeSet<String>>::new();
            for (source, target, kind) in self.index.graph_edges()? {
                if parents.contains(&target)
                    && matches!(kind.as_str(), "relation:child" | "relation:subtask")
                {
                    inverse.entry(source).or_default().insert(target);
                }
            }
            for (source, children) in inverse {
                let (summary, node) = self.read_node(&source)?;
                let input = inputs
                    .entry(summary.path.clone())
                    .or_insert_with(|| NoteInput {
                        r#ref: Some(summary.path.clone()),
                        ..Default::default()
                    });
                let fields = input.fields.get_or_insert_with(Map::new);
                let relations: Vec<Relation> = match fields.get("relations") {
                    Some(r) => serde_json::from_value(r.clone())?,
                    None => node.frontmatter.relations,
                };
                let mut keep = Vec::new();
                for r in relations {
                    if matches!(r.kind.as_str(), "child" | "subtask")
                        && self
                            .index
                            .resolve_link(r.target_name(), &summary.path)?
                            .is_some_and(|n| children.contains(&n.id))
                    {
                        continue;
                    }
                    keep.push(r);
                }
                fields.insert("relations".into(), json!(keep));
            }
        }
        let mut files = Vec::new();
        let mut originals = BTreeMap::new();
        for (path, input) in &mut inputs {
            self.writable_path(path)?;
            let before = self.read_tracked(path)?;
            input.dry_run = true;
            let (preview, _) = self.write_note(input)?;
            input.dry_run = false;
            let title = self
                .index
                .get_summary_by_path(path)?
                .ok_or_else(|| CoreError::NotFound(path.clone()))?
                .title;
            files.push(FilePreview {
                path: path.clone(),
                title,
                diff: preview.diff,
                revision: content_hash(&before),
            });
            originals.insert(path.clone(), before);
        }
        let token = content_hash(&serde_json::to_string(&(edits, &files))?);
        if let Some(expected) = reviewed {
            if token != expected {
                return Err(CoreError::Conflict(
                    "A reviewed file changed. Review this selection again.".into(),
                ));
            }
            let (_, action) = self.agent_write("plan_work", Some("Work planning"), || {
                let mut written: Vec<&str> = Vec::new();
                for (path, input) in &inputs {
                    if let Err(e) = self.write_note(input) {
                        for rel in written.iter().rev() {
                            let abs = self.write_file(rel, &originals[*rel])?;
                            self.index_file(&abs)?;
                        }
                        return Err(e);
                    }
                    written.push(path.as_str());
                }
                Ok(((), format!("Planned {} task(s)", edits.len())))
            })?;
            return Ok(json!({"action_id":action.map(|a|a.id)}));
        }
        Ok(json!({"files":files, "review":token}))
    }
}
