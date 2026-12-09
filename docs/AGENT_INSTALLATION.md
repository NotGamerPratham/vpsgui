# Agent installation

The agent is a Node.js daemon (`agent/server.js`) that serves the API the console and the CLIs talk to on
`127.0.0.1:46509`. There is no separate agent binary to download: it ships inside the Linux packages and the
install tarball.

## Recommended: the installer

```bash
curl -fsSLo vpsgui-install.sh https://vpsgui.dev/install.sh && sudo sh vpsgui-install.sh
```

It installs the newest console release (`vX.Y.Z`), checks the SHA-256 of the download against `SHA256SUMS`,
and sets up the `vpsgui-agent` systemd service and nginx. Pass `--version X.Y.Z` to choose a release.

## From a package

Take the `.deb` or `.rpm` for your architecture from the [releases page](https://github.com/NotGamerPratham/vpsgui/releases) (a `vX.Y.Z` release,
not a `terminal-v...` one) and install it with your package manager. See [LINUX_INSTALLATION.md](LINUX_INSTALLATION.md).

## From source

```bash
git clone https://github.com/NotGamerPratham/vpsgui && cd vpsgui
npm install && npm run build
sudo ./run.sh
```

`run.sh` copies the agent to `/opt/vpsgui/agent`, writes `agent.env` (the token and file roots) and enables the
service. Re-running it on an existing install keeps the token. Supported systems and options are in
[LINUX_INSTALLATION.md](LINUX_INSTALLATION.md) and the wiki's *Installation* page.
