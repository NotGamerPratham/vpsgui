# Deployment and Upgrades

## Upgrading

| Installed with | Upgrade with |
|---|---|
| apt | `sudo apt update && sudo apt upgrade` |
| dnf | `sudo dnf upgrade vpsgui` |
| the installer | run the newest `install.sh` again (it upgrades in place) |
| from source (`run.sh`) | `git pull && sudo ./run.sh` |

Every method keeps your **token, dashboard accounts and secrets**, and restarts the agent. A
dashboard session does not survive the restart, because sessions are held in memory only, so people
sign in again.

An nginx vhost you edited (TLS, `server_name`) is never overwritten. If the packaged default changed
you get a notice with a `diff` command to compare.

### Source installs are two deploys

The console is static files in `/var/www/vpsgui/dist`; the agent runs from `/opt/vpsgui/agent`. For a
source install, `git pull` plus `npm run build` updates **only the console**; the agent is copied to
`/opt/vpsgui/agent` by `run.sh`. Skipping it leaves a console calling routes the old agent does not
serve. Package installs update both together.

After any upgrade, confirm the running agent is the one you just installed:

```bash
TOKEN="$(sudo sed -n 's/^AGENT_TOKEN=//p' /opt/vpsgui/agent/agent.env)"
curl -s -H "Authorization: Bearer $TOKEN" http://127.0.0.1/api/v1/agent/info
```

The package scripts do this check for you and warn when another process still holds port 46509.

## Rolling back

- **apt:** `sudo apt install vpsgui=<version>`. The repository keeps every published version.
- **dnf:** `sudo dnf downgrade vpsgui-<version>`.
- **installer:** `sudo sh install.sh --version X.Y.Z`.

## Moving to another server

1. Install the same version on the new server.
2. Copy `/opt/vpsgui/agent/agent.env` (token and settings) and `users.db` (accounts) across over a
   secure channel, mode `0600`, then restart `vpsgui-agent`. Copying them keeps tokens and sign-ins
   unchanged.
3. Copy the encrypted secret store **and its key together** if you want stored secrets to carry over.
4. Restore backups from `/var/backups/vpsgui` if needed.

Treat the copied files as root-equivalent secrets.

## Backups

The agent can create, list, download, restore and delete backups through the console. They are
written to `AGENT_BACKUP_DIR` (default `/var/backups/vpsgui`). **No install, upgrade, removal or purge
ever deletes that directory.**

Back up separately, off the host: `/opt/vpsgui/agent/agent.env`, `users.db` and the secret store with
its key. Without the key the secret store cannot be decrypted.

## Putting it on the internet safely

1. Point a DNS name at the server.
2. Set `server_name` in the nginx vhost.
3. `sudo certbot --nginx -d your-domain.example`.
4. Close port 46509 externally (it is loopback-only already).
5. Restrict who may reach the UI: VPN, nginx `allow`/`deny`, or an authenticating proxy. See
   [[Security Model|Security-Model]].

## Firewalls and SELinux

- **firewalld** (RHEL family): if port 80 is closed the installer prints the command; run
  `sudo firewall-cmd --permanent --add-service=http && sudo firewall-cmd --reload` (and `https`).
- **ufw** (Ubuntu): `sudo ufw allow 80,443/tcp`.
- **SELinux enforcing:** the setup step enables `httpd_can_network_connect` so nginx can reach the
  agent. This path has not been tested on an enforcing host; if the console loads but every API call
  is `502`, check `ausearch -m avc -ts recent`.

## Releasing (maintainers)

Cutting a GitHub Release builds every package, attaches them with `SHA256SUMS` and `install.sh`, and
publishes the signed apt and yum repositories. The one-time key and Pages setup is on
[[Linux Packaging|Linux-Packaging]].
