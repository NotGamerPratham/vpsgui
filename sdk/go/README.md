# VPSGUI Go SDK

A Go client for the VPSGUI agent API. Standard library only.

```bash
go get github.com/NotGamerPratham/vpsgui/sdk/go@latest
```

Docs: [pkg.go.dev](https://pkg.go.dev/github.com/NotGamerPratham/vpsgui/sdk/go). Versions are tags named
`sdk/go/vX.Y.Z`.

```go
package main

import (
	"context"
	"fmt"
	"log"
	"os"

	vpsgui "github.com/NotGamerPratham/vpsgui/sdk/go"
)

func main() {
	c, err := vpsgui.New("https://vps.example.com/api/v1", os.Getenv("VPSGUI_AGENT_TOKEN"))
	if err != nil {
		log.Fatal(err)
	}
	ctx := context.Background()

	t, err := c.System.Telemetry(ctx)
	if err != nil {
		log.Fatal(err)
	}
	fmt.Printf("CPU %.0f%% / %d cores\n", t.CPUPercent, t.CPUCores)

	containers, err := c.Docker.Containers(ctx)
	if err != nil {
		log.Fatal(err)
	}
	for _, ct := range containers {
		fmt.Println(ct.Name, ct.State, ct.Image)
	}
}
```

`vpsgui.FromEnv()` reads `VPSGUI_API_URL` and `VPSGUI_AGENT_TOKEN`, the same variables the `vpsgui`
command uses in CI, and normalises the URL like `vpsgui login` (scheme added if missing, `/api/v1`
appended), so `http://127.0.0.1:46509` works.

## What it covers

| Area | Methods |
|---|---|
| Agent | `Health` (no token), `Info` |
| System | `Telemetry`, `Processes`, `Services`, `Packages` |
| Docker | `Containers`, `Images`, `ContainerAction`, `RemoveImage` |
| Files | `List`, `Read`, `Write`, `Mkdir`, `Delete`, `Rename` |
| Security | `FirewallRules`, `AuditLogs`, `ListSecrets`, `RevealSecret` |
| Terminal | `Exec` |
| Accounts | `Create` |
| Backups, deployments | `List`, `Create`, `Pull` |

Anything else: `c.Do(ctx, "GET", "/catalog", nil, &out, 0)`, decoding into `json.RawMessage` if you
want the raw answer. Calls that return `json.RawMessage` above have no Go types yet.

## Errors

Every failure is an `*vpsgui.Error` with the agent's message, the HTTP status (0 for a network
failure or a timeout) and the endpoint. `vpsgui.IsAuthError(err)` is true for 401, 403 and 429.

## Security

The token is root-equivalent: anyone holding it controls the host. Read it from the environment
or a secret store, never commit it, and use an `https://` URL: over plain HTTP the token crosses
the network readable.

## Tests

`go test ./...` runs against an in-process fake agent. With `VPSGUI_TEST_URL` and
`VPSGUI_TEST_TOKEN` set it also runs against a real agent, which CI does on every push.

