"""Local Docker build contracts, independent of GitHub release infrastructure."""
import json
from pathlib import Path
import re
import shlex

import pytest
import yaml

_ROOT = Path(__file__).resolve().parents[1]
_DOCKER = (_ROOT / "deploy/Dockerfile").read_text(encoding="utf-8")
_COMPOSE = yaml.safe_load((_ROOT / "deploy/docker-compose.yml").read_text(encoding="utf-8"))
_SERVICES = _COMPOSE["services"]


def test_local_build_context_has_every_required_source():
    for line in _DOCKER.splitlines():
        if not line.startswith("COPY ") or "--from=" in line:
            continue
        for source in shlex.split(line)[1:-1]:
            assert not source.startswith(("mobile", ".github", "frontend", "node_modules"))
            assert list(_ROOT.glob(source.rstrip("/"))), source
    assert "COPY package.json bun.lock ./" in _DOCKER
    assert "bun install --frozen-lockfile" in _DOCKER
    assert "COPY omnivoice/" in _DOCKER.split("uv pip install", 1)[0]
    assert "LICENSE LICENSE-NOTICE.md" in _DOCKER
    assert json.loads((_ROOT / "package.json").read_text())["workspaces"] == ["electron"]


def test_compose_profiles_are_local_and_use_the_image_health_probe():
    assert set(_SERVICES) == {"voicecheap-local", "voicecheap-local-gpu", "voicecheap-local-rocm"}
    assert _COMPOSE["name"] == "voicecheap-local"
    assert _COMPOSE["volumes"]["voicecheap-local-data"]["name"] == "voicecheap-local-data"
    assert "EXPOSE 49370" in _DOCKER and "ENV OMNIVOICE_PORT=49370" in _DOCKER
    assert 'VOLUME ["/app/voicecheap-local"]' in _DOCKER
    for service in _SERVICES.values():
        assert service["ports"] == ["127.0.0.1:49370:49370"]
        assert service["volumes"] == ["voicecheap-local-data:/app/voicecheap-local"]
        assert service["platform"] == "linux/amd64"
        assert service["healthcheck"]["test"] == ["CMD", "python3", "backend/docker_entrypoint.py", "--health-check"]
        assert service["environment"]["OMNIVOICE_PORT"] == "49370"
        assert service["environment"]["OMNIVOICE_SERVER_MODE"] == "1"
        assert "network_mode" not in service and "privileged" not in service


@pytest.mark.parametrize("suffix,folder", [("DATA_DIR", "data"), ("CACHE_DIR", "models"), ("ENV_FILE", "config/env")])
def test_local_storage_survives_backend_environment_isolation(suffix, folder, monkeypatch, tmp_path):
    from core.local_storage import select_launch_storage
    key = "VOICECHEAP_LOCAL_" + suffix
    path = "/app/voicecheap-local/" + folder
    assert f"ENV {key}={path}" in _DOCKER
    for service in _SERVICES.values():
        assert service["environment"][key] == path
    for legacy in ("DATA_DIR", "ENV_FILE", "ENGINES_DIR", "CACHE_DIR"):
        monkeypatch.setenv("OMNIVOICE_" + legacy, str(tmp_path / "upstream"))
    for cache in ("HF_HOME", "HF_HUB_CACHE", "HUGGINGFACE_HUB_CACHE", "TORCH_HOME"):
        monkeypatch.setenv(cache, str(tmp_path / "upstream"))
    monkeypatch.setenv(key, path)
    select_launch_storage()
    import os
    assert os.environ["OMNIVOICE_" + suffix] == path
    assert not (tmp_path / "upstream").exists()


def test_accelerator_profiles_match_the_base_and_torch_pin():
    cpu, cuda, rocm = [_SERVICES["voicecheap-local" + s] for s in ("", "-gpu", "-rocm")]
    assert [s["profiles"] for s in (cpu, cuda, rocm)] == [["cpu"], ["gpu"], ["rocm"]]
    assert "devices" not in cpu and "deploy" not in cpu
    assert cuda["deploy"]["resources"]["reservations"]["devices"][0]["driver"] == "nvidia"
    assert rocm["devices"] == ["/dev/kfd", "/dev/dri"]
    pin = re.search(r"^torch==([0-9.]+)$", (_ROOT / "deploy/torch-constraints.txt").read_text(), re.M)[1]
    assert "ARG BASE_IMAGE=pytorch/pytorch:" + pin + "-cuda" in _DOCKER
    assert "ARG GPU_FLAVOR=cuda" in _DOCKER
    args = rocm["build"]["args"]
    assert args["GPU_FLAVOR"] == "rocm"
    assert args["BASE_IMAGE"].startswith("rocm/pytorch:rocm")
    assert args["BASE_IMAGE"].endswith("_pytorch_release_" + pin)
    assert "torch.version.hip" in _DOCKER and "torch.version.cuda" in _DOCKER


def test_arm64_base_stage_installs_the_pinned_cu129_torch_trio():
    dockerfile = (_ROOT / "deploy" / "Dockerfile").read_text(encoding="utf-8")
    assert "FROM ubuntu:24.04 AS cuda-arm64-base" in dockerfile
    start = dockerfile.index("AS cuda-arm64-base")
    end = dockerfile.index("FROM ${BASE_IMAGE} AS runtime")
    assert start < end
    stage = dockerfile[start:end]
    # cu128 has no aarch64 torch 2.8.0. cu129 is the only index, so PyPI can
    # never substitute a different torch build.
    assert "--index-url https://download.pytorch.org/whl/cu129" in stage
    assert "--extra-index-url" not in stage
    pins = dict(
        line.split("==", 1)
        for line in (_ROOT / "deploy" / "torch-constraints.txt").read_text(encoding="utf-8").splitlines()
        if line and not line.startswith("#")
    )
    assert f"torch=={pins['torch']}+cu129" in stage
    assert f"torchaudio=={pins['torchaudio']}" in stage
    assert f"torchvision=={pins['torchvision']}" in stage
    assert "libopus-dev" in stage, "sphn builds from source on aarch64 and links Opus"
