//! Native OS file-open dialog for selecting SSH private key files, restricted strictly to supported
//! SSH private key extensions (`.pem`, `.key`, `.ppk`, `.openssh`, `.pk8`, plus standard OpenSSH
//! `id_*` private keys). Uses native Win32 `GetOpenFileNameW` on Windows, `osascript` on macOS,
//! and `zenity`/`kdialog` on Linux — zero extra crates required.

use std::path::{Path, PathBuf};

/// Supported SSH private key extensions (lowercase, without leading dot).
pub const SUPPORTED_KEY_EXTENSIONS: &[&str] = &["pem", "key", "ppk", "openssh", "pk8"];

/// Standard extensionless OpenSSH private key base names.
const STANDARD_KEY_NAMES: &[&str] = &[
    "id_ed25519",
    "id_ed25519_sk",
    "id_ecdsa",
    "id_ecdsa_sk",
    "id_rsa",
    "id_dsa",
];

/// Validate that a path has a supported SSH private key extension (or is an extensionless OpenSSH key).
/// When `strict_picker` is true (used by "Add from File"), extensionless files must match standard
/// OpenSSH private key naming (`id_*` or `*_key` / `*_ed25519` / `*_rsa` / `*_ecdsa`).
pub fn validate_supported_key_path(path: &Path, strict_picker: bool) -> Result<(), String> {
    let file_name = path
        .file_name()
        .and_then(|s| s.to_str())
        .ok_or_else(|| "Select a valid SSH private key file.".to_string())?;

    if file_name.trim().is_empty() {
        return Err("Select a valid SSH private key file.".into());
    }

    if let Some(ext) = path.extension().and_then(|e| e.to_str()) {
        let lower = ext.to_ascii_lowercase();
        if lower == "pub" {
            return Err(
                "That is a public key (.pub). Select the private key file (.pem, .key, .ppk, .openssh, .pk8, or id_ed25519 / id_rsa) instead."
                    .into(),
            );
        }
        if SUPPORTED_KEY_EXTENSIONS.contains(&lower.as_str()) {
            return Ok(());
        }
        return Err(format!(
            "Unsupported file extension '.{ext}'. Only SSH private key files (.pem, .key, .ppk, .openssh, .pk8, or id_ed25519 / id_ecdsa / id_rsa) are allowed."
        ));
    }

    // Extensionless file (common in ~/.ssh on Linux/macOS/Windows OpenSSH).
    if strict_picker {
        let lower_name = file_name.to_ascii_lowercase();
        let looks_like_ssh = STANDARD_KEY_NAMES.contains(&lower_name.as_str())
            || lower_name.starts_with("id_")
            || lower_name.ends_with("_ed25519")
            || lower_name.ends_with("_ecdsa")
            || lower_name.ends_with("_rsa")
            || lower_name.ends_with("_key");
        if !looks_like_ssh {
            return Err(
                "Unsupported file type. Select an SSH private key with a supported extension (.pem, .key, .ppk, .openssh, .pk8) or standard id_ed25519 / id_rsa name."
                    .into(),
            );
        }
    }

    Ok(())
}

fn default_ssh_dir() -> Option<PathBuf> {
    let home = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME"))?;
    let ssh = PathBuf::from(&home).join(".ssh");
    if ssh.is_dir() {
        Some(ssh)
    } else {
        let h = PathBuf::from(home);
        h.is_dir().then_some(h)
    }
}

/// Open the native OS file explorer restricted to supported SSH private key extensions.
/// Returns `Ok(None)` when the user cancels the dialog.
pub fn pick_ssh_key_file() -> Result<Option<String>, String> {
    let picked = os_pick(default_ssh_dir().as_deref())?;
    if let Some(ref p) = picked {
        validate_supported_key_path(Path::new(p), true)?;
    }
    Ok(picked)
}

#[cfg(target_os = "windows")]
fn os_pick(initial_dir: Option<&Path>) -> Result<Option<String>, String> {
    use std::ffi::OsString;
    use std::os::windows::ffi::{OsStrExt, OsStringExt};

    const OFN_HIDEREADONLY: u32 = 0x0000_0004;
    const OFN_NOCHANGEDIR: u32 = 0x0000_0008;
    const OFN_PATHMUSTEXIST: u32 = 0x0000_0800;
    const OFN_FILEMUSTEXIST: u32 = 0x0000_1000;
    const OFN_EXPLORER: u32 = 0x0008_0000;
    const OFN_DONTADDTORECENT: u32 = 0x0200_0000;

    #[repr(C)]
    struct OpenFileNameW {
        l_struct_size: u32,
        hwnd_owner: isize,
        h_instance: isize,
        lpstr_filter: *const u16,
        lpstr_custom_filter: *mut u16,
        n_max_cust_filter: u32,
        n_filter_index: u32,
        lpstr_file: *mut u16,
        n_max_file: u32,
        lpstr_file_title: *mut u16,
        n_max_file_title: u32,
        lpstr_initial_dir: *const u16,
        lpstr_title: *const u16,
        flags: u32,
        n_file_offset: u16,
        n_file_extension: u16,
        lpstr_def_ext: *const u16,
        l_cust_data: isize,
        lpfn_hook: usize,
        lp_template_name: *const u16,
        pv_reserved: *mut core::ffi::c_void,
        dw_reserved: u32,
        flags_ex: u32,
    }

    #[link(name = "comdlg32")]
    extern "system" {
        fn GetOpenFileNameW(lpofn: *mut OpenFileNameW) -> i32;
    }

    #[link(name = "user32")]
    extern "system" {
        fn GetForegroundWindow() -> isize;
    }

    fn wide_nul(s: &str) -> Vec<u16> {
        let mut v: Vec<u16> = s.encode_utf16().collect();
        v.push(0);
        v
    }

    // Double-NUL terminated filter pairs — strictly supported SSH key files only (no *.* wildcard).
    let filter_raw = concat!(
        "Supported SSH Private Keys (*.pem; *.key; *.ppk; *.openssh; *.pk8; id_*)\0",
        "*.pem;*.key;*.ppk;*.openssh;*.pk8;id_ed25519;id_ed25519_sk;id_ecdsa;id_ecdsa_sk;id_rsa;id_dsa\0",
        "PEM / OpenSSH Key (*.pem; *.key; *.openssh; *.pk8)\0",
        "*.pem;*.key;*.openssh;*.pk8\0",
        "PuTTY Private Key (*.ppk)\0",
        "*.ppk\0",
        "\0"
    );
    let filter: Vec<u16> = filter_raw.encode_utf16().collect();
    let title = wide_nul("Select SSH Private Key");
    let init_dir: Option<Vec<u16>> = initial_dir.map(|p| {
        let mut v: Vec<u16> = p.as_os_str().encode_wide().collect();
        v.push(0);
        v
    });

    let mut file_buf = vec![0u16; 4096];

    // SAFETY: `OpenFileNameW` matches the Win32 `OPENFILENAMEW` ABI layout and all pointed buffers
    // outlive the blocking `GetOpenFileNameW` call on this thread.
    let ok = unsafe {
        let mut ofn = OpenFileNameW {
            l_struct_size: core::mem::size_of::<OpenFileNameW>() as u32,
            hwnd_owner: GetForegroundWindow(),
            h_instance: 0,
            lpstr_filter: filter.as_ptr(),
            lpstr_custom_filter: core::ptr::null_mut(),
            n_max_cust_filter: 0,
            n_filter_index: 1,
            lpstr_file: file_buf.as_mut_ptr(),
            n_max_file: file_buf.len() as u32,
            lpstr_file_title: core::ptr::null_mut(),
            n_max_file_title: 0,
            lpstr_initial_dir: init_dir.as_ref().map_or(core::ptr::null(), |v| v.as_ptr()),
            lpstr_title: title.as_ptr(),
            flags: OFN_EXPLORER
                | OFN_FILEMUSTEXIST
                | OFN_PATHMUSTEXIST
                | OFN_NOCHANGEDIR
                | OFN_HIDEREADONLY
                | OFN_DONTADDTORECENT,
            n_file_offset: 0,
            n_file_extension: 0,
            lpstr_def_ext: core::ptr::null(),
            l_cust_data: 0,
            lpfn_hook: 0,
            lp_template_name: core::ptr::null(),
            pv_reserved: core::ptr::null_mut(),
            dw_reserved: 0,
            flags_ex: 0,
        };
        GetOpenFileNameW(&mut ofn) != 0
    };

    if !ok {
        return Ok(None);
    }

    let len = file_buf.iter().position(|&c| c == 0).unwrap_or(file_buf.len());
    if len == 0 {
        return Ok(None);
    }
    let path = OsString::from_wide(&file_buf[..len]).to_string_lossy().into_owned();
    Ok(Some(path))
}

#[cfg(target_os = "macos")]
fn os_pick(_initial_dir: Option<&Path>) -> Result<Option<String>, String> {
    let script = r#"POSIX path of (choose file with prompt "Select SSH Private Key (.pem, .key, .ppk, .openssh, .pk8, id_ed25519)")"#;
    let out = std::process::Command::new("osascript")
        .arg("-e")
        .arg(script)
        .output()
        .map_err(|e| format!("Could not open macOS file dialog: {e}"))?;
    if !out.status.success() {
        return Ok(None);
    }
    let picked = String::from_utf8_lossy(&out.stdout).trim().to_string();
    Ok((!picked.is_empty()).then_some(picked))
}

#[cfg(all(unix, not(target_os = "macos"), not(target_os = "android"), not(target_os = "ios")))]
fn os_pick(initial_dir: Option<&Path>) -> Result<Option<String>, String> {
    let mut zenity = std::process::Command::new("zenity");
    zenity
        .arg("--file-selection")
        .arg("--title=Select SSH Private Key")
        .arg("--file-filter=SSH Private Keys | *.pem *.key *.ppk *.openssh *.pk8 id_ed25519 id_ed25519_sk id_ecdsa id_ecdsa_sk id_rsa id_dsa");
    if let Some(dir) = initial_dir {
        zenity.arg(format!("--filename={}/", dir.display()));
    }
    if let Ok(out) = zenity.output() {
        if out.status.success() {
            let p = String::from_utf8_lossy(&out.stdout).trim().to_string();
            return Ok((!p.is_empty()).then_some(p));
        }
        return Ok(None);
    }

    let mut kdialog = std::process::Command::new("kdialog");
    kdialog
        .arg("--getopenfilename")
        .arg(initial_dir.map(|d| d.display().to_string()).unwrap_or_else(|| ".".into()))
        .arg("*.pem *.key *.ppk *.openssh *.pk8 id_ed25519 id_ecdsa id_rsa | SSH Private Keys");
    if let Ok(out) = kdialog.output() {
        if out.status.success() {
            let p = String::from_utf8_lossy(&out.stdout).trim().to_string();
            return Ok((!p.is_empty()).then_some(p));
        }
        return Ok(None);
    }

    Err("Install zenity or kdialog to use the system file picker, or paste the key directly.".into())
}

#[cfg(any(target_os = "android", target_os = "ios"))]
fn os_pick(_initial_dir: Option<&Path>) -> Result<Option<String>, String> {
    Err("MOBILE_PICKER".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_supported_extensions_and_rejects_unsupported_ones() {
        for ok in [
            "server.pem",
            "prod.KEY",
            "putty.ppk",
            "aws.openssh",
            "cloud.pk8",
            "~/.ssh/id_ed25519",
            "/home/me/.ssh/id_rsa",
            "work_ed25519",
        ] {
            assert!(
                validate_supported_key_path(Path::new(ok), true).is_ok(),
                "expected {ok} to be accepted"
            );
        }

        for bad in [
            "id_ed25519.pub",
            "notes.txt",
            "installer.exe",
            "archive.zip",
            "photo.png",
            "config.json",
            "randomfile",
        ] {
            assert!(
                validate_supported_key_path(Path::new(bad), true).is_err(),
                "expected {bad} to be rejected in strict picker mode"
            );
        }

        // Non-strict path mode still rejects wrong extensions (.pub, .txt, .exe) while allowing
        // custom extensionless Unix key filenames.
        assert!(validate_supported_key_path(Path::new("external_ecdsa"), false).is_ok());
        assert!(validate_supported_key_path(Path::new("id_ed25519.pub"), false).is_err());
        assert!(validate_supported_key_path(Path::new("script.sh"), false).is_err());
    }
}
