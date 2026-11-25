//! Google Calendar API v3 over HTTPS, and OAuth 2.0 for installed apps
//! (authorization code + PKCE, loopback redirect to 127.0.0.1:<random port>).
//!
//! The user brings their own OAuth client ("Desktop app" type) from a
//! Google Cloud project; see docs/calendar.md. Google's desktop clients come
//! with a "client secret" that is not secret in an installed app; when
//! present it is sent with the token requests, as Google asks.

use std::io::{Read, Write};
use std::net::TcpListener;
use std::time::{Duration, Instant};

use base64::Engine;
use serde::Deserialize;
use serde_json::Value;
use sha2::{Digest, Sha256};

use super::{CalError, CalResult, CalendarApi, CalendarInfo, Event, EventPage};

pub const AUTH_URL: &str = "https://accounts.google.com/o/oauth2/v2/auth";
pub const TOKEN_URL: &str = "https://oauth2.googleapis.com/token";
pub const API_BASE: &str = "https://www.googleapis.com/calendar/v3";
/// Read and write events, read the calendar list.
pub const SCOPE: &str = "https://www.googleapis.com/auth/calendar";

/// RFC 3986 unreserved characters stay, everything else is %-encoded.
pub fn encode(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b"-._~".contains(&b) {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

fn decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'+' => out.push(b' '),
            b'%' if i + 2 < bytes.len() => {
                match u8::from_str_radix(std::str::from_utf8(&bytes[i + 1..i + 3]).unwrap_or("zz"), 16) {
                    Ok(v) => {
                        out.push(v);
                        i += 2;
                    }
                    Err(_) => out.push(b'%'),
                }
            }
            c => out.push(c),
        }
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

// ---------------------------------------------------------------------------
// PKCE (RFC 7636)

#[derive(Debug, Clone)]
pub struct Pkce {
    pub verifier: String,
    pub challenge: String,
}

/// `BASE64URL(SHA256(verifier))` without padding (method S256).
pub fn challenge_for(verifier: &str) -> String {
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()))
}

fn random_token(bytes: usize) -> String {
    let mut raw = Vec::with_capacity(bytes);
    while raw.len() < bytes {
        raw.extend_from_slice(uuid::Uuid::new_v4().as_bytes());
    }
    raw.truncate(bytes);
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(raw)
}

/// A fresh verifier (43+ characters from 32 random bytes) and its challenge.
pub fn pkce() -> Pkce {
    let verifier = random_token(48);
    Pkce { challenge: challenge_for(&verifier), verifier }
}

pub fn auth_url(client_id: &str, redirect_uri: &str, challenge: &str, state: &str, login_hint: Option<&str>) -> String {
    let mut q = vec![
        ("client_id", client_id),
        ("redirect_uri", redirect_uri),
        ("response_type", "code"),
        ("scope", SCOPE),
        ("code_challenge", challenge),
        ("code_challenge_method", "S256"),
        ("state", state),
        // A refresh token for background sync, and a consent screen every time
        // so Google always returns one.
        ("access_type", "offline"),
        ("prompt", "consent"),
    ];
    if let Some(h) = login_hint {
        q.push(("login_hint", h));
    }
    let query: Vec<String> = q.iter().map(|(k, v)| format!("{k}={}", encode(v))).collect();
    format!("{AUTH_URL}?{}", query.join("&"))
}

/// The authorization code from the redirect request line
/// (`GET /?state=…&code=… HTTP/1.1`). `Ok(None)` for unrelated requests
/// such as `/favicon.ico`.
pub fn parse_redirect(request_line: &str, expected_state: &str) -> Result<Option<String>, CalError> {
    let target = request_line.split_whitespace().nth(1).unwrap_or("");
    let Some((path, query)) = target.split_once('?') else { return Ok(None) };
    if path != "/" {
        return Ok(None);
    }
    let params: Vec<(String, String)> = query
        .split('&')
        .filter_map(|kv| kv.split_once('=').map(|(k, v)| (decode(k), decode(v))))
        .collect();
    let get = |k: &str| params.iter().find(|(x, _)| x == k).map(|(_, v)| v.clone());
    if let Some(e) = get("error") {
        return Err(CalError::Unauthorized(format!("sign-in cancelled or refused: {e}")));
    }
    if get("state").as_deref() != Some(expected_state) {
        return Err(CalError::Unauthorized("the sign-in answer did not match this request (state)".into()));
    }
    Ok(get("code"))
}

#[derive(Debug, Clone, Deserialize)]
pub struct Tokens {
    pub access_token: String,
    #[serde(default)]
    pub refresh_token: Option<String>,
    #[serde(default)]
    pub expires_in: Option<u64>,
}

fn agent() -> ureq::Agent {
    ureq::Agent::config_builder().timeout_global(Some(Duration::from_secs(30))).http_status_as_error(false).build().into()
}

fn check(r: Result<ureq::http::Response<ureq::Body>, ureq::Error>) -> CalResult<ureq::http::Response<ureq::Body>> {
    let mut resp = r.map_err(|e| match e {
        ureq::Error::Io(_) | ureq::Error::Timeout(_) | ureq::Error::HostNotFound | ureq::Error::ConnectionFailed => CalError::Offline(e.to_string()),
        other => CalError::Other(format!("request failed: {other}")),
    })?;
    let code = resp.status().as_u16();
    if (200..300).contains(&code) {
        return Ok(resp);
    }
    let text = resp.body_mut().read_to_string().unwrap_or_default();
    let v: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
    let msg = v["error"]["message"]
        .as_str()
        .or_else(|| v["error_description"].as_str())
        .or_else(|| v["error"].as_str())
        .unwrap_or("")
        .to_string();
    let reason = v["error"]["errors"][0]["reason"].as_str().unwrap_or("");
    Err(match code {
        400 if v["error"].as_str() == Some("invalid_grant") => CalError::Unauthorized(format!("the sign-in expired or was revoked: {msg}")),
        401 => CalError::Unauthorized(msg),
        403 if reason.contains("ateLimit") => CalError::Offline(format!("rate limited by Google: {msg}")),
        403 => CalError::Forbidden(msg),
        404 => CalError::NotFound,
        409 => CalError::Duplicate,
        410 => CalError::Gone,
        412 => CalError::PreconditionFailed,
        429 => CalError::Offline(format!("rate limited by Google: {msg}")),
        500..=599 => CalError::Offline(format!("Google is unavailable ({code})")),
        _ => CalError::Other(format!("Google answered {code}: {msg}")),
    })
}

fn token_request(form: &[(&str, &str)]) -> CalResult<Tokens> {
    let mut resp = check(agent().post(TOKEN_URL).send_form(form.iter().copied()))?;
    resp.body_mut().read_json().map_err(|e| CalError::Other(format!("token response: {e}")))
}

pub fn exchange_code(client_id: &str, secret: Option<&str>, code: &str, verifier: &str, redirect_uri: &str) -> CalResult<Tokens> {
    let mut form = vec![("client_id", client_id), ("code", code), ("code_verifier", verifier), ("redirect_uri", redirect_uri), ("grant_type", "authorization_code")];
    if let Some(s) = secret.filter(|s| !s.is_empty()) {
        form.push(("client_secret", s));
    }
    token_request(&form)
}

pub fn refresh(client_id: &str, secret: Option<&str>, refresh_token: &str) -> CalResult<Tokens> {
    let mut form = vec![("client_id", client_id), ("refresh_token", refresh_token), ("grant_type", "refresh_token")];
    if let Some(s) = secret.filter(|s| !s.is_empty()) {
        form.push(("client_secret", s));
    }
    token_request(&form)
}

const DONE_PAGE: &str = "<!doctype html><meta charset=utf-8><title>UnboundSlate</title><body style=\"background:#050607;color:#F2F3F5;font:300 20px -apple-system,sans-serif;padding:64px\">Google Calendar is connected. You can close this tab and return to UnboundSlate.</body>";
const FAIL_PAGE: &str = "<!doctype html><meta charset=utf-8><title>UnboundSlate</title><body style=\"background:#050607;color:#F2F3F5;font:300 20px -apple-system,sans-serif;padding:64px\">The sign-in did not complete. Return to UnboundSlate and try again.</body>";

/// The whole browser sign-in: listen on a random loopback port, open the
/// consent page with `open_browser`, wait (up to `timeout`) for Google's
/// redirect, and exchange the code. Returns the tokens.
pub fn authorize(client_id: &str, secret: Option<&str>, login_hint: Option<&str>, timeout: Duration, open_browser: impl FnOnce(&str) -> std::io::Result<()>) -> CalResult<Tokens> {
    let listener = TcpListener::bind("127.0.0.1:0").map_err(|e| CalError::Other(format!("loopback port: {e}")))?;
    let port = listener.local_addr().map_err(|e| CalError::Other(e.to_string()))?.port();
    let redirect = format!("http://127.0.0.1:{port}");
    let p = pkce();
    let state = random_token(16);
    open_browser(&auth_url(client_id, &redirect, &p.challenge, &state, login_hint)).map_err(|e| CalError::Other(format!("could not open the browser: {e}")))?;
    listener.set_nonblocking(true).map_err(|e| CalError::Other(e.to_string()))?;
    let deadline = Instant::now() + timeout;
    loop {
        if Instant::now() > deadline {
            return Err(CalError::Unauthorized("no answer from the browser in time".into()));
        }
        let (mut stream, _) = match listener.accept() {
            Ok(s) => s,
            Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                std::thread::sleep(Duration::from_millis(100));
                continue;
            }
            Err(e) => return Err(CalError::Other(e.to_string())),
        };
        let _ = stream.set_nonblocking(false);
        let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
        let mut buf = [0u8; 8192];
        let n = stream.read(&mut buf).unwrap_or(0);
        let req = String::from_utf8_lossy(&buf[..n]);
        let line = req.lines().next().unwrap_or("");
        let result = parse_redirect(line, &state);
        let (status, page) = match &result {
            Ok(Some(_)) => ("200 OK", DONE_PAGE),
            Ok(None) => ("404 Not Found", ""),
            Err(_) => ("400 Bad Request", FAIL_PAGE),
        };
        let _ = write!(stream, "HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{page}", page.len());
        match result {
            Ok(Some(code)) => return exchange_code(client_id, secret, &code, &p.verifier, &redirect),
            Ok(None) => continue,
            Err(e) => return Err(e),
        }
    }
}

// ---------------------------------------------------------------------------
// The API

pub struct GoogleApi {
    token: String,
    base: String,
    agent: ureq::Agent,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct EventsResponse {
    #[serde(default)]
    items: Vec<Event>,
    next_page_token: Option<String>,
    next_sync_token: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CalendarListResponse {
    #[serde(default)]
    items: Vec<RawCalendar>,
    next_page_token: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawCalendar {
    id: String,
    #[serde(default)]
    summary: String,
    #[serde(default)]
    summary_override: Option<String>,
    #[serde(default)]
    primary: bool,
    background_color: Option<String>,
    access_role: Option<String>,
}

impl GoogleApi {
    pub fn new(access_token: impl Into<String>) -> Self {
        Self { token: access_token.into(), base: API_BASE.into(), agent: agent() }
    }

    fn auth(&self) -> String {
        format!("Bearer {}", self.token)
    }

    fn events_url(&self, calendar: &str) -> String {
        format!("{}/calendars/{}/events", self.base, encode(calendar))
    }

    fn json<T: for<'de> Deserialize<'de>>(r: Result<ureq::http::Response<ureq::Body>, ureq::Error>) -> CalResult<T> {
        check(r)?.body_mut().read_json().map_err(|e| CalError::Other(format!("unexpected answer from Google: {e}")))
    }

    /// The e-mail of the signed-in account (= id of its primary calendar).
    pub fn account_email(&self) -> CalResult<String> {
        let v: Value = Self::json(self.agent.get(&format!("{}/calendars/primary", self.base)).header("Authorization", &self.auth()).call())?;
        v["id"].as_str().map(str::to_lowercase).ok_or_else(|| CalError::Other("no primary calendar".into()))
    }
}

impl CalendarApi for GoogleApi {
    fn list_calendars(&self) -> CalResult<Vec<CalendarInfo>> {
        let mut out = Vec::new();
        let mut page: Option<String> = None;
        for _ in 0..20 {
            let mut req = self.agent.get(&format!("{}/users/me/calendarList", self.base)).header("Authorization", &self.auth()).query("maxResults", "250");
            if let Some(p) = &page {
                req = req.query("pageToken", p);
            }
            let r: CalendarListResponse = Self::json(req.call())?;
            out.extend(r.items.into_iter().map(|c| CalendarInfo {
                summary: c.summary_override.filter(|s| !s.is_empty()).unwrap_or(c.summary),
                id: c.id,
                primary: c.primary,
                color: c.background_color,
                access_role: c.access_role,
            }));
            match r.next_page_token {
                Some(p) => page = Some(p),
                None => break,
            }
        }
        Ok(out)
    }

    fn list_events(&self, calendar: &str, sync_token: Option<&str>, time_min: Option<&str>) -> CalResult<EventPage> {
        let mut out = EventPage::default();
        let mut page: Option<String> = None;
        for _ in 0..200 {
            let mut req = self
                .agent
                .get(&self.events_url(calendar))
                .header("Authorization", &self.auth())
                .query("singleEvents", "true")
                .query("maxResults", "250");
            match (sync_token, time_min) {
                (Some(t), _) => req = req.query("syncToken", t),
                (None, Some(t)) => req = req.query("timeMin", t),
                (None, None) => {}
            }
            if let Some(p) = &page {
                req = req.query("pageToken", p);
            }
            let r: EventsResponse = Self::json(req.call())?;
            out.events.extend(r.items);
            if let Some(t) = r.next_sync_token {
                out.next_sync_token = Some(t);
            }
            match r.next_page_token {
                Some(p) => page = Some(p),
                None => break,
            }
        }
        Ok(out)
    }

    fn get_event(&self, calendar: &str, id: &str) -> CalResult<Event> {
        Self::json(self.agent.get(&format!("{}/{}", self.events_url(calendar), encode(id))).header("Authorization", &self.auth()).call())
    }

    fn insert_event(&self, calendar: &str, event: &Event) -> CalResult<Event> {
        Self::json(
            self.agent
                .post(&self.events_url(calendar))
                .header("Authorization", &self.auth())
                .query("conferenceDataVersion", "1")
                .query("sendUpdates", "none")
                .send_json(event),
        )
    }

    fn patch_event(&self, calendar: &str, id: &str, patch: &Event, etag: Option<&str>) -> CalResult<Event> {
        let mut req = self
            .agent
            .patch(&format!("{}/{}", self.events_url(calendar), encode(id)))
            .header("Authorization", &self.auth())
            .query("conferenceDataVersion", "1")
            .query("sendUpdates", "none");
        if let Some(e) = etag {
            req = req.header("If-Match", e);
        }
        let mut body = serde_json::to_value(patch).map_err(|e| CalError::Other(e.to_string()))?;
        if let Some(o) = body.as_object_mut() {
            o.remove("id");
        }
        Self::json(req.send_json(body))
    }

    fn delete_event(&self, calendar: &str, id: &str, etag: Option<&str>) -> CalResult<()> {
        let mut req = self
            .agent
            .delete(&format!("{}/{}", self.events_url(calendar), encode(id)))
            .header("Authorization", &self.auth())
            .query("sendUpdates", "none");
        if let Some(e) = etag {
            req = req.header("If-Match", e);
        }
        check(req.call())?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pkce_matches_the_rfc_7636_example() {
        // RFC 7636, Appendix B.
        assert_eq!(challenge_for("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"), "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
        let p = pkce();
        assert!(p.verifier.len() >= 43 && p.verifier.len() <= 128, "{}", p.verifier.len());
        assert!(p.verifier.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_'));
        assert_ne!(pkce().verifier, p.verifier);
    }

    #[test]
    fn auth_url_has_pkce_loopback_and_offline_access() {
        let u = auth_url("123.apps.googleusercontent.com", "http://127.0.0.1:49152", "chal", "st8", Some("me@x.example"));
        assert!(u.starts_with("https://accounts.google.com/o/oauth2/v2/auth?client_id=123.apps.googleusercontent.com&"));
        for part in ["redirect_uri=http%3A%2F%2F127.0.0.1%3A49152", "code_challenge=chal", "code_challenge_method=S256", "access_type=offline", "scope=https%3A%2F%2Fwww.googleapis.com%2Fauth%2Fcalendar", "login_hint=me%40x.example", "state=st8"] {
            assert!(u.contains(part), "{part} in {u}");
        }
    }

    #[test]
    fn redirect_parsing() {
        assert_eq!(parse_redirect("GET /?state=abc&code=4%2F0Ab-x&scope=x HTTP/1.1", "abc").unwrap().as_deref(), Some("4/0Ab-x"));
        assert_eq!(parse_redirect("GET /favicon.ico HTTP/1.1", "abc").unwrap(), None);
        assert!(matches!(parse_redirect("GET /?state=evil&code=x HTTP/1.1", "abc"), Err(CalError::Unauthorized(_))));
        assert!(matches!(parse_redirect("GET /?error=access_denied&state=abc HTTP/1.1", "abc"), Err(CalError::Unauthorized(_))));
        assert_eq!(encode("team@group.calendar.google.com"), "team%40group.calendar.google.com");
        assert_eq!(decode("a%20b+c"), "a b c");
    }

    #[test]
    fn loopback_flow_without_network_until_the_token_call() {
        // Drive the listener like a browser would; stop before the token exchange
        // by answering with an error (no network in tests).
        let result = authorize("id.apps.googleusercontent.com", None, None, Duration::from_secs(10), |url| {
            let redirect = decode(url.split("redirect_uri=").nth(1).unwrap().split('&').next().unwrap());
            let state = url.split("state=").nth(1).unwrap().split('&').next().unwrap().to_string();
            let addr = redirect.trim_start_matches("http://").to_string();
            std::thread::spawn(move || {
                let mut s = std::net::TcpStream::connect(&addr).unwrap();
                write!(s, "GET /?error=access_denied&state={state} HTTP/1.1\r\nHost: x\r\n\r\n").unwrap();
                let mut answer = String::new();
                let _ = s.read_to_string(&mut answer);
                assert!(answer.starts_with("HTTP/1.1 400"), "{answer}");
            });
            Ok(())
        });
        assert!(matches!(result, Err(CalError::Unauthorized(m)) if m.contains("access_denied")));
    }
}
