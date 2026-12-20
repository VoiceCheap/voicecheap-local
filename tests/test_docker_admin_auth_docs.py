"""Docker quick starts must preserve the server-mode admin credential."""

import re
from pathlib import Path

import pytest
import yaml


ROOT = Path(__file__).resolve().parents[1]


GUIDE = (ROOT / "docs/install/docker.md").read_text(encoding="utf-8")
SERVICES = yaml.safe_load((ROOT / "deploy/docker-compose.yml").read_text())["services"]
CPU = SERVICES["voicecheap-local"]


def test_guide_builds_only_the_local_cpu_profile():
    commands = re.findall(r"```sh\n(.*?)```", GUIDE, flags=re.DOTALL)
    assert [c.strip() for c in commands] == ["docker compose -f deploy/docker-compose.yml --profile cpu up --build"]
    assert CPU["profiles"] == ["cpu"]
    assert CPU["pull_policy"] == "build"
    assert CPU["build"]["context"] == ".."
    assert "x86-64" in GUIDE and CPU["platform"] == "linux/amd64"


def test_guide_has_no_upstream_pulls_or_shared_data():
    for value in ("ghcr.io", "docker pull", "docker run", "voicestudio", "omnivoice_data",
                  "3900", "OMNIVOICE_DATA_DIR", "HF_HOME", ".cache/huggingface", "0.0.0.0"):
        assert value.casefold() not in GUIDE.casefold()


def test_guide_matches_local_storage():
    assert CPU["volumes"] == ["voicecheap-local-data:/app/voicecheap-local"]
    assert "voicecheap-local-data" in GUIDE
    for suffix in ("DATA_DIR", "CACHE_DIR", "ENV_FILE"):
        key = "VOICECHEAP_LOCAL_" + suffix
        assert f"| `{key}` | `{CPU['environment'][key]}` |" in GUIDE


def test_guide_stops_without_deleting_work():
    assert "docker compose -f deploy/docker-compose.yml --profile cpu down" in GUIDE
    assert "down -v" not in GUIDE and "--volumes" not in GUIDE
    assert "Back it up" in GUIDE


def test_only_loopback_is_published():
    assert CPU["ports"] == ["127.0.0.1:49370:49370"]
    assert "http://127.0.0.1:49370" in GUIDE
    assert "one at a time" in GUIDE


def test_guide_requires_a_private_admin_key():
    assert "OMNIVOICE_API_KEY" in GUIDE and "out of shell history" in GUIDE
    assert "OMNIVOICE_API_KEY=" not in GUIDE
    for service in SERVICES.values():
        assert service["environment"]["OMNIVOICE_API_KEY"].startswith("${OMNIVOICE_API_KEY:?")


def test_server_mode_rejects_a_whitespace_admin_key(monkeypatch):
    from api.dependencies import validate_server_admin_key

    monkeypatch.setenv("OMNIVOICE_SERVER_MODE", "1")
    monkeypatch.setenv("OMNIVOICE_API_KEY", "   \t")

    with pytest.raises(RuntimeError, match="non-whitespace administrator key"):
        validate_server_admin_key()


def test_server_mode_allows_an_unset_or_nonblank_admin_key(monkeypatch):
    from api.dependencies import validate_server_admin_key

    monkeypatch.setenv("OMNIVOICE_SERVER_MODE", "1")
    monkeypatch.delenv("OMNIVOICE_API_KEY", raising=False)
    validate_server_admin_key()
    monkeypatch.setenv("OMNIVOICE_API_KEY", "real-secret")
    validate_server_admin_key()
