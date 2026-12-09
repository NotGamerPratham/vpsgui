# API Reference

The agent serves a REST API under `/api/v1`. Through nginx it is at `http(s)://<host>/api/v1/...`;
directly it is `http://127.0.0.1:46509/api/v1/...` on the host.

This list is taken from the agent's route table (agent version 1.6.0). For typed access use the
[[CLI and SDKs|CLI-and-SDKs]]. Request and response shapes, and the accepted action verbs, are best read from the agent source,
`agent/server.js`, or by calling an endpoint; this page lists what exists, not every field.

## Authentication

Send the agent token as a bearer header:

```http
Authorization: Bearer <AGENT_TOKEN>
```

Every endpoint requires it except the public health check. A browser that has signed in with a
dashboard account uses an HttpOnly session cookie instead. Ten failed attempts from one address lock
it out for five minutes.

```bash
TOKEN="$(sudo sed -n 's/^AGENT_TOKEN=//p' /opt/vpsgui/agent/agent.env)"
curl -s -H "Authorization: Bearer $TOKEN" http://127.0.0.1:46509/api/v1/system/telemetry
```

Errors are JSON with an HTTP status: `401` bad or missing credentials, `413` body too large, `429`
locked out.

## Public

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/v1/health` and `/health` | liveness, no token needed |
| GET | `/api/v1/auth/status` | `configured` and the minimum password length |

## Agent and accounts

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/v1/agent/info` | agent version and runtime details |
| POST | `/api/v1/auth/bootstrap` | create the first dashboard account (token required, only while none exists) |
| POST | `/api/v1/auth/accounts` | create a dashboard account at any time (agent token required, not a session) |
| GET | `/api/v1/auth/accounts` | list dashboard accounts, never a password hash (agent token, or an owner or admin session) |
| PATCH | `/api/v1/auth/accounts/<id>` | change an account's role, body `{"role": "viewer"}` (same callers). It signs that account out at once. 409 if it would leave no owner |
| DELETE | `/api/v1/auth/accounts/<id>` | remove an account and end its sessions. 409 for the last owner or the account you are signed in with |
| POST | `/api/v1/auth/login` | sign in |
| POST | `/api/v1/auth/logout` | sign out |
| GET | `/api/v1/auth/me` | the signed-in user |
| POST | `/api/v1/auth/password` | change a password |

## System and telemetry

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/v1/system/telemetry` | CPU, memory, network and temperature points read from `/proc` |
| GET | `/api/v1/system/processes` | running processes |
| GET | `/api/v1/system/services` | systemd units |
| POST | `/api/v1/system/services/action` | run an action on a unit (verbs are validated against a fixed list) |
| GET | `/api/v1/system/packages` | installed packages |
| POST | `/api/v1/system/packages/install` | install a package |
| GET | `/api/v1/storage/partitions` | disks and partitions |
| GET | `/api/v1/network/interfaces` | network interfaces |
| GET | `/api/v1/network/ip-info` | public IP details (uses `AGENT_IPINFO_TOKEN` if set) |
| GET | `/api/v1/health/matrix` | health checks across the host |
| GET | `/api/v1/node`, `/api/v1/nodes` | this host's node record |
| GET | `/api/v1/topology` | network topology view |
| GET | `/api/v1/users` | the host's **system** users (not dashboard accounts) |

## Docker

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/v1/docker/containers` | containers from the Docker socket |
| POST | `/api/v1/docker/containers/action` | run an action on a container (verbs are validated against a fixed list) |
| GET | `/api/v1/docker/images` | local images |
| POST | `/api/v1/docker/images/action` | `remove` an image, or `pull` one (only images listed in the catalog; others get `403`) |

## Files

All paths are confined to `AGENT_FILE_ROOTS` and checked against the credential deny list.

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/v1/files?path=/etc` | list a directory with permissions |
| GET | `/api/v1/files/read` | read a file |
| POST | `/api/v1/files/write` | write a file (JSON body up to 8 MiB) |
| POST | `/api/v1/files/upload` | upload a file (up to `AGENT_MAX_UPLOAD_MB`, default 100) |
| GET | `/api/v1/files/download` | download a file |
| POST | `/api/v1/files/mkdir` | create a directory |
| POST | `/api/v1/files/rename` | rename or move |
| POST | `/api/v1/files/delete`, `/api/v1/files/delete-many` | delete one or several |

## Security

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/v1/security/firewall` | firewall rules |
| POST | `/api/v1/security/firewall/action` | change a firewall rule |
| GET | `/api/v1/security/ssh-keys` | SSH keys |
| GET | `/api/v1/security/secrets` | stored secret names |
| POST | `/api/v1/security/secrets/reveal` | reveal one secret's value |
| POST | `/api/v1/security/secrets/delete` | delete a secret |
| GET | `/api/v1/security/audit-logs` | audit entries |

## Backups and deployments

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/v1/backups` | list backups |
| POST | `/api/v1/backups/create`, `/restore`, `/delete`, `/upload` | manage backups |
| GET | `/api/v1/backups/download` | download a backup |
| GET | `/api/v1/deployments` | deployments |
| POST | `/api/v1/deployments/pull` | pull a deployment |
| GET | `/api/v1/databases` | detected databases |
| GET | `/api/v1/catalog` | the template catalog |
| GET | `/api/v1/automation/workflows` | workflows |
| GET | `/api/v1/queue/jobs` | background jobs |
| POST | `/api/v1/proxy/rules` | reverse-proxy rules |

## Terminal

| Method | Path | Purpose |
|---|---|---|
| POST | `/api/v1/terminal/exec` | run a shell command as the agent user. **Root-equivalent.** Disable with `AGENT_ENABLE_SHELL=0`. |

## Notes

- There is **no WebSocket** endpoint. Live views poll `/system/telemetry`.
- The older `docs/API_REFERENCE.md` mentions JWTs and `/ws`; neither exists.
- Endpoints can be added between versions; `GET /api/v1/agent/info` returns the running version.
