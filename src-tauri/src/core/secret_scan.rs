//! --- data safety ---
//! Detection of likely secrets in notes (API keys, OAuth client secrets,
//! private keys, tokens and `password: …` assignments).
//!
//! Used to
//! - warn in `get_node_context` / `get_vault_overview` and in the app,
//! - mask the values in semantic chunks (they are stored in the index and
//!   returned as search snippets),
//! - keep them out of the agent log: before-snapshots store a placeholder
//!   `⟦secret:<hash>⟧` and undo puts the value back from the current file.
//!
//! Detection is pattern based (no entropy model): it errs on the side of
//! known formats plus `key = value` assignments with a long, mixed value.

use once_cell::sync::Lazy;
use regex::Regex;
use serde::Serialize;
use sha2::{Digest, Sha256};

/// One likely secret: its kind, line (1-based) and byte range of the value.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct SecretHit {
    pub kind: &'static str,
    pub line: usize,
    #[serde(skip)]
    pub start: usize,
    #[serde(skip)]
    pub end: usize,
}

struct Pattern {
    kind: &'static str,
    re: Regex,
    /// Capture group holding the value (0 = whole match).
    group: usize,
}

static PATTERNS: Lazy<Vec<Pattern>> = Lazy::new(|| {
    let p = |kind, re: &str, group| Pattern { kind, re: Regex::new(re).expect("secret pattern"), group };
    vec![
        p("private key", r"-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----[\s\S]*?(?:-----END (?:[A-Z]+ )*PRIVATE KEY-----|\z)", 0),
        p("Google OAuth client secret", r"\bGOCSPX-[A-Za-z0-9_\-]{20,}", 0),
        p("Google API key", r"\bAIza[0-9A-Za-z_\-]{35}\b", 0),
        p("AWS access key", r"\b(?:AKIA|ASIA)[0-9A-Z]{16}\b", 0),
        p("GitHub token", r"\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{40,})\b", 0),
        p("Anthropic API key", r"\bsk-ant-[A-Za-z0-9_\-]{20,}", 0),
        p("OpenAI API key", r"\bsk-(?:proj-)?[A-Za-z0-9_\-]{32,}", 0),
        p("Stripe key", r"\b(?:sk|rk)_live_[A-Za-z0-9]{20,}\b", 0),
        p("Slack token", r"\bxox[abprs]-[A-Za-z0-9\-]{10,}", 0),
        p("JSON web token", r"\beyJ[A-Za-z0-9_\-]{10,}\.eyJ[A-Za-z0-9_\-]{10,}\.[A-Za-z0-9_\-]{10,}", 0),
        // key = value / key: value with a long value (quotes optional).
        p(
            "credential assignment",
            r#"(?i)\b(?:client[_\- ]?secret|api[_\- ]?key|secret[_\- ]?key|access[_\- ]?token|auth[_\- ]?token|refresh[_\- ]?token|password|passwort|kennwort|private[_\- ]?key)\b["']?\s*[:=]\s*["'`]?([^\s"'`,;]{12,})"#,
            1,
        ),
    ]
});

/// A value that looks like a real secret, not prose (`password: siehe Tresor`).
fn plausible(kind: &str, value: &str) -> bool {
    if kind != "credential assignment" {
        return true;
    }
    let has_digit = value.chars().any(|c| c.is_ascii_digit());
    let has_alpha = value.chars().any(|c| c.is_ascii_alphabetic());
    let placeholder = value.starts_with('<') || value.starts_with("{{") || value.starts_with("${") || value.chars().all(|c| c == '*' || c == 'x' || c == 'X' || c == '.');
    has_digit && has_alpha && !placeholder && !value.starts_with("http")
}

/// Likely secrets in `text`, in order, without overlaps.
pub fn find(text: &str) -> Vec<SecretHit> {
    let mut hits: Vec<SecretHit> = Vec::new();
    for p in PATTERNS.iter() {
        for c in p.re.captures_iter(text) {
            let Some(m) = c.get(p.group) else { continue };
            if !plausible(p.kind, m.as_str()) || hits.iter().any(|h| m.start() < h.end && h.start < m.end()) {
                continue;
            }
            let line = text[..m.start()].matches('\n').count() + 1;
            hits.push(SecretHit { kind: p.kind, line, start: m.start(), end: m.end() });
        }
    }
    hits.sort_by_key(|h| h.start);
    hits
}

/// Short, stable fingerprint of one secret value.
fn fingerprint(value: &str) -> String {
    let d = Sha256::digest(value.as_bytes());
    d.iter().take(8).map(|b| format!("{b:02x}")).collect()
}

const OPEN: &str = "⟦secret:";
const CLOSE: &str = "⟧";

/// `text` with every likely secret replaced by `⟦secret:<fingerprint>⟧`.
pub fn mask(text: &str) -> String {
    mask_where(text, |_| true)
}

/// Like [`mask`], but only the secrets that also occur in `reference` (so
/// they can be put back from it later; others are left as they are).
pub fn mask_present(text: &str, reference: &str) -> String {
    mask_where(text, |v| reference.contains(v))
}

fn mask_where(text: &str, keep: impl Fn(&str) -> bool) -> String {
    let hits: Vec<SecretHit> = find(text).into_iter().filter(|h| keep(&text[h.start..h.end])).collect();
    if hits.is_empty() {
        return text.to_string();
    }
    let mut out = String::with_capacity(text.len());
    let mut at = 0;
    for h in hits {
        out.push_str(&text[at..h.start]);
        out.push_str(&format!("{OPEN}{}{CLOSE}", fingerprint(&text[h.start..h.end])));
        at = h.end;
    }
    out.push_str(&text[at..]);
    out
}

/// Whether `text` holds placeholders written by [`mask`].
pub fn is_masked(text: &str) -> bool {
    text.contains(OPEN)
}

/// Put the secret values back into `masked`, taking them from `sources`
/// (e.g. the current file). Returns None when a value cannot be found.
pub fn unmask(masked: &str, sources: &[&str]) -> Option<String> {
    if !is_masked(masked) {
        return Some(masked.to_string());
    }
    let mut known: std::collections::HashMap<String, String> = Default::default();
    for s in sources {
        for h in find(s) {
            let v = &s[h.start..h.end];
            known.insert(fingerprint(v), v.to_string());
        }
    }
    let mut out = String::with_capacity(masked.len());
    let mut rest = masked;
    while let Some(i) = rest.find(OPEN) {
        out.push_str(&rest[..i]);
        let after = &rest[i + OPEN.len()..];
        let j = after.find(CLOSE)?;
        out.push_str(known.get(&after[..j])?);
        rest = &after[j + CLOSE.len()..];
    }
    out.push_str(rest);
    Some(out)
}

/// One-line warning for an agent or the UI (None when nothing was found).
pub fn warning(text: &str) -> Option<String> {
    let hits = find(text);
    if hits.is_empty() {
        return None;
    }
    let mut kinds: Vec<&str> = hits.iter().map(|h| h.kind).collect();
    kinds.dedup();
    let lines: Vec<String> = hits.iter().map(|h| h.line.to_string()).collect();
    Some(format!(
        "This note contains {} likely secret{} ({}) on line {}. Do not copy secrets into other notes, messages or tool calls; move them to a password manager.",
        hits.len(),
        if hits.len() == 1 { "" } else { "s" },
        kinds.join(", "),
        lines.join(", ")
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    // Synthetic values only (shape of the real formats, not real keys).
    const NOTE: &str = "# Systeme\n\nclient_id: 1234-abc.apps.example.com\nclient_secret: GOCSPX-AbCdEfGhIjKlMnOpQrStUvWx12\npassword: siehe Tresor\nAPI_KEY=Zx9fakeFAKEfake0123456789\n-----BEGIN PRIVATE KEY-----\nMIIfake\n-----END PRIVATE KEY-----\n";

    #[test]
    fn finds_known_formats_and_assignments_but_not_prose() {
        let hits = find(NOTE);
        let kinds: Vec<&str> = hits.iter().map(|h| h.kind).collect();
        assert_eq!(kinds, vec!["Google OAuth client secret", "credential assignment", "private key"], "{hits:?}");
        assert_eq!(hits[0].line, 4);
        assert!(find("password: siehe Tresor\nThe api key is in 1Password.").is_empty());
        assert!(find("token: {{token}}").is_empty());
    }

    #[test]
    fn mask_and_unmask_round_trip() {
        let masked = mask(NOTE);
        assert!(!masked.contains("GOCSPX-") && !masked.contains("MIIfake") && masked.contains("⟦secret:"));
        assert!(masked.contains("password: siehe Tresor"));
        assert_eq!(unmask(&masked, &[NOTE]).as_deref(), Some(NOTE));
        // The value is gone from every source: cannot be restored.
        assert_eq!(unmask(&masked, &["nothing here"]), None);
        assert_eq!(mask("no secrets"), "no secrets");
        assert!(warning(NOTE).unwrap().contains("3 likely secrets"));
    }
}
