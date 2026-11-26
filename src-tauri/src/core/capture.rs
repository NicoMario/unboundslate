//! Natural-language quick capture: one sentence → a task.
//!
//! `"API-Konzept finalisieren tomorrow 10:00 @Acme #architecture !high 90m"`
//! becomes a title plus client, due date, estimate, priority and tags.
//! German works the same way: `"Angebot für Acme bis Freitag erstellen,
//! 2 Stunden, hohe Priorität"` or `"Erinnere mich morgen um 10 Uhr an den
//! Rückruf"`. The rules match the command planner in the UI
//! (`src/lib/planner.ts`); both are checked against the same cases in
//! `tests/capture-cases.json`. Agents use it through the `quick_capture` MCP
//! tool, people through the ⌥Space window.
//!
//! `intent` says whether the sentence is clearly a task (an explicit
//! `task …` / `+ …` / `remind me …`, or a recognised date or known client).
//! The ⌘K line only offers to create a task when it is; everything else
//! searches and navigates.

use chrono::{Datelike, Duration, NaiveDate, NaiveDateTime, Weekday};
use once_cell::sync::Lazy;
use regex::{Captures, Regex};
use serde::{Deserialize, Serialize};

use super::error::{CoreError, CoreResult};
use super::index::{NodeFilter, NodeSummary};
use super::vault::{slugify, TaskInput, Vault};

/// What a capture sentence means, before anything is written.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Capture {
    pub title: String,
    /// A known client (exact name) or, if none matched, `@unknown` / the scope.
    pub client: Option<String>,
    /// `@name` that is not a known client.
    pub unknown_client: Option<String>,
    /// `YYYY-MM-DD`, or `YYYY-MM-DDTHH:MM` when a time was given.
    pub due_date: Option<String>,
    pub duration_minutes: Option<u32>,
    pub priority_score: Option<f64>,
    pub tags: Vec<String>,
    /// Vault path the task would be written to.
    pub path: String,
    pub warnings: Vec<String>,
    // --- conventions/ux ---
    /// The sentence started with `task`, `+`, `todo`, `remind me`, `Aufgabe`, …
    #[serde(default)]
    pub explicit: bool,
    /// Clearly a task: explicit, or with a recognised date or known client.
    #[serde(default)]
    pub intent: bool,
}

/// Month prefixes (English and German) and their numbers.
const MONTHS: [(&str, u32); 15] = [
    ("jan", 1),
    ("feb", 2),
    ("mar", 3),
    ("mär", 3),
    ("apr", 4),
    ("may", 5),
    ("mai", 5),
    ("jun", 6),
    ("jul", 7),
    ("aug", 8),
    ("sep", 9),
    ("oct", 10),
    ("okt", 10),
    ("nov", 11),
    ("dec", 12),
];
/// German "dez" (December) is matched separately to keep the table short.
const DEZ: &str = "dez";

fn re(s: &str) -> Regex {
    Regex::new(s).expect("valid capture regex")
}

// Every pattern starts with a whitespace and ends with a `tail` group that is
// put back, so matching works like the lookaheads of the TypeScript planner.
// Words before a date: due, by, on (English), bis, am, zum, ab (German).
const DUE_WORD: &str = r"(?:(?:due|by|on|bis|am|zum|ab)\s+)?";
static DURATION: Lazy<Regex> = Lazy::new(|| {
    re(r"(?i)\s(?:for\s+|für\s+)?([0-9]+(?:[.,][0-9]+)?)\s*(h|hrs?|hours?|std\.?|stunden?|m|mins?|minutes?|minuten)(?P<tail>[\s,;])")
});
static ISO: Lazy<Regex> = Lazy::new(|| re(&format!(r"(?i)\s{DUE_WORD}([0-9]{{4}})-([0-9]{{2}})-([0-9]{{2}})(?P<tail>[\s,;])")));
static DOTTED: Lazy<Regex> = Lazy::new(|| re(&format!(r"(?i)\s{DUE_WORD}([0-9]{{1,2}})\.([0-9]{{1,2}})\.([0-9]{{4}})?(?P<tail>[\s,;])")));
static DAY_MONTH: Lazy<Regex> = Lazy::new(|| {
    let names: Vec<&str> = MONTHS.iter().map(|(m, _)| *m).chain([DEZ]).collect();
    re(&format!(r"(?i)\s{DUE_WORD}([0-9]{{1,2}})\.?\s+({})[\p{{L}}]*\.?(?P<tail>[\s,;])", names.join("|")))
});
static RELATIVE: Lazy<Regex> =
    Lazy::new(|| re(&format!(r"(?i)\s{DUE_WORD}(today|tonight|tomorrow|tmrw|heute|übermorgen|uebermorgen|morgen)(?P<tail>[\s,;])")));
static IN_N: Lazy<Regex> = Lazy::new(|| re(r"(?i)\s(?:due\s+|bis\s+)?in\s+([0-9]+)\s+(days?|weeks?|tagen?|wochen?)(?P<tail>[\s,;])"));
static NEXT_WEEK: Lazy<Regex> =
    Lazy::new(|| re(&format!(r"(?i)\s{DUE_WORD}(?:next\s+week|(?:nächste|naechste|kommende)[nr]?\s+woche)(?P<tail>[\s,;])")));
static WEEKDAY: Lazy<Regex> = Lazy::new(|| re(&format!(r"(?i)\s{DUE_WORD}(next\s+)?(mon|tue|wed|thu|fri|sat|sun)(?:day|sday|nesday|rsday|urday|s|rs|r)?\.?(?P<tail>[\s,;])")));
static WEEKDAY_DE: Lazy<Regex> = Lazy::new(|| {
    re(&format!(
        r"(?i)\s{DUE_WORD}((?:nächste|naechste|kommende)[nr]?\s+)?(montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonnabend|sonntag)s?(?P<tail>[\s,;])"
    ))
});
static TIME: Lazy<Regex> = Lazy::new(|| re(r"(?i)\s(?:(?:at|um|gegen|ab)\s+)?([01]?[0-9]|2[0-3]):([0-5][0-9])(?:\s*uhr)?(?P<tail>[\s,;])"));
static TIME_WORD: Lazy<Regex> =
    Lazy::new(|| re(r"(?i)\s(?:(?:at|um|gegen|ab)\s+)?([0-9]{1,2})(?:\.([0-5][0-9]))?\s*(uhr|am|pm)(?P<tail>[\s,;])"));
static P_HIGH: Lazy<Regex> = Lazy::new(|| re(r"(?i)\s(?:!high|!!+|p1|hohe\s+prio(?:rität|ritaet)?|prio(?:rität|ritaet)?\s+hoch|dringend)(?P<tail>[\s,;])"));
static P_MED: Lazy<Regex> = Lazy::new(|| re(r"(?i)\s(?:!med|!|p2|mittlere\s+prio(?:rität|ritaet)?)(?P<tail>[\s,;])"));
static P_LOW: Lazy<Regex> = Lazy::new(|| re(r"(?i)\s(?:!low|p3|niedrige\s+prio(?:rität|ritaet)?|prio(?:rität|ritaet)?\s+niedrig)(?P<tail>[\s,;])"));
static TAG: Lazy<Regex> = Lazy::new(|| re(r"\s#([\p{L}0-9_-]+)(?P<tail>[\s,;])"));
static AT_CLIENT: Lazy<Regex> = Lazy::new(|| re(r"\s@([\p{L}0-9][\p{L}0-9_-]*)(?P<tail>[\s,;])"));
static PREFIX: Lazy<Regex> = Lazy::new(|| {
    re(r"(?i)^(?:\+\s*|(?:add|new|create|capture|todo|task|aufgabe|neue\s+aufgabe)(?:\s+task)?\s*[:\-]?\s+|(?:remind\s+me|erinnere\s+mich)(?:\s+(?:to|daran))?\s*,?\s+)")
});
static REMIND: Lazy<Regex> = Lazy::new(|| re(r"(?i)^(?:remind\s+me|erinnere\s+mich)\b"));
static REMIND_REST: Lazy<Regex> = Lazy::new(|| re(r"(?i)^(?:an\s+(?:den|die|das|dem)\s+|an\s+|to\s+|dass\s+)"));
static SPACES: Lazy<Regex> = Lazy::new(|| re(r"\s+"));
static COMMAS: Lazy<Regex> = Lazy::new(|| re(r"\s*([,;])(?:\s*[,;])*"));
static TRAILING: Lazy<Regex> = Lazy::new(|| re(r"[\s,.;:-]+$"));
static LEADING: Lazy<Regex> = Lazy::new(|| re(r"^[\s,.;:-]+"));

/// Remove the first match of `re` from `rest` if `f` accepts it.
fn take(rest: &mut String, re: &Regex, f: impl FnOnce(&Captures) -> bool) -> bool {
    let Some(c) = re.captures(rest) else { return false };
    if !f(&c) {
        return false;
    }
    let m = c.get(0).expect("whole match");
    let tail = c.name("tail").map_or("", |t| t.as_str());
    *rest = format!("{} {tail}{}", &rest[..m.start()], &rest[m.end()..]);
    true
}

fn next_weekday(today: NaiveDate, day: Weekday) -> NaiveDate {
    let delta = (day.num_days_from_sunday() as i64 - today.weekday().num_days_from_sunday() as i64).rem_euclid(7);
    today + Duration::days(if delta == 0 { 7 } else { delta })
}

fn week_start(d: NaiveDate) -> NaiveDate {
    d - Duration::days(d.weekday().num_days_from_monday() as i64)
}

fn weekday_from(prefix: &str) -> Weekday {
    match prefix.to_lowercase().as_str() {
        "mon" | "montag" => Weekday::Mon,
        "tue" | "dienstag" => Weekday::Tue,
        "wed" | "mittwoch" => Weekday::Wed,
        "thu" | "donnerstag" => Weekday::Thu,
        "fri" | "freitag" => Weekday::Fri,
        "sat" | "samstag" | "sonnabend" => Weekday::Sat,
        _ => Weekday::Sun,
    }
}

fn month_from(name: &str) -> u32 {
    let n = name.to_lowercase();
    if n.starts_with(DEZ) {
        return 12;
    }
    MONTHS.iter().find(|(m, _)| n.starts_with(m)).map_or(1, |(_, i)| *i)
}

fn capitalize(s: &str) -> String {
    let mut c = s.chars();
    match c.next() {
        Some(f) => f.to_uppercase().collect::<String>() + c.as_str(),
        None => String::new(),
    }
}

/// Parse a capture sentence. `clients` are the known client names, `scope`
/// is used when the sentence names no client, `now` is local time.
pub fn parse(text: &str, clients: &[String], scope: Option<&str>, now: NaiveDateTime) -> Capture {
    let trimmed = text.trim();
    let explicit = PREFIX.is_match(trimmed);
    let remind = REMIND.is_match(trimmed);
    let cleaned = PREFIX.replace(trimmed, "");
    let mut rest = format!(" {cleaned} ");
    let today = now.date();
    let mut out = Capture { explicit, ..Default::default() };
    let mut due: Option<NaiveDate> = None;

    take(&mut rest, &DURATION, |m| {
        let v: f64 = m[1].replace(',', ".").parse().unwrap_or(0.0);
        let unit = m[2].to_lowercase();
        let hours = unit.starts_with('h') || unit.starts_with("st");
        out.duration_minutes = Some((if hours { v * 60.0 } else { v }).round() as u32);
        true
    });

    take(&mut rest, &ISO, |m| {
        due = NaiveDate::from_ymd_opt(m[1].parse().unwrap_or(0), m[2].parse().unwrap_or(0), m[3].parse().unwrap_or(0));
        due.is_some()
    });
    if due.is_none() {
        take(&mut rest, &DOTTED, |m| {
            let (d, mo) = (m[1].parse().unwrap_or(0), m[2].parse().unwrap_or(0));
            let explicit = m.get(3).and_then(|y| y.as_str().parse().ok());
            let y = explicit.unwrap_or(today.year());
            let mut date = NaiveDate::from_ymd_opt(y, mo, d);
            if explicit.is_none() && date.is_some_and(|x| x < today) {
                date = NaiveDate::from_ymd_opt(y + 1, mo, d);
            }
            due = date;
            due.is_some()
        });
    }
    if due.is_none() {
        take(&mut rest, &DAY_MONTH, |m| {
            let mi = month_from(&m[2]);
            let d = m[1].parse().unwrap_or(0);
            let mut date = NaiveDate::from_ymd_opt(today.year(), mi, d);
            if date.is_some_and(|x| x < today) {
                date = NaiveDate::from_ymd_opt(today.year() + 1, mi, d);
            }
            due = date;
            due.is_some()
        });
    }
    if due.is_none() {
        take(&mut rest, &RELATIVE, |m| {
            let w = m[1].to_lowercase();
            due = Some(match w.as_str() {
                "today" | "tonight" | "heute" => today,
                "übermorgen" | "uebermorgen" => today + Duration::days(2),
                _ => today + Duration::days(1),
            });
            true
        });
    }
    if due.is_none() {
        take(&mut rest, &IN_N, |m| {
            let n: i64 = m[1].parse().unwrap_or(0);
            let days = if m[2].to_lowercase().starts_with('w') { n * 7 } else { n };
            due = Some(today + Duration::days(days));
            true
        });
    }
    if due.is_none() {
        take(&mut rest, &NEXT_WEEK, |_| {
            due = Some(next_weekday(today, Weekday::Mon));
            true
        });
    }
    if due.is_none() {
        for wd in [&*WEEKDAY, &*WEEKDAY_DE] {
            if due.is_some() {
                break;
            }
            take(&mut rest, wd, |m| {
                let mut d = next_weekday(today, weekday_from(&m[2]));
                // "next friday" / "nächsten Freitag" means the one in the coming week, not this week's.
                if m.get(1).is_some() && week_start(d) == week_start(today) {
                    d += Duration::days(7);
                }
                due = Some(d);
                true
            });
        }
    }
    // A time of day only counts together with a date ("tomorrow 10:00", "morgen um 10 Uhr").
    let mut time: Option<(u32, u32)> = None;
    if due.is_some() {
        take(&mut rest, &TIME, |m| {
            time = Some((m[1].parse().unwrap_or(0), m[2].parse().unwrap_or(0)));
            true
        });
        if time.is_none() {
            take(&mut rest, &TIME_WORD, |m| {
                let mut h: u32 = m[1].parse().unwrap_or(99);
                let mi: u32 = m.get(2).and_then(|x| x.as_str().parse().ok()).unwrap_or(0);
                match m[3].to_lowercase().as_str() {
                    "pm" if h < 12 => h += 12,
                    "am" if h == 12 => h = 0,
                    _ => {}
                }
                if h > 23 {
                    return false;
                }
                time = Some((h, mi));
                true
            });
        }
    }
    out.due_date = due.map(|d| match time {
        Some((h, mi)) => format!("{}T{h:02}:{mi:02}", d.format("%Y-%m-%d")),
        None => d.format("%Y-%m-%d").to_string(),
    });

    if !take(&mut rest, &P_HIGH, |_| true) {
        if !take(&mut rest, &P_MED, |_| true) {
            if take(&mut rest, &P_LOW, |_| true) {
                out.priority_score = Some(40.0);
            }
        } else {
            out.priority_score = Some(70.0);
        }
    } else {
        out.priority_score = Some(90.0);
    }

    loop {
        let mut tag = None;
        if !take(&mut rest, &TAG, |m| {
            tag = Some(m[1].to_lowercase());
            true
        }) {
            break;
        }
        out.tags.extend(tag);
    }

    // Client: a known name anywhere, or "for X" / "für X" / "bei X" / "@X" with its first word.
    let mut known: Vec<&String> = clients.iter().collect();
    known.sort_by_key(|c| std::cmp::Reverse(c.chars().count()));
    for c in known {
        let full = re(&format!(r"(?i)\s(?:for\s+|für\s+|fuer\s+|bei\s+|an\s+|@)?{}(?P<tail>\s|[.,;])", regex::escape(c)));
        if take(&mut rest, &full, |_| true) {
            out.client = Some(c.clone());
            break;
        }
        let first = c.split(' ').next().unwrap_or("");
        if first.chars().count() > 2 {
            let short = re(&format!(r"(?i)\s(?:for\s+|für\s+|fuer\s+|bei\s+|an\s+|@){}(?P<tail>\s|[.,;])", regex::escape(first)));
            if take(&mut rest, &short, |_| true) {
                out.client = Some(c.clone());
                break;
            }
        }
    }
    let named = out.client.is_some();
    if out.client.is_none() {
        take(&mut rest, &AT_CLIENT, |m| {
            out.unknown_client = Some(m[1].to_string());
            true
        });
    }

    let collapsed = SPACES.replace_all(&rest, " ");
    let commas = COMMAS.replace_all(collapsed.trim(), "$1");
    let mut title = LEADING.replace(&TRAILING.replace(&commas, ""), "").to_string();
    if remind {
        title = REMIND_REST.replace(&title, "").to_string();
    }
    out.title = capitalize(title.trim());
    out.intent = explicit || due.is_some() || named;
    out.client = out.client.or_else(|| out.unknown_client.clone()).or_else(|| scope.map(str::to_string));
    let folder = match &out.client {
        Some(c) => format!("clients/{}/tasks", slugify(c)),
        None => "tasks".into(),
    };
    out.path = format!("{folder}/{}.md", slugify(&out.title));
    if out.title.is_empty() {
        out.warnings.push("Nothing to capture: the sentence has no title.".into());
    }
    if due.is_some_and(|d| d < today) {
        out.warnings.push(format!("The due date {} is in the past.", out.due_date.as_deref().unwrap_or_default()));
    }
    if let Some(u) = out.unknown_client.as_ref().filter(|_| out.client.as_ref() == out.unknown_client.as_ref()) {
        out.warnings.push(format!("“{u}” is not a known client yet. Add a client note to give it a tier."));
    }
    out
}

impl Capture {
    pub fn to_task_input(&self) -> TaskInput {
        TaskInput {
            title: Some(self.title.clone()),
            client: self.client.clone(),
            status: Some("todo".into()),
            due_date: self.due_date.clone(),
            duration_minutes: self.duration_minutes,
            priority_score: self.priority_score,
            tags: (!self.tags.is_empty()).then(|| self.tags.clone()),
            ..Default::default()
        }
    }
}

impl Vault {
    /// Parse a capture sentence against this vault's clients and open tasks.
    pub fn parse_capture(&self, text: &str, scope: Option<&str>, now: NaiveDateTime) -> CoreResult<Capture> {
        let clients: Vec<String> = self.index.clients()?.into_iter().map(|c| c.name).filter(|c| c != "(no client)").collect();
        let mut cap = parse(text, &clients, scope, now);
        // --- conventions/ux --- the path the vault's conventions give
        if !cap.title.is_empty() {
            cap.path = self.conventional_path("task", cap.client.as_deref(), &cap.title, None)?;
        }
        if !cap.title.is_empty() {
            let open: Vec<NodeSummary> = self.index.list_all(&NodeFilter { ..Default::default() })?; // --- performance --- no row cap
            let dup = open.iter().find(|n| {
                matches!(n.node_type.as_str(), "task" | "story" | "epic")
                    && n.title.eq_ignore_ascii_case(&cap.title)
                    && !matches!(n.status.as_deref(), Some("done" | "closed" | "cancelled" | "canceled"))
            });
            if let Some(d) = dup {
                cap.warnings.push(format!(
                    "An open task with this title exists already{}.",
                    d.client.as_deref().map(|c| format!(" for {c}")).unwrap_or_default()
                ));
            }
        }
        Ok(cap)
    }

    /// Parse and create the task. Returns the capture and the new node.
    pub fn capture_task(&self, text: &str, scope: Option<&str>, now: NaiveDateTime) -> CoreResult<(Capture, NodeSummary)> {
        let cap = self.parse_capture(text, scope, now)?;
        if cap.title.is_empty() {
            return Err(CoreError::Invalid("nothing to capture: the sentence has no title".into()));
        }
        let node = self.upsert_task(cap.to_task_input())?;
        Ok((cap, node))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[derive(Deserialize)]
    struct Case {
        input: String,
        now: String,
        #[serde(default)]
        scope: Option<String>,
        expect: Expect,
    }

    #[derive(Deserialize)]
    struct Expect {
        title: String,
        #[serde(default)]
        client: Option<String>,
        #[serde(default)]
        due: Option<String>,
        #[serde(default)]
        minutes: Option<u32>,
        #[serde(default)]
        priority: Option<f64>,
        #[serde(default)]
        tags: Vec<String>,
        #[serde(default)]
        intent: Option<bool>,
    }

    #[derive(Deserialize)]
    struct Cases {
        clients: Vec<String>,
        cases: Vec<Case>,
    }

    /// The same cases run in Vitest against the UI planner (src/lib/capture.test.ts).
    #[test]
    fn shared_capture_cases() {
        let cases: Cases = serde_json::from_str(include_str!("../../tests/capture-cases.json")).unwrap();
        for c in cases.cases {
            let now = NaiveDateTime::parse_from_str(&c.now, "%Y-%m-%dT%H:%M").unwrap();
            let got = parse(&c.input, &cases.clients, c.scope.as_deref(), now);
            assert_eq!(got.title, c.expect.title, "title of `{}`", c.input);
            assert_eq!(got.client, c.expect.client, "client of `{}`", c.input);
            assert_eq!(got.due_date, c.expect.due, "due of `{}`", c.input);
            assert_eq!(got.duration_minutes, c.expect.minutes, "minutes of `{}`", c.input);
            assert_eq!(got.priority_score, c.expect.priority, "priority of `{}`", c.input);
            assert_eq!(got.tags, c.expect.tags, "tags of `{}`", c.input);
            if let Some(i) = c.expect.intent {
                assert_eq!(got.intent, i, "intent of `{}`", c.input);
            }
        }
    }

    #[test]
    fn capture_writes_a_task_and_warns() {
        let dir = tempfile::tempdir().unwrap();
        super::super::demo::write_demo_vault(dir.path()).unwrap();
        let v = Vault::open_ephemeral(dir.path()).unwrap();
        v.full_scan().unwrap();
        let now = NaiveDateTime::parse_from_str("2026-11-25T09:40", "%Y-%m-%dT%H:%M").unwrap();
        let p = v.parse_capture("Deploy EU cluster tomorrow", None, now).unwrap();
        assert!(p.warnings.iter().any(|w| w.contains("exists already")), "{:?}", p.warnings);
        let (cap, node) = v.capture_task("Draft offer for Acme fri 2h p1 #sales", None, now).unwrap();
        assert_eq!(cap.client.as_deref(), Some("Acme Corp"));
        assert_eq!(node.path, "clients/acme-corp/tasks/draft-offer.md");
        assert_eq!(node.due_date.as_deref(), Some("2026-11-27"));
        assert_eq!(node.duration_minutes, Some(120));
        assert!(v.capture_task("  #only-a-tag ", None, now).is_err());
    }
}
