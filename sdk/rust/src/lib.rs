//! Rust client for the VPSGUI agent API.
//!
//! Every endpoint except [`Client::health`] needs the agent token, which is root-equivalent on the
//! host: treat it like a root password and never commit it.
//!
//! ```no_run
//! let c = vpsgui::Client::new("https://vps.example.com/api/v1", std::env::var("VPSGUI_AGENT_TOKEN").ok())?;
//! let t = c.telemetry()?;
//! println!("CPU {:.0}%  RAM {:.0}%", t.cpu_percent, t.ram_percent);
//! # Ok::<(), vpsgui::Error>(())
//! ```
//!
//! The client is blocking. From async code, call it in `spawn_blocking`.

use std::time::Duration;

use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

/// A failed call: the agent's message, the HTTP status (0 for a network failure or timeout), and
/// the endpoint that was called.
#[derive(Debug, Clone, PartialEq)]
pub struct Error {
    pub message: String,
    pub status: u16,
    pub endpoint: String,
}

impl Error {
    /// The token is missing, wrong, lacks permission, or is locked out after repeated failures.
    pub fn is_auth(&self) -> bool {
        matches!(self.status, 401 | 403 | 429)
    }
}

impl std::fmt::Display for Error {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        if self.status == 0 {
            write!(f, "vpsgui {}: {}", self.endpoint, self.message)
        } else {
            write!(
                f,
                "vpsgui {}: {} (HTTP {})",
                self.endpoint, self.message, self.status
            )
        }
    }
}

impl std::error::Error for Error {}

pub type Result<T> = std::result::Result<T, Error>;

/// Talks to one agent. Cheap to clone; clones share the connection pool.
#[derive(Clone)]
pub struct Client {
    base: String,
    token: Option<String>,
    agent: ureq::Agent,
    timeout: Duration,
}

impl Client {
    /// A client for `base_url` (for example `https://vps.example.com/api/v1`).
    pub fn new(base_url: &str, token: Option<String>) -> Result<Self> {
        let base = base_url.trim_end_matches('/').to_string();
        let ok = (base.starts_with("http://") || base.starts_with("https://"))
            && base.split("://").nth(1).is_some_and(|h| !h.is_empty());
        if !ok {
            return Err(Error {
                message: format!("{base_url:?} is not an http(s) URL"),
                status: 0,
                endpoint: String::new(),
            });
        }
        Ok(Client {
            base,
            token: token.filter(|t| !t.is_empty()),
            agent: ureq::AgentBuilder::new()
                .timeout_connect(Duration::from_secs(10))
                .build(),
            timeout: Duration::from_secs(15),
        })
    }

    /// From `VPSGUI_API_URL` and `VPSGUI_AGENT_TOKEN`, the variables the vpsgui CLI reads in CI.
    ///
    /// The URL is normalised the way `vpsgui login` normalises one: a missing scheme is added (http
    /// for localhost and bare IPs, https otherwise), trailing slashes are dropped and `/api/v1` is
    /// appended, so `VPSGUI_API_URL=http://127.0.0.1:46509` works rather than 404ing.
    pub fn from_env() -> Result<Self> {
        let base = normalise_url(&std::env::var("VPSGUI_API_URL").unwrap_or_default());
        if base.is_empty() {
            return Err(Error {
                message: "VPSGUI_API_URL is not set".into(),
                status: 0,
                endpoint: String::new(),
            });
        }
        Client::new(&base, std::env::var("VPSGUI_AGENT_TOKEN").ok())
    }

    /// The default per-request timeout (15 s). Slow calls use longer ones of their own.
    pub fn with_timeout(mut self, timeout: Duration) -> Self {
        self.timeout = timeout;
        self
    }

    /// Call any endpoint and decode the answer. For endpoints with no typed method yet, decode into
    /// `serde_json::Value`.
    pub fn call<T: DeserializeOwned>(
        &self,
        method: &str,
        endpoint: &str,
        body: Option<&Value>,
        timeout: Option<Duration>,
    ) -> Result<T> {
        let fail = |message: String, status: u16| Error {
            message,
            status,
            endpoint: endpoint.to_string(),
        };
        let mut req = self
            .agent
            .request(method, &format!("{}{}", self.base, endpoint))
            .timeout(timeout.unwrap_or(self.timeout))
            .set("Accept", "application/json");
        if let Some(t) = &self.token {
            req = req.set("Authorization", &format!("Bearer {t}"));
        }
        let res = match body {
            Some(b) => req
                .set("Content-Type", "application/json")
                .send_string(&b.to_string()),
            None => req.call(),
        };
        let (status, text) = match res {
            Ok(r) => {
                let status = r.status();
                (
                    status,
                    r.into_string().map_err(|e| fail(e.to_string(), status))?,
                )
            }
            Err(ureq::Error::Status(status, r)) => {
                let text = r.into_string().unwrap_or_default();
                let message = serde_json::from_str::<Value>(&text)
                    .ok()
                    .and_then(|v| v.get("error").and_then(Value::as_str).map(String::from))
                    .unwrap_or_else(|| format!("HTTP {status}"));
                return Err(fail(message, status));
            }
            Err(ureq::Error::Transport(t)) => {
                let message = if is_timeout(&t) {
                    "request timed out".to_string()
                } else {
                    t.to_string()
                };
                return Err(fail(message, 0));
            }
        };
        let text = if text.trim().is_empty() {
            "null"
        } else {
            text.as_str()
        };
        serde_json::from_str(text).map_err(|e| {
            fail(
                format!("the agent sent something that is not the expected JSON: {e}"),
                status,
            )
        })
    }

    fn get<T: DeserializeOwned>(&self, endpoint: &str) -> Result<T> {
        self.call("GET", endpoint, None, None)
    }

    fn post<T: DeserializeOwned>(
        &self,
        endpoint: &str,
        body: Value,
        timeout: Option<Duration>,
    ) -> Result<T> {
        self.call("POST", endpoint, Some(&body), timeout)
    }

    // ---- agent ---------------------------------------------------------------------------------

    /// The liveness probe, and the one endpoint that needs no token.
    pub fn health(&self) -> Result<String> {
        let v: Value = self.get("/health")?;
        Ok(v.get("status")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string())
    }

    pub fn info(&self) -> Result<AgentInfo> {
        self.get("/agent/info")
    }

    // ---- system --------------------------------------------------------------------------------

    pub fn telemetry(&self) -> Result<Telemetry> {
        self.get("/system/telemetry")
    }

    pub fn processes(&self) -> Result<Vec<Process>> {
        self.get("/system/processes")
    }

    pub fn services(&self) -> Result<Value> {
        self.get("/system/services")
    }

    pub fn packages(&self) -> Result<Value> {
        self.get("/system/packages")
    }

    // ---- docker --------------------------------------------------------------------------------

    pub fn containers(&self) -> Result<Vec<Container>> {
        self.get("/docker/containers")
    }

    pub fn images(&self) -> Result<Vec<Image>> {
        self.get("/docker/images")
    }

    /// `action` is start, stop, restart or remove.
    pub fn container_action(&self, id: &str, action: &str) -> Result<CommandResult> {
        self.post(
            "/docker/containers/action",
            json!({ "id": id, "action": action }),
            Some(Duration::from_secs(60)),
        )
    }

    // ---- files ---------------------------------------------------------------------------------

    pub fn list_files(&self, path: &str) -> Result<Vec<FileItem>> {
        self.get(&format!("/files?path={}", encode(path)))
    }

    pub fn read_file(&self, path: &str) -> Result<FileContent> {
        self.get(&format!("/files/read?path={}", encode(path)))
    }

    pub fn write_file(&self, path: &str, content: &str) -> Result<MutationResult> {
        self.post(
            "/files/write",
            json!({ "path": path, "content": content }),
            None,
        )
    }

    /// Refuses a non-empty directory unless `recursive`.
    pub fn delete_file(&self, path: &str, recursive: bool) -> Result<MutationResult> {
        self.post(
            "/files/delete",
            json!({ "path": path, "recursive": recursive }),
            None,
        )
    }

    // ---- terminal, accounts --------------------------------------------------------------------

    /// Run a shell command as the agent's user: remote code execution by design, gated by the token.
    /// An agent started with `AGENT_ENABLE_SHELL=0` answers 403.
    pub fn exec(&self, command: &str) -> Result<CommandResult> {
        self.post(
            "/terminal/exec",
            json!({ "command": command }),
            Some(Duration::from_secs(20)),
        )
    }

    /// Create a dashboard account. Needs the agent token itself. `role` None picks the default
    /// (owner for the first account, admin after).
    pub fn create_account(
        &self,
        username: &str,
        password: &str,
        role: Option<&str>,
    ) -> Result<Account> {
        let mut body = json!({ "username": username, "password": password });
        if let Some(r) = role {
            body["role"] = json!(r);
        }
        let v: Value = self.post("/auth/accounts", body, None)?;
        serde_json::from_value(v.get("user").cloned().unwrap_or(Value::Null)).map_err(|e| Error {
            message: e.to_string(),
            status: 200,
            endpoint: "/auth/accounts".into(),
        })
    }
}

/// True when a transport error is a timeout. The wording differs by OS (Windows says "did not
/// properly respond"), so look for the I/O error kind instead of the text.
fn is_timeout(t: &ureq::Transport) -> bool {
    let mut cur: Option<&(dyn std::error::Error + 'static)> = std::error::Error::source(t);
    while let Some(e) = cur {
        if let Some(io) = e.downcast_ref::<std::io::Error>() {
            if matches!(
                io.kind(),
                std::io::ErrorKind::TimedOut | std::io::ErrorKind::WouldBlock
            ) {
                return true;
            }
        }
        cur = e.source();
    }
    false
}

/// Percent-encode a query value.
fn encode(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' | b'/' => {
                out.push(b as char)
            }
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

// ---- response types ----------------------------------------------------------------------------

#[derive(Debug, Clone, Deserialize, Serialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct AgentInfo {
    pub version: String,
    pub shell_enabled: bool,
    pub file_roots: Vec<String>,
    pub platform: String,
    pub unimplemented_features: Vec<String>,
}

/// One reading of the host, from /proc. `temp_c` and `power_watts` are None where the host has no sensor.
#[derive(Debug, Clone, Deserialize, Serialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Telemetry {
    pub timestamp: String,
    pub cpu_percent: f64,
    pub ram_percent: f64,
    pub swap_percent: f64,
    pub disk_percent: f64,
    pub net_rx_kbps: f64,
    pub net_tx_kbps: f64,
    pub iowait_percent: f64,
    pub temp_c: Option<f64>,
    pub power_watts: Option<f64>,
    pub cpu_cores: u32,
    pub cpu_model: String,
    pub memory_total_bytes: u64,
    pub memory_used_bytes: u64,
    pub memory_free_bytes: u64,
    pub disk_total_bytes: u64,
    pub disk_used_bytes: u64,
    pub load_average: Vec<f64>,
    pub uptime_seconds: f64,
    pub os_name: String,
}

#[derive(Debug, Clone, Deserialize, Serialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Process {
    pub pid: i64,
    pub user: String,
    pub cpu_percent: Option<f64>,
    pub memory_percent: f64,
    pub memory_mb: f64,
    pub command: String,
    pub threads: Option<i64>,
    pub state: String,
}

#[derive(Debug, Clone, Deserialize, Serialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Container {
    pub id: String,
    pub name: String,
    pub image: String,
    pub state: String,
    pub status: String,
    pub cpu_percent: f64,
    pub memory_usage_mb: f64,
    pub created: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Image {
    pub id: String,
    pub repository: String,
    pub tag: String,
    pub size: String,
    pub size_mb: f64,
    pub digest: Option<String>,
    pub created: Option<String>,
}

/// One directory entry. `readable` is false when the agent's credential deny list blocks it.
#[derive(Debug, Clone, Deserialize, Serialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct FileItem {
    pub name: String,
    pub path: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub is_directory: bool,
    pub size_bytes: u64,
    pub permissions: String,
    pub owner: String,
    pub group: String,
    pub modified_at: Option<String>,
    pub readable: bool,
}

/// A file's contents. `truncated` means it exceeded the read cap: writing it back would cut it short.
#[derive(Debug, Clone, Deserialize, Serialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct FileContent {
    pub path: String,
    pub content: String,
    pub truncated: bool,
    pub size_bytes: u64,
    pub editable: bool,
}

#[derive(Debug, Clone, Deserialize, Serialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct CommandResult {
    pub success: bool,
    pub output: String,
    pub command: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct MutationResult {
    pub success: bool,
    pub path: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Account {
    pub id: String,
    pub username: String,
    pub role: String,
}

/// Turn what an operator pastes from the address bar into an API root; empty in, empty out. Must
/// match `normaliseUrl` in sdk/node/src/config.ts and `normalise_url` in sdk/python/vpsgui/config.py.
fn normalise_url(raw: &str) -> String {
    let mut url = raw.trim().to_string();
    if url.is_empty() {
        return url;
    }
    let lower = url.to_ascii_lowercase();
    if !lower.starts_with("http://") && !lower.starts_with("https://") {
        let host = url
            .split('/')
            .next()
            .unwrap_or("")
            .split(':')
            .next()
            .unwrap_or("");
        let ipv4 = {
            let parts: Vec<&str> = host.split('.').collect();
            parts.len() == 4
                && parts
                    .iter()
                    .all(|p| !p.is_empty() && p.bytes().all(|b| b.is_ascii_digit()))
        };
        let local = host == "localhost" || host == "127.0.0.1" || ipv4;
        url = format!("{}{}", if local { "http://" } else { "https://" }, url);
    }
    let mut url = url.trim_end_matches('/').to_string();
    if !url.ends_with("/api/v1") {
        url.push_str("/api/v1");
    }
    url
}

#[cfg(test)]
mod tests {
    #[test]
    fn encodes_query_values() {
        assert_eq!(super::encode("/etc/a b&c"), "/etc/a%20b%26c");
        assert_eq!(super::encode("ü"), "%C3%BC");
    }

    // VPSGUI_API_URL is normalised the way `vpsgui login` normalises a URL. Used raw,
    // http://127.0.0.1:46509 sent every request to /node and got a 404.
    #[test]
    fn normalises_env_urls_like_login() {
        for (raw, want) in [
            ("http://127.0.0.1:46509", "http://127.0.0.1:46509/api/v1"),
            ("https://vps.example.com/", "https://vps.example.com/api/v1"),
            (
                "https://vps.example.com/api/v1/",
                "https://vps.example.com/api/v1",
            ),
            ("127.0.0.1:46509", "http://127.0.0.1:46509/api/v1"),
            ("localhost:46509", "http://localhost:46509/api/v1"),
            ("194.62.248.20:46509", "http://194.62.248.20:46509/api/v1"),
            ("vps.example.com", "https://vps.example.com/api/v1"),
            (
                "  https://vps.example.com  ",
                "https://vps.example.com/api/v1",
            ),
        ] {
            assert_eq!(super::normalise_url(raw), want, "{raw}");
        }
        assert_eq!(super::normalise_url("   "), "");
    }
}
