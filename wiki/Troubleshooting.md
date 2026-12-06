# Troubleshooting

Start with three commands:

```bash
systemctl status vpsgui-agent                 # is the agent running?
journalctl -u vpsgui-agent -n 50 --no-pager   # why not?
curl -s http://127.0.0.1:46509/api/v1/health  # does it answer, bypassing nginx?
```

## Install and packages

| Symptom | Cause and fix |
|---|---|
| apt or dnf refuses the package and names `libc6` or `GLIBC_2.28` | The host is older than glibc 2.28 (Debian 9, Ubuntu 18.04, RHEL 7). Use the from-source install. |
| `install.sh` says musl | Alpine and other musl distributions cannot run the bundled Node.js. Use from source with a system Node. |
| `install.sh` says systemd is not running | The agent is installed as a systemd service. In a container or WSL without systemd, enable systemd or run the agent by hand (`npm run agent:start`). |
| `install.sh` says "no published release found" | It downloads a GitHub Release and none exists yet (or GitHub could not be reached). Pass `--version X.Y.Z` once one is published, or install from source. |
| The installer menu draws garbage, or is numbered prompts instead of a menu | The menu needs a terminal at least 64 columns by 14 rows and a `TERM` that is not `dumb`; anything smaller gets numbered prompts. Set `NO_COLOR=1` for no colour. |
| `install.sh --uninstall` says vpsgui is installed as a `.deb` or `.rpm` | Remove it with `apt remove vpsgui` or `dnf remove vpsgui`; the installer will not delete a package's files behind its back. |
| `install.sh` reports a checksum mismatch | Do not install. Re-download and compare with the release's `SHA256SUMS`. |
| `install.sh` says vpsgui is already installed as a `.deb` or `.rpm` | Upgrade through the package manager, or remove the package first. |
| 32-bit ARM install fails on libstdc++ | armhf needs libstdc++ from GCC 9 (Debian 11+, Ubuntu 20.04+). |
| The dnf key prompt shows an unexpected fingerprint | Stop. Compare it with the fingerprint the maintainer publishes before accepting. |

## The console

| Symptom | Cause and fix |
|---|---|
| Every call returns `401` in the console | Your session ended (they last 12 hours and end when the agent restarts). Sign in again. |
| Every call returns `401` from the CLI or an SDK | No or wrong token. Re-read `agent.env` and run `vpsgui login` again (CLI), or pass the new token to your SDK client. If `VPSGUI_AGENT_TOKEN` or `VPSGUI_API_URL` is set in your environment it wins over the saved profile (and `vpsgui login` uses it without asking), so correct or unset it first. |
| A call returns `403` "Your role (...) cannot do this" | The account's role lacks that permission. See the table in [[Authentication]]. |
| Every call returns `429` | Ten failed attempts locked your address for five minutes. Wait, or restart the agent. |
| Console loads but every API call is `502` | nginx cannot reach the agent. Check the agent is up. On SELinux hosts: `sudo setsebool -P httpd_can_network_connect 1`, and look at `ausearch -m avc -ts recent`. |
| `http://<ip>/` shows the nginx welcome page | Another site owns `default_server`. Set `server_name` in the vpsgui vhost. |
| Nothing answers from another machine | A firewall is closing port 80. firewalld: `sudo firewall-cmd --permanent --add-service=http && sudo firewall-cmd --reload`. ufw: `sudo ufw allow 80,443/tcp`. |
| Console shows errors and empty tables | That is by design when the agent is unreachable: it never invents data. Fix the connection. |
| Everyone was signed out | The agent restarted. Sessions are in memory only. |
| Upload fails above a certain size | Raise `AGENT_MAX_UPLOAD_MB` and nginx `client_max_body_size` together. |
| The file manager refuses a file | It is on the credential deny list, or outside `AGENT_FILE_ROOTS`. |
| The Terminal page is gone or returns an error | `AGENT_ENABLE_SHELL=0` is set. |

## Port 46509 and nginx

```bash
sudo ss -tlnp | grep 46509     # who holds the agent port?
sudo ss -tlnp | grep ':80 '    # who holds port 80?
sudo nginx -t                  # is the config valid?
```

- **"nginx is not running and could not be started"** during install: something else holds port 80.
- **The agent answers but reports an old version:** an old process (often a leftover pm2 install) still
  holds the port. `pm2 delete vpsgui-agent`, then `sudo systemctl restart vpsgui-agent`.
- **nginx workers log `Permission denied` on `/var/www/...`** and the console returns `500`: check
  `stat -c %a /` is `755`. An early installer build could set the filesystem root to `700`; repair
  with `sudo chmod 755 /`.

## Accounts and the token

- **Forgot the dashboard password:** the token still works. Stop the agent, remove
  `/opt/vpsgui/agent/users.db`, start it, and bootstrap a new account. See [[Authentication]].
- **Token leaked:** change `AGENT_TOKEN` in `/opt/vpsgui/agent/agent.env`, restart the agent, and update
  every CLI/SDK profile and CI secret that used it.
- **Every CLI command says `/node` (or another endpoint) does not exist (404) and blames an older agent,
  with `VPSGUI_API_URL` set:** CLI versions before this fix used `VPSGUI_API_URL` as-is, so a value
  without `/api/v1` (such as `http://127.0.0.1:46509`) missed every route. Upgrade the CLI, or add
  `/api/v1` to the variable.
- **`vpsgui create` says the endpoint does not exist (404):** the agent is older than 1.8.0. Update it (`cd ~/vpsgui && git pull && sudo ./run.sh`, or upgrade the package).
- **`vpsgui create` says the password must be at least 12 characters:** that is the agent's rule, not the CLI's.
- **Lost the token:** `sudo grep AGENT_TOKEN /opt/vpsgui/agent/agent.env`.

## After an upgrade

```bash
TOKEN="$(sudo sed -n 's/^AGENT_TOKEN=//p' /opt/vpsgui/agent/agent.env)"
curl -s -H "Authorization: Bearer $TOKEN" http://127.0.0.1/api/v1/agent/info
```

If the version is not the one you installed, an old process holds the port (above). If the console
calls routes that return `404` on a source install, the agent was not redeployed; run `run.sh` again.
See [[Deployment and Upgrades|Deployment-and-Upgrades]].

## Still stuck

Open an [issue](https://github.com/NotGamerPratham/vpsgui/issues) with the agent version
(`GET /api/v1/agent/info`), your distribution and version, how you installed it, and the last lines of
`journalctl -u vpsgui-agent`. **Never paste a real token.** For anything that lets an unauthenticated
caller reach the agent, use [private vulnerability reporting](https://github.com/NotGamerPratham/vpsgui/security/advisories/new)
instead of a public issue.
