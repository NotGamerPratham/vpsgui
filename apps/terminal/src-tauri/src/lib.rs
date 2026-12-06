//! VPSGUI Terminal: an SSH terminal for your servers, on desktop and mobile.
//!
//! The Rust side owns everything that matters (the SSH connection, host-key trust, what is saved);
//! the window is a thin terminal that shows what arrives and sends what is typed.

mod ssh;
mod store;

use std::sync::Arc;

use tauri::ipc::{Channel, InvokeResponseBody};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};

use ssh::{ConnectArgs, ConnectError, HostKeyPrompt, Sessions, Ui};
use store::{Host, Settings, Snippet, Store};

struct AppState {
    store: Arc<Store>,
    sessions: Arc<Sessions>,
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
fn set_theme(state: State<'_, AppState>, theme: String) -> Result<Settings, String> {
    state.store.set_theme(&theme).map_err(text)
}

// ---- sessions --------------------------------------------------------------------------------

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
fn ssh_write(state: State<'_, AppState>, id: String, data: Vec<u8>) -> Result<(), String> {
    state.sessions.write(&id, data)
}

/// The window drew `bytes` of output; the core may read that much more from the server.
#[tauri::command]
fn ssh_ack(state: State<'_, AppState>, id: String, bytes: usize) {
    state.sessions.ack(&id, bytes);
}

#[tauri::command]
fn ssh_resize(state: State<'_, AppState>, id: String, cols: u16, rows: u16) -> Result<(), String> {
    state.sessions.resize(&id, cols, rows)
}

#[tauri::command]
fn ssh_close(state: State<'_, AppState>, id: String) {
    state.sessions.close(&id);
}

/// The person's answer to "trust this server's key?".
#[tauri::command]
fn host_key_decision(state: State<'_, AppState>, request_id: String, trust: bool) {
    state.sessions.answer_host_key(&request_id, trust);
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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            let store = Arc::new(Store::new(dir)?);
            app.manage(AppState { store, sessions: Arc::new(Sessions::default()) });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            list_hosts,
            save_host,
            delete_host,
            forget_host_key,
            list_snippets,
            save_snippet,
            delete_snippet,
            get_settings,
            set_theme,
            ssh_connect,
            ssh_write,
            ssh_ack,
            ssh_resize,
            ssh_close,
            host_key_decision,
            open_link,
        ])
        .run(tauri::generate_context!())
        .expect("error while running VPSGUI Terminal");
}
