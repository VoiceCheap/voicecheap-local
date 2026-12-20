"""Compose must work without a Bash-dependent release or registry resolver."""
import pytest
from test_docker_registry_owner import COMPOSE
import yaml


@pytest.mark.parametrize("shell", ["bash", "sh", "powershell", "wsl"])
def test_build_and_health_probe_do_not_require_host_shell(shell, monkeypatch):
    monkeypatch.setenv("SHELL", shell)
    text = COMPOSE.read_text(encoding="utf-8")
    assert "$(" not in text and "SHELL" not in text
    for service in yaml.safe_load(text)["services"].values():
        assert "command" not in service and "entrypoint" not in service
        assert service["healthcheck"]["test"][0:2] == ["CMD", "python3"]
        assert all("$" not in value for value in service["build"].get("args", {}).values())
