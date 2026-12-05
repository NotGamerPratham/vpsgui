# VPSGUI Terminal

A small SSH terminal for your servers. One app for Windows, macOS, Linux, Android and iOS. It lives in
[`apps/terminal`](https://github.com/NotGamerPratham/vpsgui/tree/main/apps/terminal).

It is a separate thing from the console's terminal. The console runs commands **through the agent over
HTTP** (no interactive programs, no SSH). VPSGUI Terminal is a **real SSH client**, so it works with any
server that runs `sshd`; the server does not need VPSGUI on it.

## What it looks like

A black terminal and one side panel with four tabs:

| Tab | What it does |
|---|---|
| **Hosts** | Saved servers. Click one to connect. Add, edit and delete; search with the magnifier. |
| **Snippets** | Saved commands. Click a row to type the command into the prompt so you can read it; the play button types it and presses Enter. |
| **History** | Servers you connected to recently, newest first. |
| **Themes** | Obsidian (default), Dracula, Solarized Dark, Nord, Paper. Every theme meets WCAG AA contrast. |

With two or more sessions open a tab strip appears. On a phone the panel is a bottom sheet (open it
with the button at the top right) and a key row sits above the keyboard: Esc, Tab, Ctrl (sticky), the
arrow keys, and `| / - ~ $`.

## Connecting

1. **Hosts → New Host.** Enter the address, port, user, and how you sign in: password, or a private key.
2. Click the host. A password host asks for the password each time; a key host uses the key file whose
   path you saved, or asks you to paste one.
3. **The first time**, you see the server's key type and SHA-256 fingerprint. Check it against the
   server before you trust it:

   ```bash
   ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub
   ```

4. If the key ever **changes**, the app refuses to connect and shows the old and new fingerprints. A
   rebuilt server is the usual reason; someone intercepting the connection is the one that matters.
   Only choose *Forget the old key* if you know the server was reinstalled.

## Security

- **You verify the server**, once, and the app holds the trust from then on. A changed key is never
  accepted on its own.
- **No password is stored.** Passwords and key passphrases are asked for at connect time and held in
  memory only while signing in. A private key is remembered by its **path** and never copied; a pasted
  key (phones have no file to point at) is used for that connection only.
- **The window can do almost nothing.** Its permission set is `core:default` (its own commands and events)
  with a strict content-security policy: no file system, shell or network plugin.
- **What is saved** (hosts, snippets, theme, trusted keys) is plain JSON in the app's data folder, written
  atomically so a crash cannot lose it. A damaged file is set aside as `*.damaged` instead of blocking
  the app.

See the [[Security Model|Security-Model]] for the console and agent side.

## Built to be light

It is meant to run on small devices.

- **Flow control.** The core stops reading from the server while 256 KiB of output is waiting to be
  drawn, and resumes as the window catches up. `cat` on a huge file cannot fill a small device's memory.
  This is covered by a test.
- **Binary output**, straight from Rust to the terminal with no JSON or base64, drawn once per frame.
- **Bounded scrollback:** 5,000 lines, or 1,000 on a device with 2 GB of RAM or less (or two or fewer
  cores).
- **The GPU renderer is optional.** It is fetched only on devices that can afford its texture memory.
- **Animation is transform and opacity only**, and it switches off for `prefers-reduced-motion` and on
  small devices.
- **Size-optimised release builds** (LTO, stripped, abort on panic), and the SSH crypto uses `ring`, so
  there is no C toolchain in the way of an Android build.

Measured on Windows 11, idle with a session open: the executable is 4.7 MB, the Rust core holds about
5 MB, and the whole app including the system web view is about 225 MB of private memory (nearly all of
it the web view). It has **not** yet been measured on a 1 GB phone.

## Platforms and what has been run

| Platform | Get it | State |
|---|---|---|
| Windows | `bun run tauri build`, or CI on a `terminal-v*` tag | Built and run on Windows 11. |
| macOS, Linux | CI on a `terminal-v*` tag, or build locally | Configured in CI; the workflow has not run yet. |
| Android | `bun run tauri android build`, or the CI debug APK | Configured; not yet built or run on a device. |
| iOS | `bun run tauri ios build` on a Mac | Not built. Needs a Mac and an Apple Developer account. |

Tested: 15 Rust tests against an in-process SSH server (host-key trust and change, password and key
sign-in, input, resize, flow control), one run against a real OpenSSH 10.2 server, and 15 interface
tests. Android release signing and everything iOS need credentials that belong to the publisher; they
are not in the repository.

## Build it

You need [Rust](https://rustup.rs), [Bun](https://bun.sh) and your platform's
[Tauri prerequisites](https://tauri.app/start/prerequisites/).

```bash
cd apps/terminal
bun install
bun run tauri dev      # the app, with hot reload
bun run dev            # just the interface in a browser, against a small fake backend
bun run test           # interface tests
(cd src-tauri && cargo test)   # storage and SSH tests

bun run tauri build              # an installer for this system
bun run tauri android init && bun run tauri android build
bun run tauri ios init && bun run tauri ios build      # on a Mac
```

## Layout

```
src/              the interface (TypeScript, no framework)
src-tauri/src/
  store.rs        hosts, snippets, theme, trusted host keys (atomic JSON)
  ssh.rs          sessions, host-key verification, flow control, end-to-end tests
  lib.rs          the commands the window may call
```
