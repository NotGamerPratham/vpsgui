//! SSH sessions and shared authenticated connection handling (used by both terminal & SFTP).
//!
//! One task per session owns the shell channel: it forwards the server's output to the UI as raw bytes
//! (no JSON, no base64: a `Channel` carries an ArrayBuffer straight to the terminal) and applies the
//! UI's keystrokes and resizes in order. Everything here is async on Tauri's runtime, so a busy
//! session never blocks the window or another session.
//!
//! Host keys are verified by the person, not assumed: a server never seen before is shown with its
//! fingerprint and waits for a yes; a server whose key has CHANGED is refused outright.

use std::collections::HashMap;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use russh::client::{self, Handle};
use russh::keys::{self, HashAlg, PrivateKeyWithHashAlg};
use russh::{ChannelMsg, Disconnect};
use serde::{Deserialize, Serialize};
use tokio::net::TcpStream;
use tokio::sync::{mpsc, oneshot, Notify};

use crate::store::{expand_home, AuthKind, Host, HostKeyCheck, Store};

const TCP_TIMEOUT: Duration = Duration::from_secs(15);
/// Output the window has been sent but has not yet drawn. Past this the core stops reading from the
/// server until the window catches up, so `cat` on a huge file cannot fill a small device's memory.
const MAX_UNDRAWN: usize = 256 * 1024;
/// How long a new-host question may sit unanswered before the connection is dropped.
const HOST_KEY_PROMPT_TIMEOUT: Duration = Duration::from_secs(120);

// ---- what the UI sees ------------------------------------------------------------------------

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectArgs {
    pub host_id: String,
    /// Only for `auth: password`. Held in memory for the sign-in, never stored.
    pub password: Option<String>,
    /// A pasted private key (phones have no file to point at). Never stored either.
    pub key_pem: Option<String>,
    pub passphrase: Option<String>,
    pub cols: u16,
    pub rows: u16,
    /// Set by the window so it can show this attempt's connection log as it happens.
    #[serde(default)]
    pub trace_id: Option<String>,
}

/// Credentials passed to either SSH or standalone SFTP authentication.
pub struct AuthCreds<'a> {
    pub password: Option<&'a str>,
    pub key_pem: Option<&'a str>,
    pub passphrase: Option<&'a str>,
    /// Where to report connection steps; `None` keeps the attempt quiet.
    pub trace: Option<&'a str>,
}

/// Why a connection failed, with a code the UI can act on (ask for the passphrase again, offer to
/// forget a changed host key) next to a message a person can read.
#[derive(Debug, Serialize)]
pub struct ConnectError {
    pub code: &'static str,
    pub message: String,
}

impl ConnectError {
    pub(crate) fn new(code: &'static str, message: impl Into<String>) -> Self {
        ConnectError { code, message: message.into() }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HostKeyPrompt {
    pub request_id: String,
    pub host: String,
    pub port: u16,
    pub key_type: String,
    pub fingerprint: String,
}

/// Verified cryptographic & transport metadata for an active SSH session.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionSecurityInfo {
    pub session_id: String,
    pub host_id: String,
    pub host: String,
    pub port: u16,
    pub username: String,
    pub auth_method: String,
    pub server_key_type: String,
    pub server_fingerprint: String,
    pub connected_at: u64,
    pub keepalive_secs: u64,
    pub strict_host_key: bool,
    pub shared_channels: usize,
}

/// What the SSH core needs from whatever is showing the interface. The app implements it with window
/// events; the tests implement it in a few lines, which is how the core is tested end to end.
pub trait Ui: Send + Sync + 'static {
    /// Show a never-seen server's fingerprint. The answer comes back through `Sessions::answer_host_key`.
    fn ask_host_key(&self, prompt: HostKeyPrompt);
    /// A session ended. `reason` is set when it was not the person closing it.
    fn closed(&self, id: String, reason: Option<String>);
    /// One line of a connection attempt's log ("Connecting to 203.0.113.7:22 ..."). Optional.
    fn progress(&self, _trace: &str, _line: &str) {}
}

/// Reports the steps of one connection attempt to the window, with the time since it started.
pub(crate) struct Trace {
    ui: Arc<dyn Ui>,
    id: Option<String>,
    started: std::time::Instant,
}

impl Trace {
    pub(crate) fn new(ui: Arc<dyn Ui>, id: Option<&str>) -> Self {
        Trace { ui, id: id.map(String::from), started: std::time::Instant::now() }
    }
    pub(crate) fn step(&self, line: impl AsRef<str>) {
        if let Some(id) = &self.id {
            let ms = self.started.elapsed().as_millis();
            self.ui.progress(id, &format!("{ms:>5} ms  {}", line.as_ref()));
        }
    }
    fn elapsed_ms(&self) -> u128 {
        self.started.elapsed().as_millis()
    }
}

/// Where a session's output goes. Returns false when nobody is listening any more.
pub type Sink = Box<dyn Fn(Vec<u8>) -> bool + Send + Sync>;

// ---- errors inside the handler ---------------------------------------------------------------

#[derive(Debug, thiserror::Error)]
pub enum SshError {
    #[error(transparent)]
    Russh(#[from] russh::Error),
    #[error("The server's key changed since you last trusted it.")]
    HostKeyChanged { trusted: String, presented: String },
    #[error("You did not trust this server's key.")]
    HostKeyRejected,
    #[error("{0}")]
    Other(String),
}

pub(crate) fn into_connect_error(e: SshError) -> ConnectError {
    match e {
        SshError::HostKeyChanged { trusted, presented } => ConnectError::new(
            "hostkey_changed",
            format!(
                "The server's key CHANGED. You trusted {trusted} but it now presents {presented}. \
                 Either the server was reinstalled, or someone is intercepting the connection. \
                 Only continue if you know the server was rebuilt."
            ),
        ),
        SshError::HostKeyRejected => ConnectError::new("rejected", "Cancelled: the server's key was not trusted."),
        SshError::Russh(e) => ConnectError::new("network", e.to_string()),
        SshError::Other(m) => ConnectError::new("other", m),
    }
}

// ---- sessions --------------------------------------------------------------------------------

enum Cmd {
    Input(Vec<u8>),
    Resize(u16, u16),
    Close,
}

/// Live sessions, and host-key questions waiting for an answer.
struct Flow {
    undrawn: AtomicUsize,
    wake: Notify,
}

struct Live {
    host_id: String,
    host_addr: String,
    port: u16,
    username: String,
    auth_method: String,
    server_key_type: String,
    server_fingerprint: String,
    connected_at: u64,
    handle: Arc<Handle<Client>>,
    tx: mpsc::UnboundedSender<Cmd>,
    flow: Arc<Flow>,
}

#[derive(Default)]
pub struct Sessions {
    live: Mutex<HashMap<String, Live>>,
    asking: Mutex<HashMap<String, oneshot::Sender<bool>>>,
}

impl Sessions {
    pub fn answer_host_key(&self, request_id: &str, trust: bool) {
        if let Some(tx) = self.asking.lock().unwrap().remove(request_id) {
            let _ = tx.send(trust);
        }
    }

    /// Return the authenticated SSH handle for an open terminal session to `host_id`,
    /// allowing SFTP, live telemetry, and encrypted tunnels to share the connection without re-authenticating.
    pub(crate) fn handle_for_host(&self, host_id: &str) -> Option<Arc<Handle<Client>>> {
        let live = self.live.lock().unwrap();
        live.values().find(|s| s.host_id == host_id).map(|s| s.handle.clone())
    }

    pub fn security_info(&self, id: &str) -> Option<SessionSecurityInfo> {
        let live = self.live.lock().unwrap();
        let s = live.get(id)?;
        Some(SessionSecurityInfo {
            session_id: id.to_string(),
            host_id: s.host_id.clone(),
            host: s.host_addr.clone(),
            port: s.port,
            username: s.username.clone(),
            auth_method: s.auth_method.clone(),
            server_key_type: s.server_key_type.clone(),
            server_fingerprint: s.server_fingerprint.clone(),
            connected_at: s.connected_at,
            keepalive_secs: 30,
            strict_host_key: true,
            shared_channels: Arc::strong_count(&s.handle),
        })
    }

    fn send(&self, id: &str, cmd: Cmd) -> Result<(), String> {
        let live = self.live.lock().unwrap();
        let session = live.get(id).ok_or_else(|| "That session has ended.".to_string())?;
        session.tx.send(cmd).map_err(|_| "That session has ended.".to_string())
    }

    pub fn write(&self, id: &str, data: Vec<u8>) -> Result<(), String> {
        self.send(id, Cmd::Input(data))
    }

    pub fn resize(&self, id: &str, cols: u16, rows: u16) -> Result<(), String> {
        self.send(id, Cmd::Resize(cols, rows))
    }

    pub fn close(&self, id: &str) {
        let _ = self.send(id, Cmd::Close);
    }

    /// The window has drawn `bytes` of output: let the server send that much more.
    pub fn ack(&self, id: &str, bytes: usize) {
        if let Some(session) = self.live.lock().unwrap().get(id) {
            let _ = session.flow.undrawn.fetch_update(Ordering::AcqRel, Ordering::Acquire, |n| Some(n.saturating_sub(bytes)));
            session.flow.wake.notify_one();
        }
    }
}

pub(crate) struct Client {
    ui: Arc<dyn Ui>,
    store: Arc<Store>,
    sessions: Arc<Sessions>,
    host: String,
    port: u16,
    trace: Arc<Trace>,
}

impl client::Handler for Client {
    type Error = SshError;

    async fn check_server_key(&mut self, key: &keys::PublicKey) -> Result<bool, Self::Error> {
        let fingerprint = key.fingerprint(HashAlg::Sha256).to_string();
        let key_type = key.algorithm().to_string();

        self.trace.step(format!("Server key {key_type} {fingerprint}"));
        match self.store.check_host_key(&self.host, self.port, &fingerprint) {
            HostKeyCheck::Known => {
                self.trace.step("Server key matches the one you trusted");
                Ok(true)
            }
            HostKeyCheck::Changed { trusted } => {
                self.trace.step("Server key CHANGED since you trusted it: refusing");
                Err(SshError::HostKeyChanged { trusted, presented: fingerprint })
            }
            HostKeyCheck::Unknown => {
                self.trace.step("New server: asking you to check its key");
                let request_id = uuid::Uuid::new_v4().to_string();
                let (tx, rx) = oneshot::channel();
                self.sessions.asking.lock().unwrap().insert(request_id.clone(), tx);
                let prompt = HostKeyPrompt {
                    request_id: request_id.clone(),
                    host: self.host.clone(),
                    port: self.port,
                    key_type: key_type.clone(),
                    fingerprint: fingerprint.clone(),
                };
                self.ui.ask_host_key(prompt);
                let trusted = matches!(tokio::time::timeout(HOST_KEY_PROMPT_TIMEOUT, rx).await, Ok(Ok(true)));
                self.sessions.asking.lock().unwrap().remove(&request_id);
                if !trusted {
                    return Err(SshError::HostKeyRejected);
                }
                self.store
                    .trust_host_key(&self.host, self.port, &key_type, &fingerprint)
                    .map_err(|e| SshError::Other(e.to_string()))?;
                Ok(true)
            }
        }
    }
}

fn now_secs() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

/// Load the private key a host signs in with: pasted text wins, else the remembered path.
fn load_key(
    host: &Host,
    pasted: Option<&str>,
    passphrase: Option<&str>,
) -> Result<keys::PrivateKey, ConnectError> {
    let loaded = match (pasted.map(str::trim).filter(|p| !p.is_empty()), host.key_path.as_deref()) {
        (Some(pem), _) => keys::decode_secret_key(pem, passphrase),
        (None, Some(path)) => keys::load_secret_key(expand_home(path), passphrase),
        (None, None) => {
            return Err(ConnectError::new(
                "key_missing",
                "This host signs in with a private key. Pick one from Keychain, paste one, or edit the host to point at the key file.",
            ))
        }
    };
    loaded.map_err(|e| match e {
        keys::Error::KeyIsEncrypted => ConnectError::new("passphrase", "This key is protected by a passphrase. Enter it."),
        other if passphrase.is_some() => ConnectError::new(
            "passphrase",
            format!("Could not unlock the key: wrong passphrase, or the key is damaged ({other})."),
        ),
        keys::Error::IO(io) => ConnectError::new("key_missing", format!("Could not read the key file: {io}")),
        other => ConnectError::new("other", format!("Could not read the key: {other}")),
    })
}

/// Establish an authenticated SSH transport handle (shared by terminal sessions and standalone SFTP).
pub(crate) async fn connect_handle(
    ui: Arc<dyn Ui>,
    store: Arc<Store>,
    sessions: Arc<Sessions>,
    host: &Host,
    creds: AuthCreds<'_>,
) -> Result<Arc<Handle<Client>>, ConnectError> {
    // Load the key before touching the network, so a missing passphrase is asked for at once.
    let key = if host.auth == AuthKind::Key {
        Some(load_key(host, creds.key_pem, creds.passphrase.filter(|p| !p.is_empty()))?)
    } else {
        None
    };
    let password = if host.auth == AuthKind::Password {
        Some(
            creds
                .password
                .filter(|p| !p.is_empty())
                .map(String::from)
                .ok_or_else(|| ConnectError::new("auth", "Enter the password."))?,
        )
    } else {
        None
    };

    let trace = Arc::new(Trace::new(ui.clone(), creds.trace));
    let stream = tcp_connect(&trace, &host.host, host.port).await?;

    let config = Arc::new(client::Config {
        // Phones sleep and NATs forget idle connections; a ping every 30s keeps a quiet session alive
        // and notices a dead one within about two minutes instead of never.
        keepalive_interval: Some(Duration::from_secs(30)),
        keepalive_max: 3,
        ..Default::default()
    });
    let handler = Client {
        ui: ui.clone(),
        store: store.clone(),
        sessions: sessions.clone(),
        host: host.host.clone(),
        port: host.port,
        trace: trace.clone(),
    };
    trace.step("Starting the SSH handshake");

    // The key question can take the person a while, so the overall guard is longer than the prompt.
    let mut handle: Handle<Client> = tokio::time::timeout(
        HOST_KEY_PROMPT_TIMEOUT + Duration::from_secs(30),
        client::connect_stream(config, stream, handler),
    )
    .await
    .map_err(|_| ConnectError::new("network", "The server did not finish the handshake in time."))?
    .map_err(into_connect_error)?;
    trace.step("Encrypted channel established");

    trace.step(format!(
        "Signing in as {} with {}",
        host.username,
        if key.is_some() { "a private key" } else { "a password" }
    ));
    let signed_in = if let Some(key) = key {
        let hash = handle
            .best_supported_rsa_hash()
            .await
            .map_err(|e| into_connect_error(e.into()))?
            .flatten();
        handle
            .authenticate_publickey(host.username.clone(), PrivateKeyWithHashAlg::new(Arc::new(key), hash))
            .await
    } else {
        handle
            .authenticate_password(host.username.clone(), password.unwrap_or_default())
            .await
    }
    .map_err(|e| into_connect_error(e.into()))?
    .success();

    if !signed_in {
        trace.step("The server refused the sign-in");
        let _ = handle.disconnect(Disconnect::ByApplication, "", "en").await;
        return Err(ConnectError::new(
            "auth",
            if host.auth == AuthKind::Key {
                "The server refused this key. Check the user name, and that the matching public key is in ~/.ssh/authorized_keys."
            } else {
                "The server refused the user name or password."
            },
        ));
    }

    trace.step("Signed in");
    let _ = store.mark_connected(&host.id, now_secs());
    Ok(Arc::new(handle))
}

/// Resolve the name, then try each address in turn. Each address gets a short turn of its own so a
/// dead IPv6 route cannot eat the whole budget before a working IPv4 address is tried.
async fn tcp_connect(trace: &Trace, host: &str, port: u16) -> Result<TcpStream, ConnectError> {
    trace.step(format!("Resolving {host}"));
    let addrs: Vec<std::net::SocketAddr> = tokio::time::timeout(Duration::from_secs(8), tokio::net::lookup_host((host, port)))
        .await
        .map_err(|_| ConnectError::new("network", format!("Looking up {host} timed out. Check the name and your DNS.")))?
        .map_err(|e| ConnectError::new("network", format!("Could not find {host} ({e}). Check the spelling, or use the IP address.")))?
        .collect();
    if addrs.is_empty() {
        return Err(ConnectError::new("network", format!("{host} has no address.")));
    }
    if addrs.len() > 1 || addrs[0].ip().to_string() != host {
        let list: Vec<String> = addrs.iter().map(|a| a.ip().to_string()).collect();
        trace.step(format!("{host} is {}", list.join(", ")));
    }
    let per_addr = if addrs.len() > 1 { Duration::from_secs(5) } else { TCP_TIMEOUT };
    let mut last = String::new();
    for (i, addr) in addrs.iter().enumerate() {
        let budget = if i + 1 == addrs.len() { TCP_TIMEOUT } else { per_addr };
        trace.step(format!("Connecting to {addr}"));
        match tokio::time::timeout(budget, TcpStream::connect(addr)).await {
            Ok(Ok(stream)) => {
                let _ = stream.set_nodelay(true);
                trace.step("TCP connected");
                return Ok(stream);
            }
            Ok(Err(e)) => {
                trace.step(format!("{addr}: {e}"));
                last = describe_io(&e, host, port);
            }
            Err(_) => {
                trace.step(format!("{addr}: no answer after {}s", budget.as_secs()));
                last = format!("Timed out reaching {host}:{port}. The server may be down, or a firewall is dropping port {port}.");
            }
        }
    }
    Err(ConnectError::new("network", last))
}

/// Turn a socket error into a sentence that says what to check.
fn describe_io(e: &std::io::Error, host: &str, port: u16) -> String {
    use std::io::ErrorKind::*;
    match e.kind() {
        ConnectionRefused => format!("{host} refused the connection on port {port}. Is SSH running, and on that port?"),
        TimedOut => format!("Timed out reaching {host}:{port}. The server may be down, or a firewall is dropping port {port}."),
        ConnectionReset | ConnectionAborted => format!("{host} dropped the connection on port {port}. A firewall or fail2ban may be blocking you."),
        AddrNotAvailable | NetworkUnreachable | HostUnreachable => format!("No route to {host}. Check your network connection."),
        _ => format!("Could not reach {host}:{port} ({e})."),
    }
}

/// Connect, sign in, open a shell, and start forwarding. Returns the session id.
pub async fn open(
    ui: Arc<dyn Ui>,
    store: Arc<Store>,
    sessions: Arc<Sessions>,
    args: ConnectArgs,
    sink: Sink,
) -> Result<String, ConnectError> {
    let host = store
        .host(&args.host_id)
        .ok_or_else(|| ConnectError::new("other", "That host no longer exists."))?;

    let handle = connect_handle(
        ui.clone(),
        store.clone(),
        sessions.clone(),
        &host,
        AuthCreds {
            password: args.password.as_deref(),
            key_pem: args.key_pem.as_deref(),
            passphrase: args.passphrase.as_deref(),
            trace: args.trace_id.as_deref(),
        },
    )
    .await?;
    let trace = Trace::new(ui.clone(), args.trace_id.as_deref());
    trace.step(format!("Opening a shell ({}x{}, xterm-256color)", args.cols, args.rows));

    let mut channel = handle
        .channel_open_session()
        .await
        .map_err(|e| into_connect_error(e.into()))?;
    channel
        .request_pty(false, "xterm-256color", args.cols.max(1) as u32, args.rows.max(1) as u32, 0, 0, &[])
        .await
        .map_err(|e| into_connect_error(e.into()))?;
    channel
        .request_shell(false)
        .await
        .map_err(|e| into_connect_error(e.into()))?;

    trace.step("Shell ready");
    let _ = trace.elapsed_ms();
    let id = uuid::Uuid::new_v4().to_string();
    let (tx, mut rx) = mpsc::unbounded_channel::<Cmd>();
    let flow = Arc::new(Flow { undrawn: AtomicUsize::new(0), wake: Notify::new() });
    let known = store.known_host(&host.host, host.port);
    let auth_method = if host.auth == AuthKind::Key { "publickey" } else { "password" };
    sessions.live.lock().unwrap().insert(
        id.clone(),
        Live {
            host_id: host.id.clone(),
            host_addr: host.host.clone(),
            port: host.port,
            username: host.username.clone(),
            auth_method: auth_method.into(),
            server_key_type: known.as_ref().map(|k| k.key_type.clone()).unwrap_or_else(|| "ssh".into()),
            server_fingerprint: known.map(|k| k.fingerprint).unwrap_or_default(),
            connected_at: now_secs(),
            handle: handle.clone(),
            tx,
            flow: flow.clone(),
        },
    );

    let task_id = id.clone();
    tauri::async_runtime::spawn(async move {
        let mut reason: Option<String> = None;
        // The server said goodbye (exit, logout). Without it, the stream ending means the link died.
        let mut said_goodbye = false;
        loop {
            let backed_up = flow.undrawn.load(Ordering::Acquire) >= MAX_UNDRAWN;
            tokio::select! {
                // Not reading is the brake: the server's output waits in the network buffers.
                msg = channel.wait(), if !backed_up => match msg {
                    // stderr arrives as ExtendedData on servers that keep it separate; a terminal shows both.
                    Some(ChannelMsg::Data { data }) | Some(ChannelMsg::ExtendedData { data, .. }) => {
                        flow.undrawn.fetch_add(data.len(), Ordering::AcqRel);
                        if !sink(data.to_vec()) { break; }
                    }
                    Some(ChannelMsg::Eof) | Some(ChannelMsg::Close) | Some(ChannelMsg::ExitStatus { .. }) => {
                        said_goodbye = true;
                    }
                    None => {
                        if !said_goodbye && reason.is_none() {
                            reason = Some("Connection lost.".into());
                        }
                        break;
                    }
                    _ => {}
                },
                cmd = rx.recv() => match cmd {
                    Some(Cmd::Input(bytes)) => {
                        if let Err(e) = channel.data(&bytes[..]).await {
                            reason = Some(format!("Connection lost ({e})."));
                            break;
                        }
                    }
                    Some(Cmd::Resize(cols, rows)) => {
                        let _ = channel.window_change(cols.max(1) as u32, rows.max(1) as u32, 0, 0).await;
                    }
                    Some(Cmd::Close) | None => break,
                },
                _ = flow.wake.notified(), if backed_up => {}
            }
        }
        let _ = channel.close().await;
        sessions.live.lock().unwrap().remove(&task_id);
        // Only tear down the underlying transport when no SFTP session is sharing it.
        if Arc::strong_count(&handle) == 1 {
            let _ = handle.disconnect(Disconnect::ByApplication, "", "en").await;
        }
        ui.closed(task_id, reason);
    });

    Ok(id)
}

/// End-to-end tests: a real SSH server (russh's own) runs in-process, and `open` connects to it over
/// a real socket, so host-key trust, sign-in, output, input, resize and flow control are exercised
/// for real, not mocked.
#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::Host;
    use rand_core::OsRng;
    use russh::keys::{Algorithm, PrivateKey};
    use russh::server::{self, Auth, Msg, Server as _, Session as ServerSession};
    use russh::{Channel, ChannelId, CryptoVec, Pty};
    use std::net::SocketAddr;
    use std::sync::atomic::AtomicU64;

    const FLOOD_BYTES: usize = 64 * 65_536;

    #[derive(Clone)]
    struct TestServer {
        dims: Arc<Mutex<Vec<(u32, u32)>>>,
        client_pub: Option<russh::keys::PublicKey>,
    }

    impl server::Server for TestServer {
        type Handler = Self;
        fn new_client(&mut self, _: Option<SocketAddr>) -> Self {
            self.clone()
        }
    }

    impl server::Handler for TestServer {
        type Error = russh::Error;

        async fn auth_password(&mut self, user: &str, password: &str) -> Result<Auth, Self::Error> {
            if user == "tester" && password == "pw-ok" {
                Ok(Auth::Accept)
            } else {
                Ok(Auth::Reject { proceed_with_methods: None, partial_success: false })
            }
        }

        async fn auth_publickey(&mut self, user: &str, key: &russh::keys::PublicKey) -> Result<Auth, Self::Error> {
            if user == "tester" && self.client_pub.as_ref() == Some(key) {
                Ok(Auth::Accept)
            } else {
                Ok(Auth::Reject { proceed_with_methods: None, partial_success: false })
            }
        }

        async fn channel_open_session(&mut self, _c: Channel<Msg>, _s: &mut ServerSession) -> Result<bool, Self::Error> {
            Ok(true)
        }

        async fn pty_request(
            &mut self,
            channel: ChannelId,
            _term: &str,
            cols: u32,
            rows: u32,
            _pw: u32,
            _ph: u32,
            _modes: &[(Pty, u32)],
            session: &mut ServerSession,
        ) -> Result<(), Self::Error> {
            self.dims.lock().unwrap().push((cols, rows));
            session.channel_success(channel)?;
            Ok(())
        }

        async fn window_change_request(
            &mut self,
            _channel: ChannelId,
            cols: u32,
            rows: u32,
            _pw: u32,
            _ph: u32,
            _session: &mut ServerSession,
        ) -> Result<(), Self::Error> {
            self.dims.lock().unwrap().push((cols, rows));
            Ok(())
        }

        async fn shell_request(&mut self, channel: ChannelId, session: &mut ServerSession) -> Result<(), Self::Error> {
            session.channel_success(channel)?;
            session.data(channel, CryptoVec::from_slice(b"ready\r\n"))?;
            Ok(())
        }

        async fn data(&mut self, channel: ChannelId, data: &[u8], session: &mut ServerSession) -> Result<(), Self::Error> {
            if data == b"FLOOD\r" {
                let chunk = vec![b'x'; 65_536];
                for _ in 0..(FLOOD_BYTES / 65_536) {
                    session.data(channel, CryptoVec::from_slice(&chunk))?;
                }
            } else {
                session.data(channel, CryptoVec::from_slice(data))?; // echo
            }
            Ok(())
        }
    }

    struct TestUi {
        sessions: Arc<Sessions>,
        trust: bool,
        prompts: Mutex<Vec<HostKeyPrompt>>,
        closed: Mutex<Vec<(String, Option<String>)>>,
        log: Mutex<Vec<String>>,
    }

    impl Ui for TestUi {
        fn ask_host_key(&self, prompt: HostKeyPrompt) {
            self.prompts.lock().unwrap().push(prompt.clone());
            let (sessions, trust) = (self.sessions.clone(), self.trust);
            tokio::spawn(async move { sessions.answer_host_key(&prompt.request_id, trust) });
        }
        fn closed(&self, id: String, reason: Option<String>) {
            self.closed.lock().unwrap().push((id, reason));
        }
        fn progress(&self, trace: &str, line: &str) {
            assert_eq!(trace, "trace-1");
            self.log.lock().unwrap().push(line.to_string());
        }
    }

    struct Rig {
        store: Arc<Store>,
        sessions: Arc<Sessions>,
        ui: Arc<TestUi>,
        host: Host,
        dims: Arc<Mutex<Vec<(u32, u32)>>>,
        dir: std::path::PathBuf,
    }

    impl Drop for Rig {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.dir);
        }
    }

    async fn rig(trust: bool, auth: AuthKind, client_pub: Option<russh::keys::PublicKey>) -> Rig {
        let dir = std::env::temp_dir().join(format!("vpsgui-ssh-test-{}", uuid::Uuid::new_v4()));
        let store = Arc::new(Store::new(&dir).unwrap());
        let sessions = Arc::new(Sessions::default());
        let ui = Arc::new(TestUi { sessions: sessions.clone(), trust, prompts: Mutex::new(vec![]), closed: Mutex::new(vec![]), log: Mutex::new(vec![]) });

        let dims = Arc::new(Mutex::new(vec![]));
        let mut config = server::Config::default();
        config.keys.push(PrivateKey::random(&mut OsRng, Algorithm::Ed25519).unwrap());
        config.auth_rejection_time = Duration::from_millis(5);
        config.inactivity_timeout = None;
        let config = Arc::new(config);
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let mut srv = TestServer { dims: dims.clone(), client_pub };
        tokio::spawn(async move {
            loop {
                let Ok((socket, peer)) = listener.accept().await else { return };
                let handler = srv.new_client(Some(peer));
                let config = config.clone();
                tokio::spawn(async move {
                    if let Ok(running) = server::run_stream(config, socket, handler).await {
                        let _ = running.await;
                    }
                });
            }
        });

        let host = store
            .save_host(Host {
                id: String::new(),
                name: "test".into(),
                host: "127.0.0.1".into(),
                port,
                username: "tester".into(),
                auth,
                key_path: None,
                last_connected: None,
            })
            .unwrap();
        Rig { store, sessions, ui, host, dims, dir }
    }

    struct Output {
        bytes: Arc<Mutex<Vec<u8>>>,
        total: Arc<AtomicU64>,
    }

    fn output() -> (Sink, Output) {
        let bytes = Arc::new(Mutex::new(Vec::new()));
        let total = Arc::new(AtomicU64::new(0));
        let (b, t) = (bytes.clone(), total.clone());
        let sink: Sink = Box::new(move |data| {
            t.fetch_add(data.len() as u64, Ordering::SeqCst);
            // Keep only a head and tail; the flood test counts instead of storing.
            let mut b = b.lock().unwrap();
            if b.len() < 4096 {
                b.extend_from_slice(&data);
            }
            true
        });
        (sink, Output { bytes, total })
    }

    fn args(host: &Host, password: Option<&str>) -> ConnectArgs {
        ConnectArgs { host_id: host.id.clone(), password: password.map(String::from), key_pem: None, passphrase: None, cols: 100, rows: 30, trace_id: Some("trace-1".into()) }
    }

    async fn until(what: &str, mut cond: impl FnMut() -> bool) {
        for _ in 0..200 {
            if cond() {
                return;
            }
            tokio::time::sleep(Duration::from_millis(25)).await;
        }
        panic!("timed out waiting for: {what}");
    }

    fn text(out: &Output) -> String {
        String::from_utf8_lossy(&out.bytes.lock().unwrap()).to_string()
    }

    #[tokio::test]
    async fn a_new_server_is_asked_about_then_signs_in_and_talks() {
        let r = rig(true, AuthKind::Password, None).await;
        let (sink, out) = output();
        let id = open(r.ui.clone(), r.store.clone(), r.sessions.clone(), args(&r.host, Some("pw-ok")), sink)
            .await
            .map_err(|e| e.message)
            .expect("connect");

        // The person was shown a real SHA-256 fingerprint of an ed25519 key, once.
        let prompts = r.ui.prompts.lock().unwrap().clone();
        assert_eq!(prompts.len(), 1);
        assert!(prompts[0].fingerprint.starts_with("SHA256:"), "{}", prompts[0].fingerprint);
        assert_eq!(prompts[0].key_type, "ssh-ed25519");

        // The window was told each step as it happened, in order, ending with the shell.
        let log = r.ui.log.lock().unwrap().clone();
        let order = ["Resolving", "Connecting to", "TCP connected", "Starting the SSH handshake", "Server key ssh-ed25519 SHA256:", "New server", "Encrypted channel", "Signing in as tester with a password", "Signed in", "Opening a shell (100x30", "Shell ready"];
        let mut at = 0;
        for step in order {
            let found = log[at..].iter().position(|l| l.contains(step)).unwrap_or_else(|| panic!("missing step {step:?} in {log:#?}"));
            at += found + 1;
        }
        assert!(log.iter().all(|l| !l.contains("pw-ok")), "the password must never appear in the log");
        assert_eq!((prompts[0].host.as_str(), prompts[0].port), ("127.0.0.1", r.host.port));

        // The shell greeted us, the PTY was sized as asked, and the host is now in History.
        until("greeting", || text(&out).contains("ready")).await;
        assert_eq!(r.dims.lock().unwrap()[0], (100, 30));
        assert!(r.store.host(&r.host.id).unwrap().last_connected.is_some());

        // Typing reaches the server and its reply comes back, in order.
        r.sessions.write(&id, b"ls\r".to_vec()).unwrap();
        until("echo", || text(&out).contains("ls\r")).await;

        // Resizing is forwarded.
        r.sessions.resize(&id, 120, 40).unwrap();
        until("resize", || r.dims.lock().unwrap().contains(&(120, 40))).await;

        // Closing ends the session and reports it as a normal close, not a failure.
        r.sessions.close(&id);
        until("closed", || !r.ui.closed.lock().unwrap().is_empty()).await;
        let closed = r.ui.closed.lock().unwrap().clone();
        assert_eq!(closed[0].0, id);
        assert_eq!(closed[0].1, None);
        assert!(r.sessions.write(&id, b"x".to_vec()).is_err());
    }

    #[tokio::test]
    async fn a_trusted_server_is_not_asked_about_again() {
        let r = rig(true, AuthKind::Password, None).await;
        for _ in 0..2 {
            let (sink, _out) = output();
            let id = open(r.ui.clone(), r.store.clone(), r.sessions.clone(), args(&r.host, Some("pw-ok")), sink).await.map_err(|e| e.message).unwrap();
            r.sessions.close(&id);
        }
        assert_eq!(r.ui.prompts.lock().unwrap().len(), 1);
    }

    #[tokio::test]
    async fn declining_the_key_connects_nothing_and_remembers_nothing() {
        let r = rig(false, AuthKind::Password, None).await;
        let (sink, _out) = output();
        let err = open(r.ui.clone(), r.store.clone(), r.sessions.clone(), args(&r.host, Some("pw-ok")), sink).await.unwrap_err();
        assert_eq!(err.code, "rejected");
        assert_eq!(r.store.check_host_key("127.0.0.1", r.host.port, "SHA256:any"), HostKeyCheck::Unknown);
    }

    #[tokio::test]
    async fn a_changed_key_is_refused_without_asking() {
        let r = rig(true, AuthKind::Password, None).await;
        r.store.trust_host_key("127.0.0.1", r.host.port, "ssh-ed25519", "SHA256:someone-elses-key").unwrap();
        let (sink, out) = output();
        let err = open(r.ui.clone(), r.store.clone(), r.sessions.clone(), args(&r.host, Some("pw-ok")), sink).await.unwrap_err();
        assert_eq!(err.code, "hostkey_changed");
        assert!(err.message.contains("someone-elses-key") && err.message.contains("SHA256:"));
        // It never offered to trust the new key by itself, and no output was ever delivered.
        assert!(r.ui.prompts.lock().unwrap().is_empty());
        assert!(text(&out).is_empty());
    }

    #[tokio::test]
    async fn a_wrong_password_is_reported_as_an_auth_failure() {
        let r = rig(true, AuthKind::Password, None).await;
        let (sink, _out) = output();
        let err = open(r.ui.clone(), r.store.clone(), r.sessions.clone(), args(&r.host, Some("nope")), sink).await.unwrap_err();
        assert_eq!(err.code, "auth");
    }

    #[tokio::test]
    async fn missing_pieces_are_named_before_any_network_use() {
        let r = rig(true, AuthKind::Password, None).await;
        let (sink, _o) = output();
        assert_eq!(open(r.ui.clone(), r.store.clone(), r.sessions.clone(), args(&r.host, None), sink).await.unwrap_err().code, "auth");
        let (sink, _o) = output();
        let mut gone = args(&r.host, Some("pw-ok"));
        gone.host_id = "no-such-host".into();
        assert_eq!(open(r.ui.clone(), r.store.clone(), r.sessions.clone(), gone, sink).await.unwrap_err().code, "other");
        // Nothing above reached the server.
        assert!(r.ui.prompts.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn a_pasted_private_key_signs_in() {
        let client = PrivateKey::random(&mut OsRng, Algorithm::Ed25519).unwrap();
        let r = rig(true, AuthKind::Key, Some(client.public_key().clone())).await;
        let pem = client.to_openssh(russh::keys::ssh_key::LineEnding::LF).unwrap().to_string();

        let (sink, out) = output();
        let mut a = args(&r.host, None);
        a.key_pem = Some(pem);
        let id = open(r.ui.clone(), r.store.clone(), r.sessions.clone(), a, sink).await.map_err(|e| e.message).expect("key sign-in");
        until("greeting", || text(&out).contains("ready")).await;
        r.sessions.close(&id);

        // With no key at all the host says what to do.
        let (sink, _o) = output();
        assert_eq!(open(r.ui.clone(), r.store.clone(), r.sessions.clone(), args(&r.host, None), sink).await.unwrap_err().code, "key_missing");
    }

    #[tokio::test]
    async fn a_flood_waits_for_the_window_instead_of_filling_memory() {
        let r = rig(true, AuthKind::Password, None).await;
        let (sink, out) = output();
        let id = open(r.ui.clone(), r.store.clone(), r.sessions.clone(), args(&r.host, Some("pw-ok")), sink).await.map_err(|e| e.message).unwrap();
        until("greeting", || text(&out).contains("ready")).await;

        r.sessions.write(&id, b"FLOOD\r".to_vec()).unwrap();
        // The server has 4 MiB to send, and the window acknowledges nothing: delivery must stall
        // near the limit, not run on to the end.
        tokio::time::sleep(Duration::from_millis(800)).await;
        let stalled = out.total.load(Ordering::SeqCst) as usize;
        assert!(stalled > MAX_UNDRAWN / 2, "should have delivered up to the limit, got {stalled}");
        assert!(stalled <= MAX_UNDRAWN + 70_000, "ran past the limit with no acknowledgement: {stalled}");
        tokio::time::sleep(Duration::from_millis(300)).await;
        assert_eq!(out.total.load(Ordering::SeqCst) as usize, stalled, "it kept going while stalled");

        // Acknowledge as the window would; everything arrives, nothing is lost.
        let mut acked = 0usize;
        let want = FLOOD_BYTES + "ready\r\n".len();
        for _ in 0..400 {
            let got = out.total.load(Ordering::SeqCst) as usize;
            if got > acked {
                r.sessions.ack(&id, got - acked);
                acked = got;
            }
            if got >= want {
                break;
            }
            tokio::time::sleep(Duration::from_millis(25)).await;
        }
        assert_eq!(out.total.load(Ordering::SeqCst) as usize, want);
        r.sessions.close(&id);
    }

    /// Against a real OpenSSH server, to catch what two russh ends agree on but a real server does not.
    /// Ignored by default. Run: VPSGUI_TEST_SSH=host:port:user:/path/to/private_key cargo test -- --ignored
    #[tokio::test]
    #[ignore]
    async fn against_a_real_openssh_server() {
        let spec = std::env::var("VPSGUI_TEST_SSH").expect("set VPSGUI_TEST_SSH=host:port:user:keypath");
        let mut parts = spec.splitn(4, ':');
        let (host, port, user, key) = (parts.next().unwrap(), parts.next().unwrap(), parts.next().unwrap(), parts.next().unwrap());

        let dir = std::env::temp_dir().join(format!("vpsgui-real-ssh-{}", uuid::Uuid::new_v4()));
        let store = Arc::new(Store::new(&dir).unwrap());
        let sessions = Arc::new(Sessions::default());
        let ui = Arc::new(TestUi { sessions: sessions.clone(), trust: true, prompts: Mutex::new(vec![]), closed: Mutex::new(vec![]), log: Mutex::new(vec![]) });
        let saved = store
            .save_host(Host {
                id: String::new(),
                name: "real".into(),
                host: host.into(),
                port: port.parse().unwrap(),
                username: user.into(),
                auth: AuthKind::Key,
                key_path: Some(key.into()),
                last_connected: None,
            })
            .unwrap();

        let (sink, out) = output();
        let id = open(ui.clone(), store.clone(), sessions.clone(), args(&saved, None), sink).await.map_err(|e| format!("{}: {}", e.code, e.message)).expect("connect to the real server");
        until("prompt", || !text(&out).is_empty()).await;
        sessions.write(&id, b"echo VPSGUI_OK\r".to_vec()).unwrap();
        until("echo", || text(&out).contains("VPSGUI_OK")).await;
        sessions.close(&id);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
