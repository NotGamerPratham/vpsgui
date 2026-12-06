//! SFTP v3 client over `russh` + local directory inspection for dual-pane file transfers.
//!
//! Opens an `"sftp"` subsystem channel on either an already-authenticated terminal session handle
//! (zero re-authentication) or a fresh authenticated SSH transport via `ssh::connect_handle`.
//! Transfers stream in 32 KiB chunks and report progress through a callback so large files never
//! bloat memory on small devices.

use std::collections::{HashMap, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex as StdMutex};
use std::time::UNIX_EPOCH;

use russh::client::{self, Handle};
use russh::{Channel, ChannelMsg, Disconnect};
use serde::{Deserialize, Serialize};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::sync::Mutex as AsyncMutex;

use crate::ssh::{connect_handle, AuthCreds, Client, ConnectError, Sessions, Ui};
use crate::store::Store;

// ---- SFTP v3 protocol constants (draft-ietf-secsh-filexfer-02) -------------------------------

const SFTP_VERSION: u32 = 3;
const CHUNK_SIZE: usize = 32 * 1024;
const MAX_PACKET: usize = 4 * 1024 * 1024;

const SSH_FXP_INIT: u8 = 1;
const SSH_FXP_VERSION: u8 = 2;
const SSH_FXP_OPEN: u8 = 3;
const SSH_FXP_CLOSE: u8 = 4;
const SSH_FXP_READ: u8 = 5;
const SSH_FXP_WRITE: u8 = 6;
const SSH_FXP_LSTAT: u8 = 7;
const SSH_FXP_OPENDIR: u8 = 11;
const SSH_FXP_READDIR: u8 = 12;
const SSH_FXP_REMOVE: u8 = 13;
const SSH_FXP_MKDIR: u8 = 14;
const SSH_FXP_RMDIR: u8 = 15;
const SSH_FXP_REALPATH: u8 = 16;
const SSH_FXP_STAT: u8 = 17;
const SSH_FXP_RENAME: u8 = 18;
const SSH_FXP_STATUS: u8 = 101;
const SSH_FXP_HANDLE: u8 = 102;
const SSH_FXP_DATA: u8 = 103;
const SSH_FXP_NAME: u8 = 104;
const SSH_FXP_ATTRS: u8 = 105;

const SSH_FX_OK: u32 = 0;
const SSH_FX_EOF: u32 = 1;

const SSH_FXF_READ: u32 = 0x0000_0001;
const SSH_FXF_WRITE: u32 = 0x0000_0002;
const SSH_FXF_CREAT: u32 = 0x0000_0008;
const SSH_FXF_TRUNC: u32 = 0x0000_0010;

const ATTR_SIZE: u32 = 0x0000_0001;
const ATTR_UIDGID: u32 = 0x0000_0002;
const ATTR_PERMISSIONS: u32 = 0x0000_0004;
const ATTR_ACMODTIME: u32 = 0x0000_0008;
const ATTR_EXTENDED: u32 = 0x8000_0000;

// ---- public IPC types ------------------------------------------------------------------------

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SftpConnectArgs {
    pub host_id: String,
    pub password: Option<String>,
    pub key_pem: Option<String>,
    pub passphrase: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SftpOpened {
    pub id: String,
    pub host_id: String,
    pub cwd: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteEntry {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub is_symlink: bool,
    pub size: u64,
    pub modified: Option<u64>,
    pub permissions: Option<u32>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteListing {
    pub cwd: String,
    pub entries: Vec<RemoteEntry>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalEntry {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub size: u64,
    pub modified: Option<u64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalListing {
    pub cwd: String,
    pub parent: Option<String>,
    pub entries: Vec<LocalEntry>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TransferProgress {
    pub transfer_id: String,
    pub direction: &'static str,
    pub name: String,
    pub transferred: u64,
    pub total: u64,
    pub done: bool,
    pub error: Option<String>,
}

pub type ProgressSink = Arc<dyn Fn(TransferProgress) + Send + Sync>;

// ---- wire helpers ----------------------------------------------------------------------------

struct Writer {
    buf: Vec<u8>,
}

impl Writer {
    fn new(packet_type: u8) -> Self {
        let mut buf = Vec::with_capacity(64);
        buf.extend_from_slice(&[0u8; 4]); // length placeholder
        buf.push(packet_type);
        Self { buf }
    }

    fn u32(&mut self, v: u32) {
        self.buf.extend_from_slice(&v.to_be_bytes());
    }

    fn u64(&mut self, v: u64) {
        self.buf.extend_from_slice(&v.to_be_bytes());
    }

    fn bytes(&mut self, b: &[u8]) {
        self.u32(b.len() as u32);
        self.buf.extend_from_slice(b);
    }

    fn str(&mut self, s: &str) {
        self.bytes(s.as_bytes());
    }

    fn finish(mut self) -> Vec<u8> {
        let len = (self.buf.len() - 4) as u32;
        self.buf[0..4].copy_from_slice(&len.to_be_bytes());
        self.buf
    }
}

struct Reader<'a> {
    buf: &'a [u8],
    pos: usize,
}

impl<'a> Reader<'a> {
    fn new(buf: &'a [u8]) -> Self {
        Self { buf, pos: 0 }
    }

    fn take(&mut self, n: usize) -> Result<&'a [u8], String> {
        if self.pos + n > self.buf.len() {
            return Err("Truncated SFTP packet from server.".into());
        }
        let slice = &self.buf[self.pos..self.pos + n];
        self.pos += n;
        Ok(slice)
    }

    fn u32(&mut self) -> Result<u32, String> {
        let b = self.take(4)?;
        Ok(u32::from_be_bytes([b[0], b[1], b[2], b[3]]))
    }

    fn u64(&mut self) -> Result<u64, String> {
        let b = self.take(8)?;
        Ok(u64::from_be_bytes([b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7]]))
    }

    fn bytes(&mut self) -> Result<&'a [u8], String> {
        let len = self.u32()? as usize;
        self.take(len)
    }

    fn string(&mut self) -> Result<String, String> {
        Ok(String::from_utf8_lossy(self.bytes()?).into_owned())
    }
}

#[derive(Default, Clone, Copy)]
struct Attrs {
    size: u64,
    permissions: Option<u32>,
    mtime: Option<u64>,
}

impl Attrs {
    fn is_dir(&self) -> bool {
        self.permissions.map_or(false, |p| (p & 0o170000) == 0o040000)
    }

    fn is_symlink(&self) -> bool {
        self.permissions.map_or(false, |p| (p & 0o170000) == 0o120000)
    }
}

fn parse_attrs(r: &mut Reader<'_>) -> Result<Attrs, String> {
    let flags = r.u32()?;
    let mut out = Attrs::default();
    if flags & ATTR_SIZE != 0 {
        out.size = r.u64()?;
    }
    if flags & ATTR_UIDGID != 0 {
        let _uid = r.u32()?;
        let _gid = r.u32()?;
    }
    if flags & ATTR_PERMISSIONS != 0 {
        out.permissions = Some(r.u32()?);
    }
    if flags & ATTR_ACMODTIME != 0 {
        let _atime = r.u32()?;
        out.mtime = Some(r.u32()? as u64);
    }
    if flags & ATTR_EXTENDED != 0 {
        let count = r.u32()?;
        for _ in 0..count {
            let _k = r.bytes()?;
            let _v = r.bytes()?;
        }
    }
    Ok(out)
}

fn join_posix(dir: &str, name: &str) -> String {
    if dir == "/" {
        format!("/{name}")
    } else {
        format!("{}/{}", dir.trim_end_matches('/'), name)
    }
}

fn safe_leaf_name(name: &str) -> Result<&str, String> {
    let trimmed = name.trim();
    if trimmed.is_empty() || trimmed == "." || trimmed == ".." || trimmed.contains('/') || trimmed.contains('\\') {
        return Err("Invalid file name.".into());
    }
    Ok(trimmed)
}

fn status_err(code: u32, msg: String) -> String {
    if !msg.is_empty() {
        return msg;
    }
    match code {
        2 => "No such file or directory.".into(),
        3 => "Permission denied.".into(),
        4 => "Operation failed on server.".into(),
        5 => "Malformed SFTP message.".into(),
        8 => "Operation unsupported by server.".into(),
        _ => format!("SFTP error (code {code})."),
    }
}

// ---- SFTP session client ---------------------------------------------------------------------

struct SftpClient {
    handle: Arc<Handle<Client>>,
    channel: Channel<client::Msg>,
    rx_buf: VecDeque<u8>,
    next_id: u32,
}

impl SftpClient {
    async fn start(handle: Arc<Handle<Client>>) -> Result<Self, String> {
        let mut channel = handle
            .channel_open_session()
            .await
            .map_err(|e| format!("Could not open SSH channel for SFTP: {e}"))?;
        channel
            .request_subsystem(true, "sftp")
            .await
            .map_err(|e| format!("Could not request SFTP subsystem: {e}"))?;

        // Wait for the server to confirm the SFTP subsystem started.
        let mut rx_buf = VecDeque::new();
        loop {
            match channel.wait().await {
                Some(ChannelMsg::Success) => break,
                Some(ChannelMsg::Failure) => {
                    return Err("This server refused the SFTP subsystem.".into());
                }
                Some(ChannelMsg::Data { data }) => {
                    // Some servers start streaming SSH_FXP_VERSION immediately after Success; buffer any early bytes.
                    rx_buf.extend(data.iter().copied());
                }
                Some(ChannelMsg::Eof) | Some(ChannelMsg::Close) | None => {
                    return Err("The server closed the SFTP channel before it started.".into());
                }
                _ => {}
            }
        }

        let mut client = Self { handle, channel, rx_buf, next_id: 1 };

        // Handshake: SSH_FXP_INIT(3) -> SSH_FXP_VERSION
        let mut w = Writer::new(SSH_FXP_INIT);
        w.u32(SFTP_VERSION);
        client.send_raw(&w.finish()).await?;
        let (ptype, body) = client.recv_packet().await?;
        if ptype != SSH_FXP_VERSION {
            return Err(format!("Unexpected SFTP handshake reply (type {ptype})."));
        }
        let mut r = Reader::new(&body);
        let _ver = r.u32()?;
        Ok(client)
    }

    fn alloc_id(&mut self) -> u32 {
        let id = self.next_id;
        self.next_id = self.next_id.wrapping_add(1).max(1);
        id
    }

    async fn send_raw(&mut self, bytes: &[u8]) -> Result<(), String> {
        // Split very large frames so we respect standard SSH packet ceilings cleanly.
        for chunk in bytes.chunks(32 * 1024) {
            self.channel
                .data(chunk)
                .await
                .map_err(|e| format!("SFTP connection lost ({e})."))?;
        }
        Ok(())
    }

    async fn read_exact(&mut self, n: usize) -> Result<Vec<u8>, String> {
        while self.rx_buf.len() < n {
            match self.channel.wait().await {
                Some(ChannelMsg::Data { data }) => self.rx_buf.extend(data.iter().copied()),
                Some(ChannelMsg::Eof) | Some(ChannelMsg::Close) | None => {
                    return Err("SFTP connection closed unexpectedly.".into());
                }
                _ => {}
            }
        }
        Ok(self.rx_buf.drain(..n).collect())
    }

    async fn recv_packet(&mut self) -> Result<(u8, Vec<u8>), String> {
        let len_bytes = self.read_exact(4).await?;
        let len = u32::from_be_bytes([len_bytes[0], len_bytes[1], len_bytes[2], len_bytes[3]]) as usize;
        if len == 0 || len > MAX_PACKET {
            return Err(format!("Invalid SFTP packet length ({len})."));
        }
        let mut payload = self.read_exact(len).await?;
        let ptype = payload.remove(0);
        Ok((ptype, payload))
    }

    async fn exchange(&mut self, req_id: u32, packet: Vec<u8>) -> Result<(u8, Vec<u8>), String> {
        self.send_raw(&packet).await?;
        let (ptype, body) = self.recv_packet().await?;
        let mut r = Reader::new(&body);
        let got_id = r.u32()?;
        if got_id != req_id {
            return Err("Out-of-order SFTP response from server.".into());
        }
        Ok((ptype, body[4..].to_vec()))
    }

    fn parse_status(body: &[u8]) -> Result<(u32, String), String> {
        let mut r = Reader::new(body);
        let code = r.u32()?;
        let msg = if r.pos < body.len() { r.string().unwrap_or_default() } else { String::new() };
        Ok((code, msg))
    }

    async fn expect_ok(&mut self, req_id: u32, packet: Vec<u8>) -> Result<(), String> {
        let (ptype, body) = self.exchange(req_id, packet).await?;
        if ptype != SSH_FXP_STATUS {
            return Err(format!("Expected SFTP status, got packet {ptype}."));
        }
        let (code, msg) = Self::parse_status(&body)?;
        if code == SSH_FX_OK {
            Ok(())
        } else {
            Err(status_err(code, msg))
        }
    }

    async fn realpath(&mut self, path: &str) -> Result<String, String> {
        let id = self.alloc_id();
        let mut w = Writer::new(SSH_FXP_REALPATH);
        w.u32(id);
        w.str(path);
        let (ptype, body) = self.exchange(id, w.finish()).await?;
        match ptype {
            SSH_FXP_NAME => {
                let mut r = Reader::new(&body);
                let count = r.u32()?;
                if count == 0 {
                    return Err("Server returned no path for realpath.".into());
                }
                r.string()
            }
            SSH_FXP_STATUS => {
                let (code, msg) = Self::parse_status(&body)?;
                Err(status_err(code, msg))
            }
            other => Err(format!("Unexpected SFTP reply ({other}).")),
        }
    }

    async fn stat(&mut self, path: &str, follow: bool) -> Result<Attrs, String> {
        let id = self.alloc_id();
        let mut w = Writer::new(if follow { SSH_FXP_STAT } else { SSH_FXP_LSTAT });
        w.u32(id);
        w.str(path);
        let (ptype, body) = self.exchange(id, w.finish()).await?;
        match ptype {
            SSH_FXP_ATTRS => parse_attrs(&mut Reader::new(&body)),
            SSH_FXP_STATUS => {
                let (code, msg) = Self::parse_status(&body)?;
                Err(status_err(code, msg))
            }
            other => Err(format!("Unexpected SFTP stat reply ({other}).")),
        }
    }

    async fn close_handle(&mut self, handle: &[u8]) {
        let id = self.alloc_id();
        let mut w = Writer::new(SSH_FXP_CLOSE);
        w.u32(id);
        w.bytes(handle);
        let _ = self.expect_ok(id, w.finish()).await;
    }

    async fn list_dir(&mut self, path: &str) -> Result<RemoteListing, String> {
        let cwd = self.realpath(if path.trim().is_empty() { "." } else { path }).await?;
        let id = self.alloc_id();
        let mut w = Writer::new(SSH_FXP_OPENDIR);
        w.u32(id);
        w.str(&cwd);
        let (ptype, body) = self.exchange(id, w.finish()).await?;
        let dir_handle = match ptype {
            SSH_FXP_HANDLE => Reader::new(&body).bytes()?.to_vec(),
            SSH_FXP_STATUS => {
                let (code, msg) = Self::parse_status(&body)?;
                return Err(status_err(code, msg));
            }
            other => return Err(format!("Unexpected SFTP opendir reply ({other}).")),
        };

        let mut entries = Vec::new();
        loop {
            let rid = self.alloc_id();
            let mut rw = Writer::new(SSH_FXP_READDIR);
            rw.u32(rid);
            rw.bytes(&dir_handle);
            let (pt, bd) = self.exchange(rid, rw.finish()).await?;
            match pt {
                SSH_FXP_NAME => {
                    let mut r = Reader::new(&bd);
                    let count = r.u32()?;
                    for _ in 0..count {
                        let name = r.string()?;
                        let _long = r.string()?;
                        let attrs = parse_attrs(&mut r)?;
                        if name == "." || name == ".." {
                            continue;
                        }
                        let full = join_posix(&cwd, &name);
                        entries.push(RemoteEntry {
                            name,
                            path: full,
                            is_dir: attrs.is_dir(),
                            is_symlink: attrs.is_symlink(),
                            size: attrs.size,
                            modified: attrs.mtime,
                            permissions: attrs.permissions,
                        });
                    }
                }
                SSH_FXP_STATUS => {
                    let (code, msg) = Self::parse_status(&bd)?;
                    if code == SSH_FX_EOF {
                        break;
                    }
                    self.close_handle(&dir_handle).await;
                    return Err(status_err(code, msg));
                }
                other => {
                    self.close_handle(&dir_handle).await;
                    return Err(format!("Unexpected SFTP readdir reply ({other})."));
                }
            }
        }
        self.close_handle(&dir_handle).await;

        // Follow symlinks so clicking a symlinked directory navigates into it.
        for e in &mut entries {
            if e.is_symlink {
                if let Ok(target) = self.stat(&e.path, true).await {
                    e.is_dir = target.is_dir();
                    e.size = target.size;
                }
            }
        }

        entries.sort_by(|a, b| {
            b.is_dir
                .cmp(&a.is_dir)
                .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
        });
        Ok(RemoteListing { cwd, entries })
    }

    async fn mkdir(&mut self, path: &str) -> Result<(), String> {
        let id = self.alloc_id();
        let mut w = Writer::new(SSH_FXP_MKDIR);
        w.u32(id);
        w.str(path);
        w.u32(0); // empty attrs
        self.expect_ok(id, w.finish()).await
    }

    async fn rename(&mut self, from: &str, to: &str) -> Result<(), String> {
        let id = self.alloc_id();
        let mut w = Writer::new(SSH_FXP_RENAME);
        w.u32(id);
        w.str(from);
        w.str(to);
        self.expect_ok(id, w.finish()).await
    }

    async fn remove_file(&mut self, path: &str) -> Result<(), String> {
        let id = self.alloc_id();
        let mut w = Writer::new(SSH_FXP_REMOVE);
        w.u32(id);
        w.str(path);
        self.expect_ok(id, w.finish()).await
    }

    async fn rmdir(&mut self, path: &str) -> Result<(), String> {
        let id = self.alloc_id();
        let mut w = Writer::new(SSH_FXP_RMDIR);
        w.u32(id);
        w.str(path);
        self.expect_ok(id, w.finish()).await
    }

    async fn delete_entry(&mut self, path: &str, is_dir: bool) -> Result<(), String> {
        if !is_dir {
            return self.remove_file(path).await;
        }
        // Try rmdir directly first; if non-empty, remove children iteratively (avoiding async recursion).
        if self.rmdir(path).await.is_ok() {
            return Ok(());
        }
        let mut stack = vec![(path.to_string(), false)];
        while let Some((dir, expanded)) = stack.pop() {
            if expanded {
                self.rmdir(&dir).await?;
                continue;
            }
            let listing = self.list_dir(&dir).await?;
            stack.push((dir, true));
            for entry in listing.entries {
                if entry.is_dir && !entry.is_symlink {
                    stack.push((entry.path, false));
                } else {
                    self.remove_file(&entry.path).await?;
                }
            }
        }
        Ok(())
    }

    async fn open_file(&mut self, path: &str, pflags: u32) -> Result<Vec<u8>, String> {
        let id = self.alloc_id();
        let mut w = Writer::new(SSH_FXP_OPEN);
        w.u32(id);
        w.str(path);
        w.u32(pflags);
        w.u32(0); // empty attrs
        let (ptype, body) = self.exchange(id, w.finish()).await?;
        match ptype {
            SSH_FXP_HANDLE => Ok(Reader::new(&body).bytes()?.to_vec()),
            SSH_FXP_STATUS => {
                let (code, msg) = Self::parse_status(&body)?;
                Err(status_err(code, msg))
            }
            other => Err(format!("Unexpected SFTP open reply ({other}).")),
        }
    }

    async fn write_chunk(&mut self, handle: &[u8], offset: u64, data: &[u8]) -> Result<(), String> {
        let id = self.alloc_id();
        let mut w = Writer::new(SSH_FXP_WRITE);
        w.u32(id);
        w.bytes(handle);
        w.u64(offset);
        w.bytes(data);
        self.expect_ok(id, w.finish()).await
    }

    async fn upload_local_file(
        &mut self,
        local_path: &Path,
        remote_dir: &str,
        transfer_id: &str,
        progress: &ProgressSink,
    ) -> Result<String, String> {
        let file_name = local_path
            .file_name()
            .and_then(|n| n.to_str())
            .ok_or_else(|| "Invalid local file path.".to_string())?;
        let file_name = safe_leaf_name(file_name)?;
        let remote_path = join_posix(remote_dir, file_name);

        let meta = tokio::fs::metadata(local_path)
            .await
            .map_err(|e| format!("Could not read {}: {e}", local_path.display()))?;
        if meta.is_dir() {
            return Err("Select a file to upload (folder uploads are not supported yet).".into());
        }
        let total = meta.len();
        let mut file = tokio::fs::File::open(local_path)
            .await
            .map_err(|e| format!("Could not open {}: {e}", local_path.display()))?;

        let handle = self
            .open_file(&remote_path, SSH_FXF_WRITE | SSH_FXF_CREAT | SSH_FXF_TRUNC)
            .await?;

        let mut buf = vec![0u8; CHUNK_SIZE];
        let mut offset = 0u64;
        progress(TransferProgress {
            transfer_id: transfer_id.into(),
            direction: "upload",
            name: file_name.into(),
            transferred: 0,
            total,
            done: false,
            error: None,
        });

        let result: Result<(), String> = async {
            loop {
                let n = file
                    .read(&mut buf)
                    .await
                    .map_err(|e| format!("Failed reading local file: {e}"))?;
                if n == 0 {
                    break;
                }
                self.write_chunk(&handle, offset, &buf[..n]).await?;
                offset += n as u64;
                progress(TransferProgress {
                    transfer_id: transfer_id.into(),
                    direction: "upload",
                    name: file_name.into(),
                    transferred: offset,
                    total,
                    done: false,
                    error: None,
                });
            }
            Ok(())
        }
        .await;

        self.close_handle(&handle).await;

        match result {
            Ok(()) => {
                progress(TransferProgress {
                    transfer_id: transfer_id.into(),
                    direction: "upload",
                    name: file_name.into(),
                    transferred: offset,
                    total,
                    done: true,
                    error: None,
                });
                Ok(remote_path)
            }
            Err(err) => {
                progress(TransferProgress {
                    transfer_id: transfer_id.into(),
                    direction: "upload",
                    name: file_name.into(),
                    transferred: offset,
                    total,
                    done: true,
                    error: Some(err.clone()),
                });
                Err(err)
            }
        }
    }

    async fn upload_bytes(
        &mut self,
        remote_dir: &str,
        file_name: &str,
        bytes: &[u8],
        transfer_id: &str,
        progress: &ProgressSink,
    ) -> Result<String, String> {
        let leaf = safe_leaf_name(file_name)?;
        let remote_path = join_posix(remote_dir, leaf);
        let total = bytes.len() as u64;
        let handle = self
            .open_file(&remote_path, SSH_FXF_WRITE | SSH_FXF_CREAT | SSH_FXF_TRUNC)
            .await?;

        let mut offset = 0u64;
        progress(TransferProgress {
            transfer_id: transfer_id.into(),
            direction: "upload",
            name: leaf.into(),
            transferred: 0,
            total,
            done: false,
            error: None,
        });

        let result: Result<(), String> = async {
            for chunk in bytes.chunks(CHUNK_SIZE) {
                self.write_chunk(&handle, offset, chunk).await?;
                offset += chunk.len() as u64;
                progress(TransferProgress {
                    transfer_id: transfer_id.into(),
                    direction: "upload",
                    name: leaf.into(),
                    transferred: offset,
                    total,
                    done: false,
                    error: None,
                });
            }
            Ok(())
        }
        .await;

        self.close_handle(&handle).await;

        match result {
            Ok(()) => {
                progress(TransferProgress {
                    transfer_id: transfer_id.into(),
                    direction: "upload",
                    name: leaf.into(),
                    transferred: offset,
                    total,
                    done: true,
                    error: None,
                });
                Ok(remote_path)
            }
            Err(err) => {
                progress(TransferProgress {
                    transfer_id: transfer_id.into(),
                    direction: "upload",
                    name: leaf.into(),
                    transferred: offset,
                    total,
                    done: true,
                    error: Some(err.clone()),
                });
                Err(err)
            }
        }
    }

    async fn download_to_local(
        &mut self,
        remote_path: &str,
        local_dir: &Path,
        transfer_id: &str,
        progress: &ProgressSink,
    ) -> Result<String, String> {
        let raw_name = remote_path
            .rsplit('/')
            .next()
            .ok_or_else(|| "Invalid remote file path.".to_string())?;
        let file_name = safe_leaf_name(raw_name)?;
        let dest_path = local_dir.join(file_name);

        let attrs = self.stat(remote_path, true).await?;
        if attrs.is_dir() {
            return Err("Select a file to download (folder downloads are not supported yet).".into());
        }
        let total = attrs.size;
        let handle = self.open_file(remote_path, SSH_FXF_READ).await?;

        let mut file = tokio::fs::File::create(&dest_path)
            .await
            .map_err(|e| format!("Could not create {}: {e}", dest_path.display()))?;

        let mut offset = 0u64;
        progress(TransferProgress {
            transfer_id: transfer_id.into(),
            direction: "download",
            name: file_name.into(),
            transferred: 0,
            total,
            done: false,
            error: None,
        });

        let result: Result<(), String> = async {
            loop {
                let id = self.alloc_id();
                let mut w = Writer::new(SSH_FXP_READ);
                w.u32(id);
                w.bytes(&handle);
                w.u64(offset);
                w.u32(CHUNK_SIZE as u32);
                let (ptype, body) = self.exchange(id, w.finish()).await?;
                match ptype {
                    SSH_FXP_DATA => {
                        let data = Reader::new(&body).bytes()?;
                        if data.is_empty() {
                            break;
                        }
                        file.write_all(data)
                            .await
                            .map_err(|e| format!("Failed writing local file: {e}"))?;
                        offset += data.len() as u64;
                        progress(TransferProgress {
                            transfer_id: transfer_id.into(),
                            direction: "download",
                            name: file_name.into(),
                            transferred: offset,
                            total: total.max(offset),
                            done: false,
                            error: None,
                        });
                    }
                    SSH_FXP_STATUS => {
                        let (code, msg) = Self::parse_status(&body)?;
                        if code == SSH_FX_EOF {
                            break;
                        }
                        return Err(status_err(code, msg));
                    }
                    other => return Err(format!("Unexpected SFTP read reply ({other}).")),
                }
            }
            file.flush().await.map_err(|e| format!("Failed flushing local file: {e}"))?;
            Ok(())
        }
        .await;

        self.close_handle(&handle).await;

        match result {
            Ok(()) => {
                progress(TransferProgress {
                    transfer_id: transfer_id.into(),
                    direction: "download",
                    name: file_name.into(),
                    transferred: offset,
                    total: total.max(offset),
                    done: true,
                    error: None,
                });
                Ok(dest_path.display().to_string())
            }
            Err(err) => {
                let _ = tokio::fs::remove_file(&dest_path).await;
                progress(TransferProgress {
                    transfer_id: transfer_id.into(),
                    direction: "download",
                    name: file_name.into(),
                    transferred: offset,
                    total,
                    done: true,
                    error: Some(err.clone()),
                });
                Err(err)
            }
        }
    }

    async fn close(self) {
        let _ = self.channel.close().await;
        // Disconnect transport only if no terminal or other SFTP session still shares it.
        if Arc::strong_count(&self.handle) == 1 {
            let _ = self.handle.disconnect(Disconnect::ByApplication, "", "en").await;
        }
    }
}

// ---- SFTP session registry -------------------------------------------------------------------

#[derive(Default)]
pub struct SftpSessions {
    live: StdMutex<HashMap<String, Arc<AsyncMutex<SftpClient>>>>,
    handles: StdMutex<HashMap<String, (String, Arc<Handle<Client>>)>>,
}

impl SftpSessions {
    pub(crate) fn handle_for_host(&self, host_id: &str) -> Option<Arc<Handle<Client>>> {
        let guard = self.handles.lock().unwrap();
        guard
            .values()
            .find(|(hid, _)| hid == host_id)
            .map(|(_, h)| h.clone())
    }

    fn get(&self, id: &str) -> Result<Arc<AsyncMutex<SftpClient>>, String> {
        self.live
            .lock()
            .unwrap()
            .get(id)
            .cloned()
            .ok_or_else(|| "That SFTP session has closed.".into())
    }

    pub async fn open(
        &self,
        ui: Arc<dyn Ui>,
        store: Arc<Store>,
        ssh_sessions: Arc<Sessions>,
        args: SftpConnectArgs,
    ) -> Result<SftpOpened, ConnectError> {
        let host = store
            .host(&args.host_id)
            .ok_or_else(|| ConnectError::new("other", "That host no longer exists."))?;

        // Reuse an already-authenticated terminal session handle when one is open to this host!
        let handle = if let Some(existing) = ssh_sessions.handle_for_host(&host.id) {
            existing
        } else {
            connect_handle(
                ui,
                store,
                ssh_sessions,
                &host,
                AuthCreds {
                    password: args.password.as_deref(),
                    key_pem: args.key_pem.as_deref(),
                    passphrase: args.passphrase.as_deref(),
                    trace: None,
                },
            )
            .await?
        };

        let mut client = SftpClient::start(handle.clone())
            .await
            .map_err(|m| ConnectError::new("other", m))?;
        let cwd = client
            .realpath(".")
            .await
            .map_err(|m| ConnectError::new("other", m))?;

        let id = uuid::Uuid::new_v4().to_string();
        self.handles
            .lock()
            .unwrap()
            .insert(id.clone(), (host.id.clone(), handle));
        self.live
            .lock()
            .unwrap()
            .insert(id.clone(), Arc::new(AsyncMutex::new(client)));

        Ok(SftpOpened { id, host_id: host.id, cwd })
    }

    pub async fn close(&self, id: &str) {
        self.handles.lock().unwrap().remove(id);
        let entry = self.live.lock().unwrap().remove(id);
        if let Some(arc) = entry {
            if let Ok(mutex) = Arc::try_unwrap(arc) {
                mutex.into_inner().close().await;
            }
        }
    }

    pub async fn list(&self, id: &str, path: &str) -> Result<RemoteListing, String> {
        let arc = self.get(id)?;
        let mut client = arc.lock().await;
        client.list_dir(path).await
    }

    pub async fn mkdir(&self, id: &str, path: &str) -> Result<(), String> {
        let arc = self.get(id)?;
        let mut client = arc.lock().await;
        client.mkdir(path).await
    }

    pub async fn rename(&self, id: &str, from: &str, to: &str) -> Result<(), String> {
        let arc = self.get(id)?;
        let mut client = arc.lock().await;
        client.rename(from, to).await
    }

    pub async fn delete(&self, id: &str, path: &str, is_dir: bool) -> Result<(), String> {
        let arc = self.get(id)?;
        let mut client = arc.lock().await;
        client.delete_entry(path, is_dir).await
    }

    pub async fn upload(
        &self,
        id: &str,
        local_path: &str,
        remote_dir: &str,
        transfer_id: &str,
        progress: ProgressSink,
    ) -> Result<String, String> {
        let arc = self.get(id)?;
        let mut client = arc.lock().await;
        client
            .upload_local_file(Path::new(local_path), remote_dir, transfer_id, &progress)
            .await
    }

    pub async fn upload_bytes(
        &self,
        id: &str,
        remote_dir: &str,
        file_name: &str,
        bytes: Vec<u8>,
        transfer_id: &str,
        progress: ProgressSink,
    ) -> Result<String, String> {
        let arc = self.get(id)?;
        let mut client = arc.lock().await;
        client
            .upload_bytes(remote_dir, file_name, &bytes, transfer_id, &progress)
            .await
    }

    pub async fn download(
        &self,
        id: &str,
        remote_path: &str,
        local_dir: &str,
        transfer_id: &str,
        progress: ProgressSink,
    ) -> Result<String, String> {
        let arc = self.get(id)?;
        let mut client = arc.lock().await;
        client
            .download_to_local(remote_path, Path::new(local_dir), transfer_id, &progress)
            .await
    }
}

// ---- local filesystem helpers for the local SFTP pane ----------------------------------------

pub fn local_home_dir() -> String {
    let base = std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from)
        .or_else(|| std::env::current_dir().ok())
        .unwrap_or_else(|| PathBuf::from("."));
    base.display().to_string()
}

pub fn local_list_dir(raw_path: &str) -> Result<LocalListing, String> {
    let target = if raw_path.trim().is_empty() {
        PathBuf::from(local_home_dir())
    } else {
        crate::store::expand_home(raw_path.trim())
    };
    let canonical = std::fs::canonicalize(&target).unwrap_or_else(|_| target.clone());
    let read_dir = std::fs::read_dir(&canonical)
        .map_err(|e| format!("Could not read {}: {e}", canonical.display()))?;

    let mut entries = Vec::new();
    for item in read_dir.flatten() {
        let path = item.path();
        let name = item.file_name().to_string_lossy().into_owned();
        let meta = item.metadata().ok();
        let is_dir = meta.as_ref().map_or(false, |m| m.is_dir());
        let size = if is_dir { 0 } else { meta.as_ref().map_or(0, |m| m.len()) };
        let modified = meta
            .and_then(|m| m.modified().ok())
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_secs());
        entries.push(LocalEntry {
            name,
            path: path.display().to_string(),
            is_dir,
            size,
            modified,
        });
    }

    entries.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });

    // Clean Windows UNC prefix `\\?\` when displaying paths.
    let cwd = clean_display_path(&canonical);
    let parent = canonical.parent().map(clean_display_path);
    Ok(LocalListing { cwd, parent, entries })
}

fn clean_display_path(p: &Path) -> String {
    let s = p.display().to_string();
    #[cfg(windows)]
    if let Some(stripped) = s.strip_prefix(r"\\?\") {
        return stripped.to_string();
    }
    s
}

// ---- end-to-end SFTP tests against an in-process russh SFTP v3 server ------------------------

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ssh::{open as open_ssh, ConnectArgs, HostKeyPrompt};
    use crate::store::{AuthKind, Host};
    use rand_core::OsRng;
    use russh::keys::{Algorithm, PrivateKey};
    use russh::server::{self, Auth, Msg, Server as _, Session as ServerSession};
    use russh::{Channel as ServerChannel, ChannelId, CryptoVec, Pty};
    use std::net::SocketAddr;

    /// Minimal in-process SFTP v3 server backed by a real temporary directory on disk.
    #[derive(Clone)]
    struct TestSftpServer {
        root: PathBuf,
        buf: Arc<StdMutex<HashMap<ChannelId, Vec<u8>>>>,
        handles: Arc<StdMutex<HashMap<String, ServerHandle>>>,
        next_h: Arc<StdMutex<u32>>,
    }

    enum ServerHandle {
        Dir { path: PathBuf, done: bool },
        File { path: PathBuf },
    }

    impl TestSftpServer {
        fn new(root: PathBuf) -> Self {
            Self {
                root,
                buf: Arc::new(StdMutex::new(HashMap::new())),
                handles: Arc::new(StdMutex::new(HashMap::new())),
                next_h: Arc::new(StdMutex::new(1)),
            }
        }

        fn map_path(&self, remote: &str) -> PathBuf {
            if remote == "." || remote == "/" || remote.is_empty() {
                return self.root.clone();
            }
            let rel = remote.trim_start_matches('/');
            self.root.join(rel)
        }

        fn next_handle(&self) -> String {
            let mut n = self.next_h.lock().unwrap();
            let id = format!("h{}", *n);
            *n += 1;
            id
        }

        fn send_status(req_id: u32, code: u32, msg: &str) -> Vec<u8> {
            let mut w = Writer::new(SSH_FXP_STATUS);
            w.u32(req_id);
            w.u32(code);
            w.str(msg);
            w.str("en");
            w.finish()
        }

        fn write_attrs(w: &mut Writer, meta: &std::fs::Metadata) {
            let mode: u32 = if meta.is_dir() { 0o040755 } else { 0o100644 };
            w.u32(ATTR_SIZE | ATTR_PERMISSIONS);
            w.u64(meta.len());
            w.u32(mode);
        }

        fn handle_packet(&self, ptype: u8, body: &[u8]) -> Vec<u8> {
            if ptype == SSH_FXP_INIT {
                let mut w = Writer::new(SSH_FXP_VERSION);
                w.u32(SFTP_VERSION);
                return w.finish();
            }
            let mut r = Reader::new(body);
            let req_id = r.u32().unwrap();
            match ptype {
                SSH_FXP_REALPATH => {
                    let p = r.string().unwrap();
                    let norm = if p == "." || p.is_empty() || p == "/" {
                        "/".to_string()
                    } else if p.starts_with('/') {
                        p
                    } else {
                        format!("/{p}")
                    };
                    let mut w = Writer::new(SSH_FXP_NAME);
                    w.u32(req_id);
                    w.u32(1);
                    w.str(&norm);
                    w.str(&norm);
                    w.u32(0);
                    w.finish()
                }
                SSH_FXP_OPENDIR => {
                    let p = self.map_path(&r.string().unwrap());
                    if !p.is_dir() {
                        return Self::send_status(req_id, 2, "not a directory");
                    }
                    let hid = self.next_handle();
                    self.handles.lock().unwrap().insert(hid.clone(), ServerHandle::Dir { path: p, done: false });
                    let mut w = Writer::new(SSH_FXP_HANDLE);
                    w.u32(req_id);
                    w.str(&hid);
                    w.finish()
                }
                SSH_FXP_READDIR => {
                    let hid = r.string().unwrap();
                    let mut guard = self.handles.lock().unwrap();
                    let Some(ServerHandle::Dir { path, done }) = guard.get_mut(&hid) else {
                        return Self::send_status(req_id, 4, "bad handle");
                    };
                    if *done {
                        return Self::send_status(req_id, SSH_FX_EOF, "");
                    }
                    *done = true;
                    let items: Vec<_> = std::fs::read_dir(&*path).unwrap().flatten().collect();
                    let mut w = Writer::new(SSH_FXP_NAME);
                    w.u32(req_id);
                    w.u32(items.len() as u32);
                    for it in items {
                        let name = it.file_name().to_string_lossy().into_owned();
                        let meta = it.metadata().unwrap();
                        w.str(&name);
                        w.str(&name);
                        Self::write_attrs(&mut w, &meta);
                    }
                    w.finish()
                }
                SSH_FXP_OPEN => {
                    let p = self.map_path(&r.string().unwrap());
                    let pflags = r.u32().unwrap();
                    if pflags & SSH_FXF_TRUNC != 0 {
                        let _ = std::fs::write(&p, b"");
                    } else if pflags & SSH_FXF_CREAT != 0 && !p.exists() {
                        let _ = std::fs::write(&p, b"");
                    }
                    if !p.exists() {
                        return Self::send_status(req_id, 2, "not found");
                    }
                    let hid = self.next_handle();
                    self.handles.lock().unwrap().insert(hid.clone(), ServerHandle::File { path: p });
                    let mut w = Writer::new(SSH_FXP_HANDLE);
                    w.u32(req_id);
                    w.str(&hid);
                    w.finish()
                }
                SSH_FXP_WRITE => {
                    let hid = r.string().unwrap();
                    let offset = r.u64().unwrap();
                    let data = r.bytes().unwrap();
                    let guard = self.handles.lock().unwrap();
                    let Some(ServerHandle::File { path }) = guard.get(&hid) else {
                        return Self::send_status(req_id, 4, "bad handle");
                    };
                    use std::io::{Seek, SeekFrom, Write};
                    let mut f = std::fs::OpenOptions::new().write(true).open(path).unwrap();
                    f.seek(SeekFrom::Start(offset)).unwrap();
                    f.write_all(data).unwrap();
                    Self::send_status(req_id, SSH_FX_OK, "")
                }
                SSH_FXP_READ => {
                    let hid = r.string().unwrap();
                    let offset = r.u64().unwrap();
                    let len = r.u32().unwrap() as usize;
                    let guard = self.handles.lock().unwrap();
                    let Some(ServerHandle::File { path }) = guard.get(&hid) else {
                        return Self::send_status(req_id, 4, "bad handle");
                    };
                    use std::io::{Read, Seek, SeekFrom};
                    let mut f = std::fs::File::open(path).unwrap();
                    f.seek(SeekFrom::Start(offset)).unwrap();
                    let mut chunk = vec![0u8; len];
                    let n = f.read(&mut chunk).unwrap();
                    if n == 0 {
                        return Self::send_status(req_id, SSH_FX_EOF, "");
                    }
                    let mut w = Writer::new(SSH_FXP_DATA);
                    w.u32(req_id);
                    w.bytes(&chunk[..n]);
                    w.finish()
                }
                SSH_FXP_CLOSE => {
                    let hid = r.string().unwrap();
                    self.handles.lock().unwrap().remove(&hid);
                    Self::send_status(req_id, SSH_FX_OK, "")
                }
                SSH_FXP_STAT | SSH_FXP_LSTAT => {
                    let p = self.map_path(&r.string().unwrap());
                    match std::fs::metadata(&p) {
                        Ok(meta) => {
                            let mut w = Writer::new(SSH_FXP_ATTRS);
                            w.u32(req_id);
                            Self::write_attrs(&mut w, &meta);
                            w.finish()
                        }
                        Err(_) => Self::send_status(req_id, 2, "not found"),
                    }
                }
                SSH_FXP_MKDIR => {
                    let p = self.map_path(&r.string().unwrap());
                    match std::fs::create_dir(&p) {
                        Ok(()) => Self::send_status(req_id, SSH_FX_OK, ""),
                        Err(e) => Self::send_status(req_id, 4, &e.to_string()),
                    }
                }
                SSH_FXP_RENAME => {
                    let from = self.map_path(&r.string().unwrap());
                    let to = self.map_path(&r.string().unwrap());
                    match std::fs::rename(&from, &to) {
                        Ok(()) => Self::send_status(req_id, SSH_FX_OK, ""),
                        Err(e) => Self::send_status(req_id, 4, &e.to_string()),
                    }
                }
                SSH_FXP_REMOVE => {
                    let p = self.map_path(&r.string().unwrap());
                    match std::fs::remove_file(&p) {
                        Ok(()) => Self::send_status(req_id, SSH_FX_OK, ""),
                        Err(e) => Self::send_status(req_id, 4, &e.to_string()),
                    }
                }
                SSH_FXP_RMDIR => {
                    let p = self.map_path(&r.string().unwrap());
                    match std::fs::remove_dir(&p) {
                        Ok(()) => Self::send_status(req_id, SSH_FX_OK, ""),
                        Err(e) => Self::send_status(req_id, 4, &e.to_string()),
                    }
                }
                _ => Self::send_status(req_id, 8, "unsupported"),
            }
        }
    }

    impl server::Server for TestSftpServer {
        type Handler = Self;
        fn new_client(&mut self, _: Option<SocketAddr>) -> Self {
            self.clone()
        }
    }

    impl server::Handler for TestSftpServer {
        type Error = russh::Error;

        async fn auth_password(&mut self, user: &str, password: &str) -> Result<Auth, Self::Error> {
            if user == "tester" && password == "pw-ok" {
                Ok(Auth::Accept)
            } else {
                Ok(Auth::Reject { proceed_with_methods: None, partial_success: false })
            }
        }

        async fn channel_open_session(&mut self, _c: ServerChannel<Msg>, _s: &mut ServerSession) -> Result<bool, Self::Error> {
            Ok(true)
        }

        async fn pty_request(&mut self, ch: ChannelId, _: &str, _: u32, _: u32, _: u32, _: u32, _: &[(Pty, u32)], s: &mut ServerSession) -> Result<(), Self::Error> {
            s.channel_success(ch)?;
            Ok(())
        }

        async fn shell_request(&mut self, ch: ChannelId, s: &mut ServerSession) -> Result<(), Self::Error> {
            s.channel_success(ch)?;
            s.data(ch, CryptoVec::from_slice(b"ok\r\n"))?;
            Ok(())
        }

        async fn subsystem_request(&mut self, ch: ChannelId, name: &str, s: &mut ServerSession) -> Result<(), Self::Error> {
            if name == "sftp" {
                self.buf.lock().unwrap().insert(ch, Vec::new());
                s.channel_success(ch)?;
            } else {
                s.channel_failure(ch)?;
            }
            Ok(())
        }

        async fn data(&mut self, ch: ChannelId, data: &[u8], s: &mut ServerSession) -> Result<(), Self::Error> {
            let mut out = Vec::new();
            {
                let mut map = self.buf.lock().unwrap();
                if let Some(b) = map.get_mut(&ch) {
                    b.extend_from_slice(data);
                    while b.len() >= 4 {
                        let len = u32::from_be_bytes([b[0], b[1], b[2], b[3]]) as usize;
                        if b.len() < 4 + len {
                            break;
                        }
                        let pkt: Vec<u8> = b.drain(..4 + len).collect();
                        let reply = self.handle_packet(pkt[4], &pkt[5..]);
                        out.push(reply);
                    }
                }
            }
            for reply in out {
                s.data(ch, CryptoVec::from_slice(&reply))?;
            }
            Ok(())
        }
    }

    struct AutoTrustUi(Arc<Sessions>);
    impl Ui for AutoTrustUi {
        fn ask_host_key(&self, prompt: HostKeyPrompt) {
            let sessions = self.0.clone();
            tokio::spawn(async move { sessions.answer_host_key(&prompt.request_id, true) });
        }
        fn closed(&self, _: String, _: Option<String>) {}
    }

    #[tokio::test]
    async fn sftp_roundtrip_and_handle_reuse_over_real_ssh() {
        let base = std::env::temp_dir().join(format!("vpsgui-sftp-test-{}", uuid::Uuid::new_v4()));
        let store_dir = base.join("store");
        let remote_root = base.join("remote");
        let local_dir = base.join("local");
        std::fs::create_dir_all(&remote_root).unwrap();
        std::fs::create_dir_all(&local_dir).unwrap();

        let store = Arc::new(Store::new(&store_dir).unwrap());
        let ssh_sessions = Arc::new(Sessions::default());
        let sftp_sessions = Arc::new(SftpSessions::default());
        let ui = Arc::new(AutoTrustUi(ssh_sessions.clone()));

        let mut config = server::Config::default();
        config.keys.push(PrivateKey::random(&mut OsRng, Algorithm::Ed25519).unwrap());
        config.inactivity_timeout = None;
        let config = Arc::new(config);
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let mut srv = TestSftpServer::new(remote_root.clone());
        tokio::spawn(async move {
            loop {
                let Ok((sock, peer)) = listener.accept().await else { return };
                let handler = srv.new_client(Some(peer));
                let cfg = config.clone();
                tokio::spawn(async move {
                    if let Ok(run) = server::run_stream(cfg, sock, handler).await {
                        let _ = run.await;
                    }
                });
            }
        });

        let host = store
            .save_host(Host {
                id: String::new(),
                name: "sftp-box".into(),
                host: "127.0.0.1".into(),
                port,
                username: "tester".into(),
                auth: AuthKind::Password,
                key_path: None,
                last_connected: None,
                ..Default::default()
            })
            .unwrap();

        // 1. Open terminal session first, then open SFTP WITHOUT passing a password (reuses SSH handle!).
        let term_id = open_ssh(
            ui.clone(),
            store.clone(),
            ssh_sessions.clone(),
            ConnectArgs {
                host_id: host.id.clone(),
                password: Some("pw-ok".into()),
                key_pem: None,
                passphrase: None,
                cols: 80,
                rows: 24,
                trace_id: None,
                reuse: false,
            },
            Box::new(|_| true),
        )
        .await
        .map_err(|e| e.message)
        .unwrap();

        let opened = sftp_sessions
            .open(
                ui.clone(),
                store.clone(),
                ssh_sessions.clone(),
                SftpConnectArgs {
                    host_id: host.id.clone(),
                    password: None, // proves SFTP reused the authenticated terminal handle!
                    key_pem: None,
                    passphrase: None,
                },
            )
            .await
            .map_err(|e| e.message)
            .unwrap();
        assert_eq!(opened.cwd, "/");

        // 2. Create directory, upload multi-chunk file (> 96 KiB), verify listing, rename, download, compare bytes, delete.
        sftp_sessions.mkdir(&opened.id, "/uploads").await.unwrap();
        let payload: Vec<u8> = (0..(100 * 1024)).map(|i| (i % 251) as u8).collect();
        let src_file = local_dir.join("big.bin");
        std::fs::write(&src_file, &payload).unwrap();

        let events = Arc::new(StdMutex::new(Vec::<TransferProgress>::new()));
        let ev_clone = events.clone();
        let sink: ProgressSink = Arc::new(move |p| ev_clone.lock().unwrap().push(p));

        let uploaded = sftp_sessions
            .upload(&opened.id, &src_file.display().to_string(), "/uploads", "t-up", sink.clone())
            .await
            .unwrap();
        assert_eq!(uploaded, "/uploads/big.bin");
        assert!(events.lock().unwrap().last().unwrap().done);

        let listing = sftp_sessions.list(&opened.id, "/uploads").await.unwrap();
        assert_eq!(listing.entries.len(), 1);
        assert_eq!(listing.entries[0].name, "big.bin");
        assert_eq!(listing.entries[0].size, payload.len() as u64);

        sftp_sessions.rename(&opened.id, "/uploads/big.bin", "/uploads/renamed.bin").await.unwrap();

        let dl_dir = base.join("downloads");
        std::fs::create_dir_all(&dl_dir).unwrap();
        let saved_to = sftp_sessions
            .download(&opened.id, "/uploads/renamed.bin", &dl_dir.display().to_string(), "t-dl", sink)
            .await
            .unwrap();
        assert_eq!(std::fs::read(&saved_to).unwrap(), payload);

        // Recursive non-empty directory delete.
        sftp_sessions.delete(&opened.id, "/uploads", true).await.unwrap();
        assert!(sftp_sessions.list(&opened.id, "/").await.unwrap().entries.is_empty());

        sftp_sessions.close(&opened.id).await;
        ssh_sessions.close(&term_id);
        let _ = std::fs::remove_dir_all(&base);
    }
}
