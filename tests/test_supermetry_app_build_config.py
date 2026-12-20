"""Build metadata is private, credential-free by default, and runtime-independent."""
from __future__ import annotations

import importlib.util
import json
import os
from pathlib import Path
import re
import shutil
import subprocess

import pytest

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("intake_build", ROOT / "scripts/generate_supermetry_config.py")
build = importlib.util.module_from_spec(spec)
spec.loader.exec_module(build)


def node_config(env):
    node = shutil.which("node")
    if not node:
        pytest.skip("Node is required for Electron build configuration")
    result = subprocess.run([node, "--input-type=module", "-e", "import {generatedSupermetryConfig} from './config/supermetry-app.mjs';process.stdout.write(JSON.stringify(generatedSupermetryConfig(JSON.parse(process.env.INTAKE_TEST_ENV))));"],
        cwd=ROOT, env={**os.environ, "INTAKE_TEST_ENV": json.dumps(env)}, capture_output=True, text=True, check=True)
    assert not result.stderr
    return json.loads(result.stdout)


@pytest.mark.parametrize("host", [
    "https://app.supermetry.com",
    "https://collector.example:8443/",
    "http://localhost:7777",
    "http://127.0.0.1:7777",
    "http://[::1]:7777",
    "http://127.1",
    "http://2130706433",
    "http://localhost.",
    "http://collector.example",
    "https://collector.example/path",
    "https://key@collector.example",
    "https://collector.example?key=value",
    "https://collector.example#secret",
    "https://collector.example:invalid",
    "",
])
def test_local_builds_always_exclude_provider_configuration(host):
    env = {"SUPERMETRY_APP_ID": "fixtureapp123", "SUPERMETRY_INGEST_KEY": "smk_" + "a" * 39, "SUPERMETRY_APP_HOST": host}
    assert build.generated_config(env) == node_config(env) == {"diagnostics": {"sessionPings": False}}


@pytest.mark.parametrize("env", [{}, {"SUPERMETRY_APP_ID": "short"}, {"SUPERMETRY_INGEST_KEY": "smk_" + "0" * 39}, {"SUPERMETRY_APP_ID": "UPPERCASE", "SUPERMETRY_INGEST_KEY": "wrong"}])
def test_missing_or_invalid_credentials_are_absent_without_error(env):
    assert build.generated_config(env) == node_config(env) == {"diagnostics": {"sessionPings": False}}


def test_build_flag_cannot_enable_session_pings():
    for value in ("", "0", "true", "yes", "1"):
        env = {"SUPERMETRY_DIAGNOSTICS_SESSION_PINGS": value}
        assert build.generated_config(env) == node_config(env) == {"diagnostics": {"sessionPings": False}}


def test_cli_never_embeds_or_prints_a_key_and_rebuild_erases_old_metadata(tmp_path):
    output = tmp_path / "supermetry-app.generated.json"
    env = {key: value for key, value in os.environ.items() if not key.startswith("SUPERMETRY_")}
    key = "smk_" + "b" * 39
    with_key = subprocess.run([shutil.which("python3") or "python", str(ROOT / "scripts/generate_supermetry_config.py"), "--output", str(output)], env={**env, "SUPERMETRY_APP_ID": "fixtureapp123", "SUPERMETRY_INGEST_KEY": key}, capture_output=True, text=True, check=True)
    assert not with_key.stdout and not with_key.stderr
    assert json.loads(output.read_text(encoding="utf-8")) == {"diagnostics": {"sessionPings": False}}
    output.write_text(json.dumps({"ingest_key": key, "diagnostics": {"sessionPings": True}}), encoding="utf-8")
    build.write_config(output, {})
    assert json.loads(output.read_text(encoding="utf-8")) == {"diagnostics": {"sessionPings": False}}
    if os.name != "nt":
        assert output.stat().st_mode & 0o777 == 0o600


def test_generated_config_is_git_ignored_and_excluded_from_web_and_preload_defines():
    ignored = subprocess.run(["git", "check-ignore", "config/supermetry-app.generated.json"], cwd=ROOT, capture_output=True, text=True)
    assert ignored.returncode == 0
    assert "config/supermetry-app.generated.json" in (ROOT / ".dockerignore").read_text(encoding="utf-8").splitlines()
    source = (ROOT / "electron/electron.vite.config.ts").read_text(encoding="utf-8")
    shared = source.split("const define = {", 1)[1].split("};", 1)[0]
    assert "SUPERMETRY" not in shared
    assert "__SUPERMETRY_APP_CONFIG__" in source.split("main: {", 1)[1].split("preload: {", 1)[0]


def test_local_release_workflows_do_not_provision_analytics_credentials():
    for pattern in ("*.yml", "*.yaml"):
        for workflow in (ROOT / ".github/workflows").glob(pattern):
            assert "SUPERMETRY_" not in workflow.read_text(encoding="utf-8"), workflow.name


def test_no_workflow_reads_app_credentials_from_public_repository_variables():
    for workflow in (ROOT / ".github/workflows").glob("*.yml"):
        source = workflow.read_text(encoding="utf-8")
        for credential in ("SUPERMETRY_APP_ID", "SUPERMETRY_INGEST_KEY"):
            assert not re.search(
                rf"\bvars\s*(?:\.\s*{credential}\b|\[\s*['\"]{credential}['\"]\s*\])",
                source,
            ), (workflow.name, credential)
