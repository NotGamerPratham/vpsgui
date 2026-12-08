//! Local terminals: a shell on this computer, a WSL distribution on Windows, or a serial port.
//!
//! They sit beside SSH sessions and share their ids, so the window writes, resizes and closes
//! them with the same commands. Desktop only; phones have no local shell or serial port.

use std::collections::HashMap;
use std::io::{Read, Write};
use std::sync::{Arc, Mutex};

use portable_pty::{native_pty_system, CommandBuilder, MasterPty, PtySize};
use serde::{Deserialize, Serialize};

/// Bytes go to the window through this; it returns false once the window is gone.
pub type Sink = Box<dyn Fn(Vec<u8>) -> bool + Send + Sync>;
/// Called with the session id and a reason when the process or port ends by itself.
pub type OnEnd = Arc<dyn Fn(String, Option<String>) + Send + Sync>;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShellInfo {
    /// What the window passes back to `open`.
    pub id: String,
    pub name: String,
    /// "local" or "wsl", for the icon.
    pub kind: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PortInfo {
    pub name: String,
    pub description: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SerialArgs {
    pub port: String,
    pub baud: u32,
    #[serde(default = "d8")]
    pub data_bits: u8,
    #[serde(default = "d1")]
    pub stop_bits: u8,
    /// "none", "odd" or "even".
    #[serde(default)]
    pub parity: String,
    /// "none", "hardware" (RTS/CTS) or "software" (XON/XOFF).
    #[serde(default)]
    pub flow: String,
}

fn d8() -> u8 {
    8
}
fn d1() -> u8 {
    1
}

enum Kind {
    Pty { master: Box<dyn MasterPty + Send>, child: Box<dyn portable_pty::Child + Send + Sync> },
    Serial,
}

struct Live {
    kind: Kind,
    writer: Box<dyn Write + Send>,
    /// Serial only: dropping it ends the reader thread.
    stop: Option<Arc<std::sync::atomic::AtomicBool>>,
}

#[derive(Default)]
pub struct LocalSessions {
    live: Mutex<HashMap<String, Live>>,
}

/// Every shell the window can offer on this computer.
pub fn shells() -> Vec<ShellInfo> {
    let mut out = Vec::new();
    #[cfg(windows)]
    {
        let pwsh = which("pwsh.exe");
        if pwsh.is_some() {
            out.push(ShellInfo { id: "pwsh".into(), name: "PowerShell 7".into(), kind: "local".into() });
        }
        out.push(ShellInfo { id: "powershell".into(), name: "Windows PowerShell".into(), kind: "local".into() });
        out.push(ShellInfo { id: "cmd".into(), name: "Command Prompt".into(), kind: "local".into() });
        if let Some(bash) = git_bash() {
            let _ = bash;
            out.push(ShellInfo { id: "gitbash".into(), name: "Git Bash".into(), kind: "local".into() });
        }
        for d in wsl_distros() {
            out.push(ShellInfo { id: format!("wsl:{d}"), name: format!("{d} (WSL)"), kind: "wsl".into() });
        }
    }
    #[cfg(not(windows))]
    {
        let mut seen = std::collections::HashSet::new();
        let mut add = |path: String| {
            if std::path::Path::new(&path).exists() && seen.insert(path.clone()) {
                let name = path.rsplit('/').next().unwrap_or(&path).to_string();
                out.push(ShellInfo { id: path, name, kind: "local".into() });
            }
        };
        if let Ok(s) = std::env::var("SHELL") {
            add(s);
        }
        if let Ok(list) = std::fs::read_to_string("/etc/shells") {
            for l in list.lines().map(str::trim).filter(|l| l.starts_with('/')) {
                add(l.to_string());
            }
        }
    }
    out
}

#[cfg(windows)]
fn which(name: &str) -> Option<std::path::PathBuf> {
    let path = std::env::var_os("PATH")?;
    std::env::split_paths(&path).map(|d| d.join(name)).find(|p| p.is_file())
}

#[cfg(windows)]
fn git_bash() -> Option<std::path::PathBuf> {
    ["C:\\Program Files\\Git\\bin\\bash.exe", "C:\\Program Files (x86)\\Git\\bin\\bash.exe"]
        .iter()
        .map(std::path::PathBuf::from)
        .find(|p| p.is_file())
}

/// `wsl.exe -l -q` prints UTF-16 with a byte-order mark and nulls; decode that, drop Docker's helper
/// distributions, and return the names.
#[cfg(windows)]
fn wsl_distros() -> Vec<String> {
    use std::os::windows::process::CommandExt;
    let Ok(out) = std::process::Command::new("wsl.exe").args(["-l", "-q"]).creation_flags(0x0800_0000).output() else {
        return Vec::new();
    };
    if !out.status.success() {
        return Vec::new();
    }
    let units: Vec<u16> = out.stdout.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect();
    parse_wsl_list(&String::from_utf16_lossy(&units))
}

pub fn parse_wsl_list(text: &str) -> Vec<String> {
    text.trim_start_matches('\u{feff}')
        .lines()
        .map(|l| l.trim().trim_matches('\0').trim())
        .filter(|l| !l.is_empty() && !l.starts_with("docker-desktop"))
        .map(str::to_string)
        .collect()
}

fn command_for(shell: &str) -> Result<CommandBuilder, String> {
    #[cfg(windows)]
    {
        let (program, args): (String, Vec<String>) = match shell {
            "pwsh" => ("pwsh.exe".into(), vec!["-NoLogo".into()]),
            "powershell" => ("powershell.exe".into(), vec!["-NoLogo".into()]),
            "cmd" => ("cmd.exe".into(), vec![]),
            "gitbash" => (git_bash().ok_or("Git Bash is not installed.")?.to_string_lossy().into_owned(), vec!["--login".into(), "-i".into()]),
            s if s.starts_with("wsl:") => {
                let distro = &s[4..];
                if distro.is_empty() || distro.contains(['"', '\0', '\r', '\n']) {
                    return Err("That is not a WSL distribution.".into());
                }
                ("wsl.exe".into(), vec!["-d".into(), distro.into(), "--cd".into(), "~".into()])
            }
            other => return Err(format!("Unknown shell \"{other}\".")),
        };
        let mut cmd = CommandBuilder::new(program);
        cmd.args(args);
        if let Some(home) = std::env::var_os("USERPROFILE") {
            cmd.cwd(home);
        }
        Ok(cmd)
    }
    #[cfg(not(windows))]
    {
        // Only a shell this computer lists as allowed, never an arbitrary path from the window.
        if !shells().iter().any(|s| s.id == shell) {
            return Err(format!("\"{shell}\" is not one of this computer's shells."));
        }
        let mut cmd = CommandBuilder::new(shell);
        cmd.arg("-l");
        if let Some(home) = std::env::var_os("HOME") {
            cmd.cwd(home);
        }
        Ok(cmd)
    }
}

impl LocalSessions {
    pub fn has(&self, id: &str) -> bool {
        self.live.lock().unwrap().contains_key(id)
    }

    pub fn open_shell(&self, shell: &str, cols: u16, rows: u16, sink: Sink, on_end: OnEnd) -> Result<String, String> {
        let mut cmd = command_for(shell)?;
        cmd.env("TERM", "xterm-256color");
        cmd.env("COLORTERM", "truecolor");
        let pair = native_pty_system()
            .openpty(PtySize { rows: rows.max(1), cols: cols.max(1), pixel_width: 0, pixel_height: 0 })
            .map_err(|e| format!("Could not open a terminal: {e}"))?;
        let child = pair.slave.spawn_command(cmd).map_err(|e| format!("Could not start the shell: {e}"))?;
        drop(pair.slave);
        let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
        let writer = pair.master.take_writer().map_err(|e| e.to_string())?;
        let id = uuid::Uuid::new_v4().to_string();

        let end_id = id.clone();
        std::thread::spawn(move || {
            let mut buf = vec![0u8; 16 * 1024];
            loop {
                match reader.read(&mut buf) {
                    Ok(0) | Err(_) => break,
                    Ok(n) => {
                        if !sink(buf[..n].to_vec()) {
                            return;
                        }
                    }
                }
            }
            on_end(end_id, None);
        });

        self.live.lock().unwrap().insert(id.clone(), Live { kind: Kind::Pty { master: pair.master, child }, writer, stop: None });
        Ok(id)
    }

    pub fn open_serial(&self, args: &SerialArgs, sink: Sink, on_end: OnEnd) -> Result<String, String> {
        use serialport::{DataBits, FlowControl, Parity, StopBits};
        if args.baud == 0 || args.baud > 4_000_000 {
            return Err("Choose a baud rate between 1 and 4,000,000.".into());
        }
        let data = match args.data_bits {
            5 => DataBits::Five,
            6 => DataBits::Six,
            7 => DataBits::Seven,
            8 => DataBits::Eight,
            _ => return Err("Data bits must be 5, 6, 7 or 8.".into()),
        };
        let stop = match args.stop_bits {
            1 => StopBits::One,
            2 => StopBits::Two,
            _ => return Err("Stop bits must be 1 or 2.".into()),
        };
        let parity = match args.parity.as_str() {
            "" | "none" => Parity::None,
            "odd" => Parity::Odd,
            "even" => Parity::Even,
            _ => return Err("Parity must be none, odd or even.".into()),
        };
        let flow = match args.flow.as_str() {
            "" | "none" => FlowControl::None,
            "hardware" => FlowControl::Hardware,
            "software" => FlowControl::Software,
            _ => return Err("Flow control must be none, hardware or software.".into()),
        };
        // Only a port the system lists, so the window cannot open an arbitrary device path.
        let known = serialport::available_ports().map_err(|e| format!("Could not list serial ports: {e}"))?;
        if !known.iter().any(|p| p.port_name == args.port) {
            return Err(format!("{} is not an available serial port.", args.port));
        }
        let port = serialport::new(&args.port, args.baud)
            .data_bits(data)
            .stop_bits(stop)
            .parity(parity)
            .flow_control(flow)
            .timeout(std::time::Duration::from_millis(100))
            .open()
            .map_err(|e| format!("Could not open {}: {e}", args.port))?;
        let mut reader = port.try_clone().map_err(|e| e.to_string())?;
        let id = uuid::Uuid::new_v4().to_string();
        let stopped = Arc::new(std::sync::atomic::AtomicBool::new(false));

        let (flag, end_id) = (stopped.clone(), id.clone());
        std::thread::spawn(move || {
            let mut buf = vec![0u8; 4096];
            loop {
                if flag.load(std::sync::atomic::Ordering::Relaxed) {
                    return;
                }
                match reader.read(&mut buf) {
                    Ok(0) => {}
                    Ok(n) => {
                        if !sink(buf[..n].to_vec()) {
                            return;
                        }
                    }
                    Err(e) if e.kind() == std::io::ErrorKind::TimedOut => {}
                    Err(e) => {
                        on_end(end_id, Some(format!("serial port closed: {e}")));
                        return;
                    }
                }
            }
        });

        self.live.lock().unwrap().insert(id.clone(), Live { kind: Kind::Serial, writer: Box::new(port), stop: Some(stopped) });
        Ok(id)
    }

    pub fn write(&self, id: &str, data: &[u8]) -> Result<(), String> {
        let mut live = self.live.lock().unwrap();
        let s = live.get_mut(id).ok_or("That terminal is closed.")?;
        s.writer.write_all(data).and_then(|_| s.writer.flush()).map_err(|e| e.to_string())
    }

    pub fn resize(&self, id: &str, cols: u16, rows: u16) -> Result<(), String> {
        let live = self.live.lock().unwrap();
        match live.get(id).map(|s| &s.kind) {
            Some(Kind::Pty { master, .. }) => master
                .resize(PtySize { rows: rows.max(1), cols: cols.max(1), pixel_width: 0, pixel_height: 0 })
                .map_err(|e| e.to_string()),
            _ => Ok(()), // a serial line has no window size
        }
    }

    pub fn close(&self, id: &str) {
        if let Some(mut s) = self.live.lock().unwrap().remove(id) {
            if let Some(flag) = &s.stop {
                flag.store(true, std::sync::atomic::Ordering::Relaxed);
            }
            if let Kind::Pty { child, .. } = &mut s.kind {
                let _ = child.kill();
            }
        }
    }
}

pub fn serial_ports() -> Result<Vec<PortInfo>, String> {
    let mut ports: Vec<PortInfo> = serialport::available_ports()
        .map_err(|e| format!("Could not list serial ports: {e}"))?
        .into_iter()
        .map(|p| {
            let description = match p.port_type {
                serialport::SerialPortType::UsbPort(u) => u.product.or(u.manufacturer).unwrap_or_else(|| "USB serial".into()),
                serialport::SerialPortType::BluetoothPort => "Bluetooth".into(),
                serialport::SerialPortType::PciPort => "PCI".into(),
                serialport::SerialPortType::Unknown => String::new(),
            };
            PortInfo { name: p.port_name, description }
        })
        .collect();
    ports.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(ports)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_the_wsl_distribution_list() {
        let text = "\u{feff}Ubuntu\r\ndocker-desktop\r\ndocker-desktop-data\r\n Debian \r\n\r\n";
        assert_eq!(parse_wsl_list(text), vec!["Ubuntu", "Debian"]);
        assert!(parse_wsl_list("").is_empty());
    }

    #[test]
    fn rejects_bad_serial_settings_before_touching_a_port() {
        let sessions = LocalSessions::default();
        let sink = || -> Sink { Box::new(|_| true) };
        let end: OnEnd = Arc::new(|_, _| {});
        let base = SerialArgs { port: "COM1".into(), baud: 9600, data_bits: 8, stop_bits: 1, parity: String::new(), flow: String::new() };
        for (args, msg) in [
            (SerialArgs { baud: 0, ..base.clone() }, "baud"),
            (SerialArgs { data_bits: 9, ..base.clone() }, "Data bits"),
            (SerialArgs { stop_bits: 3, ..base.clone() }, "Stop bits"),
            (SerialArgs { parity: "mark".into(), ..base.clone() }, "Parity"),
            (SerialArgs { flow: "x".into(), ..base.clone() }, "Flow"),
        ] {
            let err = sessions.open_serial(&args, sink(), end.clone()).unwrap_err();
            assert!(err.contains(msg), "{err}");
        }
        assert!(sessions.open_serial(&SerialArgs { port: "/definitely/not/a/port".into(), ..base }, sink(), end).unwrap_err().contains("not an available"));
    }

    #[test]
    fn an_unknown_shell_is_refused() {
        assert!(command_for("definitely-not-a-shell").is_err());
    }

    #[test]
    fn a_local_shell_echoes_what_it_is_sent() {
        // Skipped where there is no shell to start.
        let list = shells();
        let Some(first) = list.iter().find(|s| s.id == "cmd").or_else(|| list.iter().find(|s| s.kind == "local")) else { return };
        let sessions = LocalSessions::default();
        let (tx, rx) = std::sync::mpsc::channel::<Vec<u8>>();
        let tx = Mutex::new(tx);
        let sink: Sink = Box::new(move |b| tx.lock().unwrap().send(b).is_ok());
        let id = sessions.open_shell(&first.id, 80, 24, sink, Arc::new(|_, _| {})).expect("a shell starts");
        assert!(sessions.has(&id));
        sessions.write(&id, b"echo vpsgui-local-ok\r").unwrap();
        let mut got = Vec::new();
        let mut answered = 0;
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(15);
        while std::time::Instant::now() < deadline && !String::from_utf8_lossy(&got).matches("vpsgui-local-ok").count().ge(&2) {
            if let Ok(b) = rx.recv_timeout(std::time::Duration::from_millis(200)) {
                got.extend(b);
            }
            // Windows' pseudo-console asks where the cursor is and waits; the real window (xterm.js)
            // answers, so the test has to as well.
            let asked = String::from_utf8_lossy(&got).matches("[6n").count();
            while answered < asked {
                sessions.write(&id, b"[1;1R").unwrap();
                answered += 1;
            }
        }
        sessions.close(&id);
        assert!(!sessions.has(&id));
        assert!(String::from_utf8_lossy(&got).contains("vpsgui-local-ok"), "{}", String::from_utf8_lossy(&got));
    }
}
