//! WebDAV backend (RFC 4918): Nextcloud, ownCloud, a NAS, Apache mod_dav.
//! GET / PUT / HEAD for objects, MKCOL for folders, PROPFIND Depth 1 to
//! list a folder. HTTP Basic authentication; use HTTPS.

use base64::Engine as _;

use super::backend::{check_key, http_agent, http_send, percent_decode, status_error, SyncBackend};
use crate::core::error::{CoreError, CoreResult};

pub struct WebDavBackend {
    base: String,
    auth: String,
    agent: ureq::Agent,
}

impl WebDavBackend {
    pub fn new(url: &str, username: &str, password: &str) -> CoreResult<Self> {
        let url = url.trim();
        if !(url.starts_with("https://") || url.starts_with("http://")) {
            return Err(CoreError::Invalid("the WebDAV URL must start with https://".into()));
        }
        let base = format!("{}/", url.trim_end_matches('/'));
        let auth = format!("Basic {}", base64::engine::general_purpose::STANDARD.encode(format!("{username}:{password}")));
        Ok(Self { base, auth, agent: http_agent() })
    }

    fn url(&self, key: &str) -> String {
        format!("{}{}", self.base, key)
    }

    fn send(&self, method: &str, url: &str, extra: &[(&str, &str)], body: &[u8]) -> CoreResult<(u16, Vec<u8>)> {
        let mut headers = vec![("Authorization".to_string(), self.auth.clone())];
        headers.extend(extra.iter().map(|(k, v)| (k.to_string(), v.to_string())));
        http_send(&self.agent, method, url, &headers, body)
    }

    /// Create every folder of `key`'s parent path (MKCOL is not recursive).
    fn make_parents(&self, key: &str) -> CoreResult<()> {
        let segs: Vec<&str> = key.split('/').collect();
        let mut path = String::new();
        // The base collection itself may not exist yet either.
        let (status, body) = self.send("MKCOL", &self.base, &[], &[])?;
        if matches!(status, 401 | 403) {
            return Err(status_error("WebDAV MKCOL", status, &body));
        }
        for seg in &segs[..segs.len().saturating_sub(1)] {
            path.push_str(seg);
            path.push('/');
            let (status, body) = self.send("MKCOL", &self.url(&path), &[], &[])?;
            // 405 = exists already.
            if !matches!(status, 201 | 405 | 301) && status >= 300 {
                return Err(status_error("WebDAV MKCOL", status, &body));
            }
        }
        Ok(())
    }
}

impl SyncBackend for WebDavBackend {
    fn label(&self) -> String {
        format!("WebDAV {}", self.base)
    }

    fn get(&self, key: &str) -> CoreResult<Option<Vec<u8>>> {
        check_key(key)?;
        let (status, body) = self.send("GET", &self.url(key), &[], &[])?;
        match status {
            200 => Ok(Some(body)),
            404 => Ok(None),
            s => Err(status_error("WebDAV GET", s, &body)),
        }
    }

    fn put(&self, key: &str, data: &[u8]) -> CoreResult<()> {
        check_key(key)?;
        let headers = [("Content-Type", "application/octet-stream")];
        let (mut status, mut body) = self.send("PUT", &self.url(key), &headers, data)?;
        if status == 409 || status == 404 {
            self.make_parents(key)?;
            (status, body) = self.send("PUT", &self.url(key), &headers, data)?;
        }
        if (200..300).contains(&status) {
            Ok(())
        } else {
            Err(status_error("WebDAV PUT", status, &body))
        }
    }

    fn exists(&self, key: &str) -> CoreResult<bool> {
        check_key(key)?;
        let (status, body) = self.send("HEAD", &self.url(key), &[], &[])?;
        match status {
            200..=299 => Ok(true),
            404 => Ok(false),
            s => Err(status_error("WebDAV HEAD", s, &body)),
        }
    }

    fn list(&self, dir: &str) -> CoreResult<Vec<String>> {
        check_key(dir)?;
        let url = self.url(&format!("{dir}/"));
        let req = br#"<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/></d:prop></d:propfind>"#;
        let (status, body) = self.send("PROPFIND", &url, &[("Depth", "1"), ("Content-Type", "application/xml")], req)?;
        match status {
            207 | 200 => {}
            404 => return Ok(vec![]),
            s => return Err(status_error("WebDAV PROPFIND", s, &body)),
        }
        Ok(parse_propfind(&String::from_utf8_lossy(&body), dir))
    }
}

/// File names directly inside `dir` from a PROPFIND multistatus body.
fn parse_propfind(xml: &str, dir: &str) -> Vec<String> {
    let response = regex::Regex::new(r"(?s)<(?:[A-Za-z0-9]+:)?response\b.*?</(?:[A-Za-z0-9]+:)?response>").expect("regex");
    let href = regex::Regex::new(r"(?s)<(?:[A-Za-z0-9]+:)?href>\s*([^<]+?)\s*</(?:[A-Za-z0-9]+:)?href>").expect("regex");
    let collection = regex::Regex::new(r"<(?:[A-Za-z0-9]+:)?collection\s*/?>").expect("regex");
    let mut out: Vec<String> = response
        .find_iter(xml)
        .filter(|r| !collection.is_match(r.as_str()))
        .filter_map(|r| href.captures(r.as_str()).map(|c| percent_decode(c[1].trim())))
        .filter_map(|h| {
            let name = h.trim_end_matches('/').rsplit('/').next()?.to_string();
            (!name.is_empty() && !name.starts_with('.') && check_key(&name).is_ok()).then(|| format!("{dir}/{name}"))
        })
        .collect();
    out.sort();
    out.dedup();
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_nextcloud_style_multistatus() {
        let xml = r#"<?xml version="1.0"?>
<d:multistatus xmlns:d="DAV:" xmlns:oc="http://owncloud.org/ns">
 <d:response><d:href>/remote.php/dav/files/me/Slate/devices/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop></d:propstat></d:response>
 <d:response><d:href>/remote.php/dav/files/me/Slate/devices/abc123.json</d:href><d:propstat><d:prop><d:resourcetype/></d:prop></d:propstat></d:response>
 <d:response><d:href>/remote.php/dav/files/me/Slate/devices/def%2D456.json</d:href><d:propstat><d:prop><d:resourcetype/></d:prop></d:propstat></d:response>
</d:multistatus>"#;
        assert_eq!(parse_propfind(xml, "devices"), vec!["devices/abc123.json", "devices/def-456.json"]);
        let apache = r#"<D:multistatus xmlns:D="DAV:"><D:response><D:href>http://h/dav/devices/x.json</D:href><D:propstat><D:prop><D:resourcetype/></D:prop></D:propstat></D:response></D:multistatus>"#;
        assert_eq!(parse_propfind(apache, "devices"), vec!["devices/x.json"]);
    }
}
