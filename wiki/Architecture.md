# Architecture

VPSGUI is two programs and a reverse proxy: a static React console, a small agent that does the work
on the host, and nginx in front of both.

```
 Browser
    |  HTTPS
    v
 +------------------------------ nginx (port 80/443) -----------------------------+
 |  /            -> static console  /var/www/vpsgui/dist                           |
 |  /api/v1/     -> proxy to 127.0.0.1:46509                                       |
 +----------------------------------------|----------------------------------------+
                                          v
 +-------------------- vpsgui-agent  (Node.js, systemd, loopback) -----------------+
 |  /proc telemetry - Docker - systemd - files - firewall - secrets - backups       |
 |  auth: agent token + dashboard accounts          state in /opt/vpsgui/agent      |
 +----------------------------------------------------------------------------------+
```

> The older `docs/ARCHITECTURE.md` in the repository describes a Go agent, a WebSocket telemetry
> stream and a multi-package monorepo. None of that matches the code. This page reflects what is
> actually there.

## The console (`src/`)

- **Stack:** React 18, TypeScript, Vite, Zustand, Tailwind CSS with glassmorphism utilities, and
  Lucide icons only.
- **All API calls go through `apiClient`** (`src/api/client.ts`). It attaches the agent token,
  enforces a timeout, and throws an `ApiError` carrying the HTTP status. The console never calls
  `fetch` directly against the agent.
- **Live telemetry is polling.** `startTelemetryPolling` (`src/services/telemetryPoller.ts`) asks the
  agent on an interval and republishes on `globalEventBus`. The agent serves **no** WebSocket; the
  `telemetrySocket` module stays dormant unless `VITE_WS_URL` points at a custom backend.
- **State** lives in Zustand stores for UI state and the server inventory.
- **Data honesty.** The console never falls back to invented data when the agent is unreachable. It
  shows the error and an empty state, because a fabricated "installed", "active" or "online" reading
  about a real host is worse than showing nothing.
- A service worker caches static assets and deliberately ignores `/api/*`.

## The agent (`agent/server.js`)

- **One file, no dependencies**, Node.js 18 or newer; the packages bundle Node 22. It also runs on
  Bun.
- Binds `127.0.0.1:46509` by default and is run by the `vpsgui-agent` systemd unit as root, since it
  reports on systemd, installs packages and runs shell commands.
- Reads `/proc` for telemetry and shells out with `execFile` (no shell) for everything else except the
  explicit terminal endpoint.
- Keeps state under `/opt/vpsgui/agent`: `agent.env`, `users.db`, the encrypted secret store.
- Exposes a REST API under `/api/v1`. See [[API Reference|API-Reference]].
- Two credentials: the shared **agent token** and per-person **dashboard accounts**. See
  [[Authentication]].

## nginx

`deploy/nginx.conf` is the template every packaging method installs. It serves the console files,
proxies `/api/v1/` to the agent, and adds the Content-Security-Policy and hardening headers to every
response, including the API and error pages. TLS termination is added by certbot.

## Two programs, two install locations

| Part | Installed to | Updated by |
|---|---|---|
| Console | `/var/www/vpsgui/dist` | the package, or `npm run build` plus a copy |
| Agent | `/opt/vpsgui/agent` | the package, or `run.sh` |

When installing from source these are **separate**: `git pull` plus `npm run build` updates only the
console, and the agent is copied to `/opt/vpsgui/agent` by `run.sh`. Skipping that leaves a console
calling routes the old agent does not serve. Package installs update both together.

## Repository layout

```
agent/            the Node agent (server.js, server.cjs, install.sh)
src/              the console
tests/            Vitest, including integration tests that boot the real agent
sdk/node/         the `vpsgui` npm package: CLI and Node/TypeScript SDK
sdk/python/       the `vpsgui` PyPI package: CLI and Python SDK
apps/terminal/    VPSGUI Terminal: the SSH terminal app (Rust core on Tauri 2, xterm.js window)
website/          the public site (separate app, own dependencies)
packaging/        deb, rpm and shared setup script
scripts/          package builders, repository builders, smoke tests, install.sh
deploy/           nginx.conf
docs/             long-form docs
wiki/             source of these wiki pages
run.sh            all-in-one deploy script
```

## Packaging

How the `.deb`, `.rpm` and installer are built from one tree, with one pinned Node.js, is described on
[[Linux Packaging|Linux-Packaging]].

## Runtimes

Node.js 18+ and Bun 1.2+ are both supported for development and for running the agent. `bun run`
does not shim `node`, so scripts that name `node` (`agent:start`) have a `:bun` twin, and
`bun --bun run build` is what makes Vite itself run on Bun. The build output is the same either way.
