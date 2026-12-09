"""``vpsgui create`` from the Python package.

The Node half is asserted in tests/cliCreate.test.ts, which also pins the wording both CLIs share.
The endpoint itself is covered by the agent tests; here the request is intercepted, so these check
what this CLI sends and says, with no agent running.
"""

from __future__ import annotations

import io
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from vpsgui import cli  # noqa: E402
from vpsgui.client import VpsguiClient, VpsguiError  # noqa: E402


@pytest.fixture()
def agent(monkeypatch, tmp_path):
    """Point the CLI at a fake agent and record every request it makes."""
    monkeypatch.setenv("VPSGUI_CONFIG_DIR", str(tmp_path))
    monkeypatch.setenv("VPSGUI_API_URL", "http://127.0.0.1:46509/api/v1")
    monkeypatch.setenv("VPSGUI_AGENT_TOKEN", "tok")
    monkeypatch.setenv("NO_COLOR", "1")

    calls = []
    state = {"reply": {"user": {"id": "u1", "username": "alice", "role": "admin"}}, "error": None}

    def fake_request(self, method, endpoint, json_body=None, timeout=None):
        calls.append((method, endpoint, json_body, self.token))
        if state["error"]:
            raise state["error"]
        return state["reply"]

    monkeypatch.setattr(VpsguiClient, "request", fake_request)
    return calls, state


def run(argv):
    return cli.main(argv)


def test_creates_an_account_from_a_piped_password(agent, monkeypatch, capsys):
    calls, _ = agent
    monkeypatch.setattr(sys, "stdin", io.StringIO("a long enough password\n"))
    assert run(["create", "alice"]) == 0
    assert calls == [("POST", "/auth/accounts", {"username": "alice", "password": "a long enough password"}, "tok")]
    out = capsys.readouterr()
    assert "Created account alice (admin)" in out.out
    assert "http://127.0.0.1:46509/" in out.out
    # A prompted password needs no warning about shell history.
    assert "shell history" not in out.err


def test_a_password_on_the_command_line_works_but_says_so(agent, capsys):
    calls, _ = agent
    assert run(["create", "alice", "a long enough password"]) == 0
    assert calls[0][2]["password"] == "a long enough password"
    assert "stays in shell history" in capsys.readouterr().err


def test_role_is_sent_and_checked_before_any_request(agent, capsys):
    calls, _ = agent
    assert run(["create", "alice", "a long enough password", "--role", "viewer"]) == 0
    assert calls[0][2]["role"] == "viewer"

    calls.clear()
    assert run(["create", "alice", "a long enough password", "--role", "god"]) == 1
    assert calls == []
    assert "Role must be one of" in capsys.readouterr().err


def test_typed_passwords_must_match(agent, monkeypatch, capsys):
    calls, _ = agent
    monkeypatch.setattr(sys.stdin, "isatty", lambda: True, raising=False)
    answers = iter(["a long enough password", "a different long password"])
    monkeypatch.setattr(cli.getpass, "getpass", lambda prompt="": next(answers))
    assert run(["create", "alice"]) == 1
    assert calls == []
    assert "do not match" in capsys.readouterr().err


def test_agent_refusals_are_shown_with_the_agents_reason(agent, capsys):
    _, state = agent
    state["error"] = VpsguiError("An account named \"alice\" already exists", 409, "/auth/accounts")
    assert run(["create", "alice", "a long enough password"]) == 1
    assert "already exists" in capsys.readouterr().err


def test_warns_before_sending_a_password_over_plain_http_to_another_machine(agent, monkeypatch, capsys):
    monkeypatch.setenv("VPSGUI_API_URL", "http://203.0.113.9/api/v1")
    run(["create", "alice", "a long enough password"])
    assert "plain HTTP" in capsys.readouterr().err


def test_no_warning_for_loopback_or_https(agent, monkeypatch, capsys):
    run(["create", "alice", "a long enough password"])
    assert "plain HTTP" not in capsys.readouterr().err

    monkeypatch.setenv("VPSGUI_API_URL", "https://vps.example.com/api/v1")
    run(["create", "alice", "a long enough password"])
    assert "plain HTTP" not in capsys.readouterr().err


def test_needs_a_saved_login(monkeypatch, tmp_path, capsys):
    monkeypatch.setenv("VPSGUI_CONFIG_DIR", str(tmp_path))
    monkeypatch.delenv("VPSGUI_API_URL", raising=False)
    monkeypatch.delenv("VPSGUI_AGENT_TOKEN", raising=False)
    assert run(["create", "alice", "a long enough password"]) == 1
    assert "Not signed in" in capsys.readouterr().err


def test_account_management_calls(agent):
    calls, state = agent
    client = VpsguiClient(base_url="http://127.0.0.1:46509/api/v1", token="tok")
    state["reply"] = {"users": [{"id": "u1", "username": "alice", "role": "admin"}]}
    assert client.accounts.list() == [{"id": "u1", "username": "alice", "role": "admin"}]
    client.accounts.set_role("u1", "viewer")
    client.accounts.remove("u1")
    assert calls == [
        ("GET", "/auth/accounts", None, "tok"),
        ("PATCH", "/auth/accounts/u1", {"role": "viewer"}, "tok"),
        ("DELETE", "/auth/accounts/u1", None, "tok"),
    ]
