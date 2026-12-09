"""Saved SSH devices for the ``vpsgui`` command: the Terminal app's host features, minus its theme.

The on-disk format is shared verbatim with the Node CLI (sdk/node/src/devices.ts), for the same reason
as config.json: ``npm i -g vpsgui`` and ``pip install vpsgui`` both put a ``vpsgui`` on PATH, and a
device saved by one has to work in the other. Change one module and you must change the other.

One JSON file per device in ``~/.vpsgui/devices/``, written 0600 inside a 0700 folder. A saved password
is handed to OpenSSH through SSH_ASKPASS, never as an argument. It is plain text protected by file
permissions only: prefer keys, or ``--no-save-password`` to be asked every time.
"""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

from vpsgui.config import config_dir

NAME_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$")
BAD_CHARS = re.compile(r"[\s'\"`$;&|<>]")


def devices_dir() -> Path:
    return config_dir() / "devices"


def keys_dir() -> Path:
    return config_dir() / "keys"


def known_hosts_path() -> Path:
    return config_dir() / "known_hosts"


def _snippets_path() -> Path:
    return config_dir() / "snippets.json"


def valid_name(name: str) -> str:
    if not NAME_RE.match(name or ""):
        raise ValueError(f'"{name}" is not a valid name. Use letters, digits, dot, dash and underscore (max 64).')
    return name


def _lock_down(path: Path) -> None:
    try:
        os.chmod(path, 0o600)
    except OSError:
        pass  # Windows and some network filesystems have no POSIX modes.
    user = os.environ.get("USERNAME")
    if sys.platform == "win32" and user:
        subprocess.run(["icacls", str(path), "/inheritance:r", "/grant:r", f"{user}:F"], capture_output=True)


def _write_private(path: Path, data: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    tmp = path.with_name(f"{path.name}.{os.getpid()}.tmp")
    fd = os.open(str(tmp), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf8") as handle:
        handle.write(data)
    os.replace(tmp, path)
    _lock_down(path)


def _device_file(name: str) -> Path:
    return devices_dir() / f"{valid_name(name)}.json"


def check_proxy_host(host: str) -> None:
    """ssh runs ProxyCommand through the shell, so a proxy host is only a hostname or an IP address."""
    if not re.match(r"^[A-Za-z0-9.-]+$", host) and not re.match(r"^\[[0-9A-Fa-f:.]+\]$", host):
        raise ValueError(f'"{host}" is not a valid proxy host.')


def check_device(d: Dict[str, Any]) -> None:
    valid_name(d.get("name", ""))
    if not str(d.get("host", "")).strip():
        raise ValueError("A device needs a host.")
    port = d.get("port")
    if not isinstance(port, int) or not 1 <= port <= 65535:
        raise ValueError(f"Port {port} is not valid.")
    if not str(d.get("username", "")).strip():
        raise ValueError("A device needs a username.")
    if BAD_CHARS.search(d["host"]):
        raise ValueError(f'"{d["host"]}" is not a valid host.')
    if BAD_CHARS.search(d["username"]):
        raise ValueError(f'"{d["username"]}" is not a valid username.')
    if d.get("auth") == "key" and not d.get("keyPath"):
        raise ValueError("Key authentication needs --key <path>.")
    if d.get("proxy"):
        check_proxy_host(str(d["proxy"].get("host", "")))


def read_device(name: str) -> Optional[Dict[str, Any]]:
    try:
        return json.loads(_device_file(name).read_text(encoding="utf8"))
    except FileNotFoundError:
        return None
    except ValueError:
        raise ValueError(f"{_device_file(name)} is not valid JSON. Fix or delete it.")


def list_devices() -> List[Dict[str, Any]]:
    if not devices_dir().is_dir():
        return []
    out = []
    for f in sorted(devices_dir().glob("*.json")):
        try:
            out.append(json.loads(f.read_text(encoding="utf8")))
        except ValueError:
            continue
    return out


def save_device(d: Dict[str, Any]) -> None:
    check_device(d)
    clean = {k: v for k, v in d.items() if v is not None}
    _write_private(_device_file(d["name"]), json.dumps(clean, indent=2) + "\n")


def remove_device(name: str) -> bool:
    try:
        _device_file(name).unlink()
        return True
    except FileNotFoundError:
        return False


def read_snippets() -> List[Dict[str, str]]:
    try:
        data = json.loads(_snippets_path().read_text(encoding="utf8"))
        return data if isinstance(data, list) else []
    except (OSError, ValueError):
        return []


def write_snippets(items: List[Dict[str, str]]) -> None:
    _write_private(_snippets_path(), json.dumps(items, indent=2) + "\n")


# ---------------------------------------------------------------------------
# Parsing
# ---------------------------------------------------------------------------


def parse_proxy(text: str) -> Dict[str, Any]:
    m = re.match(r"^(socks5|http)://([^:/\s]+):(\d{1,5})$", text.strip(), re.I)
    if not m:
        raise ValueError("Proxy looks like socks5://host:1080 or http://host:3128.")
    check_proxy_host(m.group(2))
    return {"kind": m.group(1).lower(), "host": m.group(2), "port": int(m.group(3))}


def parse_env(text: str) -> Dict[str, str]:
    env: Dict[str, str] = {}
    for pair in (p.strip() for p in text.split(",")):
        if not pair:
            continue
        name, eq, value = pair.partition("=")
        if not eq or not re.match(r"^[A-Za-z_][A-Za-z0-9_]*$", name):
            raise ValueError(f'"{pair}" is not NAME=value.')
        env[name] = value
    return env


def expand_home(p: str) -> str:
    if p == "~":
        return str(Path.home())
    if p.startswith(("~/", "~\\")):
        return str(Path.home() / p[2:])
    return p


# ---------------------------------------------------------------------------
# ssh command line
# ---------------------------------------------------------------------------


def jump_chain(device: Dict[str, Any], everyone: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    chain: List[Dict[str, Any]] = []
    seen = {device["name"]}
    cur = device
    while cur.get("jump"):
        if cur["jump"] in seen:
            raise ValueError(f'Jump hosts loop back to "{cur["jump"]}".')
        nxt = next((d for d in everyone if d["name"] == cur["jump"]), None)
        if nxt is None:
            raise ValueError(f'"{cur["name"]}" jumps through "{cur["jump"]}", which is not a saved device.')
        chain.insert(0, nxt)
        seen.add(nxt["name"])
        cur = nxt
        if len(chain) > 3:
            raise ValueError("Jump chains are limited to three hops.")
    return chain


def common_args(device: Dict[str, Any], everyone: List[Dict[str, Any]], port_flag: str) -> List[str]:
    chain = jump_chain(device, everyone)
    hops = chain + [device]
    args = [
        port_flag, str(device["port"]),
        "-o", f"UserKnownHostsFile={known_hosts_path()}",
        "-o", "StrictHostKeyChecking=accept-new",
        "-o", "ServerAliveInterval=30",
        "-o", "ServerAliveCountMax=4",
    ]
    if any(h.get("auth") == "password" for h in hops):
        args += ["-o", "PreferredAuthentications=publickey,password,keyboard-interactive"]
        if not any(h.get("auth") == "key" for h in hops):
            args += ["-o", "PubkeyAuthentication=no"]
        args += ["-o", "NumberOfPasswordPrompts=1"]

    keys: List[str] = []
    for h in hops:
        if h.get("auth") == "key" and h.get("keyPath"):
            k = expand_home(h["keyPath"])
            if k not in keys:
                keys.append(k)
    for k in keys:
        args += ["-i", k]
    if keys:
        args += ["-o", "IdentitiesOnly=yes"]
    for h in hops:
        if h.get("certPath"):
            args += ["-o", f"CertificateFile={expand_home(h['certPath'])}"]

    if chain:
        args += ["-J", ",".join(f"{h['username']}@{h['host']}:{h['port']}" for h in chain)]
    proxy = device.get("proxy")
    if proxy:
        if chain:
            raise ValueError("A proxy together with a jump host is not supported here. Put the proxy on the first jump host instead.")
        mode = "5" if proxy["kind"] == "socks5" else "connect"
        args += ["-o", f"ProxyCommand=nc -X {mode} -x {proxy['host']}:{proxy['port']} %h %p"]
    if device.get("agentForwarding"):
        args.append("-A")

    env = dict(device.get("env") or {})
    if device.get("utf8"):
        env.setdefault("LANG", "C.UTF-8")
        env.setdefault("LC_CTYPE", "C.UTF-8")
    for k, v in env.items():
        args += ["-o", f"SetEnv={k}={v}"]
    return args


def ssh_args(
    device: Dict[str, Any],
    everyone: List[Dict[str, Any]],
    command: Optional[str] = None,
    tty: bool = False,
    forwards: Optional[List[str]] = None,
    no_shell: bool = False,
    startup: Optional[str] = None,
    verbose: bool = False,
) -> List[str]:
    args = common_args(device, everyone, "-p")
    if verbose:
        args.append("-v")
    args += list(forwards or [])
    if no_shell:
        args.append("-N")
    args.append(f"{device['username']}@{device['host']}")
    if no_shell:
        return args
    if command:
        if tty:
            args.insert(len(args) - 1, "-t")
        args.append(command)
    elif startup:
        args.insert(len(args) - 1, "-t")
        args.append(f'{startup}; exec "${{SHELL:-/bin/sh}}" -l')
    return args


def remote_spec(device: Dict[str, Any], remote_path: str) -> str:
    host = f"[{device['host']}]" if ":" in device["host"] else device["host"]
    return f"{device['username']}@{host}:{remote_path}"


# ---------------------------------------------------------------------------
# Passwords without prompts
# ---------------------------------------------------------------------------

_ASKPASS = '''import json, os, re, sys
s = json.loads(os.environ.get("VPSGUI_ASKPASS_SECRETS", "{}"))
p = sys.argv[1] if len(sys.argv) > 1 else ""
m = re.search(r"([^\\s@'`]+@[^\\s'`:]+)(?::\\d+)?'?s? password", p, re.I) or re.search(r"([^\\s@'`]+@[^\\s'`:]+)", p)
k = re.search(r"passphrase for key '([^']+)'", p, re.I)
v = None
if k:
    v = s.get("key:" + re.split(r"[\\\\/]", k.group(1))[-1])
elif m:
    v = s.get(m.group(1))
if v is None:
    sys.exit(1)
sys.stdout.write(v + "\\n")
'''


def askpass_env(device: Dict[str, Any], everyone: List[Dict[str, Any]]) -> Dict[str, str]:
    secrets: Dict[str, str] = {}
    for h in jump_chain(device, everyone) + [device]:
        if h.get("auth") == "password" and h.get("password"):
            secrets[f"{h['username']}@{h['host']}"] = h["password"]
        if h.get("auth") == "key" and h.get("passphrase") and h.get("keyPath"):
            secrets[f"key:{os.path.basename(expand_home(h['keyPath']))}"] = h["passphrase"]
    if not secrets:
        return {}

    d = config_dir()
    d.mkdir(parents=True, exist_ok=True, mode=0o700)
    script = d / "askpass.py"
    script.write_text(_ASKPASS, encoding="utf8")
    if sys.platform == "win32":
        launcher = d / "askpass.cmd"
        launcher.write_text(f'@echo off\r\n"{sys.executable}" "%~dp0askpass.py" %*\r\n', encoding="utf8")
    else:
        launcher = d / "askpass.sh"
        launcher.write_text(f'#!/bin/sh\nexec "{sys.executable}" "$(dirname "$0")/askpass.py" "$@"\n', encoding="utf8")
        os.chmod(launcher, 0o700)
    return {
        "SSH_ASKPASS": str(launcher),
        "SSH_ASKPASS_REQUIRE": "force",
        "VPSGUI_ASKPASS_SECRETS": json.dumps(secrets),
        # Older OpenSSH only consults SSH_ASKPASS when DISPLAY is set and there is no tty.
        "DISPLAY": os.environ.get("DISPLAY") or "vpsgui:0",
    }


def find_binary(name: str) -> Optional[str]:
    return shutil.which(name)


def run_tool(tool: str, device: Dict[str, Any], everyone: List[Dict[str, Any]], args: List[str]) -> int:
    if not find_binary(tool):
        raise RuntimeError(
            f'"{tool}" is not installed. Install the OpenSSH client (Windows: Settings > Optional features > OpenSSH Client).'
        )
    env = {**os.environ, **askpass_env(device, everyone)}
    code = subprocess.call([tool, *args], env=env)
    if code == 0:
        device["lastConnected"] = datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
        try:
            save_device(device)
        except (OSError, ValueError):
            pass
    return code
