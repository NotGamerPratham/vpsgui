# VPSGUI - Open Infrastructure Workspace

<p align="center">
  <img src="https://images.unsplash.com/photo-1558494949-ef010cbdcc31?auto=format&fit=crop&w=1200&q=80" alt="VPSGUI Infrastructure Banner" width="100%" />
</p>

<p align="center">
  <a href="https://github.com/NotGamerPratham/vpsgui/blob/main/LICENSE"><img src="https://img.shields.io/badge/License-MIT-10B981?style=flat-square&logo=opensourceinitiative&logoColor=white" alt="MIT License" /></a>
  <a href="https://github.com/NotGamerPratham/vpsgui/actions/workflows/ci.yml"><img src="https://github.com/NotGamerPratham/vpsgui/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="https://github.com/sponsors/NotGamerPratham"><img src="https://img.shields.io/badge/Sponsor-GitHub%20Sponsors-EA4AAA?style=flat-square&logo=githubsponsors&logoColor=white" alt="Sponsor" /></a>
  <a href="https://react.dev"><img src="https://img.shields.io/badge/React-18.3-61DAFB?style=flat-square&logo=react&logoColor=black" alt="React" /></a>
  <a href="https://www.typescriptlang.org"><img src="https://img.shields.io/badge/TypeScript-5.5-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript" /></a>
  <a href="https://vitejs.dev"><img src="https://img.shields.io/badge/Vite-5.4-646CFF?style=flat-square&logo=vite&logoColor=white" alt="Vite" /></a>
  <a href="https://tailwindcss.com"><img src="https://img.shields.io/badge/Tailwind_CSS-3.4-38BDF8?style=flat-square&logo=tailwindcss&logoColor=white" alt="Tailwind CSS" /></a>
  <a href="https://nodejs.org"><img src="https://img.shields.io/badge/Node_Agent-18%2B-5FA04E?style=flat-square&logo=nodedotjs&logoColor=white" alt="Node.js Agent" /></a>
  <a href="https://notgamerpratham.com"><img src="https://img.shields.io/badge/Author-NotGamerPratham-FF4655?style=flat-square&logo=github&logoColor=white" alt="NotGamerPratham" /></a>
</p>

**VPSGUI** is a modern, production-ready, open-source **Open Infrastructure Workspace** for managing servers, containers, cloud resources, automation, and operations from a single unified workspace interface.

Developed by **[NotGamerPratham](https://notgamerpratham.com)**.

Repository: **[https://github.com/NotGamerPratham/vpsgui](https://github.com/NotGamerPratham/vpsgui)**

## What you get

| | What it is | Start here |
|---|---|---|
| **Console and agent** | A web console served by nginx, and one small Node.js agent per server. The agent reads real telemetry from `/proc` and drives files, Docker, systemd, the firewall, an encrypted secret store and backups. | [Setup](#setup) |
| **Installer** | One line that downloads the installer and opens a keyboard-driven menu: install, upgrade, pick a version, remove. Also native `.deb` and `.rpm` packages. | [Setup](#setup) |
| **`vpsgui` command and SDKs** | The same command from npm and from PyPI: `status`, `health`, `ps`, `ls`, `exec`, and `create` for dashboard accounts. SDKs for Node, Python, Go, Rust and Java. | [Command line](#command-line) |
| **VPSGUI Terminal** | An SSH terminal app for Windows, macOS, Linux, Android and iOS. Rust core, black terminal, one side panel for hosts, snippets, history and themes. | [Terminal app](#terminal-app) |

**Contents:**
[Security](#dashboard-sign-in) ·
[Setup](#setup) ·
[Features](#features) ·
[Command line](#command-line) ·
[Terminal app](#terminal-app) ·
[SDK packages](#sdk-packages) ·
[Documentation](#technical-documentation) ·
[Project status](#project-status)

---

## ⚠️ Before you deploy

VPSGUI's `vpsgui-agent` daemon executes shell commands, installs packages, controls systemd units
and Docker containers, and reads and writes files on the host. **The agent token is equivalent to a
root password.** Anyone who can reach the agent with that token owns the machine.

- Serve VPSGUI over **HTTPS**. The token is sent as a bearer header; over plain HTTP anything on the
  network path can capture it.
- Keep the agent on **loopback** (the default) behind the bundled nginx reverse proxy. Do not expose
  port 46509 to the internet.
- Put the UI behind a **VPN, firewall, or authenticating proxy** as well. Sign-in is real and roles are
  enforced (see [Dashboard sign-in](#dashboard-sign-in)), but `devops`, `admin` and `owner` accounts are
  root-equivalent.

See [docs/SECURITY.md](docs/SECURITY.md) for the full model and the hardening knobs.

### Dashboard sign-in

The sign-in screen is real authentication. It decides who may open the console, and the account's role decides what the agent will let it do (see Roles below).

- Accounts live in `/opt/vpsgui/agent/users.db` - a `0600` JSON file. Passwords
  are hashed with **scrypt** (N=16384, r=8, per-user random salt) and compared in
  constant time. Nothing stores a password in plaintext, and the file is on the
  agent's credential deny-list, so the file manager refuses it even with
  `AGENT_FILE_ROOTS=/`.
- The browser gets an **HttpOnly, SameSite=Strict** session cookie it cannot
  read, so an injected script cannot steal the session and a cross-site request
  never carries it. Sessions last 12 hours, are held in memory only (a restart
  signs everyone out), and are stored as a SHA-256 digest rather than the token.
- Failed sign-ins share the agent's lockout: 10 attempts locks that client out
  for 5 minutes. Unknown usernames are verified against a decoy hash so the
  response time cannot be used to enumerate accounts.
- **Creating the first account requires the agent token**, and is only possible
  while no account exists. There is no open registration endpoint.

Create it from the browser on first visit, or directly:

```bash
curl -X POST http://127.0.0.1:46509/api/v1/auth/bootstrap   -H "Authorization: Bearer $(sudo grep -oP 'AGENT_TOKEN=\K.*' /opt/vpsgui/agent/agent.env)"   -H 'Content-Type: application/json'   -d '{"username":"admin","password":"choose-something-long"}'
```

The agent token keeps working alongside this for the SDKs and scripts, and it
remains root-equivalent - dashboard accounts do not replace it or reduce it.

**Roles.** Every account has a role, and the agent checks it on every request:

| Role | May | Root-equivalent |
|---|---|---|
| `viewer` | Read monitoring and inventory data: telemetry, processes, service, container, image and package lists, nodes, storage and network information, reverse-proxy rules, detected databases, the catalog, deployments and backup names, jobs, workflows, health, topology. | No |
| `developer` | Everything `viewer` can, plus list, read and download files, control containers and images, and run deployments. | No |
| `devops` | Everything `developer` can, plus write, upload, rename and delete files, drive services, the firewall and reverse-proxy rules, take and restore backups, and install packages; and read the firewall, host accounts, SSH keys and audit log. | **Yes** |
| `admin`, `owner` | Everything, including the shell and the encrypted secret store. | **Yes** |

Writing files or installing packages is enough to take over the host, so `devops`, `admin` and `owner` are
root-equivalent; `viewer` and `developer` cannot change a file, install anything, run a command or read a
secret. Anything the table does not name needs `admin` or `owner`, so a new endpoint is closed to the lower
roles until someone classifies it. The agent token is not a role and can do everything.

Add accounts with `vpsgui create <username> --role <role>` (see [Command line](#command-line)). The console
does not keep the agent token: after sign-in it uses the HttpOnly session cookie only.

---

## Setup

Pick the method that fits the machine:

| Method | Command | Needs | Use it when |
|---|---|---|---|
| **Installer** | `curl -fsSLo vpsgui-install.sh https://vpsgui.dev/install.sh && sudo sh vpsgui-install.sh` | systemd, glibc 2.28+, a published release | Any systemd Linux; you want a menu and a checksum-verified download. |
| **`.deb` / `.rpm`** | `apt install vpsgui` / `dnf install vpsgui` | The repository published (see [status](#project-status)), or the release asset | Debian-family or RHEL-family hosts, managed by the package manager. |
| **From source** | `git clone ... && sudo ./run.sh` | Node.js 18+, Debian-family | You are developing, or want the newest commit. |
| **Agent only** | `agent/install.sh` | root | An extra host managed from a console you already run. |

**Prebuilt packages** need no Node.js, git or build step: a `.deb` for Debian/Ubuntu, an `.rpm` for
RHEL/Rocky/Alma/Fedora, and a portable installer for other systemd distributions (glibc 2.28+; x86-64,
arm64 and 32-bit ARM). See [Linux installation](docs/LINUX_INSTALLATION.md) for the commands, what was
tested, and what is not covered.

**One line for any systemd distribution** (it saves the installer to disk, so you can read it, then opens
a menu: install, upgrade, a specific version, or remove):

```bash
curl -fsSLo vpsgui-install.sh https://vpsgui.dev/install.sh && sudo sh vpsgui-install.sh
```

To build from source instead, requires **Node.js 18+**. Clone, then run the deploy script as root - it installs dependencies,
builds the frontend, publishes it to `/var/www/vpsgui/dist`, installs the agent as a systemd
service, and configures nginx:

```bash
git clone https://github.com/NotGamerPratham/vpsgui.git && cd vpsgui && sudo ./run.sh
```

To install only the agent on an additional Linux host, download and **read the script before running
it as root** - piping a remote script straight into `sudo bash` executes whatever the URL returns at
that moment, with no chance to inspect it:

```bash
curl -fsSLO https://raw.githubusercontent.com/NotGamerPratham/vpsgui/main/agent/install.sh
```

```bash
less install.sh && sudo bash install.sh
```

The installer prints an agent token on completion. Open the console and create the first account: the page
asks for that token once, sends it with that one request, and does not keep it. The `vpsgui` command and the
SDKs use the token too; without it every privileged endpoint returns `401`.

---

## Features

- **Nodes & Infrastructure Matrix**: Manage Linux VPS hosts, Docker servers, and Kubernetes clusters in grid, table, or dynamic 4-way comparison matrix views.
- **Interactive Topology Map**: Visual node graph rendering path connections (**Internet -> Load Balancers -> Compute Nodes -> Docker Engines & PostgreSQL Clusters**).
- **Spotlight Command Palette (`Ctrl+K`)**: VS Code inspired spotlight search modal for nodes, containers, system logs, and quick actions.
- **SSH Workbench Split Terminal**: Multi-tab terminal workbench with interactive command execution and saved snippet bar.
- **VS Code File Explorer**: Browse node filesystem trees (`/etc`, `/opt/stacks`), edit config files, and inspect permissions.
- **Open Infrastructure Catalog**: 1-Click deployment for applications, Docker container images, OS templates, and community plugins.
- **Infrastructure as Code (IaC) Exporter**: Declarative configuration exporter for **Terraform HCL**, **Ansible Playbooks**, **Docker Compose**, **Helm Charts**, and **Cloud-Init**.
- **Real Network Diagnostics**: Real DNS-over-HTTPS (DoH) resolution via Cloudflare (`1.1.1.1`), HTTP fetch ping timing, and port inspection.
- **Secrets & HashiCorp Vault Store**: Encrypted environment variables, secret API tokens, and deployment SSH keys.
- **Multi-Theme Engine**: Pre-loaded VS Code themes including **VS Code Dark**, **Dracula**, **Catppuccin**, **Nord**, **Atom One Dark**, and **Tokyo Night**.

---

## Monorepo Architecture

```
VPSGUI/
├── apps/
│   ├── web/             # React 18 + Vite + TypeScript Web Workspace
│   ├── terminal/        # VPSGUI Terminal: an SSH terminal for desktop and phones (Rust + Tauri)
│   └── docs/            # Technical Documentation Portal
├── packages/
│   ├── ui/              # Reusable Atomic UI Component Library
│   ├── sdk/             # VPSGUI TypeScript SDK & REST Client
│   ├── types/           # Domain TypeScript Interfaces
│   └── config/          # Shared ESLint, Tailwind & TS Configuration
├── sdk/
│   ├── node/            # vpsgui - Official CLI + Node.js/TypeScript SDK (npm)
│   ├── python/          # vpsgui - Official Python SDK (PyPI)
│   ├── go/              # Go SDK (pkg.go.dev)
│   ├── rust/            # Rust SDK (crates.io)
│   └── java/            # Java SDK (JitPack, GitHub Packages)
├── backend/
│   ├── api/             # REST API Gateway & Authentication
│   ├── gateway/         # Reverse Proxy & SSL Management
│   └── telemetry/       # High-Throughput Telemetry Ingestion Engine
├── agent/
│   ├── vpsgui-agent.go  # Lightweight Go/Rust Linux VPS Daemon
│   ├── install.sh       # Automated Linux Installer Script
│   └── systemd/         # Systemd Unit File
├── docs/                # Developer Documentation Suite
├── deploy/              # Production Nginx Manifests
├── run.sh               # All-in-one Linux Setup Script
└── docker-compose.yml   # Production Docker Container Setup
```

---

## Quick Start (Development)

1. **Clone the repository**:
   ```bash
   git clone https://github.com/NotGamerPratham/vpsgui.git
   cd vpsgui
   ```

2. **Run All-In-One Setup Script**:
   ```bash
   chmod +x run.sh && ./run.sh
   ```

---

## Node or Bun

Everything here runs on **Node.js 18+** or on **Bun 1.2+**. Node is the default
and what `run.sh` installs on a server; Bun is supported for local development
and is roughly three times faster to build.

```bash
bun install && bun run test && bun --bun run build
```

`bun run <script>` executes the package scripts, but note two details:

- **`bun run` does not shim `node`.** A script that names `node` explicitly —
  such as `agent:start` - still launches Node. Use `bun run agent:start:bun` on a
  machine that has only Bun.
- **`--bun` is what makes Bun run the tooling.** Vite's binary carries a
  `#!/usr/bin/env node` shebang, which Bun honours by default, so a plain
  `bun run build` quietly builds on Node. `bun --bun run build` runs Vite itself
  on Bun.

The build output is byte-for-byte identical either way, and CI runs the whole
suite plus the agent under both runtimes.

The one place they genuinely differed: `fs.realpath` on a Windows drive root
returns `F:\` on Node and `F:` on Bun. The agent normalises that before its
path-confinement check - without it, running the agent on Bun refused to list
its own configured root.

---

## Command line

Both SDK packages install a `vpsgui` command. They are the same CLI and share
`~/.vpsgui/config.json`, so it does not matter which one wins on your `PATH`.

```bash
npm i -g vpsgui
# or
pip install vpsgui

vpsgui login vps.example.com
```

`login` reads the agent token with echo off, verifies it against the agent, and only then writes it
to disk with mode `0600` - nothing is saved if the credentials do not work.

```bash
vpsgui status                      # CPU, memory, disk, failing checks
vpsgui health                      # exits non-zero on a red check
vpsgui ps                          # docker containers
vpsgui ls /etc                     # list a directory on the host
vpsgui exec 'systemctl status nginx'
```

Add a dashboard account in one command, from any machine you have signed in on:

```bash
vpsgui create alice
```

It asks for the password twice with echo off. `vpsgui create alice <password>` also works for a quick
one, but a password typed on the command line stays in your shell history, so the command says so.
The first account on a host becomes its owner and later ones default to `admin`; `--role` picks another
(see [Roles](#dashboard-sign-in)). It needs the agent token, which a signed-in `vpsgui` already has.

Several hosts are several profiles; `--profile` works on every command. In CI, set
`VPSGUI_API_URL` and `VPSGUI_AGENT_TOKEN` instead of logging in - they take precedence over any
saved profile, so nothing touches the disk. `VPSGUI_API_URL` accepts the same forms as `vpsgui login`
(`http://127.0.0.1:46509`, `vps.example.com`, `https://vps.example.com/api/v1`); `/api/v1` is added for you.

### All commands

| Command | What it does |
|---|---|
| `vpsgui login [url]` | Save credentials for a host, after checking they work. |
| `vpsgui whoami` | Show the active profile and confirm the agent accepts it. |
| `vpsgui logout` | Forget this machine's copy of the token. |
| `vpsgui profiles`, `vpsgui use <profile>` | List saved hosts; switch the default one. |
| `vpsgui status` | CPU, memory, disk, and any failing checks. |
| `vpsgui health` | Every health check. Exits non-zero on a red one, so it works as a cron job or CI gate. |
| `vpsgui ps` | Docker containers. |
| `vpsgui ls [path]` | List a directory on the host. |
| `vpsgui exec <command>` | Run a shell command on the host. Exits non-zero when the command does. |
| `vpsgui create <username> [password]` | Create a dashboard account. `--role` sets what it may do. |
| `vpsgui device add <name> --host user@host[:port]` | Save an SSH device. Asks for the password once and keeps it, so it never asks again. `--key <path>` uses a key instead. |
| `vpsgui device ls`, `show`, `edit`, `rename`, `rm` | Manage saved devices (stored in `~/.vpsgui/devices`). |
| `vpsgui ssh <device> [command]` | Open a shell or run one command. No password prompt for a saved device. |
| `vpsgui scp <device>:<path> <local>` | Copy files either way (`--recursive` for folders). `vpsgui sftp <device>` for the interactive client. |
| `vpsgui forward <device> --local 8080:localhost:80` | Port forward; `--remote` and `--socks` too. |
| `vpsgui snippet add\|ls\|run\|rm` | Saved commands. Run one on a device, or set one as a device's `--startup`. |
| `vpsgui key gen\|ls\|pub\|copy\|rm` | Create SSH keys and install one on a device. |
| `vpsgui known-hosts [rm <host>]` | Fingerprints trusted so far. |

Devices carry the VPSGUI Terminal app's host features (jump hosts, proxy, agent forwarding, startup snippet,
environment variables, user certificates, UTF-8) without its theme. A saved password sits in a plain `0600`
file, so prefer `--key`, or pass `--no-save-password` to be asked each time. The Python CLI does not have the
device commands yet; use the npm one.

Every command takes `--profile <name>`. Output is plain text when piped, colour only on a terminal, and
`NO_COLOR` is respected.

## Terminal app

[`apps/terminal`](apps/terminal) is **VPSGUI Terminal**: an SSH terminal for your servers on Windows,
macOS, Linux, Android and iOS, from one codebase. It is a different thing from the console's terminal,
which runs commands through the agent over HTTP; this one is a real SSH client.

The SSH connection, host-key checking and storage are Rust ([russh](https://github.com/Eugeny/russh) on
[Tauri 2](https://tauri.app)). The window is a thin [xterm.js](https://xtermjs.org) terminal with one side
panel: **Hosts**, **Snippets** (click to type a saved command, the play button also presses Enter),
**History** and **Themes**. On a phone the panel is a bottom sheet and a key row (Esc, Tab, Ctrl, arrows,
`| / - ~ $`) sits above the keyboard.

| Platform | Get it | State |
|---|---|---|
| Windows | [vpsgui.dev/download](https://vpsgui.dev/download) (`.exe` or `.msi`) | 0.4.0 released; run on Windows 11. |
| macOS, Linux | `.dmg` (Apple silicon or Intel); AppImage, `.deb` or `.rpm` | 0.4.0 released, built by CI. |
| Android | Universal `.apk` (arm64, armv7, x86, x86_64) | 0.4.0 released, signed with the project's key; not yet run on a device by the maintainer. |
| iOS | `bun run tauri ios build` on a Mac with an Apple Developer account | Not built. Needs the publisher's credentials. |

**Security**

- You verify the server. The first time you connect you see its SHA-256 fingerprint and must trust it.
  A server whose key **changes** is refused outright with the old and new fingerprints shown.
- No password is ever stored; passwords and passphrases are asked for when you connect. A private key is
  remembered by its path and never copied; a pasted key lasts for one connection.
- The window's permission set is `core:default` only (its own commands and events), with a strict
  content-security policy.

**Built to be light**

- Output is flow-controlled: the core stops reading from the server while 256 KiB is waiting to be drawn,
  so `cat` on a huge file cannot fill a small device's memory. Output is binary end to end and drawn once
  per frame.
- Scrollback is bounded (5,000 lines; 1,000 on a device with 2 GB of RAM or less). The GPU renderer is
  loaded only where it is affordable.
- Animation is transform and opacity only, and switches off for reduced motion and on small devices.
- Measured on Windows 11, idle with a session open: about 5 MB for the Rust core and about 225 MB for the
  whole app, nearly all of it the system web view. It has not yet been measured on a 1 GB phone.

**Develop** (Rust, Bun and your platform's [Tauri prerequisites](https://tauri.app/start/prerequisites/)):

```bash
cd apps/terminal
bun install
bun run tauri dev          # the app, with hot reload
bun run test               # interface tests
(cd src-tauri && cargo test)   # storage and SSH tests (an in-process SSH server)
```

More in [`apps/terminal/README.md`](apps/terminal/README.md).

---

## SDK Packages

VPSGUI provides official SDK client libraries for programmatic API access.

### Node.js / TypeScript (`vpsgui`)

```bash
npm install vpsgui
```

```typescript
import { VpsguiClient } from 'vpsgui';

const client = new VpsguiClient({
  baseUrl: 'https://your-vps-ip/api/v1',
  token: process.env.VPSGUI_AGENT_TOKEN,
});

const nodes = await client.nodes.list();
const containers = await client.docker.listContainers();
const telemetry = await client.system.telemetry();
```

[View full Node SDK docs](sdk/node/README.md)

### Python (`vpsgui`)

```bash
pip install vpsgui
```

```python
import os
from vpsgui import VpsguiClient

client = VpsguiClient(
    base_url="https://your-vps-ip/api/v1",
    token=os.environ["VPSGUI_AGENT_TOKEN"],
)

nodes = client.nodes.list()
containers = client.docker.list_containers()
telemetry = client.system.telemetry()
```

[View full Python SDK docs](sdk/python/README.md)

### Go

```bash
go get github.com/NotGamerPratham/vpsgui/sdk/go@latest
```

```go
c, err := vpsgui.New("https://your-vps-ip/api/v1", os.Getenv("VPSGUI_AGENT_TOKEN"))
t, err := c.System.Telemetry(ctx)
containers, err := c.Docker.Containers(ctx)
```

[View full Go SDK docs](sdk/go/README.md)

### Rust

```bash
cargo add vpsgui
```

```rust
let c = vpsgui::Client::new("https://your-vps-ip/api/v1", std::env::var("VPSGUI_AGENT_TOKEN").ok())?;
let t = c.telemetry()?;
let containers = c.containers()?;
```

[View full Rust SDK docs](sdk/rust/README.md)

### Java

Java 11 or newer, from JitPack (no login needed):

```xml
<!-- repository: https://jitpack.io -->
<dependency>
  <groupId>com.github.NotGamerPratham</groupId>
  <artifactId>vpsgui</artifactId>
  <version>sdk-java-v0.1.0</version>
</dependency>
```

```java
VpsguiClient c = new VpsguiClient("https://your-vps-ip/api/v1", System.getenv("VPSGUI_AGENT_TOKEN"));
Models.Telemetry t = c.telemetry();
List<Models.Container> containers = c.containers();
```

Also on GitHub Packages as `dev.vpsgui:vpsgui` (which needs a GitHub token to download). Not on Maven
Central yet. [View full Java SDK docs](sdk/java/README.md)

The Go, Rust and Java SDKs cover the common calls with types (telemetry, processes, Docker, files,
exec, accounts) and give a raw-JSON escape hatch for the rest. CI runs all three against a real agent.

---

## Technical Documentation

- [Architecture Overview](docs/ARCHITECTURE.md)
- [Linux Installation (apt, dnf, installer)](docs/LINUX_INSTALLATION.md)
- [Linux Agent Installation](docs/AGENT_INSTALLATION.md)
- [REST API Reference](docs/API_REFERENCE.md)
- [Developer Guide](docs/DEVELOPMENT.md)
- [Security Model](docs/SECURITY.md)
- [Terminal app](apps/terminal/README.md)
- [Changelog](CHANGELOG.md)
- [Wiki](https://github.com/NotGamerPratham/vpsgui/wiki) (installation, configuration, authentication, CLI and SDKs, API, troubleshooting)
- [Website](https://vpsgui.dev)

---

## Project status

What has and has not been run, so nothing here is read as more than it is:

- **Console and agent.** The repository's test suite (464 tests, including an agent started as a real
  process) passes locally, and CI runs it on every change.
- **Packages and installer.** Smoke-tested on Ubuntu 22.04 and 26.04 and Rocky Linux 8.10 and 9.8 (see
  [Linux installation](docs/LINUX_INSTALLATION.md)). No tagged release exists yet, and the installer
  downloads a release, so installing with it needs one. The signed apt and dnf repositories are not
  published until a signing key is configured. The package smoke test is currently failing on GitHub's
  runners (nginx does not answer on port 80 there); it has not been root-caused.
- **`vpsgui create` and roles.** Both CLIs were run against a real agent and the new account signed in. The
  agent enforces roles on every route (a test runs the whole role-by-route table against a real agent).
- **Terminal app.** Tested against an in-process SSH server and once against a real OpenSSH 10.2 server on
  Windows. Not yet run on Android or iOS, and its CI workflow has not run yet.

---

## Hosting Sponsor

<p align="center">
  <a href="https://ngpcloud.in">
    <img src="website/public/sponsors/ngp-cloud.svg" alt="NGP Cloud" height="96" />
  </a>
</p>

Hosting for VPSGUI is sponsored by **[NGP Cloud](https://ngpcloud.in)**: game server, VPS and Discord
bot hosting, with servers in Mumbai. NGP Cloud is run by VPSGUI's author, so this is a disclosure as
much as a thank-you, not an independent endorsement. The logo is NGP Cloud's official file, used
unmodified under its [brand guidelines](https://ngpcloud.in/brand).

---

## 💖 Sponsor VPSGUI Development

VPSGUI is 100% free and open-source software created and maintained by **[NotGamerPratham](https://notgamerpratham.com)**. If VPSGUI saves you time or powers your server infrastructure, consider sponsoring its ongoing development!

<p align="center">
  <a href="https://buymeacoffee.com/notgamerpratham">
    <img src="https://img.shields.io/badge/Buy%20Me%20a%20Coffee-notgamerpratham-FFDD00?style=for-the-badge&logo=buymeacoffee&logoColor=black" alt="Buy Me a Coffee" />
  </a>
  <a href="https://github.com/sponsors/NotGamerPratham">
    <img src="https://img.shields.io/badge/Sponsor%20VPSGUI-GitHub%20Sponsors-EA4AAA?style=for-the-badge&logo=githubsponsors&logoColor=white" alt="Sponsor VPSGUI on GitHub Sponsors" />
  </a>
  <a href="https://notgamerpratham.com">
    <img src="https://img.shields.io/badge/Support%20Author-NotGamerPratham-FF4655?style=for-the-badge&logo=github&logoColor=white" alt="Support Author NotGamerPratham" />
  </a>
</p>

Want to contribute to VPSGUI? Check out our [CONTRIBUTING.md](CONTRIBUTING.md) guide!

---

## Author & License

Developed by **[NotGamerPratham](https://notgamerpratham.com)**.

VPSGUI is open-source software released under the [MIT License](LICENSE).

