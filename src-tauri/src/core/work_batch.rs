//! A desktop board gesture holds one vault lock and produces one undo receipt.
use super::agent::NoteInput;
use super::checklist::ChecklistOp;
use super::error::{CoreError, CoreResult};
use super::index::{content_hash, NodeSummary};
use super::vault::{FileChange, TaskInput, Vault};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum BoardEdit {
    Task {
        input: Box<TaskInput>,
        #[serde(default)]
        fields: Map<String, Value>,
    },
    Tick {
        id: String,
        done: bool,
        expect: String,
    },
    Append {
        inbox: String,
        text: String,
    },
}

#[derive(Debug, Serialize)]
pub struct BoardReceipt {
    pub tasks: Vec<NodeSummary>,
    pub action: Option<String>,
}

impl Vault {
    pub fn board_batch(&self, edits: Vec<BoardEdit>, label: String) -> CoreResult<BoardReceipt> {
        let _guard = self.write_lock()?;
        let events = super::automation::DeferredEvents::enter();
        let (result, changes) = self.journaled(|| {
            let mut tasks = Vec::new();
            for edit in edits {
                match edit {
                    BoardEdit::Task { input, fields } => {
                        let task = self.upsert_task(*input)?;
                        if !fields.is_empty() {
                            self.write_note(&NoteInput {
                                r#ref: Some(task.id.clone()),
                                fields: Some(fields),
                                ..Default::default()
                            })?;
                        }
                        tasks.push(task);
                    }
                    BoardEdit::Tick { id, done, expect } => {
                        self.set_checkbox(&id, done, Some(&expect))?;
                    }
                    BoardEdit::Append { inbox, text } => {
                        let path = std::path::Path::new(&inbox);
                        if path.extension().and_then(|s| s.to_str()) != Some("md") {
                            return Err(CoreError::Invalid(
                                "The inbox must be a Markdown file".into(),
                            ));
                        }
                        if self.current_text(&inbox)?.is_none() {
                            let title = path.file_stem().unwrap_or_default().to_string_lossy();
                            let abs = self.write_file(&inbox, &format!("# {title}\n\n"))?;
                            self.index_file(&abs)?;
                        }
                        self.edit_checklist(&inbox, &ChecklistOp::Add { text })?;
                    }
                }
            }
            Ok(tasks)
        });
        let finish = || {
            let tasks = result?;
            let action = if changes.is_empty() {
                None
            } else {
                for c in &changes {
                    self.history_before_write(&c.path, c.before.as_deref());
                    if let Some(text) = c.after.as_deref() {
                        self.history_after_write(
                            &c.path,
                            text,
                            &super::history::Author::you(),
                            super::history::Reason::Save,
                        );
                    }
                }
                Some(
                    self.record_action("work_board", None, label, changes.clone())?
                        .id,
                )
            };
            events.publish(self);
            Ok(BoardReceipt { tasks, action })
        };
        finish().map_err(|error| self.revert_board_files(&changes, error))
    }

    fn revert_board_files(&self, changes: &[FileChange], cause: CoreError) -> CoreError {
        let _quiet = super::automation::QuietGuard::enter();
        let mut unresolved = Vec::new();
        for c in changes.iter().rev() {
            let restore = || -> CoreResult<()> {
                if self.current_text(&c.path)?.as_deref().map(content_hash) != c.after_hash {
                    return Err(CoreError::Conflict(c.path.clone()));
                }
                if let Some(text) = &c.before {
                    self.index_file(&self.write_file(&c.path, text)?)?;
                } else {
                    self.trash_file(&c.path)?;
                }
                Ok(())
            };
            if let Err(e) = restore() {
                unresolved.push(format!("{} ({e})", c.path));
            }
        }
        if unresolved.is_empty() {
            cause
        } else {
            CoreError::Partial(format!(
                "{cause}. Check these files after reloading: {}",
                unresolved.join(", ")
            ))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn card(title: &str, rank: &str) -> BoardEdit {
        BoardEdit::Task {
            input: Box::new(TaskInput {
                title: Some(title.into()),
                ..Default::default()
            }),
            fields: Map::from_iter([
                ("rank".into(), Value::from(rank)),
                ("assignee".into(), Value::from("alex")),
            ]),
        }
    }

    #[test]
    fn insertions_survive_reopen_and_batch_undo_keeps_neighbours() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::open_ephemeral(dir.path()).unwrap();
        let original = v
            .board_batch(
                vec![card("First", "Ua"), card("Last", "Uz")],
                "Capture".into(),
            )
            .unwrap();
        let receipt = v
            .board_batch(
                vec![card("Middle one", "Ug"), card("Middle two", "Uo")],
                "Insert".into(),
            )
            .unwrap();
        drop(v);
        let v = Vault::open_ephemeral(dir.path()).unwrap();
        v.full_scan().unwrap();
        let mut work = v.work_items(None, None).unwrap();
        work.sort_by_key(|i| i.card.fields["rank"].as_str().unwrap().to_owned());
        assert_eq!(
            work.iter()
                .map(|i| i.task.title.as_str())
                .collect::<Vec<_>>(),
            ["First", "Middle one", "Middle two", "Last"]
        );
        assert_eq!(work[1].task.id, receipt.tasks[0].id);
        v.undo_agent_action(&receipt.action.unwrap(), false)
            .unwrap();
        assert_eq!(v.work_items(None, None).unwrap().len(), 2);
        assert!(original
            .tasks
            .iter()
            .all(|s| dir.path().join(&s.path).exists()));
    }

    #[test]
    fn failed_later_write_restores_all_earlier_files_exactly() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::open_ephemeral(dir.path()).unwrap();
        let first = v
            .board_batch(vec![card("First", "Ua")], "Capture".into())
            .unwrap()
            .tasks
            .remove(0);
        let path = dir.path().join(&first.path);
        let before = std::fs::read(&path).unwrap();
        let events = v.pending_automation_events();
        std::fs::write(dir.path().join("Unreadable.md"), [0xff, 0xff]).unwrap();
        let edits = vec![
            BoardEdit::Task {
                input: Box::new(TaskInput {
                    id: Some(first.id),
                    status: Some("review".into()),
                    ..Default::default()
                }),
                fields: Map::new(),
            },
            card("Another", "Uk"),
            BoardEdit::Append {
                inbox: "Unreadable.md".into(),
                text: "Next".into(),
            },
        ];
        assert!(v
            .board_batch(edits, "Meeting".into())
            .unwrap_err()
            .to_string()
            .contains("UTF-8"));
        assert_eq!(v.pending_automation_events(), events);
        assert_eq!(std::fs::read(path).unwrap(), before);
        assert_eq!(v.work_items(None, None).unwrap().len(), 1);
        assert_eq!(
            std::fs::read(dir.path().join("Unreadable.md")).unwrap(),
            [0xff, 0xff]
        );
    }
}
