"""Windows desktop scripts. Static contracts plus a PowerShell fixture when available."""

import json
import os
import uuid
from pathlib import Path
import shutil
import subprocess

import pytest

SCRIPTS = Path(__file__).resolve().parents[2] / "scripts"
INSTALL = SCRIPTS / "install.ps1"
REMOVE = SCRIPTS / "uninstall.ps1"
PWSH = shutil.which("pwsh") or shutil.which("powershell")


@pytest.mark.parametrize("script", [INSTALL, REMOVE])
def test_windows_no_privilege_or_policy_override(script):
    text = script.read_text()
    assert "IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)" in text
    assert "throw 'Run this script from a non-elevated" in text
    assert "[IO.FileAttributes]::ReparsePoint" in text
    assert text.index("if (!$Yes)") < text.index("Start-Process")
    assert "/currentuser" in text
    for token in (
        "-verb runas",
        "unblock-file",
        "executionpolicy",
        "invoke-expression",
        "uninstallstring",
        "voicestudio.sh",
        "github_token",
        "authorization",
    ):
        assert token not in text.lower()


def test_nsis_registry_identity_matches_builder():
    identity = json.loads((SCRIPTS.parent / "config/app.json").read_text())["appId"]
    builder_namespace = uuid.UUID("50e065bc-3134-11e6-9bab-38c9862bdaf3")
    expected = str(uuid.uuid5(builder_namespace, identity))
    for path in (INSTALL, REMOVE):
        assert f"$appGuid = '{expected}'" in path.read_text()
    assert "$registered -ne $folder" in REMOVE.read_text()


def test_windows_only_launch_verified_packages():
    text = INSTALL.read_text()
    assert "VoiceCheap/voicecheap-local" in text
    assert (
        "SHA256SUMS.txt" in text
        and "Get-FileHash -LiteralPath $Path -Algorithm SHA256" in text
    )
    assert (
        text.index("Package SHA-256 mismatch")
        < text.index("Get-AuthenticodeSignature")
        < text.index("Start-Process")
    )
    assert "Zone.Identifier" in text
    assert "$handler.AllowAutoRedirect = $false" in text
    assert "$handler.UseDefaultCredentials = $false" in text
    assert "desktop-installer.md#source-build" in text
    text = REMOVE.read_text()
    assert "'Uninstall VoiceCheap Local.exe'" in text
    assert "Remove-Item" not in text and "APPDATA" not in text
    assert "Get-AuthenticodeSignature -LiteralPath $uninstaller" in text
    assert (
        "SignerCertificate.Thumbprint -ne $removeSignature.SignerCertificate.Thumbprint"
        in text
    )


@pytest.mark.skipif(not PWSH, reason="PowerShell is unavailable")
def test_windows_offline_fixtures(tmp_path):
    harness = tmp_path / "fixtures.ps1"
    harness.write_text(
        r"""
param($Scripts)
$ErrorActionPreference = 'Stop'
. (Join-Path $Scripts 'install.ps1')
. (Join-Path $Scripts 'uninstall.ps1')
function Expect-Rejection([scriptblock]$action, $reason) {
    try { & $action } catch {
        if ($_.Exception.Message -like "*$reason*") { return }
        throw
    }
    throw "Accepted unsafe input: $reason"
}
function Start-Process { throw 'Unexpected execution' }
function Get-ReleaseFile { throw 'Unexpected network' }
$asset = @{ name = 'VoiceCheap-Local-1.2.3-win-arm64.exe'; size = 10; state = 'uploaded' }
$manifest = @{ name = 'SHA256SUMS.txt'; size = 100; state = 'uploaded' }
$release = @{ tag_name = 'v1.2.3'; draft = $false; prerelease = $false; assets = @($asset, $manifest) }
$selected = Select-DesktopAssets $release 'v1.2.3' 'arm64'
if ($selected.Package.name -ne $asset.name) { throw 'Wrong asset' }
Expect-Rejection { Select-DesktopAssets $release '' 'x64' } 'Missing or ambiguous'
Expect-Rejection { Select-DesktopAssets $release 'v1.2.4' 'arm64' } 'matching published'
$beta = @{ tag_name = 'v0.1.0-beta.1'; draft = $false; prerelease = $true; assets = @(
    @{ name = 'VoiceCheap-Local-0.1.0-beta.1-win-x64.exe'; size = 10; state = 'uploaded' }, $manifest
) }
Expect-Rejection { Select-DesktopAssets $beta '' 'x64' } 'matching published'
$null = Select-DesktopAssets $beta 'v0.1.0-beta.1' 'x64'
$release.assets += $asset
Expect-Rejection { Select-DesktopAssets $release '' 'arm64' } 'Missing or ambiguous'
$release.assets = @($asset)
Expect-Rejection { Select-DesktopAssets $release '' 'arm64' } 'Missing or ambiguous'
$release.assets = @($asset, $manifest)
$sums = Join-Path $PSScriptRoot 'sums.txt'
$hash = 'a' * 64
$line = "$hash  $($asset.name)"
[IO.File]::WriteAllLines($sums, [string[]]@($line, $line))
Expect-Rejection { Get-PackageChecksum $sums $asset } 'duplicate'
[IO.File]::WriteAllText($sums, $line)
if ((Get-PackageChecksum $sums $asset) -ne $hash) { throw 'Incorrect digest' }
$asset.digest = 'sha256:' + ('b' * 64)
Expect-Rejection { Get-PackageChecksum $sums $asset } 'digest mismatch'
$asset.Remove('digest')
$manifest.size = $line.Length
function Get-ReleaseFile($Url, $Path, $Limit) {
    if ($Url -like '*/latest') { [IO.File]::WriteAllText($Path, ($release | ConvertTo-Json -Depth 5)) }
    elseif ($Url -like '*/SHA256SUMS.txt') { [IO.File]::WriteAllText($Path, $line) }
    else { [IO.File]::WriteAllText($Path, '0123456789') }
}
$Yes = $true
Expect-Rejection { Install-DesktopRelease '' 'arm64' $PSScriptRoot 'unused' } 'SHA-256 mismatch'
function Get-Item {
    param($LiteralPath, [switch]$Force)
    return @{ Attributes = $flags; VersionInfo = @{ ProductName = 'VoiceCheap Local' } }
}
function Get-AuthenticodeSignature($LiteralPath) {
    $thumb = if ($LiteralPath -like '*Uninstall*') { $signer } else { 'expected' }
    return @{ Status = 'Valid'; SignerCertificate = @{ Thumbprint = $thumb } }
}
$flags = [IO.FileAttributes]::ReparsePoint
Expect-Rejection { Get-VerifiedUninstaller $PSScriptRoot } 'linked'
$flags = [IO.FileAttributes]::Normal
$signer = 'other'
Expect-Rejection { Get-VerifiedUninstaller $PSScriptRoot } 'matching signatures'
$signer = 'expected'
if ((Get-VerifiedUninstaller $PSScriptRoot) -notlike '*Uninstall VoiceCheap Local.exe') {
    throw 'Wrong uninstaller'
}
""",
        encoding="ascii",
    )
    subprocess.run(
        [PWSH, "-NoProfile", "-NonInteractive", "-File", str(harness), str(SCRIPTS)],
        check=True,
        timeout=30,
        cwd=tmp_path,
        env={
            **os.environ,
            "POWERSHELL_TELEMETRY_OPTOUT": "1",
            "POWERSHELL_UPDATECHECK": "Off",
        },
    )
