# Linux Packaging and Distribution

How VPSGUI is packaged for Linux, how to install it, how releases are published, and why it is
not (yet) installable with a bare `apt install vpsgui`.

> The step-by-step install commands live in [docs/LINUX_INSTALLATION.md](https://github.com/NotGamerPratham/vpsgui/blob/main/docs/LINUX_INSTALLATION.md).
> This page explains the design, the release process and the decisions behind it.

## At a glance

| Format | Distros | Architectures | Install |
|---|---|---|---|
| `.deb` + apt repo | Debian, Ubuntu, Mint, Pop!_OS, Raspberry Pi OS, Kali | amd64, arm64, armhf | `apt install vpsgui` |
| `.rpm` + dnf repo | RHEL, Rocky, Alma, CentOS Stream, Fedora | x86_64, aarch64 | `dnf install vpsgui` |
| Tarball + `install.sh` | any systemd distro with glibc 2.28+ | x64, arm64, armv7l | `sudo sh install.sh` |

All three bundle **Node.js 22**, installed at `/opt/vpsgui/node` and used only by the agent. The
host's own Node (old, missing or conflicting) never matters and is never touched.

**Requirements:** systemd, glibc 2.28 or newer (Debian 10, RHEL 8, Ubuntu 20.04 and later), nginx
and openssl (installed for you). **Not supported:** Alpine and other musl distros, RHEL 7,
Debian 9 and Ubuntu 18.04, hosts without systemd.

## How it is built

```
scripts/lib/node-bundle.sh     one pinned Node.js version + SHA-256 per architecture
scripts/lib/stage-payload.sh   agent, console, nginx template, setup script
packaging/common/              vpsgui-agent.service, vpsgui-setup (shared configuration step)
packaging/debian/              postinst / prerm / postrm
packaging/rpm/vpsgui.spec      RPM spec
scripts/build-deb.sh           -> out/vpsgui_<ver>_<arch>.deb
scripts/build-rpm.sh           -> out/vpsgui-<ver>-1.<arch>.rpm
scripts/build-tarball.sh       -> out/vpsgui-<ver>-linux-<arch>.tar.gz
scripts/build-apt-repo.sh      signed apt repository
scripts/build-rpm-repo.sh      signed yum/dnf repository
scripts/install.sh             the portable installer (shipped as a release asset)
```

Key design points:

- **One Node pin for every format.** The version and per-architecture SHA-256 live in a single
  file, so the `.deb`, `.rpm` and tarball can never disagree. A download that fails its hash is
  refused.
- **Any host builds any architecture.** The only architecture-specific part is the downloaded Node
  binary, so one CI runner builds everything.
- **Dependencies are measured, not guessed.** The glibc floor (2.28) and libstdc++ floors (GCC 5,
  or GCC 9 on armhf) come from the symbols the real binaries import. rpm derives its requirements
  from the bundled binary automatically, so a host that is too old is refused at install time
  instead of getting an agent that cannot start.
- **One setup script.** `vpsgui-setup` does the token, nginx vhost, SELinux boolean, service start
  and verification for the `.rpm` and the installer. The `.deb` has the equivalent in its
  `postinst`; a test fails if the two disagree about the env-file keys.

## What an install does

| Path | Contents |
|---|---|
| `/opt/vpsgui/node/` | bundled Node.js |
| `/opt/vpsgui/agent/` | agent code and state: `agent.env` (the token, mode 0600), `users.db`, secret store |
| `/var/www/vpsgui/dist/` | the built console |
| nginx vhost | `sites-available/vpsgui` (Debian-style nginx) or `conf.d/vpsgui.conf` (elsewhere) |
| `vpsgui-agent.service` | systemd unit, enabled and started |

Behaviours worth knowing:

- The token is generated once and **never regenerated** on upgrade or reinstall.
- An nginx vhost you edited is never overwritten.
- The RHEL family installs nginx stopped; the setup step starts and enables it.
- If the stock `nginx.conf` claims `default_server` (RHEL 8 does), only that word is removed from
  the stock welcome site, with a backup at `nginx.conf.vpsgui-bak`.
- With SELinux enforcing, `httpd_can_network_connect` is enabled; with firewalld and port 80
  closed, the command to open it is printed but not run.
- `/var/backups/vpsgui` is never touched by any install, upgrade, removal or purge.

## Verification status

| Distribution | glibc | Run | Result |
|---|---|---|---|
| Ubuntu 26.04 | 2.43 | `.deb` smoke test, `install.sh` smoke test | passed, passed (34 checks) |
| Ubuntu 22.04 | 2.35 | `.deb`, apt install from a signed repo | passed |
| Rocky 9.8 | 2.34 | `.rpm`, dnf from a signed repo, `install.sh` | passed, passed, passed (34) |
| Rocky 8.10 | 2.28 | `.rpm`, dnf from a signed repo, `install.sh` | passed, passed, passed (34) |

**Not verified:** the arm64/aarch64/armhf packages were built but never run on ARM hardware; SELinux
in enforcing mode; Fedora, openSUSE, Arch, Debian 10 to 12, Ubuntu 20.04/24.04; the GitHub Actions
workflow and the GitHub Pages deployment have never run. The signed-repository tests used a
throwaway key and a local `file://` repo.

### Smoke tests

Each format has a destructive end-to-end test that installs for real on a systemd host and removes
it again:

```bash
sudo bash scripts/smoke-deb.sh       out/vpsgui_<ver>_amd64.deb
sudo bash scripts/smoke-rpm.sh       out/vpsgui-<ver>-1.x86_64.rpm
sudo bash scripts/smoke-installer.sh out/vpsgui-<ver>-linux-x64.tar.gz
```

They check the service, token mode, nginx, that the **console and a static asset really load**,
authentication, security headers, a 12 MB upload, token persistence across reinstall, removal, and
that the filesystem root's mode is unchanged. CI runs the first and last; run `smoke-rpm.sh` by
hand on a Rocky/Alma VM before a release, since a GitHub runner has no dnf.

### Lesson: the root directory bug

An early installer archived its staging directory as `./` (a private `mktemp -d`, mode 0700).
Extracting it as root onto `/` made tar chmod the real root directory to 0700, so nginx's workers
could not read any file and the console returned 500. The first installer test missed it because it
only looked for security headers, which nginx adds to its own error pages. The fix is twofold: the
archive names `etc opt usr var` instead of `.`, and extraction uses `--no-overwrite-dir`. The smoke
tests now check the console really loads and `/` is unchanged; reintroducing the bug makes them
fail.

## Releasing

Everything is built by `.github/workflows/packages.yml`:

1. **build**: builds all formats and architectures, smoke-tests the `.deb` and the installer.
2. **release-asset** (on a published release): attaches every package, `install.sh` and
   `SHA256SUMS` to the release.
3. **repos** (on a published release, if the signing key is configured): builds the signed apt and
   yum repositories, keeps every previously published version, and pushes to `gh-pages`.

### One-time maintainer setup

1. Create a dedicated signing key (never a personal one) and publish its fingerprint:
   ```bash
   gpg --quick-generate-key "VPSGUI package repository <you@example.com>" rsa4096 sign 3y
   gpg --armor --export-secret-keys <KEY_ID>
   gpg --fingerprint <KEY_ID>
   ```
2. Add repository secrets `APT_GPG_PRIVATE_KEY` and, if the key has a passphrase,
   `APT_GPG_PASSPHRASE`. One key signs both repositories.
3. Cut the first release (this creates `gh-pages`), then enable Pages:
   Settings, Pages, Deploy from a branch, `gh-pages` / root.

Until step 2 is done, releases still build and attach everything; only the repository step is
skipped, with a notice.

The apt repository is `.../vpsgui/apt`, the yum repository `.../vpsgui/rpm`, the public key
`.../vpsgui/key.gpg` and the drop-in repo file `.../vpsgui/vpsgui.repo`. Key rotation means
re-importing the key on clients.

The same `gh-pages` branch also serves the project website at its root; see [[Website]]. Each workflow
replaces only the files it owns and both publish through one concurrency group.

## Why not just `apt install vpsgui`?

Packages like `neofetch` install with no setup because they live in the distribution's own archive,
which every machine already trusts and has configured. Any third-party package (Docker, Chrome,
NodeSource) needs a one-time "add the repository and key" step. That is what the VPSGUI repository
asks for: three lines, then `apt install` and `apt upgrade` work normally.

### Getting into the official archives

Possible in principle, not currently realistic:

| Requirement | Where VPSGUI stands |
|---|---|
| No bundled prebuilt Node binary | Bundles Node 22 |
| Builds from source with archive-packaged dependencies only | 88 production npm packages (432 with build tools); of the direct imports only `react`, `react-dom` and `typescript` are packaged in Debian; `recharts`, `zustand`, `framer-motion`, `lucide-react`, `date-fns`, `cmdk`, `vite` and `tailwindcss` are not |
| A Debian maintainer or sponsor, plus review | None yet |

Each missing library would need its own reviewed and maintained Debian package, a year or more of
work, and large JavaScript stacks are often declined. Fedora has the same shape of process.

### Cheaper channels to consider instead

- **Ubuntu PPA**: Launchpad builds it; users run `add-apt-repository` then `apt install`.
- **Fedora Copr**: `dnf copr enable` then `dnf install`.
- **Arch AUR**: a short `PKGBUILD`.
- **A one-line bootstrap** that adds the repository and installs in one step.

If the official route is wanted later, the first steps are an ITP (Intent To Package) bug in Debian
and finding a sponsor; revisit once the project has real users.

## Troubleshooting

| Symptom | Likely cause and fix |
|---|---|
| `apt`/`dnf` refuses the package, naming `libc6` or `GLIBC_2.28` | The host is older than glibc 2.28; use the manual install from the README |
| Console loads but every API call is 502 | SELinux enforcing: `setsebool -P httpd_can_network_connect 1`; check `ausearch -m avc -ts recent` |
| `http://<ip>/` shows the nginx welcome page | Another site owns `default_server`; set `server_name` in the vpsgui vhost |
| Nothing answers on port 80 from another machine | firewalld: `firewall-cmd --permanent --add-service=http && firewall-cmd --reload` |
| `vpsgui: nginx is not running and could not be started` | Something else holds port 80: `ss -tlnp \| grep ':80 '` |
| Agent not answering on 46509 | Another process holds the port (an old pm2 install): `ss -tlnp \| grep 46509` |
| Installer says the checksum mismatched | Do not install; re-download, and compare against the release's `SHA256SUMS` |
| Console 500, nginx log shows `Permission denied` on `/var/www/...` | Check `stat -c %a /` is 755; an old installer build could set it to 700 (`chmod 755 /`) |

## Removing

| Method | Command | Keeps |
|---|---|---|
| apt | `apt remove vpsgui` | token, accounts, secrets |
| apt | `apt purge vpsgui` | nothing (backups still kept) |
| dnf | `dnf remove vpsgui`, then `rm -rf /opt/vpsgui` to wipe state | RPM has no purge |
| installer | `install.sh --uninstall` / `--uninstall --purge` | token unless `--purge` |

`/var/backups/vpsgui` is never deleted by any of them.
