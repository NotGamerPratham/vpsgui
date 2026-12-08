//! Everything the app remembers: hosts, keychain SSH keys, snippets, the theme, and trusted host keys.
//!
//! Plain JSON files in the app's data directory, one per kind, written atomically (a temp file, then
//! a rename) so a crash or a dead battery mid-write cannot leave a truncated file that loses a
//! person's hosts. **No password or passphrase is ever stored**: they are asked for when connecting
//! and live in memory only until the session is open. Keychain metadata (`keys.json`) never stores
//! private key material — generated or imported keys live in mode-0600 files under `<data>/keys/`,
//! and existing keys added by path stay untouched on disk.

use std::collections::BTreeMap;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use rand_core::OsRng;
use russh::keys::{self, ssh_key::LineEnding, Algorithm, EcdsaCurve, HashAlg, PrivateKey, PublicKey};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum AuthKind {
    #[default]
    Password,
    Key,
}

/// A proxy the first hop goes through. Only proxies without a password: a password here would have
/// to be stored, and nothing in this app stores passwords.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ProxyKind {
    Socks5,
    Http,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Proxy {
    pub kind: ProxyKind,
    pub host: String,
    pub port: u16,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct EnvVar {
    pub name: String,
    pub value: String,
}

/// How many hosts a chain may pass through before the target.
pub const MAX_JUMPS: usize = 3;

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Host {
    pub id: String,
    pub name: String,
    pub host: String,
    pub port: u16,
    pub username: String,
    pub auth: AuthKind,
    /// Where the private key lives, for `auth: key`. The key itself is never copied into `hosts.json`.
    #[serde(default)]
    pub key_path: Option<String>,
    /// Unix seconds of the last successful connection, for the History tab.
    #[serde(default)]
    pub last_connected: Option<u64>,
    /// An OpenSSH user certificate (`id_ed25519-cert.pub`) signed for `key_path`'s key.
    #[serde(default)]
    pub cert_path: Option<String>,
    /// Let the server use this computer's SSH agent (for `git` or a further `ssh` from the server).
    #[serde(default)]
    pub agent_forwarding: bool,
    /// A snippet typed into the shell as soon as it opens.
    #[serde(default)]
    pub startup_snippet_id: Option<String>,
    /// Reach this host through another saved host (ssh -J). That host can have its own jump.
    #[serde(default)]
    pub jump_host_id: Option<String>,
    #[serde(default)]
    pub proxy: Option<Proxy>,
    /// Sent with the session. The server applies only names its sshd_config AcceptEnv allows.
    #[serde(default)]
    pub env: Vec<EnvVar>,
    /// Ask for a UTF-8 locale (LANG and LC_CTYPE=C.UTF-8) unless `env` sets them.
    #[serde(default)]
    pub utf8: bool,
}

/// Metadata for an SSH key in the Keychain. Private key bytes never appear in `keys.json`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KeyEntry {
    pub id: String,
    pub name: String,
    pub key_type: String,
    pub fingerprint: String,
    pub public_key: String,
    /// Path to the private key file on disk (either user's path or `<app_data>/keys/<id>`).
    pub path: String,
    pub encrypted: bool,
    /// True when VPSGUI Terminal created/owns the file under `<app_data>/keys/` and removes it on delete.
    pub managed: bool,
    pub created_at: u64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Snippet {
    pub id: String,
    pub name: String,
    pub command: String,
}

fn default_theme() -> String {
    "obsidian".into()
}
fn default_font_family() -> String {
    "jetbrains".into()
}
fn default_font_size() -> u16 {
    14
}
fn default_line_height() -> f32 {
    1.2
}
fn default_cursor_style() -> String {
    "block".into()
}
fn default_right_click() -> String {
    "paste".into()
}

fn default_true() -> bool {
    true
}
fn default_scrollback() -> u32 {
    5000
}
fn default_ui_scale() -> u16 {
    100
}
fn default_min_contrast() -> f32 {
    1.0
}
fn default_bell_mode() -> String {
    "visual".into()
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    #[serde(default = "default_theme")]
    pub theme: String,
    #[serde(default = "default_font_family")]
    pub font_family: String,
    #[serde(default = "default_font_size")]
    pub font_size: u16,
    #[serde(default = "default_line_height")]
    pub line_height: f32,
    #[serde(default)]
    pub letter_spacing: f32,
    #[serde(default = "default_cursor_style")]
    pub cursor_style: String,
    #[serde(default = "default_true")]
    pub cursor_blink: bool,
    #[serde(default = "default_scrollback")]
    pub scrollback: u32,
    #[serde(default = "default_ui_scale")]
    pub ui_scale: u16,
    #[serde(default)]
    pub high_contrast: bool,
    #[serde(default)]
    pub reduce_motion: bool,
    #[serde(default = "default_min_contrast")]
    pub minimum_contrast: f32,
    #[serde(default)]
    pub screen_reader_mode: bool,
    #[serde(default = "default_bell_mode")]
    pub bell_mode: String,
    #[serde(default)]
    pub copy_on_select: bool,
    /// "paste" (right-click copies a selection or pastes) or "menu".
    #[serde(default = "default_right_click")]
    pub right_click: String,
    #[serde(default = "default_true")]
    pub command_guard: bool,
    #[serde(default)]
    pub idle_timeout_mins: u16,
}

impl Default for Settings {
    fn default() -> Self {
        Settings {
            theme: default_theme(),
            font_family: default_font_family(),
            font_size: default_font_size(),
            line_height: default_line_height(),
            letter_spacing: 0.0,
            cursor_style: default_cursor_style(),
            cursor_blink: true,
            scrollback: default_scrollback(),
            ui_scale: default_ui_scale(),
            high_contrast: false,
            reduce_motion: false,
            minimum_contrast: default_min_contrast(),
            screen_reader_mode: false,
            bell_mode: default_bell_mode(),
            copy_on_select: false,
            right_click: default_right_click(),
            command_guard: true,
            idle_timeout_mins: 0,
        }
    }
}

/// A trusted host entry returned to the Settings / Security inspector.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KnownHostEntry {
    pub host: String,
    pub port: u16,
    pub key_type: String,
    pub fingerprint: String,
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

/// `~/.ssh/id_ed25519` as typed in forms: the shell would expand `~`, a file open does not.
pub fn expand_home(path: &str) -> PathBuf {
    let home = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE"));
    match (path.strip_prefix("~/").or_else(|| path.strip_prefix("~\\")), home) {
        (Some(rest), Some(home)) => PathBuf::from(home).join(rest),
        _ => PathBuf::from(path),
    }
}

fn now_secs() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

fn write_private_file(path: &Path, bytes: &[u8]) -> Result<(), StoreError> {
    let io = |source| StoreError::Io { path: path.display().to_string(), source };
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(io)?;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
        let mut f = fs::OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(true)
            .mode(0o600)
            .open(path)
            .map_err(io)?;
        f.write_all(bytes).map_err(io)?;
        f.sync_all().map_err(io)?;
        let _ = fs::set_permissions(path, fs::Permissions::from_mode(0o600));
    }
    #[cfg(not(unix))]
    {
        let mut f = fs::File::create(path).map_err(io)?;
        f.write_all(bytes).map_err(io)?;
        f.sync_all().map_err(io)?;
    }
    Ok(())
}

/// Inspect a private key PEM (plus an optional companion `.pub` file for legacy encrypted PEMs)
/// to extract its algorithm, SHA-256 fingerprint, OpenSSH public key line, and encryption state.
fn inspect_private_key(
    raw_pem: &str,
    companion_pub: Option<&Path>,
    passphrase: Option<&str>,
) -> Result<(String, String, String, bool), StoreError> {
    let pass = passphrase.filter(|p| !p.is_empty());

    // OpenSSH format carries the public key unencrypted inside the envelope, so even an encrypted
    // OpenSSH key can be added to the keychain without asking for its passphrase up front.
    if let Ok(pk) = PrivateKey::from_openssh(raw_pem) {
        let encrypted = pk.is_encrypted();
        if let Some(p) = pass {
            if encrypted {
                keys::decode_secret_key(raw_pem, Some(p))
                    .map_err(|e| StoreError::Invalid(format!("Could not unlock key with that passphrase ({e}).")))?;
            }
        }
        let pub_key = pk.public_key();
        let pub_line = pub_key.to_openssh().map_err(|e| StoreError::Invalid(e.to_string()))?;
        let fp = pub_key.fingerprint(HashAlg::Sha256).to_string();
        let kt = pub_key.algorithm().to_string();
        return Ok((kt, fp, pub_line, encrypted));
    }

    // Fall back to russh's general PEM/PKCS8/PPK decoder.
    match keys::decode_secret_key(raw_pem, pass) {
        Ok(pk) => {
            let encrypted = pass.is_some() && keys::decode_secret_key(raw_pem, None).is_err();
            let pub_key = pk.public_key();
            let pub_line = pub_key.to_openssh().map_err(|e| StoreError::Invalid(e.to_string()))?;
            let fp = pub_key.fingerprint(HashAlg::Sha256).to_string();
            let kt = pub_key.algorithm().to_string();
            Ok((kt, fp, pub_line, encrypted))
        }
        Err(keys::Error::KeyIsEncrypted) => {
            if let Some(pub_path) = companion_pub {
                if let Ok(pub_raw) = fs::read_to_string(pub_path) {
                    if let Ok(pub_key) = PublicKey::from_openssh(pub_raw.trim()) {
                        let pub_line = pub_key.to_openssh().map_err(|e| StoreError::Invalid(e.to_string()))?;
                        let fp = pub_key.fingerprint(HashAlg::Sha256).to_string();
                        let kt = pub_key.algorithm().to_string();
                        return Ok((kt, fp, pub_line, true));
                    }
                }
            }
            Err(StoreError::Invalid(
                "This key is encrypted in legacy PEM format. Enter its passphrase to import it, or keep its .pub file alongside it.".into(),
            ))
        }
        Err(e) => Err(StoreError::Invalid(format!("That does not look like a valid SSH private key ({e})."))),
    }
}

/// Tidy and check the advanced options. Errors are sentences for the host form.
fn validate_options(host: &mut Host) -> Result<(), StoreError> {
    let bad = |m: &str| Err(StoreError::Invalid(m.into()));
    host.cert_path = host.cert_path.take().map(|p| p.trim().to_string()).filter(|p| !p.is_empty());
    if host.cert_path.is_some() && host.auth != AuthKind::Key {
        return bad("A certificate goes with a private key: choose Private key to sign in.");
    }
    host.startup_snippet_id = host.startup_snippet_id.take().filter(|s| !s.is_empty());
    host.jump_host_id = host.jump_host_id.take().filter(|s| !s.is_empty());
    if let Some(p) = &mut host.proxy {
        p.host = p.host.trim().to_string();
        if p.host.is_empty() || p.host.contains(char::is_whitespace) || p.host.chars().any(char::is_control) {
            return bad("Enter the proxy's address.");
        }
        if p.port == 0 {
            return bad("The proxy port must be 1-65535.");
        }
    }
    if host.env.len() > 32 {
        return bad("At most 32 environment variables.");
    }
    for v in &mut host.env {
        v.name = v.name.trim().to_string();
        let mut chars = v.name.chars();
        let ok_first = chars.next().is_some_and(|c| c.is_ascii_alphabetic() || c == '_');
        if !ok_first || !chars.all(|c| c.is_ascii_alphanumeric() || c == '_') || v.name.len() > 64 {
            return Err(StoreError::Invalid(format!("{:?} is not a valid variable name: letters, digits and _ only, not starting with a digit.", v.name)));
        }
        if v.value.chars().any(char::is_control) || v.value.len() > 1024 {
            return Err(StoreError::Invalid(format!("The value of {} has a line break or is too long.", v.name)));
        }
    }
    Ok(())
}

/// A jump chain must end, must not come back to this host, and must stay short.
fn check_chain(host: &Host, first: &str, hosts: &[Host]) -> Result<(), StoreError> {
    let mut next = Some(first.to_string());
    let mut hops = 0;
    while let Some(id) = next {
        if !host.id.is_empty() && id == host.id {
            return Err(StoreError::Invalid("A host cannot reach itself through a jump: that makes a loop.".into()));
        }
        hops += 1;
        if hops > MAX_JUMPS {
            return Err(StoreError::Invalid(format!("At most {MAX_JUMPS} jump hosts in a chain.")));
        }
        let jump = hosts.iter().find(|h| h.id == id).ok_or_else(|| StoreError::Invalid("That jump host no longer exists.".into()))?;
        next = jump.jump_host_id.clone();
    }
    Ok(())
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

    fn keys_dir(&self) -> PathBuf {
        self.dir.join("keys")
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
        if host.host.is_empty()
            || host.host.contains(char::is_whitespace)
            || host.host.chars().any(char::is_control)
            || host.host.starts_with('-')
        {
            return Err(StoreError::Invalid("Enter a valid server hostname or IP address.".into()));
        }
        if host.username.is_empty()
            || host.username.chars().any(char::is_control)
            || host.username.starts_with('-')
        {
            return Err(StoreError::Invalid("Enter a valid user name to sign in as.".into()));
        }
        if host.port == 0 {
            return Err(StoreError::Invalid("Port must be 1-65535.".into()));
        }
        if host.auth == AuthKind::Key {
            if let Some(ref kp) = host.key_path {
                let trimmed = kp.trim();
                if trimmed.is_empty() {
                    host.key_path = None;
                } else {
                    crate::picker::validate_supported_key_path(&expand_home(trimmed), false)
                        .map_err(StoreError::Invalid)?;
                    host.key_path = Some(trimmed.to_string());
                }
            }
        } else {
            host.key_path = None;
        }
        if host.name.is_empty() {
            host.name = host.host.clone();
        }
        validate_options(&mut host)?;
        let _guard = self.lock.lock().unwrap();
        let mut hosts: Vec<Host> = self.read("hosts");
        if let Some(jump) = host.jump_host_id.clone() {
            check_chain(&host, &jump, &hosts)?;
        }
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
        if let Some(user) = hosts.iter().find(|h| h.jump_host_id.as_deref() == Some(id)) {
            return Err(StoreError::Invalid(format!("{} reaches its server through this host. Change that first.", user.name)));
        }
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

    // ---- keychain (SSH keys) -----------------------------------------------------------------

    pub fn keys(&self) -> Vec<KeyEntry> {
        self.read("keys")
    }

    /// Reference an existing private key file on disk without copying it.
    pub fn add_key_from_path(
        &self,
        name: &str,
        raw_path: &str,
        passphrase: Option<&str>,
    ) -> Result<KeyEntry, StoreError> {
        let trimmed_path = raw_path.trim();
        if trimmed_path.is_empty() {
            return Err(StoreError::Invalid("Enter the path to the private key file.".into()));
        }
        let expanded = expand_home(trimmed_path);
        crate::picker::validate_supported_key_path(&expanded, false)
            .map_err(StoreError::Invalid)?;
        let raw_pem = fs::read_to_string(&expanded).map_err(|e| {
            StoreError::Invalid(format!("Could not read {}: {e}", expanded.display()))
        })?;
        let pub_candidate = PathBuf::from(format!("{}.pub", expanded.display()));
        let (key_type, fingerprint, public_key, encrypted) =
            inspect_private_key(&raw_pem, Some(&pub_candidate), passphrase)?;

        let display_name = if name.trim().is_empty() {
            expanded
                .file_name()
                .and_then(|s| s.to_str())
                .unwrap_or("SSH Key")
                .to_string()
        } else {
            name.trim().to_string()
        };

        let entry = KeyEntry {
            id: uuid::Uuid::new_v4().to_string(),
            name: display_name,
            key_type,
            fingerprint,
            public_key,
            path: trimmed_path.to_string(),
            encrypted,
            managed: false,
            created_at: now_secs(),
        };

        let _guard = self.lock.lock().unwrap();
        let mut all: Vec<KeyEntry> = self.read("keys");
        all.insert(0, entry.clone());
        self.write("keys", &all)?;
        Ok(entry)
    }

    /// Import a pasted private key PEM into `<app_data>/keys/<id>` (mode 0600 on Unix)
    /// and store only its metadata in `keys.json`.
    pub fn import_key_pem(
        &self,
        name: &str,
        pem: &str,
        passphrase: Option<&str>,
    ) -> Result<KeyEntry, StoreError> {
        let trimmed_pem = pem.trim();
        if trimmed_pem.is_empty() {
            return Err(StoreError::Invalid("Paste the private key first.".into()));
        }
        let (key_type, fingerprint, public_key, encrypted) =
            inspect_private_key(trimmed_pem, None, passphrase)?;

        let id = uuid::Uuid::new_v4().to_string();
        let display_name = if name.trim().is_empty() {
            format!("Imported {key_type}")
        } else {
            name.trim().to_string()
        };

        let key_file = self.keys_dir().join(&id);
        let pub_file = self.keys_dir().join(format!("{id}.pub"));
        let mut normalized = trimmed_pem.replace("\r\n", "\n");
        if !normalized.ends_with('\n') {
            normalized.push('\n');
        }
        write_private_file(&key_file, normalized.as_bytes())?;
        let _ = fs::write(&pub_file, format!("{public_key}\n"));

        let entry = KeyEntry {
            id,
            name: display_name,
            key_type,
            fingerprint,
            public_key,
            path: key_file.display().to_string(),
            encrypted,
            managed: true,
            created_at: now_secs(),
        };

        let _guard = self.lock.lock().unwrap();
        let mut all: Vec<KeyEntry> = self.read("keys");
        all.insert(0, entry.clone());
        self.write("keys", &all)?;
        Ok(entry)
    }

    /// Generate a brand-new SSH keypair (`ed25519`, `ecdsa-p256`, `ecdsa-p384`, or `rsa`),
    /// write the private key with 0600 permissions under `<app_data>/keys/`, and save its metadata.
    pub fn generate_key(
        &self,
        name: &str,
        algorithm: &str,
        comment: &str,
        passphrase: Option<&str>,
    ) -> Result<KeyEntry, StoreError> {
        let display_name = name.trim();
        if display_name.is_empty() {
            return Err(StoreError::Invalid("Give the new key a name.".into()));
        }

        let alg = match algorithm.trim().to_lowercase().as_str() {
            "" | "ed25519" => Algorithm::Ed25519,
            "ecdsa-p256" | "ecdsa" => Algorithm::Ecdsa { curve: EcdsaCurve::NistP256 },
            "ecdsa-p384" => Algorithm::Ecdsa { curve: EcdsaCurve::NistP384 },
            "rsa" => Algorithm::Rsa { hash: None },
            other => {
                return Err(StoreError::Invalid(format!(
                    "Unsupported key algorithm '{other}'. Choose ed25519, ecdsa-p256, ecdsa-p384, or rsa."
                )))
            }
        };

        let mut key = PrivateKey::random(&mut OsRng, alg)
            .map_err(|e| StoreError::Invalid(format!("Key generation failed: {e}")))?;

        let comment_trimmed = comment.trim();
        if !comment_trimmed.is_empty() {
            key.set_comment(comment_trimmed);
        } else {
            key.set_comment(display_name);
        }

        let pub_key = key.public_key();
        let public_key = pub_key.to_openssh().map_err(|e| StoreError::Invalid(e.to_string()))?;
        let fingerprint = pub_key.fingerprint(HashAlg::Sha256).to_string();
        let key_type = pub_key.algorithm().to_string();

        let pass = passphrase.filter(|p| !p.is_empty());
        let (pem, encrypted) = match pass {
            Some(p) => {
                let enc = key
                    .encrypt(&mut OsRng, p)
                    .map_err(|e| StoreError::Invalid(format!("Could not encrypt key: {e}")))?;
                let pem = enc
                    .to_openssh(LineEnding::LF)
                    .map_err(|e| StoreError::Invalid(e.to_string()))?;
                (pem, true)
            }
            None => {
                let pem = key
                    .to_openssh(LineEnding::LF)
                    .map_err(|e| StoreError::Invalid(e.to_string()))?;
                (pem, false)
            }
        };

        let id = uuid::Uuid::new_v4().to_string();
        let key_file = self.keys_dir().join(&id);
        let pub_file = self.keys_dir().join(format!("{id}.pub"));
        write_private_file(&key_file, pem.as_bytes())?;
        let _ = fs::write(&pub_file, format!("{public_key}\n"));

        let entry = KeyEntry {
            id,
            name: display_name.to_string(),
            key_type,
            fingerprint,
            public_key,
            path: key_file.display().to_string(),
            encrypted,
            managed: true,
            created_at: now_secs(),
        };

        let _guard = self.lock.lock().unwrap();
        let mut all: Vec<KeyEntry> = self.read("keys");
        all.insert(0, entry.clone());
        self.write("keys", &all)?;
        Ok(entry)
    }

    pub fn delete_key(&self, id: &str) -> Result<(), StoreError> {
        let _guard = self.lock.lock().unwrap();
        let mut all: Vec<KeyEntry> = self.read("keys");
        if let Some(removed) = all.iter().find(|k| k.id == id).cloned() {
            if removed.managed {
                let p = PathBuf::from(&removed.path);
                let _ = fs::remove_file(&p);
                let _ = fs::remove_file(PathBuf::from(format!("{}.pub", removed.path)));
            }
        }
        all.retain(|k| k.id != id);
        self.write("keys", &all)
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

    pub fn save_settings(&self, mut s: Settings) -> Result<Settings, StoreError> {
        let _guard = self.lock.lock().unwrap();
        if s.theme.trim().is_empty() {
            s.theme = default_theme();
        }
        if s.font_family.trim().is_empty() {
            s.font_family = default_font_family();
        }
        s.font_size = s.font_size.clamp(11, 26);
        s.line_height = s.line_height.clamp(1.0, 1.8);
        s.letter_spacing = s.letter_spacing.clamp(0.0, 3.0);
        if !matches!(s.cursor_style.as_str(), "block" | "underline" | "bar") {
            s.cursor_style = default_cursor_style();
        }
        s.scrollback = s.scrollback.clamp(500, 50_000);
        s.ui_scale = s.ui_scale.clamp(85, 135);
        s.minimum_contrast = s.minimum_contrast.clamp(1.0, 21.0);
        if !matches!(s.bell_mode.as_str(), "visual" | "none") {
            s.bell_mode = default_bell_mode();
        }
        s.idle_timeout_mins = s.idle_timeout_mins.min(480);
        self.write("settings", &s)?;
        Ok(s)
    }

    pub fn set_theme(&self, theme: &str) -> Result<Settings, StoreError> {
        let mut current = self.settings();
        current.theme = theme.to_string();
        self.save_settings(current)
    }

    // ---- trusted host keys -------------------------------------------------------------------

    pub fn known_hosts(&self) -> Vec<KnownHostEntry> {
        let known: BTreeMap<String, KnownHost> = self.read("known_hosts");
        known
            .into_iter()
            .filter_map(|(id, kh)| {
                let (h, p_str) = id.rsplit_once(':')?;
                let port = p_str.parse::<u16>().ok()?;
                Some(KnownHostEntry {
                    host: h.to_string(),
                    port,
                    key_type: kh.key_type,
                    fingerprint: kh.fingerprint,
                })
            })
            .collect()
    }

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

    pub fn known_host(&self, host: &str, port: u16) -> Option<KnownHost> {
        let known: BTreeMap<String, KnownHost> = self.read("known_hosts");
        known.get(&Self::host_key_id(host, port)).cloned()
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
            ..Default::default()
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

    #[test]
    fn keychain_generates_adds_imports_and_deletes_safely() {
        let (store, dir) = temp_store();

        // 1. Generate an encrypted Ed25519 key and verify it unlocks with its passphrase.
        let gen = store.generate_key("prod-ed25519", "ed25519", "ops@prod", Some("s3cret!")).unwrap();
        assert_eq!(gen.key_type, "ssh-ed25519");
        assert!(gen.fingerprint.starts_with("SHA256:"));
        assert!(gen.public_key.starts_with("ssh-ed25519 ") && gen.public_key.ends_with("ops@prod"));
        assert!(gen.encrypted);
        assert!(gen.managed);
        assert!(Path::new(&gen.path).exists());
        assert!(Path::new(&format!("{}.pub", gen.path)).exists());
        // Cannot unlock without passphrase, succeeds with the right one.
        assert!(keys::load_secret_key(&gen.path, None).is_err());
        assert!(keys::load_secret_key(&gen.path, Some("s3cret!")).is_ok());

        // 2. keys.json never contains raw private key material.
        let json = fs::read_to_string(dir.join("keys.json")).unwrap();
        assert!(!json.contains("PRIVATE KEY"));

        // 3. Add an external key file (unmanaged): deleting removes metadata ONLY, not the file.
        let ext_path = dir.join("external_ecdsa");
        let ext_key = PrivateKey::random(&mut OsRng, Algorithm::Ecdsa { curve: EcdsaCurve::NistP256 }).unwrap();
        fs::write(&ext_path, ext_key.to_openssh(LineEnding::LF).unwrap().as_bytes()).unwrap();
        let added = store.add_key_from_path("ext-key", &ext_path.display().to_string(), None).unwrap();
        assert!(!added.managed);
        assert!(!added.encrypted);
        assert_eq!(added.key_type, "ecdsa-sha2-nistp256");

        // 4. Import a pasted PEM (managed).
        let raw_pem = ext_key.to_openssh(LineEnding::LF).unwrap().to_string();
        let imported = store.import_key_pem("pasted", &raw_pem, None).unwrap();
        assert!(imported.managed);
        assert!(Path::new(&imported.path).exists());

        assert_eq!(store.keys().len(), 3);

        // Deleting external key leaves the file on disk intact.
        store.delete_key(&added.id).unwrap();
        assert!(ext_path.exists());

        // Deleting managed keys removes their files from `<data>/keys/`.
        store.delete_key(&gen.id).unwrap();
        assert!(!Path::new(&gen.path).exists());
        store.delete_key(&imported.id).unwrap();
        assert!(!Path::new(&imported.path).exists());
        assert!(store.keys().is_empty());

        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn settings_upgrade_clamp_and_preserve_across_theme_changes() {
        let (store, dir) = temp_store();
        // Legacy settings.json from <= 0.2.0 only had `theme`.
        fs::write(dir.join("settings.json"), r#"{"theme":"dracula"}"#).unwrap();
        let loaded = store.settings();
        assert_eq!(loaded.theme, "dracula");
        assert_eq!(loaded.font_family, "jetbrains");
        assert_eq!(loaded.font_size, 14);
        assert!(loaded.command_guard);

        let mut edited = loaded;
        edited.font_size = 99; // clamped to 26
        edited.ui_scale = 50; // clamped to 85
        edited.high_contrast = true;
        let saved = store.save_settings(edited).unwrap();
        assert_eq!(saved.font_size, 26);
        assert_eq!(saved.ui_scale, 85);
        assert!(saved.high_contrast);

        // Changing theme keeps accessibility & font settings intact.
        let rethemed = store.set_theme("nord").unwrap();
        assert_eq!(rethemed.theme, "nord");
        assert_eq!(rethemed.font_size, 26);
        assert!(rethemed.high_contrast);

        // Unsupported key extension (.pub / .txt) is rejected on add_key_from_path.
        let bad_pub = dir.join("id_ed25519.pub");
        fs::write(&bad_pub, "ssh-ed25519 AAAAC3...").unwrap();
        assert!(store.add_key_from_path("pub", &bad_pub.display().to_string(), None).is_err());

        // Option-injection hostnames/usernames starting with '-' are rejected.
        let mut bad_host = host("inj");
        bad_host.host = "-oProxyCommand=evil".into();
        assert!(store.save_host(bad_host).is_err());

        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn advanced_options_are_checked_and_tidied() {
        let (store, dir) = temp_store();
        let mut h = host("web");
        h.env = vec![EnvVar { name: " TZ ".into(), value: "UTC".into() }];
        h.proxy = Some(Proxy { kind: ProxyKind::Socks5, host: " 127.0.0.1 ".into(), port: 1080 });
        h.cert_path = Some("   ".into());
        let saved = store.save_host(h.clone()).unwrap();
        assert_eq!(saved.env[0].name, "TZ");
        assert_eq!(saved.proxy.as_ref().unwrap().host, "127.0.0.1");
        assert_eq!(saved.cert_path, None);

        for (bad, why) in [
            (EnvVar { name: "1X".into(), value: "".into() }, "valid variable name"),
            (EnvVar { name: "A-B".into(), value: "".into() }, "valid variable name"),
            (EnvVar { name: "A".into(), value: "x\ny".into() }, "line break"),
        ] {
            let mut h2 = host("x");
            h2.env = vec![bad];
            let e = store.save_host(h2).unwrap_err().to_string();
            assert!(e.contains(why), "{e}");
        }
        let mut h3 = host("x");
        h3.cert_path = Some("~/.ssh/id-cert.pub".into());
        assert!(store.save_host(h3).unwrap_err().to_string().contains("certificate"));
        let mut h4 = host("x");
        h4.proxy = Some(Proxy { kind: ProxyKind::Http, host: "".into(), port: 8080 });
        assert!(store.save_host(h4).unwrap_err().to_string().contains("proxy"));
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn jump_chains_must_end_and_cannot_loop() {
        let (store, dir) = temp_store();
        let a = store.save_host(host("a")).unwrap();
        let mut b = host("b");
        b.jump_host_id = Some(a.id.clone());
        let b = store.save_host(b).unwrap();

        // a through b would be a -> b -> a.
        let mut a2 = a.clone();
        a2.jump_host_id = Some(b.id.clone());
        assert!(store.save_host(a2).unwrap_err().to_string().contains("loop"));

        // A host that others jump through cannot be deleted from under them.
        assert!(store.delete_host(&a.id).unwrap_err().to_string().contains("reaches its server through"));

        // A missing jump host is refused.
        let mut c = host("c");
        c.jump_host_id = Some("gone".into());
        assert!(store.save_host(c).unwrap_err().to_string().contains("no longer exists"));

        // Chains longer than MAX_JUMPS are refused.
        let mut prev = b.id.clone();
        for n in 0..MAX_JUMPS {
            let mut h = host(&format!("h{n}"));
            h.jump_host_id = Some(prev.clone());
            match store.save_host(h) {
                Ok(saved) => prev = saved.id,
                Err(e) => {
                    assert!(e.to_string().contains("At most"), "{e}");
                    fs::remove_dir_all(dir).ok();
                    return;
                }
            }
        }
        panic!("a chain longer than {MAX_JUMPS} was accepted");
    }
}
