# Configuration

The agent reads its settings from environment variables. A package install writes them to
`/opt/vpsgui/agent/agent.env` (mode `0600`), which the `vpsgui-agent` systemd unit loads. Edit the
file, then restart:

```bash
sudo nano /opt/vpsgui/agent/agent.env
sudo systemctl restart vpsgui-agent
```

Changing `AGENT_TOKEN` signs out everything that used the old one.

## Variables

| Variable | Default | What it does |
|---|---|---|
| `PORT` | `46509` | Port the agent listens on. nginx proxies to it. |
| `AGENT_HOST` | `127.0.0.1` | Interface to bind. Leave it on loopback; reach the agent through nginx. |
| `AGENT_TOKEN` | generated | The bearer token. **Root-equivalent.** 64 hex characters from `openssl rand -hex 32`. |
| `AGENT_FILE_ROOTS` | `/` | Comma-separated directories the file manager may browse, resolved through `realpath` so symlinks cannot escape. |
| `AGENT_ENABLE_SHELL` | `1` | Set to `0` to disable the Terminal page's arbitrary shell endpoint (`/terminal/exec`). |
| `AGENT_ALLOWED_ORIGINS` | empty | Comma-separated origins allowed to call the agent cross-origin. Empty means CORS is refused. |
| `AGENT_ALLOW_SENSITIVE_FILES` | off | Set to `1` to lift the credential deny list. Almost never what you want. |
| `AGENT_MAX_UPLOAD_MB` | `100` | Largest single file upload, in MiB. nginx also has a body-size limit. |
| `AGENT_BACKUP_DIR` | `/var/backups/vpsgui` | Where backups are written. Never purged by any uninstall. |
| `AGENT_USERS_DB` | `users.db` beside the agent | Where dashboard accounts (salted password hashes, mode 0600) are stored. |
| `AGENT_DEPLOY_ROOTS` | built-in default | Comma-separated directories the deployments feature works within. |
| `AGENT_IPINFO_TOKEN` | empty | Optional ipinfo.io token for IP geolocation. Held here, never in the frontend bundle. |

Other limits are fixed in the agent: JSON bodies for file writes are capped at 8 MiB, and ten failed
authentication attempts lock that client out for five minutes.

## Common changes

**Narrow the file manager.** The default is the whole filesystem because this is a host
administration tool. To get any confinement, list the directories you actually need:

```bash
AGENT_FILE_ROOTS=/etc,/var/www,/home,/opt,/srv
```

The credential deny list applies at any setting, including `/`: `shadow`, `gshadow`, `sudoers`, SSH
private keys, `*.pem` and `*.key`, and the agent's own `agent.env`, `users.db` and secret-store
files are never served or overwritten.

**Turn off the web terminal** if you do not use it:

```bash
AGENT_ENABLE_SHELL=0
```

**Rotate the token.** Replace the value of `AGENT_TOKEN` (for example with
`openssl rand -hex 32`), restart the agent, and paste the new value under
**Settings → Agent Token**. SDK and CLI profiles that hold the old one must be updated too.

## nginx

The packaged vhost proxies `/api/v1/` to `127.0.0.1:46509` and serves the console from
`/var/www/vpsgui/dist` with a Content-Security-Policy and the standard hardening headers. It lives
at `/etc/nginx/sites-available/vpsgui` on Debian-style nginx and `/etc/nginx/conf.d/vpsgui.conf`
elsewhere.

- **Set `server_name`** if the site should answer a hostname rather than the bare IP.
- **TLS:** `sudo certbot --nginx -d your-domain.example` edits the vhost for you.
- **Body size:** the packaged vhost allows uploads comfortably above 12 MB. Raise `client_max_body_size`
  together with `AGENT_MAX_UPLOAD_MB` for larger files.
- An edited vhost is **never overwritten** by an upgrade; you get a notice with a `diff` command.

## Where things are stored

| What | Where |
|---|---|
| Token and settings | `/opt/vpsgui/agent/agent.env` (`0600`) |
| Dashboard accounts | `/opt/vpsgui/agent/users.db` (`0600`, scrypt-hashed passwords) |
| Stored secrets | the agent's secret store, encrypted with AES-256-GCM, key beside it (`0600`) |
| Backups | `AGENT_BACKUP_DIR`, default `/var/backups/vpsgui` |
| Console | `/var/www/vpsgui/dist` |

The secret store keeps values out of the store file, backups and logs. It does not keep them from
root on the same host, which holds the key.

## Browser side

The console keeps the agent token in `localStorage` under `vpsgui_auth_token`. Dashboard sessions use
an HttpOnly cookie the page cannot read. See [[Authentication]].
