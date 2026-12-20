#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-only
# Copyright 2024-present Palash Debnath and VoiceStudio contributors.
# Adapted for VoiceCheap Local by VoiceCheap contributors.
set -eu
if ! command -v python3 >/dev/null 2>&1; then
    echo 'VoiceCheap Local requires Python 3.9+. Source build: https://github.com/VoiceCheap/voicecheap-local/blob/main/docs/desktop-installer.md#source-build' >&2
    exit 1
fi
exec python3 -I - "$@" <<'PY'
"""Install a verified VoiceCheap Local desktop release, never its models or runtime."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import platform
import plistlib
import re
import subprocess
import sys
import tempfile
from urllib import error, parse, request

REPO = "VoiceCheap/voicecheap-local"
API = f"https://api.github.com/repos/{REPO}/releases"
SOURCE = f"https://github.com/{REPO}/blob/main/docs/desktop-installer.md#source-build"
SUMS = "SHA256SUMS.txt"
RECEIPT = ".voicecheap-local-install.json"
APP = "VoiceCheap Local.app"
VERSION = r"[0-9]+\.[0-9]+\.[0-9]+(?:-beta\.[0-9]+)?"
HOSTS = {"github.com", "objects.githubusercontent.com", "release-assets.githubusercontent.com"}


def require(condition, message):
    if not condition:
        raise ValueError(message)


class ReleaseRedirects(request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        url = parse.urlsplit(newurl)
        require(url.scheme == "https" and url.netloc in HOSTS, "Unexpected release redirect.")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


# Do not inherit proxy credentials, cookies, .netrc settings or a GitHub login.
def fetch(url, limit, output=None):
    opener = request.build_opener(request.ProxyHandler({}), ReleaseRedirects())
    req = request.Request(url, headers={"User-Agent": "voicecheap-local-installer"})
    with opener.open(req, timeout=60) as response:
        require(response.status == 200, "Incomplete response.")
        if output is None:
            data = response.read(limit + 1)
            require(len(data) <= limit, "Release metadata is too large.")
            return data
        digest = hashlib.sha256()
        size = 0
        with output.open("xb") as target:
            for chunk in iter(lambda: response.read(1024 * 1024), b""):
                size += len(chunk)
                require(size <= limit, "Unexpected download size.")
                digest.update(chunk)
                target.write(chunk)
        require(size == limit, "Incomplete download.")
        return digest.hexdigest()


def platform_target():
    system, arch = platform.system(), platform.machine().lower()
    if system == "Darwin":
        if arch == "x86_64":
            arm = subprocess.run(["/usr/sbin/sysctl", "-n", "hw.optional.arm64"],
                                 stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
            if arm.stdout.strip() == b"1":
                arch = "arm64"
        if arch in ("arm64", "x86_64"):
            return "mac", "arm64" if arch == "arm64" else "x64", "dmg", APP
    if system == "Linux" and arch in ("x86_64", "amd64"):
        return "linux", "x64", "AppImage", "VoiceCheap Local.AppImage"
    raise ValueError("No supported desktop package for this platform.")


def select(release, requested, target):
    tag = release["tag_name"]
    require(re.fullmatch("v?" + VERSION, tag) and (not requested or tag == requested),
            "Unexpected release version.")
    beta = "-beta." in tag
    require(release["draft"] is False and release["prerelease"] is beta
            and (not beta or requested == tag), "Beta releases require an explicit version.")
    system, arch, ext, _ = target
    # Match the complete product, version, OS, CPU and extension, never a substring.
    version = re.escape(tag.lstrip("v"))
    pattern = rf"voicecheap[-_]?local[-_]v?{version}[-_]{system}[-_]{arch}\.{ext}"
    assets = release["assets"]
    matches = [a for a in assets if re.fullmatch(pattern, a["name"], re.ASCII | re.I)]
    manifests = [a for a in assets if a["name"] == SUMS]
    require(len(matches) == len(manifests) == 1, "Missing or ambiguous package or SHA256SUMS.txt.")
    asset = matches[0]
    for item in (asset, manifests[0]):
        require(item["state"] == "uploaded" and type(item["size"]) is int and item["size"] > 0,
                "Invalid or incomplete release asset.")
    return f"https://github.com/{REPO}/releases/download/{tag}/", asset, manifests[0]


def verify_metadata(asset, digest):
    if asset.get("digest") is not None:
        require(asset["digest"].lower() == "sha256:" + digest, "GitHub digest mismatch.")


def checksum(data, asset):
    matches = []
    for line in data.decode("utf-8-sig").splitlines():
        if not line.strip():
            continue
        entry = re.fullmatch(r"([a-fA-F0-9]{64})[ \t]+\*?(.+)", line)
        require(entry is not None, "Malformed SHA256SUMS.txt.")
        if entry[2] == asset["name"]:
            matches.append(entry[1].lower())
    require(len(matches) == 1, "Missing or duplicate package checksum.")
    verify_metadata(asset, matches[0])
    return matches[0]


def verify_app(bundle, version):
    require(bundle.is_dir() and not bundle.is_symlink(), "Missing VoiceCheap Local.app.")
    with (bundle / "Contents/Info.plist").open("rb") as stream:
        info = plistlib.load(stream)
    require(info["CFBundleIdentifier"] == "ai.voicecheap.local"
            and info["CFBundleShortVersionString"] == version, "Incorrect application identity.")
    subprocess.run(["/usr/bin/codesign", "--verify", "--deep", "--strict", bundle], check=True)
    subprocess.run(["/usr/sbin/spctl", "--assess", "--type", "execute", bundle], check=True)


def quarantine(path):
    # Downloads via Python lack Finder's quarantine metadata. Add it, never remove it.
    import time
    subprocess.run(["/usr/bin/xattr", "-w", "com.apple.quarantine",
                    f"0081;{int(time.time()):x};VoiceCheap Local;", path], check=True)


def stage_mac(package, version):
    quarantine(package)
    bundle = package.parent / APP
    # Never recursively clean a mount point, even when detach fails.
    mount = Path(tempfile.mkdtemp(prefix="voicecheap-local-mount-"))
    try:
        subprocess.run(["/usr/bin/hdiutil", "attach", "-readonly", "-nobrowse", "-noautoopen",
                        "-mountpoint", mount, package], check=True, stdout=subprocess.DEVNULL)
        try:
            verify_app(mount / APP, version)
            subprocess.run(["/usr/bin/ditto", mount / APP, bundle], check=True)
        finally:
            subprocess.run(["/usr/bin/hdiutil", "detach", mount], check=True)
    finally:
        mount.rmdir()
    quarantine(bundle)
    verify_app(bundle, version)
    return bundle


def publish(staged, dest, digest):
    # Store identity separately from the signed bundle. Never merge into an existing path.
    receipt = dest.parent / RECEIPT
    info = staged.lstat()
    with receipt.open("x", encoding="utf-8") as record:
        try:
            json.dump({"name": dest.name, "inode": info.st_ino, "sha256": digest}, record)
            record.flush()
            if dest.name == APP:
                # macOS renamex_np(RENAME_EXCL) atomically refuses existing files and folders.
                import ctypes
                libc = ctypes.CDLL(None, use_errno=True)
                if libc.renamex_np(os.fsencode(staged), os.fsencode(dest), 0x00000004):
                    raise OSError(ctypes.get_errno(), "Cannot publish application.")
            else:
                staged.chmod(0o755)
                os.link(staged, dest)
        except Exception:
            receipt.unlink()
            raise


def install(target, requested, apply):
    folder = Path.home() / "Applications"
    dest = folder / target[3]
    require(folder.is_absolute() and folder.parent != Path("/"),
            "Run as a regular user with a home directory.")
    require(not folder.is_symlink() and (not folder.exists() or folder.is_dir()),
            "Applications must be a real directory.")
    if apply:
        for path in (dest, folder / RECEIPT):
            require(not os.path.lexists(path), "Existing app or receipt. Review it before reinstalling.")
    endpoint = "tags/" + requested if requested else "latest"
    release = json.loads(fetch(f"{API}/{endpoint}", 4 * 1024 * 1024))
    base, asset, manifest = select(release, requested, target)
    data = fetch(base + SUMS, 2 * 1024 * 1024)
    require(len(data) == manifest["size"], "Incomplete checksum manifest.")
    verify_metadata(manifest, hashlib.sha256(data).hexdigest())
    expected = checksum(data, asset)
    print(f"{asset['name']} ({asset['size']:,} bytes) -> {dest}")
    if not apply:
        print("Preview only. Repeat with --yes to download, verify and install.")
        return
    folder.mkdir(mode=0o755, exist_ok=True)
    require(not folder.is_symlink() and folder.stat().st_uid == os.geteuid(),
            "Use your own Applications directory.")
    with tempfile.TemporaryDirectory(prefix=".voicecheap-local-", dir=folder) as temp:
        package = Path(temp) / asset["name"]
        actual = fetch(base + asset["name"], asset["size"], package)
        require(actual == expected, "Package SHA-256 mismatch. Installation refused.")
        staged = stage_mac(package, release["tag_name"].lstrip("v")) if target[0] == "mac" else package
        publish(staged, dest, actual)
    print(f"Installed VoiceCheap Local at {dest}. Open it manually.")


def main():
    parser = argparse.ArgumentParser(prog="scripts/install.sh", allow_abbrev=False,
                                     description="Preview a VoiceCheap Local desktop release.")
    parser.add_argument("--version", metavar="X.Y.Z", help="pin X.Y.Z or X.Y.Z-beta.N (default: latest stable)")
    parser.add_argument("--yes", action="store_true", help="install the verified desktop app")
    args = parser.parse_args()
    require(os.geteuid() != 0, "Run this script from a non-elevated user session.")
    require(sys.version_info >= (3, 9), "Python 3.9 or later is required.")
    requested = ""
    if args.version is not None:
        require(re.fullmatch(VERSION, args.version), "Version must be X.Y.Z or X.Y.Z-beta.N.")
        requested = "v" + args.version
    install(platform_target(), requested, args.yes)


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        # Never echo redirected URLs, signed query strings or untrusted release metadata.
        reason = "Release unavailable or invalid."
        if isinstance(exc, error.HTTPError):
            reason = f"Release unavailable (HTTP {exc.code})."
        elif type(exc) is ValueError or isinstance(exc, OSError) and exc.filename:
            reason = str(exc)
        elif isinstance(exc, subprocess.CalledProcessError):
            reason = "macOS could not verify or install the application."
        sys.exit(f"VoiceCheap Local: {reason}\nSource build: {SOURCE}")
PY
