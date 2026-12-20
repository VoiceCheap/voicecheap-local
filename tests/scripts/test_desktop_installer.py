"""Offline release fixtures. Never invoke an installer entry point or execute a payload."""

import hashlib
import io
import json
import os
from pathlib import Path
import plistlib
import subprocess
import sys
import types
from unittest.mock import Mock

import pytest

ROOT = Path(__file__).resolve().parents[2]
SCRIPTS = ROOT / "scripts"
VERSION = "1.2.3"
PRODUCT = json.loads((ROOT / "config/app.json").read_text())["productName"].replace(
    " ", "-"
)
PAYLOAD = b"fixture bytes, not an executable"
SHA = hashlib.sha256(PAYLOAD).hexdigest()
LINUX = ("linux", "x64", "AppImage", "VoiceCheap Local.AppImage")
MAC = ("mac", "arm64", "dmg", "VoiceCheap Local.app")


@pytest.fixture
def installer(tmp_path, monkeypatch):
    script = (SCRIPTS / "install.sh").read_text()
    module = types.ModuleType("desktop_fixture")
    exec(
        compile(script.split("<<'PY'\n")[1].rsplit("\nPY", 1)[0], "install.sh", "exec"),
        module.__dict__,
    )
    monkeypatch.setattr(Path, "home", lambda: tmp_path)
    monkeypatch.setattr(os, "geteuid", lambda: tmp_path.stat().st_uid, raising=False)
    monkeypatch.setattr(
        module.request, "build_opener", Mock(side_effect=AssertionError("network"))
    )
    monkeypatch.setattr(
        module.subprocess, "run", Mock(side_effect=AssertionError("native command"))
    )
    return module


def metadata(name, data):
    return {
        "name": name,
        "size": len(data),
        "state": "uploaded",
        "digest": "sha256:" + hashlib.sha256(data).hexdigest(),
    }


def release(target=LINUX):
    system, arch, ext, _ = target
    name = f"{PRODUCT}-{VERSION}-{system}-{arch}.{ext}"
    sums = f"{SHA}  {name}\n".encode()
    assets = [metadata(name, PAYLOAD), metadata("SHA256SUMS.txt", sums)]
    return {
        "tag_name": "v" + VERSION,
        "draft": False,
        "prerelease": False,
        "assets": assets,
    }, sums


def stub_release(installer, target=LINUX, payload=PAYLOAD):
    data, sums = release(target)
    api = "https://api.github.com/repos/VoiceCheap/voicecheap-local/releases/latest"
    downloads = (
        "https://github.com/VoiceCheap/voicecheap-local/releases/download/v1.2.3/"
    )
    files = {
        api: json.dumps(data).encode(),
        downloads + "SHA256SUMS.txt": sums,
        downloads + data["assets"][0]["name"]: payload,
    }

    def response(req, timeout):
        stream = io.BytesIO(files[req.full_url])
        stream.status = 200
        return stream

    opener = Mock()
    opener.open.side_effect = response
    installer.request.build_opener = Mock(return_value=opener)
    return opener


@pytest.mark.parametrize(
    ("system", "cpu", "expected"),
    [
        ("Linux", "x86_64", LINUX),
        ("Darwin", "arm64", MAC),
        ("Darwin", "x86_64", ("mac", "x64", "dmg", MAC[3])),
    ],
)
def test_native_asset_and_manifest(installer, monkeypatch, system, cpu, expected):
    monkeypatch.setattr(installer.platform, "system", lambda: system)
    monkeypatch.setattr(installer.platform, "machine", lambda: cpu)
    installer.subprocess.run = Mock(return_value=types.SimpleNamespace(stdout=b"0"))
    assert installer.platform_target() == expected
    data, sums = release(expected)
    data["assets"].extend(
        [
            metadata("VoiceStudio-1.2.3-linux-x64.AppImage", PAYLOAD),
            metadata("VoiceCheap-Local-1.2.3-linux-x64.AppImage.blockmap", PAYLOAD),
        ]
    )
    _, asset, _ = installer.select(data, "v1.2.3", expected)
    assert installer.checksum(sums, asset) == SHA
    if system == "Darwin" and cpu == "x86_64":
        installer.subprocess.run.return_value.stdout = b"1\n"
        assert installer.platform_target() == MAC


def test_unsupported_architecture(installer, monkeypatch):
    monkeypatch.setattr(installer.platform, "system", lambda: "Linux")
    monkeypatch.setattr(installer.platform, "machine", lambda: "aarch64")
    with pytest.raises(ValueError):
        installer.platform_target()


@pytest.mark.parametrize(
    "bad",
    [
        "missing",
        "ambiguous",
        "prerelease",
        "draft",
        "version",
        "foreign",
        "arch",
        "traversal",
        "unpublished",
        "missing sums",
        "duplicate sums",
    ],
)
def test_refuse_wrong_release(installer, bad):
    data, _ = release()
    assets = data["assets"]
    if bad == "missing":
        assets.clear()
    elif bad == "ambiguous":
        assets.append(dict(assets[0], name="voicecheap_local_1.2.3_linux_x64.AppImage"))
    elif bad in ("prerelease", "draft"):
        data[bad] = True
    elif bad == "version":
        data["tag_name"] = "v1.2.4"
    elif bad == "foreign":
        assets[0]["name"] = "VoiceStudio-1.2.3-linux-x64.AppImage"
    elif bad == "arch":
        assets[0]["name"] = "VoiceCheap-Local-1.2.3-linux-arm64.AppImage"
    elif bad == "traversal":
        assets[0]["name"] = "../" + assets[0]["name"]
    elif bad == "unpublished":
        assets[0]["state"] = "new"
    elif bad == "missing sums":
        assets.pop()
    elif bad == "duplicate sums":
        assets.append(assets[-1])
    with pytest.raises(ValueError):
        installer.select(data, "v1.2.3", LINUX)


@pytest.mark.parametrize("bad", ["", "duplicate", "malformed", "digest", "other"])
def test_checksum_is_mandatory(installer, bad):
    data, sums = release()
    asset = data["assets"][0]
    content = {
        "": b"",
        "duplicate": sums * 2,
        "malformed": sums[1:],
        "digest": sums.replace(SHA.encode(), b"0" * 64),
        "other": sums.replace(b"Local", b"Other"),
    }[bad]
    with pytest.raises(ValueError):
        installer.checksum(content, asset)


@pytest.mark.parametrize(
    "url",
    [
        "http://github.com/foo",
        "https://github.com.bad.invalid/",
        "https://example.invalid/",
        "https://user@github.com/",
    ],
)
def test_redirect_allowlist(installer, url):
    with pytest.raises(ValueError):
        installer.ReleaseRedirects().redirect_request(None, None, 302, "", {}, url)


def test_no_release_fails_closed(installer, tmp_path):
    installer.fetch = Mock(
        side_effect=installer.error.HTTPError("url", 404, "", None, None)
    )
    with pytest.raises(installer.error.HTTPError):
        installer.install(LINUX, "", True)
    assert installer.fetch.call_count == 1
    assert (
        "VoiceCheap/voicecheap-local/blob/main/docs/desktop-installer.md#source-build"
        in installer.SOURCE
    )
    assert not list(tmp_path.iterdir())


def test_preview_only_fetches_metadata(installer, tmp_path):
    opener = stub_release(installer)
    installer.install(LINUX, "", False)
    assert opener.open.call_count == 2
    assert not list(tmp_path.iterdir())


@pytest.mark.parametrize("bad", [b"x" * len(PAYLOAD), PAYLOAD[:-1], PAYLOAD + b"x"])
def test_bad_payload_never_mounted_or_published(installer, tmp_path, bad):
    stub_release(installer, MAC, bad)
    with pytest.raises(ValueError):
        installer.install(MAC, "", True)
    assert not list((tmp_path / "Applications").iterdir())


def test_appimage_fixture_and_no_clobber(installer, tmp_path):
    stub_release(installer)
    installer.install(LINUX, "", True)
    folder = tmp_path / "Applications"
    app = folder / LINUX[3]
    assert app.read_bytes() == PAYLOAD
    assert (
        json.loads((folder / installer.RECEIPT).read_text())["inode"]
        == app.stat().st_ino
    )
    with pytest.raises(ValueError):
        installer.install(LINUX, "", True)
    assert app.read_bytes() == PAYLOAD


@pytest.mark.parametrize("collision", ["file", "link", "receipt", "folder"])
def test_refuse_conflict_before_download(installer, tmp_path, collision):
    folder = tmp_path / "Applications"
    if collision == "folder":
        folder.symlink_to(tmp_path, target_is_directory=True)
    else:
        folder.mkdir()
        if collision == "link":
            (folder / LINUX[3]).symlink_to(tmp_path / "missing")
        else:
            (
                folder / (installer.RECEIPT if collision == "receipt" else LINUX[3])
            ).write_bytes(b"keep")
    with pytest.raises(ValueError):
        installer.install(LINUX, "", True)


def test_mac_assessment_failure_detaches_without_copy(installer, tmp_path, monkeypatch):
    mount = tmp_path / "mount"
    mount.mkdir()
    monkeypatch.setattr(installer.tempfile, "mkdtemp", lambda **kwargs: str(mount))
    calls = []

    def native(args, **kwargs):
        calls.append([str(arg) for arg in args])
        if args[0] == "/usr/sbin/spctl":
            raise subprocess.CalledProcessError(1, args)

    # Replace the device with a fixture and detach it by moving the fake bundle away.
    def disk(args, **kwargs):
        if args[1] == "detach":
            (mount / MAC[3]).rename(tmp_path / "detached")
        native(args, **kwargs)

    info = mount / MAC[3] / "Contents"
    info.mkdir(parents=True)
    (info / "Info.plist").write_bytes(
        plistlib.dumps(
            {
                "CFBundleIdentifier": "ai.voicecheap.local",
                "CFBundleShortVersionString": VERSION,
            }
        )
    )
    installer.subprocess.run = disk
    with pytest.raises(subprocess.CalledProcessError):
        installer.stage_mac(tmp_path / "test.dmg", VERSION)
    assert calls[-1][1] == "detach"
    assert any("com.apple.quarantine" in call and "-w" in call for call in calls)
    assert not any("/usr/bin/ditto" in call for call in calls)


def test_pinned_beta_only(installer):
    data, _ = release()
    beta = "0.1.0-beta.1"
    data["tag_name"] = "v" + beta
    data["prerelease"] = True
    name = f"{PRODUCT}-{beta}-linux-x64.AppImage"
    data["assets"][0]["name"] = name
    with pytest.raises(ValueError):
        installer.select(data, "", LINUX)
    _, selected, _ = installer.select(data, "v" + beta, LINUX)
    assert selected["name"] == name


def test_refuse_elevated_execution_before_network(installer, monkeypatch):
    monkeypatch.setattr(os, "geteuid", lambda: 0)
    monkeypatch.setattr(installer.sys, "argv", ["install.sh", "--yes"])
    with pytest.raises(ValueError, match="non-elevated"):
        installer.main()


def test_publish_conflict_preserves_both_files(installer, tmp_path):
    staged = tmp_path / "staging"
    staged.write_bytes(PAYLOAD)
    dest = tmp_path / LINUX[3]
    dest.write_bytes(b"keep")
    with pytest.raises(FileExistsError):
        installer.publish(staged, dest, SHA)
    assert dest.read_bytes() == b"keep"
    assert staged.read_bytes() == PAYLOAD
    assert not (tmp_path / installer.RECEIPT).exists()


def test_wrong_mac_identity_cannot_pass_verification(installer, tmp_path):
    bundle = tmp_path / MAC[3]
    (bundle / "Contents").mkdir(parents=True)
    (bundle / "Contents/Info.plist").write_bytes(
        plistlib.dumps(
            {
                "CFBundleIdentifier": "example.other",
                "CFBundleShortVersionString": VERSION,
            }
        )
    )
    with pytest.raises(ValueError, match="identity"):
        installer.verify_app(bundle, VERSION)


def test_release_digest_not_a_substitute_for_manifest(installer):
    data, sums = release()
    digest = hashlib.sha256(sums).hexdigest()
    installer.verify_metadata(data["assets"][1], digest)
    with pytest.raises(ValueError, match="mismatch"):
        installer.verify_metadata(data["assets"][1], "0" * 64)
    asset = data["assets"][0]
    asset.pop("digest")
    assert installer.checksum(sums, asset) == SHA
    with pytest.raises(ValueError):
        installer.checksum(b"", asset)


def test_preview_next_version_keeps_existing_app(installer, tmp_path):
    stub_release(installer)
    folder = tmp_path / "Applications"
    folder.mkdir()
    existing = folder / LINUX[3]
    existing.write_bytes(b"old app")
    installer.install(LINUX, "", False)
    assert existing.read_bytes() == b"old app"


@pytest.mark.skipif(sys.platform != "darwin", reason="macOS atomic rename API")
def test_mac_publish_never_replaces_existing_directory(installer, tmp_path):
    # Exercise only the native exclusive rename on empty fixture folders.
    staged = tmp_path / "staging"
    staged.mkdir()
    dest = tmp_path / MAC[3]
    dest.mkdir()
    with pytest.raises(OSError):
        installer.publish(staged, dest, SHA)
    assert staged.is_dir() and dest.is_dir()
    dest.rmdir()
    installer.publish(staged, dest, SHA)
    assert dest.is_dir() and not staged.exists()
    assert (
        json.loads((tmp_path / installer.RECEIPT).read_text())["inode"]
        == dest.stat().st_ino
    )
