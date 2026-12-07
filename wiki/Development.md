# Development

## Prerequisites

Node.js 18 or newer and npm 9 or newer (or Bun 1.2+), and git.

## Run it locally

The console is useless without the agent, so run both:

```bash
git clone https://github.com/NotGamerPratham/vpsgui.git
cd vpsgui
npm install
```

In one terminal, the agent. It prints a token on first start:

```bash
npm run agent:start
```

In another, the console. Vite listens on port 3001 and proxies `/api/v1` to the agent on
`127.0.0.1:46509`:

```bash
npm run dev
```

Open the console and create the first account; it asks for the agent token once.

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | Vite dev server on port 3001 |
| `npm run agent:start` | the agent daemon (`agent:start:bun` on a machine with only Bun) |
| `npm run build` | `tsc && vite build`, the production bundle |
| `npm run typecheck` | TypeScript across both `src` and `tests` |
| `npm run lint` | ESLint |
| `npm test` | Vitest, including integration tests that boot the real agent |
| `npm run test:watch` | Vitest in watch mode |
| `npm run preview` | serve the production build |

## Before opening a pull request

Run all four. CI runs the same set:

```bash
npm run typecheck && npm run lint && npm test && npm run build
```

## Conventions

- **Icons:** Lucide only (`lucide-react`). No emoji.
- **Styling:** Tailwind CSS with the existing glassmorphism utilities (`bg-card/70 border-border/70`).
- **State:** Zustand for global UI state and the server inventory.
- **API access:** always through `apiClient` (`src/api/client.ts`). Never call `fetch` against the
  agent directly; the client adds the token, enforces a timeout and throws `ApiError`.
- **Live data:** polling via `startTelemetryPolling`. The agent has no WebSocket.
- **Data honesty:** never fall back to invented data when the agent is unreachable. Surface the error
  and render an empty state.
- **Secrets:** nothing secret in `VITE_*` variables; they are compiled into the public bundle.
- **TypeScript:** strict. No `any` without a stated reason.

## Credentials in development

There are two, and they are not interchangeable (see [[Authentication]]): the **agent token**, which the console
asks for once and never stores, and **dashboard accounts**, which use an HttpOnly cookie. The
sign-in page is real authentication. Do not reintroduce a client-side bypass.

## Tests worth knowing

- `tests/` contains drift guards for packaging, nginx config and the SDK config format. When one
  fails it usually means two places that must agree no longer do.
- The Node and Python SDKs both publish a `vpsgui` binary and share `~/.vpsgui/config.json`. That
  format is asserted from both sides (`tests/cliConfig.test.ts`, `sdk/python/tests/test_config.py`);
  change one config module and you must change the other.

## Building the packages

See [[Linux Packaging|Linux-Packaging]]. In short:

```bash
npm run build
bash scripts/build-deb.sh     1.6.0 amd64
bash scripts/build-rpm.sh     1.6.0 x86_64
bash scripts/build-tarball.sh 1.6.0 amd64
```

Each has a destructive smoke test (`scripts/smoke-*.sh`) that installs it on a real systemd host.

## The website

`website/` is a separate app with its own dependencies. See [[Website]].

## The terminal app

`apps/terminal` has its own dependencies (Bun) and its own Rust crate. From that folder:
`bun install`, `bun run tauri dev` for the app, `bun run test` for the interface tests, and
`cargo test` inside `src-tauri` for the storage and SSH tests (an in-process SSH server). An opt-in test
runs against a real OpenSSH server: set `VPSGUI_TEST_SSH=host:port:user:/path/to/key` and run
`cargo test -- --ignored`. See [[Terminal App|Terminal-App]].

## The promo video

`video/` is a Remotion project (its own dependencies) that renders the 54-second promo. From that folder:
`bun install`, `bun run studio` to preview, `bun run render` for `out/vpsgui-promo.mp4`.

- **Beat sync.** The music is 125 BPM; `src/beat.ts` holds the grid, and every scene is a whole number of
  bars with its cut on the bar line (`BARS` in `src/Root.tsx`).
- **Real data only.** The console scenes use screenshots of the real console running against a real
  agent, with public IP addresses blurred. Do not substitute invented numbers.
- **Sound.** Music is CC0 (see `public/music/CREDITS.md`). Sound effects are synthesised by
  `python scripts/make-sfx.py` into `public/sfx/`, and placed against the timeline in `SFX` in `src/Root.tsx`.

## Contributing

Fork, branch, commit, push, open a pull request. Full guide:
[CONTRIBUTING.md](https://github.com/NotGamerPratham/vpsgui/blob/main/CONTRIBUTING.md).
