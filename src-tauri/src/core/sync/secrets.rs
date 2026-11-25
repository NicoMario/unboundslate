//! Where the sync key and backend passwords live: the macOS Keychain in
//! the app, memory in tests. Never in the vault, never in config files.

use std::collections::HashMap;
use std::sync::Mutex;

use crate::core::error::{CoreError, CoreResult};

pub const KEYCHAIN_SERVICE: &str = "dev.unboundslate.sync";

pub trait SecretStore: Send + Sync {
    fn get(&self, account: &str) -> CoreResult<Option<String>>;
    fn set(&self, account: &str, value: &str) -> CoreResult<()>;
    fn delete(&self, account: &str) -> CoreResult<()>;
}

/// Account name of the encryption key of a store.
pub fn key_account(store_id: &str) -> String {
    format!("key:{store_id}")
}

/// Account name of the backend password / secret access key.
pub fn backend_account(store_id: &str) -> String {
    format!("backend:{store_id}")
}

/// The system keychain (macOS Keychain via `keyring`).
pub struct Keychain;

impl Keychain {
    fn entry(account: &str) -> CoreResult<keyring::Entry> {
        keyring::Entry::new(KEYCHAIN_SERVICE, account).map_err(|e| CoreError::Invalid(format!("keychain: {e}")))
    }
}

impl SecretStore for Keychain {
    fn get(&self, account: &str) -> CoreResult<Option<String>> {
        match Self::entry(account)?.get_password() {
            Ok(v) if !v.is_empty() => Ok(Some(v)),
            Ok(_) | Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(CoreError::Invalid(format!("keychain: {e}"))),
        }
    }

    fn set(&self, account: &str, value: &str) -> CoreResult<()> {
        Self::entry(account)?.set_password(value).map_err(|e| CoreError::Invalid(format!("keychain: {e}")))
    }

    fn delete(&self, account: &str) -> CoreResult<()> {
        match Self::entry(account)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(CoreError::Invalid(format!("keychain: {e}"))),
        }
    }
}

/// In-memory secrets (tests).
#[derive(Default)]
pub struct MemorySecrets(Mutex<HashMap<String, String>>);

impl SecretStore for MemorySecrets {
    fn get(&self, account: &str) -> CoreResult<Option<String>> {
        Ok(self.0.lock().unwrap_or_else(|p| p.into_inner()).get(account).cloned())
    }
    fn set(&self, account: &str, value: &str) -> CoreResult<()> {
        self.0.lock().unwrap_or_else(|p| p.into_inner()).insert(account.into(), value.into());
        Ok(())
    }
    fn delete(&self, account: &str) -> CoreResult<()> {
        self.0.lock().unwrap_or_else(|p| p.into_inner()).remove(account);
        Ok(())
    }
}
