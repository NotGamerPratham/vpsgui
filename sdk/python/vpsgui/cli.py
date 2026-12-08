"""The ``vpsgui`` command.

A deliberately small surface: sign in once, then run the handful of things an
operator wants from a terminal without opening the dashboard. Anything richer
belongs in a script against the SDK, which is what this shares its config with.

Kept behaviour-compatible with the Node CLI in sdk/node/src/cli.ts - same
commands, same flags, same config file - because both packages install a binary
called ``vpsgui`` and only one of them can be first on PATH.
"""

from __future__ import annotations

import argparse
import getpass
import os
import re
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlparse
from typing import Any, Dict, List, Optional, Sequence

from vpsgui import devices as dev
from vpsgui.client import VpsguiClient, VpsguiError
from vpsgui.config import (
    config_path,
    load_credentials,
    normalise_url,
    read_config,
    resolve_profile_name,
    supports_mode,
    utc_now,
    write_config,
)

VERSION = "1.4.0"

# ---------------------------------------------------------------------------
# Output
# ---------------------------------------------------------------------------

# Respect NO_COLOR, and never emit escapes when piped - `vpsgui ps | grep` and
# `vpsgui status > log` should produce plain text.
_USE_COLOR = sys.stdout.isatty() and not os.environ.get("NO_COLOR")
_ESC = chr(27)


def _paint(code: str):
    def apply(text: str) -> str:
        return f"{_ESC}[{code}m{text}{_ESC}[0m" if _USE_COLOR else text

    return apply


bold = _paint("1")
dim = _paint("2")
red = _paint("31")
green = _paint("32")
yellow = _paint("33")
cyan = _paint("36")


def out(line: str = "") -> None:
    print(line)


class CliError(Exception):
    """A message for the operator, with an optional next step."""

    def __init__(self, message: str, hint: Optional[str] = None) -> None:
        super().__init__(message)
        self.message = message
        self.hint = hint


def table(rows: Sequence[Sequence[str]]) -> None:
    if not rows:
        return
    widths = [max(len(str(row[i])) for row in rows) for i in range(len(rows[0]))]
    for index, row in enumerate(rows):
        cells = [
            str(cell) if i == len(row) - 1 else str(cell).ljust(widths[i]) for i, cell in enumerate(row)
        ]
        line = "  ".join(cells)
        out(bold(line) if index == 0 else line)


# ---------------------------------------------------------------------------
# Errors
# ---------------------------------------------------------------------------


def describe(exc: BaseException) -> CliError:
    """Translate agent failures into something an operator can act on."""
    if isinstance(exc, VpsguiError):
        if exc.status == 401:
            return CliError("The agent rejected the token (401).", "Run: vpsgui login")
        # 403 means two unrelated things. Path confinement is by far the more
        # common one, and telling someone to sign in again when the real problem
        # is that /etc is not a configured root sends them down the wrong path.
        if exc.status == 403:
            if "root" in exc.message.lower():
                return CliError(exc.message, "Run `vpsgui whoami` to see which paths this agent allows.")
            return CliError(f"{exc.message} (403)", "If this is unexpected, run: vpsgui login")
        if exc.status == 429:
            return CliError("Locked out after repeated failed attempts. Wait a few minutes.")
        if exc.status == 404:
            return CliError(
                f"{exc.endpoint} does not exist on this agent (404).",
                "The agent is probably older than this CLI. Re-run the installer on the host: sudo ./run.sh",
            )
        if exc.status == 0:
            return CliError(
                f"Could not reach the agent: {exc.message}",
                "Check the URL, that the agent is running, and that the port is open.",
            )
        return CliError(f"{exc.message} ({exc.status})")
    if isinstance(exc, CliError):
        return exc
    return CliError(str(exc))


# ---------------------------------------------------------------------------
# Client
# ---------------------------------------------------------------------------


def connect(args: argparse.Namespace) -> VpsguiClient:
    creds = load_credentials(getattr(args, "profile", None))
    if creds is None:
        raise CliError("Not signed in.", "Run: vpsgui login")
    url, token, _ = creds
    return VpsguiClient(base_url=url, token=token)


# ---------------------------------------------------------------------------
# Commands
# ---------------------------------------------------------------------------


def cmd_login(args: argparse.Namespace) -> int:
    """Save credentials for a host, after proving they work.

    Verifying before writing matters: a saved-but-wrong token turns every later
    command into a 401 that looks like the agent is broken, and the operator has
    no way to tell which of the two values they got wrong.
    """
    profile_name = args.profile or "default"

    raw_url = args.url_positional or args.url or input("Agent URL: ").strip()
    url = normalise_url(raw_url)

    # --token exists for automation, but it lands in shell history, so the
    # interactive path stays the default and the docs only show that one.
    token = args.token or os.environ.get("VPSGUI_AGENT_TOKEN") or ""
    if not token:
        out(dim("The agent token is in /opt/vpsgui/agent/agent.env on the host. It grants root-equivalent control."))
        if sys.stdin.isatty():
            # getpass reads from the tty with echo off, so the token cannot be
            # shoulder-surfed or captured in a screen recording.
            token = getpass.getpass("Agent token: ").strip()
        else:
            token = sys.stdin.readline().strip()
    if not token:
        raise CliError("No token entered.")

    out(dim(f"Verifying {url}..."))
    client = VpsguiClient(base_url=url, token=token)
    info = client.info()

    # Nice-to-have; a host that answers /agent/info but not /node is still usable.
    try:
        hostname = client.nodes.get().get("name")
    except VpsguiError:
        hostname = None

    config = read_config()
    config["profiles"][profile_name] = {
        "url": url,
        "token": token,
        "hostname": hostname,
        "agentVersion": info.get("version"),
        "savedAt": utc_now(),
    }
    config["current"] = profile_name
    write_config(config)

    out()
    out(f"{green('Signed in')} to {bold(hostname or url)}")
    out(f"{dim('agent')}    {info.get('version')} on {info.get('platform')}")
    out(f"{dim('profile')}  {profile_name}")
    # NTFS ignores POSIX modes, so only claim the file is locked down where that
    # is actually true.
    mode_note = dim(" (mode 0600)") if supports_mode() else ""
    out(f"{dim('saved')}    {config_path()}{mode_note}")
    if info.get("shellEnabled") is False:
        out(dim("Shell execution is disabled on this agent, so `vpsgui exec` will not work."))
    return 0


def cmd_logout(args: argparse.Namespace) -> int:
    config = read_config()
    name = resolve_profile_name(config, args.profile)

    if args.all:
        count = len(config["profiles"])
        config["profiles"] = {}
        config["current"] = "default"
        write_config(config)
        out(f"Removed {count} profile{'' if count == 1 else 's'}.")
        return 0

    if name not in config["profiles"]:
        out(f'No profile named "{name}".')
        return 0

    del config["profiles"][name]
    if config["current"] == name:
        remaining = list(config["profiles"])
        config["current"] = remaining[0] if remaining else "default"
    write_config(config)
    out(f'Removed profile "{name}".')
    out(dim("The token is gone from this machine. It is still valid on the host - rotate it there if it leaked."))
    return 0


def cmd_whoami(args: argparse.Namespace) -> int:
    creds = load_credentials(args.profile)
    if creds is None:
        out("Not signed in.")
        out(dim("Run: vpsgui login"))
        return 1

    url, token, source = creds
    out(f"{dim('url')}     {url}")
    out(f"{dim('source')}  {source}")

    client = VpsguiClient(base_url=url, token=token)
    try:
        info = client.info()
        node = client.nodes.get()
    except VpsguiError as exc:
        error = describe(exc)
        out(f"{yellow('Saved, but not working:')} {error.message}")
        if error.hint:
            out(dim(error.hint))
        return 1

    out(f"{dim('host')}    {node.get('name')}")
    out(f"{dim('agent')}   {info.get('version')} on {info.get('platform')}")
    out(f"{dim('roots')}   {', '.join(info.get('fileRoots') or [])}")
    out(green("Token accepted."))
    return 0


def cmd_profiles(args: argparse.Namespace) -> int:
    config = read_config()
    if not config["profiles"]:
        out("No profiles. Run: vpsgui login")
        return 0

    rows: List[List[str]] = [["", "PROFILE", "HOST", "URL", "AGENT"]]
    for name, profile in config["profiles"].items():
        rows.append([
            "*" if name == config["current"] else " ",
            name,
            profile.get("hostname") or "-",
            profile.get("url") or "-",
            profile.get("agentVersion") or "-",
        ])
    table(rows)
    return 0


def cmd_use(args: argparse.Namespace) -> int:
    config = read_config()
    if args.name not in config["profiles"]:
        known = ", ".join(config["profiles"]) or "none"
        raise CliError(f'No profile named "{args.name}".', f"Known: {known}")
    config["current"] = args.name
    write_config(config)
    profile = config["profiles"][args.name]
    out(f'Now using "{args.name}" ({profile.get("hostname") or profile.get("url")}).')
    return 0


def _bar(percent: float) -> str:
    width = 20
    filled = max(0, min(width, round((percent / 100) * width)))
    glyph = "#" * filled + "-" * (width - filled)
    colour = red if percent >= 90 else yellow if percent >= 70 else green
    return colour(glyph)


def cmd_status(args: argparse.Namespace) -> int:
    client = connect(args)
    node = client.nodes.get()
    telemetry = client.system.telemetry()
    health = client.nodes.health()

    os_info: Dict[str, Any] = node.get("os") or {}
    hardware: Dict[str, Any] = node.get("hardware") or {}

    uptime_hours = int((os_info.get("uptimeSeconds") or 0) // 3600)
    uptime = f"{uptime_hours // 24}d {uptime_hours % 24}h" if uptime_hours >= 24 else f"{uptime_hours}h"

    out(bold(str(node.get("name"))))
    out(dim(f"{os_info.get('name')} {os_info.get('version')} - kernel {os_info.get('kernel')} - up {uptime}"))
    out()
    for label, percent, detail in (
        ("cpu  ", telemetry.get("cpuPercent", 0), f"{hardware.get('cpuCores')} cores"),
        ("mem  ", telemetry.get("ramPercent", 0), f"{hardware.get('ramGb')} GB"),
        ("disk ", telemetry.get("diskPercent", 0), f"{hardware.get('diskGb')} GB"),
    ):
        out(f"{label} {_bar(percent)} {str(percent).rjust(3)}%  {dim(detail)}")

    failing = [check for check in health if check.get("status") != "green"]
    if failing:
        out()
        out(bold("Checks needing attention"))
        for check in failing:
            mark = red("x") if check.get("status") == "red" else yellow("!")
            message = check.get("message")
            out(f"  {mark} {check.get('name')}{dim(' - ' + message) if message else ''}")
    return 0


def cmd_health(args: argparse.Namespace) -> int:
    client = connect(args)
    checks = client.nodes.health()
    rows: List[List[str]] = [["", "CHECK", "DETAIL"]]
    for check in checks:
        status = check.get("status")
        mark = green("ok") if status == "green" else red("fail") if status == "red" else yellow("warn")
        rows.append([mark, str(check.get("name")), str(check.get("message") or "")])
    table(rows)
    # A red check is a real problem on the host, so exit non-zero and let a
    # monitoring cron treat `vpsgui health` as a probe.
    return 1 if any(c.get("status") == "red" for c in checks) else 0


def cmd_ps(args: argparse.Namespace) -> int:
    client = connect(args)
    containers = client.docker.list_containers()
    if not containers:
        out("No containers.")
        return 0

    rows: List[List[str]] = [["NAME", "IMAGE", "STATUS", "CPU", "MEM"]]
    for container in containers:
        cpu = container.get("cpuPercent")
        memory = container.get("memoryUsageMb")
        rows.append([
            str(container.get("name")),
            str(container.get("image")),
            str(container.get("status")),
            "-" if cpu is None else f"{cpu}%",
            f"{memory} MB" if memory else "-",
        ])
    table(rows)
    return 0


def cmd_ls(args: argparse.Namespace) -> int:
    client = connect(args)
    items = client.files.list(args.path)
    if not items:
        out(dim("(empty)"))
        return 0

    rows: List[List[str]] = [["TYPE", "SIZE", "MODIFIED", "NAME"]]
    for item in items:
        is_dir = item.get("type") == "directory"
        modified = item.get("modifiedAt")
        rows.append([
            "dir" if is_dir else "file",
            "-" if is_dir else str(item.get("size", "-")),
            str(modified)[:16].replace("T", " ") if modified else "-",
            cyan(str(item.get("name"))) if is_dir else str(item.get("name")),
        ])
    table(rows)
    return 0


def cmd_exec(args: argparse.Namespace) -> int:
    command = " ".join(args.command).strip()
    if not command:
        raise CliError("Nothing to run.", 'Usage: vpsgui exec "systemctl status nginx"')

    client = connect(args)
    result = client.terminal.exec(command)
    output = result.get("output") or ""
    if output:
        sys.stdout.write(output if output.endswith("\n") else output + "\n")
    # Mirror the remote command's disposition, so `vpsgui exec ... && next`
    # behaves the way it would over ssh.
    return 0 if result.get("success") else 1


ROLES = ("owner", "admin", "devops", "developer", "viewer")


def cmd_create(args: argparse.Namespace) -> int:
    """Create a dashboard account: ``vpsgui create <username> [password]``.

    The password is optional on purpose. Given on the command line it works (that is the quick
    form), but it lands in shell history and the process list, so the command says so and the docs
    lead with the prompt, which asks twice and echoes nothing.
    """
    creds = load_credentials(getattr(args, "profile", None))
    if creds is None:
        raise CliError("Not signed in.", "Run: vpsgui login")
    url, token, _ = creds

    username = (args.username or input("Username: ")).strip()
    if not username:
        raise CliError("No username entered.")

    if args.role is not None and args.role not in ROLES:
        raise CliError("Role must be one of: " + ", ".join(ROLES))

    password = args.password
    if password is not None:
        sys.stderr.write(
            f"{yellow('note')} {dim('A password on the command line stays in shell history. Leave it off to be asked instead.')}\n"
        )
    elif sys.stdin.isatty():
        password = getpass.getpass("Password: ")
        if getpass.getpass("Repeat password: ") != password:
            raise CliError("The two passwords do not match.")
    else:
        password = sys.stdin.readline().rstrip("\n")
    if not password:
        raise CliError("No password entered.")

    # The password travels to the agent over whatever URL the profile uses. Plain HTTP to another
    # machine means it crosses the network readable, which is worth a line before it happens.
    host = urlparse(url).hostname or ""
    if url.startswith("http://") and host not in ("localhost", "127.0.0.1", "::1"):
        sys.stderr.write(
            f"{yellow('warning')} {url} is plain HTTP, so this password crosses the network "
            "unencrypted. Prefer https, or an SSH tunnel.\n"
        )

    client = VpsguiClient(base_url=url, token=token)
    account = client.accounts.create(username, password, args.role)
    out(f"{green('Created')} account {bold(account['username'])} {dim('(' + account['role'] + ')')}")
    out(f"{dim('dashboard')}  {re.sub(r'/api/v1$', '', url)}/")
    return 0


# ---------------------------------------------------------------------------
# Argument parsing
# ---------------------------------------------------------------------------


# ---------------------------------------------------------------------------
# Devices: saved SSH hosts, the Terminal app's features from the command line
# ---------------------------------------------------------------------------


def _need_device(name: Optional[str]):
    if not name:
        raise CliError("Which device?", "List them with: vpsgui device ls")
    everyone = dev.list_devices()
    found = next((d for d in everyone if d["name"] == name), None)
    if found is None:
        names = ", ".join(d["name"] for d in everyone) or "none"
        raise CliError(f'No saved device named "{name}".', f"Saved: {names}. Add one with: vpsgui device add {name} --host <host>")
    return found, everyone


def _apply_device_flags(d: Dict[str, Any], args: argparse.Namespace) -> None:
    """Shared by `device add` and `device edit`, so edit accepts exactly what add does."""
    if args.host:
        m = re.match(r"^(?:([^@\s]+)@)?(\[[^\]]+\]|[^:\s]+)(?::(\d{1,5}))?$", args.host)
        if not m:
            raise CliError(f'"{args.host}" is not a host. Use host, user@host or user@host:port.')
        if m.group(1):
            d["username"] = m.group(1)
        d["host"] = m.group(2).strip("[]")
        if m.group(3):
            d["port"] = int(m.group(3))
    if args.user:
        d["username"] = args.user
    if args.port:
        d["port"] = int(args.port)
    if args.key:
        d["auth"], d["keyPath"] = "key", args.key
        d.pop("password", None)
    if args.cert:
        d["certPath"] = args.cert
    if args.password is not None:
        d["auth"] = "password"
        d.pop("keyPath", None)
        if args.no_save_password:
            d.pop("password", None)
        else:
            d["password"] = args.password or getpass.getpass(f"Password for {d['username']}@{d['host']}: ")
            if not d["password"]:
                raise CliError("No password entered.")
    if args.passphrase is not None:
        d["passphrase"] = args.passphrase or getpass.getpass(f"Passphrase for {d.get('keyPath') or 'the key'}: ")
    if args.jump is not None:
        d.pop("jump", None) if args.jump == "none" else d.__setitem__("jump", args.jump)
    if args.proxy is not None:
        d.pop("proxy", None) if args.proxy == "none" else d.__setitem__("proxy", dev.parse_proxy(args.proxy))
    if args.agent_forwarding is not None:
        d["agentForwarding"] = args.agent_forwarding != "false"
    if args.utf8 is not None:
        d["utf8"] = args.utf8 != "false"
    if args.startup is not None:
        d.pop("startup", None) if args.startup == "none" else d.__setitem__("startup", args.startup)
    if args.env is not None:
        if args.env == "none":
            d.pop("env", None)
        else:
            d["env"] = {**(d.get("env") or {}), **dev.parse_env(args.env)}


def cmd_device(args: argparse.Namespace) -> int:
    sub, name = args.action, args.name
    if sub == "add":
        if not name:
            raise CliError("Name the device.", "Usage: vpsgui device add <name> --host user@host[:port] [--password | --key <path>]")
        if dev.read_device(name):
            raise CliError(f'"{name}" already exists.', f"Change it with: vpsgui device edit {name} ...")
        d: Dict[str, Any] = {
            "name": dev.valid_name(name),
            "host": "",
            "port": 22,
            "username": os.environ.get("USER") or os.environ.get("USERNAME") or "root",
            "auth": "password",
            "createdAt": datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
        }
        _apply_device_flags(d, args)
        if not d["host"]:
            raise CliError("Which host?", "Pass --host user@host[:port]")
        # Nothing chosen: ask once, here, and never again.
        if d["auth"] == "password" and not d.get("password") and not args.no_save_password:
            d["password"] = getpass.getpass(f"Password for {d['username']}@{d['host']} (saved, asked once): ")
            if not d["password"]:
                raise CliError("No password entered.", "Use --no-save-password to be asked on every connection instead.")
        dev.save_device(d)
        address = f"{d['username']}@{d['host']}:{d['port']}"
        out(f"{green('Saved')} {bold(d['name'])}  {dim(address)}")
        mode = "" if sys.platform == "win32" else " (mode 0600)"
        out(dim(f"stored in {dev.devices_dir() / (d['name'] + '.json')}{mode}"))
        out(f"Connect with: {bold('vpsgui ssh ' + d['name'])}")
        return 0
    if sub == "edit":
        d, _ = _need_device(name)
        _apply_device_flags(d, args)
        dev.save_device(d)
        out(f"{green('Updated')} {bold(d['name'])}")
        return 0
    if sub == "rename":
        d, _ = _need_device(name)
        if not args.new_name:
            raise CliError("New name?", "Usage: vpsgui device rename <old> <new>")
        if dev.read_device(args.new_name):
            raise CliError(f'"{args.new_name}" already exists.')
        dev.remove_device(d["name"])
        d["name"] = dev.valid_name(args.new_name)
        dev.save_device(d)
        for other in dev.list_devices():
            if other.get("jump") == name:
                other["jump"] = args.new_name
                dev.save_device(other)
        out(f"Renamed to {bold(args.new_name)}.")
        return 0
    if sub in ("rm", "remove"):
        d, everyone = _need_device(name)
        users = [x["name"] for x in everyone if x.get("jump") == d["name"]]
        if users:
            raise CliError(f'{", ".join(users)} jump through "{d["name"]}".', "Change those first: vpsgui device edit <name> --jump none")
        dev.remove_device(d["name"])
        out(f'Removed "{d["name"]}". The password went with it.')
        return 0
    if sub == "show":
        d, _ = _need_device(name)

        def row(k: str, v: Any) -> None:
            if v not in (None, ""):
                out(f"{dim(k.ljust(10))} {v}")

        if d.get("auth") == "key":
            auth = f"key {d.get('keyPath')}{' (passphrase saved)' if d.get('passphrase') else ''}"
        else:
            auth = "password (saved)" if d.get("password") else "password (asks each time)"
        proxy = d.get("proxy")
        row("name", bold(d["name"]))
        row("address", f"{d['username']}@{d['host']}:{d['port']}")
        row("auth", auth)
        row("cert", d.get("certPath"))
        row("jump", d.get("jump"))
        row("proxy", proxy and f"{proxy['kind']}://{proxy['host']}:{proxy['port']}")
        row("agent fwd", "on" if d.get("agentForwarding") else None)
        row("startup", d.get("startup"))
        row("env", d.get("env") and " ".join(f"{k}={v}" for k, v in d["env"].items()))
        row("utf-8", "on" if d.get("utf8") else None)
        row("last used", d.get("lastConnected"))
        return 0
    everyone = dev.list_devices()
    if not everyone:
        out("No devices. Add one: vpsgui device add <name> --host user@host")
        return 0
    rows = [["NAME", "ADDRESS", "AUTH", "VIA", "LAST USED"]]
    for d in everyone:
        rows.append([
            d["name"],
            f"{d['username']}@{d['host']}" + ("" if d["port"] == 22 else f":{d['port']}"),
            "key" if d.get("auth") == "key" else ("password*" if d.get("password") else "password"),
            d.get("jump") or (d["proxy"]["kind"] if d.get("proxy") else "-"),
            d["lastConnected"][:16].replace("T", " ") if d.get("lastConnected") else "-",
        ])
    table(rows)
    out(dim("* saved: never asked again"))
    return 0


def _startup_for(d: Dict[str, Any]) -> Optional[str]:
    if not d.get("startup"):
        return None
    snip = next((x for x in dev.read_snippets() if x["name"] == d["startup"]), None)
    if snip is None:
        raise CliError(f'The startup snippet "{d["startup"]}" does not exist.', f'Create it with: vpsgui snippet add {d["startup"]} "<command>"')
    return snip["command"]


def cmd_ssh(args: argparse.Namespace) -> int:
    d, everyone = _need_device(args.device)
    command = " ".join(args.command) or None
    argv = dev.ssh_args(d, everyone, command=command, tty=args.tty, startup=None if command else _startup_for(d), verbose=args.verbose)
    return dev.run_tool("ssh", d, everyone, argv)


def cmd_forward(args: argparse.Namespace) -> int:
    d, everyone = _need_device(args.device)
    forwards: List[str] = []
    if args.local:
        forwards += ["-L", args.local]
    if args.remote:
        forwards += ["-R", args.remote]
    if args.socks:
        forwards += ["-D", args.socks]
    if not forwards:
        raise CliError("Nothing to forward.", "Use --local 8080:localhost:80, --remote 9000:localhost:3000 or --socks 1080")
    out(dim("Forwarding. Press Ctrl+C to stop."))
    return dev.run_tool("ssh", d, everyone, dev.ssh_args(d, everyone, forwards=forwards, no_shell=True))


def cmd_scp(args: argparse.Namespace) -> int:
    everyone = dev.list_devices()
    target: Optional[Dict[str, Any]] = None
    mapped: List[str] = []
    for a in args.paths:
        m = re.match(r"^([A-Za-z0-9][A-Za-z0-9._-]*):(.*)$", a)
        d = m and next((x for x in everyone if x["name"] == m.group(1)), None)
        if not m or d is None or re.match(r"^[A-Za-z]$", m.group(1)):  # also leaves C:\ paths alone
            mapped.append(a)
            continue
        if target is not None and target["name"] != d["name"]:
            raise CliError("Copying between two devices is not supported. Copy via this machine in two steps.")
        target = d
        mapped.append(dev.remote_spec(d, m.group(2) or "."))
    if target is None or len(mapped) < 2:
        raise CliError("Usage: vpsgui scp <device>:<path> <local> | vpsgui scp <local> <device>:<path>")
    extra = ["-r"] if args.recursive else []
    return dev.run_tool("scp", target, everyone, [*dev.common_args(target, everyone, "-P"), *extra, *mapped])


def cmd_sftp(args: argparse.Namespace) -> int:
    d, everyone = _need_device(args.device)
    return dev.run_tool("sftp", d, everyone, [*dev.common_args(d, everyone, "-P"), f"{d['username']}@{d['host']}"])


def cmd_snippet(args: argparse.Namespace) -> int:
    items = dev.read_snippets()
    sub = args.action
    if sub == "add":
        command = " ".join(args.rest[1:])
        if not args.rest or not command:
            raise CliError('Usage: vpsgui snippet add <name> "<command>"')
        name = dev.valid_name(args.rest[0])
        dev.write_snippets([s for s in items if s["name"] != name] + [{"name": name, "command": command}])
        out(f"{green('Saved')} snippet {bold(name)}")
        return 0
    if sub == "rm":
        name = args.rest[0] if args.rest else ""
        if not any(s["name"] == name for s in items):
            raise CliError(f'No snippet "{name}".')
        dev.write_snippets([s for s in items if s["name"] != name])
        out(f'Removed snippet "{name}".')
        return 0
    if sub == "run":
        name = args.rest[0] if args.rest else ""
        snip = next((s for s in items if s["name"] == name), None)
        if snip is None:
            raise CliError(f'No snippet "{name}".', "Saved: " + (", ".join(s["name"] for s in items) or "none"))
        d, everyone = _need_device(args.rest[1] if len(args.rest) > 1 else None)
        return dev.run_tool("ssh", d, everyone, dev.ssh_args(d, everyone, command=snip["command"]))
    if not items:
        out('No snippets. Add one: vpsgui snippet add <name> "<command>"')
        return 0
    table([["NAME", "COMMAND"], *[[s["name"], s["command"]] for s in items]])
    return 0


def cmd_key(args: argparse.Namespace) -> int:
    sub, kd = args.action, dev.keys_dir()
    rest = args.rest
    if sub in ("gen", "generate"):
        if not rest:
            raise CliError("Usage: vpsgui key gen <name> [--type ed25519|ecdsa|rsa] [--bits 4096] [--passphrase]")
        name = dev.valid_name(rest[0])
        ktype = args.type or "ed25519"
        if ktype not in ("ed25519", "ecdsa", "rsa"):
            raise CliError(f'Key type "{ktype}" is not supported.', "ed25519, ecdsa or rsa")
        if not dev.find_binary("ssh-keygen"):
            raise CliError("ssh-keygen is not installed.", "Install the OpenSSH client.")
        kd.mkdir(parents=True, exist_ok=True, mode=0o700)
        file = kd / name
        passphrase = getpass.getpass("Passphrase for the new key: ") if args.passphrase else ""
        cmd = ["ssh-keygen", "-q", "-t", ktype, "-N", passphrase, "-C", f"vpsgui {name}", "-f", str(file)]
        if ktype != "ed25519":
            cmd += ["-b", args.bits or ("4096" if ktype == "rsa" else "384")]
        if subprocess.call(cmd) != 0:
            raise CliError("ssh-keygen failed.")
        out(f"{green('Created')} {file}")
        out(Path(str(file) + ".pub").read_text(encoding="utf8").strip())
        out(dim(f"Use it: vpsgui device add <name> --host user@host --key {file}"))
        return 0
    if sub == "pub":
        try:
            out((kd / f"{rest[0]}.pub").read_text(encoding="utf8").strip())
        except (OSError, IndexError):
            raise CliError(f'No key "{rest[0] if rest else ""}".', "List them with: vpsgui key ls")
        return 0
    if sub == "rm":
        name = dev.valid_name(rest[0] if rest else "")
        for f in (kd / name, kd / f"{name}.pub"):
            try:
                f.unlink()
            except OSError:
                pass
        out(f'Removed key "{name}".')
        return 0
    if sub == "copy":
        if len(rest) < 2:
            raise CliError("Usage: vpsgui key copy <key> <device>")
        d, everyone = _need_device(rest[1])
        try:
            pub = (kd / f"{rest[0]}.pub").read_text(encoding="utf8").strip()
        except OSError:
            raise CliError(f'No key "{rest[0]}".', f"Create it with: vpsgui key gen {rest[0]}")
        quoted = pub.replace("'", "'\\''")
        script = f"umask 077; mkdir -p ~/.ssh; grep -qxF '{quoted}' ~/.ssh/authorized_keys 2>/dev/null || echo '{quoted}' >> ~/.ssh/authorized_keys"
        code = dev.run_tool("ssh", d, everyone, dev.ssh_args(d, everyone, command=script))
        if code == 0:
            out(green("Key installed.") + dim(f" Switch to it: vpsgui device edit {d['name']} --key {kd / rest[0]}"))
        return code
    names = sorted(f.name[:-4] for f in kd.glob("*.pub")) if kd.is_dir() else []
    if not names:
        out("No keys. Create one: vpsgui key gen <name>")
        return 0
    rows = [["NAME", "TYPE", "FINGERPRINT"]]
    for n in names:
        r = subprocess.run(["ssh-keygen", "-l", "-f", str(kd / f"{n}.pub")], capture_output=True, text=True)
        parts = r.stdout.strip().split()
        rows.append([n, (parts[-1].strip("()") if parts else "-") or "-", parts[1] if len(parts) > 1 else "-"])
    table(rows)
    return 0


def cmd_known_hosts(args: argparse.Namespace) -> int:
    path = dev.known_hosts_path()
    if args.action in ("rm", "forget"):
        if not args.host:
            raise CliError("Which host?", "Usage: vpsgui known-hosts rm <host>")
        r = subprocess.run(["ssh-keygen", "-R", args.host, "-f", str(path)], capture_output=True, text=True)
        out(f"Forgot {args.host}." if r.returncode == 0 else (r.stderr or "Nothing to forget.").strip())
        return 0
    try:
        text = path.read_text(encoding="utf8")
    except OSError:
        out("No trusted hosts yet. The first connection to a device records its fingerprint.")
        return 0
    rows = [["HOST", "TYPE", "FINGERPRINT"]]
    for line in (ln for ln in text.splitlines() if ln.strip() and not ln.startswith("#")):
        host, ktype = line.split()[:2]
        r = subprocess.run(["ssh-keygen", "-l", "-f", "-"], input=line + "\n", capture_output=True, text=True)
        parts = r.stdout.strip().split()
        rows.append([host if len(host) <= 40 else host[:37] + "...", ktype, parts[1] if len(parts) > 1 else "-"])
    table(rows)
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="vpsgui",
        description="Control a VPSGUI agent from the terminal.",
        epilog=(
            "Environment: VPSGUI_API_URL and VPSGUI_AGENT_TOKEN use credentials without a saved "
            "profile; VPSGUI_PROFILE sets the default profile; VPSGUI_CONFIG_DIR overrides "
            "~/.vpsgui; NO_COLOR disables colour."
        ),
    )
    parser.add_argument("--version", action="version", version=VERSION)
    sub = parser.add_subparsers(dest="command")

    def add(name: str, help_text: str, handler) -> argparse.ArgumentParser:
        p = sub.add_parser(name, help=help_text)
        p.add_argument("--profile", help="Act on a specific saved host")
        p.set_defaults(handler=handler)
        return p

    login = add("login", "Save credentials for a host, after checking they work", cmd_login)
    login.add_argument("url_positional", nargs="?", metavar="url", help="Agent URL")
    login.add_argument("--url", help="Agent URL")
    login.add_argument("--token", help="Agent token (ends up in shell history)")

    logout = add("logout", "Forget this machine's copy of the token", cmd_logout)
    logout.add_argument("--all", action="store_true", help="Remove every profile")

    add("whoami", "Show the active profile and confirm the agent accepts it", cmd_whoami)
    create = add("create", "Create a dashboard account (asks for the password if you leave it off)", cmd_create)
    create.add_argument("username", nargs="?", help="Username: 3-32 letters, digits, dot, underscore or hyphen")
    create.add_argument("password", nargs="?", help="Password, 12+ characters (ends up in shell history)")
    create.add_argument("--role", help="owner, admin, devops, developer or viewer (default: owner for a host's first account, admin after)")

    add("profiles", "List saved hosts", cmd_profiles)

    use = add("use", "Switch the default host", cmd_use)
    use.add_argument("name", help="Profile name")

    add("status", "CPU, memory, disk, and any failing checks", cmd_status)
    add("health", "Every health check, one per line", cmd_health)
    add("ps", "Docker containers", cmd_ps)

    ls = add("ls", "List a directory on the host", cmd_ls)
    ls.add_argument("path", nargs="?", default="/", help="Directory to list (default /)")

    ex = add("exec", "Run a shell command on the host", cmd_exec)
    ex.add_argument("command", nargs=argparse.REMAINDER, help="Command to run")

    dv = add("device", "Saved SSH devices: add, edit, rename, rm, show, ls", cmd_device)
    dv.add_argument("action", nargs="?", default="ls", choices=["add", "edit", "rename", "rm", "remove", "show", "ls", "list"])
    dv.add_argument("name", nargs="?")
    dv.add_argument("new_name", nargs="?", help="New name, for rename")
    dv.add_argument("--host", help="host, user@host or user@host:port")
    dv.add_argument("--user")
    dv.add_argument("--port")
    dv.add_argument("--key", help="Private key path (key authentication)")
    dv.add_argument("--cert", help="OpenSSH user certificate")
    dv.add_argument("--password", nargs="?", const="", default=None, help="Save a password (asks once if you leave the value off)")
    dv.add_argument("--no-save-password", action="store_true", help="Ask for the password on every connection")
    dv.add_argument("--passphrase", nargs="?", const="", default=None, help="Passphrase for an encrypted key")
    dv.add_argument("--jump", help="Another saved device to jump through, or none")
    dv.add_argument("--proxy", help="socks5://host:1080 or http://host:3128, or none")
    dv.add_argument("--agent-forwarding", nargs="?", const="true", default=None)
    dv.add_argument("--utf8", nargs="?", const="true", default=None)
    dv.add_argument("--startup", help="Snippet to run when a session opens, or none")
    dv.add_argument("--env", help="A=1,B=2, or none")

    ssh = add("ssh", "Open a shell or run a command on a saved device, with no password prompt", cmd_ssh)
    ssh.add_argument("device")
    ssh.add_argument("command", nargs=argparse.REMAINDER)
    ssh.add_argument("--tty", action="store_true")
    ssh.add_argument("--verbose", action="store_true")

    scp = add("scp", "Copy files to or from a saved device (device:path)", cmd_scp)
    scp.add_argument("paths", nargs="+")
    scp.add_argument("--recursive", action="store_true")

    sftp = add("sftp", "Interactive file transfer with a saved device", cmd_sftp)
    sftp.add_argument("device")

    fwd = add("forward", "Port forward through a saved device", cmd_forward)
    fwd.add_argument("device")
    fwd.add_argument("--local")
    fwd.add_argument("--remote")
    fwd.add_argument("--socks")

    sn = add("snippet", "Saved commands: add, rm, run, ls", cmd_snippet)
    sn.add_argument("action", nargs="?", default="ls", choices=["add", "rm", "run", "ls", "list"])
    sn.add_argument("rest", nargs=argparse.REMAINDER)

    ky = add("key", "SSH keys: gen, pub, copy, rm, ls", cmd_key)
    ky.add_argument("action", nargs="?", default="ls", choices=["gen", "generate", "pub", "copy", "rm", "ls", "list"])
    ky.add_argument("rest", nargs="*")
    ky.add_argument("--type")
    ky.add_argument("--bits")
    ky.add_argument("--passphrase", action="store_true")

    kh = add("known-hosts", "Trusted host fingerprints", cmd_known_hosts)
    kh.add_argument("action", nargs="?", default="ls", choices=["ls", "rm", "forget"])
    kh.add_argument("host", nargs="?")

    return parser


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)

    if not getattr(args, "command", None):
        parser.print_help()
        return 0

    try:
        return args.handler(args)
    except KeyboardInterrupt:
        # Ctrl-C at a token prompt is a normal way to back out, not a crash.
        sys.stderr.write("\nCancelled.\n")
        return 130
    except (VpsguiError, CliError, ValueError, RuntimeError, OSError) as exc:
        error = describe(exc)
        sys.stderr.write(f"{red('error')} {error.message}\n")
        if error.hint:
            sys.stderr.write(f"{dim(error.hint)}\n")
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
