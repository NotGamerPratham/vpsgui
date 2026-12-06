# VPSGUI

A self-hosted web console for a Linux server and its Docker containers. A small agent on the host
reports **real** telemetry read from `/proc` and exposes a shell, a file manager, Docker, systemd
services, firewall rules, an encrypted secret store and backups, all behind a token and nginx.

> **The agent token is equivalent to a root password.** Serve the console over HTTPS, keep the agent
> on loopback, and put the UI behind a VPN, firewall or authenticating proxy.
> Read the [[Security Model|Security-Model]] before you deploy.

## Start here

| I want to... | Go to |
|---|---|
| Install it and sign in for the first time | [Getting Started](Getting-Started) |
| Pick the right install method for my distro | [Installation](Installation) |
| Understand the apt / dnf / installer packages | [Linux Packaging](Linux-Packaging) |
| Change a setting (file roots, shell access, upload size) | [Configuration](Configuration) |
| Create or recover a login | [Authentication](Authentication) |
| Script it from a terminal, Node, Python, Go, Rust or Java | [CLI and SDKs](CLI-and-SDKs) |
| SSH into a server from my phone or laptop | [Terminal App](Terminal-App) |
| Call the agent directly | [API Reference](API-Reference) |
| See how the pieces fit | [Architecture](Architecture) |
| Upgrade or move an install | [Deployment and Upgrades](Deployment-and-Upgrades) |
| Fix something that is not working | [Troubleshooting](Troubleshooting) |
| Work on the code | [Development](Development) |
| Understand the project website | [Website](Website) |

## At a glance

- **Console:** React 18, TypeScript, Vite, Zustand, Tailwind CSS. Static files served by nginx.
- **Agent:** one zero-dependency Node.js process (`agent/server.js`), listening on `127.0.0.1:46509`,
  run by systemd as `vpsgui-agent`.
- **Install on any systemd Linux with glibc 2.28+:** `apt install vpsgui`, `dnf install vpsgui`, or
  the portable installer. All of them bundle Node.js 22, so the host's own Node does not matter.
- **Terminal app:** [VPSGUI Terminal](Terminal-App) is a separate SSH terminal for Windows, macOS, Linux,
  Android and iOS, with a Rust core. It verifies server fingerprints with you and stores no passwords.
- **Honest by design:** when the agent is unreachable the console shows the error and an empty state,
  never invented data about your server.

## Status

The packaging and verification status (which distributions have actually been tested, and which have
only been built) is kept on [[Linux Packaging|Linux-Packaging]]. Anything not listed there as tested
has not been run.

## Hosting sponsor

<a href="https://ngpcloud.in"><img src="https://raw.githubusercontent.com/NotGamerPratham/vpsgui/main/website/public/sponsors/ngp-cloud.svg" alt="NGP Cloud" height="72" align="left" hspace="12" /></a>
Hosting for VPSGUI is sponsored by [NGP Cloud](https://ngpcloud.in), which is run by the project's
author. See [Sponsors](Sponsors) for the disclosure and ways to support the project.

<br clear="left" />

## Project links

[Source](https://github.com/NotGamerPratham/vpsgui) ·
[Releases](https://github.com/NotGamerPratham/vpsgui/releases) ·
[Website](https://vpsgui.dev/) ·
[Report a vulnerability](https://github.com/NotGamerPratham/vpsgui/security/advisories/new)
