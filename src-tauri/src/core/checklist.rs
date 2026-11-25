//! Checklists in task bodies: the `- [ ]` / `- [x]` lines of a Markdown body
//! read as a Trello-style checklist. Edits change only the touched line, so
//! the rest of the body stays byte for byte as it was.

use serde::{Deserialize, Serialize};

use super::error::{CoreError, CoreResult};
use super::index::NodeSummary;
use super::markdown;
use super::vault::Vault;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ChecklistItem {
    /// Position in the checklist (0-based), the handle for edits.
    pub index: usize,
    pub text: String,
    pub done: bool,
    /// 1-based line in the body.
    pub line: usize,
}

/// One edit of a checklist (Inspector, automations).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum ChecklistOp {
    Toggle { index: usize },
    Add { text: String },
    Rename { index: usize, text: String },
    Remove { index: usize },
}

pub fn items(body: &str) -> Vec<ChecklistItem> {
    markdown::extract_checkboxes(body)
        .into_iter()
        .enumerate()
        .map(|(index, c)| ChecklistItem { index, text: c.text, done: c.done, line: c.line })
        .collect()
}

fn split_keep(body: &str) -> (Vec<String>, bool) {
    (body.lines().map(str::to_string).collect(), body.ends_with('\n'))
}

fn join(lines: &[String], trailing: bool) -> String {
    let mut out = lines.join("\n");
    if trailing || !out.is_empty() {
        out.push('\n');
    }
    out
}

/// The `- [ ]` prefix of a checkbox line (indent and bullet kept).
fn prefix_of(line: &str) -> Option<(usize, usize)> {
    let start = line.find('[')?;
    let end = start + 3;
    (line.get(start..end).is_some_and(|s| s == "[ ]" || s.eq_ignore_ascii_case("[x]"))).then_some((start, end))
}

/// Insert a new unchecked item after the last checklist line, or at the end.
pub fn append_item(body: &str, text: &str) -> String {
    let text = text.trim();
    let existing = items(body);
    let (mut lines, trailing) = split_keep(body);
    match existing.last() {
        Some(last) => {
            let indent: String = lines[last.line - 1].chars().take_while(|c| c.is_whitespace()).collect();
            lines.insert(last.line, format!("{indent}- [ ] {text}"));
            join(&lines, trailing)
        }
        None => {
            let mut out = body.trim_end().to_string();
            if !out.is_empty() {
                out.push_str("\n\n");
            }
            out.push_str(&format!("- [ ] {text}\n"));
            out
        }
    }
}

/// Apply one edit and return the new body.
pub fn apply(body: &str, op: &ChecklistOp) -> CoreResult<String> {
    if let ChecklistOp::Add { text } = op {
        if text.trim().is_empty() {
            return Err(CoreError::Invalid("a checklist item needs text".into()));
        }
        return Ok(append_item(body, text));
    }
    let list = items(body);
    let index = match op {
        ChecklistOp::Toggle { index } | ChecklistOp::Rename { index, .. } | ChecklistOp::Remove { index } => *index,
        ChecklistOp::Add { .. } => unreachable!(),
    };
    let item = list.get(index).ok_or_else(|| CoreError::NotFound(format!("checklist item {index}")))?;
    let (mut lines, trailing) = split_keep(body);
    let line = &mut lines[item.line - 1];
    let (s, e) = prefix_of(line).ok_or_else(|| CoreError::Invalid("not a checklist line".into()))?;
    match op {
        ChecklistOp::Toggle { .. } => line.replace_range(s..e, if item.done { "[ ]" } else { "[x]" }),
        ChecklistOp::Rename { text, .. } => {
            if text.trim().is_empty() {
                return Err(CoreError::Invalid("a checklist item needs text".into()));
            }
            *line = format!("{} {}", &line[..e], text.trim());
        }
        ChecklistOp::Remove { .. } => {
            lines.remove(item.line - 1);
        }
        ChecklistOp::Add { .. } => unreachable!(),
    }
    Ok(join(&lines, trailing))
}

/// Every checked item unchecked again (next occurrence of a recurring task).
pub fn reset(body: &str) -> String {
    let checked: Vec<usize> = items(body).into_iter().filter(|i| i.done).map(|i| i.line).collect();
    if checked.is_empty() {
        return body.to_string();
    }
    let (mut lines, trailing) = split_keep(body);
    for l in checked {
        if let Some((s, e)) = prefix_of(&lines[l - 1]) {
            lines[l - 1].replace_range(s..e, "[ ]");
        }
    }
    join(&lines, trailing)
}

impl Vault {
    pub fn checklist(&self, reference: &str) -> CoreResult<Vec<ChecklistItem>> {
        let (_, node) = self.read_node(reference)?;
        Ok(items(&node.body))
    }

    /// Edit the checklist of a task and write it back to the Markdown body.
    pub fn edit_checklist(&self, reference: &str, op: &ChecklistOp) -> CoreResult<(NodeSummary, Vec<ChecklistItem>)> {
        let (summary, mut node) = self.read_node(reference)?;
        node.body = apply(&node.body, op)?;
        let id = self.write_node(&summary.path, &node)?;
        let s = self.index.get_summary(&id)?.ok_or(CoreError::NotFound(id))?;
        Ok((s, items(&node.body)))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const BODY: &str = "# T\n\nIntro\n\n- [x] One\n- [ ] Two\n  - [ ] Nested\n\n```\n- [ ] not an item\n```\nEnd\n";

    #[test]
    fn reads_items_outside_code() {
        let list = items(BODY);
        assert_eq!(list.len(), 3);
        assert_eq!((list[0].done, list[1].text.as_str()), (true, "Two"));
    }

    #[test]
    fn toggles_renames_removes_and_adds() {
        let t = apply(BODY, &ChecklistOp::Toggle { index: 1 }).unwrap();
        assert!(t.contains("- [x] Two\n"));
        let t = apply(&t, &ChecklistOp::Toggle { index: 0 }).unwrap();
        assert!(t.contains("- [ ] One\n"));
        let r = apply(BODY, &ChecklistOp::Rename { index: 2, text: "Deep".into() }).unwrap();
        assert!(r.contains("  - [ ] Deep\n"), "{r}");
        let d = apply(BODY, &ChecklistOp::Remove { index: 0 }).unwrap();
        assert!(!d.contains("One") && d.contains("- [ ] Two"));
        let a = apply(BODY, &ChecklistOp::Add { text: "Three".into() }).unwrap();
        assert!(a.contains("  - [ ] Nested\n  - [ ] Three\n"), "{a}");
        assert!(a.ends_with("End\n"));
        assert!(apply(BODY, &ChecklistOp::Toggle { index: 9 }).is_err());
        assert_eq!(append_item("# Empty\n", "First"), "# Empty\n\n- [ ] First\n");
    }

    #[test]
    fn reset_unchecks_everything() {
        let r = reset("- [x] a\n- [X] b\n- [ ] c\n");
        assert_eq!(r, "- [ ] a\n- [ ] b\n- [ ] c\n");
    }
}
