"""A local build never needs a GitHub publisher, registry or shared layer cache."""
from pathlib import Path

import pytest
import yaml

ROOT = Path(__file__).resolve().parents[1]
COMPOSE = ROOT / "deploy/docker-compose.yml"


@pytest.mark.parametrize("owner", ["debpalash", "fork", "Mixed-Case"])
@pytest.mark.parametrize("profile", ["cpu", "gpu", "rocm"])
def test_profile_build_is_independent_of_registry_owner(monkeypatch, owner, profile):
    monkeypatch.setenv("GITHUB_REPOSITORY_OWNER", owner)
    text = COMPOSE.read_text(encoding="utf-8")
    services = yaml.safe_load(text)["services"]
    service, = (s for s in services.values() if s["profiles"] == [profile])
    assert service["pull_policy"] == "build"
    assert service["image"] == "voicecheap-local:stable" + ("-rocm" if profile == "rocm" else "")
    build = service["build"]
    assert (COMPOSE.parent / build["context"]).resolve() == ROOT
    assert build["dockerfile"] == "deploy/Dockerfile"
    assert not {"cache_from", "cache_to", "push"} & build.keys()
    for forbidden in ("GITHUB_", "ghcr.io", "debpalash/", "omnivoice-studio", ".github/"):
        assert forbidden not in text
