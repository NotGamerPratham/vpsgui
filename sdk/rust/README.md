# VPSGUI Rust SDK

A Rust client for the VPSGUI agent API, on [crates.io](https://crates.io/crates/vpsgui) with docs on
[docs.rs](https://docs.rs/vpsgui). Blocking, built on `ureq`; from async code, call it in
`spawn_blocking`.

```bash
cargo add vpsgui
```

```rust
fn main() -> Result<(), vpsgui::Error> {
    let c = vpsgui::Client::new(
        "https://vps.example.com/api/v1",
        std::env::var("VPSGUI_AGENT_TOKEN").ok(),
    )?;

    let t = c.telemetry()?;
    println!("CPU {:.0}% / {} cores", t.cpu_percent, t.cpu_cores);

    for ct in c.containers()? {
        println!("{} {} {}", ct.name, ct.state, ct.image);
    }
    Ok(())
}
```

`Client::from_env()` reads `VPSGUI_API_URL` and `VPSGUI_AGENT_TOKEN`, the same variables the
`vpsgui` command uses in CI, and normalises the URL like `vpsgui login` (scheme added if missing,
`/api/v1` appended), so `http://127.0.0.1:46509` works.

## What it covers

`health` (no token), `info`, `telemetry`, `processes`, `services`, `packages`, `containers`,
`images`, `container_action`, `list_files`, `read_file`, `write_file`, `delete_file`, `exec`,
`create_account`.

Anything else: `c.call::<serde_json::Value>("GET", "/catalog", None, None)`.

## Errors

Every failure is a `vpsgui::Error` with the agent's message, the HTTP status (0 for a network
failure or a timeout) and the endpoint. `err.is_auth()` is true for 401, 403 and 429.

## Security

The token is root-equivalent: anyone holding it controls the host. Read it from the environment
or a secret store, never commit it, and use an `https://` URL.

## Tests

`cargo test` runs against a small in-process HTTP server. With `VPSGUI_TEST_URL` and
`VPSGUI_TEST_TOKEN` set it also runs against a real agent, which CI does on every push.
