//! Pending changes are ordinary notes beside their target. A reviewed proposal
//! is bound to the exact target bytes and proposal bytes the reader saw.
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use super::agent::{line_diff, NoteInput};
use super::index::{content_hash, NodeFilter};
use super::markdown::{render_node, split_frontmatter};
use super::vault::{classify, FileKind};
use super::{CoreError, CoreResult, Vault};

const KIND: &str = "change_proposal";
const MAX_BYTES: usize = 96 * 1024;

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Payload {
    target: String,
    base_hash: Option<String>,
    after: String,
}

#[derive(Serialize)]
pub struct Preview {
    pub proposal: String,
    pub revision: String,
    pub target: String,
    pub diff: String,
    pub stale: bool,
    pub before: String,
    pub after: String,
}

#[derive(Serialize)]
pub struct Pending {
    pub path: String,
    pub target: String,
    pub title: String,
    pub task: bool,
    pub client: Option<String>,
    pub status: Option<String>,
    pub project: Option<String>,
}

impl Vault {
    /// Called inside agent_write, including for a dry run.
    pub fn propose_note(&self, input: &NoteInput) -> CoreResult<(Value, String)> {
        let (target, before, node) = self.plan_note(input)?;
        self.writable_path(&target)?;
        if let Some(scope) = super::review::current_scope().filter(|s| !s.allows(&target)) {
            return Err(super::review::scope_error(&target, &scope));
        }
        let after = render_node(before.as_deref(), &node, &target)?.text;
        if after.len() > MAX_BYTES || before.as_ref().is_some_and(|s| s.len() > MAX_BYTES) {
            return Err(CoreError::Invalid(
                "Review supports notes up to 96 KiB.".into(),
            ));
        }
        let parent = target.rsplit_once('/').map_or("", |(dir, _)| dir);
        let id = uuid::Uuid::new_v4();
        let path = self.unique_path(parent, &format!("review-{id}"), ".md")?;
        self.writable_path(&path)?;
        if let Some(scope) = super::review::current_scope().filter(|s| !s.allows(&path)) {
            return Err(super::review::scope_error(&path, &scope));
        }
        let diff = line_diff(before.as_deref().unwrap_or(""), &after);
        let payload = Payload {
            target: target.clone(),
            base_hash: before.as_deref().map(content_hash),
            after,
        };
        let mut fields = node.frontmatter.clone();
        self.conventions().apply(&target, &mut fields);
        let task = fields.node_type.is_actionable();
        let raw = format!("---\ntype: {KIND}\ntitle: {}\nreview_target: {}\nreview_task: {task}\nreview_client: {}\nreview_status: {}\nreview_project: {}\n---\n```json\n{}\n```\n",
            serde_json::to_string(&format!("Review {}", node.frontmatter.title))?, serde_json::to_string(&target)?,
            serde_json::to_string(&fields.client)?, serde_json::to_string(&fields.status)?, serde_json::to_string(&fields.project)?, serde_json::to_string(&payload)?);
        if !input.dry_run {
            self.note_absent(&path);
            let abs = self.write_file(&path, &raw)?;
            self.index_file(&abs)?;
        }
        Ok((
            json!({"path":path, "target":target, "diff":diff, "dry_run":input.dry_run}),
            format!("Proposed changes to {target}"),
        ))
    }

    pub fn pending_proposals(&self) -> CoreResult<Vec<Pending>> {
        let notes = self.index.list_all(&NodeFilter {
            node_type: Some(KIND.into()),
            ..Default::default()
        })?;
        let mut pending = Vec::new();
        for note in notes {
            let Some(fm) = self.index.frontmatter_json(&note.id)? else {
                continue;
            };
            let Some(target) = fm["review_target"].as_str() else {
                continue;
            };
            pending.push(Pending {
                path: note.path,
                target: target.into(),
                title: note.title,
                task: fm["review_task"].as_bool().unwrap_or(false),
                client: fm["review_client"].as_str().map(str::to_owned),
                status: fm["review_status"].as_str().map(str::to_owned),
                project: fm["review_project"].as_str().map(str::to_owned),
            });
        }
        Ok(pending)
    }

    pub fn proposal_preview(&self, proposal: &str) -> CoreResult<Preview> {
        let summary = self
            .index
            .get_summary_by_path(proposal)?
            .filter(|n| n.node_type == KIND)
            .ok_or_else(|| CoreError::NotFound("pending change".into()))?;
        let meta = std::fs::symlink_metadata(self.abs_path(&summary.path)?)?;
        if !meta.is_file() || meta.len() > (MAX_BYTES * 6 + 4096) as u64 {
            return Err(CoreError::Invalid("Invalid proposal file or size.".into()));
        }
        let raw = self.read_tracked(&summary.path)?;
        let (_, body) = split_frontmatter(&raw);
        let data = body
            .trim()
            .strip_prefix("```json")
            .and_then(|s| s.strip_suffix("```"))
            .ok_or_else(|| CoreError::Invalid("Invalid proposal format".into()))?;
        let payload: Payload = serde_json::from_str(data.trim())?;
        let abs = self.writable_path(&payload.target)?;
        if classify(&abs) != FileKind::Markdown
            || payload.target == proposal
            || proposal.rsplit_once('/').map(|(dir, _)| dir)
                != payload.target.rsplit_once('/').map(|(dir, _)| dir)
        {
            return Err(CoreError::Invalid(
                "A proposal must target another Markdown file in the same folder.".into(),
            ));
        }
        let before = if abs.try_exists()? {
            let meta = std::fs::symlink_metadata(&abs)?;
            if !meta.is_file() || meta.len() > MAX_BYTES as u64 {
                return Err(CoreError::Invalid(
                    "Review requires a regular Markdown file up to 96 KiB.".into(),
                ));
            }
            Some(self.read_tracked(&payload.target)?)
        } else {
            self.note_absent(&payload.target);
            None
        };
        if payload.after.len() > MAX_BYTES
            || before.as_ref().is_some_and(|text| text.len() > MAX_BYTES)
        {
            return Err(CoreError::Invalid(
                "Review supports notes up to 96 KiB.".into(),
            ));
        }
        let stale = before.as_deref().map(content_hash) != payload.base_hash;
        let before = before.unwrap_or_default();
        let diff = line_diff(&before, &payload.after);
        Ok(Preview {
            proposal: summary.path,
            revision: content_hash(&raw),
            target: payload.target,
            diff,
            stale,
            before,
            after: payload.after,
        })
    }

    /// The caller journals the target write and removal of the proposal together.
    pub fn decide_proposal(
        &self,
        path: &str,
        revision: &str,
        accept: bool,
    ) -> CoreResult<((), String)> {
        let preview = self.proposal_preview(path)?;
        if preview.revision != revision || (accept && preview.stale) {
            return Err(CoreError::Conflict(
                "The page or proposal changed. Review the current files.".into(),
            ));
        }
        if accept {
            let abs = self.write_file(&preview.target, &preview.after)?;
            self.index_file(&abs)?;
        }
        self.trash_file(path)?;
        let action = if accept { "Accepted" } else { "Dismissed" };
        Ok(((), format!("{action} changes to {}", preview.target)))
    }
}
