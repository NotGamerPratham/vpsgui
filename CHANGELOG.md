# Changelog

All notable changes to VPSGUI are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

**How to read this file.** The first tagged release is v1.9.0 (console and agent) together with
terminal-v0.1.0 (the VPSGUI Terminal app); everything below landed before it, so there are no earlier version
headings. Entries are grouped by the dates their work landed on `main`, newest first. Many of the early commits
carry auto-generated messages (a list of file names) rather than a description, so the August entries
were reconstructed from the code and the commits that do describe themselves, not from release notes.
Where a date is given it is the commit date.

Components carry their own version numbers today:

| Component | Version | Where it is defined |
|---|---|---|
| Agent | 1.10.0 | `AGENT_VERSION` in `agent/server.js` |
| Node SDK and CLI (`vpsgui`) | 1.5.0 | `sdk/node/package.json` |
| Console | 1.0.0 | `package.json` |
| Website | 1.0.0 | `website/package.json` |

## [Unreleased]

## [0.6.0] - 2026-12-09

First console release: agent 1.10.0, `vpsgui` CLI and SDKs 1.5.0, VPSGUI Terminal 0.6.0.

### Fixed

- **Installer**: `vpsgui.dev/install.sh` read GitHub's "latest" release, which became a desktop app release (`terminal-v0.5.2`) and stopped it with "unexpected release name". It now takes the newest console release (`vX.Y.Z`) and ignores `terminal-v*` ones.
- **Terminal**: the update button is hidden until a newer version exists, instead of always showing "Check for updates". The app looks quietly at start and every six hours.

### Added

- **Agent**: `GET /auth/accounts`, `PATCH /auth/accounts/<id>` (role) and `DELETE /auth/accounts/<id>`, for the agent token or an owner or admin session. A role change or removal ends that account's sessions at once, and the last owner cannot be removed or demoted. Node and Python SDKs: `accounts.list`, `setRole` / `set_role`, `remove`.

### Security

- **VPSGUI Terminal 0.5.2**: every store file (hosts, settings, saved forwards) is now written `0600`, not only the keys.
- **Agent**: a full failed-login table no longer blocks users who are already signed in; they are checked by session or token first.
- **CLI (Node and Python)**: a proxy host must be a hostname or IP address, which closes shell injection through `ProxyCommand` in a device file.

### Added

- **VPSGUI Terminal 0.5.1: saved port forwards** (Save for later, then Start from the list) and
  **remote port forwarding (`-R`)** beside local and dynamic. The server listens on its
  loopback on a port you choose (0 lets it pick) and each connection it accepts is brought to a host and
  port on this computer. Stopping the forward cancels the listener on the server. The shared SSH connection
  now sits behind a read/write lock, because the pinned SSH library only sends the forward request through
  a mutable handle.

- **VPSGUI Terminal 0.5.0**: local terminals as tabs (a shell on this computer, a WSL distribution on Windows,
  or a serial port with baud rate, data and stop bits, parity and flow control; desktop only), dynamic
  port forwarding (`-D`, a SOCKS5 proxy) beside local (`-L`), right-click to copy a selection or paste,
  a snippet right-click menu (Run, Edit, Run in all tabs, Paste, Copy, View more, Remove), tabs with icons
  and a + button, and new shortcuts (new terminal, forwarding, clear, select all, panel, text size).
  Remote forwarding (`-R`) is not included.
- **CLI 1.4.0: saved SSH devices** (`vpsgui device`, `ssh`, `scp`, `sftp`, `forward`, `snippet`, `key`,
  `known-hosts`). A password is asked once and stored with the device in `~/.vpsgui/devices` (`0600`), then
  supplied to OpenSSH through `SSH_ASKPASS`, so it is never asked again. Carries the Terminal app's host
  features without its theme: jump chains, proxy, user certificates, agent forwarding, startup snippet,
  environment variables, UTF-8, snippets, key generation and install, trusted host fingerprints. Both CLIs (Node and
  Python, 1.4.0) share the device files.
- **Promo video project** (`video/`, Remotion): a 54-second film synced to the music at 125 BPM, using screenshots
  of the real console, cuts on the bar line, and sound effects synthesised in code. See [[Development]].

- **VPSGUI Terminal 0.4.0** (released): one-click updates on Windows, macOS and the Linux AppImage
  (download, verify the signature against the key built into the app, install, restart; it asks first
  when sessions are open or commands are scheduled). Publishing a `terminal-v*` release updates the
  feed the app reads. Layout fixed for phones and narrow windows. The Android APK is a universal
  release build signed with the project's key. 0.3.0 and earlier have no updater: install 0.4.0 once.

- **VPSGUI Terminal 0.3.0, host options**: jump hosts (ssh -J; the jump host signs in with its
  saved key; chains of up to three, no loops), a SOCKS5 or HTTP CONNECT proxy for the first hop
  (without a password), OpenSSH user certificates, agent forwarding (refused unless turned on for
  that host), a startup snippet, environment variables, and a UTF-8 locale. Each is tested end to end
  against an in-process SSH server and proxy. Not supported: FIDO2/security keys, passkeys, Mosh.
- **Go and Rust SDKs** (`sdk/go`, `sdk/rust`): typed clients for telemetry, processes, Docker,
  files, exec and accounts, with a raw-JSON call for everything else. CI runs both against a real
  agent. Published: the Go module as `sdk/go/v0.1.0`, and the Rust crate `vpsgui` 0.1.0 on
  crates.io.
- **VPSGUI Terminal**: a step-by-step connection log in the tab (lookup, each address, handshake,
  server key, sign-in, shell, with timings); a failure panel with the cause, what to check, Retry
  and Copy details; scheduled commands per tab that keep the computer awake while they wait and
  make closing the tab or the app ask first; a confirmed one-click "Install VPSGUI on this host";
  keyboard shortcuts (Ctrl/Cmd+Shift combinations that leave the shell's keys alone, Ctrl+/ lists
  them). Name lookup now tries each address in turn with its own short timeout, and keystrokes no
  longer queue on the window's main thread.
- **Documentation brought up to date across every surface.** The wiki has a new Terminal App page (in the
  sidebar and on the home page) and updated Security Model, FAQ, Architecture, Development and
  Troubleshooting pages. The website gains an Installer tab in the install section, a "VPSGUI Terminal"
  docs section, new FAQ entries, and three feature cards (the grid is now 12, which stays whole at two and
  three columns). The README gains an overview, an install-method table, a full command table, an
  expanded terminal-app section and a "Project status" section that says what has and has not been run.
  `llms.txt` is updated to match.
- **VPSGUI Terminal** (`apps/terminal`): a small SSH terminal for Windows, macOS, Linux, Android and
  iOS. The SSH core is Rust (russh on Tauri 2); the window is an xterm.js terminal with one side panel
  for Hosts, Snippets, History and Themes, and a key row (Esc, Tab, Ctrl, arrows) on phones. A new
  server's SHA-256 fingerprint is shown for you to trust, and a server whose key changes is refused
  outright. No password is ever stored: passwords and passphrases are asked for at connect time, and a
  private key is remembered by path, never copied. Output is flow-controlled (the core stops reading
  at 256 KiB undrawn), scrollback is bounded and smaller on low-memory devices, and animation is
  transform and opacity only, switched off for reduced motion and on small devices. Tested end to end:
  an in-process SSH server for host-key trust, sign-in, input, resize and flow control, plus one run
  against a real OpenSSH 10.2 server. CI tests every change and, on a `terminal-v*` tag, builds the
  desktop installers (draft release) and a debug Android APK. Android release signing and iOS need the
  publisher's credentials and are not in CI.
- **`vpsgui create <username> [password]`** makes a dashboard account in one command (Node CLI 1.3.0,
  Python CLI 1.3.0, agent 1.8.0). Leave the password off and it asks twice with echo off; a password
  on the command line works but stays in shell history, so the command says so. The first account on a
  host becomes its owner, later ones default to admin, and `--role` picks the role (owner, admin, devops,
  developer or viewer); see the roles entry under Security. It warns before sending a password over plain HTTP to another machine. Behind it
  is `POST /api/v1/auth/accounts`, which needs the agent token (a dashboard session is refused), works
  any time rather than only on first run, opens no session, and answers 201, 409 for a taken name, 400
  with the reason, or 401. Both SDKs gain `accounts.create(...)`. `AGENT_USERS_DB` moves the account
  store.
- **Installer TUI and a one-line command** (issue 3). `curl -fsSLo vpsgui-install.sh
  https://vpsgui.dev/install.sh && sudo sh vpsgui-install.sh` downloads the installer and, from a
  terminal with no options, opens a colourful text interface under an ASCII VPSGUI logo and the NGP
  Cloud sponsor banner (the sponsor's mark drawn in half-block pixels, with the disclosure that NGP
  Cloud is run by VPSGUI's author, and two plain lines where the terminal cannot show it). Move with
  the arrow keys or j/k, choose with Enter or a number, quit with q: install or upgrade to the latest
  release, install a specific version, remove (keeping the token and accounts), or remove and delete
  them (typed `purge` to confirm). It shows the distribution and what is installed, and asks before
  acting. Any option, `-y`, or no terminal skips the menu and behaves as before, so scripts and CI
  are unaffected. The script is saved to disk rather than piped into `sudo sh`, so it can be read,
  which keeps the project's rule against running an unread remote script as root.
- **The installer is served at `https://vpsgui.dev/install.sh`.** `scripts/install.sh` stays the only
  copy anyone edits; the website build copies it into the site (and the deploy fails unless the two
  are byte-identical), so the link can never serve a stale installer.
- **Catalog: Download to server.** Each container image in the catalog now has a button that makes
  the agent run `docker pull` on the host, in place of copying a command into a terminal. The agent
  accepts only images that are in its own catalog (anything else gets a 403), refuses a second download
  of the same image while one is running, and reports plain-language errors such as "Docker is not
  installed on this server". The card shows an "On server" badge only for an image the agent actually
  listed, and the list is re-read after a download rather than assumed. Entries that are not a single
  image (OS cloud images, VM appliances, stacks) keep a "Copy install cmd" button, and the run command
  can still be copied from the image cards.
- **Dashboard: "Needs attention" strip.** One place that lists what currently needs a person: CPU,
  memory, swap, disk-wait and temperature pressure, nearly full disks (warning at 80 percent, critical
  at 90), failed systemd units, failing and degraded health checks, and restarting or dead containers.
  Critical items come first and each links to the page that explains it.
- **Dashboard: Top processes** (sortable by CPU or memory), **Storage** (a usage bar per real mount),
  and **Services and health** cards, all read from the agent every 15 seconds.

### Changed
- **Agent 1.7.0:** `POST /api/v1/docker/images/action` accepts `pull` in addition to `remove`.
- **Console font is now Calibri only** (`Calibri, Carlito, sans-serif`). JetBrains Mono, Fira Code and
  the Google Fonts request are gone, so the console loads no web fonts at all. Calibri comes from the
  operating system; Carlito is the metric-compatible open clone Linux systems ship. `font-mono` and
  `font-sans` now resolve to the same family, which also applies to the terminal and code samples.

### Security
- **Dashboard roles are now enforced** (agent 1.9.0). Accounts carried a role (`owner`, `admin`, `devops`,
  `developer`, `viewer`) that nothing checked, so a `viewer` could sign in and run `id -un` as root through
  `/terminal/exec`; the same session could write files, reveal secrets, restore backups and install
  packages. The agent now checks the role on every request against one table: `viewer` reads monitoring
  data; `developer` adds file reads, container control and deployments; `devops` adds file writes,
  services, firewall, reverse-proxy rules, backups and package installs; `admin` and `owner` add the shell
  and the secret store. A route nobody classified is admin-only, an unknown role string has no permissions,
  and the agent token (for the CLI and SDKs) is unchanged. `devops`, `admin` and `owner` are
  root-equivalent, and the docs say so. A test runs the whole role-by-route table against a real agent and
  fails if the check is removed.
- **A session cookie can no longer be driven from another page.** SameSite treats different ports of one
  host as the same site, and the agent compared hostnames only and parsed any body as JSON whatever its
  Content-Type, so a page on another port could send a `text/plain` POST (no preflight) with the operator's
  cookie and run commands. A body must now be labelled `application/json`; a state-changing request on a
  cookie must be JSON or raw bytes, even with no body; and a browser `Origin` must match the `Host`
  header's host and port (a proxy that drops the port still compares hostnames).
- **The console no longer holds the agent token.** It was saved in `localStorage`, readable by any script
  that ever ran on the page, and it is root-equivalent and never expires. The console now authenticates
  with the HttpOnly session cookie only. The token is typed once, to create the first account, sent with
  that one request and not stored; a copy an older console saved is deleted on sight. The Settings token
  field is gone. The CLI and SDKs still use the token.
- **The failed-sign-in lockout cannot be dodged by rotating `X-Forwarded-For`.** From loopback (a local
  process, or the Vite dev proxy) every request could claim a new client address and never reach the
  lockout. The agent now tracks a bounded number of claimed addresses and files further ones under the
  peer, which locks after ten failures. `AGENT_TRUST_PROXY=0` ignores the header altogether.
- **The agent token is printed to the service log only once**, when it is first generated, and never on a
  restart (journald and pm2 logs are often readable by a wider group or shipped to a collector).
- The console warns before you sign in over plain HTTP to another machine, with the certbot command.
- Backup restore inspects an archive before extracting it. An uploaded archive is untrusted input to a
  process running as root, and the restore only confined the destination, not what tar writes inside
  it. Archives with absolute or `..` member names, hard links pointing outside the tree, special files,
  or a member written through one of the archive's own symlinks are refused. Current GNU tar already
  declines the symlink case; this makes the guarantee independent of the tar build on the host.
- An overwriting file upload keeps the mode of the file it replaces. The temporary file is 0644, so
  replacing a 0600 file used to leave it world-readable.
- Production dependencies are clean again: `react-router` (ReDoS and an Origin-validation CSRF bypass)
  and the website's advisories are updated. What remains is development-only (vitest and esbuild
  tooling) and needs major-version bumps, so it is left for a separate change.

### Fixed
- **systemd unit: `ProtectHome=read-only` and `RestrictSUIDSGID=yes` removed** (all three unit
  definitions). The first made every write under `/home` and `/root` fail with a read-only filesystem error
  although the file manager's default roots include them; the second stopped `dpkg` setting the setuid bit
  on `sudo`, `passwd`, `mount` and the like, failing a package install partway. Neither protects a
  service that is root and runs arbitrary commands by design.
- **Package installs no longer hang until the five-minute timeout.** `apt-get` now runs with
  `DEBIAN_FRONTEND=noninteractive` and `--force-confdef --force-confold`, and the agent closes stdin on
  every command it runs, so a prompt cannot wait for an answer nobody can give.
- **Changing a password could drop an account.** It read, hashed and wrote the account store outside the
  lock that account creation uses; an overlapping create was silently lost (a test now reproduces it).
- **The Windows system-path list held the wrong paths.** `'C:\Windows'` in JavaScript is `C:Windows`, so
  the console never warned before an edit under Program Files. The backslashes are escaped.
- A 9.8 MB third-party zip (`archive-rxcJn2/`, a GitKraken CLI download) and an empty tool database
  (`.claude/data/`) are no longer tracked and are ignored; the Docker build context excludes the folders the
  console image does not use (the terminal app's Rust `target/` alone can be gigabytes).
- **The documentation no longer says VPSGUI has no real sign-in.** The README, `docs/SECURITY.md` and
  six places on the website (FAQ, limits, security page, security section, docs, security data) still
  described the login page as "a local profile gate" with "no user database", months after real accounts
  shipped, and the README contradicted itself within one screen. They now describe what exists:
  scrypt-hashed accounts and an HttpOnly session. They also now say plainly what does not: **roles are
  labels the agent never checks, so every account can do what the agent token can.** (Superseded: roles are now enforced, see Security.) A new test fails if
  those stale phrases return, and checks that every wiki link resolves.
- Two overlapping first-account requests could both succeed, and any two overlapping writes to the
  account store could drop one: each read the file, waited on hashing and disk, then wrote its own
  copy back. Writes to the store now go one at a time.
- **Installer hardening** (`scripts/install.sh`):
  - The whole script is one function called on its last line, so piping a download that drops
    halfway runs nothing instead of a truncated installer as root.
  - `--version` and the menu's version prompt accept only a release number; a slash, space or `%` can
    no longer change the download URL.
  - `--uninstall`, and the menu's Remove, refuse to touch a `.deb` or `.rpm` install and name the
    `apt` or `dnf` command instead; deleting a package's files behind its back left the package
    database claiming vpsgui was installed.
  - An arrow key whose bytes arrive apart over a slow SSH link is no longer read as Esc, and Esc no
    longer quits (q does); a terminal under 14 rows gets numbered prompts, because the redraw would
    scroll.
  - A host set up from source (`run.sh`) is reported as installed "from source", not "not installed".
  - With no release published, the message says so and points at the source install, instead of
    "could not work out the latest release". `--help` also works when the script is piped.
- A request body that was valid JSON but not an object (`null`, an array, a number) used to throw on
  the first field read and came back as a 500. It is now a 400.
- A malformed percent-escape in a cookie (`%`) made `decodeURIComponent` throw, failing every request
  that carried it. The raw value is used instead.
- The failed-sign-in counter was wiped by the cleanup sweep every minute, so a client could make nine
  guesses a minute indefinitely without ever reaching the lockout. Counters now survive until the
  lockout window has passed.
- Two catalog tests asserted nothing: a regex missing its backslash (`(d+)` for `(\d+)`) never matched,
  and `${p}` inside a regex literal is an anchor, not interpolation. Both now fail when they should.
- The catalog's generated `docker run` command no longer binds host ports VPSGUI itself holds. A
  `-p 80:80` failed with "address already in use" on every VPSGUI host (the console's nginx owns 80
  and 443), which hit filebrowser and twelve other entries. The host side is now moved (80 to 8080,
  443 to 8443), the container side is unchanged, and the card says which port was moved.
- The dashboard never presents an unreadable or empty source as healthy. A source that failed to read
  is named as such; one that came back empty (for example disks and units on a host the agent cannot
  inspect) is reported as "not checked", and the all-clear names only what was actually checked.
- A process with no CPU reading (the agent reports `null` where the platform cannot measure it) is
  ranked after every measured one and shown as a dash, never as 0 percent.

## 2026-11-30: Website, domain and sponsor

### Added
- **Custom domain `vpsgui.dev`** for the website, with `www`, plain HTTP, and the old
  `github.io/vpsgui` address all redirecting to it (301). `vpsgui.com` and `vpsgui.online` redirect to
  it too, keeping path and query. The deploy workflow follows `website/public/CNAME` and builds for the
  domain root.
- **Hosting sponsor:** NGP Cloud is credited on the website (a section and the footer), the README and
  the wiki, using its official logo unmodified. NGP Cloud is run by the project's author, and every
  surface says so.
- **Project wiki** with a sidebar and footer: getting started, installation, configuration,
  authentication, security model, architecture, API reference, CLI and SDKs, development, deployment,
  troubleshooting, FAQ, the website and Linux packaging.
- **SEO:** a 1200x630 PNG share image with alt text, PNG icons and a web manifest, `llms.txt`, and
  `/.well-known/security.txt` (RFC 9116); `robots` directives for large previews; richer structured
  data; and `scripts/render-images.mjs`, which reproduces the images from the SVG sources.
- **Responsive layout tests and fixes** for the website.
- **Container image** workflow: builds the console image for amd64 and arm64 and publishes it to
  `ghcr.io/notgamerpratham/vpsgui` on a release or a manual run. It has not been run yet.
- The apt and dnf repository URLs are documented under `vpsgui.dev`, before any repository is
  published, so users' configuration will never need to move.

### Changed
- The website footer no longer says "Not affiliated with any hosting provider", which a hosting sponsor
  makes untrue.
- The home page description is within the 160 characters a search result shows, and every page has
  exactly one `<h1>`.
- The sitemap no longer carries a `lastmod`, because stamping the build date on every page is not a
  modification date.

### Fixed
- `robots.txt` no longer blocks `/assets/`, which holds the JavaScript and CSS Google needs to render
  the page.
- Share previews now work: `og:image` and `twitter:image` were an SVG, which Facebook, LinkedIn, X,
  Slack and Discord do not render.
- **Phone layout:** the Quickstart tab bar was 382 pixels wide and pushed the whole page 51 pixels
  sideways on a 375-pixel screen. It now scrolls inside its own width.
- **Tablet layout:** the header controls overflowed the bar at 768 pixels; Search collapses to an icon
  and the Star link moves to large screens.
- `security.txt` was built and tested but returned 404 in production, because the artifact upload skips
  hidden folders. The upload now includes them, and the deploy fails if any built file does not arrive.
- The deploy deleted every file it did not recognise, which would have removed the custom-domain
  `CNAME` and detached the domain. It is now preserved and asserted by a test.

## 2026-11-22: Linux packaging and dashboard redesign

### Added
- **Native packages and an installer**, all bundling Node.js 22 so the host's own Node does not matter:
  a `.deb` (amd64, arm64, armhf), an `.rpm` (x86_64, aarch64), portable tarballs, and `install.sh`,
  which verifies the archive against `SHA256SUMS`. The `.deb` and `.rpm` declare a glibc 2.28 floor.
- **Signed apt and dnf repository tooling**, one key signing both, published by the release workflow
  once a signing key is configured.
- Smoke tests that install each format for real on a systemd host: `.deb` and installer on Ubuntu,
  `.rpm` and installer on Rocky Linux 8.10 and 9.8.
- `docs/LINUX_INSTALLATION.md`, which states what was tested and what was only built.

### Changed
- **Dashboard redesign:** the Obsidian Mono theme, pill buttons, and a rebuilt command palette and
  quick launcher.

### Security
- The packages keep the agent on loopback, mode `0600` on the token file, and never regenerate the
  token on an upgrade or reinstall. `/var/backups/vpsgui` is never touched by any removal.

## 2026-08-26: Live services, nginx hardening and website search

### Added
- **Real-time systemd services:** the Services page refreshes itself, backs off exponentially while the
  agent is failing, and stops on 401, 403 or 429 so a stale token cannot re-arm the agent's lockout
  (`src/lib/livePoll.ts`, unit tested).
- Website: documentation search, OS-tabbed install instructions, and a count-free community section.

### Security
- nginx security headers on every response, including error pages, covered by `tests/nginxConfig.test.ts`.

### Removed
- The contributors workflow and its README table, which advertised a single contributor.

## 2026-08-17 to 2026-08-25: Agent hardening, accounts and SDKs

### Added
- **Dashboard accounts:** real sign-in with scrypt-hashed passwords (`users.db`, mode `0600`), an
  HttpOnly SameSite=Strict session cookie, 12-hour in-memory sessions, and a first-account bootstrap
  that needs the agent token (2026-08-20). This replaced a login page that only set a browser flag.
- **Deployments, backups and secrets,** with an AES-256-GCM encrypted secret store, and Docker image
  removal (2026-08-19).
- Six agent endpoints that had been returning 404, implemented from real host state, and route aliases
  so no navigation link is dead (2026-08-18).
- IP geolocation proxied through ipinfo.io so the token stays on the server (2026-08-19).
- Optional pm2 supervision of the agent via `AGENT_PROCESS_MANAGER` (2026-08-18).
- `AGENT_MAX_UPLOAD_MB` to cap file uploads (2026-08-25).
- **Node and Python SDKs and CLI,** rewritten against the real agent API (2026-08-19), with a publish
  workflow gated on a GitHub Release (2026-08-20).
- Continuous integration for the console, the agent and both SDKs, under both Node and Bun
  (2026-08-17); an error boundary around the app (2026-08-21); issue templates (2026-08-25).

### Changed
- `AGENT_FILE_ROOTS` defaults to the whole filesystem, because this is a host administration tool; the
  credential deny list still applies at any setting (2026-08-19).
- The Node SDK package was renamed while its publishing metadata was fixed (2026-08-19); it is
  published as `vpsgui`.

### Fixed
- The failed-authentication lockout is per client, and the UI no longer re-arms it (2026-08-18).
- The nginx deploy rolls the vhost back when `nginx -t` fails and never creates a duplicate
  `default_server` (2026-08-18).

### Security
- Bearer-token authentication on every endpoint except the health check, with a constant-time
  comparison and a lockout after ten failed attempts.
- Credential files (`shadow`, `sudoers`, SSH private keys, `*.pem`, `*.key` and the agent's own state
  files) are refused even inside an allowed file root; CORS is deny-by-default; the web terminal can be
  disabled with `AGENT_ENABLE_SHELL=0`.

## 2026-08-04 to 2026-08-17: First commits

### Added
- The first console: React, TypeScript, Vite, Zustand and Tailwind, with the zero-dependency Node.js
  agent that serves real telemetry from `/proc` plus Docker, files, systemd, firewall and network
  endpoints (2026-08-17).
- Project scaffolding: contributing guide, editor configuration, `.env` examples and developer docs
  (2026-08-04 and 2026-08-05).
