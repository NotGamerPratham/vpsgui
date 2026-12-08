//! VPSGUI Terminal: an SSH terminal + SFTP file transfer client + SSH Keychain for desktop and mobile.
//!
//! The Rust side owns everything that matters (the SSH/SFTP connections, host-key trust, keychain
//! keypair files, and saved hosts/snippets); the window is a thin interface over Tauri IPC.

mod awake;
#[cfg(desktop)]
mod local;
#[cfg(not(desktop))]
#[path = "local_mobile.rs"]
mod local;
mod monitor;
mod picker;
mod sftp;
mod ssh;
mod store;

use std::sync::Arc;

use serde::Serialize;
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::{AppHandle, Emitter, Manager, State};

use monitor::{MonitorService, TunnelInfo, VpsLiveSnapshot};
use sftp::{LocalListing, ProgressSink, RemoteListing, SftpConnectArgs, SftpOpened, SftpSessions};
use ssh::{ConnectArgs, ConnectError, HostKeyPrompt, SessionSecurityInfo, Sessions, Ui};
use store::{Host, KeyEntry, KnownHostEntry, Settings, Snippet, Store};

struct AppState {
    store: Arc<Store>,
    sessions: Arc<Sessions>,
    sftp: Arc<SftpSessions>,
    monitor: Arc<MonitorService>,
    awake: Arc<awake::Awake>,
    local: Arc<local::LocalSessions>,
}

fn text<E: std::fmt::Display>(e: E) -> String {
    e.to_string()
}

/// The SSH core talks to the window through events.
struct WindowUi {
    app: AppHandle,
}

#[derive(Clone, Serialize)]
struct Closed {
    id: String,
    reason: Option<String>,
}

impl Ui for WindowUi {
    fn ask_host_key(&self, prompt: HostKeyPrompt) {
        let _ = self.app.emit("hostkey-prompt", prompt);
    }
    fn closed(&self, id: String, reason: Option<String>) {
        let _ = self.app.emit("ssh-closed", Closed { id, reason });
    }
    fn progress(&self, trace: &str, line: &str) {
        let _ = self.app.emit("ssh-progress", Progress { trace, line });
    }
}

#[derive(Serialize, Clone)]
struct Progress<'a> {
    trace: &'a str,
    line: &'a str,
}

fn progress_sink(app: AppHandle) -> ProgressSink {
    Arc::new(move |p| {
        let _ = app.emit("sftp-progress", p);
    })
}

// ---- hosts -----------------------------------------------------------------------------------

#[tauri::command]
fn list_hosts(state: State<'_, AppState>) -> Vec<Host> {
    state.store.hosts()
}

#[tauri::command]
fn save_host(state: State<'_, AppState>, host: Host) -> Result<Host, String> {
    state.store.save_host(host).map_err(text)
}

#[tauri::command]
fn delete_host(state: State<'_, AppState>, id: String) -> Result<(), String> {
    state.store.delete_host(&id).map_err(text)
}

/// Forget a trusted host key, for a server that was rebuilt on purpose.
#[tauri::command]
fn forget_host_key(state: State<'_, AppState>, host: String, port: u16) -> Result<(), String> {
    state.store.forget_host_key(&host, port).map_err(text)
}

#[tauri::command]
fn list_known_hosts(state: State<'_, AppState>) -> Vec<KnownHostEntry> {
    state.store.known_hosts()
}

// ---- keychain (SSH keys) ---------------------------------------------------------------------

#[tauri::command]
fn list_keys(state: State<'_, AppState>) -> Vec<KeyEntry> {
    state.store.keys()
}

#[tauri::command]
async fn pick_key_file() -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(picker::pick_ssh_key_file)
        .await
        .map_err(text)?
}

#[tauri::command]
fn add_key_path(
    state: State<'_, AppState>,
    name: String,
    path: String,
    passphrase: Option<String>,
) -> Result<KeyEntry, String> {
    state
        .store
        .add_key_from_path(&name, &path, passphrase.as_deref())
        .map_err(text)
}

#[tauri::command]
fn import_key_pem(
    state: State<'_, AppState>,
    name: String,
    pem: String,
    passphrase: Option<String>,
) -> Result<KeyEntry, String> {
    state
        .store
        .import_key_pem(&name, &pem, passphrase.as_deref())
        .map_err(text)
}

#[tauri::command]
async fn generate_key(
    state: State<'_, AppState>,
    name: String,
    algorithm: String,
    comment: String,
    passphrase: Option<String>,
) -> Result<KeyEntry, String> {
    // RSA generation can take a moment, so run off the UI thread.
    let store = state.store.clone();
    tauri::async_runtime::spawn_blocking(move || {
        store.generate_key(&name, &algorithm, &comment, passphrase.as_deref())
    })
    .await
    .map_err(text)?
    .map_err(text)
}

#[tauri::command]
fn delete_key(state: State<'_, AppState>, id: String) -> Result<(), String> {
    state.store.delete_key(&id).map_err(text)
}

// ---- snippets and settings -------------------------------------------------------------------

#[tauri::command]
fn list_snippets(state: State<'_, AppState>) -> Vec<Snippet> {
    state.store.snippets()
}

#[tauri::command]
fn save_snippet(state: State<'_, AppState>, snippet: Snippet) -> Result<Snippet, String> {
    state.store.save_snippet(snippet).map_err(text)
}

#[tauri::command]
fn delete_snippet(state: State<'_, AppState>, id: String) -> Result<(), String> {
    state.store.delete_snippet(&id).map_err(text)
}

#[tauri::command]
fn get_settings(state: State<'_, AppState>) -> Settings {
    state.store.settings()
}

#[tauri::command]
fn save_settings(state: State<'_, AppState>, settings: Settings) -> Result<Settings, String> {
    state.store.save_settings(settings).map_err(text)
}

#[tauri::command]
fn set_theme(state: State<'_, AppState>, theme: String) -> Result<Settings, String> {
    state.store.set_theme(&theme).map_err(text)
}

// ---- terminal sessions -----------------------------------------------------------------------

#[tauri::command]
async fn ssh_connect(
    app: AppHandle,
    state: State<'_, AppState>,
    args: ConnectArgs,
    on_data: Channel<InvokeResponseBody>,
) -> Result<String, ConnectError> {
    let store = state.store.clone();
    let sessions = state.sessions.clone();
    let sink: ssh::Sink = Box::new(move |bytes| on_data.send(InvokeResponseBody::Raw(bytes)).is_ok());
    ssh::open(Arc::new(WindowUi { app }), store, sessions, args, sink).await
}

#[tauri::command]
// async: Tauri runs a plain command on the main thread, where a keystroke would queue behind
// drawing. On the async runtime it goes straight to the session.
async fn ssh_write(state: State<'_, AppState>, id: String, data: Vec<u8>) -> Result<(), String> {
    if state.local.has(&id) {
        return state.local.write(&id, &data);
    }
    state.sessions.write(&id, data)
}

/// The window drew `bytes` of output; the core may read that much more from the server.
#[tauri::command]
async fn ssh_ack(state: State<'_, AppState>, id: String, bytes: usize) -> Result<(), String> {
    state.sessions.ack(&id, bytes);
    Ok(())
}

#[tauri::command]
fn local_shells() -> Vec<local::ShellInfo> {
    local::shells()
}

/// A shell on this computer, or a WSL distribution, in a pseudo-terminal. Output streams to `on_data`.
#[tauri::command]
async fn local_open(
    app: AppHandle,
    state: State<'_, AppState>,
    shell: String,
    cols: u16,
    rows: u16,
    on_data: Channel<InvokeResponseBody>,
) -> Result<String, String> {
    let sink: local::Sink = Box::new(move |bytes| on_data.send(InvokeResponseBody::Raw(bytes)).is_ok());
    state.local.open_shell(&shell, cols, rows, sink, local_end(app))
}

#[tauri::command]
fn serial_ports() -> Result<Vec<local::PortInfo>, String> {
    local::serial_ports()
}

#[tauri::command]
async fn serial_open(
    app: AppHandle,
    state: State<'_, AppState>,
    args: local::SerialArgs,
    on_data: Channel<InvokeResponseBody>,
) -> Result<String, String> {
    let sink: local::Sink = Box::new(move |bytes| on_data.send(InvokeResponseBody::Raw(bytes)).is_ok());
    state.local.open_serial(&args, sink, local_end(app))
}

/// A local process or serial port ended by itself: the window shows it like a closed connection.
fn local_end(app: AppHandle) -> local::OnEnd {
    Arc::new(move |id, reason| {
        let _ = app.emit("ssh-closed", Closed { id, reason });
    })
}

#[tauri::command]
async fn ssh_resize(state: State<'_, AppState>, id: String, cols: u16, rows: u16) -> Result<(), String> {
    if state.local.has(&id) {
        return state.local.resize(&id, cols, rows);
    }
    state.sessions.resize(&id, cols, rows)
}

#[tauri::command]
fn ssh_close(state: State<'_, AppState>, id: String) {
    if state.local.has(&id) {
        state.local.close(&id);
        return;
    }
    state.sessions.close(&id);
}

/// The person's answer to "trust this server's key?".
#[tauri::command]
fn host_key_decision(state: State<'_, AppState>, request_id: String, trust: bool) {
    state.sessions.answer_host_key(&request_id, trust);
}

#[tauri::command]
fn ssh_security_info(state: State<'_, AppState>, id: String) -> Option<SessionSecurityInfo> {
    state.sessions.security_info(&id)
}

// ---- real-time VPS telemetry, live concurrent users & encrypted SSH port tunnels -------------

#[tauri::command]
async fn vps_live_status(state: State<'_, AppState>, host_id: String) -> Result<VpsLiveSnapshot, String> {
    let handle = state
        .sessions
        .handle_for_host(&host_id)
        .or_else(|| state.sftp.handle_for_host(&host_id))
        .ok_or_else(|| "Connect to this VPS first to inspect real-time metrics and active users.".to_string())?;
    state.monitor.poll_host(handle, &host_id).await
}

#[tauri::command]
async fn tunnel_open(
    state: State<'_, AppState>,
    host_id: String,
    local_port: u16,
    remote_host: String,
    remote_port: u16,
    kind: Option<String>,
) -> Result<TunnelInfo, String> {
    let kind = kind.unwrap_or_else(|| "local".into());
    if !matches!(kind.as_str(), "local" | "dynamic" | "remote") {
        return Err("Unknown forward type.".into());
    }
    let host = state
        .store
        .host(&host_id)
        .ok_or_else(|| "That host no longer exists.".to_string())?;
    let handle = state
        .sessions
        .handle_for_host(&host_id)
        .or_else(|| state.sftp.handle_for_host(&host_id))
        .ok_or_else(|| "Open an SSH or SFTP connection to this host before starting an encrypted port tunnel.".to_string())?;
    state
        .monitor
        .open_forward(handle, state.sessions.clone(), host.host, host.port, host_id, host.name, &kind, local_port, remote_host, remote_port)
        .await
}

#[tauri::command]
fn tunnel_list(state: State<'_, AppState>) -> Vec<TunnelInfo> {
    state.monitor.list_tunnels()
}

#[tauri::command]
fn tunnel_close(state: State<'_, AppState>, id: String) -> Result<(), String> {
    state.monitor.close_tunnel(&id)
}

// ---- SFTP & local files ----------------------------------------------------------------------

#[tauri::command]
async fn sftp_open(
    app: AppHandle,
    state: State<'_, AppState>,
    args: SftpConnectArgs,
) -> Result<SftpOpened, ConnectError> {
    state
        .sftp
        .open(
            Arc::new(WindowUi { app }),
            state.store.clone(),
            state.sessions.clone(),
            args,
        )
        .await
}

#[tauri::command]
async fn sftp_close(state: State<'_, AppState>, id: String) -> Result<(), String> {
    state.sftp.close(&id).await;
    Ok(())
}

#[tauri::command]
async fn sftp_list(state: State<'_, AppState>, id: String, path: String) -> Result<RemoteListing, String> {
    state.sftp.list(&id, &path).await
}

#[tauri::command]
async fn sftp_mkdir(state: State<'_, AppState>, id: String, path: String) -> Result<(), String> {
    state.sftp.mkdir(&id, &path).await
}

#[tauri::command]
async fn sftp_rename(
    state: State<'_, AppState>,
    id: String,
    from: String,
    to: String,
) -> Result<(), String> {
    state.sftp.rename(&id, &from, &to).await
}

#[tauri::command]
async fn sftp_delete(
    state: State<'_, AppState>,
    id: String,
    path: String,
    is_dir: bool,
) -> Result<(), String> {
    state.sftp.delete(&id, &path, is_dir).await
}

#[tauri::command]
async fn sftp_upload(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    local_path: String,
    remote_dir: String,
    transfer_id: String,
) -> Result<String, String> {
    state
        .sftp
        .upload(&id, &local_path, &remote_dir, &transfer_id, progress_sink(app))
        .await
}

#[tauri::command]
async fn sftp_upload_bytes(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    remote_dir: String,
    file_name: String,
    bytes: Vec<u8>,
    transfer_id: String,
) -> Result<String, String> {
    state
        .sftp
        .upload_bytes(&id, &remote_dir, &file_name, bytes, &transfer_id, progress_sink(app))
        .await
}

#[tauri::command]
async fn sftp_download(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    remote_path: String,
    local_dir: String,
    transfer_id: String,
) -> Result<String, String> {
    state
        .sftp
        .download(&id, &remote_path, &local_dir, &transfer_id, progress_sink(app))
        .await
}

#[tauri::command]
fn local_home() -> String {
    sftp::local_home_dir()
}

#[tauri::command]
fn local_list(path: String) -> Result<LocalListing, String> {
    sftp::local_list_dir(&path)
}

/// Opens a link in the system browser. Only the sponsor's site and this project's GitHub pages are
/// allowed, so a page loaded into the window cannot use this to open anything else.
#[tauri::command]
fn open_link(url: String) -> Result<(), String> {
    const ALLOWED: [&str; 2] = ["https://ngpcloud.in", "https://github.com/NotGamerPratham/vpsgui/"];
    let ok = ALLOWED.iter().any(|p| url == p.trim_end_matches('/') || url.starts_with(p));
    if !ok || url.chars().any(|c| c.is_control() || c == ' ' || c == '"' || c == '^' || c == '&' || c == '|') {
        return Err("That link is not allowed.".into());
    }
    #[cfg(target_os = "windows")]
    let status = std::process::Command::new("explorer.exe").arg(&url).status();
    #[cfg(target_os = "macos")]
    let status = std::process::Command::new("open").arg(&url).status();
    #[cfg(all(unix, not(target_os = "macos"), not(target_os = "android"), not(target_os = "ios")))]
    let status = std::process::Command::new("xdg-open").arg(&url).status();
    #[cfg(any(target_os = "android", target_os = "ios"))]
    let status: std::io::Result<std::process::ExitStatus> = Err(std::io::Error::other("not available on this platform"));
    // explorer.exe reports 1 even when it opened the page, so only a failure to start counts.
    status.map(|_| ()).map_err(text)
}

/// Scheduled commands are pending (`true`) or not. Holds off system sleep and arms the close guard.
#[tauri::command]
fn keep_awake(state: State<'_, AppState>, on: bool) -> Result<(), String> {
    state.awake.set(on)
}

/// Close the app after the person confirmed it, cancelling any schedules.
#[tauri::command]
fn quit_app(app: AppHandle, state: State<'_, AppState>) {
    let _ = state.awake.set(false);
    app.exit(0);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    // Updates on desktop: the updater downloads a release, checks it against the public key in
    // tauri.conf.json (an unsigned or tampered file is refused), installs it, and the window relaunches.
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_updater::Builder::new().build()).plugin(tauri_plugin_process::init());
    builder
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            let store = Arc::new(Store::new(dir)?);
            app.manage(AppState {
                store,
                sessions: Arc::new(Sessions::default()),
                sftp: Arc::new(SftpSessions::default()),
                monitor: Arc::new(MonitorService::default()),
                awake: Arc::new(awake::Awake::default()),
                local: Arc::new(local::LocalSessions::default()),
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            list_hosts,
            save_host,
            delete_host,
            forget_host_key,
            list_known_hosts,
            list_keys,
            pick_key_file,
            add_key_path,
            import_key_pem,
            generate_key,
            delete_key,
            list_snippets,
            save_snippet,
            delete_snippet,
            get_settings,
            save_settings,
            set_theme,
            ssh_connect,
            ssh_write,
            ssh_ack,
            ssh_resize,
            local_shells,
            local_open,
            serial_ports,
            serial_open,
            ssh_close,
            host_key_decision,
            ssh_security_info,
            vps_live_status,
            tunnel_open,
            tunnel_list,
            tunnel_close,
            sftp_open,
            sftp_close,
            sftp_list,
            sftp_mkdir,
            sftp_rename,
            sftp_delete,
            sftp_upload,
            sftp_upload_bytes,
            sftp_download,
            local_home,
            local_list,
            open_link,
            keep_awake,
            quit_app,
        ])
        .on_window_event(|window, event| {
            // Scheduled commands live in the open tabs, so closing the window would cancel them.
            // Ask the window first; it calls quit_app when the person confirms.
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                let pending = window.app_handle().try_state::<AppState>().is_some_and(|s| s.awake.pending());
                if pending {
                    api.prevent_close();
                    let _ = window.emit("close-requested", ());
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running VPSGUI Terminal");
}
