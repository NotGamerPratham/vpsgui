//! Keeps the computer awake while scheduled commands are waiting to run, and remembers that they
//! are, so closing the window can ask first.
//!
//! Each platform's own mechanism, no extra crates:
//!   Windows  SetThreadExecutionState on a thread that holds the request until it is released
//!   macOS    `caffeinate -i -w <this process>`, which also ends by itself if the app dies
//!   Linux    `systemd-inhibit --what=sleep:idle ... sleep infinity`
//! Only system sleep is held off. The screen may still turn off and lock as usual.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

#[derive(Default)]
pub struct Awake {
    held: Mutex<Option<Hold>>,
    /// True while schedules are pending: the window asks before closing.
    pending: AtomicBool,
}

enum Hold {
    #[cfg(target_os = "windows")]
    Thread(std::sync::mpsc::Sender<()>),
    #[allow(dead_code)]
    Child(std::process::Child),
}

impl Hold {
    fn release(self) {
        match self {
            #[cfg(target_os = "windows")]
            Hold::Thread(tx) => {
                let _ = tx.send(());
            }
            Hold::Child(mut child) => {
                let _ = child.kill();
                let _ = child.wait();
            }
        }
    }
}

impl Awake {
    pub fn pending(&self) -> bool {
        self.pending.load(Ordering::Acquire)
    }

    /// Hold (`true`) or release (`false`) the sleep block. Holding twice keeps one block.
    /// The close guard is set either way, so a platform without a sleep block still asks first.
    pub fn set(&self, on: bool) -> Result<(), String> {
        self.pending.store(on, Ordering::Release);
        let mut held = self.held.lock().unwrap_or_else(|p| p.into_inner());
        if !on {
            if let Some(h) = held.take() {
                h.release();
            }
            return Ok(());
        }
        if held.is_some() {
            return Ok(());
        }
        *held = Some(hold()?);
        Ok(())
    }
}

impl Drop for Awake {
    fn drop(&mut self) {
        if let Some(h) = self.held.get_mut().ok().and_then(Option::take) {
            h.release();
        }
    }
}

#[cfg(target_os = "windows")]
fn hold() -> Result<Hold, String> {
    #[link(name = "kernel32")]
    extern "system" {
        fn SetThreadExecutionState(flags: u32) -> u32;
    }
    const ES_CONTINUOUS: u32 = 0x8000_0000;
    const ES_SYSTEM_REQUIRED: u32 = 0x0000_0001;

    // The request belongs to the thread that made it, so one thread makes it and waits.
    let (tx, rx) = std::sync::mpsc::channel::<()>();
    let (ready_tx, ready_rx) = std::sync::mpsc::channel::<bool>();
    std::thread::Builder::new()
        .name("keep-awake".into())
        .spawn(move || {
            let ok = unsafe { SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED) } != 0;
            let _ = ready_tx.send(ok);
            let _ = rx.recv();
            unsafe { SetThreadExecutionState(ES_CONTINUOUS) };
        })
        .map_err(|e| format!("Could not keep the computer awake ({e})."))?;
    match ready_rx.recv() {
        Ok(true) => Ok(Hold::Thread(tx)),
        _ => Err("Windows refused to keep the computer awake.".into()),
    }
}

#[cfg(target_os = "macos")]
fn hold() -> Result<Hold, String> {
    std::process::Command::new("caffeinate")
        .args(["-i", "-w", &std::process::id().to_string()])
        .spawn()
        .map(Hold::Child)
        .map_err(|e| format!("Could not start caffeinate to keep the Mac awake ({e})."))
}

#[cfg(all(unix, not(target_os = "macos"), not(target_os = "android"), not(target_os = "ios")))]
fn hold() -> Result<Hold, String> {
    std::process::Command::new("systemd-inhibit")
        .args([
            "--what=sleep:idle",
            "--who=VPSGUI Terminal",
            "--why=Scheduled commands are waiting to run",
            "--mode=block",
            "sleep",
            "infinity",
        ])
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()
        .map(Hold::Child)
        .map_err(|e| format!("Could not keep the computer awake: systemd-inhibit is not available ({e})."))
}

#[cfg(any(target_os = "android", target_os = "ios"))]
fn hold() -> Result<Hold, String> {
    Err("This device decides when to sleep: keep the app open and the screen on for schedules to run.".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_close_guard_follows_the_schedules_even_where_sleep_cannot_be_held() {
        let a = Awake::default();
        assert!(!a.pending());
        let _ = a.set(true); // may fail on a build machine without a sleep service; the guard still holds
        assert!(a.pending());
        let _ = a.set(true);
        assert!(a.pending());
        a.set(false).unwrap();
        assert!(!a.pending());
        assert!(a.held.lock().unwrap().is_none());
    }
}
