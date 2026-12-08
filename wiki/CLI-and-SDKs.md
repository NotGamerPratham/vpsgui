# CLI and SDKs

Two official packages, both published as `vpsgui`: one on npm (CLI plus Node/TypeScript SDK), one on
PyPI (CLI plus Python SDK). They are the **same CLI** and share `~/.vpsgui/config.json`, so it does
not matter which one wins on your `PATH`.

## Install

```bash
npm install -g vpsgui
# or
pip install vpsgui
```

## Log in

```bash
vpsgui login vps.example.com
```

`login` reads the agent token with echo off, verifies it against the agent, and only then writes it to
disk with mode `0600`. Nothing is saved if the credentials do not work.

Several hosts are several **profiles**; `--profile <name>` works on every command.

In CI, skip the login and set environment variables. They take precedence over any saved profile and
nothing touches the disk:

```bash
export VPSGUI_API_URL=https://vps.example.com/api/v1
export VPSGUI_AGENT_TOKEN=...
```

`VPSGUI_API_URL` is normalised exactly like the URL you type at `vpsgui login`: a missing scheme is
added (`http://` for `localhost` and bare IPs, `https://` otherwise), trailing slashes are dropped and
`/api/v1` is appended if absent. `http://127.0.0.1:46509`, `vps.example.com` and the full API root
all work. The Go, Rust and Java `FromEnv` helpers do the same.

## Commands

```bash
vpsgui status                      # CPU, memory, disk, failing checks
vpsgui health                      # exits non-zero on a red check
vpsgui ps                          # docker containers
vpsgui ls /etc                     # list a directory on the host
vpsgui exec 'systemctl status nginx'
vpsgui create alice                # add a dashboard account; asks for the password
```

`vpsgui health` is built for monitoring: use it as a cron job or CI gate.

`vpsgui create <username> [password]` adds a dashboard account. Leave the password off and it asks
twice with echo off (a password typed on the command line stays in shell history, and the command
says so). The first account on a host is its `owner`, later ones default to `admin`, and `--role`
picks the role (`owner`, `admin`, `devops`, `developer` or `viewer`), which the agent enforces: `viewer`
and `developer` cannot change files, run commands or read secrets. See the table in [[Authentication]].

## Devices: SSH from the CLI

`vpsgui device` keeps saved SSH hosts in `~/.vpsgui/devices/` (one `0600` JSON file each, in a `0700`
folder), with the features of the VPSGUI Terminal app except its theme.

```bash
vpsgui device add web --host deploy@web.example.com:22   # asks for the password once, saves it
vpsgui ssh web                                           # no prompt, ever
vpsgui ssh web 'systemctl status nginx'
vpsgui scp web:/var/log/syslog .                         # and the other way round
vpsgui sftp web
vpsgui forward web --local 8080:localhost:80
```

- **Never asks again.** The password is stored with the device and given to OpenSSH through `SSH_ASKPASS`,
  never as an argument and never in shell history. A wrong saved password fails at once instead of
  prompting. It is plain text protected by file permissions (on Windows, an ACL for your user), so anyone who
  can read your home folder can read it. Prefer keys: `vpsgui key gen mykey`, then
  `vpsgui key copy mykey web`, then `vpsgui device edit web --key ~/.vpsgui/keys/mykey`. Or add
  `--no-save-password` to be asked every time.
- **Host features:** `--jump <device>` (chains of up to three, no loops), `--proxy socks5://h:1080` or
  `http://h:3128` (needs `nc`), `--cert`, `--agent-forwarding`, `--startup <snippet>`, `--env A=1,B=2`,
  `--utf8`, `--passphrase` for an encrypted key. A proxy and a jump host cannot be combined.
- **Snippets:** `vpsgui snippet add up "uptime"`, then `vpsgui snippet run up web`.
- **Host keys:** the first connection records the fingerprint in `~/.vpsgui/known_hosts`
  (`vpsgui known-hosts`); a changed key is refused until you run `vpsgui known-hosts rm <host>`.
- It needs the OpenSSH client (`ssh`, `scp`, `sftp`, `ssh-keygen`) on your `PATH`. Windows 10 and later have it
  as an optional feature. The Python CLI does not include these commands yet.

## Node.js / TypeScript SDK

```typescript
import { VpsguiClient } from 'vpsgui';

const client = new VpsguiClient({
  baseUrl: 'https://your-vps/api/v1',
  token: process.env.VPSGUI_AGENT_TOKEN,
});

const nodes = await client.nodes.list();
const containers = await client.docker.listContainers();
const telemetry = await client.system.telemetry();
```

Full docs: [sdk/node/README.md](https://github.com/NotGamerPratham/vpsgui/blob/main/sdk/node/README.md).

## Python SDK

```python
import os
from vpsgui import VpsguiClient

client = VpsguiClient(
    base_url="https://your-vps/api/v1",
    token=os.environ["VPSGUI_AGENT_TOKEN"],
)

nodes = client.nodes.list()
containers = client.docker.list_containers()
telemetry = client.system.telemetry()
```

Full docs: [sdk/python/README.md](https://github.com/NotGamerPratham/vpsgui/blob/main/sdk/python/README.md).

## Go, Rust and Java SDKs

```bash
go get github.com/NotGamerPratham/vpsgui/sdk/go@latest
cargo add vpsgui
```

```xml
<!-- Java 11+, repository https://jitpack.io -->
<dependency>
  <groupId>com.github.NotGamerPratham</groupId>
  <artifactId>vpsgui</artifactId>
  <version>sdk-java-v0.1.0</version>
</dependency>
```

All three cover the common calls with types (telemetry, processes, Docker, files, exec, accounts) and
give a raw-JSON escape hatch for the rest; all three read `VPSGUI_API_URL` and `VPSGUI_AGENT_TOKEN`
like the CLI, and normalise the URL the same way. CI runs them against a real agent on every push.

| SDK | Registry | Install |
|---|---|---|
| Go | [pkg.go.dev](https://pkg.go.dev/github.com/NotGamerPratham/vpsgui/sdk/go) (tag `sdk/go/v0.1.0`) | `go get github.com/NotGamerPratham/vpsgui/sdk/go@latest` |
| Rust | [crates.io](https://crates.io/crates/vpsgui), docs on [docs.rs](https://docs.rs/vpsgui) | `cargo add vpsgui` |
| Java | [JitPack](https://jitpack.io/#NotGamerPratham/vpsgui) (no login), and GitHub Packages as `dev.vpsgui:vpsgui` (needs a GitHub token to download). Not on Maven Central yet. | the dependency above |

Full docs: [sdk/go](https://github.com/NotGamerPratham/vpsgui/blob/main/sdk/go/README.md),
[sdk/rust](https://github.com/NotGamerPratham/vpsgui/blob/main/sdk/rust/README.md),
[sdk/java](https://github.com/NotGamerPratham/vpsgui/blob/main/sdk/java/README.md).

## Security notes

- The token you give an SDK or CLI is the **root-equivalent agent token**. Treat the config file and
  any CI secret that holds it accordingly.
- Prefer HTTPS base URLs. Over plain HTTP the token is readable on the network path.
- The config format (`~/.vpsgui/config.json`) is a contract between the two packages and is asserted
  from both sides in the test suites; changing one means changing the other.

## Publishing

Both packages are published from a GitHub Release by `.github/workflows/publish.yml`, which verifies
the build, checks the `bin` entry is executable and the tarball contains the CLI, and only then
publishes. A version on a registry cannot be replaced, so publishing is tied to a release rather than
to a push.

The Go and Rust SDKs are released by tags, through `.github/workflows/sdk-release.yml`:

- `sdk/go/vX.Y.Z`: the tag is the release. The workflow tests the module and asks the Go module proxy
  and pkg.go.dev to pick it up.
- `sdk/rust/vX.Y.Z`: the workflow checks the tag matches `Cargo.toml`, tests, and runs `cargo publish`.
  It needs a crates.io token in the repository secret `CARGO_REGISTRY_TOKEN`.
- `sdk/java/vX.Y.Z`: the workflow checks the tag matches `pom.xml`, tests, and publishes to GitHub
  Packages. A second tag, `sdk-java-vX.Y.Z`, is the version JitPack builds (see `jitpack.yml`).

See also the [[API Reference|API-Reference]] for the underlying endpoints.
