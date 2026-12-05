//! S3-compatible backend (AWS S3, Cloudflare R2, MinIO, Backblaze B2,
//! Wasabi): GetObject, PutObject, HeadObject and ListObjectsV2, signed
//! with AWS Signature Version 4 (implemented here with HMAC-SHA256).

use hmac::{Hmac, KeyInit, Mac};
use sha2::{Digest, Sha256};

use super::backend::{check_key, http_agent, http_send, status_error, uri_encode, SyncBackend};
use super::crypto::hex;
use crate::core::error::{CoreError, CoreResult};

type HmacSha256 = Hmac<Sha256>;

fn hmac(key: &[u8], data: &str) -> Vec<u8> {
    let mut m = <HmacSha256 as KeyInit>::new_from_slice(key).expect("hmac");
    m.update(data.as_bytes());
    m.finalize().into_bytes().to_vec()
}

/// SigV4 request signer.
#[derive(Clone)]
pub struct Signer {
    pub access_key_id: String,
    pub secret: String,
    pub region: String,
    pub service: String,
}

impl Signer {
    /// The `Authorization` header for a request. `uri` is the encoded path,
    /// `query` raw pairs, `headers` lowercase names (must include `host`).
    pub fn authorization(&self, method: &str, uri: &str, query: &[(String, String)], headers: &[(String, String)], payload_hash: &str, amz_date: &str) -> String {
        let mut q: Vec<(String, String)> = query.iter().map(|(k, v)| (uri_encode(k, false), uri_encode(v, false))).collect();
        q.sort();
        let canonical_query = q.iter().map(|(k, v)| format!("{k}={v}")).collect::<Vec<_>>().join("&");
        let mut h: Vec<(String, String)> = headers.iter().map(|(k, v)| (k.to_ascii_lowercase(), v.split_whitespace().collect::<Vec<_>>().join(" "))).collect();
        h.sort();
        let canonical_headers: String = h.iter().map(|(k, v)| format!("{k}:{v}\n")).collect();
        let signed = h.iter().map(|(k, _)| k.as_str()).collect::<Vec<_>>().join(";");
        let creq = format!("{method}\n{uri}\n{canonical_query}\n{canonical_headers}\n{signed}\n{payload_hash}");
        let date = &amz_date[..8];
        let scope = format!("{date}/{}/{}/aws4_request", self.region, self.service);
        let sts = format!("AWS4-HMAC-SHA256\n{amz_date}\n{scope}\n{}", hex(&Sha256::digest(creq.as_bytes())));
        let k = hmac(format!("AWS4{}", self.secret).as_bytes(), date);
        let k = hmac(&k, &self.region);
        let k = hmac(&k, &self.service);
        let k = hmac(&k, "aws4_request");
        let sig = hex(&hmac(&k, &sts));
        format!("AWS4-HMAC-SHA256 Credential={}/{scope}, SignedHeaders={signed}, Signature={sig}", self.access_key_id)
    }
}

pub struct S3Backend {
    scheme: String,
    host: String,
    bucket: String,
    prefix: String,
    path_style: bool,
    signer: Signer,
    agent: ureq::Agent,
}

impl S3Backend {
    pub fn new(endpoint: &str, region: &str, bucket: &str, prefix: &str, access_key_id: &str, secret: &str, path_style: bool) -> CoreResult<Self> {
        let endpoint = endpoint.trim();
        let (scheme, rest) = endpoint.split_once("://").ok_or_else(|| CoreError::Invalid("the S3 endpoint must start with https://".into()))?;
        if scheme != "https" && scheme != "http" {
            return Err(CoreError::Invalid("the S3 endpoint must start with https://".into()));
        }
        let host = rest.split('/').next().unwrap_or_default().to_string();
        if host.is_empty() || bucket.trim().is_empty() || access_key_id.trim().is_empty() {
            return Err(CoreError::Invalid("endpoint, bucket and access key id are required".into()));
        }
        let prefix = prefix.trim().trim_matches('/');
        Ok(Self {
            scheme: scheme.into(),
            host,
            bucket: bucket.trim().into(),
            prefix: if prefix.is_empty() { String::new() } else { format!("{prefix}/") },
            path_style,
            signer: Signer {
                access_key_id: access_key_id.trim().into(),
                secret: secret.into(),
                region: if region.trim().is_empty() { "us-east-1".into() } else { region.trim().into() },
                service: "s3".into(),
            },
            agent: http_agent(),
        })
    }

    /// (host, encoded path) for an object key, or the bucket root for None.
    fn target(&self, key: Option<&str>) -> (String, String) {
        let obj = key.map(|k| format!("{}{k}", self.prefix));
        if self.path_style {
            let path = match obj {
                Some(o) => format!("/{}/{}", self.bucket, o),
                None => format!("/{}", self.bucket),
            };
            (self.host.clone(), uri_encode(&path, true))
        } else {
            let path = format!("/{}", obj.unwrap_or_default());
            (format!("{}.{}", self.bucket, self.host), uri_encode(&path, true))
        }
    }

    fn request(&self, method: &str, key: Option<&str>, query: &[(String, String)], body: &[u8]) -> CoreResult<(u16, Vec<u8>)> {
        let (host, uri) = self.target(key);
        let amz_date = chrono::Utc::now().format("%Y%m%dT%H%M%SZ").to_string();
        let payload_hash = hex(&Sha256::digest(body));
        let headers = vec![("host".to_string(), host.clone()), ("x-amz-content-sha256".to_string(), payload_hash.clone()), ("x-amz-date".to_string(), amz_date.clone())];
        let auth = self.signer.authorization(method, &uri, query, &headers, &payload_hash, &amz_date);
        let qs = query.iter().map(|(k, v)| format!("{}={}", uri_encode(k, false), uri_encode(v, false))).collect::<Vec<_>>().join("&");
        let url = format!("{}://{host}{uri}{}{qs}", self.scheme, if qs.is_empty() { "" } else { "?" });
        let mut send = vec![
            ("x-amz-content-sha256".to_string(), payload_hash),
            ("x-amz-date".to_string(), amz_date),
            ("Authorization".to_string(), auth),
        ];
        if method == "PUT" {
            send.push(("Content-Type".into(), "application/octet-stream".into()));
        }
        http_send(&self.agent, method, &url, &send, body)
    }
}

fn xml_unescape(s: &str) -> String {
    s.replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&apos;", "'").replace("&amp;", "&")
}

impl SyncBackend for S3Backend {
    fn label(&self) -> String {
        format!("S3 {}/{}{}", self.host, self.bucket, if self.prefix.is_empty() { String::new() } else { format!("/{}", self.prefix.trim_end_matches('/')) })
    }

    fn get(&self, key: &str) -> CoreResult<Option<Vec<u8>>> {
        check_key(key)?;
        let (status, body) = self.request("GET", Some(key), &[], &[])?;
        match status {
            200 => Ok(Some(body)),
            404 => Ok(None),
            s => Err(status_error("S3 GetObject", s, &body)),
        }
    }

    fn put(&self, key: &str, data: &[u8]) -> CoreResult<()> {
        check_key(key)?;
        let (status, body) = self.request("PUT", Some(key), &[], data)?;
        if (200..300).contains(&status) {
            Ok(())
        } else {
            Err(status_error("S3 PutObject", status, &body))
        }
    }

    fn exists(&self, key: &str) -> CoreResult<bool> {
        check_key(key)?;
        let (status, body) = self.request("HEAD", Some(key), &[], &[])?;
        match status {
            200..=299 => Ok(true),
            404 => Ok(false),
            s => Err(status_error("S3 HeadObject", s, &body)),
        }
    }

    fn list(&self, dir: &str) -> CoreResult<Vec<String>> {
        check_key(dir)?;
        let full = format!("{}{dir}/", self.prefix);
        let key_re = regex::Regex::new(r"<Key>([^<]+)</Key>").expect("regex");
        let token_re = regex::Regex::new(r"<NextContinuationToken>([^<]+)</NextContinuationToken>").expect("regex");
        let mut out = Vec::new();
        let mut token: Option<String> = None;
        loop {
            let mut q = vec![("list-type".to_string(), "2".to_string()), ("prefix".to_string(), full.clone()), ("delimiter".to_string(), "/".to_string())];
            if let Some(t) = &token {
                q.push(("continuation-token".into(), t.clone()));
            }
            let (status, body) = self.request("GET", None, &q, &[])?;
            if status != 200 {
                return Err(status_error("S3 ListObjectsV2", status, &body));
            }
            let xml = String::from_utf8_lossy(&body);
            for c in key_re.captures_iter(&xml) {
                let k = xml_unescape(&c[1]);
                if let Some(rel) = k.strip_prefix(&self.prefix) {
                    if rel.starts_with(&format!("{dir}/")) && !rel[dir.len() + 1..].contains('/') && check_key(rel).is_ok() {
                        out.push(rel.to_string());
                    }
                }
            }
            match token_re.captures(&xml).filter(|_| xml.contains("<IsTruncated>true</IsTruncated>")) {
                Some(c) => token = Some(xml_unescape(&c[1])),
                None => break,
            }
        }
        out.sort();
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn example_signer() -> Signer {
        Signer {
            access_key_id: "AKIAIOSFODNN7EXAMPLE".into(),
            secret: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY".into(),
            region: "us-east-1".into(),
            service: "s3".into(),
        }
    }

    const EMPTY: &str = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

    /// The "GET Object" example of the AWS SigV4 documentation.
    #[test]
    fn sigv4_matches_the_aws_get_object_example() {
        let headers = vec![
            ("host".to_string(), "examplebucket.s3.amazonaws.com".to_string()),
            ("range".to_string(), "bytes=0-9".to_string()),
            ("x-amz-content-sha256".to_string(), EMPTY.to_string()),
            ("x-amz-date".to_string(), "20130524T000000Z".to_string()),
        ];
        let auth = example_signer().authorization("GET", "/test.txt", &[], &headers, EMPTY, "20130524T000000Z");
        assert_eq!(
            auth,
            "AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41"
        );
    }

    /// The "GET Bucket (List Objects)" example (query string signing).
    #[test]
    fn sigv4_matches_the_aws_list_objects_example() {
        let headers = vec![
            ("host".to_string(), "examplebucket.s3.amazonaws.com".to_string()),
            ("x-amz-content-sha256".to_string(), EMPTY.to_string()),
            ("x-amz-date".to_string(), "20130524T000000Z".to_string()),
        ];
        let q = vec![("max-keys".to_string(), "2".to_string()), ("prefix".to_string(), "J".to_string())];
        let auth = example_signer().authorization("GET", "/", &q, &headers, EMPTY, "20130524T000000Z");
        assert!(auth.ends_with("Signature=34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7"), "{auth}");
    }

    #[test]
    fn path_and_virtual_host_style_targets() {
        let p = S3Backend::new("https://s3.eu-central-1.amazonaws.com", "eu-central-1", "slate", "/team/", "AK", "SK", true).unwrap();
        assert_eq!(p.target(Some("devices/a.json")), ("s3.eu-central-1.amazonaws.com".into(), "/slate/team/devices/a.json".into()));
        let v = S3Backend::new("https://s3.amazonaws.com", "", "slate", "", "AK", "SK", false).unwrap();
        assert_eq!(v.target(None), ("slate.s3.amazonaws.com".into(), "/".into()));
        assert!(S3Backend::new("s3.amazonaws.com", "", "b", "", "AK", "SK", true).is_err());
    }
}
