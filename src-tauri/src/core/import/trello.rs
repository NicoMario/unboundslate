//! Trello importer: a board export (Board menu → Print, export and share →
//! Export as JSON) becomes a database note and one task note per card.
//!
//! * Lists → the `status` select, options in list order; the board view is
//!   grouped by it. Closed lists stay as options at their position.
//! * Card description → body (Trello descriptions are Markdown already),
//!   checklists → `- [ ]` / `- [x]` under `## <checklist>`, comments →
//!   `## Comments`, attachments → `## Attachments`.
//! * Labels → `tags` (multi-select, label colour when unnamed), due and
//!   start dates, `done` (due complete), members → `assignee` (first) and
//!   `members` (all), card link → `trello_url`, archived → `archived: true`.
//! * Uploaded attachments are copied into `assets/trello/<board>/` when the
//!   file lies next to the JSON (in `attachments/` or beside it); the export
//!   itself only holds download links that need a Trello login.
//! * The cover: an image attachment → `cover` (files), a colour → `cover_color`.

use std::collections::HashMap;
use std::path::{Path, PathBuf};

use serde_json::{json, Value};

use super::plan::{Content, ImportPlan};
use super::util::{self, database_node, frontmatter, prop, set, str_of, view};
use crate::core::database::Filter;
use crate::core::error::{CoreError, CoreResult};
use crate::core::node::{DueDate, Node, NodeType};
use crate::core::vault::slugify;

fn arr<'a>(v: &'a Value, key: &str) -> &'a [Value] {
    v.get(key).and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[])
}

fn pos(v: &Value) -> f64 {
    util::num_of(v, "pos").unwrap_or(0.0)
}

fn is_image(name: &str) -> bool {
    let n = name.to_ascii_lowercase();
    [".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".heic"].iter().any(|e| n.ends_with(e))
}

/// A local copy of an uploaded attachment next to the export, if present.
fn local_attachment(base: &Path, card_id: &str, name: &str) -> Option<PathBuf> {
    let file = Path::new(name).file_name()?;
    [base.join("attachments").join(card_id).join(file), base.join("attachments").join(file), base.join(file)]
        .into_iter()
        .find(|p| p.is_file())
}

pub fn plan(source: &Path, dest: &str) -> CoreResult<ImportPlan> {
    let text = std::fs::read_to_string(source)?;
    let board: Value = serde_json::from_str(&text).map_err(|e| CoreError::Invalid(format!("not a Trello board export: {e}")))?;
    if board.get("cards").is_none() || board.get("lists").is_none() {
        return Err(CoreError::Invalid("not a Trello board export: `cards` and `lists` are missing".into()));
    }
    let base = source.parent().unwrap_or(Path::new("."));
    let mut plan = ImportPlan::default();
    let board_name = util::clean_title(str_of(&board, "name"));
    let board_slug = slugify(&board_name);
    let rows_folder = format!("{dest}/{board_slug}");

    let mut lists: Vec<&Value> = arr(&board, "lists").iter().collect();
    lists.sort_by(|a, b| pos(a).total_cmp(&pos(b)));
    let list_name: HashMap<&str, String> = lists.iter().map(|l| (str_of(l, "id"), util::clean_title(str_of(l, "name")))).collect();
    let closed_lists: Vec<String> = lists.iter().filter(|l| l["closed"] == true).map(|l| util::clean_title(str_of(l, "name"))).collect();

    let labels: HashMap<&str, String> = arr(&board, "labels")
        .iter()
        .map(|l| {
            let name = str_of(l, "name").trim();
            (str_of(l, "id"), if name.is_empty() { str_of(l, "color").to_string() } else { name.to_string() })
        })
        .filter(|(_, n)| !n.is_empty())
        .collect();
    let members: HashMap<&str, String> = arr(&board, "members")
        .iter()
        .map(|m| (str_of(m, "id"), if str_of(m, "fullName").is_empty() { str_of(m, "username").to_string() } else { str_of(m, "fullName").to_string() }))
        .collect();
    let mut checklists: HashMap<&str, Vec<&Value>> = HashMap::new();
    for c in arr(&board, "checklists") {
        checklists.entry(str_of(c, "idCard")).or_default().push(c);
    }
    let mut comments: HashMap<&str, Vec<&Value>> = HashMap::new();
    for a in arr(&board, "actions").iter().filter(|a| str_of(a, "type") == "commentCard") {
        if let Some(id) = a.pointer("/data/card/id").and_then(Value::as_str) {
            comments.entry(id).or_default().push(a);
        }
    }
    let other_actions = arr(&board, "actions").iter().filter(|a| str_of(a, "type") != "commentCard").count();
    if other_actions > 0 {
        plan.warn(format!("{other_actions} activity entries (moves, edits) are not imported; only comments are"));
    }

    let mut label_options: Vec<String> = Vec::new();
    for l in arr(&board, "labels") {
        if let Some(n) = labels.get(str_of(l, "id")) {
            if !label_options.contains(n) {
                label_options.push(n.clone());
            }
        }
    }

    let mut cards: Vec<&Value> = arr(&board, "cards").iter().collect();
    cards.sort_by(|a, b| {
        let la = lists.iter().position(|l| str_of(l, "id") == str_of(a, "idList"));
        let lb = lists.iter().position(|l| str_of(l, "id") == str_of(b, "idList"));
        la.cmp(&lb).then(pos(a).total_cmp(&pos(b)))
    });
    let asset_folder = format!("assets/trello/{board_slug}");
    let mut missing_files = 0;

    for card in cards {
        let card_id = str_of(card, "id");
        let title = util::clean_title(str_of(card, "name"));
        let mut fm = frontmatter(&title, NodeType::Task, &format!("trello:{card_id}"), "trello");
        fm.status = list_name.get(str_of(card, "idList")).cloned();
        fm.due_date = card.get("due").and_then(Value::as_str).and_then(util::instant_local).map(DueDate::DateTime);
        fm.start_date = card.get("start").and_then(Value::as_str).and_then(util::instant_local).map(DueDate::DateTime);
        fm.tags = arr(card, "idLabels").iter().filter_map(|l| l.as_str().and_then(|id| labels.get(id)).cloned()).collect();
        let people: Vec<String> = arr(card, "idMembers").iter().filter_map(|m| m.as_str().and_then(|id| members.get(id)).cloned()).collect();
        if let Some(first) = people.first() {
            set(&mut fm, "assignee", first.clone());
        }
        if people.len() > 1 {
            set(&mut fm, "members", json!(people));
        }
        if card["dueComplete"] == true {
            set(&mut fm, "done", true);
        }
        if card["closed"] == true {
            set(&mut fm, "archived", true);
        }
        set(&mut fm, "trello_url", str_of(card, "shortUrl"));
        set(&mut fm, "trello_id", card_id);

        // Attachments: local copies become assets, the rest stay links.
        let mut attachment_lines = Vec::new();
        let mut copied: HashMap<&str, String> = HashMap::new();
        for a in arr(card, "attachments") {
            let name = str_of(a, "name");
            let url = str_of(a, "url");
            let upload = a["isUpload"] == true;
            match upload.then(|| local_attachment(base, card_id, name)).flatten() {
                Some(file) => {
                    let fname = file.file_name().map(|f| f.to_string_lossy().to_string()).unwrap_or_default();
                    let target = plan.unique_path(&format!("{asset_folder}/{}", slugify(&title)), fname.rsplit_once('.').map_or(&fname, |(s, _)| s), &format!(".{}", fname.rsplit_once('.').map_or("bin", |(_, e)| e).to_ascii_lowercase()));
                    plan.add_asset(target.clone(), Content::Copy(file));
                    attachment_lines.push(if is_image(name) { format!("![{name}](/{target})") } else { format!("- [{name}](/{target})") });
                    copied.insert(str_of(a, "id"), target);
                }
                None => {
                    if upload {
                        missing_files += 1;
                    }
                    attachment_lines.push(format!("- [{}]({url})", if name.is_empty() { url } else { name }));
                }
            }
        }
        if let Some(cover) = card.get("cover") {
            if let Some(path) = cover.get("idAttachment").and_then(Value::as_str).and_then(|id| copied.get(id)) {
                set(&mut fm, "cover", json!([path]));
            } else if let Some(color) = cover.get("color").and_then(Value::as_str) {
                set(&mut fm, "cover_color", color);
            }
        }

        let mut body = format!("# {title}\n\n");
        let desc = str_of(card, "desc").trim();
        if !desc.is_empty() {
            body.push_str(desc);
            body.push_str("\n\n");
        }
        let mut lists_of_card = checklists.remove(card_id).unwrap_or_default();
        lists_of_card.sort_by(|a, b| pos(a).total_cmp(&pos(b)));
        for c in lists_of_card {
            body.push_str(&format!("## {}\n\n", util::clean_title(str_of(c, "name"))));
            let mut items: Vec<&Value> = arr(c, "checkItems").iter().collect();
            items.sort_by(|a, b| pos(a).total_cmp(&pos(b)));
            for i in items {
                let done = str_of(i, "state") == "complete";
                body.push_str(&format!("- [{}] {}\n", if done { "x" } else { " " }, str_of(i, "name").trim()));
            }
            body.push('\n');
        }
        if !attachment_lines.is_empty() {
            body.push_str("## Attachments\n\n");
            body.push_str(&attachment_lines.join("\n"));
            body.push_str("\n\n");
        }
        let mut card_comments = comments.remove(card_id).unwrap_or_default();
        card_comments.sort_by_key(|a| str_of(a, "date").to_string());
        if !card_comments.is_empty() {
            body.push_str("## Comments\n\n");
            for a in card_comments {
                let who = a.pointer("/memberCreator/fullName").and_then(Value::as_str).unwrap_or("Someone");
                let when = util::instant_local(str_of(a, "date")).map(|d| d.format("%Y-%m-%d %H:%M").to_string()).unwrap_or_default();
                let text = a.pointer("/data/text").and_then(Value::as_str).unwrap_or("").trim();
                body.push_str(&format!("**{who}** · {when}\n\n{text}\n\n"));
            }
        }
        let path = plan.unique_path(&rows_folder, &title, ".md");
        plan.add_node(path, "task", &Node::new(fm, body.trim_end().to_string() + "\n"))?;
    }
    if missing_files > 0 {
        plan.warn(format!(
            "{missing_files} uploaded attachments are only linked: the JSON export holds download links that need a Trello login. Put the files in an `attachments` folder next to the JSON to copy them."
        ));
    }
    if !closed_lists.is_empty() {
        plan.warn(format!("Archived lists kept as status values: {}", closed_lists.join(", ")));
    }

    let statuses: Vec<String> = lists.iter().map(|l| util::clean_title(str_of(l, "name"))).collect();
    let properties = vec![
        prop("status", "List", "select", statuses),
        prop("tags", "Labels", "multi_select", label_options),
        prop("assignee", "Members", "person", vec![]),
        prop("due_date", "Due", "date", vec![]),
        prop("start_date", "Start", "date", vec![]),
        prop("done", "Complete", "checkbox", vec![]),
        prop("cover", "Cover", "files", vec![]),
        prop("trello_url", "Trello", "url", vec![]),
        prop("archived", "Archived", "checkbox", vec![]),
    ];
    let open = Filter { key: "archived".into(), op: "empty".into(), value: Value::Null };
    let mut board_view = view("Board", "board", Some("status"));
    board_view.filter = vec![open.clone()];
    let mut table = view("Table", "table", None);
    table.filter = vec![open];
    let mut archive = view("Archived", "table", None);
    archive.filter = vec![Filter { key: "archived".into(), op: "not_empty".into(), value: Value::Null }];
    let desc = str_of(&board, "desc").trim();
    let body = format!(
        "# {board_name}\n\n{}Imported from Trello{}.\n",
        if desc.is_empty() { String::new() } else { format!("{desc}\n\n") },
        match str_of(&board, "url") {
            "" => String::new(),
            u => format!(" ({u})"),
        }
    );
    let db = database_node(&board_name, &format!("trello:board:{}", str_of(&board, "id")), "trello", &rows_folder, &properties, &[board_view, table, archive], body)?;
    let db_path = plan.unique_path(dest, &board_name, ".md");
    plan.add_node(db_path, "database", &db)?;
    Ok(plan)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::import::{apply, fixtures, preview};
    use crate::core::vault::Vault;

    #[test]
    fn board_becomes_a_database_with_card_notes() {
        let plan = plan(&fixtures::path("trello/board.json"), "imported/trello").unwrap();
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::open_ephemeral(dir.path()).unwrap();
        let p = preview(&vault, &plan).unwrap();
        assert_eq!((p.counts["task"], p.counts["database"], p.counts["asset"]), (4, 1, 1), "{p:?}");
        assert_eq!(p.conflicts, 0);
        assert!(p.warnings.iter().any(|w| w.contains("Old ideas")));

        let report = apply(&vault, &plan).unwrap();
        assert!(report.errors.is_empty(), "{report:?}");
        let card = std::fs::read_to_string(dir.path().join("imported/trello/website-relaunch/design-the-new-homepage.md")).unwrap();
        for needle in [
            "status: Doing",
            "- Content",
            "- Urgent",
            "assignee: Ana Example",
            "- Ben Sample",
            "due_date: 2026-12-0",
            "trello_url: https://trello.com/c/Hp12Ab34",
            "cover:\n- assets/trello/website-relaunch/design-the-new-homepage/wireframe.png",
            "Keep it **simple**",
            "## Sections\n\n- [x] Hero image\n- [ ] Opening hours",
            "![wireframe.png](/assets/trello/website-relaunch/design-the-new-homepage/wireframe.png)",
            "- [Competitor site](https://example.com/bakery)",
            "## Comments",
            "**Ana Example** · 2026-11-20",
        ] {
            assert!(card.contains(needle), "missing `{needle}` in\n{card}");
        }
        assert!(card.find("First draft").unwrap() < card.find("Wireframe looks good").unwrap(), "comments in date order");
        assert!(dir.path().join("assets/trello/website-relaunch/design-the-new-homepage/wireframe.png").exists());
        let about = std::fs::read_to_string(dir.path().join("imported/trello/website-relaunch/write-the-about-page.md")).unwrap();
        assert!(about.contains("- blue") && about.contains("cover_color: purple"), "{about}");
        let blog = std::fs::read_to_string(dir.path().join("imported/trello/website-relaunch/start-a-blog.md")).unwrap();
        assert!(blog.contains("archived: true"));

        // The database reads the rows: board columns in list order, archived cards hidden.
        let db = vault.query_database("Website Relaunch", Some("Board"), &[], None).unwrap();
        let cols: Vec<_> = db.groups.iter().map(|g| g.value.clone().unwrap_or_default()).collect();
        assert_eq!(cols[..4], ["To Do", "Doing", "Done", "Old ideas"]);
        assert_eq!(db.rows.len(), 3);
        let home = db.rows.iter().find(|r| r.title == "Design the new homepage").unwrap();
        assert_eq!(home.checklist, Some((1, 2)));
        assert!(home.cover.as_deref().unwrap().ends_with("wireframe.png"));

        // Re-running skips every file.
        let again = apply(&vault, &plan).unwrap();
        assert!(again.created.is_empty());
        assert_eq!(again.skipped.len(), 6);
    }

    #[test]
    fn rejects_other_json() {
        let dir = tempfile::tempdir().unwrap();
        let f = dir.path().join("x.json");
        std::fs::write(&f, r#"{"name":"x"}"#).unwrap();
        assert!(plan(&f, "t").is_err());
    }
}
