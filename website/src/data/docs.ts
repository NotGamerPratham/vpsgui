/**
 * Documentation content, kept as data so the page, its table of contents and
 * the build-time sitemap all read from one place.
 *
 * Every default, limit and variable name below was read out of `agent/server.js`
 * and `agent/install.sh` rather than recalled. If the agent changes, these
 * change with it.
 */

export type DocBlock =
  | { kind: 'p'; text: string }
  | { kind: 'code'; language: string; code: string; filename?: string }
  | { kind: 'list'; items: string[] }
  | { kind: 'note'; tone: 'info' | 'warn' | 'danger'; text: string }
  | { kind: 'table'; head: string[]; rows: string[][] };

export interface DocSection {
  id: string;
  title: string;
  /** Grouping label for the sidebar. */
  group: string;
  blocks: DocBlock[];
}

export const docSections: DocSection[] = [
  {
    id: 'overview',
    title: 'How it fits together',
    group: 'Getting started',
    blocks: [
      {
        kind: 'p',
        text: 'VPSGUI is two pieces. The **console** is a static React app - it holds no credentials and talks to nothing but the agent. The **agent** (`vpsgui-agent`) is a Node process on the host that does the actual work: reading `/proc`, shelling out, driving systemd and Docker, and touching the filesystem.',
      },
      {
        kind: 'p',
        text: 'The agent binds to `127.0.0.1:46509` and is not reachable from the network. nginx serves the console and proxies `/api/v1` to it, which means the only thing you expose is nginx.',
      },
      {
        kind: 'code',
        language: 'bash',
        filename: 'request path',
        code: `browser
  |
  |  https://vps.example.com          <- you expose this
  v
nginx  ---- static files ---->  /var/www/vpsgui/dist
  |
  |  proxy_pass /api/v1
  v
vpsgui-agent  127.0.0.1:46509       <- never exposed
  |
  v
the host: /proc, systemd, docker.sock, the filesystem`,
      },
      {
        kind: 'note',
        tone: 'danger',
        text: 'The agent token is root-equivalent. `POST /api/v1/terminal/exec` runs arbitrary commands as the agent user, so anyone with the token and a route to the agent owns the machine.',
      },
    ],
  },
  {
    id: 'requirements',
    title: 'Requirements',
    group: 'Getting started',
    blocks: [
      {
        kind: 'list',
        items: [
          'Linux with **Node.js 18 or newer**, or **Bun 1.2 or newer**. Ubuntu, Debian, CentOS/RHEL, Alpine and Arch are all fine.',
          'Root, or a user who can `sudo`. The installer writes to `/opt`, `/var/www` and the nginx config.',
          'One of `apt`, `dnf`, `apk` or `pacman` for the package views to do anything.',
          '`systemd` for service control, and a reachable Docker socket for the Docker views. Both are optional - those panels report unavailable without them.',
        ],
      },
    ],
  },
  {
    id: 'install',
    title: 'Install',
    group: 'Getting started',
    blocks: [
      {
        kind: 'p',
        text: 'One script installs dependencies, builds the console, publishes it to `/var/www/vpsgui/dist`, installs the agent under pm2 and writes an nginx vhost.',
      },
      {
        kind: 'code',
        language: 'bash',
        code: 'git clone https://github.com/NotGamerPratham/vpsgui.git && cd vpsgui && sudo ./run.sh',
      },
      {
        kind: 'p',
        text: 'Set `VPSGUI_SERVER_NAME` first if the box already serves another site, otherwise the vhost claims `default_server` and collides with it.',
      },
      {
        kind: 'code',
        language: 'bash',
        code: 'sudo VPSGUI_SERVER_NAME=vps.example.com ./run.sh',
      },
      {
        kind: 'p',
        text: 'Re-running the script on an existing install is safe. It preserves the token and file roots already in `agent.env` rather than regenerating them, and it rolls the nginx config back if `nginx -t` fails.',
      },
      {
        kind: 'p',
        text: 'On any systemd Linux with glibc 2.28 or newer there is also a portable installer. One line saves it to disk (so you can read it) and runs it. From a terminal it opens a keyboard-driven menu: install or upgrade to the latest release, install a specific version, remove and keep your data, or remove everything.',
      },
      {
        kind: 'code',
        language: 'bash',
        code: 'curl -fsSLo vpsgui-install.sh https://vpsgui.dev/install.sh && sudo sh vpsgui-install.sh',
      },
      {
        kind: 'p',
        text: 'It checks systemd, glibc and the CPU, installs nginx, openssl and curl if they are missing, downloads the matching release, verifies its SHA-256, and runs the same configuration step the `.rpm` uses. Any option (`--version`, `-y`, `--uninstall`) or running without a terminal skips the menu, so scripts and CI behave as before.',
      },
      {
        kind: 'note',
        tone: 'info',
        text: 'The installer downloads a GitHub Release, so it needs one to exist. It refuses to touch an install that apt or dnf owns, and it is saved rather than piped into `sudo sh` on purpose: a pipe would run whatever the URL returns at that moment, unread.',
      },
    ],
  },
  {
    id: 'token',
    title: 'The agent token',
    group: 'Getting started',
    blocks: [
      {
        kind: 'p',
        text: 'The installer generates a token and writes it to `/opt/vpsgui/agent/agent.env`, mode `0600`. Every endpoint except `/api/v1/health` requires it.',
      },
      {
        kind: 'code',
        language: 'bash',
        code: 'sudo cat /opt/vpsgui/agent/agent.env',
      },
      {
        kind: 'p',
        text: 'Open the console and create the first account: the page asks for this token once, sends it with that one request and does not keep it. The `vpsgui` command and the SDKs send it as an `Authorization: Bearer` header. Without it, every privileged call from them answers `401`.',
      },
      {
        kind: 'note',
        tone: 'warn',
        text: 'The sign-in screen is real authentication: accounts live in `users.db` (scrypt-hashed, mode `0600`) and sign in with an HttpOnly session cookie, and the agent enforces each account\'s role on every request. `viewer` can only read monitoring data; `developer` adds file reads and container control; `devops`, `admin` and `owner` can write files and install packages, so treat those three like a root login, and only `admin` and `owner` get the shell and the secret store.',
      },
      {
        kind: 'p',
        text: 'To rotate it, edit `AGENT_TOKEN` in `agent.env` and restart the agent. Every existing client is logged out immediately.',
      },
      {
        kind: 'code',
        language: 'bash',
        code: `sudo nano /opt/vpsgui/agent/agent.env
sudo pm2 restart vpsgui-agent`,
      },
    ],
  },
  {
    id: 'tls',
    title: 'Put it behind TLS',
    group: 'Getting started',
    blocks: [
      {
        kind: 'p',
        text: 'The token travels in a request header. Over plain HTTP anything on the network path can read it, so terminate TLS before signing in from anywhere but the machine itself.',
      },
      {
        kind: 'code',
        language: 'bash',
        code: 'sudo certbot --nginx -d vps.example.com',
      },
      {
        kind: 'p',
        text: 'Then narrow who can reach it at all. A VPN or a firewall allowlist is doing more for you here than anything in the application.',
      },
      {
        kind: 'code',
        language: 'bash',
        code: `sudo ufw allow from 10.8.0.0/24 to any port 443 proto tcp
sudo ufw deny 443/tcp`,
      },
    ],
  },
  {
    id: 'additional-hosts',
    title: 'Adding more hosts',
    group: 'Operating it',
    blocks: [
      {
        kind: 'p',
        text: 'Each machine runs its own agent with its own token, so revoking one host never touches the others. Download the installer, read it, then run it.',
      },
      {
        kind: 'code',
        language: 'bash',
        code: `curl -fsSLO https://raw.githubusercontent.com/NotGamerPratham/vpsgui/main/agent/install.sh
less install.sh
sudo bash install.sh`,
      },
      {
        kind: 'note',
        tone: 'warn',
        text: 'Read the script before running it. Piping a remote URL straight into `sudo bash` executes whatever that URL returns at that moment, with no chance to look first.',
      },
    ],
  },
  {
    id: 'configuration',
    title: 'Configuration',
    group: 'Operating it',
    blocks: [
      {
        kind: 'p',
        text: 'Everything lives in `/opt/vpsgui/agent/agent.env`. Restart the agent after editing. Exported environment variables win over the file, which wins over the defaults below.',
      },
      {
        kind: 'table',
        head: ['Variable', 'Default', 'What it does'],
        rows: [
          ['`PORT`', '`46509`', 'Port the agent listens on.'],
          ['`AGENT_HOST`', '`127.0.0.1`', 'Bind address. Leave it on loopback unless you genuinely mean to expose the agent.'],
          ['`AGENT_TOKEN`', 'generated', 'The bearer token. Root-equivalent - treat it as a root password.'],
          ['`AGENT_FILE_ROOTS`', '`/`', 'Comma-separated roots the file manager may touch. Narrow this if you can.'],
          ['`AGENT_ENABLE_SHELL`', '`1`', 'Set to `0` to disable `/terminal/exec` entirely.'],
          ['`AGENT_ALLOW_SENSITIVE_FILES`', '`0`', 'Set to `1` to bypass the credential deny-list. There is rarely a good reason.'],
          ['`AGENT_ALLOWED_ORIGINS`', 'empty', 'Extra CORS origins, comma-separated. Same-origin already works.'],
          ['`AGENT_DEPLOY_ROOTS`', '`/var/www,/opt,/srv,/home`', 'Where deployment scanning looks for git checkouts.'],
          ['`AGENT_BACKUP_DIR`', '`/var/backups/vpsgui`', 'Where backup archives are written.'],
          ['`AGENT_IPINFO_TOKEN`', 'empty', 'Optional ipinfo.io token. Geolocation works without one (1k lookups/day); a free token raises it to 50k/month. Proxied server-side so it never reaches the browser.'],
          ['`AGENT_PROCESS_MANAGER`', '`pm2`', '`pm2` or `systemd`. The installer tears down the other one to avoid a port race.'],
          ['`VPSGUI_SERVER_NAME`', '`_`', 'nginx `server_name` for the generated vhost. Read by `run.sh`, not the agent.'],
        ],
      },
    ],
  },
  {
    id: 'limits',
    title: 'Built-in limits',
    group: 'Operating it',
    blocks: [
      {
        kind: 'p',
        text: 'These are compiled into the agent rather than configurable, because each one exists to stop a single client exhausting the host.',
      },
      {
        kind: 'table',
        head: ['Limit', 'Value', 'Applies to'],
        rows: [
          ['Request body', '8 MB', '`/files/write` and every other JSON POST.'],
          ['File read', '2 MB', 'Larger files come back flagged `truncated`.'],
          ['Command output', '4 MB', 'Captured stdout plus stderr from `/terminal/exec`.'],
          ['Command timeout', '10 s', 'A command still running is killed.'],
          ['Package install timeout', '300 s', '`/system/packages/install`.'],
          ['Failed auth attempts', '10', 'Per client, before lockout.'],
          ['Lockout duration', '5 min', 'How long that client gets `429`.'],
        ],
      },
      {
        kind: 'note',
        tone: 'warn',
        text: 'A file that came back `truncated: true` is also returned `editable: false`. Do not write that content back - it would truncate the real file on disk.',
      },
    ],
  },
  {
    id: 'process-manager',
    title: 'pm2 and systemd',
    group: 'Operating it',
    blocks: [
      {
        kind: 'p',
        text: 'pm2 supervises the agent by default. Set `AGENT_PROCESS_MANAGER=systemd` before installing if you would rather use a unit file; the installer removes whichever supervisor it is not using, so the two never race for port 46509.',
      },
      {
        kind: 'code',
        language: 'bash',
        filename: 'pm2',
        code: `sudo pm2 status
sudo pm2 logs vpsgui-agent --lines 100
sudo pm2 restart vpsgui-agent`,
      },
      {
        kind: 'code',
        language: 'bash',
        filename: 'systemd',
        code: `sudo systemctl status vpsgui-agent
sudo journalctl -u vpsgui-agent -n 100 --no-pager
sudo systemctl restart vpsgui-agent`,
      },
    ],
  },
  {
    id: 'bun',
    title: 'Running the agent on Bun',
    group: 'Operating it',
    blocks: [
      {
        kind: 'p',
        text: 'The installer sets up Node because that is what every distribution packages. The agent also runs unmodified on [Bun](https://bun.sh), which starts faster and ships as a single binary.',
      },
      {
        kind: 'code',
        language: 'bash',
        code: `curl -fsSL https://bun.sh/install | bash
sudo bun /opt/vpsgui/agent/server.js`,
      },
      {
        kind: 'p',
        text: 'To make it permanent, point your supervisor at `bun` instead of `node`. Everything else - `agent.env`, the token, the file roots - is unchanged.',
      },
      {
        kind: 'code',
        language: 'bash',
        filename: 'pm2',
        code: `sudo pm2 delete vpsgui-agent
sudo pm2 start /opt/vpsgui/agent/server.js --name vpsgui-agent --interpreter bun
sudo pm2 save`,
      },
      {
        kind: 'note',
        tone: 'info',
        text: 'The two runtimes are not quite identical. `fs.realpath` returns a Windows drive root as `F:` on Bun and `F:\\` on Node, which the agent normalises before its path-confinement check - without that, Bun refused to list its own configured root. CI runs the full suite and the agent under both.',
      },
    ],
  },
  {
    id: 'cli',
    title: 'Command line',
    group: 'Automation',
    blocks: [
      {
        kind: 'p',
        text: 'The same client ships as a `vpsgui` command. Install it from either registry - the two packages are the same CLI and share `~/.vpsgui/config.json`, so it does not matter which one ends up on your `PATH`.',
      },
      {
        kind: 'code',
        language: 'bash',
        code: `npm i -g vpsgui
# or
pip install vpsgui`,
      },
      {
        kind: 'p',
        text: '`vpsgui login` asks for the host and the agent token, checks them against the agent, and only then writes them to disk. The token is read with echo off, so it never reaches your shell history or a screen recording.',
      },
      {
        kind: 'code',
        language: 'bash',
        filename: 'first run',
        code: `$ vpsgui login vps.example.com
Agent token: ****************
Verifying https://vps.example.com/api/v1...

Signed in to vps-1
agent    1.6.0 on linux
profile  default
saved    /home/you/.vpsgui/config.json (mode 0600)`,
      },
      {
        kind: 'table',
        head: ['Command', 'What it does'],
        rows: [
          ['`vpsgui login [url]`', 'Save credentials for a host, after checking they work.'],
          ['`vpsgui whoami`', 'Show the active profile and confirm the agent still accepts it.'],
          ['`vpsgui logout`', "Forget this machine's copy of the token."],
          ['`vpsgui status`', 'CPU, memory, disk, and any failing checks.'],
          ['`vpsgui health`', 'Every health check, one per line. Exits non-zero on a red check.'],
          ['`vpsgui ps`', 'Docker containers.'],
          ['`vpsgui ls [path]`', 'List a directory on the host.'],
          ['`vpsgui exec <command>`', "Run a shell command. Exits non-zero when the command does."],
          ['`vpsgui create <username> [password]`', 'Create a dashboard account. Asks for the password when you leave it off. `--role` sets what it may do.'],
          ['`vpsgui device add <name> --host user@host`', 'Save an SSH device. Asks for the password once and keeps it, so it never asks again.'],
          ['`vpsgui ssh <device> [command]`', 'Open a shell or run one command on a saved device. Also `scp`, `sftp`, `forward`, `snippet`, `key` and `known-hosts`.'],
          ['`vpsgui profiles`', 'List saved hosts.'],
          ['`vpsgui use <profile>`', 'Switch the default host.'],
        ],
      },
      {
        kind: 'p',
        text: '`vpsgui create` adds a dashboard account in one command. Leave the password off and it asks twice with echo off. A password on the command line works, but it stays in your shell history, so the command says so. The first account on a host becomes its owner; later ones default to `admin`.',
      },
      {
        kind: 'code',
        language: 'bash',
        code: `vpsgui create alice                      # asks for the password
echo 'a long password' | vpsgui create bob   # for scripts`,
      },
      {
        kind: 'note',
        tone: 'warn',
        text: 'The agent enforces roles: `viewer` and `developer` cannot change a file, install a package, run a command or read a secret, while `devops`, `admin` and `owner` can take over the host. Passwords need 12 or more characters, and the command warns before sending one over plain HTTP to another machine.',
      },
      {
        kind: 'p',
        text: 'Several hosts are just several profiles. Add `--profile` to any command to act on one without switching.',
      },
      {
        kind: 'code',
        language: 'bash',
        code: `vpsgui login vps-2.example.com --profile staging
vpsgui status --profile staging
vpsgui exec --profile staging 'systemctl restart nginx'`,
      },
      {
        kind: 'p',
        text: 'For CI, skip the login step entirely: `VPSGUI_API_URL` and `VPSGUI_AGENT_TOKEN` take precedence over any saved profile, so nothing is written to disk. `VPSGUI_API_URL` is normalised like the URL typed at `vpsgui login` - a missing scheme is added, trailing slashes are dropped and `/api/v1` is appended - so `http://127.0.0.1:46509` works as well as the full API root.',
      },
      {
        kind: 'code',
        language: 'bash',
        code: `export VPSGUI_API_URL=https://vps.example.com/api/v1
export VPSGUI_AGENT_TOKEN="$AGENT_TOKEN"
vpsgui health`,
      },
      {
        kind: 'note',
        tone: 'danger',
        text: 'Because the token is root-equivalent, `~/.vpsgui/config.json` is written `0600` and `vpsgui exec` is full remote code execution. `vpsgui logout` only removes the copy on this machine - if the token leaked, rotate it on the host.',
      },
    ],
  },
  {
    id: 'sdks',
    title: 'SDKs',
    group: 'Automation',
    blocks: [
      {
        kind: 'p',
        text: 'The console is an ordinary client of the same API. There are five SDKs, all named `vpsgui`. The Node and Python SDKs cover every endpoint. The Go, Rust and Java SDKs have typed calls for the common ones (telemetry, processes, Docker, files, exec, accounts) and a raw-JSON call for the rest. Every one reads the token from the environment. Accounts can be listed, re-roled and removed (`accounts.list`, `setRole`, `remove`) as well as created; a change signs that account out at once and the last owner is protected.',
      },
      {
        kind: 'table',
        head: ['Language', 'Install', 'Registry'],
        rows: [
          ['Node.js / TypeScript', '`npm install vpsgui`', '[npm](https://www.npmjs.com/package/vpsgui), with the `vpsgui` command'],
          ['Python', '`pip install vpsgui`', '[PyPI](https://pypi.org/project/vpsgui/), with the `vpsgui` command'],
          ['Go', '`go get github.com/NotGamerPratham/vpsgui/sdk/go@latest`', '[pkg.go.dev](https://pkg.go.dev/github.com/NotGamerPratham/vpsgui/sdk/go)'],
          ['Rust', '`cargo add vpsgui`', '[crates.io](https://crates.io/crates/vpsgui), docs on [docs.rs](https://docs.rs/vpsgui)'],
          ['Java (11+)', '`com.github.NotGamerPratham:vpsgui:sdk-java-v0.1.0` from the JitPack repository', '[JitPack](https://jitpack.io/#NotGamerPratham/vpsgui), no login. Also GitHub Packages as `dev.vpsgui:vpsgui` (needs a GitHub token). Not on Maven Central yet.'],
        ],
      },
      {
        kind: 'code',
        language: 'typescript',
        filename: 'node',
        code: `import { VpsguiClient } from 'vpsgui';

const client = new VpsguiClient({
  baseUrl: 'https://vps.example.com/api/v1',
  token: process.env.VPSGUI_AGENT_TOKEN!,
});

const telemetry = await client.system.telemetry();
console.log(telemetry.cpuPercent, telemetry.cpuCores);`,
      },
      {
        kind: 'code',
        language: 'python',
        filename: 'python',
        code: `import os
from vpsgui import VpsguiClient

with VpsguiClient(
    base_url="https://vps.example.com/api/v1",
    token=os.environ["VPSGUI_AGENT_TOKEN"],
) as client:
    for c in client.docker.list_containers():
        print(c["name"], c["state"])`,
      },
      {
        kind: 'code',
        language: 'go',
        filename: 'go',
        code: `c, err := vpsgui.New("https://vps.example.com/api/v1", os.Getenv("VPSGUI_AGENT_TOKEN"))
if err != nil {
	log.Fatal(err)
}
t, err := c.System.Telemetry(context.Background())
if err != nil {
	log.Fatal(err)
}
fmt.Println(t.CPUPercent, t.CPUCores)`,
      },
      {
        kind: 'code',
        language: 'rust',
        filename: 'rust',
        code: `let c = vpsgui::Client::new(
    "https://vps.example.com/api/v1",
    std::env::var("VPSGUI_AGENT_TOKEN").ok(),
)?;
for ct in c.containers()? {
    println!("{} {}", ct.name, ct.state);
}`,
      },
      {
        kind: 'p',
        text: 'Errors carry the agent\'s message, the HTTP status (0 for a network failure or timeout) and the endpoint; 401, 403 and 429 mean the token is missing, wrong, lacks permission or is locked out. The Go, Rust and Java SDKs also read `VPSGUI_API_URL` (Go: `vpsgui.FromEnv()`, Rust: `Client::from_env()`, Java: `VpsguiClient.fromEnv()`) and normalise it the same way. CI runs all three against a real agent on every push.',
      },
      {
        kind: 'note',
        tone: 'info',
        text: 'Fields the agent cannot determine come back `null` rather than guessed - `smartHealth` without `smartctl`, database `size` without credentials, `city` for an address ipinfo reports nothing for. Check before formatting.',
      },
    ],
  },
  {
    id: 'terminal-app',
    title: 'VPSGUI Terminal',
    group: 'Apps',
    blocks: [
      {
        kind: 'p',
        text: 'VPSGUI Terminal is a separate app: an SSH terminal for your servers on Windows, macOS, Linux, Android and iOS. It is a real SSH client, unlike the console\'s terminal, which runs commands through the agent over HTTP. It lives in `apps/terminal`.',
      },
      {
        kind: 'p',
        text: 'The SSH connection, host-key checking and storage are written in Rust (russh on Tauri 2). The window is a thin xterm.js terminal with one side panel: **Hosts**, **Snippets**, **History** and **Themes**. Click a snippet to type its command into the prompt; the play button also presses Enter. On a phone the panel becomes a bottom sheet and a key row (Esc, Tab, Ctrl, arrows) sits above the keyboard.',
      },
      {
        kind: 'list',
        items: [
          'The first time you connect to a server you see its SHA-256 fingerprint and must trust it. A server whose key changes is refused, with the old and new fingerprints shown.',
          'No password is ever stored. Passwords and key passphrases are asked for when you connect; a private key is remembered by its path, never copied.',
          'Output is flow-controlled, scrollback is bounded (smaller on low-memory devices), and animation is limited to transform and opacity, off for reduced motion.',
          'Each connection writes its steps into the tab as they happen (lookup, each address tried, handshake, server key, sign-in, shell), and a failure says what to check, with Retry and Copy details.',
          'Per host: a jump host (ssh -J, up to three hops; the jump host signs in with its saved key), a SOCKS5 or HTTP CONNECT proxy without a password, an OpenSSH certificate, agent forwarding (off unless turned on), a startup snippet, environment variables and a UTF-8 locale. Not supported: FIDO2 keys, passkeys, Mosh.',
          'Since 0.5.0 (desktop): local shells, WSL distributions and serial ports open as tabs beside SSH sessions; right-click copies a selection or pastes; snippets have a right-click menu with Run in all tabs; and port forwarding covers local (-L) and dynamic SOCKS5 (-D). Since 0.5.1, remote (-R) is there too (the server listens and each connection comes to this computer), and forwards can be saved per host and started again with one click.',
          'Updates install themselves from 0.4.0 (Windows, macOS, Linux AppImage). From 0.6.0 the Update button is hidden until a newer version exists (the app checks at start and every six hours); one click then downloads it, checks its signature against the key built into the app, installs it and restarts. A .deb/.rpm install opens the installer instead, and Android opens the new APK.',
          'Also: SFTP, a Keychain for SSH keys, scheduled commands that keep the computer awake while they wait, a one-click VPSGUI install on the connected host, and keyboard shortcuts (Ctrl+/ lists them).',
        ],
      },
      {
        kind: 'table',
        head: ['Platform', 'How', 'State'],
        rows: [
          ['Windows', '`bun run tauri build`', 'Built and run on Windows 11.'],
          ['macOS, Linux', 'CI on a `terminal-v*` tag', 'Built by CI for every release. No Apple developer certificate yet; updates are signed with the project key.'],
          ['Android', 'Universal `.apk` on every release, or `bun run tauri android build`', 'Signed with the project key; not yet run on a device by the maintainer.'],
          ['iOS', '`bun run tauri ios build` on a Mac', 'Not built. Needs an Apple Developer account.'],
        ],
      },
      {
        kind: 'code',
        language: 'bash',
        code: `cd apps/terminal
bun install
bun run tauri dev`,
      },
      {
        kind: 'note',
        tone: 'info',
        text: 'Tested against an in-process SSH server and once against a real OpenSSH 10.2 server. Measured on Windows 11 it uses about 5 MB for the Rust core and about 225 MB for the whole app including the system web view. It has not been measured on a 1 GB phone.',
      },
    ],
  },
  {
    id: 'updating',
    title: 'Updating',
    group: 'Automation',
    blocks: [
      {
        kind: 'p',
        text: 'Pull and re-run the deploy script. It rebuilds the console, republishes it, reinstalls the agent and reloads nginx, keeping your token and file roots.',
      },
      {
        kind: 'code',
        language: 'bash',
        code: `cd /path/to/vpsgui
git pull
sudo ./run.sh`,
      },
      {
        kind: 'note',
        tone: 'warn',
        text: 'Run the script - do not just rebuild the console. The console lives in `/var/www/vpsgui` but the agent runs from `/opt/vpsgui/agent`, and only `run.sh` copies it there. A `git pull` plus `npm run build` leaves you with a new console calling routes the old agent has never heard of, which shows up as `404`s on whole groups of endpoints.',
      },
      {
        kind: 'p',
        text: 'Check what actually ended up on the host. The version the agent reports is the one that counts, not the one in the checkout.',
      },
      {
        kind: 'code',
        language: 'bash',
        code: `vpsgui whoami
grep AGENT_VERSION /opt/vpsgui/agent/server.js`,
      },
    ],
  },
  {
    id: 'troubleshooting',
    title: 'Troubleshooting',
    group: 'Automation',
    blocks: [
      {
        kind: 'table',
        head: ['Symptom', 'Cause', 'Fix'],
        rows: [
          ['`401` on every call', 'In the console, your session ended; from the CLI or an SDK, no token or the wrong one.', 'Sign in again, or re-read `agent.env` and run `vpsgui login`.'],
          ['`429` on every call', 'Ten failed auth attempts locked this client out for five minutes.', 'Fix the token, then wait it out. It clears on its own.'],
          ['`502 Bad Gateway`', 'nginx is up but the agent is not.', '`sudo pm2 status`, then check `sudo pm2 logs vpsgui-agent`.'],
          ['`403` on POSTs only', 'Origin does not match what the agent expects.', 'Confirm nginx forwards `$http_host`, or set `AGENT_ALLOWED_ORIGINS`.'],
          ['`404` on CSS and JS', 'The web root holds a stale build.', 'Re-run `sudo ./run.sh` and hard-reload.'],
          ['`404` on `/api/v1/auth/*` or another whole route group', 'The agent is older than the console. Rebuilding the frontend does not touch `/opt/vpsgui/agent`.', 'Re-run `sudo ./run.sh`, which reinstalls the agent, then `sudo pm2 restart vpsgui-agent`.'],
          ['"Path is outside the configured agent file roots"', '`AGENT_FILE_ROOTS` does not cover that path.', 'Widen it in `agent.env` - deliberately, and restart.'],
          ['Docker panels say unavailable', 'No Docker daemon, or the agent user cannot reach the socket.', 'Confirm `docker ps` works as the agent user.'],
        ],
      },
      {
        kind: 'p',
        text: 'Health is the one route that needs no token, which makes it the fastest way to tell whether the agent is alive at all.',
      },
      {
        kind: 'code',
        language: 'bash',
        code: `curl -s http://127.0.0.1:46509/api/v1/health
curl -s https://vps.example.com/api/v1/health`,
      },
    ],
  },
  {
    id: 'uninstall',
    title: 'Uninstalling',
    group: 'Automation',
    blocks: [
      {
        kind: 'p',
        text: 'There is no uninstall script. Removing it by hand is four commands, and worth doing in this order so nginx never points at a missing root.',
      },
      {
        kind: 'code',
        language: 'bash',
        code: `sudo rm -f /etc/nginx/sites-enabled/vpsgui /etc/nginx/sites-available/vpsgui
sudo nginx -t && sudo systemctl reload nginx

sudo pm2 delete vpsgui-agent && sudo pm2 save
sudo rm -rf /opt/vpsgui /var/www/vpsgui`,
      },
      {
        kind: 'note',
        tone: 'info',
        text: 'Backups written to `/var/backups/vpsgui` are left alone on purpose. Delete them yourself once you are sure you want them gone.',
      },
    ],
  },
];

/** Sidebar grouping, derived so a new section only has to be added once. */
export const docGroups: Array<{ group: string; sections: DocSection[] }> = docSections.reduce(
  (acc, section) => {
    const existing = acc.find((g) => g.group === section.group);
    if (existing) existing.sections.push(section);
    else acc.push({ group: section.group, sections: [section] });
    return acc;
  },
  [] as Array<{ group: string; sections: DocSection[] }>,
);
