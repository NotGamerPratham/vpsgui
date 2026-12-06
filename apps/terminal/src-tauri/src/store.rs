//! Everything the app remembers: hosts, snippets, the theme, and the SSH host keys it has trusted.
//!
//! Plain JSON files in the app's data directory, one per kind, written atomically (a temp file, then
//! a rename) so a crash or a dead battery mid-write cannot leave a truncated file that loses a
//! person's hosts. **No password or passphrase is ever stored**: they are asked for when connecting
//! and live in memory only until the session is open. A private key is remembered by its path, never
//! its contents.

use std::collections::BTreeMap;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum AuthKind {
    Password,
    Key,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Host {
    pub id: String,
    pub name: String,
    pub host: String,
    pub port: u16,
    pub username: String,
    pub auth: AuthKind,
    /// Where the private key lives, for `auth: key`. The key itself is never copied.
    #[serde(default)]
    pub key_path: Option<String>,
    /// Unix seconds of the last successful connection, for the History tab.
    #[serde(default)]
    pub last_connected: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Snippet {
    pub id: String,
    pub name: String,
    pub command: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Settings {
    pub theme: String,
}

impl Default for Settings {
    fn default() -> Self {
        Settings { theme: "obsidian".into() }
    }
}

/// A host key the person has trusted.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KnownHost {
    pub key_type: String,
    pub fingerprint: String,
}

/// What a server's key means against what was trusted before.
#[derive(Debug, Clone, PartialEq)]
pub enum HostKeyCheck {
    /// Same key as last time.
    Known,
    /// Never seen this host: ask the person.
    Unknown,
    /// A different key than the one trusted. Either the server was rebuilt or someone is in the way;
    /// the app never connects through this on its own.
    Changed { trusted: String },
}

#[derive(Debug, thiserror::Error)]
pub enum StoreError {
    #[error("could not read or write {path}: {source}")]
    Io { path: String, source: std::io::Error },
    #[error("{0}")]
    Invalid(String),
}

/// Versions up to 0.1.0 seeded these six snippets on first launch. There are no default snippets any
/// more, so a snippet that is still exactly one of them (same name and same command, so never one
/// the person wrote or edited) is removed once on startup.
const LEGACY_STARTERS: [(&str, &str); 6] = [
    ("Check Specs", "uname -a && free -h && df -h /"),
    ("Update System", "apt update && apt upgrade -y"),
    ("Who Is Logged In", "w"),
    ("Docker Containers", "docker ps -a"),
    ("Listening Ports", "ss -tlnp"),
    ("Failed Services", "systemctl --failed"),
];

pub struct Store {
    dir: PathBuf,
    // One writer at a time: each change reads the file, edits it and writes it back.
    lock: Mutex<()>,
}

impl Store {
    pub fn new(dir: impl Into<PathBuf>) -> Result<Store, StoreError> {
        let dir = dir.into();
        fs::create_dir_all(&dir).map_err(|source| StoreError::Io { path: dir.display().to_string(), source })?;
        let store = Store { dir, lock: Mutex::new(()) };
        store.drop_legacy_starters()?;
        Ok(store)
    }

    fn drop_legacy_starters(&self) -> Result<(), StoreError> {
        let _guard = self.lock.lock().unwrap_or_else(|p| p.into_inner());
        if !self.path("snippets").exists() {
            return Ok(());
        }
        let all: Vec<Snippet> = self.read("snippets");
        let kept: Vec<Snippet> = all
            .iter()
            .filter(|s| !LEGACY_STARTERS.iter().any(|(n, c)| s.name == *n && s.command == *c))
            .cloned()
            .collect();
        if kept.len() != all.len() {
            self.write("snippets", &kept)?;
        }
        Ok(())
    }

    fn path(&self, name: &str) -> PathBuf {
        self.dir.join(format!("{name}.json"))
    }

    fn read<T: for<'de> Deserialize<'de> + Default>(&self, name: &str) -> T {
        let path = self.path(name);
        match fs::read_to_string(&path) {
            Ok(text) => serde_json::from_str(&text).unwrap_or_else(|e| {
                // A damaged file must not lock the app: keep it for inspection and start clean.
                let _ = fs::rename(&path, path.with_extension("json.damaged"));
                eprintln!("{name}.json was unreadable ({e}); moved aside");
                T::default()
            }),
            Err(_) => T::default(),
        }
    }

    fn write<T: Serialize>(&self, name: &str, value: &T) -> Result<(), StoreError> {
        let path = self.path(name);
        let tmp = path.with_extension("json.tmp");
        let io = |p: &Path, source| StoreError::Io { path: p.display().to_string(), source };
        let text = serde_json::to_string_pretty(value).map_err(|e| StoreError::Invalid(e.to_string()))?;
        {
            let mut f = fs::File::create(&tmp).map_err(|e| io(&tmp, e))?;
            f.write_all(text.as_bytes()).map_err(|e| io(&tmp, e))?;
            f.sync_all().map_err(|e| io(&tmp, e))?;
        }
        fs::rename(&tmp, &path).map_err(|e| io(&path, e))
    }

    // ---- hosts -------------------------------------------------------------------------------

    pub fn hosts(&self) -> Vec<Host> {
        self.read("hosts")
    }

    pub fn host(&self, id: &str) -> Option<Host> {
        self.hosts().into_iter().find(|h| h.id == id)
    }

    /// Add a host (empty id) or update one. Returns what was stored.
    pub fn save_host(&self, mut host: Host) -> Result<Host, StoreError> {
        host.name = host.name.trim().to_string();
        host.host = host.host.trim().to_string();
        host.username = host.username.trim().to_string();
        if host.host.is_empty() || host.host.contains(char::is_whitespace) {
            return Err(StoreError::Invalid("Enter the server's address.".into()));
        }
        if host.username.is_empty() {
            return Err(StoreError::Invalid("Enter the user name to sign in as.".into()));
        }
        if host.port == 0 {
            return Err(StoreError::Invalid("Port must be 1-65535.".into()));
        }
        if host.auth == AuthKind::Key && host.key_path.as_deref().map_or(false, |p| p.trim().is_empty()) {
            host.key_path = None;
        }
        if host.name.is_empty() {
            host.name = host.host.clone();
        }
        let _guard = self.lock.lock().unwrap();
        let mut hosts: Vec<Host> = self.read("hosts");
        if host.id.is_empty() {
            host.id = uuid::Uuid::new_v4().to_string();
            hosts.push(host.clone());
        } else if let Some(slot) = hosts.iter_mut().find(|h| h.id == host.id) {
            // Keep the history across an edit.
            host.last_connected = slot.last_connected;
            *slot = host.clone();
        } else {
            hosts.push(host.clone());
        }
        self.write("hosts", &hosts)?;
        Ok(host)
    }

    pub fn delete_host(&self, id: &str) -> Result<(), StoreError> {
        let _guard = self.lock.lock().unwrap();
        let mut hosts: Vec<Host> = self.read("hosts");
        hosts.retain(|h| h.id != id);
        self.write("hosts", &hosts)
    }

    pub fn mark_connected(&self, id: &str, when: u64) -> Result<(), StoreError> {
        let _guard = self.lock.lock().unwrap();
        let mut hosts: Vec<Host> = self.read("hosts");
        if let Some(h) = hosts.iter_mut().find(|h| h.id == id) {
            h.last_connected = Some(when);
            self.write("hosts", &hosts)?;
        }
        Ok(())
    }

    // ---- snippets ----------------------------------------------------------------------------

    pub fn snippets(&self) -> Vec<Snippet> {
        self.read("snippets")
    }

    pub fn save_snippet(&self, mut snippet: Snippet) -> Result<Snippet, StoreError> {
        snippet.name = snippet.name.trim().to_string();
        // Keep the command exactly as typed apart from the ends: inner spaces and newlines matter.
        snippet.command = snippet.command.trim_matches(|c| c == '\r' || c == '\n').to_string();
        if snippet.command.trim().is_empty() {
            return Err(StoreError::Invalid("A snippet needs a command.".into()));
        }
        if snippet.name.is_empty() {
            snippet.name = snippet.command.lines().next().unwrap_or("").chars().take(40).collect();
        }
        let _guard = self.lock.lock().unwrap();
        let mut all: Vec<Snippet> = self.read("snippets");
        if snippet.id.is_empty() {
            snippet.id = uuid::Uuid::new_v4().to_string();
            all.insert(0, snippet.clone());
        } else if let Some(slot) = all.iter_mut().find(|s| s.id == snippet.id) {
            *slot = snippet.clone();
        } else {
            all.insert(0, snippet.clone());
        }
        self.write("snippets", &all)?;
        Ok(snippet)
    }

    pub fn delete_snippet(&self, id: &str) -> Result<(), StoreError> {
        let _guard = self.lock.lock().unwrap();
        let mut all: Vec<Snippet> = self.read("snippets");
        all.retain(|s| s.id != id);
        self.write("snippets", &all)
    }

    // ---- settings ----------------------------------------------------------------------------

    pub fn settings(&self) -> Settings {
        self.read("settings")
    }

    pub fn set_theme(&self, theme: &str) -> Result<Settings, StoreError> {
        let _guard = self.lock.lock().unwrap();
        let settings = Settings { theme: theme.to_string() };
        self.write("settings", &settings)?;
        Ok(settings)
    }

    // ---- trusted host keys -------------------------------------------------------------------

    /// `host:port` is the identity: the same address on another port is a different server.
    pub fn host_key_id(host: &str, port: u16) -> String {
        format!("{}:{}", host.to_lowercase(), port)
    }

    pub fn check_host_key(&self, host: &str, port: u16, fingerprint: &str) -> HostKeyCheck {
        let known: BTreeMap<String, KnownHost> = self.read("known_hosts");
        match known.get(&Self::host_key_id(host, port)) {
            None => HostKeyCheck::Unknown,
            Some(k) if k.fingerprint == fingerprint => HostKeyCheck::Known,
            Some(k) => HostKeyCheck::Changed { trusted: k.fingerprint.clone() },
        }
    }

    pub fn trust_host_key(&self, host: &str, port: u16, key_type: &str, fingerprint: &str) -> Result<(), StoreError> {
        let _guard = self.lock.lock().unwrap();
        let mut known: BTreeMap<String, KnownHost> = self.read("known_hosts");
        known.insert(
            Self::host_key_id(host, port),
            KnownHost { key_type: key_type.into(), fingerprint: fingerprint.into() },
        );
        self.write("known_hosts", &known)
    }

    /// Forget a trusted key, for a server that was reinstalled on purpose.
    pub fn forget_host_key(&self, host: &str, port: u16) -> Result<(), StoreError> {
        let _guard = self.lock.lock().unwrap();
        let mut known: BTreeMap<String, KnownHost> = self.read("known_hosts");
        known.remove(&Self::host_key_id(host, port));
        self.write("known_hosts", &known)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_store() -> (Store, PathBuf) {
        let dir = std::env::temp_dir().join(format!("vpsgui-terminal-test-{}", uuid::Uuid::new_v4()));
        (Store::new(&dir).unwrap(), dir)
    }

    fn host(name: &str) -> Host {
        Host {
            id: String::new(),
            name: name.into(),
            host: "203.0.113.7".into(),
            port: 22,
            username: "root".into(),
            auth: AuthKind::Password,
            key_path: None,
            last_connected: None,
        }
    }

    #[test]
    fn a_new_install_has_no_snippets_and_old_starters_are_removed_but_yours_are_kept() {
        let (store, dir) = temp_store();
        assert!(store.snippets().is_empty());

        // What 0.1.0 wrote, plus one the person made, and one starter they edited.
        let starter = |n: &str, c: &str| Snippet { id: uuid::Uuid::new_v4().to_string(), name: n.into(), command: c.into() };
        let mine = starter("Mine", "ls -la");
        let edited = starter("Check Specs", "uname -a");
        store
            .write("snippets", &vec![starter("Check Specs", "uname -a && free -h && df -h /"), starter("Update System", "apt update && apt upgrade -y"), mine.clone(), edited.clone()])
            .unwrap();

        let again = Store::new(&dir).unwrap();
        let ids: Vec<String> = again.snippets().into_iter().map(|s| s.id).collect();
        assert_eq!(ids, vec![mine.id, edited.id]);
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn hosts_are_added_edited_and_removed_and_keep_their_history() {
        let (store, dir) = temp_store();
        let saved = store.save_host(host("web")).unwrap();
        assert!(!saved.id.is_empty());
        store.mark_connected(&saved.id, 1_700_000_000).unwrap();

        let mut edited = saved.clone();
        edited.name = "web-1".into();
        edited.last_connected = None; // an edit form does not carry history
        let after = store.save_host(edited).unwrap();
        assert_eq!(after.name, "web-1");
        assert_eq!(store.host(&saved.id).unwrap().last_connected, Some(1_700_000_000));
        assert_eq!(store.hosts().len(), 1);

        store.delete_host(&saved.id).unwrap();
        assert!(store.hosts().is_empty());
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn a_host_needs_an_address_a_user_and_a_port() {
        let (store, dir) = temp_store();
        let mut h = host("x");
        h.host = " ".into();
        assert!(store.save_host(h).is_err());
        let mut h = host("x");
        h.host = "has space".into();
        assert!(store.save_host(h).is_err());
        let mut h = host("x");
        h.username = "".into();
        assert!(store.save_host(h).is_err());
        let mut h = host("x");
        h.port = 0;
        assert!(store.save_host(h).is_err());
        // An unnamed host is named after its address.
        let mut h = host("");
        h.name = "  ".into();
        assert_eq!(store.save_host(h).unwrap().name, "203.0.113.7");
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn snippets_keep_inner_whitespace_and_need_a_command() {
        let (store, dir) = temp_store();
        assert!(store.save_snippet(Snippet { id: String::new(), name: "n".into(), command: " \n ".into() }).is_err());
        let s = store
            .save_snippet(Snippet { id: String::new(), name: String::new(), command: "echo  'a  b'\nls\n".into() })
            .unwrap();
        assert_eq!(s.command, "echo  'a  b'\nls");
        assert_eq!(s.name, "echo  'a  b'"); // named after the first line
        // New snippets go to the top.
        assert_eq!(store.snippets()[0].id, s.id);
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn host_keys_are_trusted_once_and_a_change_is_never_silent() {
        let (store, dir) = temp_store();
        assert_eq!(store.check_host_key("Example.COM", 22, "SHA256:aaa"), HostKeyCheck::Unknown);
        store.trust_host_key("example.com", 22, "ssh-ed25519", "SHA256:aaa").unwrap();
        // Host names are case-insensitive; the same key is fine.
        assert_eq!(store.check_host_key("EXAMPLE.com", 22, "SHA256:aaa"), HostKeyCheck::Known);
        // A different key for the same host is reported, with what was trusted.
        assert_eq!(
            store.check_host_key("example.com", 22, "SHA256:bbb"),
            HostKeyCheck::Changed { trusted: "SHA256:aaa".into() }
        );
        // Another port is another server.
        assert_eq!(store.check_host_key("example.com", 2222, "SHA256:bbb"), HostKeyCheck::Unknown);
        // Forgetting (a rebuilt server) makes it unknown again, not trusted.
        store.forget_host_key("example.com", 22).unwrap();
        assert_eq!(store.check_host_key("example.com", 22, "SHA256:bbb"), HostKeyCheck::Unknown);
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn a_damaged_file_is_set_aside_instead_of_locking_the_app() {
        let (store, dir) = temp_store();
        fs::write(dir.join("hosts.json"), "{ not json").unwrap();
        assert!(store.hosts().is_empty());
        assert!(dir.join("hosts.json.damaged").exists());
        // And the app can write again.
        store.save_host(host("fresh")).unwrap();
        assert_eq!(store.hosts().len(), 1);
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn nothing_secret_is_ever_written() {
        let (store, dir) = temp_store();
        let mut h = host("keyed");
        h.auth = AuthKind::Key;
        h.key_path = Some("/home/me/.ssh/id_ed25519".into());
        store.save_host(h).unwrap();
        let text = fs::read_to_string(dir.join("hosts.json")).unwrap();
        // The path is remembered; there is no field that could hold a password or key material.
        assert!(text.contains("keyPath"));
        assert!(!text.to_lowercase().contains("password\":"));
        assert!(!text.contains("PRIVATE KEY"));
        fs::remove_dir_all(dir).ok();
    }
}
