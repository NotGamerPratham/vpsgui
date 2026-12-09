# VPSGUI Terminal

A small SSH terminal for your servers. One app for Windows, macOS, Linux, Android and iOS. It lives in
[`apps/terminal`](https://github.com/NotGamerPratham/vpsgui/tree/main/apps/terminal). The current
release is **0.6.0**: download it from [vpsgui.dev/download](https://vpsgui.dev/download).

It is a separate thing from the console's terminal. The console runs commands **through the agent over
HTTP** (no interactive programs, no SSH). VPSGUI Terminal is a **real SSH client**, so it works with any
server that runs `sshd`; the server does not need VPSGUI on it.

## What it looks like

The app opens on a **start page**: your hosts as cards, with tabs for Keychain, Snippets, History and
Themes, buttons for SFTP and Settings, an *Update* button that appears only when a newer version exists, and a sponsor banner you can close
for good. A fresh install has no hosts and no snippets: nothing is pre-filled.

Connecting opens the **terminal view**: the terminal, a bar along the top (back to hosts, SFTP,
settings, scheduled commands, install VPSGUI, live CPU, RAM and logged-in users), and a side panel with
the same lists. Only the terminal and the lists scroll; the window itself never does.

| Part | What it does |
|---|---|
| **Hosts** | Saved servers. Click one to connect. Add, edit and delete; search. |
| **Keychain** | SSH keys: add one by path, import a PEM, or generate Ed25519, ECDSA or RSA, with an optional passphrase. Copy the public key or an `authorized_keys` line. |
| **Snippets** | Saved commands. Click a row to type it into the prompt so you can read it; the play button types it and presses Enter. |
| **History** | Servers you connected to recently. |
| **Themes** | Obsidian (default), Dracula, Solarized Dark, Nord, Paper. Every theme meets WCAG AA contrast. |
| **SFTP** | Local and remote file panes over SSH (reusing an open session's connection), with upload and download progress, drag-and-drop, new folder, rename and delete. |
| **Settings** | Font, size and spacing, cursor, scrollback, contrast, screen-reader mode, bell, copy on select, the dangerous-command guard, and an idle auto-lock. |

With two or more sessions open a tab strip appears. On a phone the panel is a bottom sheet and a key row
sits above the keyboard: Esc, Tab, Ctrl (sticky), the arrow keys, and `| / - ~ $`.

## Connecting

1. **New Host.** Enter the address, port, user, and how you sign in: a password, or a private key from
   the Keychain, a file, or pasted when you connect.
2. Click the host. Each step of the connection is written into the tab as it happens, with timings: the
   name lookup, each address tried, the handshake, the server's key, the sign-in and the shell. A
   password never appears in it.
3. **The first time**, you see the server's key type and SHA-256 fingerprint. Check it against the
   server before you trust it:

   ```bash
   ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub
   ```

4. If the key ever **changes**, the app refuses to connect and shows the old and new fingerprints. A
   rebuilt server is the usual reason; someone intercepting the connection is the one that matters.
   Only choose *Forget the old key* if you know the server was reinstalled.

If a connection fails, a panel says what went wrong and what to check, with **Retry**, **Copy details**
(the message and the whole connection log) and **Close tab**.

## Host options

Under **More options** in the host form:

| Option | What it does |
|---|---|
| **Jump host** | Reach the server through another saved host, like `ssh -J`. Chains of up to three. The jump host signs in with its saved key (it needs one without a passphrase: there is nowhere to type a second password). Loops are refused, and so is deleting a host others go through. The jump host needs `AllowTcpForwarding`. |
| **Proxy** | SOCKS5 or HTTP CONNECT for the first hop. Proxies that need a password are not supported (it would have to be stored). |
| **Certificate** | An OpenSSH user certificate (`id_ed25519-cert.pub`) for the key. A refusal says what to check: the CA, the expiry and the principals. |
| **Agent forwarding** | Lets the server use your computer's SSH agent (`SSH_AUTH_SOCK`, or the Windows OpenSSH agent). Off by default; a server's request is refused unless it is on for that host. Anyone with root on the server can use your keys while you are connected, so turn it on only for servers you trust. |
| **Startup snippet** | Typed into the shell as soon as it opens. |
| **Environment variables** | `NAME=value` lines, sent before the shell starts. The server keeps only the names its `AcceptEnv` setting allows. |
| **UTF-8** | Asks for `LANG` and `LC_CTYPE=C.UTF-8`, unless you set them yourself. |

Not supported: FIDO2 security keys, passkeys ("SSH ID") and Mosh.

## Working in a session

- **Scheduled commands** (the clock button, or Ctrl+Shift+S): run a command in that tab later, once or
  every N minutes, optionally a limited number of times. While any are waiting the computer is kept from
  sleeping (`SetThreadExecutionState` on Windows, `caffeinate` on macOS, `systemd-inhibit` on Linux; the
  screen can still lock). Closing the tab or the app asks first, because it cancels them, and the idle
  auto-lock leaves that tab alone. A phone decides for itself when to sleep, so there schedules run only
  while the app is open.
- **Install VPSGUI on this host** (the package button, or Ctrl+Shift+I): shows the exact command, then
  types it into the shell. It downloads the installer from vpsgui.dev to a file and runs it as root
  (directly, or with `sudo`). The installer itself asks before it changes anything.
- **Port forwarding** (the shield button, or Ctrl+Shift+P): a local forward (`-L`, a port here reaches a service
  on the server), a dynamic forward (`-D`, a SOCKS5 proxy here that goes out through the server) or a remote
  forward (`-R`, a port on the server reaches a service here). Local and dynamic forwards bind to `127.0.0.1`
  here; a remote forward listens on `127.0.0.1` of the server only, on the port you give (0 lets the server pick),
  and the server needs `AllowTcpForwarding` on. Stopping a remote forward cancels the listener on the server.
  **Save for later** keeps a forward with the host (on this computer) so it starts again with one click.
- **Local terminals** (the **+** on the tab strip, the terminal button in the hosts list, or Ctrl+Shift+L, desktop
  only): a shell on this computer (PowerShell, Command Prompt, Git Bash, or your login shell), a **WSL**
  distribution on Windows (listed from `wsl.exe -l`), or a **serial port** with baud rate and, under
  *Advanced*, data bits, stop bits, flow control (none, RTS/CTS, XON/XOFF) and parity. They open as tabs
  beside your SSH sessions, and broadcast, find, copy and paste, scheduled commands and snippets work in them.
  SFTP, port forwarding and the live server panel are SSH-only.
- **Copy and paste with the mouse**: select text and right-click to copy it; right-click with nothing
  selected to paste. Hold Shift for the full menu, or set *Right-click* to *Open the menu* in Settings.
- **Snippets, right-click**: Run, Edit, Run in all tabs (asks first), Paste (types it without Enter), Copy,
  View more, Remove.
- **Broadcast**: with two or more tabs open, type into all of them at once.
- **Updates** (from 0.4.0): on Windows, macOS and the Linux AppImage, an *Update to X.Y.Z* button appears (the app checks at start and every few hours)
  when a newer release exists; one click downloads it, checks its signature against the key built into the app (a file
  that does not match is refused), installs it and restarts the app. It asks first when sessions are
  open or commands are scheduled, because the restart ends them. A `.deb` or `.rpm` install opens the
  new installer instead, and Android opens the new APK, which Android's installer takes from there.
  Version 0.3.0 and earlier have no updater: install 0.4.0 by hand once.

## Keyboard shortcuts

Ctrl on Windows and Linux, Cmd on a Mac. None of them takes a key the shell uses: Ctrl+C, Ctrl+W,
Ctrl+R and the rest still reach it. **Ctrl+/** shows this list in the app.

| Keys | Does |
|---|---|
| Ctrl+Shift+T | New connection (back to hosts) |
| Ctrl+Shift+W | Close the tab |
| Ctrl+Tab, Ctrl+Shift+Tab, Ctrl+PageUp/PageDown | Next and previous tab |
| Alt+1 ... Alt+9 | Go to tab 1 to 9 |
| Ctrl+Shift+R | Reconnect a closed tab |
| Ctrl+Shift+C, Ctrl+Shift+V | Copy the selection, paste |
| Ctrl+Shift+F | Find a host |
| Ctrl+Shift+S | Schedule a command |
| Ctrl+Shift+I | Install VPSGUI on this host |
| Ctrl+Shift+L | New local, WSL or serial terminal |
| Ctrl+Shift+P | Port forwarding for this host |
| Ctrl+Shift+K | Clear the screen |
| Ctrl+Shift+A | Select all output |
| Ctrl+Shift+E | Show or hide the side panel |
| Ctrl+Shift++, Ctrl+Shift+-, Ctrl+Shift+0 | Bigger text, smaller text, reset |
| Ctrl+, | Settings |

## Security

- **You verify the server**, once, and the app holds the trust from then on. A changed key is never
  accepted on its own.
- **No password is stored.** Passwords and key passphrases are asked for at connect time and held in
  memory only while signing in. A key added by path is remembered by its path and never copied; a key
  generated or imported in the Keychain lives in a `0600` file in the app's data folder.
- **The window can do almost nothing.** Its permission set is `core:default` (its own commands and
  events) with a strict content-security policy: no file system, shell or network plugin. The one
  network address the window may call is `api.github.com`, for the update check. Links open in your
  browser only for the sponsor and this project's GitHub pages.
- **What is saved** (hosts, keys' metadata, snippets, settings, trusted host keys) is plain JSON in the
  app's data folder, written atomically so a crash cannot lose it. A damaged file is set aside as
  `*.damaged` instead of blocking the app.
- **Updates are signed.** The app installs an update only if it is signed with the project's update key,
  whose public half is built into the app; a tampered or substituted download is refused. The Android APK
  is signed with the project's own key.
- **The installers carry no Apple or Microsoft developer certificate yet**, so Windows SmartScreen says
  "Unknown publisher" on the first install and macOS asks you to confirm the first launch.

See the [[Security Model|Security-Model]] for the console and agent side.

## Built to be light

It is meant to run on small devices.

- **Flow control.** The core stops reading from the server while 256 KiB of output is waiting to be
  drawn, and resumes as the window catches up. `cat` on a huge file cannot fill a small device's memory.
  This is covered by a test.
- **Binary output**, straight from Rust to the terminal with no JSON or base64, drawn once per frame.
  Keystrokes go to the session on the async runtime, never queued behind the window's drawing.
- **Bounded scrollback:** 5,000 lines by default, or less on a device with 2 GB of RAM or less.
- **The GPU renderer is optional.** It is fetched only on devices that can afford its texture memory.
- **Animation is transform and opacity only**, and it switches off for `prefers-reduced-motion` and on
  small devices.

Measured on Windows 11, idle with a session open: the executable is 4.7 MB, the Rust core holds about
5 MB, and the whole app including the system web view is about 225 MB of private memory (nearly all of
it the web view). It has not yet been measured on a 1 GB phone.

## Platforms

| Platform | Get it | State |
|---|---|---|
| Windows | [vpsgui.dev/download](https://vpsgui.dev/download) (`.exe` or `.msi`) | Built by CI for every release; run on Windows 11. Unsigned. |
| macOS | `.dmg` for Apple silicon or Intel | Built by CI for every release. Unsigned and not notarized. |
| Linux | AppImage, `.deb` or `.rpm` | Built by CI for every release. Needs glibc 2.34 and WebKitGTK 4.1. |
| Android | The universal `.apk` on [vpsgui.dev/download](https://vpsgui.dev/download) (arm64, armv7, x86, x86_64) | Attached to every release, signed with the project's key so later versions install over it. Not on Google Play; not yet run on a device by the maintainer. |
| iOS | `bun run tauri ios build` on a Mac | Not built. Needs a Mac and an Apple Developer account. |

Tested: 29 Rust tests against an in-process SSH server (host-key trust and change, password, key and
pasted-key sign-in, input, resize, flow control, the connection log, environment and agent requests, the
startup snippet, SOCKS5 and HTTP proxies, a refusing proxy, a session through a jump host, and the
keep-awake guard), one run against a real OpenSSH server, and 40 interface tests.

## Releases

| Version | What it brought |
|---|---|
| **0.6.0** | The update button appears only when a newer version exists. |
| 0.5.2 | Every store file is written private (0600), not only the key files. |
| 0.5.1 | Remote (`-R`) port forwarding; forwards saved per host and started with one click. |
| 0.5.0 | Local, WSL and serial terminals; SOCKS5 (`-D`) forwarding; right-click to copy and paste; a right-click menu for snippets (including Run in all tabs); a tab strip with icons and a + button; shortcuts for new terminal, forwarding, clear, select all, panel and text size. |
| 0.4.0 | One-click updates (download, signature check, install, restart) on Windows, macOS and the Linux AppImage; layout fixed for phones and narrow windows; Android APK signed with the project's key. |
| 0.3.0 | Host options: jump hosts, SOCKS5/HTTP proxy, OpenSSH certificates, agent forwarding, startup snippet, environment variables, UTF-8. Connection log and failure panel, scheduled commands, one-click VPSGUI install, keyboard shortcuts. |
| 0.2.0 | SFTP and the SSH Keychain. |
| 0.1.x | First releases: hosts, snippets, history, themes, host-key verification, the start page. |

Release notes and every file: [GitHub releases](https://github.com/NotGamerPratham/vpsgui/releases).

## Build it

You need [Rust](https://rustup.rs), [Bun](https://bun.sh) and your platform's
[Tauri prerequisites](https://tauri.app/start/prerequisites/).

```bash
cd apps/terminal
bun install
bun run tauri dev      # the app, with hot reload
bun run dev            # just the interface in a browser, against an empty fake backend
bun run test           # interface tests
(cd src-tauri && cargo test)   # storage and SSH tests

bun run tauri build              # an installer for this system
bun run tauri android init && bun run tauri android build
bun run tauri ios init && bun run tauri ios build      # on a Mac
```

A release is a `terminal-v<version>` tag: CI builds every installer, the signed update bundles and the
Android APK into a draft GitHub release, which is then published by hand. Publishing it also updates
the feed the app's Update button reads (`terminal-updates/latest.json`), so a draft never reaches
anyone. Signing uses two keys kept as repository secrets: `TAURI_SIGNING_PRIVATE_KEY` for updates and
`ANDROID_KEYSTORE_*` for the APK.

## Layout

```
src/              the interface (TypeScript, no framework)
src-tauri/src/
  store.rs        hosts, keys, snippets, settings, trusted host keys (atomic JSON)
  ssh.rs          sessions, host keys, the connection log, proxies, jump hosts, agent forwarding
  sftp.rs         SFTP over the same connection
  monitor.rs      live CPU, RAM and users over an exec channel; port tunnels
  awake.rs        keeping the computer awake while schedules wait
  picker.rs       the native key-file picker
  lib.rs          the commands the window may call
```
