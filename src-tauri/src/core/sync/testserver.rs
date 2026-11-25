//! Minimal in-process HTTP/1.1 servers for tests: a fake WebDAV server and
//! a fake S3 that checks SigV4 signatures. No real network is used.

use std::collections::{BTreeMap, BTreeSet};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpListener;
use std::sync::{Arc, Mutex};

use super::backend::percent_decode;
use super::s3::Signer;

pub struct Request {
    pub method: String,
    pub path: String,
    pub query: Vec<(String, String)>,
    pub headers: Vec<(String, String)>,
    pub body: Vec<u8>,
}

impl Request {
    pub fn header(&self, name: &str) -> Option<&str> {
        self.headers.iter().find(|(k, _)| k.eq_ignore_ascii_case(name)).map(|(_, v)| v.as_str())
    }
    pub fn param(&self, name: &str) -> Option<&str> {
        self.query.iter().find(|(k, _)| k == name).map(|(_, v)| v.as_str())
    }
}

pub type Reply = (u16, Vec<(String, String)>, Vec<u8>);

/// Objects stored by a fake server, by path.
pub type Objects = Arc<Mutex<BTreeMap<String, Vec<u8>>>>;

/// Serve `handler` on 127.0.0.1; returns the base URL.
pub fn serve(handler: impl Fn(&Request) -> Reply + Send + Sync + 'static) -> String {
    let listener = TcpListener::bind("127.0.0.1:0").expect("bind");
    let addr = listener.local_addr().expect("addr");
    let handler = Arc::new(handler);
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let handler = handler.clone();
            std::thread::spawn(move || {
                let mut reader = BufReader::new(stream.try_clone().expect("clone"));
                let mut line = String::new();
                if reader.read_line(&mut line).unwrap_or(0) == 0 {
                    return;
                }
                let mut parts = line.split_whitespace();
                let method = parts.next().unwrap_or_default().to_string();
                let target = parts.next().unwrap_or_default().to_string();
                let mut headers = Vec::new();
                loop {
                    let mut h = String::new();
                    if reader.read_line(&mut h).unwrap_or(0) == 0 || h == "\r\n" || h == "\n" {
                        break;
                    }
                    if let Some((k, v)) = h.split_once(':') {
                        headers.push((k.trim().to_ascii_lowercase(), v.trim().to_string()));
                    }
                }
                let get = |n: &str| headers.iter().find(|(k, _)| k == n).map(|(_, v)| v.clone());
                let mut body = Vec::new();
                if let Some(len) = get("content-length").and_then(|l| l.parse::<usize>().ok()) {
                    body.resize(len, 0);
                    let _ = reader.read_exact(&mut body);
                } else if get("transfer-encoding").is_some_and(|t| t.contains("chunked")) {
                    loop {
                        let mut size = String::new();
                        let _ = reader.read_line(&mut size);
                        let n = usize::from_str_radix(size.trim(), 16).unwrap_or(0);
                        let mut chunk = vec![0; n + 2];
                        let _ = reader.read_exact(&mut chunk);
                        if n == 0 {
                            break;
                        }
                        body.extend_from_slice(&chunk[..n]);
                    }
                }
                let (path, qs) = target.split_once('?').unwrap_or((&target, ""));
                let query = qs
                    .split('&')
                    .filter(|p| !p.is_empty())
                    .map(|p| {
                        let (k, v) = p.split_once('=').unwrap_or((p, ""));
                        (percent_decode(k), percent_decode(v))
                    })
                    .collect();
                let req = Request { method: method.clone(), path: path.to_string(), query, headers, body };
                let (status, extra, out) = handler(&req);
                let mut stream = reader.into_inner();
                let mut head = format!("HTTP/1.1 {status} X\r\nContent-Length: {}\r\nConnection: close\r\n", out.len());
                for (k, v) in extra {
                    head.push_str(&format!("{k}: {v}\r\n"));
                }
                head.push_str("\r\n");
                let _ = stream.write_all(head.as_bytes());
                if method != "HEAD" {
                    let _ = stream.write_all(&out);
                }
                let _ = stream.flush();
            });
        }
    });
    format!("http://{addr}")
}

/// A WebDAV server with Basic auth, MKCOL semantics (409 without parent)
/// and PROPFIND Depth 1. Returns (base URL of `/dav/`, stored objects).
pub fn fake_webdav(user: &str, password: &str) -> (String, Objects) {
    use base64::Engine as _;
    let expected = format!("Basic {}", base64::engine::general_purpose::STANDARD.encode(format!("{user}:{password}")));
    let files: Objects = Default::default();
    let dirs: Arc<Mutex<BTreeSet<String>>> = Arc::new(Mutex::new(["/dav/".to_string()].into()));
    let store = files.clone();
    let url = serve(move |r| {
        if r.header("authorization") != Some(expected.as_str()) {
            return (401, vec![("WWW-Authenticate".into(), "Basic realm=\"x\"".into())], vec![]);
        }
        let mut files = store.lock().unwrap();
        let mut dirs = dirs.lock().unwrap();
        let parent = |p: &str| format!("{}/", p.trim_end_matches('/').rsplit_once('/').map(|(a, _)| a).unwrap_or(""));
        match r.method.as_str() {
            "GET" => match files.get(&r.path) {
                Some(b) => (200, vec![], b.clone()),
                None => (404, vec![], vec![]),
            },
            "HEAD" => (if files.contains_key(&r.path) { 200 } else { 404 }, vec![], vec![]),
            "PUT" => {
                if !dirs.contains(&parent(&r.path)) {
                    return (409, vec![], vec![]);
                }
                files.insert(r.path.clone(), r.body.clone());
                (201, vec![], vec![])
            }
            "MKCOL" => {
                let p = format!("{}/", r.path.trim_end_matches('/'));
                if dirs.contains(&p) {
                    (405, vec![], vec![])
                } else if !dirs.contains(&parent(&p)) {
                    (409, vec![], vec![])
                } else {
                    dirs.insert(p);
                    (201, vec![], vec![])
                }
            }
            "PROPFIND" => {
                let p = format!("{}/", r.path.trim_end_matches('/'));
                if !dirs.contains(&p) {
                    return (404, vec![], vec![]);
                }
                let mut xml = format!("<?xml version=\"1.0\"?><d:multistatus xmlns:d=\"DAV:\"><d:response><d:href>{p}</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop></d:propstat></d:response>");
                for k in files.keys().filter(|k| k.starts_with(&p) && !k[p.len()..].contains('/')) {
                    xml.push_str(&format!("<d:response><d:href>{k}</d:href><d:propstat><d:prop><d:resourcetype/></d:prop></d:propstat></d:response>"));
                }
                xml.push_str("</d:multistatus>");
                (207, vec![("Content-Type".into(), "application/xml".into())], xml.into_bytes())
            }
            _ => (405, vec![], vec![]),
        }
    });
    (format!("{url}/dav/"), files)
}

/// An S3 endpoint (path style) that recomputes every SigV4 signature and
/// pages ListObjectsV2 two keys at a time.
pub fn fake_s3(bucket: &str, access: &str, secret: &str) -> (String, Objects) {
    let objects: Objects = Default::default();
    let store = objects.clone();
    let signer = Signer { access_key_id: access.into(), secret: secret.into(), region: "eu-central-1".into(), service: "s3".into() };
    let bucket_path = format!("/{bucket}");
    let url = serve(move |r| {
        let auth = r.header("authorization").unwrap_or_default().to_string();
        let names = ["host", "x-amz-content-sha256", "x-amz-date"];
        let headers: Vec<(String, String)> = names.iter().map(|n| (n.to_string(), r.header(n).unwrap_or_default().to_string())).collect();
        let expected = signer.authorization(&r.method, &r.path, &r.query, &headers, r.header("x-amz-content-sha256").unwrap_or_default(), r.header("x-amz-date").unwrap_or("00000000T000000Z"));
        if auth != expected {
            return (403, vec![], b"<Error><Code>SignatureDoesNotMatch</Code></Error>".to_vec());
        }
        let mut objects = store.lock().unwrap();
        if r.path == bucket_path && r.method == "GET" {
            let prefix = r.param("prefix").unwrap_or_default();
            let keys: Vec<&String> = objects.keys().filter(|k| k.starts_with(prefix) && !k[prefix.len()..].contains('/')).collect();
            let start: usize = r.param("continuation-token").and_then(|t| t.parse().ok()).unwrap_or(0);
            let page: Vec<&&String> = keys.iter().skip(start).take(2).collect();
            let truncated = start + 2 < keys.len();
            let mut xml = String::from("<?xml version=\"1.0\"?><ListBucketResult>");
            for k in page {
                xml.push_str(&format!("<Contents><Key>{k}</Key></Contents>"));
            }
            xml.push_str(&format!("<IsTruncated>{truncated}</IsTruncated>"));
            if truncated {
                xml.push_str(&format!("<NextContinuationToken>{}</NextContinuationToken>", start + 2));
            }
            xml.push_str("</ListBucketResult>");
            return (200, vec![], xml.into_bytes());
        }
        let Some(key) = r.path.strip_prefix(&format!("{bucket_path}/")).map(percent_decode) else { return (404, vec![], vec![]) };
        match r.method.as_str() {
            "GET" => match objects.get(&key) {
                Some(b) => (200, vec![], b.clone()),
                None => (404, vec![], b"<Error><Code>NoSuchKey</Code></Error>".to_vec()),
            },
            "HEAD" => (if objects.contains_key(&key) { 200 } else { 404 }, vec![], vec![]),
            "PUT" => {
                objects.insert(key, r.body.clone());
                (200, vec![], vec![])
            }
            _ => (405, vec![], vec![]),
        }
    });
    (url, objects)
}
