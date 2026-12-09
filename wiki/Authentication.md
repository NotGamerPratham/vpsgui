# Authentication

VPSGUI has **two credentials**, and they are not interchangeable.

| | Agent token | Dashboard account |
|---|---|---|
| What it is | One shared bearer secret in `agent.env` | A username and password per person |
| Where it lives | `/opt/vpsgui/agent/agent.env` (`0600`) | `/opt/vpsgui/agent/users.db` (`0600`) |
| In the browser | **Not stored.** Typed once, to create the first account | HttpOnly, SameSite=Strict session cookie the page cannot read |
| Reach | Authorises **every** API call, including `/terminal/exec` (arbitrary shell as the agent user) | Signs a person in to the console |
| Used by | The CLI, the SDKs, scripts, and the one request that creates the first account | People in a browser |

**The token is root-equivalent. A dashboard account does not replace it or reduce it.** The console does
not hold it: after sign-in it uses the session cookie, and the agent applies the account's role.

## How dashboard sign-in works

- Passwords are hashed with **scrypt** (N=16384, r=8, a random salt per user) and compared in
  constant time. Nothing stores a plaintext password.
- `users.db` is on the agent's credential deny list, so the file manager refuses it even with
  `AGENT_FILE_ROOTS=/`.
- A session lasts **12 hours**, is held **in memory only** (restarting the agent signs everyone out),
  and is stored as a SHA-256 digest of the token rather than the token itself.
- Failed sign-ins share the agent's lockout: **10 failures locks that client out for 5 minutes.**
- Unknown usernames are checked against a decoy hash so response time cannot be used to enumerate
  accounts.
- There is **no open registration**.

## Creating the first account

The first account requires the agent token and is possible only while no account exists. Create it in
the browser on first visit, or directly:

```bash
TOKEN="$(sudo sed -n 's/^AGENT_TOKEN=//p' /opt/vpsgui/agent/agent.env)"
curl -X POST http://127.0.0.1:46509/api/v1/auth/bootstrap \
  -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"username":"admin","password":"choose-something-long"}'
```

Check whether an account exists:

```bash
curl -s http://127.0.0.1:46509/api/v1/auth/status
```

## Creating more accounts

From any machine you have run `vpsgui login` on:

```bash
vpsgui create alice
```

It asks for the password twice with echo off. `vpsgui create alice <password>` also works, but a
password on the command line stays in shell history, so prefer the prompt. The first account on a
host becomes its `owner`; later ones default to `admin`, and `--role` picks `owner`, `admin`, `devops`,
`developer` or `viewer`. **The agent enforces roles on every request**, so choose the least that does the
job:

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

Passwords need 12 or more characters. The account can sign in at the dashboard straight away; the command
opens no session of its own.

The same thing over HTTP, for scripts (the agent token is required, a signed-in dashboard session is
refused, and it works at any time, not only on first run):

```bash
curl -X POST http://127.0.0.1:46509/api/v1/auth/accounts \
  -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"username":"alice","password":"choose-something-long","role":"admin"}'
```

Answers: `201` with the new `{ id, username, role }`, `409` if the name is taken, `400` with the
reason for a weak password, a bad name or an unknown role, `401` without the token. If you send the
request to plain HTTP on another machine the password crosses the network readable; use HTTPS or an
SSH tunnel. `vpsgui create` warns about this.

## Related endpoints

| Method and path | Purpose |
|---|---|
| `GET /api/v1/auth/status` | `configured` (whether any account exists) and the minimum password length |
| `POST /api/v1/auth/bootstrap` | create the first account (agent token required) |
| `POST /api/v1/auth/accounts` | create an account at any time (agent token required; a session is refused) |
| `GET /api/v1/auth/accounts` | list accounts (the token, or a signed-in owner or admin). No password hash is ever returned |
| `PATCH /api/v1/auth/accounts/<id>` | change an account's role (`owner`, `admin`, `devops`, `developer`, `viewer`) |
| `DELETE /api/v1/auth/accounts/<id>` | remove an account |
| `POST /api/v1/auth/login` | sign in, sets the session cookie |
| `POST /api/v1/auth/logout` | end the session |
| `GET /api/v1/auth/me` | the signed-in user |
| `POST /api/v1/auth/password` | change a password |

A role change or a removal ends that account's sessions at once, so it takes effect now and not when the
12 hour session runs out. The last owner cannot be removed or demoted, and nobody can remove the account
they are signed in with (both answer 409). From code: `client.accounts.list()`, `setRole(id, role)` and
`remove(id)` in the Node SDK, `list()`, `set_role(id, role)` and `remove(id)` in the Python SDK.

(`GET /api/v1/users` is unrelated: it lists the **host's system users**, not dashboard accounts.)

## Rotating and recovering

**Rotate the token.** Change `AGENT_TOKEN` in `agent.env`, restart `vpsgui-agent`, then paste the new
value and update any CLI or SDK profiles. The console holds no copy, so there is nothing to update there.

**Lost every dashboard password.** The token still works, so you are not locked out of the host. To
start accounts again, stop the agent, remove `/opt/vpsgui/agent/users.db`, start the agent and
bootstrap a new account as above. Removing it deletes every account.

**Sign-in locked out** (10 failures): wait five minutes, or restart the agent, which clears the
in-memory lockout and every session.

## What this is not

There is no multi-factor authentication or single sign-on, and only five coarse roles. If you need
finer permissions or MFA, put an authenticating proxy (oauth2-proxy, Authelia, Cloudflare Access)
or a VPN in front. See [[Security Model|Security-Model]].
