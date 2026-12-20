#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-only
# Copyright 2024-present Palash Debnath and VoiceStudio contributors.
# Adapted for VoiceCheap Local by VoiceCheap contributors.
set -eu
exec python3 -I - "$@" <<'PY'
"""Remove only the desktop item recorded by scripts/install.sh."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import platform
import plistlib
import stat
import subprocess
import sys
import tempfile


def require(condition, message):
    if not condition:
        raise ValueError(message)


def uninstall(system, apply):
    names = {"Darwin": "VoiceCheap Local.app", "Linux": "VoiceCheap Local.AppImage"}
    require(system in names, "Use the uninstaller for your platform.")
    home = Path.home()
    require(home.is_absolute() and home != Path("/"),
            "Run as a regular user with a home directory.")
    folder = home / "Applications"
    require(not folder.is_symlink(), "Refusing a linked Applications directory.")
    app = folder / names[system]
    receipt = folder / ".voicecheap-local-install.json"
    if not os.path.lexists(receipt) and not os.path.lexists(app):
        print("No script-managed VoiceCheap Local installation found.")
        return
    require(not receipt.is_symlink() and receipt.is_file() and receipt.stat().st_size <= 1024,
            "Missing or invalid install receipt. Review the application manually.")
    with receipt.open(encoding="utf-8") as stream:
        record = json.load(stream)
    info = app.lstat()
    require(not app.is_symlink() and info.st_uid == os.geteuid()
            and record["name"] == app.name and record["inode"] == info.st_ino,
            "Application identity changed. Nothing removed.")
    if system == "Linux":
        require(stat.S_ISREG(info.st_mode), "Expected an AppImage file.")
        digest = hashlib.sha256()
        with app.open("rb") as stream:
            for chunk in iter(lambda: stream.read(1024 * 1024), b""):
                digest.update(chunk)
        require(digest.hexdigest() == record["sha256"], "AppImage changed. Nothing removed.")
    else:
        require(app.is_dir(), "Expected an application bundle.")
        with (app / "Contents/Info.plist").open("rb") as stream:
            require(plistlib.load(stream)["CFBundleIdentifier"] == "ai.voicecheap.local",
                    "Unexpected bundle identifier.")
        subprocess.run(["/usr/bin/codesign", "--verify", "--deep", "--strict", app], check=True)

    print(f"{'Move to Trash' if system == 'Darwin' else 'Remove'}: {app}")
    if not apply:
        print("Preview only. Quit VoiceCheap Local and repeat with --yes to remove the app.")
        return
    require(os.path.samestat(info, app.lstat()), "Application changed during verification.")
    if system == "Darwin":
        trash = home / ".Trash"
        require(trash.is_dir() and not trash.is_symlink() and trash.stat().st_uid == os.geteuid(),
                "Cannot use your Trash. Move the app manually in Finder.")
        # Keep the entire bundle recoverable without replacing another trashed item.
        destination = Path(tempfile.mkdtemp(prefix="VoiceCheap Local-", dir=trash))
        try:
            app.rename(destination / app.name)
        except OSError:
            destination.rmdir()
            raise
    else:
        app.unlink()
    receipt.unlink()
    print("Removed VoiceCheap Local. Projects, settings, runtimes and models were kept.")


def main():
    parser = argparse.ArgumentParser(prog="scripts/uninstall.sh", allow_abbrev=False,
                                     description="Preview removal of VoiceCheap Local only.")
    parser.add_argument("--yes", action="store_true", help="remove the verified desktop app")
    args = parser.parse_args()
    require(os.geteuid() != 0, "Run this script from a non-elevated user session.")
    require(sys.version_info >= (3, 9), "Python 3.9 or later is required.")
    uninstall(platform.system(), args.yes)


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, TypeError, KeyError, subprocess.CalledProcessError) as exc:
        sys.exit(f"VoiceCheap Local: {exc}")
PY
