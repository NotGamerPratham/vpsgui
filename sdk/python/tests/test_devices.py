"""Saved SSH devices. The Node half is tests/cliDevices.test.ts; the two are deliberately parallel,
because a device saved by one CLI has to work in the other."""

from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from vpsgui import devices as dev  # noqa: E402


@pytest.fixture(autouse=True)
def cfg(tmp_path, monkeypatch):
    monkeypatch.setenv("VPSGUI_CONFIG_DIR", str(tmp_path))
    return tmp_path


def make(**over):
    d = {"name": "web", "host": "web.example.com", "port": 22, "username": "deploy", "auth": "password", "password": "hunter2"}
    d.update(over)
    return d


def test_round_trip_and_remove():
    dev.save_device(make())
    assert dev.read_device("web")["password"] == "hunter2"
    assert [d["name"] for d in dev.list_devices()] == ["web"]
    assert dev.remove_device("web") is True
    assert dev.read_device("web") is None
    assert dev.remove_device("web") is False


@pytest.mark.skipif(sys.platform == "win32", reason="no POSIX modes")
def test_private_permissions(cfg):
    dev.save_device(make())
    assert (cfg / "devices" / "web.json").stat().st_mode & 0o777 == 0o600
    assert (cfg / "devices").stat().st_mode & 0o777 == 0o700


def test_reads_what_the_node_cli_writes(cfg):
    (cfg / "devices").mkdir()
    (cfg / "devices" / "web.json").write_text(json.dumps({
        "name": "web", "host": "h", "port": 2222, "username": "u", "auth": "key", "keyPath": "/k/id",
        "agentForwarding": True, "createdAt": "2026-12-08T00:00:00.000Z",
    }))
    d = dev.read_device("web")
    assert d["keyPath"] == "/k/id" and d["agentForwarding"] is True


@pytest.mark.parametrize("over,msg", [
    ({"name": "../evil"}, "valid name"),
    ({"host": "a;rm -rf /"}, "valid host"),
    ({"username": "x y"}, "valid username"),
    ({"port": 70000}, "Port"),
    ({"auth": "key", "password": None}, "--key"),
])
def test_rejects_bad_devices(over, msg):
    with pytest.raises(ValueError, match=msg):
        dev.save_device(make(**over))


def test_password_never_in_arguments_and_new_hosts_are_trusted_once(cfg):
    a = dev.ssh_args(make(), [make()], command="uptime")
    joined = " ".join(a)
    assert "hunter2" not in joined
    assert "NumberOfPasswordPrompts=1" in joined and "PubkeyAuthentication=no" in joined
    assert "StrictHostKeyChecking=accept-new" in joined
    assert a[-1] == "uptime" and "deploy@web.example.com" in a
    assert any(x.startswith("UserKnownHostsFile=") and str(cfg) in x for x in a)


def test_port_flag_differs_for_scp():
    assert dev.common_args(make(port=2222), [], "-P")[:2] == ["-P", "2222"]
    assert dev.common_args(make(port=2222), [], "-p")[:2] == ["-p", "2222"]


def test_key_cert_agent_env_utf8():
    d = make(auth="key", keyPath="/k/id", certPath="/k/id-cert.pub", agentForwarding=True, password=None, env={"FOO": "bar"}, utf8=True)
    a = dev.common_args(d, [d], "-p")
    assert "-i" in a and "/k/id" in a and "IdentitiesOnly=yes" in a
    assert "CertificateFile=/k/id-cert.pub" in a and "-A" in a
    assert "SetEnv=FOO=bar" in a and "SetEnv=LANG=C.UTF-8" in a
    assert "PubkeyAuthentication=no" not in a


def test_startup_then_login_shell():
    a = dev.ssh_args(make(), [], startup="cd /srv")
    assert "-t" in a and a[-1].startswith("cd /srv; exec ")


def test_proxy_and_jump():
    a = dev.common_args(make(proxy={"kind": "socks5", "host": "p", "port": 1080}), [], "-p")
    assert "ProxyCommand=nc -X 5 -x p:1080 %h %p" in a
    bastion = make(name="bastion")
    with pytest.raises(ValueError, match="proxy together"):
        dev.common_args(make(jump="bastion", proxy={"kind": "http", "host": "p", "port": 3128}), [bastion], "-p")


def test_jump_chain_order_and_limits():
    a = make(name="a", host="a.example.com")
    b = make(name="b", host="b.example.com", jump="a")
    c = make(name="c", host="c.example.com", jump="b")
    assert [d["name"] for d in dev.jump_chain(c, [a, b, c])] == ["a", "b"]
    args = dev.common_args(c, [a, b, c], "-p")
    assert args[args.index("-J") + 1] == "deploy@a.example.com:22,deploy@b.example.com:22"
    with pytest.raises(ValueError, match="loop"):
        dev.jump_chain(make(name="x", jump="y"), [make(name="y", jump="x")])
    with pytest.raises(ValueError, match="not a saved device"):
        dev.jump_chain(make(jump="ghost"), [])
    long = [make(name=n, jump=p) for n, p in zip("1234", [None, "1", "2", "3"])]
    with pytest.raises(ValueError, match="three hops"):
        dev.jump_chain(make(name="end", jump="4"), long)


def test_askpass_answers_the_right_prompt(cfg):
    jump = make(name="j", host="j.example.com", username="root", password="jump-pw")
    target = make(name="t", jump="j")
    env = dev.askpass_env(target, [jump, target])
    assert env["SSH_ASKPASS_REQUIRE"] == "force"
    assert json.loads(env["VPSGUI_ASKPASS_SECRETS"]) == {"root@j.example.com": "jump-pw", "deploy@web.example.com": "hunter2"}
    script = cfg / "askpass.py"

    def ask(prompt):
        return subprocess.run([sys.executable, str(script), prompt], env={**os.environ, **env}, capture_output=True, text=True)

    assert ask("deploy@web.example.com's password: ").stdout == "hunter2\n"
    other = ask("stranger@elsewhere's password: ")
    assert other.returncode == 1 and other.stdout == ""
    assert dev.askpass_env(make(password=None), []) == {}


def test_parsers_and_ipv6():
    assert dev.parse_proxy("socks5://h:1080") == {"kind": "socks5", "host": "h", "port": 1080}
    with pytest.raises(ValueError):
        dev.parse_proxy("ftp://h:1")
    # ssh runs ProxyCommand through a shell: nothing but a hostname or an IP may get through.
    with pytest.raises(ValueError, match="proxy host"):
        dev.parse_proxy("socks5://x;touch${IFS}pwned;y:1080")
    assert dev.parse_env("A=1,B=two=2") == {"A": "1", "B": "two=2"}
    with pytest.raises(ValueError):
        dev.parse_env("1BAD=x")
    assert dev.remote_spec(make(host="::1"), "/tmp") == "deploy@[::1]:/tmp"
