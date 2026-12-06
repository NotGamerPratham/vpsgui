# FAQ

## General

**What is VPSGUI?**
A self-hosted web console for one Linux server and its Docker containers, backed by a small agent
that reads real data from the host. See [[Architecture]].

**Is it free?**
Yes. It is open source under the MIT License.

**Does it show fake data?**
No. If the agent is unreachable the console shows the error and an empty state. It never fills in
invented readings about your server.

**Can it manage several servers?**
The CLI and SDKs support several named profiles, one per host (`--profile <name>` on every
command). Each agent reports on the host it runs on.

**Is there an app for SSH from my phone or laptop?**
Yes: [[VPSGUI Terminal|Terminal-App]], for Windows, macOS, Linux, Android and iOS. It is a real SSH
client with a Rust core, so it works with any server that runs `sshd`. It has been run on Windows
against OpenSSH; it has not yet been run on a phone.

## Installing

**Which install method should I use?**
`apt` on Debian-family systems, `dnf` on the RHEL family, the installer on anything else with systemd
and glibc 2.28+. See [[Installation]].

**Why do I have to add a repository first? Other tools install with a bare `apt install`.**
Tools like `neofetch` live in your distribution's own archive, which every machine already trusts.
Any third-party package (Docker, Chrome, VPSGUI) needs a one-time "add the repository and its key"
step. Getting into the official archives would require rebuilding the whole console from
Debian-packaged dependencies; today most of its JavaScript libraries are not packaged there. Details
on [[Linux Packaging|Linux-Packaging]].

**Do I need Node.js on the server?**
Not for the packaged installs. They bundle Node.js 22 under `/opt/vpsgui/node` and use it only for
the agent; your system Node is never touched.

**Does it run on Alpine, or on a Raspberry Pi?**
Alpine (musl) is not supported by the packages. Raspberry Pi OS is, on 32- and 64-bit ARM, but the ARM
packages have been built and checked, not yet run on real ARM hardware.

**Which distributions have you actually tested?**
Ubuntu 26.04 and 22.04, Rocky Linux 8.10 and 9.8. Everything else is expected to work by the
dependency check but has not been run. The current table is on [[Linux Packaging|Linux-Packaging]].

**Can I use Docker Compose?**
The repository ships a `Dockerfile` and a `docker-compose.yml`. The agent reports on the machine it
runs on (its `/proc`, systemd and Docker socket), so run it on the host you want to manage.

**Is it safe to pipe the installer into `sudo`?**
The documented command saves it to a file first, so you can read it:
`curl -fsSLo vpsgui-install.sh https://vpsgui.dev/install.sh && sudo sh vpsgui-install.sh`. Piping it
straight into `sudo` would run whatever the URL returns at that moment, unread. The script runs nothing
until it has fully arrived, and it verifies the release tarball against `SHA256SUMS` (which proves the
download is intact, not that the release is authentic; use the signed apt or dnf repository for that).

## Security

**How secure is it?**
The agent token is equivalent to a root password; dashboard accounts are a sign-in gate on top of it.
Put it behind HTTPS and a VPN or authenticating proxy. Full model: [[Security Model|Security-Model]].

**How do I add another dashboard user?**
`vpsgui create <username>` from a machine where you ran `vpsgui login`. It asks for the password twice
with echo off. See [[Authentication]].

**Does it have roles, MFA or SSO?**
Roles, yes: five of them, enforced by the agent on every request (see [[Authentication]]). MFA and SSO, no: put an authenticating proxy (oauth2-proxy, Authelia, Cloudflare Access) or a VPN in front.

**Can I turn off the web terminal?**
Yes: `AGENT_ENABLE_SHELL=0`, then restart the agent. See [[Configuration]].

**Can the file manager read `/etc/shadow`?**
No. Credential files and the agent's own state files are on a deny list that applies even with
`AGENT_FILE_ROOTS=/`.

**Where do I report a vulnerability?**
[GitHub private vulnerability reporting](https://github.com/NotGamerPratham/vpsgui/security/advisories/new).
Not a public issue, and not `security@vpsgui.dev`, which has no DNS and bounces.

## Operating

**How do I sign in the first time?**
Open the console and create the first dashboard account; the page asks for the agent token once and does not keep it. See
[[Getting Started|Getting-Started]].

**I upgraded and was signed out.**
Sessions are held in memory, so any agent restart signs everyone out. Your token and accounts are kept.

**Does uninstalling delete my backups?**
Never. `/var/backups/vpsgui` is not touched by any install, upgrade, removal or purge.

**How do I script it?**
The `vpsgui` CLI and SDKs for Node, Python, Go, Rust and Java. See [[CLI and SDKs|CLI-and-SDKs]].

## Contributing

**How do I run it locally?**
Start the agent and the console, then paste the token. See [[Development]].

**Where is the website source?**
`website/`. It is a separate app. See [[Website]].
