# CLAUDE.md - Repository Guide for Anthropic Claude

## Commands

- **Development Server**: `npm run dev` (Vite on port 3001; proxies `/api/v1` to the agent on 127.0.0.1:46509)
- **Production Build**: `npm run build` (runs `tsc && vite build`)
- **Type Checking**: `npm run typecheck` (checks both `src` and `tests`)
- **Linting**: `npm run lint` (ESLint)
- **Tests**: `npm test` (Vitest; `npm run test:watch` to watch)
- **Agent**: `npm run agent:start` (the daemon the UI talks to - nothing works without it)
- **Preview Build**: `npm run preview`
- **1-Click Linux Deploy**: `sudo ./run.sh`
- **Bun**: supported alongside Node for everything except the installer. `bun install`, `bun run test`, `bun --bun run build`. Plain `bun run build` silently uses Node, because Bun honours Vite's `#!/usr/bin/env node` shebang unless `--bun` is passed. Scripts that name `node` (`agent:start`) have a `:bun` twin.

## Code Style & Guidelines

- **Icons**: 100% Lucide React icons (`lucide-react`). Never use Unicode emojis.
- **Styling**: Tailwind CSS with custom glassmorphism utilities (`bg-card/70 border-border/70`).
- **State Management**: Zustand for global UI state and server node inventory.
- **API Access**: Use `apiClient` (`src/api/client.ts`) for all REST requests. It attaches the agent token, enforces a timeout, and throws `ApiError` carrying the HTTP status - never call `fetch` directly against the agent.
- **Live Telemetry**: Delivered by polling via `startTelemetryPolling` (`src/services/telemetryPoller.ts`), which republishes on `globalEventBus`. The agent serves **no** WebSocket endpoint; `telemetrySocket` (`src/websocket/socket.ts`) stays dormant unless `VITE_WS_URL` is set for a custom backend.
- **Data Honesty**: Never fall back to invented data when the agent is unreachable. Surface the error and render an empty state - a fabricated "installed"/"active"/"online" reading about a real host is worse than showing nothing.
- **Credentials**: there are now two, and they are not interchangeable.
  - **Agent token** - root-equivalent: it authorises every API call including `/terminal/exec`, which
    is arbitrary shell as the agent user. The console must NOT store it (it was in `localStorage`, readable
    by any script on the page); it is typed once to create the first account and for the CLI and SDKs.
  - **Dashboard account** - username plus a scrypt-hashed password in the agent's 0600 `users.db`,
    exchanged for an HttpOnly, SameSite=Strict session cookie the frontend cannot read. Sessions
    live in memory with a 12h TTL, so an agent restart signs everyone out. The agent enforces the
    account's role on every request (`ROLE_PERMISSIONS` in `agent/server.js`); a route nobody
    classified is admin-only, so classify any new route.

  The login page used to be a local profile gate that set a `localStorage` flag and checked nothing.
  It is real authentication now; do not reintroduce a client-side bypass.
- **SDKs and CLI**: Node.js SDK in `sdk/node` (npm `vpsgui`, formerly `vpsgui-sdk`), Python SDK in
  `sdk/python` (PyPI `vpsgui`). Both publish a `vpsgui` binary and share `~/.vpsgui/config.json` -
  the format is a contract between them, asserted from both sides in `tests/cliConfig.test.ts` and
  `sdk/python/tests/test_config.py`. Change one config module and you must change the other.
- **Deploying**: the console and the agent install to different places. `git pull` + `npm run build`
  updates `/var/www/vpsgui` only; the agent runs from `/opt/vpsgui/agent` and is copied there by
  `run.sh`. Skipping it leaves a console calling routes the old agent does not serve.
- **Author**: NotGamerPratham ([notgamerpratham.com](https://notgamerpratham.com)).
