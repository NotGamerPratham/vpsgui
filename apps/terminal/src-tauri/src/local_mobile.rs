//! Phones have no local shell and no serial port: the same surface as `local.rs`, always unavailable.

use std::sync::Arc;

use serde::{Deserialize, Serialize};

pub type Sink = Box<dyn Fn(Vec<u8>) -> bool + Send + Sync>;
pub type OnEnd = Arc<dyn Fn(String, Option<String>) + Send + Sync>;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShellInfo {
    pub id: String,
    pub name: String,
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
    #[serde(default)]
    pub data_bits: u8,
    #[serde(default)]
    pub stop_bits: u8,
    #[serde(default)]
    pub parity: String,
    #[serde(default)]
    pub flow: String,
}

#[derive(Default)]
pub struct LocalSessions;

const NO: &str = "Local terminals and serial ports are available on the desktop app only.";

impl LocalSessions {
    pub fn has(&self, _id: &str) -> bool {
        false
    }
    pub fn open_shell(&self, _shell: &str, _cols: u16, _rows: u16, _sink: Sink, _on_end: OnEnd) -> Result<String, String> {
        Err(NO.into())
    }
    pub fn open_serial(&self, _args: &SerialArgs, _sink: Sink, _on_end: OnEnd) -> Result<String, String> {
        Err(NO.into())
    }
    pub fn write(&self, _id: &str, _data: &[u8]) -> Result<(), String> {
        Err(NO.into())
    }
    pub fn resize(&self, _id: &str, _cols: u16, _rows: u16) -> Result<(), String> {
        Ok(())
    }
    pub fn close(&self, _id: &str) {}
}

pub fn shells() -> Vec<ShellInfo> {
    Vec::new()
}

pub fn serial_ports() -> Result<Vec<PortInfo>, String> {
    Err(NO.into())
}
