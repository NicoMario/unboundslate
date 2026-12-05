//! End-to-end encryption for sync. Backends only ever store sealed blobs:
//!
//! - The 256-bit master key comes from a passphrase (Argon2id, salt in the
//!   store header) or from the OS random generator (shown once as a
//!   recovery key). It lives in the macOS Keychain, never on the backend.
//! - Sub-keys are derived with HMAC-SHA256 for separate purposes:
//!   encryption, content ids and the key check.
//! - Blobs are sealed with XChaCha20-Poly1305 (random 192-bit nonce) and
//!   padded, so the backend sees neither content nor exact sizes. The
//!   associated data binds each blob to its purpose and name, so a backend
//!   cannot swap one blob for another without detection.
//! - Content ids are keyed hashes (HMAC), so the backend cannot confirm a
//!   guess of a known file by hashing it. File paths only appear inside the
//!   encrypted manifests.

use argon2::{Algorithm, Argon2, Params, Version};
use base64::Engine as _;
use chacha20poly1305::aead::{Aead, KeyInit, Payload};
use chacha20poly1305::{XChaCha20Poly1305, XNonce};
use hmac::{Hmac, Mac};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::core::error::{CoreError, CoreResult};

const MAGIC: &[u8; 4] = b"USE1";
const NONCE_LEN: usize = 24;
const KEY_CHECK: &[u8] = b"unboundslate sync key check v1";

type HmacSha256 = Hmac<Sha256>;

pub fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// Plain SHA-256 of a file (local change detection only, never uploaded).
pub fn sha256_hex(bytes: &[u8]) -> String {
    hex(&Sha256::digest(bytes))
}

pub fn random_bytes<const N: usize>() -> [u8; N] {
    let mut out = [0u8; N];
    getrandom::fill(&mut out).expect("the OS random generator is available");
    out
}

pub fn random_id(bytes: usize) -> String {
    let mut out = vec![0u8; bytes];
    getrandom::fill(&mut out).expect("the OS random generator is available");
    hex(&out)
}

/// Argon2id parameters, stored in the (public) store header.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct KdfParams {
    pub algorithm: String,
    /// Base64 salt (16 random bytes).
    pub salt: String,
    pub m_cost_kib: u32,
    pub t_cost: u32,
    pub p_cost: u32,
}

impl KdfParams {
    /// RFC 9106 second recommended option (64 MiB, 3 passes), one lane.
    pub fn recommended() -> Self {
        Self::with_cost(64 * 1024, 3)
    }

    /// Custom cost (tests use a cheap one).
    pub fn with_cost(m_cost_kib: u32, t_cost: u32) -> Self {
        Self {
            algorithm: "argon2id".into(),
            salt: base64::engine::general_purpose::STANDARD.encode(random_bytes::<16>()),
            m_cost_kib,
            t_cost,
            p_cost: 1,
        }
    }
}

/// The 256-bit master key. Zeroed on drop.
#[derive(Clone)]
pub struct SyncKey([u8; 32]);

impl Drop for SyncKey {
    fn drop(&mut self) {
        for b in self.0.iter_mut() {
            // Volatile write so the compiler keeps the wipe.
            unsafe { std::ptr::write_volatile(b, 0) };
        }
    }
}

impl std::fmt::Debug for SyncKey {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("SyncKey(…)")
    }
}

impl SyncKey {
    pub fn generate() -> Self {
        Self(random_bytes::<32>())
    }

    pub fn from_passphrase(passphrase: &str, kdf: &KdfParams) -> CoreResult<Self> {
        if kdf.algorithm != "argon2id" {
            return Err(CoreError::Invalid(format!("unsupported key derivation `{}`", kdf.algorithm)));
        }
        if passphrase.chars().count() < 8 {
            return Err(CoreError::Invalid("the passphrase needs at least 8 characters".into()));
        }
        let salt = base64::engine::general_purpose::STANDARD
            .decode(&kdf.salt)
            .map_err(|e| CoreError::Invalid(format!("store salt: {e}")))?;
        let params = Params::new(kdf.m_cost_kib, kdf.t_cost, kdf.p_cost, Some(32)).map_err(|e| CoreError::Invalid(format!("argon2: {e}")))?;
        let mut out = [0u8; 32];
        Argon2::new(Algorithm::Argon2id, Version::V0x13, params)
            .hash_password_into(passphrase.as_bytes(), &salt, &mut out)
            .map_err(|e| CoreError::Invalid(format!("argon2: {e}")))?;
        Ok(Self(out))
    }

    /// Key as stored in the Keychain (base64).
    pub fn export(&self) -> String {
        base64::engine::general_purpose::STANDARD.encode(self.0)
    }

    pub fn import(text: &str) -> CoreResult<Self> {
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(text.trim())
            .map_err(|_| CoreError::Invalid("the stored sync key is damaged".into()))?;
        let arr: [u8; 32] = bytes.try_into().map_err(|_| CoreError::Invalid("the stored sync key has the wrong length".into()))?;
        Ok(Self(arr))
    }

    fn subkey(&self, label: &str) -> [u8; 32] {
        let mut mac = <HmacSha256 as KeyInit>::new_from_slice(&self.0).expect("hmac accepts any key length");
        mac.update(b"unboundslate/sync/v1/");
        mac.update(label.as_bytes());
        mac.finalize().into_bytes().into()
    }

    /// Keyed content id of a file: equal files dedupe, the backend learns nothing.
    pub fn blob_id(&self, content: &[u8]) -> String {
        let mut mac = <HmacSha256 as KeyInit>::new_from_slice(&self.subkey("blob-id")).expect("hmac");
        mac.update(content);
        hex(&mac.finalize().into_bytes())
    }

    /// Encrypt `plain`; `aad` names what the blob is (checked on open).
    pub fn seal(&self, aad: &str, plain: &[u8]) -> Vec<u8> {
        let cipher = XChaCha20Poly1305::new((&self.subkey("enc")).into());
        let nonce_bytes = random_bytes::<NONCE_LEN>();
        let nonce = &XNonce::from(nonce_bytes);
        let padded = pad(plain);
        let ad = associated(aad);
        let ct = cipher.encrypt(nonce, Payload { msg: &padded, aad: &ad }).expect("xchacha20poly1305 encryption cannot fail");
        let mut out = Vec::with_capacity(MAGIC.len() + NONCE_LEN + ct.len());
        out.extend_from_slice(MAGIC);
        out.extend_from_slice(&nonce_bytes);
        out.extend_from_slice(&ct);
        out
    }

    /// Decrypt and authenticate. Fails on a wrong key, a changed byte or a
    /// blob stored under another name.
    pub fn open(&self, aad: &str, sealed: &[u8]) -> CoreResult<Vec<u8>> {
        if sealed.len() < MAGIC.len() + NONCE_LEN + 16 || &sealed[..4] != MAGIC {
            return Err(CoreError::Invalid(format!("`{aad}` is not an UnboundSlate sync blob")));
        }
        let cipher = XChaCha20Poly1305::new((&self.subkey("enc")).into());
        let nonce = &XNonce::try_from(&sealed[4..4 + NONCE_LEN]).expect("length checked above");
        let ad = associated(aad);
        let padded = cipher
            .decrypt(nonce, Payload { msg: &sealed[4 + NONCE_LEN..], aad: &ad })
            .map_err(|_| CoreError::Invalid(format!("`{aad}` failed authentication: wrong key or tampered data")))?;
        unpad(&padded).ok_or_else(|| CoreError::Invalid(format!("`{aad}` has invalid padding")))
    }

    /// Sealed known text stored in the store header, to verify a key.
    pub fn key_check(&self, store_id: &str) -> String {
        base64::engine::general_purpose::STANDARD.encode(self.seal(&format!("key-check/{store_id}"), KEY_CHECK))
    }

    pub fn verify(&self, store_id: &str, check: &str) -> bool {
        let Ok(sealed) = base64::engine::general_purpose::STANDARD.decode(check) else { return false };
        self.open(&format!("key-check/{store_id}"), &sealed).map(|p| p == KEY_CHECK).unwrap_or(false)
    }

    /// The key as 14 groups of 4 Crockford base32 characters (32 key bytes
    /// plus a 3-byte checksum), e.g. `K7Q2-…`.
    pub fn recovery_phrase(&self) -> String {
        let mut data = self.0.to_vec();
        data.extend_from_slice(&Sha256::digest(self.0)[..3]);
        let text = base32_encode(&data);
        text.as_bytes().chunks(4).map(|c| std::str::from_utf8(c).unwrap_or_default()).collect::<Vec<_>>().join("-")
    }

    pub fn from_recovery_phrase(phrase: &str) -> CoreResult<Self> {
        let bad = || CoreError::Invalid("that is not a valid recovery key (56 characters in groups of four)".into());
        let data = base32_decode(phrase).ok_or_else(bad)?;
        if data.len() != 35 {
            return Err(bad());
        }
        let key: [u8; 32] = data[..32].try_into().map_err(|_| bad())?;
        if Sha256::digest(key)[..3] != data[32..] {
            return Err(CoreError::Invalid("the recovery key has a typo (checksum does not match)".into()));
        }
        Ok(Self(key))
    }
}

fn associated(aad: &str) -> Vec<u8> {
    let mut v = MAGIC.to_vec();
    v.extend_from_slice(aad.as_bytes());
    v
}

/// Length prefix + zero padding to the next power of two (minimum 256
/// bytes, then steps of 1 MiB above 1 MiB), hiding exact file sizes.
fn pad(plain: &[u8]) -> Vec<u8> {
    let need = plain.len() + 8;
    let target = if need <= 256 {
        256
    } else if need <= 1 << 20 {
        need.next_power_of_two()
    } else {
        need.div_ceil(1 << 20) * (1 << 20)
    };
    let mut out = Vec::with_capacity(target);
    out.extend_from_slice(&(plain.len() as u64).to_le_bytes());
    out.extend_from_slice(plain);
    out.resize(target, 0);
    out
}

fn unpad(padded: &[u8]) -> Option<Vec<u8>> {
    let len = u64::from_le_bytes(padded.get(..8)?.try_into().ok()?) as usize;
    padded.get(8..8 + len).map(<[u8]>::to_vec)
}

const CROCKFORD: &[u8; 32] = b"0123456789ABCDEFGHJKMNPQRSTVWXYZ";

fn base32_encode(data: &[u8]) -> String {
    let mut out = String::new();
    let (mut buf, mut bits) = (0u32, 0u32);
    for &b in data {
        buf = (buf << 8) | b as u32;
        bits += 8;
        while bits >= 5 {
            bits -= 5;
            out.push(CROCKFORD[((buf >> bits) & 31) as usize] as char);
        }
    }
    if bits > 0 {
        out.push(CROCKFORD[((buf << (5 - bits)) & 31) as usize] as char);
    }
    out
}

fn base32_decode(text: &str) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    let (mut buf, mut bits) = (0u32, 0u32);
    for c in text.chars().filter(|c| !c.is_whitespace() && *c != '-') {
        let c = match c.to_ascii_uppercase() {
            'O' => '0',
            'I' | 'L' => '1',
            c => c,
        };
        let v = CROCKFORD.iter().position(|&x| x as char == c)? as u32;
        buf = (buf << 5) | v;
        bits += 5;
        if bits >= 8 {
            bits -= 8;
            out.push(((buf >> bits) & 0xff) as u8);
        }
    }
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    const KAT_KEY_CHECK: &str = "VVNFMZZIKW2w04bGM2TcfwkqSsMAQd8/nCZI5nU5r9o9bzJX36P0j2+Q2wjNLchz1Uw6futzxglmvRC5CUPrreMYNFAd3BQHIZQVaZkGwXOAE0O8GcNWo78lr80jGWEAb7eSkmnUOdaPxanT2slDmPZvBlW7jpDzepz7GrF9oOCegwdIFoWpKs5W7/Lk/476XT8WNoB4U5EG76bJQCv6Sqyqlv5ApCq83cURIBlNbsvcoAZPqm3KofWMx95ClNYSElS6TCVIaKF5HZXIwQHU6LaGzdtgJaH+x/TgFwNtPa1Uz64gps28Bo6LIWehOkQVPjRmlsOv6FFIxi+wciSCptJPSS05ksJeoxJUbmO+NefVH+wcqhxU1on3JP2YJ6k5wScV4iqvDsXJEvaa";
    const KAT_SEALED: &str = "555345310b75daffec52dcf97eb6149366b74e50033b5ba78ec9926be0551ee7412211586902ba3de96a15bdbc26b0cb4df0caa37b30c10fb5f2650ca62e7ccd7be49fcf60f7861642915cb56ceea8f28a8918e0dd54df775517171303c36d31ba2c671a3a664a76260cecf0304909f1777973cddcb1db579ccf5ef392139b22ea8036448e050ccd0a23b858f8f560978c5b990a089f2efe44cf1bbf0fd41cacec411a3147ad5b8f33278a210476b62989e3dfdd7314f4b69dac14d6c36a375646f2a84a59f65228ec53a1080b726fc584584e610a346300c1c5ccf7a269a3e1907bdcd43b29e32a56ebaf9f5bc6ffb3845e10d940af9128bc94e5fbed6e76e83a5de533748063a861aa14aa6acd2f4781fbe08b505987697f4bdc12e2278b4c0024b7051a92f2413b2a9129";

    // --- deps-dec --- fixed vectors: a crypto crate upgrade must not change stored data
    #[test]
    fn known_answers_survive_crate_upgrades() {
        let key = SyncKey([7u8; 32]);
        let kdf = KdfParams { algorithm: "argon2id".into(), salt: base64::engine::general_purpose::STANDARD.encode([3u8; 16]), m_cost_kib: 64, t_cost: 1, p_cost: 1 };
        let derived = SyncKey::from_passphrase("correct horse battery staple", &kdf).unwrap();
        assert_eq!(derived.export(), "R6Mh7Of2A97pavadqopofYLY8Itwpgwmjt+d2aDPxrA=");
        assert_eq!(key.blob_id(b"# Acme Corp roadmap\n"), "07fb7991e7bd9f45069e386783c0920d51b7b7581ebf6be99a69e5fdceda1682");
        assert_eq!(sha256_hex(b"Globex Retail"), "fbd76e26bb630cc9bbcbe95379a63955fcbeb08c066364303c29f3658f37f7c9");
        // Written by the previous crate versions: still verifies and opens.
        assert!(key.verify("store-acme", KAT_KEY_CHECK));
        let sealed: Vec<u8> = (0..KAT_SEALED.len()).step_by(2).map(|i| u8::from_str_radix(&KAT_SEALED[i..i + 2], 16).unwrap()).collect();
        assert_eq!(key.open("blob/acme", &sealed).unwrap(), b"# Acme Corp roadmap\n");
    }

    #[test]
    fn seal_open_round_trip_and_tamper_detection() {
        let key = SyncKey::generate();
        let sealed = key.seal("blob/abc", b"# Secret plan\n");
        assert!(!sealed.windows(6).any(|w| w == b"Secret"), "no plaintext on the wire");
        assert_eq!(sealed.len(), 4 + 24 + 256 + 16, "padded to 256 bytes");
        assert_eq!(key.open("blob/abc", &sealed).unwrap(), b"# Secret plan\n");
        // A flipped bit anywhere fails authentication.
        for i in [5, 30, sealed.len() - 1] {
            let mut bad = sealed.clone();
            bad[i] ^= 1;
            assert!(key.open("blob/abc", &bad).is_err(), "byte {i}");
        }
        // The same blob under another name (swapped by the backend) fails.
        assert!(key.open("blob/abd", &sealed).is_err());
        // Another key fails.
        assert!(SyncKey::generate().open("blob/abc", &sealed).is_err());
        // Two seals of the same content differ (random nonce).
        assert_ne!(key.seal("blob/abc", b"x"), key.seal("blob/abc", b"x"));
    }

    #[test]
    fn passphrase_and_recovery_key() {
        let kdf = KdfParams::with_cost(64, 1);
        let a = SyncKey::from_passphrase("correct horse battery", &kdf).unwrap();
        let b = SyncKey::from_passphrase("correct horse battery", &kdf).unwrap();
        assert_eq!(a.export(), b.export());
        assert_ne!(SyncKey::from_passphrase("correct horse battery!", &kdf).unwrap().export(), a.export());
        assert!(SyncKey::from_passphrase("short", &kdf).is_err());
        let check = a.key_check("store1");
        assert!(b.verify("store1", &check));
        assert!(!SyncKey::generate().verify("store1", &check));

        let phrase = a.recovery_phrase();
        assert_eq!(phrase.len(), 56 + 13);
        let back = SyncKey::from_recovery_phrase(&phrase.to_lowercase().replace('-', " ")).unwrap();
        assert_eq!(back.export(), a.export());
        let mut typo: Vec<char> = phrase.chars().collect();
        typo[3] = if typo[3] == 'A' { 'B' } else { 'A' };
        assert!(SyncKey::from_recovery_phrase(&typo.into_iter().collect::<String>()).is_err());
        assert_eq!(SyncKey::import(&a.export()).unwrap().blob_id(b"x"), a.blob_id(b"x"));
    }

    #[test]
    fn blob_ids_are_keyed() {
        let (a, b) = (SyncKey::generate(), SyncKey::generate());
        assert_eq!(a.blob_id(b"same"), a.blob_id(b"same"));
        assert_ne!(a.blob_id(b"same"), b.blob_id(b"same"));
        assert_ne!(a.blob_id(b"same"), sha256_hex(b"same"));
    }

    #[test]
    fn padding_hides_sizes() {
        assert_eq!(pad(&[1; 10]).len(), 256);
        assert_eq!(pad(&[1; 300]).len(), 512);
        assert_eq!(pad(&[1; 2 << 20]).len(), 3 << 20);
        assert_eq!(unpad(&pad(b"hello")).unwrap(), b"hello");
    }
}
