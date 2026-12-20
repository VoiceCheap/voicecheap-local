"""Exercise removal on synthetic files only, with an isolated home."""

import hashlib
import json
import os
from pathlib import Path
import plistlib
import types
from unittest.mock import Mock

import pytest

SCRIPT = Path(__file__).resolve().parents[2] / "scripts/uninstall.sh"


@pytest.fixture
def removal(tmp_path, monkeypatch):
    module = types.ModuleType("removal_fixture")
    source = SCRIPT.read_text().split("<<'PY'\n")[1].rsplit("\nPY", 1)[0]
    exec(compile(source, str(SCRIPT), "exec"), module.__dict__)
    monkeypatch.setattr(Path, "home", lambda: tmp_path)
    monkeypatch.setattr(os, "geteuid", lambda: tmp_path.stat().st_uid, raising=False)
    monkeypatch.setattr(
        module.subprocess, "run", Mock(side_effect=AssertionError("native command"))
    )
    return module


def fixture(home, mac=False):
    folder = home / "Applications"
    folder.mkdir()
    if mac:
        app = folder / "VoiceCheap Local.app"
        (app / "Contents").mkdir(parents=True)
        (app / "Contents/Info.plist").write_bytes(
            plistlib.dumps({"CFBundleIdentifier": "ai.voicecheap.local"})
        )
        (home / ".Trash").mkdir()
    else:
        app = folder / "VoiceCheap Local.AppImage"
        app.write_bytes(b"fixture")
    receipt = folder / ".voicecheap-local-install.json"
    receipt.write_text(
        json.dumps(
            {
                "name": app.name,
                "inode": app.stat().st_ino,
                "sha256": hashlib.sha256(b"fixture").hexdigest(),
            }
        )
    )
    return app, receipt


def test_removal_keeps_data_legacy_apps_and_shared_models(
    removal, tmp_path, monkeypatch
):
    app, receipt = fixture(tmp_path)
    preserved = [
        ".cache/huggingface/model",
        ".config/VoiceCheap Local/settings",
        "Library/Application Support/VoiceCheap Local/data/project",
        "Applications/VoiceStudio.app/file",
        "Downloads/input.mp4",
        ".local/bin/voicecheap",
        ".config/VoiceStudio/analytics_info.json",
    ]
    for name in preserved:
        path = tmp_path / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text("keep")
    for key in ["HF_HOME", "VOICESTUDIO_DATA_DIR", "XDG_DATA_HOME", "XDG_CACHE_HOME"]:
        monkeypatch.setenv(key, str(tmp_path))
    removal.uninstall("Linux", False)
    assert app.exists() and receipt.exists()
    removal.uninstall("Linux", True)
    assert not app.exists() and not receipt.exists()
    removal.uninstall("Linux", True)
    assert all((tmp_path / name).read_text() == "keep" for name in preserved)


@pytest.mark.parametrize(
    "problem",
    [
        "no receipt",
        "linked receipt",
        "link",
        "changed",
        "replaced",
        "bad receipt",
        "wrong app",
        "linked parent",
    ],
)
def test_never_remove_unrecognized_files(removal, tmp_path, problem):
    app, receipt = fixture(tmp_path)
    if problem == "no receipt":
        receipt.unlink()
    elif problem == "linked receipt":
        receipt.symlink_to(receipt.rename(tmp_path / "receipt"))
    elif problem == "link":
        app.symlink_to(app.rename(tmp_path / "saved"))
    elif problem == "changed":
        app.write_bytes(b"updated")
    elif problem == "replaced":
        app.rename(tmp_path / "saved")
        app.write_bytes(b"fixture")
    elif problem == "bad receipt":
        receipt.write_text("not JSON")
    elif problem == "wrong app":
        record = json.loads(receipt.read_text())
        record["name"] = "../Downloads/input.mp4"
        receipt.write_text(json.dumps(record))
    elif problem == "linked parent":
        app.parent.symlink_to(
            app.parent.rename(tmp_path / "saved"), target_is_directory=True
        )
    before = app.read_bytes()
    with pytest.raises(ValueError):
        removal.uninstall("Linux", True)
    assert app.read_bytes() == before


def test_elevated_removal_refused(removal, tmp_path, monkeypatch):
    app, receipt = fixture(tmp_path)
    monkeypatch.setattr(os, "geteuid", lambda: 0)
    monkeypatch.setattr(removal.sys, "argv", ["uninstall.sh", "--yes"])
    with pytest.raises(ValueError, match="non-elevated"):
        removal.main()
    assert app.exists() and receipt.exists()


def test_mac_moves_only_verified_bundle_to_unique_trash_path(removal, tmp_path):
    app, receipt = fixture(tmp_path, mac=True)
    trash = tmp_path / ".Trash"
    previous = trash / app.name
    previous.write_bytes(b"keep")
    removal.subprocess.run = Mock()
    removal.uninstall("Darwin", False)
    assert app.exists() and receipt.exists()
    removal.uninstall("Darwin", True)
    assert not app.exists() and not receipt.exists()
    assert previous.read_bytes() == b"keep"
    assert len(list(trash.glob("*/VoiceCheap Local.app/Contents/Info.plist"))) == 1
    assert removal.subprocess.run.call_args.args[0][0] == "/usr/bin/codesign"


def test_wrong_mac_identity_preserved(removal, tmp_path):
    app, receipt = fixture(tmp_path, mac=True)
    (app / "Contents/Info.plist").write_bytes(
        plistlib.dumps({"CFBundleIdentifier": "example.other"})
    )
    with pytest.raises(ValueError):
        removal.uninstall("Darwin", True)
    assert app.exists() and receipt.exists()
