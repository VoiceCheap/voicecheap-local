"""Removal must stay offline even when a previous app opted in to analytics."""

import os
from pathlib import Path
import shutil
import subprocess

import pytest

REPO = Path(__file__).resolve().parents[2]


@pytest.mark.parametrize("extension", ["sh", "ps1"])
def test_no_analytics_or_network_clients(extension):
    script = (REPO / "scripts" / ("uninstall." + extension)).read_text().lower()
    for token in (
        "http:",
        "https:",
        "app_uninstalled",
        "analytics",
        "invoke-webrequest",
        "invoke-restmethod",
        "httpclient",
        "urllib",
        "socket",
        "curl ",
        "wget ",
    ):
        assert token not in script


@pytest.mark.parametrize("name", ["install.sh", "uninstall.sh"])
def test_script_syntax(name):
    script = REPO / "scripts" / name
    subprocess.run(["sh", "-n", script], check=True)
    if shutil.which("shellcheck"):
        subprocess.run(["shellcheck", script], check=True)


def test_shipped_powershell_scripts_with_non_ascii_carry_a_utf8_bom():
    """Windows PowerShell 5.1 otherwise reads non-ASCII text using the ANSI code page."""
    scripts_dir = os.path.join(REPO, "scripts")
    offenders = []
    for name in sorted(os.listdir(scripts_dir)):
        if not name.endswith(".ps1"):
            continue
        raw = open(os.path.join(scripts_dir, name), "rb").read()
        if raw.startswith(b"\xef\xbb\xbf"):
            continue
        if any(ord(ch) > 127 for ch in raw.decode("utf-8")):
            offenders.append(name)
    assert not offenders, (
        f"these shipped PowerShell scripts contain non-ASCII text but have no "
        f"UTF-8 BOM, so Windows PowerShell 5.1 will mis-decode them: {offenders}"
    )
