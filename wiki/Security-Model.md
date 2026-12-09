# Security Model

## The threat model in one sentence

The agent can execute shell commands, install packages, control systemd units and Docker containers,
and read and write files on the host, so **the agent token is equivalent to a root password**: anyone
who can reach the agent with it owns the machine.

## What protects a deployment

| Control | Status | Notes |
|---|---|---|
| Agent bearer token | **Enforced** | Checked on every endpoint except `/health`, with a constant-time comparison. Ten failed attempts lock a client out for five minutes. |
| Dashboard accounts | **Enforced** | scrypt-hashed passwords, HttpOnly SameSite=Strict session cookie, 12-hour in-memory sessions. See [[Authentication]]. |
| Loopback binding | **Default** | The agent binds `127.0.0.1`. Reach it through nginx. |
| File-root confinement | **Opt-in** | `AGENT_FILE_ROOTS`, resolved with `realpath` so symlinks cannot escape. **Defaults to `/`.** Narrow it to get any confinement. |
| Credential-file deny list | **Enforced** | `shadow`, `gshadow`, `sudoers`, SSH private keys, `*.pem` and `*.key`, and the agent's own token, accounts and secret-store files are refused even inside an allowed root. |
| Input validation | **Enforced** | Package names, container ids, service names and action verbs are matched against strict patterns. Child processes use `execFile` (no shell) except the explicit Terminal endpoint. |
| Request body limits | **Enforced** | 8 MiB for JSON file writes, 100 MiB for uploads by default, oversize requests get `413`. |
| CORS | **Deny by default** | Cross-origin calls are refused unless listed in `AGENT_ALLOWED_ORIGINS`. |
| Shell kill switch | **Available** | `AGENT_ENABLE_SHELL=0` removes `/terminal/exec`. |
| Security headers | **Enforced by the packaged vhost** | Content-Security-Policy, `X-Content-Type-Options`, `X-Frame-Options` and others on the console, assets and API. |
| Encrypted secret store | **Enforced** | AES-256-GCM. Protects values in the store, backups and logs, not from root on the same host, which holds the key. |
| TLS | **Your responsibility** | Not configured by default. |

## What does not exist

- **No fine-grained permissions.** Roles are enforced but coarse, and `devops`, `admin` and `owner` are
  root-equivalent (see below).
- **No MFA and no SSO.**
- **The agent token is shared.** It is the unrestricted credential for the CLI and SDKs and can do
  everything; it is not tied to a person.

If you need multi-user access control, put it in front of VPSGUI: nginx `auth_basic`, an
authenticating proxy (oauth2-proxy, Authelia, Cloudflare Access), or a VPN.

## Dashboard accounts

Accounts are real sign-in: scrypt-hashed passwords in a mode `0600` store, an HttpOnly SameSite=Strict
session cookie, 12-hour in-memory sessions, and the shared failed-sign-in lockout. They decide who may
open the console, and the account's **role** decides what the agent will do for it. The agent checks it on
every request:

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

`vpsgui create <username> --role <role>` (or `POST /api/v1/auth/accounts`, agent token required) adds one;
see [[Authentication]]. An owner, an admin or the token can also list accounts, change a role and remove an
account; either change signs that account out immediately, and the last owner is protected.

**The console does not hold the agent token.** After sign-in it uses the session cookie, which a script on
the page cannot read. The token is typed once, to create the first account, and is not stored.

**A cookie cannot be driven from another page.** A state-changing request on a session cookie must be JSON
(or raw bytes for uploads), and a browser `Origin` must match the `Host` header's host and port, so another
web app on a different port of the same host cannot use an operator's cookie. If a proxy hands the agent a
`Host` header with no port, only the hostname can be compared; the bundled nginx forwards `$http_host`, so
the port is kept, but a custom proxy that drops it gets the weaker hostname-only check.

## The terminal app

[[VPSGUI Terminal|Terminal-App]] is a separate SSH client and has its own, smaller model: it shows a new
server's SHA-256 fingerprint for you to trust, refuses a server whose key has changed, never stores a
password (a private key is remembered by path only), and gives its window only `core:default`
permissions under a strict content-security policy.

## Deployment checklist

1. **Serve over HTTPS.** The token is a bearer header on every request. `certbot --nginx -d <domain>`.
2. **Never expose port 46509.** Keep `AGENT_HOST=127.0.0.1` and firewall the port from outside anyway.
3. **Restrict who can reach the UI.** A VPN, an nginx `allow`/`deny` block or an authenticating proxy.
4. **Narrow `AGENT_FILE_ROOTS`** to what you actually manage.
5. **Disable the shell** (`AGENT_ENABLE_SHELL=0`) if you do not use the Terminal page.
6. **Protect the token at rest.** `agent.env` is mode `0600`; keep it out of backups you share and out
   of chat. If it leaks, replace it and restart the agent.
7. **Keep it updated.** Upgrades keep your token and accounts. See [[Deployment and Upgrades|Deployment-and-Upgrades]].

## The token in the browser

The console does not store the agent token (see above): it is sent once to create the first account. An older
console's saved copy is deleted on every page load. The session cookie is HttpOnly. Consequences:

- A cross-site scripting bug could still act as the signed-in user while the page is open; the bundled CSP
  forbids inline scripts to reduce that risk. It cannot read the token or the cookie.
- Signing out ends the session on the agent, so a shared browser does not hand the next person access.
- API responses are sent `no-store` and the service worker never caches `/api/*`, so telemetry and file
  contents are not written to disk by the browser.

## Supply chain

The packages bundle a pinned Node.js whose SHA-256 is checked at build time. The apt and dnf
repositories are signed with one dedicated key, the packages and the yum metadata are both signed, and
`install.sh` verifies the archive against `SHA256SUMS` (integrity, not authenticity; use the signed
repositories for that). Details: [[Linux Packaging|Linux-Packaging]].

## Reporting a vulnerability

Do **not** open a public issue for anything that lets an unauthenticated caller reach the agent. Use
[GitHub private vulnerability reporting](https://github.com/NotGamerPratham/vpsgui/security/advisories/new);
it reaches the maintainer and keeps the report private until a fix ships.

Include the agent version (`GET /api/v1/agent/info`), how the agent is exposed (loopback behind nginx
or a public interface), and whether `AGENT_ENABLE_SHELL` and `AGENT_FILE_ROOTS` are at their defaults.
**Never include a real agent token.**

> `security@vpsgui.dev` is not a working address: the domain has no DNS record, so mail bounces.
