//! Real-time VPS resource & multi-user session telemetry, plus encrypted SSH local port tunnels (`-L`).
//!
//! All live telemetry runs over a non-interactive SSH `exec` channel on the existing authenticated
//! `russh` transport handle — no agent needs to be installed on the remote VPS, and the interactive
//! terminal PTY is never touched or polluted. Port tunnels bind strictly to `127.0.0.1` (loopback) so
//! forwarded services are never exposed to the local network.

use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use russh::ChannelMsg;
use serde::Serialize;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use tokio::sync::oneshot;

use crate::ssh::{Link, RemoteTarget, Sessions};

const EXEC_TIMEOUT: Duration = Duration::from_secs(8);

/// Fast single-pass POSIX shell probe when we already have a recent CPU counter baseline.
const PROBE_FAST: &str = concat!(
    "echo '@@HOST@@'; uname -n 2>/dev/null; uname -sr 2>/dev/null; ",
    "echo '@@UPTIME@@'; cat /proc/uptime 2>/dev/null || true; ",
    "echo '@@LOAD@@'; cat /proc/loadavg 2>/dev/null || uptime 2>/dev/null || true; ",
    "echo '@@CORES@@'; getconf _NPROCESSORS_ONLN 2>/dev/null || nproc 2>/dev/null || echo 1; ",
    "echo '@@CPU1@@'; head -n 1 /proc/stat 2>/dev/null || true; ",
    "echo '@@MEM@@'; egrep '^(MemTotal|MemAvailable|MemFree|Buffers|Cached|SwapTotal|SwapFree):' /proc/meminfo 2>/dev/null || true; ",
    "echo '@@DISK@@'; df -Pk / 2>/dev/null | tail -n 1 || true; ",
    "echo '@@NET@@'; cat /proc/net/dev 2>/dev/null || true; ",
    "echo '@@TCP@@'; wc -l /proc/net/tcp /proc/net/tcp6 2>/dev/null | tail -n 1 || true; ",
    "echo '@@W@@'; PROCPS_USERLEN=32 PROCPS_FROMLEN=48 w -h 2>/dev/null || true; ",
    "echo '@@WHO@@'; who 2>/dev/null || true; ",
    "echo '@@PROCS@@'; (ps -eo pid=,user=,pcpu=,pmem=,comm= --sort=-pcpu 2>/dev/null || ps -eo pid=,user=,pcpu=,pmem=,comm= -r 2>/dev/null) | head -n 6 || true; ",
    "echo '@@END@@'"
);

/// First-poll probe: takes two `/proc/stat` readings ~150ms apart so the very first snapshot already
/// reports an accurate real-time CPU percentage without waiting for the second poll cycle.
const PROBE_INITIAL: &str = concat!(
    "echo '@@CPU1@@'; head -n 1 /proc/stat 2>/dev/null || true; ",
    "sleep 0.15 2>/dev/null || sleep 1 2>/dev/null || true; ",
    "echo '@@CPU2@@'; head -n 1 /proc/stat 2>/dev/null || true; ",
    "echo '@@HOST@@'; uname -n 2>/dev/null; uname -sr 2>/dev/null; ",
    "echo '@@UPTIME@@'; cat /proc/uptime 2>/dev/null || true; ",
    "echo '@@LOAD@@'; cat /proc/loadavg 2>/dev/null || uptime 2>/dev/null || true; ",
    "echo '@@CORES@@'; getconf _NPROCESSORS_ONLN 2>/dev/null || nproc 2>/dev/null || echo 1; ",
    "echo '@@MEM@@'; egrep '^(MemTotal|MemAvailable|MemFree|Buffers|Cached|SwapTotal|SwapFree):' /proc/meminfo 2>/dev/null || true; ",
    "echo '@@DISK@@'; df -Pk / 2>/dev/null | tail -n 1 || true; ",
    "echo '@@NET@@'; cat /proc/net/dev 2>/dev/null || true; ",
    "echo '@@TCP@@'; wc -l /proc/net/tcp /proc/net/tcp6 2>/dev/null | tail -n 1 || true; ",
    "echo '@@W@@'; PROCPS_USERLEN=32 PROCPS_FROMLEN=48 w -h 2>/dev/null || true; ",
    "echo '@@WHO@@'; who 2>/dev/null || true; ",
    "echo '@@PROCS@@'; (ps -eo pid=,user=,pcpu=,pmem=,comm= --sort=-pcpu 2>/dev/null || ps -eo pid=,user=,pcpu=,pmem=,comm= -r 2>/dev/null) | head -n 6 || true; ",
    "echo '@@END@@'"
);

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveUser {
    pub username: String,
    pub tty: String,
    pub from: String,
    pub login_time: String,
    pub idle: String,
    pub command: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveProcess {
    pub pid: u32,
    pub user: String,
    pub cpu_percent: f32,
    pub mem_percent: f32,
    pub command: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VpsLiveSnapshot {
    pub host_id: String,
    pub hostname: String,
    pub kernel: String,
    pub uptime_secs: u64,
    pub cpu_cores: u32,
    pub cpu_percent: f32,
    pub load1: f32,
    pub load5: f32,
    pub load15: f32,
    pub mem_total_bytes: u64,
    pub mem_used_bytes: u64,
    pub mem_percent: f32,
    pub swap_total_bytes: u64,
    pub swap_used_bytes: u64,
    pub disk_total_bytes: u64,
    pub disk_used_bytes: u64,
    pub disk_percent: f32,
    pub net_rx_bytes_per_sec: u64,
    pub net_tx_bytes_per_sec: u64,
    pub active_connections: u32,
    pub users: Vec<LiveUser>,
    pub top_processes: Vec<LiveProcess>,
    pub sampled_at_ms: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TunnelInfo {
    pub id: String,
    /// "local" (-L), "dynamic" (-D, a SOCKS5 proxy) or "remote" (-R).
    pub kind: String,
    pub host_id: String,
    pub host_name: String,
    pub local_port: u16,
    pub remote_host: String,
    pub remote_port: u16,
    pub active_connections: usize,
    pub total_bytes: u64,
}

#[derive(Clone, Copy)]
struct PrevSample {
    cpu_total: u64,
    cpu_idle: u64,
    net_rx: u64,
    net_tx: u64,
    at: Instant,
}

struct ActiveTunnel {
    id: String,
    kind: String,
    host_id: String,
    host_name: String,
    local_port: u16,
    remote_host: String,
    remote_port: u16,
    active_connections: Arc<AtomicUsize>,
    total_bytes: Arc<AtomicU64>,
    stop_tx: Option<oneshot::Sender<()>>,
    /// A remote (-R) forward is a listener on the server: closing it also cancels that request.
    remote: Option<RemoteClose>,
}

struct RemoteClose {
    link: Arc<Link>,
    sessions: Arc<Sessions>,
    key: crate::ssh::RemoteKey,
}

#[derive(Default)]
pub struct MonitorService {
    samples: Mutex<HashMap<String, PrevSample>>,
    tunnels: Mutex<HashMap<String, ActiveTunnel>>,
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

async fn exec_capture(handle: &Link, command: &str) -> Result<String, String> {
    let fut = async {
        let mut channel = handle
            .channel_open_session()
            .await
            .map_err(|e| format!("Could not open telemetry channel: {e}"))?;
        channel
            .exec(true, command)
            .await
            .map_err(|e| format!("Could not run telemetry probe: {e}"))?;

        let mut out = Vec::with_capacity(4096);
        loop {
            match channel.wait().await {
                Some(ChannelMsg::Data { data }) => {
                    if out.len() < 128 * 1024 {
                        out.extend_from_slice(&data);
                    }
                }
                Some(ChannelMsg::Eof) | Some(ChannelMsg::Close) | None => break,
                _ => {}
            }
        }
        let _ = channel.close().await;
        Ok::<String, String>(String::from_utf8_lossy(&out).into_owned())
    };

    tokio::time::timeout(EXEC_TIMEOUT, fut)
        .await
        .map_err(|_| "Live VPS probe timed out.".to_string())?
}

fn parse_cpu_line(section: &str) -> Option<(u64, u64)> {
    let line = section.lines().find(|l| l.starts_with("cpu "))?;
    let nums: Vec<u64> = line
        .split_whitespace()
        .skip(1)
        .filter_map(|t| t.parse::<u64>().ok())
        .collect();
    if nums.len() < 4 {
        return None;
    }
    let total: u64 = nums.iter().sum();
    // idle + iowait
    let idle = nums[3] + nums.get(4).copied().unwrap_or(0);
    Some((total, idle))
}

fn cpu_delta_percent(prev: (u64, u64), curr: (u64, u64)) -> f32 {
    let d_total = curr.0.saturating_sub(prev.0);
    let d_idle = curr.1.saturating_sub(prev.1);
    if d_total == 0 {
        return 0.0;
    }
    let busy = d_total.saturating_sub(d_idle) as f64;
    (((busy / d_total as f64) * 1000.0).round() as f32 / 10.0).clamp(0.0, 100.0)
}

fn parse_meminfo(section: &str) -> (u64, u64, f32, u64, u64) {
    let mut mem_total_kb = 0u64;
    let mut mem_avail_kb: Option<u64> = None;
    let mut mem_free_kb = 0u64;
    let mut buffers_kb = 0u64;
    let mut cached_kb = 0u64;
    let mut swap_total_kb = 0u64;
    let mut swap_free_kb = 0u64;

    for line in section.lines() {
        let mut parts = line.split_whitespace();
        let Some(key) = parts.next() else { continue };
        let Some(val) = parts.next().and_then(|v| v.parse::<u64>().ok()) else { continue };
        match key {
            "MemTotal:" => mem_total_kb = val,
            "MemAvailable:" => mem_avail_kb = Some(val),
            "MemFree:" => mem_free_kb = val,
            "Buffers:" => buffers_kb = val,
            "Cached:" => cached_kb = val,
            "SwapTotal:" => swap_total_kb = val,
            "SwapFree:" => swap_free_kb = val,
            _ => {}
        }
    }

    let avail_kb = mem_avail_kb.unwrap_or_else(|| mem_free_kb + buffers_kb + cached_kb);
    let used_kb = mem_total_kb.saturating_sub(avail_kb);
    let mem_pct = if mem_total_kb > 0 {
        (((used_kb as f64 / mem_total_kb as f64) * 1000.0).round() as f32 / 10.0).clamp(0.0, 100.0)
    } else {
        0.0
    };
    (
        mem_total_kb * 1024,
        used_kb * 1024,
        mem_pct,
        swap_total_kb * 1024,
        swap_total_kb.saturating_sub(swap_free_kb) * 1024,
    )
}

fn parse_disk(section: &str) -> (u64, u64, f32) {
    let Some(line) = section.lines().map(str::trim).find(|l| !l.is_empty()) else {
        return (0, 0, 0.0);
    };
    let cols: Vec<&str> = line.split_whitespace().collect();
    if cols.len() < 4 {
        return (0, 0, 0.0);
    }
    let total_kb = cols[1].parse::<u64>().unwrap_or(0);
    let used_kb = cols[2].parse::<u64>().unwrap_or(0);
    let pct = if total_kb > 0 {
        (((used_kb as f64 / total_kb as f64) * 1000.0).round() as f32 / 10.0).clamp(0.0, 100.0)
    } else {
        0.0
    };
    (total_kb * 1024, used_kb * 1024, pct)
}

fn parse_net_bytes(section: &str) -> (u64, u64) {
    let mut rx = 0u64;
    let mut tx = 0u64;
    for line in section.lines() {
        let Some((iface, rest)) = line.split_once(':') else { continue };
        let iface = iface.trim();
        if iface == "lo" || iface.is_empty() {
            continue;
        }
        let nums: Vec<u64> = rest
            .split_whitespace()
            .filter_map(|s| s.parse::<u64>().ok())
            .collect();
        if nums.len() >= 9 {
            rx = rx.saturating_add(nums[0]);
            tx = tx.saturating_add(nums[8]);
        }
    }
    (rx, tx)
}

fn parse_users(w_sec: &str, who_sec: &str) -> Vec<LiveUser> {
    let mut users = Vec::new();

    // Prefer `w -h` (procps-ng) which includes idle time and active foreground command:
    // USER  TTY  FROM  LOGIN@  IDLE  JCPU  PCPU  WHAT...
    for line in w_sec.lines().map(str::trim).filter(|l| !l.is_empty()) {
        let tokens: Vec<&str> = line.split_whitespace().collect();
        if tokens.len() >= 8 {
            let from = if tokens[2] == "-" { "local".into() } else { tokens[2].to_string() };
            users.push(LiveUser {
                username: tokens[0].to_string(),
                tty: tokens[1].to_string(),
                from,
                login_time: tokens[3].to_string(),
                idle: tokens[4].to_string(),
                command: tokens[7..].join(" "),
            });
        }
    }

    if !users.is_empty() {
        return users;
    }

    // Fallback to POSIX `who`:
    // root  pts/0  2026-12-06 06:15 (203.0.113.42)
    for line in who_sec.lines().map(str::trim).filter(|l| !l.is_empty()) {
        let tokens: Vec<&str> = line.split_whitespace().collect();
        if tokens.len() >= 3 {
            let from = line
                .rsplit_once('(')
                .and_then(|(_, r)| r.strip_suffix(')'))
                .map(|s| s.trim().to_string())
                .unwrap_or_else(|| "local".into());
            let login_time = if tokens.len() >= 4 && !tokens[3].starts_with('(') {
                format!("{} {}", tokens[2], tokens[3])
            } else {
                tokens[2].to_string()
            };
            users.push(LiveUser {
                username: tokens[0].to_string(),
                tty: tokens[1].to_string(),
                from,
                login_time,
                idle: "active".into(),
                command: "shell".into(),
            });
        }
    }

    users
}

fn parse_processes(section: &str) -> Vec<LiveProcess> {
    let mut list = Vec::new();
    for line in section.lines().map(str::trim).filter(|l| !l.is_empty()) {
        let tokens: Vec<&str> = line.split_whitespace().collect();
        if tokens.len() >= 5 {
            let Ok(pid) = tokens[0].parse::<u32>() else { continue };
            let cpu_percent = tokens[2].parse::<f32>().unwrap_or(0.0);
            let mem_percent = tokens[3].parse::<f32>().unwrap_or(0.0);
            list.push(LiveProcess {
                pid,
                user: tokens[1].to_string(),
                cpu_percent,
                mem_percent,
                command: tokens[4..].join(" "),
            });
        }
    }
    list
}

fn split_sections(raw: &str) -> HashMap<String, String> {
    let mut map = HashMap::new();
    let mut current: Option<String> = None;
    let mut buf = String::new();

    for line in raw.lines() {
        let trimmed = line.trim();
        if trimmed.starts_with("@@") && trimmed.ends_with("@@") && trimmed.len() > 4 {
            if let Some(prev) = current.take() {
                map.insert(prev, std::mem::take(&mut buf));
            }
            let name = &trimmed[2..trimmed.len() - 2];
            if name != "END" {
                current = Some(name.to_string());
            }
        } else if current.is_some() {
            if !buf.is_empty() {
                buf.push('\n');
            }
            buf.push_str(line);
        }
    }
    if let Some(prev) = current {
        map.insert(prev, buf);
    }
    map
}

impl MonitorService {
    pub async fn poll_host(
        &self,
        handle: Arc<Link>,
        host_id: &str,
    ) -> Result<VpsLiveSnapshot, String> {
        let prev = {
            let guard = self.samples.lock().unwrap();
            guard
                .get(host_id)
                .copied()
                .filter(|s| s.at.elapsed() < Duration::from_secs(30))
        };

        let script = if prev.is_some() { PROBE_FAST } else { PROBE_INITIAL };
        let raw = exec_capture(&handle, script).await?;
        let now = Instant::now();
        Ok(self.parse_snapshot(host_id, &raw, prev, now))
    }

    fn parse_snapshot(
        &self,
        host_id: &str,
        raw: &str,
        prev: Option<PrevSample>,
        now: Instant,
    ) -> VpsLiveSnapshot {
        let sec = split_sections(raw);
        let get = |k: &str| sec.get(k).map(String::as_str).unwrap_or("");

        let mut host_lines = get("HOST").lines().map(str::trim).filter(|l| !l.is_empty());
        let hostname = host_lines.next().unwrap_or("vps").to_string();
        let kernel = host_lines.next().unwrap_or("Linux").to_string();

        let uptime_secs = get("UPTIME")
            .split_whitespace()
            .next()
            .and_then(|s| s.parse::<f64>().ok())
            .map(|v| v as u64)
            .unwrap_or(0);

        let load_str = get("LOAD");
        let load_parts: Vec<f32> = if let Some((_, after)) = load_str.rsplit_once("load average:") {
            after
                .split(|c: char| c == ',' || c.is_whitespace())
                .filter_map(|s| s.trim().parse::<f32>().ok())
                .collect()
        } else {
            load_str
                .split_whitespace()
                .take(3)
                .filter_map(|s| s.parse::<f32>().ok())
                .collect()
        };
        let load1 = load_parts.first().copied().unwrap_or(0.0);
        let load5 = load_parts.get(1).copied().unwrap_or(0.0);
        let load15 = load_parts.get(2).copied().unwrap_or(0.0);

        let cpu_cores = get("CORES")
            .trim()
            .parse::<u32>()
            .unwrap_or(1)
            .max(1);

        let cpu1 = parse_cpu_line(get("CPU1"));
        let cpu2 = parse_cpu_line(get("CPU2"));
        let latest_cpu = cpu2.or(cpu1);

        let cpu_percent = match (prev.map(|p| (p.cpu_total, p.cpu_idle)), cpu1, cpu2) {
            (_, Some(c1), Some(c2)) => cpu_delta_percent(c1, c2),
            (Some(p), Some(c1), None) => cpu_delta_percent(p, c1),
            _ => ((load1 / cpu_cores as f32) * 100.0).clamp(0.0, 100.0),
        };

        let (mem_total_bytes, mem_used_bytes, mem_percent, swap_total_bytes, swap_used_bytes) =
            parse_meminfo(get("MEM"));
        let (disk_total_bytes, disk_used_bytes, disk_percent) = parse_disk(get("DISK"));
        let (net_rx, net_tx) = parse_net_bytes(get("NET"));

        let (net_rx_bytes_per_sec, net_tx_bytes_per_sec) = if let Some(p) = prev {
            let secs = now.saturating_duration_since(p.at).as_secs_f64();
            if secs >= 0.1 {
                (
                    (net_rx.saturating_sub(p.net_rx) as f64 / secs) as u64,
                    (net_tx.saturating_sub(p.net_tx) as f64 / secs) as u64,
                )
            } else {
                (0, 0)
            }
        } else {
            (0, 0)
        };

        if let Some((ct, ci)) = latest_cpu {
            self.samples.lock().unwrap().insert(
                host_id.to_string(),
                PrevSample {
                    cpu_total: ct,
                    cpu_idle: ci,
                    net_rx,
                    net_tx,
                    at: now,
                },
            );
        }

        let active_connections = get("TCP")
            .split_whitespace()
            .next()
            .and_then(|s| s.parse::<u32>().ok())
            .map(|n| n.saturating_sub(2))
            .unwrap_or(0);

        let users = parse_users(get("W"), get("WHO"));
        let top_processes = parse_processes(get("PROCS"));

        VpsLiveSnapshot {
            host_id: host_id.to_string(),
            hostname,
            kernel,
            uptime_secs,
            cpu_cores,
            cpu_percent,
            load1,
            load5,
            load15,
            mem_total_bytes,
            mem_used_bytes,
            mem_percent,
            swap_total_bytes,
            swap_used_bytes,
            disk_total_bytes,
            disk_used_bytes,
            disk_percent,
            net_rx_bytes_per_sec,
            net_tx_bytes_per_sec,
            active_connections,
            users,
            top_processes,
            sampled_at_ms: now_ms(),
        }
    }

    // ---- encrypted SSH port forwarding: -L (local), -D (dynamic SOCKS5) and -R (remote) ---------

    fn register(&self, t: ActiveTunnel) {
        self.tunnels.lock().unwrap().insert(t.id.clone(), t);
    }

    fn check_target(host: &str, port: u16) -> Result<String, String> {
        let h = host.trim().to_string();
        if h.is_empty() || h.contains(char::is_whitespace) || h.chars().any(char::is_control) {
            return Err("Enter a valid target host (for example 127.0.0.1).".into());
        }
        if port == 0 {
            return Err("The port must be between 1 and 65535.".into());
        }
        Ok(h)
    }

    /// `kind` is "local" (listen here, connect from the server), "dynamic" (listen here as a SOCKS5
    /// proxy that connects from the server) or "remote" (the server listens, and each connection it
    /// accepts is brought here). For "remote", `remote_port` is the port the server opens (0: its
    /// choice) and `remote_host`/`local_port` are the local target.
    #[allow(clippy::too_many_arguments)]
    pub async fn open_forward(
        &self,
        handle: Arc<Link>,
        sessions: Arc<Sessions>,
        ssh_host: String,
        ssh_port: u16,
        host_id: String,
        host_name: String,
        kind: &str,
        local_port: u16,
        remote_host: String,
        remote_port: u16,
    ) -> Result<TunnelInfo, String> {
        if kind == "remote" {
            return self
                .open_remote(handle, sessions, (ssh_host, ssh_port), host_id, host_name, local_port, remote_host, remote_port)
                .await;
        }
        if kind != "local" && kind != "dynamic" {
            return Err("Unknown forward type.".into());
        }
        let id = uuid::Uuid::new_v4().to_string();
        let active_connections = Arc::new(AtomicUsize::new(0));
        let total_bytes = Arc::new(AtomicU64::new(0));
        let (stop_tx, stop_rx) = oneshot::channel::<()>();

        let rhost = if kind == "dynamic" { "SOCKS5".to_string() } else { Self::check_target(&remote_host, remote_port)? };
        // Security: bind strictly to 127.0.0.1 so local forwarded ports are never exposed on LAN.
        let listener = TcpListener::bind(("127.0.0.1", local_port))
            .await
            .map_err(|e| format!("Could not bind 127.0.0.1:{local_port} ({e})."))?;
        let bound_port = listener.local_addr().map_err(|e| e.to_string())?.port();

        let info = TunnelInfo {
            id: id.clone(),
            kind: kind.to_string(),
            host_id: host_id.clone(),
            host_name: host_name.clone(),
            local_port: bound_port,
            remote_host: rhost.clone(),
            remote_port: if kind == "dynamic" { 0 } else { remote_port },
            active_connections: 0,
            total_bytes: 0,
        };
        self.register(ActiveTunnel {
            id,
            kind: kind.to_string(),
            host_id,
            host_name,
            local_port: bound_port,
            remote_host: rhost.clone(),
            remote_port: info.remote_port,
            active_connections: active_connections.clone(),
            total_bytes: total_bytes.clone(),
            stop_tx: Some(stop_tx),
            remote: None,
        });

        let dynamic = kind == "dynamic";
        let mut stop_rx = stop_rx;
        tauri::async_runtime::spawn(async move {
            loop {
                tokio::select! {
                    _ = &mut stop_rx => break,
                    accepted = listener.accept() => {
                        let Ok((mut stream, peer)) = accepted else { break };
                        let _ = stream.set_nodelay(true);
                        let handle_conn = handle.clone();
                        let rhost_conn = rhost.clone();
                        let ac = active_connections.clone();
                        let tb = total_bytes.clone();
                        tauri::async_runtime::spawn(async move {
                            let (host, port) = if dynamic {
                                match socks5_handshake(&mut stream).await {
                                    Ok(t) => t,
                                    Err(_) => return,
                                }
                            } else {
                                (rhost_conn, remote_port)
                            };
                            let Ok(channel) = handle_conn
                                .channel_open_direct_tcpip(host, port as u32, peer.ip().to_string(), peer.port() as u32)
                                .await
                            else {
                                if dynamic {
                                    let _ = stream.write_all(&[5, 5, 0, 1, 0, 0, 0, 0, 0, 0]).await;
                                }
                                return;
                            };
                            if dynamic {
                                // Succeeded: tell the client, then relay.
                                if stream.write_all(&[5, 0, 0, 1, 0, 0, 0, 0, 0, 0]).await.is_err() {
                                    return;
                                }
                            }
                            ac.fetch_add(1, Ordering::Relaxed);
                            pump(channel, stream, &tb).await;
                            ac.fetch_sub(1, Ordering::Relaxed);
                        });
                    }
                }
            }
        });

        Ok(info)
    }

    #[allow(clippy::too_many_arguments)]
    async fn open_remote(
        &self,
        link: Arc<Link>,
        sessions: Arc<Sessions>,
        (ssh_host, ssh_port): (String, u16),
        host_id: String,
        host_name: String,
        target_port: u16,
        target_host: String,
        server_port: u16,
    ) -> Result<TunnelInfo, String> {
        let target_host = Self::check_target(&target_host, target_port)?;
        let active_connections = Arc::new(AtomicUsize::new(0));
        let total_bytes = Arc::new(AtomicU64::new(0));

        // The server may send a connection the moment it has agreed, so the target is registered first.
        // With a port of 0 the answer is not known yet: the target waits under the SSH host's key and
        // is moved to the real port once the server names it.
        let pending: crate::ssh::RemoteKey = (ssh_host.clone(), ssh_port, server_port as u32);
        let target = || RemoteTarget { host: target_host.clone(), port: target_port, active: active_connections.clone(), total: total_bytes.clone() };
        if server_port != 0 {
            sessions.add_remote(pending.clone(), target());
        }
        let bound = match link.tcpip_forward("127.0.0.1", server_port as u32).await {
            Ok(p) => p,
            Err(e) => {
                sessions.remove_remote(&pending);
                return Err(match e {
                    russh::Error::RequestDenied => format!(
                        "The server refused to listen on port {server_port}. It may be in use, or AllowTcpForwarding is off in its sshd_config."
                    ),
                    other => format!("Could not open the remote forward ({other})."),
                });
            }
        };
        let bound = if bound == 0 { server_port as u32 } else { bound };
        let key: crate::ssh::RemoteKey = (ssh_host, ssh_port, bound);
        if key != pending {
            sessions.add_remote(key.clone(), target());
        }

        let id = uuid::Uuid::new_v4().to_string();
        let bound_port = bound.min(u16::MAX as u32) as u16;
        self.register(ActiveTunnel {
            id: id.clone(),
            kind: "remote".into(),
            host_id: host_id.clone(),
            host_name: host_name.clone(),
            local_port: target_port,
            remote_host: target_host.clone(),
            remote_port: bound_port,
            active_connections: active_connections.clone(),
            total_bytes: total_bytes.clone(),
            stop_tx: None,
            remote: Some(RemoteClose { link, sessions, key }),
        });
        Ok(TunnelInfo {
            id,
            kind: "remote".into(),
            host_id,
            host_name,
            local_port: target_port,
            remote_host: target_host,
            remote_port: bound_port,
            active_connections: 0,
            total_bytes: 0,
        })
    }

    pub fn list_tunnels(&self) -> Vec<TunnelInfo> {
        self.tunnels
            .lock()
            .unwrap()
            .values()
            .map(|t| TunnelInfo {
                id: t.id.clone(),
                kind: t.kind.clone(),
                host_id: t.host_id.clone(),
                host_name: t.host_name.clone(),
                local_port: t.local_port,
                remote_host: t.remote_host.clone(),
                remote_port: t.remote_port,
                active_connections: t.active_connections.load(Ordering::Relaxed),
                total_bytes: t.total_bytes.load(Ordering::Relaxed),
            })
            .collect()
    }

    pub fn close_tunnel(&self, id: &str) -> Result<(), String> {
        let mut guard = self.tunnels.lock().unwrap();
        if let Some(mut t) = guard.remove(id) {
            if let Some(tx) = t.stop_tx.take() {
                let _ = tx.send(());
            }
            if let Some(r) = t.remote.take() {
                // Stop sending new connections here at once; the server is told in the background.
                r.sessions.remove_remote(&r.key);
                tauri::async_runtime::spawn(async move {
                    let _ = r.link.cancel_tcpip_forward("127.0.0.1", r.key.2).await;
                });
            }
            Ok(())
        } else {
            Err("Tunnel is already closed.".into())
        }
    }
}

/// Relay bytes between a local socket and an SSH channel until either side ends.
pub(crate) async fn pump(mut channel: russh::Channel<russh::client::Msg>, stream: tokio::net::TcpStream, total: &AtomicU64) {
    let (mut rd, mut wr) = tokio::io::split(stream);
    let mut buf = vec![0u8; 16 * 1024];
    loop {
        tokio::select! {
            read_res = rd.read(&mut buf) => match read_res {
                Ok(0) | Err(_) => {
                    let _ = channel.eof().await;
                    break;
                }
                Ok(n) => {
                    total.fetch_add(n as u64, Ordering::Relaxed);
                    if channel.data(&buf[..n]).await.is_err() {
                        break;
                    }
                }
            },
            msg = channel.wait() => match msg {
                Some(ChannelMsg::Data { data }) => {
                    total.fetch_add(data.len() as u64, Ordering::Relaxed);
                    if wr.write_all(&data).await.is_err() {
                        break;
                    }
                }
                Some(ChannelMsg::Eof) | Some(ChannelMsg::Close) | None => break,
                _ => {}
            }
        }
    }
    let _ = channel.close().await;
}

/// The SOCKS5 greeting and CONNECT request (no authentication; the listener is loopback only).
/// Returns the host and port the client wants. Only CONNECT is supported.
async fn socks5_handshake(stream: &mut tokio::net::TcpStream) -> Result<(String, u16), ()> {
    let mut head = [0u8; 2];
    stream.read_exact(&mut head).await.map_err(|_| ())?;
    if head[0] != 5 {
        return Err(());
    }
    let mut methods = vec![0u8; head[1] as usize];
    stream.read_exact(&mut methods).await.map_err(|_| ())?;
    if !methods.contains(&0) {
        let _ = stream.write_all(&[5, 0xff]).await;
        return Err(());
    }
    stream.write_all(&[5, 0]).await.map_err(|_| ())?;

    let mut req = [0u8; 4];
    stream.read_exact(&mut req).await.map_err(|_| ())?;
    if req[0] != 5 || req[1] != 1 {
        let _ = stream.write_all(&[5, 7, 0, 1, 0, 0, 0, 0, 0, 0]).await;
        return Err(());
    }
    let host = match req[3] {
        1 => {
            let mut a = [0u8; 4];
            stream.read_exact(&mut a).await.map_err(|_| ())?;
            std::net::Ipv4Addr::from(a).to_string()
        }
        4 => {
            let mut a = [0u8; 16];
            stream.read_exact(&mut a).await.map_err(|_| ())?;
            std::net::Ipv6Addr::from(a).to_string()
        }
        3 => {
            let mut len = [0u8; 1];
            stream.read_exact(&mut len).await.map_err(|_| ())?;
            let mut name = vec![0u8; len[0] as usize];
            stream.read_exact(&mut name).await.map_err(|_| ())?;
            String::from_utf8(name).map_err(|_| ())?
        }
        _ => {
            let _ = stream.write_all(&[5, 8, 0, 1, 0, 0, 0, 0, 0, 0]).await;
            return Err(());
        }
    };
    let mut port = [0u8; 2];
    stream.read_exact(&mut port).await.map_err(|_| ())?;
    Ok((host, u16::from_be_bytes(port)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_live_vps_metrics_and_multiple_concurrent_users() {
        let svc = MonitorService::default();
        let raw = "\
@@CPU1@@
cpu  1000 0 500 8500 0 0 0 0 0 0
@@CPU2@@
cpu  1250 0 600 9150 0 0 0 0 0 0
@@HOST@@
prod-vps-01
Linux 6.8.0-49-generic
@@UPTIME@@
86412.45 170000.12
@@LOAD@@
0.42 0.31 0.18 2/312 4412
@@CORES@@
4
@@MEM@@
MemTotal:        4096000 kB
MemFree:          512000 kB
MemAvailable:    2048000 kB
Buffers:          128000 kB
Cached:          1408000 kB
SwapTotal:       1024000 kB
SwapFree:         768000 kB
@@DISK@@
/dev/sda1 41943040 16777216 25165824 40% /
@@NET@@
  lo: 999999 100 0 0 0 0 0 0 999999 100 0 0 0 0 0 0
  eth0: 10485760 5000 0 0 0 0 0 0 5242880 3000 0 0 0 0 0 0
@@TCP@@
26 total
@@W@@
root     pts/0    203.0.113.10     09:12    0.00s  0.14s  0.02s docker compose logs -f
alice    pts/1    198.51.100.42    09:45    2:10m  0.08s  0.01s vim /etc/nginx/nginx.conf
bob      pts/2    192.0.2.77       10:01    5.00s  0.22s  0.10s htop
@@WHO@@
@@PROCS@@
1042 postgres 12.5 8.2 postgres
2310 root      4.1 2.5 dockerd
@@END@@";

        let snap = svc.parse_snapshot("host-1", raw, None, Instant::now());
        assert_eq!(snap.hostname, "prod-vps-01");
        assert_eq!(snap.kernel, "Linux 6.8.0-49-generic");
        assert_eq!(snap.uptime_secs, 86412);
        assert_eq!(snap.cpu_cores, 4);
        // Delta: total 10000 -> 11000 (+1000), idle 8500 -> 9150 (+650), busy = 350 / 1000 = 35.0%
        assert!((snap.cpu_percent - 35.0).abs() < 0.2);
        assert!((snap.mem_percent - 50.0).abs() < 0.2);
        assert!((snap.disk_percent - 40.0).abs() < 0.2);
        assert_eq!(snap.active_connections, 24);

        // Multiple users simultaneously logged into the same VPS!
        assert_eq!(snap.users.len(), 3);
        assert_eq!(snap.users[0].username, "root");
        assert_eq!(snap.users[0].from, "203.0.113.10");
        assert_eq!(snap.users[0].command, "docker compose logs -f");
        assert_eq!(snap.users[1].username, "alice");
        assert_eq!(snap.users[1].tty, "pts/1");
        assert_eq!(snap.users[2].username, "bob");

        assert_eq!(snap.top_processes.len(), 2);
        assert_eq!(snap.top_processes[0].pid, 1042);
        assert_eq!(snap.top_processes[0].command, "postgres");
    }

    #[test]
    fn falls_back_to_posix_who_when_procps_w_is_unavailable() {
        let who_only = "\
root     pts/0        2026-12-06 06:15 (203.0.113.42)
deploy   pts/1        2026-12-06 06:20 (198.51.100.8)";
        let users = parse_users("", who_only);
        assert_eq!(users.len(), 2);
        assert_eq!(users[0].username, "root");
        assert_eq!(users[0].from, "203.0.113.42");
        assert_eq!(users[1].username, "deploy");
        assert_eq!(users[1].tty, "pts/1");
    }
}
