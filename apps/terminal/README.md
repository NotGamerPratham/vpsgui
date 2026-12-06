# VPSGUI Terminal

A small SSH terminal for your servers. One app for Windows, macOS, Linux, Android and iOS.

- **Rust core.** The SSH connection, host-key trust and storage are Rust ([russh](https://github.com/Eugeny/russh), [Tauri 2](https://tauri.app)). The window is a thin terminal ([xterm.js](https://xtermjs.org)) that draws what arrives and sends what you type.
- **Light.** It uses the system web view instead of bundling a browser, ships no framework, and keeps memory bounded (below). Measured on Windows 11, idle with a session open: the release executable is 4.7 MB, the Rust core holds about 5 MB, and the whole app including the system web view is about 225 MB of private memory (the web view is nearly all of it). It is built for small devices; it has not yet been run on a 1 GB phone, so that number is still to be measured.
- **Quiet.** A black terminal, a dual-pane SFTP browser, and one panel: Hosts, Keychain, Snippets, History, Themes.

## What it does

| | |
|---|---|
| **Hosts** | Save servers; connect with a password or a private key from disk or the Keychain. |
| **SFTP** | Dual-pane Local and Remote file browser over SSH (reusing an open terminal session when available), with upload/download progress, drag-and-drop uploads, mkdir, rename, and delete. |
| **Keychain** | Add existing SSH keys by path, import PEM keys, or generate new Ed25519, ECDSA (P-256 / P-384), and RSA keypairs with optional passphrases; copy OpenSSH public keys and `authorized_keys` snippets. |
| **Snippets** | Save commands. Click one to type it into the prompt (you press Enter); the play button also presses Enter. |
| **History** | Servers you connected to recently. |
| **Themes** | Obsidian (default), Dracula, Solarized Dark, Nord, Paper. Every theme meets WCAG AA contrast. |
| **Sessions** | Several at once; the tab strip appears with the second. |
| **Connection log** | Every step of a connection (name lookup, each address tried, handshake, server key, sign-in, shell) is written into the tab as it happens, with timings. A failure shows what went wrong, what to check, and Retry / Copy details / Close. |
| **Schedules** | Run a command in a tab later, once or on repeat. The computer is kept from sleeping while any wait; closing the tab or the app asks first, because both cancel them. |
| **Install VPSGUI** | One button types the VPSGUI installer into the connected host's shell, after showing the exact command. The installer itself asks before it changes anything. |
| **Shortcuts** | Ctrl+Shift+T new, Ctrl+Shift+W close, Ctrl+Tab / Alt+1-9 switch, Ctrl+Shift+C / V copy and paste, Ctrl+Shift+S schedule, Ctrl+/ for the full list (Cmd on a Mac). None takes a key the shell uses. |
| **Host options** | Jump host (ssh -J, chains of up to three), SOCKS5 or HTTP CONNECT proxy for the first hop, OpenSSH user certificates, agent forwarding, a startup snippet, environment variables, and a UTF-8 locale. Proxies that need a password, FIDO2/security keys, passkeys and Mosh are not supported. |
| **Phones** | A key row (Esc, Tab, Ctrl, arrows, `| / - ~ $`) above the keyboard, and the panel becomes a bottom sheet. |

## Security

- **Host keys are verified by you.** The first time you connect to a server you see its SHA-256 fingerprint and must trust it. A server whose key **changes** is refused outright, with the old and new fingerprints shown; you can forget the old key deliberately. Nothing connects through a changed key on its own.
- **No password is ever stored.** Passwords and key passphrases are asked for at connect time and held in memory only while signing in. A private key is remembered by its *path*, never copied; a pasted key (phones have no file to point at) is used for that connection only.
- **The window can do almost nothing.** Its permission set is `core:default`: call the app's own commands and listen for its events. No file system, shell or network plugin, and a strict content-security policy.
- What is saved (hosts, snippets, theme, trusted keys) is plain JSON in the app's data folder, written atomically so a crash cannot lose it.

## Built to be small

- **Output is flow-controlled.** The core stops reading from the server once 256 KiB of output is waiting to be drawn, and resumes as the window catches up. `cat` on a huge file cannot fill a small device's memory. This is tested.
- **Output is binary end to end** (an `ArrayBuffer` straight from Rust to the terminal, no JSON or base64) and drawn once per frame.
- **Scrollback is bounded:** 5,000 lines, 1,000 on a device with 2 GB of RAM or fewer or two or fewer cores.
- **The GPU renderer is optional.** It loads only on devices that can afford its texture memory; smaller ones use the default renderer.
- **Animation is transform and opacity only** (composited, no layout), and it turns off for `prefers-reduced-motion` and on small devices.
- **Release builds are size-optimised** (`opt-level = "s"`, LTO, stripped, abort on panic), and the SSH crypto uses `ring`, not a C toolchain.

## Develop

Needs [Rust](https://rustup.rs), [Bun](https://bun.sh) (or Node 20+), and your platform's [Tauri prerequisites](https://tauri.app/start/prerequisites/).

```bash
bun install
bun run tauri dev      # the app, with hot reload
bun run dev            # just the interface in a browser, against a small fake backend
bun run test           # interface tests
(cd src-tauri && cargo test)   # storage and SSH tests (an in-process SSH server)
```

## Build

```bash
bun run tauri build              # installer for the system you are on
```

| Target | Command | Needs |
|---|---|---|
| Windows | `bun run tauri build` | Visual Studio Build Tools (C++), WebView2 (built in on Windows 11) |
| macOS | `bun run tauri build` | Xcode command line tools |
| Linux | `bun run tauri build` | `libwebkit2gtk-4.1-dev`, `libgtk-3-dev`, `librsvg2-dev` |
| Android | `bun run tauri android init` then `bun run tauri android build` | Android Studio, NDK, JDK 17 |
| iOS | `bun run tauri ios init` then `bun run tauri ios build` | A Mac with Xcode and an Apple Developer account |

CI (`.github/workflows/terminal-app.yml`) tests every change and builds the desktop installers and an Android APK when a `terminal-v*` tag is pushed. Android release signing and the whole of iOS need credentials that belong to the publisher; they are not in the repository.

## Layout

```
src/            the interface (TypeScript, no framework)
src-tauri/src/
  store.rs      hosts, keychain metadata & managed key files, snippets, theme, trusted host keys
  ssh.rs        sessions, host-key verification, flow control (+ end-to-end tests)
  sftp.rs       SFTP v3 file transfer client, handle reuse, local browsing (+ end-to-end tests)
  lib.rs        the commands the window may call
```
